/**
 * The chat's indexing rows, a page at a time.
 *
 * A project can hold thousands of indexed files, one run:: record and one row each. The chat
 * used to read the whole table every time it opened and draw every row it found, so a chat
 * with a short conversation filled up with thousands of rows for as long as the read took.
 * It is a history like the conversation is: the newest rows first, older ones when the
 * reader scrolls up.
 *
 *  - createIndexRunReader reads the records newest first, one page per call, and re-reads
 *    single files by their id. Nothing reads the table to its end on its own.
 *  - chatWindowCut / olderChatWindow decide which part of the display list is drawn: the
 *    list is in time order, and everything above one point in it is held back.
 *
 * DOM-free and transport-free: agent.vue and the widget hand in the requests.
 */
import { isAiPlatform } from './platforms';
import { missingContentOf, displayEntryTime, type DisplayEntry, type RunStubInfo } from './indexing_groups';

/** Records per page. Up to four per file, so a page is 100 files or more. Deliberately not the
 *  1000 the project-wide sweeps use: skapi-js keys its cursors by the request, and an equal
 *  request would reset the cursor of a sweep under way on another page. */
export const INDEX_RUN_PAGE_LIMIT = 400;
/** Indexing rows shown when the chat opens, and added by each scroll to the top. */
export const INDEX_ROWS_STEP = 30;
/** Files re-read by id in one recheck. */
export const INDEX_RUN_RECHECK_MAX = 20;

/** A run:: record as the chat reads it; `owner` is the record's author. */
export type IndexRunInfo = RunStubInfo & { owner?: string };

/** The storage path and fields of a run:: record, or null when it is not one. */
export function indexRunOf(rec: any): { path: string; info: IndexRunInfo } | null {
	var uid = String((rec && rec.unique_id) || '');
	if (uid.indexOf('run::') !== 0) return null;
	var path = uid.slice(5);
	var d = (rec && rec.data) || {};
	var st = String(d.status || '');
	if (!path || (st !== 'working' && st !== 'done' && st !== 'error' && st !== 'cancelled')) return null;
	var num = function (v: any) { return typeof v === 'number' ? v : undefined; };
	var str = function (v: any) { return typeof v === 'string' ? v : undefined; };
	return {
		path: path,
		info: {
			status: st,
			filename: str(d.filename),
			started: num(d.started),
			finished: num(d.finished),
			error: str(d.error),
			platform: isAiPlatform(d.platform) ? d.platform : undefined,
			owner: str(rec.user_id),
			queue: str(d.queue),
			linked: d.linked === true ? true : undefined,
			alias_of: d.linked === true ? str(d.alias_of) : undefined,
			link_ms: d.linked === true ? num(d.link_ms) : undefined,
			missing: st === 'done' ? missingContentOf(d) : undefined,
		},
	};
}

export type IndexRunReader = {
	/** Storage path -> newest run record, of what was read so far. */
	runs: { [path: string]: IndexRunInfo };
	/** Storage paths with a done:: marker, of what was read so far. */
	done: { [path: string]: boolean };
	/** At least one page was read. */
	loaded: boolean;
	/** The table was read to its end: only then does a missing file mean "no record". */
	whole: boolean;
	/** Everything newer than this (ms) was read. 0 once `whole`. */
	readTo: number;
	/** Counts up with every page read. */
	reads: number;
	/** First call: the newest page. Later: the newest records again, back to the ones known
	 *  already (and to the oldest run still working); what was read before those is kept. */
	refresh: () => Promise<void>;
	/** One older page (the newest one when nothing could be read yet). */
	older: () => Promise<void>;
	/** Read these files' run records again (at most INDEX_RUN_RECHECK_MAX, the ones not
	 *  looked at for longest first). A file never read before is added only when it is newer
	 *  than readTo: an older one comes with its page. */
	recheck: (paths: string[]) => Promise<void>;
	/** This client just wrote a run record: show it without asking. */
	note: (path: string, patch: Partial<IndexRunInfo> & { status: IndexRunInfo['status'] }) => void;
};

