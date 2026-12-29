/**
 * Which of the files a turn came across does its ANSWER name?
 *
 * The links under an answer used to be everything the search returned, so files the
 * answer never used stood there too (2026-12-28). The provider does not say what an
 * answer was based on; the prompt has the model name the files it used, so what the
 * answer names is what is shown.
 *
 * Pure text matching. A page or a sheet is given only when the search returned it AND
 * the answer names it: a number in the text alone ("40 pages") never becomes a page.
 */

import { normalizeStoredPathTarget, normalizeTrailingInlineToken } from './links';

export type FoundFiles = {
	files: string[];
	hits: Array<{ path: string; page: number; sheet?: string }>;
	/** Named under a "file" or "path" key: used only when no file of that name is known for sure. */
	maybe?: string[];
	/** Tried by the model, and answered with "no such file": never linked. */
	absent?: string[];
	/** Read or returned by a call that worked: never absent, whatever failed on it besides. */
	read?: string[];
};

/** At most this many files, and this many pages or sheets, are linked under one answer. */
export const CITED_FILES_MAX = 8;

type Range = [number, number];
/** A page or sheet the text names, and where. */
type Item = { at: number; end: number; pages?: Range[]; sheet?: string; said?: boolean };
/** A file the text names, and where. `exact`: by a link or with its folder. */
type Place = { at: number; end: number; paths: string[]; exact: boolean; items: Item[] };

// A number of more than 5 digits is a serial, never a page.
const NUM = '\\d{1,5}(?!\\d)';
const RANGE = NUM + '(?:\\s{0,3}[-~]\\s{0,3}' + NUM + ')?';
const LIST = RANGE + '(?:\\s{0,3}(?:,|、|&|and|und|et|y|및|와|과)\\s{0,3}(?:and\\s{1,3})?' + RANGE + '){0,20}';
const START = '(^|[^\\p{L}\\p{N}])';
// "pages 3, 7 and 9" is a list; "page 7, 2 months" is page 7.
const PAGES_RE = new RegExp(
	START + '(?:(?:pages|pgs|pp|p[áa]ginas|p[áa]gs|seiten|страницы)\\.?\\s{0,3}:?\\s{0,3}(' + LIST + ')'
	+ '|(?:(?:page|pg|p|p[áa]gina|p[áa]g|seite|trang|halaman|стр(?:аниц[аеы])?|페이지|쪽|ページ)\\.?|s\\.)\\s{0,3}(?:no\\.?|number|nr\\.?|#)?\\s{0,3}:?\\s{0,3}(' + RANGE + '(?:\\s{0,3}(?:and|&|와|과)\\s{0,3}' + RANGE + '){0,20}))'
	+ '|(총|전체|total|共|全)?\\s?(' + LIST + ')\\s?(?:페이지|쪽|ページ|页|頁)(?!\\s?(?:중|분량|문서|짜리|로 된|로 구성))', 'giu');

