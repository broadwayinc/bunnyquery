/**
 * Files sent from a chat, as one line where they were sent: "3 files uploaded" (owner, 2026-12-27).
 * Opened, it lists those files, and nothing about indexing: that is on the Files page. Files that
 * reach the bucket any other way (Files page, Sync, Reindex) are not in the conversation.
 *
 * One record per send, table __INDEXING__, index { bq_upload: <the user> }, so the line is there
 * after a reload and on another device.
 */
import { messageTimeMs } from './time';

export type ChatUploadFile = { path: string; name: string };
export type ChatUpload = { id: string; at: number; platform?: string; files: ChatUploadFile[] };

const UPLOAD_INDEX = 'bq_upload';
/** A path is about 100 bytes: a folder of thousands of files takes several records. */
const FILES_PER_RECORD = 500;
/** Less than this between the two clocks is the request's own time. */
const CLOCK_SLACK_MS = 5000;
const nameOf = (path: string) => path.split('/').pop() || path;
const uploadTable = () => ({ name: '__INDEXING__', access_group: 'authorized' });
// An index value takes letters and digits only.
const userCode = (userId: string) => String(userId || '').replace(/[^a-zA-Z0-9]/g, '');

export function newChatUpload(files: ChatUploadFile[], at: number, platform?: string): ChatUpload {
	return { id: Math.floor(at).toString(36) + Math.random().toString(36).slice(2, 10), at, platform, files };
}

/** What to hand postRecord, one after another, to keep this upload. */
export function chatUploadRecords(upload: ChatUpload, userId: string): any[] {
	const out: any[] = [];
	for (let i = 0; i < upload.files.length; i += FILES_PER_RECORD) {
		out.push({
			unique_id: ['upl', userCode(userId), upload.id, out.length].join('::'),
			table: uploadTable(),
			index: { name: UPLOAD_INDEX, value: userCode(userId) },
			data: { upload: upload.id, at: upload.at, written: Date.now(), platform: upload.platform || null, files: upload.files.slice(i, i + FILES_PER_RECORD).map((f) => f.path) },
		});
	}
	return out;
}

/** The getRecords query for a user's uploads. */
export const chatUploadQuery = (userId: string) => ({ table: uploadTable(), index: { name: UPLOAD_INDEX, value: userCode(userId) } });

/** The uploads behind these records, oldest first. */
export function chatUploadsOf(records: any[]): ChatUpload[] {
	const byId: { [id: string]: ChatUpload } = {};
	const sorted = (records || []).filter((r) => r && r.data && typeof r.data.upload === 'string' && typeof r.data.at === 'number' && Array.isArray(r.data.files))
		.sort((a, b) => Number(String(a.unique_id).split('::').pop()) - Number(String(b.unique_id).split('::').pop()));
	for (const r of sorted) {
		// This device's clock when it was written, against the server's: messages carry server times.
		const off = typeof r.uploaded === 'number' && typeof r.data.written === 'number' ? r.uploaded - r.data.written : 0;
		const u = byId[r.data.upload] || (byId[r.data.upload] = { id: r.data.upload, at: r.data.at + (Math.abs(off) > CLOCK_SLACK_MS ? off : 0), platform: r.data.platform || undefined, files: [] });
		for (const path of r.data.files) if (typeof path === 'string' && path) u.files.push({ path, name: nameOf(path) });
	}
	return Object.keys(byId).map((k) => byId[k]).filter((u) => u.files.length).sort((a, b) => a.at - b.at);
}

export const chatUploadLabel = (upload: ChatUpload): string =>
	upload.files.length === 1 ? '1 file uploaded' : upload.files.length + ' files uploaded';

/** After the first record is written: the line's time by the server's clock, which the messages
 *  carry (`saved`: what postRecord answered). */
export function chatUploadTime(at: number, record: any, saved: any): number {
	const off = saved && typeof saved.uploaded === 'number' ? saved.uploaded - record.data.written : 0;
	return Math.abs(off) > CLOCK_SLACK_MS ? at + off : at;
}

export type ChatRow = { kind: 'message'; msg: any; index: number } | { kind: 'upload'; upload: ChatUpload };

/**
 * The conversation as it is drawn: its messages, without the indexing passes the engine keeps among
 * them, and each upload before the first message sent after it. An upload older than the oldest
 * loaded message waits for the page it belongs to (`whole`: there is no older page).
 */
export function chatRows(messages: any[], uploads: ChatUpload[], o: { platform?: string; clearedAt?: number; whole?: boolean }): ChatRow[] {
	const waiting = (uploads || []).filter((u) => u.at > (o.clearedAt || 0) && (!u.platform || !o.platform || u.platform === o.platform));
	const rows: ChatRow[] = [];
	let next = 0;
	let started = false;
	(messages || []).forEach((msg, index) => {
		if (!msg || msg.isBackgroundTask) return;
		const at = messageTimeMs(msg);
		// An answer never has an upload between it and its question: its time is when it ended.
		if (at > 0 && msg.role === 'user') {
			if (!started && !o.whole) while (next < waiting.length && waiting[next].at < at) next++;
			while (next < waiting.length && waiting[next].at <= at) rows.push({ kind: 'upload', upload: waiting[next++] });
			started = true;
		}
		rows.push({ kind: 'message', msg, index });
	});
	while (next < waiting.length) rows.push({ kind: 'upload', upload: waiting[next++] });
	return rows;
}
