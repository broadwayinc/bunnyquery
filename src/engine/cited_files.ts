/**
 * Which of the files a turn came across does its ANSWER name?
 *
 * The links under an answer used to be everything the search returned, so files the
 * answer never used stood there too (2026-12-28). The provider does not say what an
 * answer was based on; the prompt has the model cite the file and the page, so what
 * the answer names is what is shown.
 *
 * Pure text matching. A page or a sheet is given only when the search returned it AND
 * the answer names it: a number in the text alone ("40 pages") never becomes a page.
 */

export type FoundFiles = { files: string[]; hits: Array<{ path: string; page: number; sheet?: string }> };

/** At most this many files are linked under one answer. */
export const CITED_FILES_MAX = 8;

const PAGE_WORD = '(?:pages?|pp?\\.?|p[áa]ginas?|p[áa]gs?\\.?|seiten?|trang|halaman|стр\\.?|페이지|쪽|ページ|页|頁|第)';
const NUMBERS = '\\d+(?:\\s*(?:[-–—~,、&]|and|und|et|y|및|와|과)\\s*(?:pp?\\.?\\s*)?\\d+)*';
const PAGES_RE = new RegExp('(?:^|[^\\p{L}\\p{N}])' + PAGE_WORD + '\\s*(' + NUMBERS + ')|(' + NUMBERS + ')\\s*(?:페이지|쪽|ページ|页|頁)', 'giu');
/** "page 7 of " / "page 7 (" right before a file name. Group 1: the words that tie it to that file only. */
const PAGE_BEFORE_RE = new RegExp('(?:^|[^\\p{L}\\p{N}])' + PAGE_WORD + '\\s*' + NUMBERS + '\\s*(?:(of|in|from|de|von|di)\\s+(?:the\\s+)?(?:file\\s+)?|\\()["\'“‘`*_\\[(]*$', 'iu');