/** What may stand between a file name and the page said of it, or the other way round. */
const TIED_RE = /^(?:[\s\p{P}\p{S}]|sheets?|tabs?|시트|탭|pages?|of|in|from|the|file|파일|에서|의)*$/iu;
const OF_RE = /(?:^|[^\p{L}])(?:of|in|from)(?:[^\p{L}]|$)|의/iu;
const TIED_MAX = 60;
/** "Source: " before a file, at the start of its line: what stands above it came from it. */
const SOURCE_RE = /(?:^|\n)[\s\p{P}\p{S}]*(?:sources?|files?|documents?|출처|근거|파일|문서)\s?:[\s\p{P}\p{S}]*$/iu;
const SHEET_BEFORE_RE = /(?:sheets?|tabs?|시트|탭)[\s"'`“(:]*$/, SHEET_AFTER_RE = /^["'`”)]*\s?(?:sheet|tab|시트|탭)/;

const DB_LINK_RE = /\[((?:[^\[\]\n]|\[[^\[\]\n]{0,300}\]){0,300})\]\(db:((?:[^()\n"]|\([^()\n"]*\))+)(?:"[^"\n]*")?\)/g;
const HAS_EXTENSION = /\.(?=[A-Za-z0-9]{1,8}$)[0-9]*[A-Za-z][A-Za-z0-9]*$/;

/** One spelling for the comparison. The same for the text and for the names looked for in it. */
function plain(text: string): string {
	return String(text || '').normalize('NFC')
		.replace(/\\([\\`*_{}\[\]()#+\-.!~|&])/g, '$1')
		.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, function (_m, e) { return e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'nbsp' ? ' ' : "'"; })
		.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\uff5e\u223c\u301c]/g, '~').replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u200b\u2060\ufeff*]/g, '')
		.replace(/[^\S\n]+/g, ' ').toLowerCase();
}

function baseName(path: string): string {
	var segs = path.split('/').filter(Boolean);
	return segs.length ? segs[segs.length - 1] : '';
}

function isWordChar(ch: string): boolean {
	return !!ch && /[\p{L}\p{N}]/u.test(ch);
}

/** Where `name` stands in `text` as a whole name, not as the end or start of a longer one. */
function placesOf(text: string, name: string): number[] {
	var out: number[] = [];
	for (var at = text.indexOf(name); name && at !== -1; at = text.indexOf(name, at + name.length)) {
		var end = at + name.length, before = text.charAt(at - 1), after = text.charAt(end);
		// "_a.pdf_" is a.pdf in italics; "my_a.pdf" is another name
		if (before === '_' || before === '-') before = isWordChar(text.charAt(at - 2)) ? 'x' : '';
		if (after === '_') after = isWordChar(text.charAt(end + 1)) ? 'x' : '';
		// "a.pdf에서" is a.pdf with a Korean particle; "a.pdfx" is another name
		if (isWordChar(before) || /[a-z0-9]/.test(after)) continue;
		out.push(at);
	}
	return out;
}

function pageItems(text: string): Item[] {
	var out: Item[] = [], m: RegExpExecArray | null;
	// "3/12페이지" is page 3 of 12
	text = text.replace(/(\d{1,5})(\s?\/\s?\d{1,5})(?=\s?(?:페이지|쪽|ページ|页|頁))/g, function (_all, n: string, of: string) { return new Array(of.length + 1).join(' ') + n; });
	PAGES_RE.lastIndex = 0;
	while ((m = PAGES_RE.exec(text)) !== null) {
		// "총 12페이지" says how many there are
		if (m[4]) continue;
		var ranges: Range[] = [], part = /(\d+)(?:\s*[-~]\s*(\d+))?/g, r: RegExpExecArray | null;
		while ((r = part.exec(m[2] || m[3] || m[5])) !== null) ranges.push([Number(r[1]), Number(r[2] || r[1])]);
		out.push({ at: m.index + (m[1] ? m[1].length : 0), end: m.index + m[0].length, pages: ranges });
	}
	return out;
}

/** `said`: the word sheet stands beside it, so it is no ordinary word of the sentence. */
function sheetItems(text: string, sheets: string[]): Item[] {
	var out: Item[] = [], i: number;
	// "매출 상세" does not also name "매출"
	var names = sheets.map(function (sheet) { return { sheet: sheet, name: plain(sheet).trim() }; }).sort(function (a, b) { return b.name.length - a.name.length; });
	for (i = 0; i < names.length; i++) {
		var name = names[i].name, at = placesOf(text, name);
		for (var j = 0; j < at.length; j++) {
			var end = at[j] + name.length;
			var said = SHEET_BEFORE_RE.test(text.slice(Math.max(0, at[j] - 12), at[j])) || SHEET_AFTER_RE.test(text.slice(end, end + 10));
			// a sheet called "1" is named only where the word sheet stands beside it
			if (!said && (name.length < 2 || /^\d+$/.test(name))) continue;
			out.push({ at: at[j], end: end, sheet: names[i].sheet, said: said });
			text = text.slice(0, at[j]) + new Array(name.length + 1).join('\u0000') + text.slice(end);
		}
	}
	out.sort(function (a, b) { return a.at - b.at; });
	// "sheets A and B" says it of both
	for (i = 1; i < out.length; i++) if (out[i - 1].said && /^["'`”]*\s?(?:,|&|and|와|과|및)\s?["'`“]*$/.test(text.slice(out[i - 1].end, out[i].at))) out[i].said = true;
	return out;
}

/** A table with a page column says "3", not "page 3": say it in the cell. */
function pagesInTables(text: string): string {
	if (text.indexOf('|') === -1) return text;
	var lines = text.split('\n'), col = -1;
	for (var i = 0; i < lines.length; i++) {
		if (lines[i].indexOf('|') === -1) { col = -1; continue; }
		if (i + 1 < lines.length && /^[\s|:-]*-[\s|:-]*$/.test(lines[i + 1])) {
			col = -1;
			var head = lines[i].split('|');
			for (var h = 0; h < head.length; h++) if (/^\s*(?:pages?|p\.?|pp\.?|seiten?|p[áa]ginas?|페이지|쪽|ページ|页码?|頁)\s*$/.test(head[h])) col = h;
			i++;
			continue;
		}
		if (col === -1) continue;
		var cells = lines[i].split('|');
		if (cells[col] && /^\s*\d[\d\s,~-]*$/.test(cells[col])) { cells[col] = ' pages ' + cells[col].trim() + ' '; lines[i] = cells.join('|'); }
	}
	return lines.join('\n');
}

/** Is this search result the page or sheet the text names? */
function isNamed(h: FoundFiles['hits'][0], x: Item): boolean {
	return h.sheet ? x.sheet === h.sheet : !!x.pages && x.pages.some(function (r) { return h.page >= r[0] && h.page <= r[1]; });
}

/**
 * The part of `found` that `answer` names, in the order it names them. A file whose
 * page is not named is in `files`; one with named pages or sheets is in `hits`.
 */
export function filesNamedInAnswer(answer: string, found: FoundFiles): FoundFiles {
	var out: FoundFiles = { files: [], hits: [] };
	var i: number, j: number, k: number;
	if (!answer) return out;

	// The files of the turn, one entry per file: a Mac stores Korean names decomposed, the
	// model writes them composed.
	var known: Record<string, string> = Object.create(null), paths: string[] = [];
	var hitsOf: Record<string, FoundFiles['hits']> = Object.create(null);
	var sheets: string[] = [];
	var know = function (p: string): string {
		var key = p.normalize('NFC');
		if (known[key] === undefined) { known[key] = p; paths.push(p); }
		return known[key];
	};
	for (i = 0; i < found.hits.length; i++) {
		var hit = found.hits[i], hp = know(hit.path);
		(hitsOf[hp] = hitsOf[hp] || []).push(hit);
		if (hit.sheet && sheets.indexOf(hit.sheet) === -1) sheets.push(hit.sheet);
	}
	for (i = 0; i < found.files.length; i++) know(found.files[i]);
	if (found.maybe && found.maybe.length) {
		var certain: Record<string, true> = Object.create(null);
		for (i = 0; i < paths.length; i++) certain[baseName(paths[i]).normalize('NFC')] = true;
		for (i = 0; i < found.maybe.length; i++) if (!certain[baseName(found.maybe[i]).normalize('NFC')]) know(found.maybe[i]);
	}

	/** The file a written path means: itself, or the found one whose folder was left out. */
	var filesAt = function (written: string): string[] {
		var key = written.normalize('NFC');
		if (known[key] !== undefined) return [known[key]];
		var ends = paths.filter(function (p) { var n = p.normalize('NFC'); return n.length > key.length && n.slice(-key.length - 1) === '/' + key; });
		return ends.length ? ends : [written];
	};

	// Links first: each becomes a mark, so neither its label nor its path is read as text.
	var links: Array<{ paths: string[]; label: string }> = [];
	var mark = function (p: string[], label: string): string { links.push({ paths: p, label: label }); return '\u0001' + (links.length - 1) + '\u0002'; };
	var text = answer.replace(/[\u0000-\u0002]/g, '').replace(DB_LINK_RE, function (_all, label: string, target: string) {
		var p = normalizeStoredPathTarget(target).replace(/#t=\d{1,6}(?:\.\d{1,3})?$/, '');
		return p ? mark(filesAt(p), label) : label;
	});
	if (text.indexOf('src::') !== -1) {
		text = text.replace(/([`"'])src::([^`"'\n\u0001]+)\1/g, function (all, q: string, p: string) {
			p = normalizeStoredPathTarget(p);
			return known[p.normalize('NFC')] !== undefined || (HAS_EXTENSION.test(p) && !/^https?:/i.test(p)) ? q + mark(filesAt(p), '') + q : all;
		});
		// Without quotes a name with spaces ends where a file of this turn ends, else at the space.
		var byLength = paths.slice().sort(function (a, b) { return b.length - a.length; });
		var seenIds = 0;
		text = text.replace(/src::([^\n\u0001]{1,400})/g, function (all, rest: string) {
			if (++seenIds > 500) return all;
			var line = rest.normalize('NFC'), pieces = line.split('src::'), done = '';
			for (var n = 0; n < pieces.length; n++) {
				var piece = pieces[n], hitPath = '';
				for (var b = 0; b < byLength.length && !hitPath; b++) if (piece.indexOf(byLength[b].normalize('NFC')) === 0) hitPath = byLength[b];
				if (hitPath) { done += mark([hitPath], '') + piece.slice(hitPath.normalize('NFC').length); continue; }
				var word = normalizeTrailingInlineToken((/^\S+/.exec(piece) || [''])[0]);
				done += HAS_EXTENSION.test(word) && !/^https?:/i.test(word) ? mark(filesAt(normalizeStoredPathTarget(word)), '') + piece.slice(word.length) : piece;
			}
			return done;
		});
	}
	text = pagesInTables(plain(text));

	// Then the names in the text, longer before shorter, and what was found is blanked:
	// "2024 lease.pdf" does not also name "lease.pdf".
	var places: Place[] = [], m: RegExpExecArray | null, markRe = /\u0001(\d+)\u0002/g;
	while ((m = markRe.exec(text)) !== null) {
		var link = links[Number(m[1])], label = pagesInTables(plain(link.label));
		places.push({ at: m.index, end: m.index + m[0].length, paths: link.paths, exact: true, items: pageItems(label).concat(sheetItems(label, sheets)) });
	}
	var blank = function (s: string): string { return new Array(s.length + 1).join('\u0000'); };
	text = text.replace(markRe, blank);
	var byName: Record<string, string[]> = Object.create(null);
	for (i = 0; i < paths.length; i++) {
		var base = plain(baseName(paths[i])).trim();
		if (base) (byName[base] = byName[base] || []).push(paths[i]);
	}
	var names = Object.keys(byName).sort(function (a, b) { return b.length - a.length; });
	for (i = 0; i < names.length; i++) {
		var at = placesOf(text, names[i]);
		if (!at.length) continue;
		var pieces: string[] = [], from = 0;
		for (j = 0; j < at.length; j++) {
			var end = at[j] + names[i].length, mine = byName[names[i]], exact = false;
			if (text.charAt(at[j] - 1) === '/' && /[^\s\u0000"'`(\[]/.test(text.charAt(at[j] - 2))
				// "a.pdf/b.pdf" are two files
				&& !names.some(function (n) { return text.slice(Math.max(0, at[j] - 1 - n.length), at[j] - 1) === n; })) {
				// "2024/lease.pdf": the file in that folder, and no other of that name
				var best = 0, depth = mine.map(function (p) {
					var dirs = plain(p).split('/').filter(Boolean).slice(0, -1), tail = '', n = 0;
					while (n < dirs.length) {
						tail = dirs[dirs.length - 1 - n] + '/' + tail;
						if (text.slice(Math.max(0, at[j] - tail.length), at[j]) !== tail) break;
						n++;
					}
					best = Math.max(best, n);
					return n;
				});
				mine = best ? mine.filter(function (_p, n) { return depth[n] === best; }) : [];
				exact = true;
			}
			if (mine.length) places.push({ at: at[j], end: end, paths: mine, exact: exact, items: [] });
			pieces.push(text.slice(from, at[j]), blank(names[i]));
			from = end;
		}
		text = pieces.join('') + text.slice(from);
	}
	if (!places.length) return out;
	places.sort(function (a, b) { return a.at - b.at; });

	// Two files of one name in two folders: when the answer links one or gives its folder,
	// the bare name elsewhere means that one.
	var sure: Record<string, true> = Object.create(null);
	for (i = 0; i < places.length; i++) if (places[i].exact) places[i].paths.forEach(function (p) { sure[p] = true; });
	for (i = 0; i < places.length; i++) {
		if (places[i].exact || places[i].paths.length < 2) continue;
		var named = places[i].paths.filter(function (p) { return sure[p]; });
		if (named.length) places[i].paths = named;
	}

	// Each page or sheet belongs to the file it stands beside, else to the last one named.
	var items = pageItems(text).concat(sheetItems(text, sheets)).sort(function (a, b) { return a.at - b.at; });
	var tied = function (a: number, b: number): string | null {
		if (b < a || b - a > TIED_MAX) return null;
		var s = text.slice(a, b);
		return TIED_RE.test(s) ? s : null;
	};
	var has = function (pl: Place, it: Item): boolean {
		return pl.paths.some(function (p) { return (hitsOf[p] || []).some(function (h) { return isNamed(h, it); }); });
	};
	var itemAfter = function (pl: Place, i: number): boolean {
		for (var n = i + 1; n < items.length; n++) if (items[n].at >= pl.end) return tied(pl.end, items[n].at) !== null;
		return false;
	};
	for (i = 0, k = -1; i < items.length; i++) {
		var it = items[i];
		while (k + 1 < places.length && places[k + 1].at < it.at) k++;
		var prev: Place | undefined = places[k], next: Place | undefined = places[k + 1], owner = prev || next;
		if (prev && next) {
			var behind = tied(prev.end, it.at), ahead = tied(it.end, next.at);
			if (ahead !== null && ahead.indexOf('\n') !== -1) ahead = null;
			var lineAt = text.lastIndexOf('\n', it.at - 1) + 1, lineEnd = text.indexOf('\n', it.at);
			var above = prev.at < lineAt, sameLine = lineEnd === -1 || next.at < lineEnd;
			if (above && sameLine && (/^\s*\|/.test(text.slice(lineAt, lineAt + 20)) || behind === null || !itemAfter(next, i))) owner = next;
			else if (ahead !== null && OF_RE.test(ahead)) owner = next;
			// "p.3 a.pdf, p.7 b.pdf"
			else if (behind !== null && ahead !== null && /[,;\n]/.test(behind) && /^[ "'`]*$/.test(ahead)) owner = next;
			else if (behind === null && ahead !== null && !(itemAfter(next, i) && !/\(\s*$/.test(ahead))) owner = next;
			// "Rent 5 (p. 3)." and under it "Source: a.pdf"
			else if (behind === null && above && !sameLine && SOURCE_RE.test(text.slice(Math.max(0, next.at - 40), next.at))) owner = next;
			var other: Place = owner === prev ? next : prev;
			if (!has(owner, it) && has(other, it) && (it.sheet || tied(owner === prev ? prev.end : it.end, owner === prev ? it.at : next.at) === null)) owner = other;
		}
		owner.items.push(it);
	}

	// What stands under the answer.
	var order: string[] = [], shown: Record<string, FoundFiles['hits']> = Object.create(null);
	for (i = 0; i < places.length; i++) {
		var pl = places[i];
		// "(q.xlsx, sheet Summary)": then "rent" in the sentence is not the sheet Rent
		if (pl.items.some(function (x) { return !!x.said; })) pl.items = pl.items.filter(function (x) { return !x.sheet || x.said; });
		var hitsNamed = pl.paths.map(function (p) {
			return (hitsOf[p] || []).filter(function (h) {
				return pl.items.some(function (x) {
					return isNamed(h, x);
				});
			});
		});
		// one name, several files: the page tells which
		var told = pl.paths.length > 1 && hitsNamed.some(function (h) { return h.length > 0; });
		for (j = 0; j < pl.paths.length; j++) {
			if (told && !hitsNamed[j].length) continue;
			var path = pl.paths[j];
			if (!shown[path]) { shown[path] = []; order.push(path); }
			for (k = 0; k < hitsNamed[j].length; k++) if (shown[path].indexOf(hitsNamed[j][k]) === -1) shown[path].push(hitsNamed[j][k]);
		}
	}
	if (found.absent && found.absent.length) {
		var absent: Record<string, true> = Object.create(null);
		for (i = 0; i < found.absent.length; i++) absent[found.absent[i].normalize('NFC')] = true;
		for (i = 0; found.read && i < found.read.length; i++) delete absent[found.read[i].normalize('NFC')];
		order = order.filter(function (p) { return !absent[p.normalize('NFC')] || !!hitsOf[p]; });
	}
	for (i = 0; i < order.length && i < CITED_FILES_MAX; i++) {
		var room = CITED_FILES_MAX - out.hits.length, list = shown[order[i]];
		if (list.length && room > 0) out.hits = out.hits.concat(list.slice(0, room));
		else out.files.push(order[i]);
	}
	return out;
}