export function createIndexRunReader(io: {
	/** One page of the __INDEXING__ table, newest first, after `startKey` (undefined: the first).
	 *  Pass `limit: INDEX_RUN_PAGE_LIMIT` and the cursor as startKey, never fetchMore. */
	readPage: (startKey: any) => Promise<any>;
	/** One file's run:: record, null when it has none. Rejects when it could not be read. */
	readRun: (path: string) => Promise<any | null>;
}): IndexRunReader {
	var cursor: any;
	var pages = 0;
	var checkedAt: { [path: string]: number } = {};
	var checkSeq = 0;
	// One request chain: a refresh replaces the cursor an older page continues from.
	var tail: Promise<any> = Promise.resolve();
	function serial(job: () => Promise<void>): Promise<void> {
		var p = tail.then(job, job);
		tail = p.catch(function () { /* the caller has it */ });
		return p;
	}

	// Record id -> when it was made: which records a part read again covers, and the newest one.
	type Part = { runs: IndexRunReader['runs']; done: IndexRunReader['done']; at: { [uid: string]: number }; readTo: number; whole: boolean; cursor: any; pages: number };
	var at: Part['at'] = {};
	function take(part: Part, res: any): void {
		var list: any[] = (res && res.list) || [];
		for (var i = 0; i < list.length; i++) {
			var rec = list[i];
			var uid = String((rec && rec.unique_id) || '');
			if (uid.indexOf('done::') === 0) part.done[uid.slice(6)] = true;
			var run = indexRunOf(rec);
			if ((run || uid.indexOf('done::') === 0) && rec && typeof rec.uploaded === 'number' && part.at[uid] === undefined) part.at[uid] = rec.uploaded;
			// Newest first: the first record seen for a path wins.
			if (run && !part.runs[run.path]) part.runs[run.path] = run.info;
			if (rec && typeof rec.uploaded === 'number' && rec.uploaded < part.readTo) part.readTo = rec.uploaded;
		}
		part.pages++;
		part.cursor = res && res.startKey;
		if (!res || res.endOfList !== false || !part.cursor || part.cursor === 'end') {
			part.whole = true;
			part.readTo = 0;
		}
	}
	function adopt(part: Part): void {
		reader.runs = part.runs; reader.done = part.done;
		reader.readTo = part.readTo; reader.whole = part.whole;
		at = part.at;
		cursor = part.cursor; pages = part.pages;
		reader.loaded = true;
		reader.reads++;
	}

	var reader: IndexRunReader = {
		runs: {}, done: {}, loaded: false, whole: false, readTo: Infinity, reads: 0,
		refresh: function () {
			return serial(async function () {
				var newest = 0, goal = Infinity;
				for (var uid in at) {
					if (at[uid] > newest) newest = at[uid];
					var known = uid.indexOf('run::') === 0 ? reader.runs[uid.slice(5)] : null;
					if (known && known.status === 'working' && at[uid] < goal) goal = at[uid];
				}
				goal = Math.min(goal, newest);
				// One page more than before: room for what was indexed since.
				var max = reader.loaded ? pages + 1 : 1;
				var part: Part = { runs: {}, done: {}, at: {}, readTo: Infinity, whole: false, cursor: undefined, pages: 0 };
				while (part.pages < max && !part.whole && (part.pages === 0 || part.readTo > goal)) {
					take(part, await io.readPage(part.cursor));
				}
				// It met what was known: the part before it stands, with its place in the table. When it
				// did not, that part is dropped rather than kept with a hole above it.
				if (!part.whole && part.readTo <= newest && reader.readTo < part.readTo) {
					for (var old in at) {
						// Newer than that and not seen again: the record is gone.
						if (at[old] > part.readTo || part.at[old] !== undefined) continue;
						var path = old.slice(old.indexOf('::') + 2);
						if (old.indexOf('done::') === 0) part.done[path] = true;
						else if (part.runs[path] || !reader.runs[path]) continue;
						else part.runs[path] = reader.runs[path];
						part.at[old] = at[old];
					}
					part.readTo = reader.readTo; part.whole = reader.whole;
					part.cursor = cursor; part.pages = pages;
				}
				adopt(part);
			});
		},
		older: function () {
			return serial(async function () {
				if (reader.whole) return;
				var res = await io.readPage(cursor);
				var part: Part = {
					runs: Object.assign({}, reader.runs), done: Object.assign({}, reader.done), at: Object.assign({}, at),
					readTo: reader.readTo, whole: false, cursor: cursor, pages: pages,
				};
				take(part, res);
				adopt(part);
			});
		},
		recheck: function (paths) {
			return serial(async function () {
				var seen: { [p: string]: true } = {};
				var want = (paths || []).filter(function (p) {
					if (!p || seen[p]) return false;
					seen[p] = true;
					return true;
				});
				want.sort(function (a, b) {
					var d = (checkedAt[a] || 0) - (checkedAt[b] || 0);
					if (d) return d;
					// Files are indexed in the order they were sent.
					return ((reader.runs[a] && reader.runs[a].started) || 0) - ((reader.runs[b] && reader.runs[b].started) || 0);
				});
				want = want.slice(0, INDEX_RUN_RECHECK_MAX);
				var stamp = ++checkSeq;
				var next = Object.assign({}, reader.runs);
				await Promise.all(want.map(function (path) {
					checkedAt[path] = stamp;
					return io.readRun(path).then(function (rec) {
						if (!rec) { delete next[path]; return; }
						var run = indexRunOf(rec);
						if (!run) return;
						if (!next[path] && !reader.whole && !(typeof rec.uploaded === 'number' && rec.uploaded >= reader.readTo)) return;
						next[path] = run.info;
						if (typeof rec.uploaded === 'number') at['run::' + path] = rec.uploaded;
					}, function () { /* could not be read: what is known stands */ });
				}));
				reader.runs = next;
			});
		},
		note: function (path, patch) {
			var next = Object.assign({}, reader.runs);
			next[path] = Object.assign({}, next[path], patch);
			reader.runs = next;
		},
	};
	return reader;
}

