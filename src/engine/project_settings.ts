/**
 * The project's BunnyQuery settings, held as a record in the project's own
 * database rather than on the skapi service record.
 *
 * WHY A RECORD. The upload access group used to live on the service record as
 * `default_access_group`, which was ALSO the skapi SDK's project-wide default
 * for `table.access_group`. One field meant two things: "what BunnyQuery indexes
 * new files at" and "what every SDK record call on this project defaults to".
 * That coupling is gone. The SDK no longer has a project default at all, so this
 * setting needs a home of its own, and a plain public record in the customer's
 * own project is one every client can already reach with the calls it has.
 *
 * SHAPE. One record per project, holding an OBJECT rather than a single value:
 *
 *     unique_id: 'bq::settings'
 *     table:     { name: '__SETTINGS__', access_group: 'public' }
 *     data:      { upload_access_group: 'authorized' }
 *
 * One record and one fetch covers every present and future project setting. A
 * second setting is a new key, not a new record, so the "wait for settings
 * before the first upload" hand-off below never has to become several waits.
 *
 * WHY PUBLIC. The widget reads this, and the widget frequently runs before there
 * is any session. Group 0 is the only group an unauthenticated caller is served
 * (`check_rec_access` returns immediately for "00" and refuses the rest). Note
 * this is NOT sufficient on its own: skapi's `require_login` gate refuses ALL
 * database reads from a signed-out visitor, and it defaults to true, so on most
 * projects a signed-out widget still cannot read this and falls back to the
 * default. That is survivable because the only thing a signed-out visitor could
 * do with the value is upload, which they cannot do either.
 *
 * WHY THE VALUE MATTERS. The file BYTES are not what the access group controls.
 * BunnyQuery uploads to db storage, whose object key carries no access group and
 * whose read path performs no access check. What carries the group is the
 * RECORDS: the `src::` file record in `file_summaries`, the `run::`/`done::`
 * markers in `__INDEXING__`, and every content record the indexing agent
 * extracts. Those are what a chat answers from, so those are what decide who the
 * file is visible to. The same value is also handed to the chat system prompt as
 * `indexAccessGroup`, because a record written under a different group is in a
 * different table and never comes back with the rest of the file.
 *
 * TRANSPORT-FREE, like the rest of the engine. The store never imports a skapi
 * instance; the consumer injects a reader. See configureProjectSettings.
 */

/** The three NAMED access groups a BunnyQuery upload may be recorded at. */
export type NamedUploadAccessGroup = 'public' | 'authorized' | 'private';

/**
 * The access groups a BunnyQuery upload may be recorded at: the three named
 * groups, or an ACCESS LEVEL from 2 to 99 (owner, 2026-12-09).
 *
 * An access level is skapi's own numbered group: a record at level N is read by
 * users whose account access group is N or higher (the project owner and admins
 * read every level). 0 and 1 are not levels here, they are 'public' and
 * 'authorized' under their names, so one group is never spelled two ways. 99 is
 * "admins only".
 */
export type UploadAccessGroup = NamedUploadAccessGroup | number;

export const UPLOAD_ACCESS_GROUPS: NamedUploadAccessGroup[] = ['public', 'authorized', 'private'];

/** The lowest and highest access LEVEL a file can be given (0 and 1 have names). */
export const MIN_UPLOAD_ACCESS_LEVEL = 2;
export const MAX_UPLOAD_ACCESS_LEVEL = 99;

/**
 * What the project's upload-access setting may be: one of the groups above, or
 * 'ask' to be prompted per upload.
 */
export type ProjectAccessSetting = UploadAccessGroup | 'ask';

/**
 * `authorized` is the default because it is what every record written before
 * this setting existed was hardcoded to. A project that never opens the setting
 * keeps exactly the visibility it already had. It is also what the abandoned
 * `default_access_group` service field was seeded to at project creation, so a
 * project carrying that old value reads the same before and after the move.
 */
