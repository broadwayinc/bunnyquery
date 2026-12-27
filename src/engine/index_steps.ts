/**
 * One file's indexing, for the Files page's details (owner, 2026-12-27: the chats no longer show
 * indexing). Its state in one word, its steps, and what a stop has to cancel. Neither needs a chat.
 */
import { chatEngineConfig } from './config';
import {
	bgIndexingQueueName, buildHistoryItemFullId, extractClaudeText, extractOpenAIText, getChatHistory,
	INDEXING_COMPLETE_MARKER, EMPTY_INDEXING_REPLY,
} from './requests';
import { getErrorMessage, isErrorResponseBody } from './errors';
import { isResponsesPlatform, type AiPlatformName } from './platforms';
import { isIndexingRequestText, listedRequestText, parseIndexingRequestText } from './history';
import { readPages } from './paging';
import { formatIndexDuration, requestIdTimeMs } from './time';
import { INDEX_STOPPED_REASON, indexRunStopped, missingContentText, runRecordDurationMs, type RunStubInfo } from './indexing_groups';
import { linkedRowLabel } from './identical';
import type { IndexQueueSnapshot } from './host';

export type IndexStep = {
	id: string;
	/** When it was queued (the request id's own time), or 0. */
	at: number;
	/** 'unread': its answer could not be fetched now. Says nothing about the step. */
	state: 'done' | 'running' | 'waiting' | 'error' | 'stopped' | 'unread';
	/** What the AI answered, or the error. */
	text: string;
};

const isGone = (err: any) => /NOT_EXISTS|not exist/i.test(String((err && (err.code || err.message)) || err || ''));