/** One spelling for the comparison: composed letters, no markdown escapes, single spaces, lower case. */
function plain(text: string): string {
	return String(text || '').normalize('NFC').replace(/\\([\\`*_{}\[\]()#+\-.!~|])/g, '$1').replace(/\s+/g, ' ').toLowerCase();
}

function baseName(path: string): string {
	var segs = path.split('/').filter(Boolean);
	return segs.length ? segs[segs.length - 1] : '';
}

function isWordChar(ch: string): boolean {
	return !!ch && /[\p{L}\p{N}_]/u.test(ch);
}

/** Where `name` stands in `text` as a whole name, not as the end or start of a longer one. */
function placesOf(text: string, name: string): number[] {
	var out: number[] = [];
	for (var at = text.indexOf(name); name && at !== -1; at = text.indexOf(name, at + name.length)) {
		var before = text.charAt(at - 1), after = text.charAt(at + name.length);
		if (isWordChar(before) || before === '-') continue;
		// "a.pdf에서" is a.pdf with a Korean particle; "a.pdfx" is another name
		if (/[a-z0-9_]/.test(after)) continue;
		out.push(at);
	}
	return out;
}

function pagesIn(text: string): Record<number, true> {
	var out: Record<number, true> = {};
	var m: RegExpExecArray | null;
	PAGES_RE.lastIndex = 0;
	while ((m = PAGES_RE.exec(text)) !== null) {
		var run = m[1] || m[2];
		var part = /(\d+)(?:\s*[-–—~]\s*(?:pp?\.?\s*)?(\d+))?/g, r: RegExpExecArray | null;
		while ((r = part.exec(run)) !== null) {
			var from = Number(r[1]), to = r[2] ? Number(r[2]) : from;
			if (to < from || to - from > 500) to = from;
			for (var n = from; n <= to; n++) out[n] = true;
		}
	}
	return out;
}

/**
 * The part of `found` that `answer` names, in the order it names them. A file whose
 * page is not named is in `files`; one with named pages or sheets is in `hits`.
 * `linked` are the paths the answer links itself: always named, found or not.
 */
export function filesNamedInAnswer(answer: string, found: FoundFiles, linked: string[]): FoundFiles {
	var text = plain(answer);
	var out: FoundFiles = { files: [], hits: [] };
	var i: number, j: number;

	var paths: string[] = [];
	var add = function (p: string) { if (p && paths.indexOf(p) === -1) paths.push(p); };
	for (i = 0; i < linked.length; i++) add(linked[i]);
	for (i = 0; i < found.hits.length; i++) add(found.hits[i].path);
	for (i = 0; i < found.files.length; i++) add(found.files[i]);

	// Whole paths are looked for before bare names, longer before shorter, and what was
	// found is blanked: "2024 lease.pdf" does not also name "lease.pdf".
	var names: Array<{ text: string; paths: string[]; whole: boolean }> = [];
	var byText: Record<string, number> = Object.create(null);
	var addName = function (name: string, p: string, whole: boolean) {
		if (!name) return;
		if (byText[name] === undefined) { byText[name] = names.length; names.push({ text: name, paths: [], whole: whole }); }
		var n = names[byText[name]];
		n.whole = n.whole || whole;
		if (n.paths.indexOf(p) === -1) n.paths.push(p);
	};
	for (i = 0; i < paths.length; i++) {
		var full = plain(paths[i]).replace(/^\/+/, '');
		addName(baseName(full), paths[i], false);
		if (full.indexOf('/') !== -1) {
			addName(full, paths[i], true);
			// a link may carry the path percent-encoded
			addName(encodeURI(full).toLowerCase(), paths[i], true);
		}
	}
	names.sort(function (a, b) { return (a.whole === b.whole ? 0 : a.whole ? -1 : 1) || b.text.length - a.text.length; });

	var left = text;
	var places: Array<{ at: number; end: number; paths: string[]; whole: boolean }> = [];
	for (i = 0; i < names.length; i++) {
		var len = names[i].text.length, at = placesOf(left, names[i].text);
		for (j = 0; j < at.length; j++) {
			places.push({ at: at[j], end: at[j] + len, paths: names[i].paths, whole: names[i].whole });
			left = left.slice(0, at[j]) + new Array(len + 1).join('\u0000') + left.slice(at[j] + len);
		}
	}
	places.sort(function (a, b) { return a.at - b.at; });

	// Two files of one name in two folders: when the answer gives the path of one, the
	// bare name (that link's own label) means that one.
	var byPath: string[] = linked.slice();
	for (i = 0; i < places.length; i++) if (places[i].whole) byPath = byPath.concat(places[i].paths);

	// What is said about a file runs from its name to the next file's name.
	var order: string[] = [];
	var said: Record<string, string> = Object.create(null);
	for (i = 0; i < places.length; i++) {
		var start = i ? places[i - 1].end : 0;
		var before = PAGE_BEFORE_RE.exec(left.slice(start, places[i].at));
		var lead = before ? before[0] : '';
		var next = i + 1 < places.length ? places[i + 1].at : left.length;
		var after = left.slice(places[i].end, next);
		var nextBefore = i + 1 < places.length ? PAGE_BEFORE_RE.exec(after) : null;
		if (nextBefore && nextBefore[1]) after = after.slice(0, nextBefore.index);
		var mine = places[i].paths;
		var exact = mine.filter(function (p) { return byPath.indexOf(p) !== -1; });
		if (exact.length) mine = exact;
		for (j = 0; j < mine.length; j++) {
			if (said[mine[j]] === undefined) { said[mine[j]] = ''; order.push(mine[j]); }
			said[mine[j]] += ' ' + lead + ' \n ' + after;
		}
	}
	for (i = 0; i < linked.length; i++) if (said[linked[i]] === undefined) { said[linked[i]] = ''; order.push(linked[i]); }

	for (i = 0; i < order.length && i < CITED_FILES_MAX; i++) {
		var p = order[i], pages = pagesIn(said[p]), any = false;
		for (j = 0; j < found.hits.length; j++) {
			var h = found.hits[j];
			if (h.path !== p) continue;
			if (h.sheet ? placesOf(said[p], plain(h.sheet)).length : pages[h.page]) { out.hits.push(h); any = true; }
		}
		if (!any) out.files.push(p);
	}
	return out;
}