export const DEFAULT_UPLOAD_ACCESS_GROUP: UploadAccessGroup = 'authorized';

/** Where the settings record lives. Shared so no client re-derives it. */
export const PROJECT_SETTINGS_TABLE = '__SETTINGS__';
export const PROJECT_SETTINGS_UNIQUE_ID = 'bq::settings';
export const PROJECT_SETTINGS_ACCESS_GROUP = 'public';

export const UPLOAD_ACCESS_LABELS: Record<NamedUploadAccessGroup, string> = {
	public: 'Public',
	authorized: 'Signed in users',
	private: 'Only me',
};

export const UPLOAD_ACCESS_HINTS: Record<NamedUploadAccessGroup, string> = {
	public: 'Anyone can ask about this file, including visitors who are not logged in.',
	authorized: 'Only users signed in to this project can ask about this file.',
	private: 'Only you can ask about this file.',
};

/** Menu/modal option list of the NAMED groups, in the order they should be shown. */
export const UPLOAD_ACCESS_OPTIONS = UPLOAD_ACCESS_GROUPS.map((value) => ({
	value,
	label: UPLOAD_ACCESS_LABELS[value],
	hint: UPLOAD_ACCESS_HINTS[value],
}));

/** True for an access LEVEL (an integer 2 to 99), the numbered groups. */
export function isUploadAccessLevel(value: any): value is number {
	return typeof value === 'number' && Number.isInteger(value)
		&& value >= MIN_UPLOAD_ACCESS_LEVEL && value <= MAX_UPLOAD_ACCESS_LEVEL;
}

/** A group's label for any group, numbered ones included ("Access level 5 and above"). */
export function uploadAccessLabel(group: UploadAccessGroup | null | undefined): string {
	if (typeof group === 'number') {
		return group >= MAX_UPLOAD_ACCESS_LEVEL ? 'Admins only (level 99)' : `Access level ${group} and above`;
	}
	return UPLOAD_ACCESS_LABELS[(group || DEFAULT_UPLOAD_ACCESS_GROUP) as NamedUploadAccessGroup] || UPLOAD_ACCESS_LABELS.authorized;
}

/** A group's one-line explanation, numbered ones included. */
export function uploadAccessHint(group: UploadAccessGroup | null | undefined): string {
	if (typeof group === 'number') {
		return group >= MAX_UPLOAD_ACCESS_LEVEL
			? 'Only the project owner and admins (access level 99) can ask about this file.'
			: `Only users with access level ${group} or higher can ask about this file.`;
	}
	return UPLOAD_ACCESS_HINTS[(group || DEFAULT_UPLOAD_ACCESS_GROUP) as NamedUploadAccessGroup] || UPLOAD_ACCESS_HINTS.authorized;
}

/**
 * The skapi access level a group needs to be read: 0 for public, 1 for
 * authorized, N for a level, and null for private (only its own user reads it).
 */
export function uploadAccessLevelOf(group: UploadAccessGroup | null | undefined): number | null {
	if (group === 'private') return null;
	if (group === 'public') return 0;
	if (typeof group === 'number') return group;
	return 1;
}

/**
 * A group as a skapi record's `table.access_group` (skapi-js maps the names to 0
 * and 1 itself; a level is sent as its number).
 */
export function recordAccessGroupOf(group: UploadAccessGroup | null | undefined): 'public' | 'authorized' | 'private' | number {
	return group === null || group === undefined ? DEFAULT_UPLOAD_ACCESS_GROUP as 'authorized' : group;
}

/**
 * The group a STORED record carries, as an upload group, or null when it is not
 * one (absent, or a value no BunnyQuery client writes). Records come back with
 * `table.access_group` as a number (0, 1, N) or 'private'; older clients wrote
 * the names. A re-index, an overwrite and an access change read the file's group
 * through this, so a file at level 5 keeps level 5 instead of falling back to the
 * project default.
 */
