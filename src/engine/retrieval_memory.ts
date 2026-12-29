/**
 * Retrieval memory: a compact note of what a chat turn RETRIEVED, kept with the
 * turn so a follow-up question skips discovery.
 *
 * THE PROBLEM. The provider runs the tool loop on its side and history keeps
 * only the answer text (budget.ts), so on "and what does page 3 say?" the model
 * starts from nothing: it looks the file up again, guesses a table and an access
 * group again, and routinely lands somewhere else, which is how an answer flips
 * between two turns about the same document.
 *
 * WHAT THE ENGINE CAN SEE. The provider's final body carries the tool loop:
 *   - Anthropic Messages: content[] blocks `mcp_tool_use` (name, input) and
 *     `mcp_tool_result` (content), plus `server_tool_use` / `web_*_tool_result`
 *     for the built-in web tools;
 *   - OpenAI Responses: output[] items `mcp_call` (name, arguments as a JSON
 *     string, output as a string) and `web_search_call`.
 * The polling worker stores that body on the row (spilling to S3 past 300 KB,
 * never truncating), and a streamed turn's assembled body keeps the same blocks
 * (sse.ts copies each block's skeleton and its JSON input verbatim), so the
 * same reader works live, after a stream and after a reload. When a body has no
 * tool blocks at all (a host that strips them, a provider shape this does not
 * know), the note falls back to what the ANSWER names: db: file links and src::
 * paths. Nothing is ever invented: an empty note is null, not a guess.
 *
 * WHAT IS KEPT, per turn: files (storage paths), tables, access groups,
 * searchText hits as path + page, the tool names, and whether a web tool ran.
 * Arguments are read by KEY, never by position, and only the keys the
 * BunnyQuery tools use for those four things; a query's filter values, a
 * record's data and a tool result's text are never copied, so the note cannot
 * leak a page of a document into every later turn.
 *
 * HOW IT REACHES THE MODEL. buildBoundedChatMessages appends the formatted note
 * to the LLM copy of the question that turn answered (never the displayed
 * bubble, and never the answer: see budget.ts applyRetrievalNotes), for the newest RETRIEVAL_NOTES_MAX turns and within
 * RETRIEVAL_NOTES_TOKEN_BUDGET tokens, so the memory is bounded however long
 * the chat gets. A host that never attaches `_retrieval` sees byte-identical
 * requests to today.
 */

import { normalizeStoredPathTarget, normalizeTrailingInlineToken } from './links';
import { filesNamedInAnswer, type FoundFiles } from './cited_files';

/** sheet: the hit was on a spreadsheet's sheet page (MCP 2026-11-25), whose page number means nothing to a reader. */
export type RetrievalHit = { path: string; page: number; sheet?: string };

export type RetrievalNote = {
	/** Storage paths (the part after "src::") the turn read, queried or linked. */
	files: string[];
	/** Table names the turn queried. */
	tables: string[];
	/** Access groups the turn queried at, as written in the call. */
	accessGroups: string[];
	/** searchText hits: the page a term was found on, per file. */
	hits: RetrievalHit[];
	/** Tool names, in order of first use. */
	tools: string[];
	/** A web tool ran in this turn (web_search / web_fetch). */
	web: boolean;
	/** 'tools' when read off the body's tool blocks; 'answer' when only the
	 *  answer text was available to read. */
	source: 'tools' | 'answer' | 'body';
	/** What the answer itself names of the files the turn came across: the links under it
	 *  (citations.ts). Looked for in everything the tools returned, past the caps of the
	 *  lists above, and never sent to the model. */
	cited?: FoundFiles;
};

/** How many of the newest turns carry their note into the request. */
export const RETRIEVAL_NOTES_MAX = 6;
/** Ceiling on the estimated tokens all carried notes may add to one request. */
export const RETRIEVAL_NOTES_TOKEN_BUDGET = 1200;
/** Per-list cap inside one note (files, tables, groups, hits, tools). */
export const RETRIEVAL_NOTE_MAX_ITEMS = 8;
/** Hard cap on one formatted note. */
export const RETRIEVAL_NOTE_MAX_CHARS = 600;
/** The marker a carried note opens with. */
export const RETRIEVAL_NOTE_PREFIX = '[Retrieval note, not shown to the user';