/** The request ids of a file's steps, newest first. */
export async function listIndexSteps(service: string, storagePath: string): Promise<string[]> {
	const list = chatEngineConfig().listIndexPasses;
	if (typeof list !== 'function') return [];
	const ids = (await list(service, storagePath)) || [];
	// Request ids sort by time.
	return ids.filter((x) => typeof x === 'string' && !!x).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

/** The steps behind these ids, in their order. One that no longer exists is left out. */
export async function readIndexSteps(p: { service: string; owner: string; platform: AiPlatformName; ids: string[] }): Promise<IndexStep[]> {
	const lookup = chatEngineConfig().csrHistoryItemLookup;
	if (typeof lookup !== 'function') return [];
	const steps = await Promise.all(p.ids.map(async (id): Promise<IndexStep | null> => {
		const step = (state: IndexStep['state'], text = ''): IndexStep => ({ id, at: requestIdTimeMs(id) || 0, state, text });
		let body: any;
		try { body = await lookup(buildHistoryItemFullId(p.platform, p.service, id), p.service, p.owner); }
		catch (err) { return isGone(err) ? null : step('unread'); }
		if (body && typeof body === 'object' && typeof body.status === 'string' && 'in_queue' in body) {
			if (body.status === 'running') return step('running');
			if (body.status === 'pending') return step('waiting');
			if (body.status === 'cancelled') return step('stopped');
		}
		if (isErrorResponseBody(body)) return step('error', getErrorMessage(body));
		const answer = (isResponsesPlatform(p.platform) ? extractOpenAIText(body) : extractClaudeText(body)) || '';
		return step('done', answer.split(INDEXING_COMPLETE_MARKER).join('').trim() || EMPTY_INDEXING_REPLY);
	}));
	return steps.filter((s): s is IndexStep => !!s);
}

export type QueuedIndexPass = { id: string; path: string; name: string; running: boolean };

/** Every indexing request in a user's queue, to its end. Waiting first, then running: a request
 *  only moves that way, so one that starts between the two reads is still seen. */
export async function listQueuedIndexPasses(p: { service: string; owner: string; platform: AiPlatformName; userId?: string }): Promise<QueuedIndexPass[]> {
	const queue = bgIndexingQueueName(p.userId, p.service);
	const found: { [id: string]: QueuedIndexPass } = {};
	for (const status of ['pending', 'running'] as const) {
		await readPages((o) => getChatHistory(
			{ service: p.service, owner: p.owner, platform: p.platform, queue, status, compact: true, queue_exact: true }, o as any,
		) as Promise<any>, (res) => {
			for (const item of (res && res.list) || []) {
				const text = listedRequestText(item);
				const ref = text && isIndexingRequestText(text) ? parseIndexingRequestText(text) : null;
				if (ref && item.id) found[item.id] = { id: item.id, path: ref.path || '', name: ref.name || '', running: status === 'running' };
			}
		}, { limit: 50 });
	}
	return Object.keys(found).map((id) => found[id]);
}

// ---- how a file is doing ------------------------------------------------------------

export type FileIndexState = 'queued' | 'indexing' | 'indexed' | 'incomplete' | 'failed' | 'stopped' | 'none';
export type FileIndexStatus = { state: FileIndexState; label: string; /** Why, or how long it took. */ note: string };

export const FILE_INDEX_LABELS: { [k in FileIndexState]: string } = {
	queued: 'Queued', indexing: 'Indexing', indexed: 'Indexed', incomplete: 'Incomplete', failed: 'Failed', stopped: 'Stopped', none: 'Not indexed',
};

// Files seen running since they entered the queue. A long file is read in several requests, and
// between two of them the next one waits: that is not "Queued" again.
const seenRunning: { [key: string]: number } = {};   // when it was seen last

/** Is this file waiting for its turn, as far as the last look at the queue says? `ownRunOpen`: its
 *  record says this user's run is open, given as the time that run was queued when that is known. */
export function isFileQueued(service: string, path: string, live: IndexQueueSnapshot | null | undefined, ownRunOpen?: boolean | number): boolean {
	const key = service + '|' + path;
	const name = path.split('/').pop() || path;
	if (!live) return false;
	const inQueue = !!(live.keys[path] || live.keys[name]);
	if (live.running && (live.running[path] || live.running[name])) { seenRunning[key] = Date.now(); return false; }
	if (live.checked && !inQueue) { delete seenRunning[key]; return false; }
	// Queued again since: that is a run of its own.
	if (typeof ownRunOpen === 'number' && ownRunOpen > (seenRunning[key] || 0)) delete seenRunning[key];
	if (seenRunning[key] || !live.runningChecked) return false;
	// The look lists the first files only: in a longer line, an open run of this user waits too.
	return inQueue || (!live.checked && !!ownRunOpen);
}

/** A file's state from its run record and the last look at the user's queue. */
export function fileIndexStatus(p: { service: string; path: string; run?: RunStubInfo | null; live?: IndexQueueSnapshot | null; userId?: string }): FileIndexStatus {
	const run = p.run;
	const own = !!run && run.status === 'working' && (!run.queue || run.queue === bgIndexingQueueName(p.userId, p.service));
	const is = (state: FileIndexState, note = ''): FileIndexStatus => ({ state, label: FILE_INDEX_LABELS[state], note });
	if (isFileQueued(p.service, p.path, p.live, own && (run!.started || true))) return is('queued');
	if (p.live && (p.live.keys[p.path] || p.live.keys[p.path.split('/').pop() || p.path])) return is('indexing');
	if (!run) return is('none');
	if (run.status === 'working') return indexRunStopped(run, undefined, !own) ? is('failed', INDEX_STOPPED_REASON) : is('indexing');
	if (run.status === 'error') return is('failed', run.error || 'Indexing failed.');
	if (run.status === 'cancelled') return is('stopped', 'Indexing was stopped. Reindex the file to read all of it.');
	const missing = missingContentText(run.missing);
	if (missing) return is('incomplete', missing);
	if (run.linked && run.alias_of) return is('indexed', linkedRowLabel(run.alias_of, run.link_ms));
	const took = formatIndexDuration(runRecordDurationMs(run));
	return is('indexed', took ? 'Indexed in ' + took : '');
}