export function uploadAccessGroupOfRecord(value: any): UploadAccessGroup | null {
	if (value === 'private') return 'private';
	if (value === 0 || value === '0' || value === 'public') return 'public';
	if (value === 1 || value === '1' || value === 'authorized') return 'authorized';
	if (value === 'admin') return MAX_UPLOAD_ACCESS_LEVEL;
	const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
	return isUploadAccessLevel(n) ? n : null;
}

/**
 * Whether a user may upload (or change data) where files are recorded at `group`
 * (owner, 2026-12-09): a user whose access level is BELOW a numbered group cannot
 * upload or alter anything there, and the chat hides its attachment button. The
 * named groups keep their old rule (any signed-in user), and 'ask' lets the user
 * choose a group they can write. The project owner and admins write anywhere.
 *
 * `userLevel` is the signed-in user's account access group (skapi profile
 * `access_group`); null or undefined means signed out, who never uploads.
 */
export function canUploadAtAccessGroup(
	setting: ProjectAccessSetting | null | undefined,
	userLevel: number | null | undefined,
	isOwner?: boolean,
): boolean {
	if (isOwner) return true;
	if (typeof userLevel !== 'number' || !Number.isFinite(userLevel)) return false;
	if (typeof setting === 'number') return userLevel >= setting;
	return true;
}

/** The settings record's `data`. Open-ended: future settings are new keys. */
export type ProjectSettingsData = {
	upload_access_group?: unknown;
	chat_greeting?: unknown;
	web_access?: unknown;
	skip_duplicate_files?: unknown;
	share_identical_files?: unknown;
	answer_mode?: unknown;
	folder_access_groups?: unknown;
	[key: string]: unknown;
};

/**
 * Whether a CHAT answer may reach the open web (Claude `web_search` and
 * `web_fetch`, OpenAI `web_search`). Same record, its own `web_access` key.
 *
 * OFF BY DEFAULT, and the default is the point: customers reported answers that
 * were not in their data, and an open web tool is one of the ways such an answer
 * gets out. A project that never opens the setting answers from its files and
 * database alone. Only the literal `true` turns it on: this record is public and
 * a client must never read a value it did not write as permission.
 *
 * Resolution, applied by the engine where the chat request is built (config.ts
 * resolveWebAccess): THIS SETTING IS THE CEILING and the host may only restrict.
 *   effective = projectSetting && hostOption !== false
 * A host's `webAccess: false` turns a project that is on off for its own page;
 * a host's `true` on a project that is off has no effect, because the owner's
 * switch is the one that lets an answer out onto the web. Indexing requests are
 * not governed by this: an indexing pass keeps the tools it has today (see
 * requests.ts notifyAgentSaveAttachment).
 */
export const DEFAULT_WEB_ACCESS = false;

/** Narrow a stored value to the switch: only `true` is on. */
export function normalizeWebAccess(value: any): boolean {
	return value === true;
}

/** The switch held in a settings-record `data`, false when unset. */
export function webAccessFrom(data: ProjectSettingsData | null | undefined): boolean {
	return data ? normalizeWebAccess(data.web_access) : DEFAULT_WEB_ACCESS;
}

/**
 * Whether an upload that is byte-for-byte the SAME FILE the signed-in user
 * already has in this project (same name, same size, same uploader) is skipped:
 * not uploaded again and not indexed again, with the chat turn using the stored
 * copy. Same record, its own `skip_duplicate_files` key.
 *
 * ON BY DEFAULT: a second copy of a file costs a second indexing run, which is
 * the single most expensive thing a project does, and answers from two copies
 * of one document double every row. Only the literal `false` turns it off: this
 * record is public and a client must never read a value it did not write.
 *
 * Resolution is the same ceiling rule as `web_access` (config.ts
 * resolveSkipDuplicateFiles): effective = projectSetting && hostOption !== false.
 * The host's `skipDuplicateFiles: false` lets its page re-upload duplicates on
 * a project that skips them; a host's `true` on a project that turned it off has
 * no effect.
 */
