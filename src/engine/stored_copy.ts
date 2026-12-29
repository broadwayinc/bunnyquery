/**
 * The copy of a file that is already in the bucket: are its bytes the same as a new file's, when was
 * it uploaded, is it indexed (owner, 2026-12-28).
 *
 * WHY. "Same name, same size" was taken for "the same file", so an edited contract of the same size
 * (an .hwp or .doc grows in whole blocks) was skipped as a duplicate and the old text stayed; and
 * the "File already exists" question said neither when that file came nor whether it was read.
 *
 * HOW. Storage answers a one-byte read of the file's own link with its ETag (the md5 of a file sent
 * in one piece, as every upload here is) and its Last-Modified. The link is given only to someone who
 * may read the file, so this tells nobody whether a file they cannot see exists.
 *
 * Nothing here throws: what cannot be read is null, and the caller asks the user instead.
 */
import { FILE_INDEX_LABELS, type FileIndexState } from './index_steps';
import { RUN_RECORD_WORKING_STALE_MS } from './indexing_groups';

/** A link to read one stored file with (get-db, a plain presign: not the CDN address). */
export type StoredFileLink = (storagePath: string) => Promise<string>;

export type StoredFileInfo = { /** md5 in hex, or null when storage does not give one. */ md5: string | null; /** ms */ uploaded: number | null };

/** How long storage may take to answer about one file. */
const STORED_INFO_TIMEOUT_MS = 15_000;

export async function storedFileInfo(linkOf: StoredFileLink, storagePath: string): Promise<StoredFileInfo | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), STORED_INFO_TIMEOUT_MS); });
	try {
		return await Promise.race([askStorage(linkOf, storagePath), late]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

async function askStorage(linkOf: StoredFileLink, storagePath: string): Promise<StoredFileInfo | null> {
	try {
		const url = await linkOf(storagePath);
		if (!url) return null;
		const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, cache: 'no-store' });
		try { await res.arrayBuffer(); } catch { /* the headers are enough */ }
		if (!res.ok) return null;
		const tag = /^(?:W\/)?"?([0-9a-f]{32})"?$/i.exec(String(res.headers.get('ETag') || '').trim());
		const at = Date.parse(String(res.headers.get('Last-Modified') || ''));
		return { md5: tag ? tag[1].toLowerCase() : null, uploaded: at > 0 ? at : null };
	} catch {
		return null;
	}
}

/**
 * md5 of a file in hex (browsers have none built in), read 4 MB at a time. Everything it needs is
 * inside it: md5OfFile sends its source to a worker, so a file of hundreds of MB does not hold the page.
 */
async function md5Here(file: Blob): Promise<string> {
	const K = new Int32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
	for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
	const h = new Int32Array([0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]), w = new Int32Array(16);
	const PART = 4 * 1024 * 1024, size = file.size;
	const block = (v: DataView, at: number) => {
		for (let i = 0; i < 16; i++) w[i] = v.getInt32(at + i * 4, true);
		let a = h[0], b = h[1], c = h[2], d = h[3];
		for (let i = 0; i < 64; i++) {
			const r = i >> 4;
			const f = r === 0 ? (b & c) | (~b & d) : r === 1 ? (d & b) | (~d & c) : r === 2 ? b ^ c ^ d : c ^ (b | ~d);
			const g = r === 0 ? i : r === 1 ? (5 * i + 1) & 15 : r === 2 ? (3 * i + 5) & 15 : (7 * i) & 15;
			const x = (a + f + K[i] + w[g]) | 0, s = S[(r << 2) | (i & 3)];
			a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
		}
		h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
	};
	let tail = new Uint8Array(0);
	for (let from = 0; from < size; from += PART) {
		const buf = await file.slice(from, Math.min(size, from + PART)).arrayBuffer();
		const v = new DataView(buf), whole = buf.byteLength & ~63;
		for (let at = 0; at < whole; at += 64) block(v, at);
		tail = new Uint8Array(buf, whole);   // only the last part has one: PART is whole blocks
	}
	const end = new Uint8Array(tail.length < 56 ? 64 : 128), ev = new DataView(end.buffer);
	end.set(tail);
	end[tail.length] = 0x80;
	ev.setUint32(end.length - 8, (size * 8) >>> 0, true);
	ev.setUint32(end.length - 4, Math.floor(size / 536870912), true);
	for (let at = 0; at < end.length; at += 64) block(ev, at);
	let out = '';
	for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out += ((h[i] >>> (j * 8)) & 255).toString(16).padStart(2, '0');
	return out;
}