/**
 * Index of the first entry to draw. `start` is the window's oldest time (null or 0: the whole
 * list). The cut falls on an indexing row, so a chat with none is never cut, and what is held
 * back is always one piece at the top: nothing goes missing between two rows on screen.
 *
 * `shown` is the chat's own (a new one when the chat changes): the messages drawn while there was
 * no row to cut at. The first row that comes later must not take them away.
 */
export type ChatWindowShown = { from: number };
export function chatWindowCut(entries: DisplayEntry[], start: number | null, shown?: ChatWindowShown): number {
	if (!start) return 0;
	var cut = -1;
	for (var i = 0; i < entries.length; i++) {
		if (entries[i].kind !== 'indexing') continue;
		var t = displayEntryTime(entries[i]);
		if (t === undefined || t >= start) { cut = i; break; }
	}
	// No row in the window: nothing to make room for.
	if (cut < 0) {
		if (shown) for (var k = 0; k < entries.length; k++) {
			if (entries[k].kind !== 'message') continue;
			var kt = displayEntryTime(entries[k]);
			if (kt !== undefined && (!shown.from || kt < shown.from)) shown.from = kt;
		}
		return 0;
	}
	if (shown && shown.from) for (var s = 0; s < cut; s++) {
		if (entries[s].kind !== 'message') continue;
		var st = displayEntryTime(entries[s]);
		if (st !== undefined && st >= shown.from) { cut = s; break; }
	}
	// The messages right above the first row, as far as the window goes back.
	while (cut > 0 && entries[cut - 1].kind === 'message') {
		var mt = displayEntryTime(entries[cut - 1]);
		if (mt !== undefined && mt < start) break;
		cut--;
	}
	// An answer is not shown without its question, nor is a turn still under way held back.
	for (var j = 0; j < cut; j++) {
		var e = entries[j];
		if (e.kind !== 'message' || e.msg.isBackgroundTask) continue;
		var m = e.msg;
		if (m.isPending || m.isPendingQueued || m.isPendingInProcess || m.isSendingToServer) { cut = j; break; }
	}
	var first = entries[cut];
	if (cut > 0 && first.kind === 'message' && first.msg.role === 'assistant') {
		var above = entries[cut - 1];
		if (above.kind === 'message' && above.msg.role === 'user') cut--;
	}
	return cut;
}