export const DEFAULT_SKIP_DUPLICATE_FILES = true;

/** Narrow a stored value to the switch: only the literal `false` is off. */
export function normalizeSkipDuplicateFiles(value: any): boolean {
	return value !== false;
}

/** The switch held in a settings-record `data`, true when unset. */
export function skipDuplicateFilesFrom(data: ProjectSettingsData | null | undefined): boolean {
	return data ? normalizeSkipDuplicateFiles(data.skip_duplicate_files) : DEFAULT_SKIP_DUPLICATE_FILES;
}

/**
 * Whether files with the same CONTENT share one index (owner, 2026-11-26). Same record,
 * its own `share_identical_files` key. Not the skip above, which is about one uploader's
 * same-named file: this compares stored bytes, whoever uploaded them and whatever they are
 * called. The first such file is indexed as usual (the original); every later one is
 * LINKED to it on the server with no AI call (the MCP's content-dedup.js), and search,
 * outlines and totals count the content once.
 *
 * ON BY DEFAULT, for the same reason as skip_duplicate_files: a second index of the same
 * bytes costs a second AI run and doubles every row. Only the literal `false` turns it
 * off. The clients send `share_identical: true` on a run's FIRST pass while it is on
 * (requests.ts notifyAgentSaveAttachment), and the MCP reads this key again before it
 * links anything, so a client holding an old copy of the settings cannot link against
 * the owner's choice.
 */
export const SHARE_IDENTICAL_FILES_KEY = 'share_identical_files';
export const DEFAULT_SHARE_IDENTICAL_FILES = true;

/** Narrow a stored value to the switch: only the literal `false` is off. */
export function normalizeShareIdenticalFiles(value: any): boolean {
	return value !== false;
}

/** The switch held in a settings-record `data`, true when unset. */
export function shareIdenticalFilesFrom(data: ProjectSettingsData | null | undefined): boolean {
	return data ? normalizeShareIdenticalFiles(data.share_identical_files) : DEFAULT_SHARE_IDENTICAL_FILES;
}

/**
 * How much the model thinks before a CHAT answer. Same record, its own
 * `answer_mode` key. Optional, and absent on almost every project.
 *
 *   'standard'  the provider's own default. NOTHING is added to the request: a
 *               project that never opens the setting sends byte for byte the
 *               request it sent before the setting existed.
 *   'fast'      effort "low": fewer reasoning tokens and fewer tool round trips,
 *               so a simple question comes back sooner.
 *   'thorough'  effort "high": more reasoning before the answer, for questions
 *               that need several reads to get right.
 *
 * Only the literal 'fast' or 'thorough' changes anything. This record is public
 * and a client must never act on a value it did not write, so every other value
 * (absent, a typo, a number) reads as 'standard'.
 *
 * Applied where the chat request is built (config.ts resolveAnswerMode, then
 * requests.ts chatEffortFields): OpenAI `reasoning.effort` and Claude
 * `output_config.effort`, and only on models known to accept the field. A model
 * that does not is sent no field at all, as if the mode were 'standard'.
 * Indexing passes never read this setting.
 */
export type AnswerMode = 'standard' | 'fast' | 'thorough';

export const ANSWER_MODES: AnswerMode[] = ['standard', 'fast', 'thorough'];

export const DEFAULT_ANSWER_MODE: AnswerMode = 'standard';

/** The setting's own name, for a settings page heading or row label. */
export const ANSWER_MODE_SETTING_LABEL = 'Answer mode';

export const ANSWER_MODE_LABELS: Record<AnswerMode, string> = {
	standard: 'Standard',
	fast: 'Fast',
	thorough: 'Thorough',
};