// Argument keys the BunnyQuery tools spell a file, a table and a group with.
// Read by key only: a value under any other key is not looked at.
const FILE_KEYS = ['path', 'storage_path', 'storagePath', 'file', 'file_path', 'filePath'];
const TABLE_KEYS = ['table_name', 'tableName'];
const GROUP_KEYS = ['access_group', 'accessGroup'];
const SRC_PREFIX = 'src::';
// Bounded walk over a tool RESULT looking for { path, page } hits. The caps keep a
// 60,000-character page listing from being walked node by node.
const RESULT_WALK_MAX_NODES = 400;
const RESULT_WALK_MAX_DEPTH = 5;

function isWebToolName(name: string | undefined): boolean {
	return typeof name === 'string' && /^web_(search|fetch)/.test(name);
}

function pushUnique(list: string[], value: unknown): void {
	if (typeof value !== 'string') return;
	var v = value.trim();
	if (!v || list.indexOf(v) !== -1 || list.length >= RETRIEVAL_NOTE_MAX_ITEMS) return;
	list.push(v);
}

function pushGroup(list: string[], value: unknown): void {
	if (typeof value === 'number' && isFinite(value)) pushUnique(list, String(value));
	else pushUnique(list, value);
}

function pushHit(list: RetrievalHit[], path: unknown, page: unknown, sheet?: unknown, max: number = RETRIEVAL_NOTE_MAX_ITEMS): void {
	if (typeof path !== 'string' || !path.trim()) return;
	var n = typeof page === 'number' ? page : Number(page);
	if (!isFinite(n) || n <= 0) return;
	n = Math.floor(n);
	var sh = typeof sheet === 'string' && sheet.trim() ? sheet.trim() : '';
	for (var i = 0; i < list.length; i++) {
		// one slot per sheet, whatever page of it was hit: several pages of one sheet must not
		// crowd the document hits out of the note
		if (sh ? (list[i].path === path && list[i].sheet === sh) : (list[i].path === path && list[i].page === n)) return;
	}
	if (list.length >= max) return;
	var hit: RetrievalHit = { path: path.trim(), page: n };
	if (sh) hit.sheet = sh;
	list.push(hit);
}

/** A file for the answer to name: every one, and only what looks like a file, not a folder. */
function pushFound(list: string[], value: unknown): void {
	if (typeof value !== 'string') return;
	var v = value.trim();
	if (/\.[^./\s][^/]*$/.test(v) && !/^https?:/i.test(v)) list.push(v);
}

/** OpenAI hands results over with every Korean letter as an escape. */
function unescaped(name: string): string {
	return name.indexOf('\\') === -1 ? name : name.replace(/\\{1,4}u([0-9a-fA-F]{4})/g, function (_all, hex) { return String.fromCharCode(parseInt(hex, 16)); });
}

/** The files a tool CALL asks for. */
function pathsAsked(args: any): string[] {
	if (!args || typeof args !== 'object') return [];
	return FILE_KEYS.map(function (k) { return args[k]; })
		.concat([pathFromSrcId(args.reference), args.condition ? null : pathFromSrcId(args.unique_id)])
		.filter(function (p) { return typeof p === 'string' && !!p.trim(); })
		.map(function (p) { return p.trim().replace(/^src::/, ''); });
}

/** The files a tool's result names (a row's "reference": "src::<path>", "file": "<path>"),
 *  whatever the tool: an answer from rows names its file as one from a page does. */