/**
 * The window's next, older start: `step` more indexing rows than now, never past what was read
 * (`readTo`) and never past the oldest loaded chat message (`chatFrom`, 0 when the conversation
 * is loaded to its beginning), so rows and messages always arrive in their order. The same
 * value as `start` back means there is nothing more to show until a page is read. `start` null:
 * the first window. 0: everything.
 */
export function olderChatWindow(entries: DisplayEntry[], opts: {
	start: number | null; readTo: number; chatFrom?: number; step?: number;
}): number {
	var from = opts.start === null ? entries.length : chatWindowCut(entries, opts.start);
	var left = opts.step || INDEX_ROWS_STEP;
	var next = 0;
	for (var i = from - 1; i >= 0; i--) {
		if (entries[i].kind !== 'indexing') continue;
		var t = displayEntryTime(entries[i]);
		if (t === undefined || (opts.start !== null && t >= opts.start)) continue;
		if (--left > 0) continue;
		next = t;
		break;
	}
	next = Math.max(next, opts.readTo, opts.start === null ? 0 : (opts.chatFrom || 0));
	return opts.start === null ? next : Math.min(next, opts.start);
}

/** Pages of index records one pull at the top may read. The chat itself reads one when it opens and
 *  none after that: another user's files, or another AI's, give no row here, and paging until the
 *  chat could scroll read the whole table for nothing. */
export const INDEX_PAGES_PER_PULL = 3;

/**
 * What to read next for older history. Whichever ends later holds the older rows back: the
 * conversation as far as it is loaded (`chatFrom`, 0: no message has a time), or the index records
 * as far as they are read. `rowsShown`: the display list has an indexing row, so older messages
 * would be held back until the records are read that far.
 */
export function olderHistorySource(o: {
	chatWhole: boolean; chatFrom: number; indexWhole: boolean; readTo: number; indexPages: number; rowsShown: boolean;
}): 'index' | 'chat' | 'none' {
	if (!o.indexWhole && o.readTo >= (o.chatWhole ? 0 : o.chatFrom || Infinity)) {
		if (o.indexPages > 0) return 'index';
		if (o.rowsShown) return 'none';
	}
	return o.chatWhole ? 'none' : 'chat';
}

/**
 * True once per upward pull of a reader who is at the top already, where no scroll event comes
 * (always so in a chat too short to scroll). A wheel or a trackpad sends many events per pull.
 */
export function createTopPull(): { wheel: (deltaY: number, atTop: boolean) => boolean; touchStart: () => void; touchMove: (down: number, atTop: boolean) => boolean } {
	var lastWheel = 0;
	var touched = false;
	return {
		wheel: function (deltaY, atTop) {
			if (!(deltaY < 0)) return false;
			var now = Date.now(), fresh = now - lastWheel > 300;
			lastWheel = now;
			return fresh && atTop;
		},
		touchStart: function () { touched = false; },
		touchMove: function (down, atTop) {
			if (touched || down < 24 || !atTop) return false;
			touched = true;
			return true;
		},
	};
}

/** Time of the oldest loaded message of the conversation (0: none has one). */
export function oldestChatTime(messages: any[]): number {
	var oldest = 0;
	for (var i = 0; i < (messages || []).length; i++) {
		var m = messages[i];
		if (!m || m.isBackgroundTask || typeof m._ts !== 'number') continue;
		if (!oldest || m._ts < oldest) oldest = m._ts;
	}
	return oldest;
}