export const ANSWER_MODE_HINTS: Record<AnswerMode, string> = {
	standard: 'The AI model decides how long to think. This is the default.',
	fast: 'Shorter thinking for quicker answers. Best for simple questions.',
	thorough: 'Longer thinking before answering. Slower, and uses more tokens.',
};

/** Menu option list, in the order it should be shown. */
export const ANSWER_MODE_OPTIONS = ANSWER_MODES.map((value) => ({
	value,
	label: ANSWER_MODE_LABELS[value],
	hint: ANSWER_MODE_HINTS[value],
}));

/** Narrow a stored value to a mode: only 'fast' and 'thorough' are not standard. */
export function normalizeAnswerMode(value: any): AnswerMode {
	return value === 'fast' || value === 'thorough' ? value : DEFAULT_ANSWER_MODE;
}

/** The mode held in a settings-record `data`, 'standard' when unset. */
export function answerModeFrom(data: ProjectSettingsData | null | undefined): AnswerMode {
	return normalizeAnswerMode(data ? data.answer_mode : undefined);
}

/**
 * Longest custom opening line the dashboard will store.
 *
 * The bubble is chrome, not content: it is painted before the conversation and
 * cannot be scrolled past, so an essay here pushes the composer off a phone
 * screen. It is ALSO handed to the model verbatim as "what you opened with"
 * (buildChatSystemPrompt's `greeting`), so every turn of every chat pays for its
 * length in tokens. Enforced where it is SAVED as well as where it is read, so a
 * value written by something other than the settings page cannot bloat either.
 */
export const CHAT_GREETING_MAX_LENGTH = 400;

/**
 * Narrow a stored greeting to a usable line: '' means "use the built-in".
 *
 * Anything that is not a string is unset rather than an error -- this record is
 * public and a client must never break on a value it did not write.
 */
export function normalizeChatGreeting(value: any): string {
	if (typeof value !== 'string') return '';
	// Collapse the runs of blank lines a textarea makes easy to leave behind, so
	// the bubble cannot open with vertical whitespace.
	const trimmed = value.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
	return trimmed.slice(0, CHAT_GREETING_MAX_LENGTH);
}

/** The project's custom opening line, or '' when it has never set one. */
export function chatGreetingFrom(data: ProjectSettingsData | null | undefined): string {
	return normalizeChatGreeting(data?.chat_greeting);
}

/**
 * Narrow an unknown stored value to a usable group, falling back to the default.
 * Accepts a level as a number or as a digit string (a hand-edited record), and
 * the numbers 0 and 1 as the names they are.
 */
export function normalizeUploadAccessGroup(value: any): UploadAccessGroup {
	return uploadAccessGroupOfRecord(value) ?? DEFAULT_UPLOAD_ACCESS_GROUP;
}

/**
 * The stored setting as written, or null when the project has never set one.
 *
 * Returns null rather than a default so callers can tell "unset" from "set to
 * authorized". The settings page needs that distinction to decide what the
 * control shows; upload paths do not and use uploadAccessGroupFrom instead.
 */
export function normalizeProjectAccessSetting(value: any): ProjectAccessSetting | null {
	if (value === 'ask') return 'ask';
	return uploadAccessGroupOfRecord(value);
}

/** The setting held in a settings-record `data`, or null when unset. */
export function accessSettingFrom(
	data: ProjectSettingsData | null | undefined,
): ProjectAccessSetting | null {
	return normalizeProjectAccessSetting(data?.upload_access_group);
}

/** The group an upload lands in when the project is NOT set to 'ask'. */
export function uploadAccessGroupFrom(
	data: ProjectSettingsData | null | undefined,
): UploadAccessGroup {
	const v = accessSettingFrom(data);
	return v !== null && v !== 'ask' ? v : DEFAULT_UPLOAD_ACCESS_GROUP;
}

/** True when the project wants to be asked per upload rather than told once. */
export function asksUploadAccessFrom(data: ProjectSettingsData | null | undefined): boolean {
	return accessSettingFrom(data) === 'ask';
}