function readFound(found: FoundFiles, result: unknown, tool: string | undefined, args?: any, failed?: boolean): void {
	if (typeof result !== 'string') result = '';
	var text = result as string, asked = pathsAsked(args), i: number, m: RegExpExecArray | null;
	var gone = function (p: string): void { (found.absent || (found.absent = [])).push(p); };
	// Read well once, a file is a source whatever fails on it before or after: the next part
	// timing out, a second calculation with a wrong column.
	var there = function (p: string): void { (found.read || (found.read = [])).push(p); };
	if (tool === 'queryGrid' && text.indexOf('No indexed spreadsheet matches') !== -1) failed = true;
	if (failed || text.indexOf('No file with that storage path exists') !== -1) {
		// The call found no such file, or failed: what it asked for is no source. An error may name
		// other files too (a refused write): none of them was read.
		if (args && Array.isArray(args.files)) asked = asked.concat(args.files.filter(function (f: any) { return typeof f === 'string'; }).map(function (f: string) { return f.trim().replace(/^(src::|db:)/, ''); }));
		for (i = 0; i < asked.length; i++) gone(asked[i]);
		var none = /No file with that storage path exists[^"]{0,60}"src::((?:[^"\\\n]|\\{1,4}u[0-9a-fA-F]{4}){1,1200})/g;
		while ((m = none.exec(text)) !== null) gone(unescaped(m[1]).trim());
		return;
	}
	for (i = 0; i < asked.length; i++) there(asked[i]);
	// restoreFiles lists what is deleted until it says it restored something
	if (tool === 'restoreFiles' && !/"restored\\{0,4}"\s*:/.test(text)) return;
	var re = /src::((?:[^"\\\n]|\\{1,4}u[0-9a-fA-F]{4}){1,1200})|"(?:path|file|storage_path)\\{0,4}"\s{0,3}:\s{0,3}\\{0,4}"((?:[^"\\\n]|\\{1,4}u[0-9a-fA-F]{4}){1,1200})/g;
	var seen: Record<string, true> = Object.create(null);
	while ((m = re.exec(text)) !== null) {
		// a record may have a column called "file"
		if (m[2] && tool === 'getRecords') continue;
		if (seen[m[0]]) continue;
		seen[m[0]] = true;
		if (m[1]) { pushFound(found.files, unescaped(m[1])); there(unescaped(m[1]).trim()); }
		else { pushFound(found.maybe || (found.maybe = []), unescaped(m[2])); there(unescaped(m[2]).trim()); }
	}
}

/** A storage path out of a src:: id, or null when the value is not one. */
function pathFromSrcId(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	if (value.indexOf(SRC_PREFIX) !== 0) return null;
	var rest = value.slice(SRC_PREFIX.length).trim();
	return rest ? rest : null;
}

function parseJsonLoose(value: unknown): any {
	if (typeof value !== 'string') return value;
	var t = value.trim();
	if (!t || (t[0] !== '{' && t[0] !== '[')) return null;
	try { return JSON.parse(t); } catch (e) { return null; }
}

/** Read what a tool CALL names: its file, table and access group arguments. */
function readArguments(note: RetrievalNote, args: any, found: FoundFiles): void {
	if (!args || typeof args !== 'object') return;
	var i: number;
	for (i = 0; i < FILE_KEYS.length; i++) {
		pushUnique(note.files, args[FILE_KEYS[i]]);
		pushFound(found.files, args[FILE_KEYS[i]]);
	}
	if (Array.isArray(args.files)) for (i = 0; i < args.files.length; i++) pushFound(found.files, args.files[i]);
	for (i = 0; i < TABLE_KEYS.length; i++) pushUnique(note.tables, args[TABLE_KEYS[i]]);
	for (i = 0; i < GROUP_KEYS.length; i++) pushGroup(note.accessGroups, args[GROUP_KEYS[i]]);
	// `table` is either a name or { name, access_group }.
	if (typeof args.table === 'string') pushUnique(note.tables, args.table);
	else if (args.table && typeof args.table === 'object') {
		pushUnique(note.tables, args.table.name);
		pushGroup(note.accessGroups, args.table.access_group);
	}
	// A reference or unique_id of the form src::<path> names a file. A bare
	// "src::" (the file-listing prefix query) names none.
	var ref = pathFromSrcId(args.reference);
	if (ref) { pushUnique(note.files, ref); pushFound(found.files, ref); }
	var uid = pathFromSrcId(args.unique_id);
	// with a condition it is the start of names being looked for, not a file
	if (uid && !args.condition) { pushUnique(note.files, uid); pushFound(found.files, uid); }
}

/** Collect { path, page } pairs out of a tool RESULT, bounded. */
/** A JSON string inside a tool result longer than this is not parsed for hits. */
const RESULT_STRING_MAX_CHARS = 2 * 1024 * 1024;

function readHits(note: RetrievalNote, result: any, found: FoundFiles): void {
	var parsed = parseJsonLoose(result);
	if (!parsed || typeof parsed !== 'object') return;
	var visited = 0;
	var walk = function (node: any, depth: number): void {
		if (!node || typeof node !== 'object' || depth > RESULT_WALK_MAX_DEPTH) return;
		if (++visited > RESULT_WALK_MAX_NODES) return;
		if (Array.isArray(node)) {
			for (var i = 0; i < node.length && visited <= RESULT_WALK_MAX_NODES; i++) walk(node[i], depth + 1);
			return;
		}
		if (typeof node.path === 'string' && node.page !== undefined) {
			pushHit(note.hits, node.path, node.page, node.sheet);
			pushHit(found.hits, node.path, node.page, node.sheet, RESULT_WALK_MAX_NODES);
		} else pushFound(found.files, node.path);
		for (var k in node) {
			if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
			var v = node[k];
			if (v && typeof v === 'object') walk(v, depth + 1);
			// The MCP's paginated envelope carries the tool's own result as a JSON STRING
			// ({"message": "Response retrieved...", "content": "{\"hits\": [...]}"}), so the
			// hits were never seen and no turn remembered its pages (found 2026-11-20).
			else if (typeof v === 'string' && v.length > 1 && v.length <= RESULT_STRING_MAX_CHARS
				&& (v.charAt(0) === '{' || v.charAt(0) === '[')) {
				var inner = parseJsonLoose(v);
				if (inner && typeof inner === 'object') walk(inner, depth + 1);
			}
		}
	};
	walk(parsed, 0);
}

/** The text of an Anthropic tool result block's content. */
function claudeResultText(block: any): string {
	var c = block && block.content;
	if (typeof c === 'string') return c;
	if (Array.isArray(c)) {
		return c.map(function (part: any) { return part && typeof part.text === 'string' ? part.text : ''; }).join('\n');
	}
	return '';
}

function emptyNote(source: 'tools' | 'answer' | 'body'): RetrievalNote {
	return { files: [], tables: [], accessGroups: [], hits: [], tools: [], web: false, source: source };
}

function noteHasContent(note: RetrievalNote): boolean {
	return note.files.length > 0 || note.tables.length > 0 || note.accessGroups.length > 0
		|| note.hits.length > 0 || note.tools.length > 0 || note.web;
}

/**
 * Read the tool loop off a provider body. Returns a note with `source: 'tools'`
 * when the body carried tool blocks (even failed ones), or null when it carried
 * none, so the caller can fall back to the answer text.
 */
function noteFromToolBlocks(body: any, found: FoundFiles): RetrievalNote | null {
	if (!body || typeof body !== 'object') return null;
	var note = emptyNote('tools');
	var sawTool = false;
	var i: number;

	// Anthropic Messages: content[] blocks.
	var content = body.content;
	if (Array.isArray(content)) {
		// Pair each result with its call by tool_use_id so a searchText RESULT is
		// read for hits only when it answered a searchText CALL.
		var callNames: Record<string, string> = {}, callArgs: Record<string, any> = {};
		for (i = 0; i < content.length; i++) {
			var block = content[i];
			if (!block || typeof block !== 'object') continue;
			var type = block.type;
			if (type === 'mcp_tool_use' || type === 'tool_use') {
				sawTool = true;
				pushUnique(note.tools, block.name);
				if (typeof block.id === 'string' && typeof block.name === 'string') { callNames[block.id] = block.name; callArgs[block.id] = block.input; }
				readArguments(note, block.input, found);
			} else if (type === 'server_tool_use' || type === 'web_search_tool_use') {
				sawTool = true;
				if (isWebToolName(block.name) || type === 'web_search_tool_use') note.web = true;
				pushUnique(note.tools, block.name || type);
			} else if (type === 'mcp_tool_result' || type === 'tool_result') {
				sawTool = true;
				var name = typeof block.tool_use_id === 'string' ? callNames[block.tool_use_id] : undefined;
				readFound(found, claudeResultText(block), name, callArgs[String(block.tool_use_id)], !!block.is_error);
				if (!block.is_error && (name === undefined || name === 'searchText')) readHits(note, claudeResultText(block), found);
			} else if (type === 'web_search_tool_result' || type === 'web_fetch_tool_result') {
				sawTool = true;
				note.web = true;
			}
		}
	}

	// OpenAI Responses: output[] items.
	var output = body.output;
	if (Array.isArray(output)) {
		for (i = 0; i < output.length; i++) {
			var item = output[i];
			if (!item || typeof item !== 'object') continue;
			var kind = typeof item.type === 'string' ? item.type : '';
			if (kind === 'mcp_call' || kind === 'function_call') {
				sawTool = true;
				pushUnique(note.tools, item.name);
				var given = parseJsonLoose(item.arguments) || item.arguments;
				readArguments(note, given, found);
				readFound(found, item.output || (typeof item.error === 'string' ? item.error : ''), item.name, given, !!item.error);
				if (!item.error && item.name === 'searchText') readHits(note, item.output, found);
			} else if (kind.indexOf('web_search') === 0 || kind.indexOf('web_fetch') === 0) {
				sawTool = true;
				note.web = true;
				pushUnique(note.tools, kind);
			}
		}
	}

	return sawTool ? note : null;
}

/**
 * What an ANSWER names: db: file links ("[name](db:path)") and src:: ids. The
 * fallback for a body with no tool blocks, and merged into a tool note too so a
 * file the model linked but never queried (it knew the path from history) is
 * still remembered.
 */
export function retrievalNoteFromText(text: string | null | undefined): RetrievalNote | null {
	if (typeof text !== 'string' || !text) return null;
	var note = emptyNote('answer');
	// [label](db:path) and [label](db:path "title"). The path is read with the SAME
	// grammar the chip renderer uses (createInlineLinkRegex's path branch): spaces
	// allowed, one level of balanced parens. The old `[^)\s"]+` stopped at the
	// first space or ")", so `db:testing/2023-09 (1).xlsx` was remembered as
	// `testing/2023-09` and the encoded form as `testing/2023-09%20(1`, and the
	// citation chip drawn from this note linked to a file that does not exist.
	// One character per step and disjoint alternatives, so it stays linear.
	var link = /\]\(db:((?:[^()\n"]|\([^()\n"]*\))+)(?:"[^"\n]*")?\)/g;
	var m: RegExpExecArray | null;
	while ((m = link.exec(text)) !== null) {
		// a moment in a recording ("#t=62") is not part of the file's name
		pushUnique(note.files, normalizeStoredPathTarget(m[1]).replace(/#t=\d{1,6}(?:\.\d{1,3})?$/, ''));
	}
	// src::<token>, read exactly as classifyInlineLink reads it: the token runs to
	// whitespace and normalizeTrailingInlineToken drops sentence punctuation and
	// unmatched wrappers while keeping a balanced `(1)` inside the name.
	// A name in quotes or backticks is read to the closing mark: cut at its first space it
	// was a file that does not exist.
	var src = /([`"'])src::([^`"'\n]+)\1|src::(\S+)/g;
	while ((m = src.exec(text)) !== null) {
		pushUnique(note.files, normalizeStoredPathTarget(m[2] || normalizeTrailingInlineToken(m[3])));
	}
	return noteHasContent(note) ? note : null;
}

/**
 * The note for one assistant turn: the body's tool loop when it has one, else
 * what the answer names, else null. `answerText` is the extracted answer, read
 * for file links in both cases.
 */
export function extractRetrievalNote(body: any, answerText?: string | null): RetrievalNote | null {
	var found: FoundFiles = { files: [], hits: [] };
	var fromTools = noteFromToolBlocks(body, found);
	var fromText = retrievalNoteFromText(answerText);
	var cited = filesNamedInAnswer(answerText || '', found);
	if (!fromTools) {
		if (fromText) { fromText.cited = cited; return fromText; }
		// A provider body that was read and holds NO tool use at all is a fact worth
		// keeping, not an absence: it is exactly the turn the "no project data was
		// read" mark exists for (citations.ts answerUsedNoDataTool). An empty note
		// formats to '' (formatRetrievalNote), so it costs the history nothing. A body
		// that is not a provider body (null, a bare status row) still yields null:
		// nothing was read, so nothing is claimed.
		return providerBodyWasRead(body) ? emptyNote('body') : null;
	}
	if (fromText) {
		for (var i = 0; i < fromText.files.length; i++) pushUnique(fromTools.files, fromText.files[i]);
	}
	if (!noteHasContent(fromTools)) return emptyNote('body');
	fromTools.cited = cited;
	return fromTools;
}

/**
 * True when `body` is a provider response this module can read: an Anthropic
 * Messages body (`content` array) or an OpenAI Responses body (`output` array).
 */
export function providerBodyWasRead(body: any): boolean {
	if (!body || typeof body !== 'object') return false;
	return Array.isArray(body.content) || Array.isArray(body.output);
}

/** An answer without a retrieval note the model wrote itself (it copied ours; it is never true). */
export function withoutWrittenNote(text: string): string {
	var at = typeof text === 'string' ? text.indexOf(RETRIEVAL_NOTE_PREFIX) : -1;
	if (at === -1) return text;
	return text.replace(/\s*\[Retrieval note, not shown to the user[^\n]*(?:\]|$)/g, '').trim();
}

/** True when the value is a note this module produced (or an equivalent shape). */
export function isRetrievalNote(value: any): value is RetrievalNote {
	return !!value && typeof value === 'object'
		&& Array.isArray(value.files) && Array.isArray(value.tables)
		&& Array.isArray(value.accessGroups) && Array.isArray(value.hits)
		&& Array.isArray(value.tools);
}

/**
 * One line the model reads. Sections are omitted when empty, the whole thing is
 * capped at RETRIEVAL_NOTE_MAX_CHARS, and it opens with RETRIEVAL_NOTE_PREFIX so
 * the model can tell it from its own earlier words. Returns '' for an empty note.
 */
export function formatRetrievalNote(note: RetrievalNote | null | undefined): string {
	if (!note || !noteHasContent(note)) return '';
	var parts: string[] = [];
	if (note.files.length) parts.push('files ' + note.files.join(', '));
	if (note.tables.length) parts.push('tables ' + note.tables.join(', '));
	if (note.accessGroups.length) parts.push('access_group ' + note.accessGroups.join(', '));
	if (note.hits.length) {
		// Grouped per file: "report.pdf p3, p7".
		var byFile: Record<string, number[]> = Object.create(null);
		var order: string[] = [];
		for (var i = 0; i < note.hits.length; i++) {
			var h = note.hits[i];
			if (!byFile[h.path]) { byFile[h.path] = []; order.push(h.path); }
			byFile[h.path].push(h.page);
		}
		// A spreadsheet hit is named by its sheet: its page number is no place a reader can open.
		var sheetsOf: Record<string, string[]> = Object.create(null);
		for (var s2 = 0; s2 < note.hits.length; s2++) {
			var hs = note.hits[s2];
			if (hs.sheet) {
				if (!sheetsOf[hs.path]) sheetsOf[hs.path] = [];
				if (sheetsOf[hs.path].indexOf(hs.sheet) === -1) sheetsOf[hs.path].push(hs.sheet);
			}
		}
		parts.push('searchText hits ' + order.map(function (p) {
			return sheetsOf[p] ? p + ' sheet ' + sheetsOf[p].join(', sheet ') : p + ' p' + byFile[p].join(', p');
		}).join('; '));
	}
	if (note.tools.length) parts.push('tools ' + note.tools.join(', '));
	if (note.web) parts.push('web tool used');
	var line = RETRIEVAL_NOTE_PREFIX + ': to answer this, the tools read ' + parts.join(' | ') + ']';
	if (line.length > RETRIEVAL_NOTE_MAX_CHARS) {
		line = line.slice(0, RETRIEVAL_NOTE_MAX_CHARS - 4) + '...]';
	}
	return line;
}