/** From this size the work is done in a worker; a page whose rules forbid one does it itself. */
const MD5_WORKER_FROM = 8 * 1024 * 1024;
export async function md5OfFile(file: Blob): Promise<string> {
	if (file.size >= MD5_WORKER_FROM && typeof Worker !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
		let url = '', worker: Worker | null = null;
		try {
			url = URL.createObjectURL(new Blob(['const md5=' + md5Here.toString() + ';onmessage=e=>md5(e.data).then(m=>postMessage(m),()=>postMessage(""))'], { type: 'text/javascript' }));
			const w = worker = new Worker(url);
			const got = await new Promise<string>((resolve) => {
				w.onmessage = (e) => resolve(String(e.data || ''));
				w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); resolve(''); };
				w.postMessage(file);
			});
			if (got) return got;
		} catch { /* below */ } finally {
			if (worker) worker.terminate();
			if (url) URL.revokeObjectURL(url);
		}
	}
	return md5Here(file);
}

/** Same bytes as the stored file? null: it could not be told. */
export async function sameAsStored(file: Blob, linkOf: StoredFileLink, storagePath: string): Promise<boolean | null> {
	const info = await storedFileInfo(linkOf, storagePath);
	if (!info || !info.md5) return null;
	try {
		return (await md5OfFile(file)) === info.md5;
	} catch {
		return null;
	}
}

/** What the "File already exists" question says of the stored file. */
export type StoredCopyDescription = { uploaded: number | null; state: FileIndexState | null; /** "Uploaded Dec 28, 2026, 3:37 PM · Indexed", '' when nothing is known. */ text: string };

export async function describeStoredCopy(skapi: any, service: string, storagePath: string, linkOf: StoredFileLink): Promise<StoredCopyDescription> {
	const doneMarker = async (): Promise<FileIndexState | null> => {
		try {
			const id = 'done::' + storagePath;
			const res = await skapi.getUniqueId({ service, unique_id: id }, { fetchMore: false, limit: 1 });
			return ((res && res.list) || []).some((r: any) => (r && typeof r === 'object' ? r.unique_id : r) === id) ? 'indexed' : null;
		} catch {
			return null;
		}
	};
	const run = (async (): Promise<FileIndexState | null> => {
		try {
			const res = await skapi.getRecords({ service, unique_id: 'run::' + storagePath });
			const d = res && res.list && res.list[0] && res.list[0].data;
			if (!d || typeof d !== 'object') return await doneMarker();
			if (d.status === 'working') return Date.now() - Number(d.started) < RUN_RECORD_WORKING_STALE_MS ? 'indexing' : null;
			return d.status === 'done' ? 'indexed' : d.status === 'error' ? 'failed' : d.status === 'cancelled' ? 'stopped' : null;
		} catch {
			return doneMarker();   // no run record: a file indexed before there were any
		}
	})();
	const [info, state] = await Promise.all([storedFileInfo(linkOf, storagePath), run]);
	const uploaded = info ? info.uploaded : null;
	const when = uploaded ? 'Uploaded ' + new Date(uploaded).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
	return { uploaded, state, text: [when, state ? FILE_INDEX_LABELS[state] : ''].filter(Boolean).join(' · ') };
}

/** The words of the "File already exists" question, one place for the site and the widget. */
export const OVERWRITE_QUESTION = {
	title: 'File already exists',
	hint: 'Replacing it removes the old file and everything read from it. To keep both, upload the new file under another name.',
	learned: 'Replacing it also removes what search has learned about this file from people\u2019s questions and corrections. Reading the old file again keeps it.',
	show: 'Show file',
	skip: 'Keep the old file',
	reindex: 'Read the old file again',
	overwrite: 'Replace with the new version',
	applyAll: 'Apply to all remaining files',
} as const;