/**
 * PER-FOLDER DEFAULT ACCESS (owner, 2026-12-09). Same record, its own
 * `folder_access_groups` key: a map from a folder's storage path (no leading or
 * trailing slash, "reports/2026") to the group new uploads INTO that folder, and
 * into its subfolders, are recorded at. The deepest folder with an entry wins; a
 * file in no such folder uses the project's setting. A folder entry is always a
 * group, never 'ask': picking a folder default IS the answer.
 */
export const FOLDER_ACCESS_GROUPS_KEY = 'folder_access_groups';

/** Clean a folder path the way the map keys it: no leading/trailing slashes. */
export function normalizeFolderPath(path: any): string {
	return typeof path === 'string' ? path.replace(/^\/+|\/+$/g, '') : '';
}

/** The folder map held in a settings-record `data`, with every value narrowed. */
export function folderAccessGroupsFrom(
	data: ProjectSettingsData | null | undefined,
): Record<string, UploadAccessGroup> {
	const raw = data && data.folder_access_groups;
	const out: Record<string, UploadAccessGroup> = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		const folder = normalizeFolderPath(k);
		const g = uploadAccessGroupOfRecord(v);
		if (folder && g !== null) out[folder] = g;
	}
	return out;
}

/**
 * The folder default that covers a storage path (the deepest folder entry the
 * path is inside), with the folder it came from, or null when none does.
 */
export function folderAccessGroupForPathFrom(
	data: ProjectSettingsData | null | undefined,
	storagePath: string,
): { folder: string; group: UploadAccessGroup } | null {
	const path = normalizeFolderPath(storagePath);
	if (!path) return null;
	let best: { folder: string; group: UploadAccessGroup } | null = null;
	const map = folderAccessGroupsFrom(data);
	for (const folder of Object.keys(map)) {
		if (path.startsWith(folder + '/') && (!best || folder.length > best.folder.length)) {
			best = { folder, group: map[folder] };
		}
	}
	return best;
}

/**
 * The access SETTING that applies to an upload at `storagePath`: its folder's
 * default when one covers it, else the project's setting (which may be 'ask').
 * Unset is null, as for accessSettingFrom.
 */
export function accessSettingForPathFrom(
	data: ProjectSettingsData | null | undefined,
	storagePath: string,
): ProjectAccessSetting | null {
	const folder = folderAccessGroupForPathFrom(data, storagePath);
	return folder ? folder.group : accessSettingFrom(data);
}

/** The group an upload at `storagePath` lands in when it is not asked about. */
export function uploadAccessGroupForPathFrom(
	data: ProjectSettingsData | null | undefined,
	storagePath: string,
): UploadAccessGroup {
	const v = accessSettingForPathFrom(data, storagePath);
	return v !== null && v !== 'ask' ? v : DEFAULT_UPLOAD_ACCESS_GROUP;
}

/** True when an upload at `storagePath` is asked about (its folder has no default and the project asks). */
export function asksUploadAccessForPathFrom(
	data: ProjectSettingsData | null | undefined,
	storagePath: string,
): boolean {
	return accessSettingForPathFrom(data, storagePath) === 'ask';
}

/**
 * Fetch one project's settings record. Resolves the record's `data`, or null
 * when there is no record.
 *
 * MAY REJECT, and the store treats a rejection as "no record": a signed-out
 * visitor on a `require_login` project gets REQUIRE_LOGIN here, which is a
 * normal outcome and not an error the user should ever see.
 */
export type ProjectSettingsReader = (service: string) => Promise<ProjectSettingsData | null>;

type Entry = {
	/** Resolved data, or null for "fetched, and there is none". */
	data: ProjectSettingsData | null;
	/** True once a fetch has SETTLED, so `data` is authoritative rather than absent. */
	settled: boolean;
	/** The in-flight fetch, deduped so N callers share ONE request. */
	inflight: Promise<ProjectSettingsData | null> | null;
};

let reader: ProjectSettingsReader | null = null;

/**
 * Keyed by service id, NEVER global.
 *
 * One client routinely serves MANY projects: the console switches projects
 * without reloading, and an upload outlives the page that started it. A flat
 * single-value cache lets one project's setting decide another project's upload
 * group, which is a silent cross-project data-visibility bug, not a stale-read
 * annoyance. Every accessor takes the service id for this reason.
 */
const cache = new Map<string, Entry>();

export function configureProjectSettings(fn: ProjectSettingsReader | null): void {
	reader = fn;
}

function entry(service: string): Entry {
	let e = cache.get(service);
	if (!e) {
		e = { data: null, settled: false, inflight: null };
		cache.set(service, e);
	}
	return e;
}

/**
 * Start the fetch and hand back the promise, deduping concurrent callers.
 *
 * Never rejects: a failed read settles as null, which every accessor reads as
 * "unset" and answers with the default. A settings fetch must not be able to
 * fail an upload.
 */
export function loadProjectSettings(service: string): Promise<ProjectSettingsData | null> {
	if (!service) return Promise.resolve(null);
	const e = entry(service);
	if (e.settled) return Promise.resolve(e.data);
	if (e.inflight) return e.inflight;
	if (!reader) return Promise.resolve(null);

	const run: Promise<ProjectSettingsData | null> = reader(service)
		.then((data) => (data && typeof data === 'object' ? data : null))
		.catch(() => null)
		.then((data) => {
			// Guard against a clear() that landed while this was in flight: the
			// entry may have been replaced, so write through the map rather than
			// through the captured object.
			const cur = entry(service);
			if (cur.inflight === run) {
				cur.data = data;
				cur.settled = true;
				cur.inflight = null;
			}
			return data;
		});

	e.inflight = run;
	return run;
}

/**
 * Kick the fetch off without waiting for it. Call on chat/page open.
 *
 * Fire-and-forget by design: the page paints on the default and the first upload
 * awaits the real value via readyProjectSettings. Nothing blocks on this.
 */
export function primeProjectSettings(service: string): void {
	void loadProjectSettings(service);
}

/**
 * Await the settings for this project. What the FIRST upload calls.
 *
 * Cheap after the first call: a settled entry resolves immediately, and a
 * primed-but-unsettled one joins the in-flight request rather than starting a
 * second.
 */
export function readyProjectSettings(service: string): Promise<ProjectSettingsData | null> {
	return loadProjectSettings(service);
}

/**
 * The cached data WITHOUT waiting, or null when nothing has settled yet.
 *
 * For synchronous readers (a template, a menu's current value). A caller that is
 * about to WRITE an access group onto a record must use readyProjectSettings
 * instead: answering from an unsettled cache is how a file lands in the wrong
 * group on the first upload after a page load.
 */
export function cachedProjectSettings(service: string): ProjectSettingsData | null {
	const e = cache.get(service);
	return e && e.settled ? e.data : null;
}

/** True once this project's settings have been fetched (whether or not one existed). */
export function projectSettingsSettled(service: string): boolean {
	const e = cache.get(service);
	return !!e && e.settled;
}

/** Sync convenience: the project's setting as stored, or null when unset/unsettled. */
export function projectAccessSetting(service: string): ProjectAccessSetting | null {
	return accessSettingFrom(cachedProjectSettings(service));
}

/** Sync convenience: the upload group, falling back to the default. */
export function projectUploadAccessGroup(service: string): UploadAccessGroup {
	return uploadAccessGroupFrom(cachedProjectSettings(service));
}

/** Sync convenience: does this project want a per-upload prompt? */
export function projectAsksUploadAccess(service: string): boolean {
	return asksUploadAccessFrom(cachedProjectSettings(service));
}

/** Sync convenience: the setting that applies at a storage path (folder default, else project). */
export function projectAccessSettingForPath(service: string, storagePath: string): ProjectAccessSetting | null {
	return accessSettingForPathFrom(cachedProjectSettings(service), storagePath);
}

/** Sync convenience: the upload group at a storage path, falling back to the default. */
export function projectUploadAccessGroupForPath(service: string, storagePath: string): UploadAccessGroup {
	return uploadAccessGroupForPathFrom(cachedProjectSettings(service), storagePath);
}

/** Sync convenience: is an upload at this storage path asked about? */
export function projectAsksUploadAccessForPath(service: string, storagePath: string): boolean {
	return asksUploadAccessForPathFrom(cachedProjectSettings(service), storagePath);
}

/** Sync convenience: the per-folder defaults, {} until the fetch settles. */
export function projectFolderAccessGroups(service: string): Record<string, UploadAccessGroup> {
	return folderAccessGroupsFrom(cachedProjectSettings(service));
}

/**
 * Sync convenience: the project's custom opening line, '' when unset.
 *
 * Answers '' until the fetch settles, which is why both clients repaint the
 * greeting once readyProjectSettings resolves: a cold cache would otherwise
 * leave a project that HAS set a line showing the built-in one for the life of
 * the page.
 */
export function projectChatGreeting(service: string): string {
	return chatGreetingFrom(cachedProjectSettings(service));
}

/**
 * Sync convenience: the project's web-access setting, false until the fetch
 * settles or when the project never set it. The request builders prefer the
 * awaiting form (config.ts resolveWebAccess) so the first turn after a page load
 * reads the stored value rather than the cold-cache default.
 */
export function projectWebAccess(service: string): boolean {
	return webAccessFrom(cachedProjectSettings(service));
}

/**
 * Sync convenience: the project's skip-duplicates setting, true until the fetch
 * settles or when the project never set it. The upload path prefers the
 * awaiting form (config.ts resolveSkipDuplicateFiles).
 */
export function projectSkipDuplicateFiles(service: string): boolean {
	return skipDuplicateFilesFrom(cachedProjectSettings(service));
}

/**
 * Sync convenience: the project's share-identical-files setting, true until the fetch
 * settles or when the project never set it (the MCP checks the stored value again).
 */
export function projectShareIdenticalFiles(service: string): boolean {
	return shareIdenticalFilesFrom(cachedProjectSettings(service));
}

/**
 * Sync convenience: the project's answer mode, 'standard' until the fetch
 * settles or when the project never set it. The request builders use the
 * awaiting form (config.ts resolveAnswerMode) so the first turn after a page
 * load reads the stored value.
 */
export function projectAnswerMode(service: string): AnswerMode {
	return answerModeFrom(cachedProjectSettings(service));
}

/**
 * Adopt a value the caller just WROTE, so the settings page reflects its own
 * save without a re-fetch.
 *
 * Marks the entry settled: the writer knows the stored value better than a
 * refetch would, and leaving it unsettled would send the next upload back to the
 * network for a value already in hand.
 */
export function setProjectSettings(service: string, data: ProjectSettingsData | null): void {
	if (!service) return;
	cache.set(service, { data: data || null, settled: true, inflight: null });
}

/** Merge one key into the cached settings, preserving the rest. */
export function patchProjectSettings(service: string, patch: ProjectSettingsData): void {
	if (!service) return;
	const cur = cachedProjectSettings(service) || {};
	setProjectSettings(service, Object.assign({}, cur, patch));
}

/**
 * Drop cached settings. Pass a service to drop one, omit to drop all.
 *
 * An in-flight fetch is abandoned rather than cancelled: its `.then` checks that
 * the entry it is writing into is still its own, so a late response cannot
 * repopulate a cleared project.
 */
export function clearProjectSettings(service?: string): void {
	if (service) cache.delete(service);
	else cache.clear();
}
