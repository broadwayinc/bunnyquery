/**
 * Client-side attachment-parser plugins.
 *
 * Some attachment formats can't be read by the model's web_fetch (binary) and
 * have no server-side extractor either — e.g. legacy Hancom .hwp. A parser
 * plugin runs IN THE BROWSER, turns the uploaded File into indexable text (or an
 * HTML string), and the engine sends that content INLINE in the background
 * indexing request — so the model indexes the parsed content directly, with no
 * upload-side server extraction and no web_fetch for that file.
 *
 * Register a parser with `registerAttachmentParser()`, or via
 * `configureChatEngine({ attachmentParsers: [...] })`. The BunnyQuery widget also
 * exposes `BunnyQuery.registerAttachmentParser()` and an `attachmentParsers`
 * init option. First matching parser wins.
 */
interface AttachmentParser {
    /** Human-readable label — used only in logs. */
    name?: string;
    /**
     * Return true if this parser handles the file. Receives the file name and
     * (when known) its MIME type. Keep it cheap — it runs for every upload.
     */
    match: (file: {
        name: string;
        mime?: string;
    }) => boolean;
    /**
     * Parse the File into indexable plain text OR an HTML string (the model reads
     * either). Runs in the browser; may be async. Return a falsy/empty value to
     * skip (the file then falls back to web_fetch / server extraction).
     */
    parse: (file: File) => string | null | undefined | Promise<string | null | undefined>;
}
declare const MAX_PARSED_CONTENT_CHARS = 200000;
/** Register an attachment parser. Ignores duplicates (by reference) and invalid plugins. */
declare function registerAttachmentParser(parser: AttachmentParser): void;
/** Remove all registered parsers (mainly for tests / re-init). */
declare function clearAttachmentParsers(): void;
/** Snapshot of the registered parsers. */
declare function getAttachmentParsers(): AttachmentParser[];
/** First parser whose `match` returns true for the given file, if any. */
declare function findAttachmentParser(name: string, mime?: string): AttachmentParser | undefined;
/**
 * Run the matching parser (if any) and return capped, trimmed content — or null
 * when there is no parser, the parser throws, or it yields nothing. Never throws:
 * a parser failure degrades to null so the upload still completes (the file then
 * resolves via its normal path).
 */
declare function parseAttachmentContent(file: File, name: string, mime?: string): Promise<string | null>;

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
type NamedUploadAccessGroup = 'public' | 'authorized' | 'private';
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
type UploadAccessGroup = NamedUploadAccessGroup | number;
declare const UPLOAD_ACCESS_GROUPS: NamedUploadAccessGroup[];
/** The lowest and highest access LEVEL a file can be given (0 and 1 have names). */
declare const MIN_UPLOAD_ACCESS_LEVEL = 2;
declare const MAX_UPLOAD_ACCESS_LEVEL = 99;
/**
 * What the project's upload-access setting may be: one of the groups above, or
 * 'ask' to be prompted per upload.
 */
type ProjectAccessSetting = UploadAccessGroup | 'ask';
/**
 * `authorized` is the default because it is what every record written before
 * this setting existed was hardcoded to. A project that never opens the setting
 * keeps exactly the visibility it already had. It is also what the abandoned
 * `default_access_group` service field was seeded to at project creation, so a
 * project carrying that old value reads the same before and after the move.
 */
declare const DEFAULT_UPLOAD_ACCESS_GROUP: UploadAccessGroup;
/** Where the settings record lives. Shared so no client re-derives it. */
declare const PROJECT_SETTINGS_TABLE = "__SETTINGS__";
declare const PROJECT_SETTINGS_UNIQUE_ID = "bq::settings";
declare const PROJECT_SETTINGS_ACCESS_GROUP = "public";
declare const UPLOAD_ACCESS_LABELS: Record<NamedUploadAccessGroup, string>;
declare const UPLOAD_ACCESS_HINTS: Record<NamedUploadAccessGroup, string>;
/** Menu/modal option list of the NAMED groups, in the order they should be shown. */
declare const UPLOAD_ACCESS_OPTIONS: {
    value: NamedUploadAccessGroup;
    label: string;
    hint: string;
}[];
/** True for an access LEVEL (an integer 2 to 99), the numbered groups. */
declare function isUploadAccessLevel(value: any): value is number;
/** A group's label for any group, numbered ones included ("Access level 5 and above"). */
declare function uploadAccessLabel(group: UploadAccessGroup | null | undefined): string;
/** A group's one-line explanation, numbered ones included. */
declare function uploadAccessHint(group: UploadAccessGroup | null | undefined): string;
/**
 * The skapi access level a group needs to be read: 0 for public, 1 for
 * authorized, N for a level, and null for private (only its own user reads it).
 */
declare function uploadAccessLevelOf(group: UploadAccessGroup | null | undefined): number | null;
/**
 * A group as a skapi record's `table.access_group` (skapi-js maps the names to 0
 * and 1 itself; a level is sent as its number).
 */
declare function recordAccessGroupOf(group: UploadAccessGroup | null | undefined): 'public' | 'authorized' | 'private' | number;
/**
 * The group a STORED record carries, as an upload group, or null when it is not
 * one (absent, or a value no BunnyQuery client writes). Records come back with
 * `table.access_group` as a number (0, 1, N) or 'private'; older clients wrote
 * the names. A re-index, an overwrite and an access change read the file's group
 * through this, so a file at level 5 keeps level 5 instead of falling back to the
 * project default.
 */
declare function uploadAccessGroupOfRecord(value: any): UploadAccessGroup | null;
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
declare function canUploadAtAccessGroup(setting: ProjectAccessSetting | null | undefined, userLevel: number | null | undefined, isOwner?: boolean): boolean;
/** The settings record's `data`. Open-ended: future settings are new keys. */
type ProjectSettingsData = {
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
declare const DEFAULT_WEB_ACCESS = false;
/** Narrow a stored value to the switch: only `true` is on. */
declare function normalizeWebAccess(value: any): boolean;
/** The switch held in a settings-record `data`, false when unset. */
declare function webAccessFrom(data: ProjectSettingsData | null | undefined): boolean;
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
declare const DEFAULT_SKIP_DUPLICATE_FILES = true;
/** Narrow a stored value to the switch: only the literal `false` is off. */
declare function normalizeSkipDuplicateFiles(value: any): boolean;
/** The switch held in a settings-record `data`, true when unset. */
declare function skipDuplicateFilesFrom(data: ProjectSettingsData | null | undefined): boolean;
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
declare const SHARE_IDENTICAL_FILES_KEY = "share_identical_files";
declare const DEFAULT_SHARE_IDENTICAL_FILES = true;
/** Narrow a stored value to the switch: only the literal `false` is off. */
declare function normalizeShareIdenticalFiles(value: any): boolean;
/** The switch held in a settings-record `data`, true when unset. */
declare function shareIdenticalFilesFrom(data: ProjectSettingsData | null | undefined): boolean;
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
type AnswerMode = 'standard' | 'fast' | 'thorough';
declare const ANSWER_MODES: AnswerMode[];
declare const DEFAULT_ANSWER_MODE: AnswerMode;
/** The setting's own name, for a settings page heading or row label. */
declare const ANSWER_MODE_SETTING_LABEL = "Answer mode";
declare const ANSWER_MODE_LABELS: Record<AnswerMode, string>;
declare const ANSWER_MODE_HINTS: Record<AnswerMode, string>;
/** Menu option list, in the order it should be shown. */
declare const ANSWER_MODE_OPTIONS: {
    value: AnswerMode;
    label: string;
    hint: string;
}[];
/** Narrow a stored value to a mode: only 'fast' and 'thorough' are not standard. */
declare function normalizeAnswerMode(value: any): AnswerMode;
/** The mode held in a settings-record `data`, 'standard' when unset. */
declare function answerModeFrom(data: ProjectSettingsData | null | undefined): AnswerMode;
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
declare const CHAT_GREETING_MAX_LENGTH = 400;
/**
 * Narrow a stored greeting to a usable line: '' means "use the built-in".
 *
 * Anything that is not a string is unset rather than an error -- this record is
 * public and a client must never break on a value it did not write.
 */
declare function normalizeChatGreeting(value: any): string;
/** The project's custom opening line, or '' when it has never set one. */
declare function chatGreetingFrom(data: ProjectSettingsData | null | undefined): string;
/**
 * Narrow an unknown stored value to a usable group, falling back to the default.
 * Accepts a level as a number or as a digit string (a hand-edited record), and
 * the numbers 0 and 1 as the names they are.
 */
declare function normalizeUploadAccessGroup(value: any): UploadAccessGroup;
/**
 * The stored setting as written, or null when the project has never set one.
 *
 * Returns null rather than a default so callers can tell "unset" from "set to
 * authorized". The settings page needs that distinction to decide what the
 * control shows; upload paths do not and use uploadAccessGroupFrom instead.
 */
declare function normalizeProjectAccessSetting(value: any): ProjectAccessSetting | null;
/** The setting held in a settings-record `data`, or null when unset. */
declare function accessSettingFrom(data: ProjectSettingsData | null | undefined): ProjectAccessSetting | null;
/** The group an upload lands in when the project is NOT set to 'ask'. */
declare function uploadAccessGroupFrom(data: ProjectSettingsData | null | undefined): UploadAccessGroup;
/** True when the project wants to be asked per upload rather than told once. */
declare function asksUploadAccessFrom(data: ProjectSettingsData | null | undefined): boolean;
/**
 * PER-FOLDER DEFAULT ACCESS (owner, 2026-12-09). Same record, its own
 * `folder_access_groups` key: a map from a folder's storage path (no leading or
 * trailing slash, "reports/2026") to the group new uploads INTO that folder, and
 * into its subfolders, are recorded at. The deepest folder with an entry wins; a
 * file in no such folder uses the project's setting. A folder entry is always a
 * group, never 'ask': picking a folder default IS the answer.
 */
declare const FOLDER_ACCESS_GROUPS_KEY = "folder_access_groups";
/** Clean a folder path the way the map keys it: no leading/trailing slashes. */
declare function normalizeFolderPath(path: any): string;
/** The folder map held in a settings-record `data`, with every value narrowed. */
declare function folderAccessGroupsFrom(data: ProjectSettingsData | null | undefined): Record<string, UploadAccessGroup>;
/**
 * The folder default that covers a storage path (the deepest folder entry the
 * path is inside), with the folder it came from, or null when none does.
 */
declare function folderAccessGroupForPathFrom(data: ProjectSettingsData | null | undefined, storagePath: string): {
    folder: string;
    group: UploadAccessGroup;
} | null;
/**
 * The access SETTING that applies to an upload at `storagePath`: its folder's
 * default when one covers it, else the project's setting (which may be 'ask').
 * Unset is null, as for accessSettingFrom.
 */
declare function accessSettingForPathFrom(data: ProjectSettingsData | null | undefined, storagePath: string): ProjectAccessSetting | null;
/** The group an upload at `storagePath` lands in when it is not asked about. */
declare function uploadAccessGroupForPathFrom(data: ProjectSettingsData | null | undefined, storagePath: string): UploadAccessGroup;
/** True when an upload at `storagePath` is asked about (its folder has no default and the project asks). */
declare function asksUploadAccessForPathFrom(data: ProjectSettingsData | null | undefined, storagePath: string): boolean;
/**
 * Fetch one project's settings record. Resolves the record's `data`, or null
 * when there is no record.
 *
 * MAY REJECT, and the store treats a rejection as "no record": a signed-out
 * visitor on a `require_login` project gets REQUIRE_LOGIN here, which is a
 * normal outcome and not an error the user should ever see.
 */
type ProjectSettingsReader = (service: string) => Promise<ProjectSettingsData | null>;
declare function configureProjectSettings(fn: ProjectSettingsReader | null): void;
/**
 * Start the fetch and hand back the promise, deduping concurrent callers.
 *
 * Never rejects: a failed read settles as null, which every accessor reads as
 * "unset" and answers with the default. A settings fetch must not be able to
 * fail an upload.
 */
declare function loadProjectSettings(service: string): Promise<ProjectSettingsData | null>;
/**
 * Kick the fetch off without waiting for it. Call on chat/page open.
 *
 * Fire-and-forget by design: the page paints on the default and the first upload
 * awaits the real value via readyProjectSettings. Nothing blocks on this.
 */
declare function primeProjectSettings(service: string): void;
/**
 * Await the settings for this project. What the FIRST upload calls.
 *
 * Cheap after the first call: a settled entry resolves immediately, and a
 * primed-but-unsettled one joins the in-flight request rather than starting a
 * second.
 */
declare function readyProjectSettings(service: string): Promise<ProjectSettingsData | null>;
/**
 * The cached data WITHOUT waiting, or null when nothing has settled yet.
 *
 * For synchronous readers (a template, a menu's current value). A caller that is
 * about to WRITE an access group onto a record must use readyProjectSettings
 * instead: answering from an unsettled cache is how a file lands in the wrong
 * group on the first upload after a page load.
 */
declare function cachedProjectSettings(service: string): ProjectSettingsData | null;
/** True once this project's settings have been fetched (whether or not one existed). */
declare function projectSettingsSettled(service: string): boolean;
/** Sync convenience: the project's setting as stored, or null when unset/unsettled. */
declare function projectAccessSetting(service: string): ProjectAccessSetting | null;
/** Sync convenience: the upload group, falling back to the default. */
declare function projectUploadAccessGroup(service: string): UploadAccessGroup;
/** Sync convenience: does this project want a per-upload prompt? */
declare function projectAsksUploadAccess(service: string): boolean;
/** Sync convenience: the setting that applies at a storage path (folder default, else project). */
declare function projectAccessSettingForPath(service: string, storagePath: string): ProjectAccessSetting | null;
/** Sync convenience: the upload group at a storage path, falling back to the default. */
declare function projectUploadAccessGroupForPath(service: string, storagePath: string): UploadAccessGroup;
/** Sync convenience: is an upload at this storage path asked about? */
declare function projectAsksUploadAccessForPath(service: string, storagePath: string): boolean;
/** Sync convenience: the per-folder defaults, {} until the fetch settles. */
declare function projectFolderAccessGroups(service: string): Record<string, UploadAccessGroup>;
/**
 * Sync convenience: the project's custom opening line, '' when unset.
 *
 * Answers '' until the fetch settles, which is why both clients repaint the
 * greeting once readyProjectSettings resolves: a cold cache would otherwise
 * leave a project that HAS set a line showing the built-in one for the life of
 * the page.
 */
declare function projectChatGreeting(service: string): string;
/**
 * Sync convenience: the project's web-access setting, false until the fetch
 * settles or when the project never set it. The request builders prefer the
 * awaiting form (config.ts resolveWebAccess) so the first turn after a page load
 * reads the stored value rather than the cold-cache default.
 */
declare function projectWebAccess(service: string): boolean;
/**
 * Sync convenience: the project's skip-duplicates setting, true until the fetch
 * settles or when the project never set it. The upload path prefers the
 * awaiting form (config.ts resolveSkipDuplicateFiles).
 */
declare function projectSkipDuplicateFiles(service: string): boolean;
/**
 * Sync convenience: the project's share-identical-files setting, true until the fetch
 * settles or when the project never set it (the MCP checks the stored value again).
 */
declare function projectShareIdenticalFiles(service: string): boolean;
/**
 * Sync convenience: the project's answer mode, 'standard' until the fetch
 * settles or when the project never set it. The request builders use the
 * awaiting form (config.ts resolveAnswerMode) so the first turn after a page
 * load reads the stored value.
 */
declare function projectAnswerMode(service: string): AnswerMode;
/**
 * Adopt a value the caller just WROTE, so the settings page reflects its own
 * save without a re-fetch.
 *
 * Marks the entry settled: the writer knows the stored value better than a
 * refetch would, and leaving it unsettled would send the next upload back to the
 * network for a value already in hand.
 */
declare function setProjectSettings(service: string, data: ProjectSettingsData | null): void;
/** Merge one key into the cached settings, preserving the rest. */
declare function patchProjectSettings(service: string, patch: ProjectSettingsData): void;
/**
 * Drop cached settings. Pass a service to drop one, omit to drop all.
 *
 * An in-flight fetch is abandoned rather than cancelled: its `.then` checks that
 * the entry it is writing into is still its own, so a late response cannot
 * repopulate a cleared project.
 */
declare function clearProjectSettings(service?: string): void;

/**
 * Engine configuration / dependency injection.
 *
 * The engine is framework- and transport-agnostic: it never imports a skapi
 * instance or `import.meta.env`. Each consumer calls `configureChatEngine()`
 * once at startup to inject the skapi transport functions, the MCP base URL,
 * and (optionally) the `poll` value to attach to every forwarded request.
 *
 * Why `poll` is configurable: agent.vue uses the npm-bundled skapi-js and OMITS
 * `poll` (its request auto-resolves with the final body), whereas
 * the BunnyQuery widget uses the deployed skapi-js@latest and must pass
 * `poll: 0` to get the early ack + a manual `.poll()` handle (needed for queued-
 * send cancel). So the request builders include `poll` only when it is set.
 *
 * THE TRANSPORT IS THE forwardRequest FAMILY ONLY (owner, 2026-11-20: clientSecretRequest
 * is being deprecated). The old `clientSecretRequest*` keys are no longer read: a host
 * injects `forwardRequest`, `forwardRequestHistory` and, to stream,
 * `forwardRequestFinalize` and `forwardRequestStream`, all from skapi-js 2.1.0 or newer.
 * Every call goes through the resolveForwardRequest* functions below.
 */

/**
 * One report about a turn that is streaming, as handed to `onLiveStreamUpdate`.
 *
 * Deliberately a flat snapshot rather than the SseParser itself: the hook is a
 * VIEW seam, and handing a client the parser would invite it to drive the stream
 * (feed it, end it, read the assembled body) behind the session's back.
 */
interface LiveStreamUpdate {
    /** Server item id of the turn, the same id its bubbles carry as _serverItemId. */
    serverItemId: string;
    /** History cache key (`projectId#platform`) the turn belongs to. A host that
     *  renders several projects must ignore an update for a chat it is not showing. */
    ownerKey: string;
    /** 'start' on the first paint, 'update' on every later one, 'end' once the
     *  stream is over and nothing more will be painted - whether because the turn
     *  settled (its authoritative answer is about to replace the live text) or
     *  because it was stopped. 'end' is only sent to a host that was told 'start'. */
    phase: 'start' | 'update' | 'end';
    /** Answer text so far, already trimmed to a safe reveal boundary: it never
     *  ends inside a half-arrived link, fence or url. Empty on 'end'. */
    text: string;
    /** Extended-thinking text so far. Separate from `text` and never part of it. */
    thinkingText: string;
    /** Tools reached for, in order of appearance, duplicates kept. */
    toolNames: string[];
    /** A terminal event arrived. False on 'end' means the stream was cut. */
    complete: boolean;
    /** The terminal event that arrived meant the answer FINISHED rather than DIED:
     *  false while running, false on a cut stream, and false when the stream ended
     *  on a provider error. `complete` answers "is anything more coming?"; this one
     *  answers "is this the whole answer?", and they differ on exactly the case
     *  that costs text - an `error` frame is terminal and truncating at once. A host
     *  drawing a "partial answer" affordance wants THIS one. Added after `complete`
     *  and always present: a host that ignores it reads as it did before. */
    answerComplete: boolean;
    /** The stream ended in a provider error. */
    errored: boolean;
    /** How many chunks of this turn each of skapi's two transports carried FIRST:
     *  `socket` for the websocket relay, `poll` for the chunk-table read. Both feed
     *  the same sink by design, so a turn that streamed perfectly over the socket
     *  and one that was polled the whole way are otherwise indistinguishable. A
     *  host that does not care can ignore it; a host showing a live/degraded
     *  indicator, or just logging which path it got, reads this. */
    transport: {
        socket: number;
        poll: number;
    };
}
/** The finalize call, identical under its new and its deprecated key. */
type ForwardRequestFinalizeFn = (requestId: string, data: any, options: {
    url: string;
    method: string;
    service?: string;
    owner?: string;
    ifAbsent?: boolean;
}) => Promise<any>;
/** The chunk read-back call, identical under its new and its deprecated key. */
type ForwardRequestStreamFn = (requestId: string, options: {
    url: string;
    method: string;
    onStream?: (chunk: string, seq: number) => void;
    since?: number;
    poll?: number;
    service?: string;
    owner?: string;
}) => Promise<any>;
interface ChatEngineConfig {
    /**
     * skapi.forwardRequest, bound to the consumer's skapi instance.
     *
     * The engine always calls it as `forwardRequest(null, opts)`. Null because it
     * never has a form: every request it builds carries its whole body in
     * `opts.data`, the `_skapi_*` directives included, and the stored secret is
     * named with `secretName`.
     *
     * INJECT IT ONLY FROM AN SKAPI-JS THAT HAS THE WHOLE FORWARDREQUEST FAMILY. An
     * older skapi-js also has a method called forwardRequest, taking the same two
     * arguments, and it is a different thing entirely: the retired streaming
     * forwarder, which posts to another endpoint and never queues, so a chat turn
     * handed to it goes somewhere else and comes back as nothing the engine can
     * read. A host that cannot be sure which skapi-js it holds (the widget, which
     * is given the embedder's) decides by a companion only the new SDK has,
     * `forwardRequestHistory`, and never by this method's presence.
     *
     * Required. See resolveForwardRequest.
     */
    forwardRequest?: (form: any, opts: any) => Promise<any>;
    /**
     * skapi.forwardRequestHistory, bound to the consumer's skapi instance. Required.
     */
    forwardRequestHistory?: (params: any, fetchOptions: any) => Promise<any>;
    /** MCP server base URL (prod vs dev resolved by the consumer). */
    mcpBaseUrl: string;
    /**
     * Value to attach as `poll` on every forwarded request. When `undefined`
     * the `poll` key is omitted entirely (agent.vue). BunnyQuery sets `0`.
     */
    poll?: number;
    /**
     * Optional client-side attachment parsers (e.g. an .hwp parser). Each is
     * registered at configure time; more can be added later via
     * `registerAttachmentParser()`. See attachment_parsers.ts.
     */
    attachmentParsers?: AttachmentParser[];
    /**
     * Opt in to SERVER-DRIVEN windowed indexing for text/grid files.
     *
     * Off by default, and deliberately so. When on, the client emits a
     * `_skapi_window` directive and the WORKER reads the file one window at a time,
     * continuing until the reader says it is exhausted. When off, the agent pages the
     * file itself with readFileContent, exactly as before.
     *
     * The flag exists because the backend must ship FIRST: a client emitting the
     * directive against a worker that does not strip it leaves an unknown field in the
     * request body, and the provider rejects the whole call with no retry. Keep it off
     * until the worker is deployed, then flip it per environment.
     */
    windowedIndexing?: boolean;
    /**
     * The worker writes the ending (done:: and run::) of a file read in ONE pass (an image,
     * or any file not rendered, windowed or paged), as it does for paged chains: the engine
     * then no longer marks such a run "Indexing stopped ... (the page was closed)" when no
     * page here kept its chain. The engine always sends the request flag (index_end); this
     * switch only stops the client-side "lost" verdict. Turn it on only once every region's
     * worker and polling-recovery Lambda carry the 2026-11-25 change: with an older worker
     * a page closed mid-pass would leave the run 'working'. Off unless true.
     */
    workerIndexEndings?: boolean;
    /**
     * Mint the durable "indexing finished" marker record ("done::<path>",
     * reference "src::<path>", table __INDEXING__ — same shape the backend
     * worker writes via /internal/index-complete) for runs whose completion
     * THIS CLIENT knows deterministically: a single-pass file's settled pass,
     * or a client-driven chain whose reply carried the completion token.
     * Worker-driven chains are NOT minted from the client (their completion is
     * only ever inferred here); the worker writes their marker itself.
     * Must be best-effort: tolerate the marker already existing and never
     * throw. Optional so older consumers keep the pre-marker inference.
     * May return a promise that rejects when the write failed (not for "already
     * there"): the engine then writes it again, a few times, with backoff.
     */
    mintIndexDoneMarker?: (info: {
        service: string;
        storagePath: string;
    }) => void | Promise<unknown>;
    /**
     * Create-or-update the per-file indexing RUN record ("run::<path>",
     * reference "src::<path>", table __INDEXING__). The record is the durable
     * "a run exists and this is its status" signal that lets chat rows and
     * files-page badges paint without scanning bg history.
     *
     * The consumer implements upsert semantics (the records API has none):
     * create, and on "is already taken" look the record up by unique_id and
     * re-post with its record_id, merging `patch` over the stored data.
     * Status precedence is the consumer's job too: 'working' must NEVER
     * overwrite a terminal status (done/error/cancelled) — a late create from
     * a slow enqueue must not resurrect a run another writer already closed.
     * Must be best-effort and never throw. Optional: without it the engine
     * behaves exactly as before (legacy scan/probe path). May return a promise
     * that rejects when the write failed: the engine then writes it again, a few
     * times, with backoff.
     */
    upsertIndexRunRecord?: (info: {
        service: string;
        storagePath: string;
        patch: {
            status: 'working' | 'done' | 'error' | 'cancelled';
            filename?: string;
            started?: number;
            finished?: number;
            error?: string;
            queue?: string;
        };
    }) => void | Promise<unknown>;
    /**
     * Deliver each relayed chunk over skapi's WEBSOCKET as well, so text lands as it
     * is relayed instead of on the next poll tick. Off unless a host asks.
     *
     * Streaming itself is not a choice any more: the engine streams every chat turn
     * whenever the host handed over the two streaming hooks below
     * (`forwardRequestFinalize` and `forwardRequestStream`, or their deprecated
     * names), and a host that wants buffered replies simply hands over neither. See
     * liveStreamingEnabled(). This key only decides the TRANSPORT of a stream that is
     * on anyway, so a host with no streaming hooks gets nothing from setting it.
     *
     * Off by default on purpose, and the reason is not risk to the chat (the socket
     * is a pure accelerator with a safe fallback: the poll carries the read), it is
     * what it does to the HOST'S OWN realtime. skapi's joinRealtime REPLACES the
     * connection's group rather than adding to it, so for the length of a turn this
     * takes the room. The dashboard owns its skapi instance and uses realtime for
     * nothing else, so it opts in. The embeddable widget is handed the EMBEDDER'S
     * instance and cannot know what their app does with it, so it stays off there
     * unless the embedder turns it on.
     *
     * Until 1.16.0 this key meant "stream at all" and the socket was
     * `liveStreamingRealtime`; that name is now ignored.
     */
    liveStreaming?: boolean;
    /**
     * Request STATUS PUSH over skapi's websocket (skapi-js 2.5.0 or newer, plus the
     * backend that knows `notify`). Indexing passes are dispatched with `notify: true`,
     * their polls then read the row once a minute instead of every few seconds while
     * status frames are arriving, and read it at once when a frame names them. The
     * engine also listens with `onRequestStatus` while a chat view is open: a frame for
     * a pass it holds nothing for picks that pass up, and a (re)connected socket runs
     * the return catch-up (ChatSession.catchUpHistory), since frames sent while it was
     * down are lost.
     *
     * Off by default for the same reason as `liveStreaming`: it keeps a websocket open
     * on the host's skapi instance. The dashboard owns its instance and opts in; the
     * widget leaves it to the embedder. Needs `onRequestStatus` below too: without it,
     * or on an older skapi-js, nothing changes. Every frame is a hint: polls and
     * listings still decide every status on screen.
     */
    statusPush?: boolean;
    /** skapi.onRequestStatus, bound to the consumer's skapi instance (skapi-js 2.5.0+). */
    onRequestStatus?: (callback: (event: any) => void) => () => void;
    /** skapi.isRequestStatusLive, bound to the consumer's skapi instance (skapi-js 2.5.0+). */
    isRequestStatusLive?: () => boolean;
    /**
     * Whether a CHAT answer may reach the open web: Claude's `web_search` and
     * `web_fetch` and OpenAI's `web_search` are attached to a chat request only when this
     * resolves to true.
     *
     * OPTIONAL. The project's own setting (`web_access` in the `bq::settings`
     * record, see project_settings.ts; off unless the owner turned it on) is the
     * CEILING, and this option may only restrict below it:
     *     effective = projectSetting && webAccess !== false
     * So `false` here turns the web off for this page whatever the project says,
     * and `true` or unset follows the project. A value above the project setting
     * has no effect: the owner's switch is what lets an answer out onto the web.
     *
     * Chat turns only. An indexing pass keeps the tools it has today, since the
     * worker hands it rendered pages and extracted text and not a URL to fetch.
     */
    webAccess?: boolean;
    /**
     * Whether a chat attachment that the signed-in user already uploaded to this
     * project (same file name, same size, same uploader) is SKIPPED: not uploaded
     * again, not indexed again, the turn using the stored copy's url. Same
     * ceiling rule as `webAccess`, against the project's `skip_duplicate_files`
     * setting, which is ON unless the owner turned it off:
     *     effective = projectSetting && skipDuplicateFiles !== false
     * `false` here lets this page re-upload duplicates on a project that skips
     * them; `true` or unset follows the project. See duplicates.ts for the check.
     */
    skipDuplicateFiles?: boolean;
    /**
     * Reuse the MCP tool listing OpenAI returned on an earlier CHAT turn of this page
     * (OpenAI only). With it, the next chat request carries OpenAI's own
     * `mcp_list_tools` item and OpenAI skips asking the MCP server for its tools again
     * (four sequential requests, about 0.6 s before the model starts).
     *
     * OFF unless set to `true` (the widget and bunnyquery.com set it; verified on a live
     * OpenAI chat 2026-11-25). An account that refuses the item fails one turn, after
     * which reuse stays off for that project in this browser. Costs when on: each
     * reused turn's request body, and so its stored history row, is about 31 to 34 KB
     * larger (the tool list), which also comes back with every history page.
     * Claude turns and indexing passes never use it. See requests.ts ChatTurnContext.
     */
    reuseMcpToolList?: boolean;
    /**
     * skapi.forwardRequestFinalize, bound to the consumer's skapi instance.
     * Stores the version of a streamed turn that history should keep (the engine
     * sends the ASSEMBLED provider body, so history reads it exactly as it reads
     * a buffered turn) and releases that request's chunks. Optional: a host
     * without it can still stream, it just leaves the chunks and an empty row.
     */
    forwardRequestFinalize?: ForwardRequestFinalizeFn;
    /**
     * skapi.forwardRequestStream, bound to the consumer's skapi instance.
     *
     * THE SECOND HALF OF THE DURABILITY GUARANTEE, and without it a streamed turn
     * is only as durable as the tab that started it. A streamed row settles with a
     * status and NO body; the answer is stored as chunks until
     * forwardRequestFinalize says what to keep. A row that settles while no
     * poll is attached (the user closed the tab, a mobile browser discarded it,
     * the device slept and the interval stopped) is therefore never finalized, and
     * a later history load sees a terminal row with no body and used to emit no
     * assistant bubble at all: the answer simply gone from the conversation, with
     * every byte of it still sitting in the chunk table.
     *
     * This is the documented way back to it. Given the request id it fetches every
     * chunk of an already-finished turn in one pass (paging internally on `more`)
     * and delivers them in order through `onStream`, then resolves. The engine
     * feeds those into a fresh SSE parser and treats the assembled body exactly as
     * it treats a live one, including finalizing it, which stores the answer as
     * ordinary history and releases the chunks, so each row is recovered at most
     * once ever.
     *
     * Optional. Without it the engine still marks such turns (`_streamPending` on
     * the bubble) but has no way to read them back, so a host that ignores this
     * behaves as it does today.
     *
     * NOTE THAT THIS HOOK, NOT `liveStreaming`, IS WHAT ARMS RECOVERY. See
     * streamRecoveryEnabled() below for why the two decisions are separate.
     */
    forwardRequestStream?: ForwardRequestStreamFn;
    /**
     * Observation hook for a live-streaming turn, called at most once per paint
     * (about once a second) plus once when the turn settles.
     *
     * The engine already paints the answer text into the pending bubble itself,
     * so a host needs this ONLY for the affordances the engine deliberately does
     * not decide the presentation of: a "thinking..." line, or a "querying sales
     * table..." row drawn from the tools the model reached for before any answer
     * text exists. Optional, and a host without it behaves exactly as today.
     *
     * Never throw from it: it is called on the paint path and a throw would cost
     * the user the rest of their answer. The engine guards it anyway.
     */
    onLiveStreamUpdate?: (update: LiveStreamUpdate) => void;
    /**
     * Force the read-back of already-streamed turns OFF, even though the chunk
     * reader is injected.
     *
     * There is no need to set it to turn recovery ON: injecting
     * `forwardRequestStream` is what arms it (see streamRecoveryEnabled).
     * This exists only as the way back out for a host that wants byte-for-byte the
     * pre-recovery rendering of a terminal-but-empty row - no bubble, no marker, no
     * chunk read - while keeping the reader available for its own use. Omit it and
     * nothing changes.
     */
    streamRecovery?: boolean;
    /**
     * Single-item csr-poll point lookup (skapi.util.request('csr-poll', {id,
     * service, owner}, {auth:true})). For a RESOLVED item the backend returns
     * the provider response body itself; for a failed one, the resolved error.
     * Used by ChatSession.hydrateCompactItems to fetch the real bodies of
     * compact history stubs when the user expands an indexing row. Optional:
     * without it, stubs keep their server-extracted heads.
     */
    csrHistoryItemLookup?: (fullId: string, service: string, owner: string) => Promise<any>;
    /**
     * Read a document's page progress: the `data` of its "prog::<storagePath>" record
     * ({ pages_saved, pages_total }), which the MCP keeps while the document's pages are
     * saved, or null when there is none. Optional: without it a row shows passes only.
     * Asked by the 10-second queue check for files still being indexed.
     */
    readIndexProgress?: (service: string, storagePath: string) => Promise<{
        pages_saved?: number;
        pages_total?: number | null;
    } | null>;
    /**
     * The request ids of one file's indexing passes: the unique ids "pass::<storagePath>#<id>"
     * the worker writes as each pass starts (getUniqueId, prefix "pass::<storagePath>#", every
     * page), answered as the ids after "#" in any order. With it (and csrHistoryItemLookup) the
     * chat history fetches the CONVERSATION only and a file's row loads its passes when opened
     * (ChatSession.loadRunPasses). Without it the history pages the indexing queue as before.
     */
    listIndexPasses?: (service: string, storagePath: string) => Promise<string[]>;
    /**
     * THE RECONCILER'S READS (reconciler plan, section 3; skapi-js 2.7.0 or newer). All
     * three are optional, and a host hands over only what its skapi-js has: with
     * `forwardRequestStatus` AND `forwardRequestRead` the engine follows every waiting
     * item with one batch read per look (ChatSession's reconciler) instead of one poll
     * per request; without them it keeps today's polls, and its looks re-attach a
     * failed poll through the old by-id read (csrHistoryItemLookup).
     *
     * skapi.forwardRequestStatus(requests, { service, owner, deadline, fresh, signal }):
     * the status of up to 100 requests per call, no bodies.
     */
    forwardRequestStatus?: (requests: any[], opts?: any) => Promise<{
        list: any[];
        [key: string]: any;
    }>;
    /** skapi.forwardRequestRead({ id, url, method, since, service, owner, deadline, fresh,
     *  signal }): one request as an envelope that always carries its status, with a
     *  streamed turn's chunks after `since`. Read once per item that just turned terminal. */
    forwardRequestRead?: (params: any) => Promise<any>;
    /** skapi.forwardRequestQueueCounters(queues, { service, owner, deadline, fresh,
     *  signal }): the tiny counter rows of up to 20 queues. Read on every look; the
     *  requests themselves are read only when a counter moved, on a trigger, or once a
     *  minute. Optional even with the two above: without it every look reads statuses. */
    forwardRequestQueueCounters?: (queues: string[], opts?: any) => Promise<{
        queues: {
            [name: string]: any;
        };
    }>;
    /**
     * Ask the host to refresh what it shows of a project's records, because indexing
     * work of that project just settled and none is left in this page's queue. A data
     * hook: called with no chat view mounted too (the files page, the records page), and
     * only in the tab that holds the project's settle lock. Optional; never throws.
     */
    refreshRecords?: (projectId: string) => void;
}
declare function configureChatEngine(config: ChatEngineConfig): void;
declare function chatEngineConfig(): ChatEngineConfig;
/**
 * The host handed over the reconciler's two reads (batch status and envelope read), so
 * the engine follows waiting items with batch reads instead of one poll each. False on
 * an older skapi-js: the engine then keeps today's polls (see forwardRequestStatus).
 */
declare function reconcilerReadsEnabled(): boolean;
/**
 * A send may carry a client reference (`cref`). Only with the reconciler's reads: the
 * same skapi-js (2.7.0) brought both, and an older one drops the key anyway, so a send
 * whose ack was lost could never be matched by it.
 */
declare function crefSupported(): boolean;
/** True when the consumer has opted in to live streaming of chat turns. */
/** Socket delivery of the stream: the host asked (`liveStreaming`) AND the turn streams. */
/** Request status push is on: the host asked for it and handed over onRequestStatus. */
declare function statusPushEnabled(): boolean;
/** Status frames are arriving right now (false when status push is off). */
declare function statusPushLive(): boolean;
/**
 * The web switch for a chat turn, SYNCHRONOUSLY: the project's cached
 * `web_access` setting (off unless the owner turned it on), restricted by the
 * host's `webAccess` option when that is `false`. For a template or a prompt
 * builder, which have nowhere to await. Reads the cache as it stands, so before
 * the settings fetch settles it answers the default; request builders use
 * resolveWebAccess below instead.
 */
declare function webAccessEnabled(service?: string): boolean;
/**
 * The same switch, awaiting the project's settings record. Never rejects: a
 * failed or impossible read (no reader injected, a signed-out visitor on a
 * require_login project) settles as "unset", which is off. Cheap after the first
 * call per project: the store dedupes and caches. `override` is a per-call host
 * value that may only restrict (see underCeiling).
 */
declare function resolveWebAccess(service?: string, override?: boolean): Promise<boolean>;
/**
 * The project's answer mode for a chat turn, awaiting its settings record so the
 * first turn after a page load reads the stored value (same reason as
 * resolveWebAccess). Never rejects: a failed or impossible read settles as
 * 'standard', which adds nothing to the request. There is no host option: the
 * mode is the project owner's choice. See project_settings.ts AnswerMode.
 */
declare function resolveAnswerMode(service?: string): Promise<AnswerMode>;
/**
 * The skip-duplicates switch for an upload, SYNCHRONOUSLY: the project's cached
 * `skip_duplicate_files` setting (on unless the owner turned it off), restricted
 * by the host's `skipDuplicateFiles` option when that is `false`. Answers the
 * default before the settings fetch settles; the upload path uses
 * resolveSkipDuplicateFiles below.
 */
declare function skipDuplicateFilesEnabled(service?: string): boolean;
/**
 * The same switch, awaiting the project's settings record. Never rejects: a
 * failed read settles as "unset", which for this switch is ON (the default), so
 * a project that cannot be read still skips duplicates unless the host said no.
 */
declare function resolveSkipDuplicateFiles(service?: string): Promise<boolean>;
/**
 * True when a streamed turn whose answer never reached its row can be READ BACK.
 *
 * IT ASKS FOR THE READER ALONE, NOT FOR WHETHER NEW TURNS STREAM, AND THAT SPLIT IS
 * THE WHOLE POINT. "Should NEW turns stream?" and "can an ALREADY streamed row be recovered?"
 * are two different questions about two different sets of rows, and answering both
 * with one flag strands the second set the moment the first answer changes.
 *
 * The failure, and it is not hypothetical - it is what turning the feature off
 * does. A row streamed yesterday holds its answer in the chunk table and a status
 * and no body on the row; only csr-finalize ever copies one onto it. Take
 * streaming away today (a host stops handing over the finalize hook, a client's
 * skapiSupportsStreaming probe degrades the instance to buffered) and every one of
 * those rows instantly becomes unmarked,
 * unrecoverable and unreadable: the mapper emits no bubble for it, the recovery
 * never looks at it, and its answer is unreachable with every byte of it still
 * stored. Rolling a rendering flag back must not delete anybody's history.
 *
 * The reader is the honest test because it is the CAPABILITY the recovery needs.
 * Without it the engine could mark such a turn and never fill it in, trading a
 * missing bubble for a permanently empty one, which is strictly worse than the
 * bug - so the marker is still only ever minted when something can act on it.
 *
 * The cost of asking the wider question is one wasted read, once, on a row that
 * was terminal and empty for some reason other than streaming (a buffered turn
 * whose body the worker never managed to spill). That read finds no chunks, the
 * bubble is dropped, and the list looks exactly as it did before. Set
 * `streamRecovery: false` to opt out of even that.
 *
 * The reader is asked for through resolveForwardRequestStream: `forwardRequestStream`.
 */
declare function streamRecoveryEnabled(): boolean;
/**
 * Does a given skapi INSTANCE support the streaming half of the protocol? Ask this
 * before handing the engine the two streaming hooks, and hand over neither (buffered
 * replies) when the answer is no.
 *
 * THE FAILURE THIS PREVENTS, and it is the one the SDK's own docs call quiet. A
 * streamed turn carries TWO `stream` flags: skapi's (relay the destination's bytes
 * into the chunk table) and the DESTINATION's own field inside `data`, which
 * BunnyQuery is the party that sets, because skapi relays bytes and knows no
 * vendor. skapi validates the request's params against a schema and KEEPS ONLY
 * THE KEYS IN THAT SCHEMA, so an skapi-js predating the feature does not reject
 * `stream` - it silently DROPS it. What
 * ships is then the exact split
 * chatStreamWiring exists to make impossible: the destination is asked to answer in
 * SSE frames, skapi waits and stores the whole transcript on the row, and
 * extractClaudeText / extractOpenAIText read a wall of `data: {...}` lines where a
 * document should be and find no answer at all. Nothing throws and nothing logs;
 * the user gets an empty reply on every single turn.
 *
 * It lives in the ENGINE rather than in each client because the two clients are
 * diffed against each other and this is precisely the kind of predicate that forks:
 * the widget must ask it (init() takes the EMBEDDER's instance, and an embed page
 * pins its own skapi-js version, so streaming is granted by this probe and never
 * assumed) and agent.vue must ask it too (its instance is the repo's own, so
 * only a stale node_modules or an unbuilt skapi-js can fail it - which is exactly
 * the state a dev flipping the constant is most likely to be in, and a silently
 * empty chat is the worst possible way to find out).
 *
 * Probed by the two public METHODS rather than by a version string, for two
 * reasons. They ship in the same change as the `stream` key (one feature: the
 * relay, the finalize that stores what to keep, and the read-back), so an SDK
 * missing them is exactly the SDK that would drop the flag. And they are not merely
 * a proxy for the capability, they ARE half of it - the engine needs finalize to
 * store a streamed answer onto its row and stream to read an unfinalized one back,
 * and streaming without either leaves every answer in the chunk table with nothing
 * able to fetch it. There is no cheap DIRECT probe of the schema: the only way to
 * learn that `stream` was dropped is to send a real request and read an empty
 * answer, which is the bug itself.
 *
 * ONLY THE NEW PAIR ANSWERS YES (owner, 2026-11-20). forwardRequestStream and
 * forwardRequestFinalize shipped with the forwardRequest rename (skapi-js 2.1.0), after
 * the `stream` key, so each IS the capability. The old clientSecretRequestStream /
 * clientSecretRequestFinalize pair is no longer accepted: the engine no longer reads the
 * old transport keys at all, so an SDK with only that pair could not be wired anyway.
 *
 * A presence probe is safe for these two names in a way it is NOT for forwardRequest
 * itself: no skapi-js ever shipped a forwardRequestStream or forwardRequestFinalize
 * that meant something else, while an older forwardRequest exists and is the retired
 * streaming forwarder. That is why the widget's family probe asks for
 * forwardRequestHistory instead.
 */
declare function skapiSupportsStreaming(sk: any): boolean;

/**
 * The reconciler's clock and the cross-tab settle lock (reconciler plan, sections 3 and 4b,
 * BUNNYQUERY_CHAT_RECONCILER_PLAN.md).
 *
 * WHAT LIVES HERE. Only the parts that know nothing about chats: one timer chain per page
 * (LookScheduler), the triggers that pull its next look forward, the deadline and the
 * generation that make a hung look harmless, the backoff after a failed look, and the lock
 * that keeps side effects (a next indexing pass, run::/done:: writes, a finalize, a records
 * refresh) to one tab. What a look actually reads and applies is ChatSession's
 * (_reconcileLook in session.ts), handed in as a hook, so this file is testable on its own
 * and the session keeps its own state private.
 *
 * THE RULES IT ENFORCES (owner, 2026-11-24, plan 4b):
 *   1. One loop. One setTimeout handle for the whole page, whatever the number of waiting
 *      requests. Scheduling always clears the previous handle first.
 *   2. Returns never add work. A trigger while a look runs sets ONE follow-up look (the
 *      triggers are merged), never a second loop or a second timer. A trigger while no look
 *      runs starts the look now.
 *   3. A look that does not finish within LOOK_DEADLINE_MS is over: it counts as failed
 *      (nothing on screen changes), its in-flight reads are aborted, and anything its
 *      generation returns later is ignored by the session (alive() is false).
 */
/** How long one look may take in all. */
declare const LOOK_DEADLINE_MS: number;
/** The visible cadence while anything is waiting. */
declare const LOOK_FAST_MS: number;
/** The visible cadence while request status frames arrive (statusPush), and the hidden
 *  cadence while a client-driven indexing chain is open. */
declare const LOOK_SLOW_MS: number;
/** Re-read every open item at least this often, whatever the queue counters say. */
declare const LOOK_STALE_MS: number;
/** Why a look runs. Several merge into one look. */
type LookTrigger = 'tick' | 'return' | 'visible' | 'wake' | 'online' | 'pageshow' | 'reconnect' | 'view' | 'frame' | 'unknown' | 'promote' | 'send' | 'signin' | 'add';
declare function isReturnTrigger(t: string): boolean;
/** One look as the session sees it. */
type LookRequest = {
    /** Generation: grows by one per look. */
    gen: number;
    triggers: {
        [k: string]: true;
    };
    /** Any trigger was a return (see RETURN_TRIGGERS). */
    isReturn: boolean;
    /** Aborts every read of this look at its deadline (undefined without AbortController). */
    signal: any;
    /** False once the deadline passed or a newer look started: drop every result. */
    alive: () => boolean;
    /** Milliseconds left before the deadline (at least 1). */
    remaining: () => number;
};
/** How a look ended: 'ok' (it read what it needed), 'transient' (a read failed on the way:
 *  backoff, nothing changed), 'auth' (the sign-in is gone), 'idle' (nothing to do). */
type LookOutcome = 'ok' | 'transient' | 'auth' | 'idle';
interface LookHooks {
    /** Run one look. Never called twice at once. */
    runLook(req: LookRequest): Promise<LookOutcome>;
    /** Is there anything to follow: `visible` = anything at all (the 3 s cadence), `hidden`
     *  = something worth a look once a minute while the tab is hidden. */
    work(): {
        visible: boolean;
        hidden: boolean;
    };
    /** Status frames are arriving (statusPush) and nothing is waiting to be read again: the
     *  visible cadence slows to a minute. */
    pushLive(): boolean;
    /** The reconnecting / sign-in flags changed (for the views). */
    onFlags(flags: {
        reconnecting: boolean;
        signInNeeded: boolean;
    }): void;
}
/**
 * The one timer chain. See the file note for the rules.
 */
declare class LookScheduler {
    private hooks;
    private timer;
    /** When the pending timer should fire, on both clocks (wake detection). */
    private expectPerf;
    private expectWall;
    private running;
    /** Triggers that arrived while a look ran: exactly one more look runs with them. */
    private pending;
    /** Resolvers of trigger() promises, by the look that will serve them. */
    private waitCurrent;
    private waitNext;
    private backoff;
    private listening;
    private stopped;
    gen: number;
    reconnecting: boolean;
    signInNeeded: boolean;
    /** Diagnostics (and the throwaway checks): looks started, timers armed. */
    looks: number;
    timersArmed: number;
    constructor(hooks: LookHooks);
    /** Pull the next look forward to now. Resolves when the look that serves it ends. */
    trigger(kind: LookTrigger): Promise<void>;
    /** Triggers gathered for a look about to start (see trigger). */
    private starting;
    private waitStarting;
    /** Make sure the chain runs at its cadence when there is work. Never adds a timer when
     *  one is armed or a look is running, so calling it from every add is free. */
    ensure(): void;
    /** The sign-in came back (or the host says so): looks resume at once. */
    signedIn(): void;
    /** Stop the chain (tests, teardown). A later trigger or ensure starts it again. */
    stop(): void;
    isRunning(): boolean;
    private _flags;
    private _listen;
    private _start;
    private _finish;
    private scheduling;
    private _scheduleNext;
    private _arm;
}
/** Has this side effect run in any tab (within a day)? */
declare function sideEffectDone(key: string): boolean;
/**
 * Run `fn` once across the tabs, under the settle lock of (project, queue). `key` names
 * the side effect (e.g. "resume:<request id>"). Never throws; `fn` may be async.
 *
 * Done only when it worked: the side effect is marked in flight (FX_INFLIGHT_MS, so the
 * other tabs leave it alone) while `fn` runs, and done when `fn` returns, or when the
 * promise it returns resolves. A throw or a rejected promise clears the mark and `fn` runs
 * again after a backoff, up to FX_MAX_TRIES times in this tab; a later call with the same
 * key (the next look, another tab) can still run it after that. A tab that finds it in
 * flight elsewhere looks again once that mark would have expired, so a tab that died
 * mid-write does not leave it undone.
 */
declare function runSettleSideEffect(projectId: string, queue: string, key: string, fn: () => any, attempt?: number, tries?: number): void;
/** A client reference for one send: 1 to 64 letters, digits, "_" or "-". */
declare function newClientRef(): string;

/**
 * The AI platforms a project can run on: the first segment of the `ai_agent` option, the name
 * of the project's client secret, and the `platform` every request, history read and run
 * record carries. Everything that has to know "is this one of ours" or "where does it live"
 * asks here.
 *
 * Two families, by the format of the request and of the stored answer:
 *   claude                   Anthropic Messages
 *   openai, grok, gemini     OpenAI Responses. Grok speaks it. Gemini does not: its request is
 *                            written in it and marked `_skapi_wire`, and skapi's worker
 *                            translates on the way out and back (infra provider_wire.py). So a
 *                            stored Gemini turn reads like an OpenAI one everywhere.
 */
type AiPlatformName = 'claude' | 'openai' | 'gemini' | 'grok';
declare const AI_PLATFORMS: AiPlatformName[];
declare const GEMINI_INTERACTIONS_API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
declare const GROK_RESPONSES_API_URL = "https://api.grok.com/v1/responses";
declare function isAiPlatform(value: any): value is AiPlatformName;
/** The value itself when it is a platform, else 'claude' (what an unknown one always fell to). */
declare function asAiPlatform(value: any): AiPlatformName;
/** True for the platforms whose requests and answers are in the Responses format. */
declare function isResponsesPlatform(value: any): boolean;
declare function platformApiUrl(value: any): string;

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
type FoundFiles = {
    files: string[];
    hits: Array<{
        path: string;
        page: number;
        sheet?: string;
    }>;
    /** Named under a "file" or "path" key: used only when no file of that name is known for sure. */
    maybe?: string[];
    /** Tried by the model, and answered with "no such file": never linked. */
    absent?: string[];
    /** Read or returned by a call that worked: never absent, whatever failed on it besides. */
    read?: string[];
};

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

/** sheet: the hit was on a spreadsheet's sheet page (MCP 2026-11-25), whose page number means nothing to a reader. */
type RetrievalHit = {
    path: string;
    page: number;
    sheet?: string;
};
type RetrievalNote = {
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
declare const RETRIEVAL_NOTES_MAX = 6;
/** Ceiling on the estimated tokens all carried notes may add to one request. */
declare const RETRIEVAL_NOTES_TOKEN_BUDGET = 1200;
/** Per-list cap inside one note (files, tables, groups, hits, tools). */
declare const RETRIEVAL_NOTE_MAX_ITEMS = 8;
/** Hard cap on one formatted note. */
declare const RETRIEVAL_NOTE_MAX_CHARS = 600;
/** The marker a carried note opens with. */
declare const RETRIEVAL_NOTE_PREFIX = "[Retrieval note, not shown to the user";
/**
 * What an ANSWER names: db: file links ("[name](db:path)") and src:: ids. The
 * fallback for a body with no tool blocks, and merged into a tool note too so a
 * file the model linked but never queried (it knew the path from history) is
 * still remembered.
 */
declare function retrievalNoteFromText(text: string | null | undefined): RetrievalNote | null;
/**
 * The note for one assistant turn: the body's tool loop when it has one, else
 * what the answer names, else null. `answerText` is the extracted answer, read
 * for file links in both cases.
 */
declare function extractRetrievalNote(body: any, answerText?: string | null): RetrievalNote | null;
/**
 * True when `body` is a provider response this module can read: an Anthropic
 * Messages body (`content` array) or an OpenAI Responses body (`output` array).
 */
declare function providerBodyWasRead(body: any): boolean;
/** An answer without a retrieval note the model wrote itself (it copied ours; it is never true). */
declare function withoutWrittenNote(text: string): string;
/** True when the value is a note this module produced (or an equivalent shape). */
declare function isRetrievalNote(value: any): value is RetrievalNote;
/**
 * One line the model reads. Sections are omitted when empty, the whole thing is
 * capped at RETRIEVAL_NOTE_MAX_CHARS, and it opens with RETRIEVAL_NOTE_PREFIX so
 * the model can tell it from its own earlier words. Returns '' for an empty note.
 */
declare function formatRetrievalNote(note: RetrievalNote | null | undefined): string;

/**
 * ChatSession host adapter + state types.
 *
 * ChatSession is DOM-free and Vue-free; the consumer (bunnyquery widget or the
 * agent.vue chatbox) implements `ChatHost` to bridge identity, rendering, scroll,
 * and the skapi cancel/refresh surface. Everything the session needs that would
 * otherwise touch the DOM or a framework goes through a host hook.
 */

interface ChatIdentity {
    projectId: string;
    /**
     * The PUBLIC project ID: the formatted two-segment token (skapi.project_id).
     * projectId above is the RAW regional code the wire endpoints take; the public
     * token is what MCP tools accept and what prompts must show the model, since the
     * model copies it verbatim into tool calls. Optional for older hosts; prompts
     * fall back to the raw code when absent.
     */
    publicProjectId?: string;
    owner: string;
    /** Per-user queue name (falls back to projectId). */
    userId: string;
    /**
     * This chat is being used by a visitor with NO account, on a project whose
     * owner allows that.
     *
     * It changes where the MCP tools point. A signed-in turn goes to the MCP
     * server's root endpoint and authenticates with the caller's own token; an
     * anonymous turn has no token to send, and an EMPTY one is worse than none
     * (the server cannot identify a project from it, and an empty credential may
     * be rejected by the provider before the request is even made). So an
     * anonymous turn goes to the project-scoped endpoint instead, which is
     * read-only, restricted to public records, and needs no credential at all.
     */
    anonymous?: boolean;
    platform: AiPlatformName | 'none';
    model?: string;
    serviceName?: string;
    serviceDescription?: string;
}
/**
 * Project context captured at the moment the user hit Send, so a turn whose
 * dispatch is delayed (attachment uploads are awaited first) still reaches the
 * project the question was asked of rather than whichever project the user has
 * navigated to by then. Both fields are identity-derived and must be snapshotted
 * together — the system prompt embeds the service name/description/id.
 */
interface PinnedDispatchContext {
    identity: ChatIdentity;
    systemPrompt: string;
    /** Id returned by stageOutgoingMessage. The turn's bubble is already on
     *  screen (staged while its attachments upload), so dispatchComposedMessage
     *  REPLACES that bubble in place instead of pushing a second one at the
     *  bottom — the message keeps the position it was sent in. */
    stageId?: string;
}
/**
 * The file a background-indexing bubble belongs to. Stamped on the REQUEST
 * bubble (both the live one and the one rebuilt from history) so the display
 * layer can group a file's many passes without reverse-parsing the view's
 * formatted label. See indexing_groups.buildChatDisplayList.
 */
interface IndexingFileRef {
    name: string;
    /** Storage path, when known. Preferred group identity: a file can be
     *  re-uploaded under a name that already exists elsewhere. */
    path?: string;
    mime?: string;
    size?: number;
    isReindex?: boolean;
    /** A CONTINUE pass. Its absence across every loaded pass is what tells the
     *  display layer that earlier passes are still unpaged. */
    continued?: boolean;
}
interface ChatMessage {
    role: 'user' | 'assistant';
    content: string;
    /** Retrieval memory (retrieval_memory.ts): what this assistant turn read,
     *  queried or linked, taken off the provider body's tool blocks or, failing
     *  that, the answer's file links. Never rendered. buildBoundedChatMessages
     *  appends it to the turn's LLM copy so a follow-up skips discovery. */
    _retrieval?: RetrievalNote;
    isPending?: boolean;
    isPendingInProcess?: boolean;
    isPendingQueued?: boolean;
    isPendingOlder?: boolean;
    /** PROTOCOL flag: true from the moment a queued turn is dispatched until the
     *  server acknowledges it. It is the token the ack's findIndex matches on, so
     *  nothing may clear it early. It is NOT a style input — see _dimSending. */
    isSendingToServer?: boolean;
    /** PRESENTATIONAL flag: render this bubble dimmed because the turn has not been
     *  handed over yet. Split from isSendingToServer because an ATTACHMENT turn is
     *  un-dimmed the instant its files finish indexing, while the request itself is
     *  still un-acked for another moment; dropping isSendingToServer to achieve that
     *  would cost the turn its _serverItemId (the ack matches on that flag alone, and
     *  a _useBgQueue turn is excluded from every fallback that would recover it). */
    _dimSending?: boolean;
    /** PRESENTATIONAL flag, on the two bubbles of a send without files: submitted, and the
     *  server has not confirmed it yet. Read through isTurnSubmitting, never alone: the
     *  clients show dots for the message and nothing for its reply until then. */
    _submitting?: boolean;
    isCancelled?: boolean;
    isError?: boolean;
    /** With isError: the worker has already sent this pass's window again, so the
     *  failure is not the file's outcome. Set from the row's error payload
     *  (`retried`, see errors.ts isRetriedFailure); never set locally. */
    isRetried?: boolean;
    isBackgroundTask?: boolean;
    /** Set on background-indexing REQUEST bubbles only (see IndexingFileRef). */
    _indexFile?: IndexingFileRef;
    /** Set on a background-indexing RESPONSE bubble whose raw answer carried the
     *  INDEXING_COMPLETE marker. Stamped before the marker is stripped for display,
     *  in every path that builds one (live resolution and both history mappers), so
     *  a run reads the same before and after a reload.
     *
     *  Meaningful ONLY for a client-driven chain, where it is the very signal
     *  maybeResumeIndexing stops on. The worker-driven paths (PDF vision, windowed
     *  reads) advance off the renderer's page count and their prompt deliberately
     *  never asks for the marker, so a model that emits one there is guessing —
     *  which is how an 88-page file once "finished" at page 15. */
    _indexComplete?: boolean;
    _useBgQueue?: boolean;
    /** Mapped from an item delivered by the bg chain of the split history fetch
     *  (stubs or deferred chats). Surface-frontier logic (retention boundary,
     *  clear-horizon) skips these — their ids reach arbitrarily deep. */
    _fromBgChain?: boolean;
    /** Local id of a turn STAGED at Send time while its attachments upload. The
     *  bubble exists before any server request does, so it is never matched by
     *  _serverItemId and is never promoted/cancelled by the queue machinery —
     *  dispatchComposedMessage consumes it (pinned.stageId) when the turn is
     *  finally sent. Staged bubbles are deliberately kept OUT of the history
     *  cache: an unmount kills the upload that would resolve them, so a cached
     *  copy would replay as a bubble that uploads forever. */
    _stageId?: string;
    /** Staged-turn phase 1: its files are still uploading. Renders
     *  "(Uploading files...)", dimmed. */
    isUploadingAttachments?: boolean;
    /** Staged-turn phase 2: the files are up and the turn is waiting for the whole
     *  background-indexing chain behind them to finish. Renders "(Indexing files...)",
     *  still dimmed. Cleared (with _dimSending) by markStagedMessageReady the moment
     *  the queue drains, which is when the turn genuinely becomes "(In queue)". */
    isAwaitingIndexing?: boolean;
    /** PROTOCOL + PRESENTATIONAL: this bubble is being painted from a LIVE stream.
     *
     *  It sits alongside `isPending`, never instead of it. The bubble is still the
     *  turn's "Thinking..." placeholder as far as every settle is concerned (the apply
     *  funnel, ChatSession.applyTerminal, finds a turn's waiting bubble by its server id
     *  AND isPending), and clearing that flag to mean "it has text now" would make the
     *  turn read as already answered, so its real answer would be refused.
     *  What this adds is the one thing those mechanisms do not care about and the VIEW
     *  does: `content` is already worth rendering, so draw the text instead of the
     *  spinner.
     *
     *  Cleared the moment the turn settles, BEFORE the authoritative answer replaces
     *  the live text: from that instant the bubble is an ordinary reply being typed.
     *  The partially painted `content` is deliberately left in place across that clear,
     *  because it is what the typewriter resumes from instead of replaying from zero.
     *
     *  Also read by shouldRescueInFlightMessage: a streaming bubble that has no server
     *  id yet is unrepresentable in a freshly fetched page, so it must survive the
     *  merge or its stream is orphaned with nothing left to paint into. */
    _streaming?: boolean;
    /**
     * This turn's row is TERMINAL but carries no stored answer, because the answer
     * was streamed and nobody ever finalized it: the bytes are in the chunk store,
     * not on the row. The bubble's `content` is therefore UNKNOWN, not empty.
     *
     * That distinction is the whole of the fix for two bugs that looked unrelated.
     * A refetch landing in the window between the row going 'resolved' and finalize
     * storing the body used to ERASE the answer off the screen (the server copy has
     * no content, so the merge dropped the local bubble that did); and a turn that
     * settled while no poll was attached (closed tab, slept device) used to be
     * unrecoverable, because the mapper emitted no assistant bubble at all for a
     * terminal-but-empty row. Both are the same question, "what should the merge
     * believe when the server copy is authoritative but empty", and the answer is
     * this flag: an unknown answer NEVER overwrites a known one, and an unknown one
     * left over after the merge is resolved by reading the chunks back
     * (ChatSession.recoverStreamedAnswer).
     *
     * For a view it is a rendering hint and nothing more: a bubble carrying it with
     * empty content is being fetched, so draw whatever this client draws for a
     * loading answer. A host that ignores it renders an empty bubble for the second
     * or two the recovery takes, which is what it would have rendered anyway.
     *
     * WHEN IT COMES OFF, because that is the half that loses answers. It comes off
     * for a FACT about the turn and never for an event in the client: an answer was
     * recovered and written in, or the chunks were read and were genuinely empty (in
     * which case the empty bubble is removed as well, restoring the list the mapper
     * used to produce). It stays ON when the read FAILED, when the read was STOPPED,
     * and when a live turn settled having painted nothing - three states that say
     * nothing whatever about the turn, and in which the chunks are all still there.
     * A marker cleared on one of those is an answer nothing will ever go back for,
     * so a host may see the same bubble marked across several loads while the reads
     * keep failing; that is the recoverable state, not a stuck one.
     */
    _streamPending?: boolean;
    /**
     * IS ANYTHING ACTUALLY DRIVING THIS BUBBLE RIGHT NOW? The second half of
     * `_streamPending`, and the half a view cannot do without.
     *
     * `_streamPending` says the answer is elsewhere; it does NOT say somebody is on
     * their way to fetch it, and the two are different states that used to render
     * identically. A read that was STOPPED or that FAILED leaves the marker on with
     * the attempt forgotten, so nobody is reading that turn any more. It drew the
     * same loader as a live turn, so a bubble could
     * spin for the rest of the session with nothing behind it - the one thing a
     * spinner must never do, because it is a promise that something is coming.
     *
     * Three states, and only the first of them may draw a spinner:
     *   'active'   a chunk read is in flight or queued for this turn. Something IS
     *              coming; the loader is honest.
     *   'failed'   the last read failed. Nothing is coming until somebody asks
     *              again, so the view owes the reader a way to ask.
     *   undefined  nothing has been tried, or the attempt is over. Same obligation.
     *
     * Written by the engine only, and never persisted anywhere: it describes THIS
     * session's fetching, not the turn. A fresh history page therefore arrives
     * without it, and _adoptLocalAnswers re-stamps the page's still-marked bubbles
     * from the session's own bookkeeping, so a reload during a read does not turn a
     * live loader into a button (and back a second later).
     *
     * Read it through streamRecoveryPhase(msg), never directly: the phase folds in
     * "does this bubble need the affordance at all", and both clients must not
     * answer that twice.
     */
    _streamRecovery?: 'active' | 'failed';
    _serverItemId?: string;
    _localId?: string;
    _cancelling?: boolean;
    _cancelError?: string;
    /** Epoch ms shown as small text under the bubble. From the request history a
     *  USER bubble carries the request's `created` time and an ASSISTANT bubble the
     *  `updated` (response) time; a live bubble is stamped with the wall clock when
     *  it is created, then reconciled to the server value on the next history load.
     *  Absent while a turn is still pending, so no time shows on a "Thinking" bubble. */
    _ts?: number;
    /** Epoch ms the worker began EXECUTING this indexing pass (the SDK's `executed`,
     *  not the enqueue time `created`), carried on the ASSISTANT bubble so it can
     *  show how long the pass actually took
     *  without reaching for its request bubble (a continuation's request is
     *  deliberately hidden from the expanded row, so it is not always there).
     *
     *  Stamped ONLY on an indexing pass's reply. Its presence is therefore also
     *  what SCOPES the duration to indexing responses: an ordinary chat answer
     *  never carries it, so neither view needs a second test. */
    _tsStart?: number;
    _ownerKey?: string;
    /** The client reference the turn was sent with (reconciler plan, section 3 item 9). On
     *  the user bubble of a send; a send whose ack was lost is matched to its row by it. */
    _cref?: string;
    /** A send whose POST got no answer while the reconciler looks for its row by `_cref`:
     *  kept through history merges until its row is found or it is "Not sent". */
    _unconfirmed?: boolean;
    /** A send whose POST got no answer and whose row the server never showed: the reply
     *  bubble says "Not sent. Retry?" and ChatSession.retryNotSent(msg) sends it again.
     *  Never retried on its own. */
    _notSent?: boolean;
}
interface ChatState {
    messages: ChatMessage[];
    /** Pending/uploaded attachment objects (view-shaped); the engine mutates
     *  status/progress during upload, the view renders them. */
    attachments: any[];
    uploadingAttachments: boolean;
    sending: boolean;
    typing: boolean;
    typingAbort: boolean;
    loadingHistory: boolean;
    loadingOlderHistory: boolean;
    /** A deferred bg stub batch (first-paint split fetch) is still in flight;
     *  views show a small 'loading indexing history' hint while true. */
    bgHistoryLoading: boolean;
    historyEndOfList: boolean;
    historyStartKeyHistory: string[];
    historyRequestToken: number;
    gateRefreshToken: number;
    /** Saved pages of each document being indexed, by storage path (owner, 2026-11-20):
     *  `saved` of `total` pages, read from the MCP's prog::<path> record by the 10-second
     *  queue check (config readIndexProgress). Only files with passes still tracked are
     *  refreshed; a row shows it while the file is indexing. */
    indexPageProgress?: {
        [storagePath: string]: {
            saved: number;
            total: number | null;
            at: number;
        };
    };
    /** Per-file paging of a run's passes loaded on demand (ChatSession.loadRunPasses), by
     *  storage path: every pass id the file has (newest first), how many are on screen,
     *  whether a load is in flight, and whether the oldest one is loaded. */
    passPaging?: {
        [storagePath: string]: {
            ids: string[];
            loaded: number;
            loading: boolean;
            done: boolean;
            error?: string;
            pagesRead?: number;
        };
    };
    /** Files the SERVER still has unresolved indexing work for, by the key a
     *  collapsed row uses (storage path, else filename). Lives on the state rather
     *  than privately so a reactive consumer re-renders when it changes. */
    liveIndexKeys: {
        [fileKey: string]: boolean;
    };
    /** Whether `liveIndexKeys` has been answered at least once for this chat. False
     *  means "we have not found out", which the display layer reads as still
     *  working — never as an all-clear. */
    liveIndexChecked: boolean;
    /** The files of liveIndexKeys that have a pass RUNNING, same keys. A live file missing
     *  here only has passes waiting: its row says "Queued". */
    liveIndexRunning?: {
        [fileKey: string]: boolean;
    };
    /** The running half of the last look came back whole (see liveIndexRunning), even when
     *  the pending half did not: a file with an open run that is not running is waiting. */
    liveIndexRunningChecked?: boolean;
    /** A second complete look, a moment after the first, agreed: one alone can fall between two
     *  passes of a live run. */
    liveIndexConfirmed?: boolean;
    /** Files a complete look saw leave the queue, kept until they are live again (same keys
     *  as liveIndexKeys). The display reads them like done:: markers. */
    liveIndexSettled?: {
        [fileKey: string]: boolean;
    };
    /** Server item ids of the indexing passes that existed — on the row, or on the
     *  bg queue — when the user STOPPED that file. Two readers, one fact:
     *  buildChatDisplayList reports the run as stopped when it holds any of them
     *  (a stop routinely leaves no other trace), and _applyIndexCancellations
     *  refuses to let one of them lift the stop the way a genuinely new indexing
     *  request does. Ids, not file keys: they name the RUN that was stopped, so a
     *  later re-index of the same file cannot inherit it. On the state, like
     *  liveIndexKeys, so a reactive consumer re-renders the moment a stop is
     *  recorded — a stop with nothing left to cancel changes no message at all. */
    stoppedIndexIds: {
        [serverItemId: string]: boolean;
    };
    /** The reconciler's last look failed on the way (network, timeout, 429, 5xx) and it is
     *  trying again with backoff. Nothing on screen was changed by the failure; a view may
     *  show a small "Reconnecting..." note while this is true. */
    reconnecting?: boolean;
    /** The reconciler's reads are refused for want of a sign-in. Looks resume on the next
     *  sign-in (ChatSession.noteSignedIn); a view may say "Sign in to see the latest
     *  answers" while this is true. */
    signInNeeded?: boolean;
    /** The background indexing queue of a project as the reconciler last read it, for a
     *  page that shows indexing state with or without a chat view (the dashboard's files
     *  page), by project id. Filled while someone watches it (ChatSession.watchIndexQueue).
     *  `keys` holds the storage paths and file names with a pass waiting or running;
     *  `checked` is false when the read came back cut off (absence then proves nothing);
     *  `at` is when the read ran (a re-served read keeps its time, so two different `at`
     *  values are two independent looks). */
    indexQueues?: {
        [projectId: string]: IndexQueueSnapshot;
    };
}
interface IndexQueueSnapshot {
    keys: {
        [fileKey: string]: true;
    };
    checked: boolean;
    at: number;
    /** The keys with a pass running at that look; every other one waits. */
    running?: {
        [fileKey: string]: true;
    };
    /** `running` is complete, even when `checked` is false (a long line of waiting files). */
    runningChecked?: boolean;
}
interface ChatHost {
    /** Read live (platform/model/name can change between sends). */
    getIdentity(): ChatIdentity;
    /** The chat system prompt (consumer-built; agent.vue uses a formatted id). */
    buildSystemPrompt(): string;
    /** Re-render the whole message list (coalesced). */
    notify(): void;
    /** Re-render a single message bubble in place (typewriter ticks). */
    refreshMessageBubble(idx: number): void;
    scrollToBottom(smooth?: boolean): Promise<void> | void;
    /** Scroll only if the user is pinned to the bottom (does not force-pin). */
    scrollToBottomIfSticky(smooth?: boolean): Promise<void> | void;
    /** A history page finished loading and rendering. OPTIONAL. The view uses it
     *  to page further when the message box came out too short to scroll — the
     *  only trigger for loading older history is a scroll to the top, so a box
     *  that cannot scroll has no way to reach page 2 (see viewport_fill). Only
     *  the view can measure that, which is why the engine merely announces it. */
    onHistoryLoaded?(fetchMore: boolean, token: number): void;
    /**
     * A list refresh just changed heights: put the reader back where they were.
     *
     * Called at BOTH moments a first-page refresh moves things — the surface page
     * landing, and the deferred background-indexing batch merging on top of it a
     * round trip later — because leaving a wrong position on screen between the two
     * is what reads as "the scroll jumped, then travelled somewhere else".
     *
     * The view owns the decision (it is the only side that can measure): pinned to
     * the bottom means the bottom AFTER the batch merged, anywhere else means the
     * exact line the reader was on. Falls back to scrollToBottomIfSticky when a host
     * does not implement it, which is the old behaviour.
     */
    settleScroll?(): void;
    cancelRequest(opts: {
        url: string;
        method: string;
        id: string;
        queue: string;
        service: string;
        owner: string;
    }): Promise<{
        removed?: boolean;
        message?: string;
    } | any>;
    refreshSession(): Promise<boolean>;
    /** Build the "Indexing:/Reindexing: …" label (view-side display formatting). */
    formatIndexingLabel(name: string, mime?: string, size?: number | null, storagePath?: string, reindex?: boolean, continued?: boolean): string;
    /** drainBgTaskQueue is a no-op until the chat view is mounted. */
    isViewMounted(): boolean;
    /**
     * Optional. Read the run:: records of these files again (reconciler plan, section 3
     * item 1). The engine follows a file whose record says 'working' (syncFileRuns) until
     * the record says it ended or a complete look at the queue finds no pass of it, and
     * asks for this every 30 seconds meanwhile, while the file is not seen live. The host
     * re-reads its records and hands the 'working' paths back through syncFileRuns.
     */
    recheckFileRuns?(projectId: string, storagePaths: string[]): void;
    /**
     * Optional. This file's run:: record as it is stored now, or null when it has none.
     * claimIndexRun asks before a file is sent, only while more files are queued than one
     * look at the queue shows. Reject when it could not be read.
     */
    readFileRun?(storagePath: string): Promise<{
        status?: string;
        queue?: string;
        platform?: string;
        finished?: number;
    } | null>;
    /**
     * Optional. A provider answer (or a provider error) just settled a request of this
     * project, whichever path read it (a poll, a look, a stream). The host may judge the
     * project's API key from it (web-bunnyquery's "Your API key is invalid"). Called once
     * per request, after the bubble is written.
     */
    onProviderAnswer?(projectId: string, platform: AiPlatformName, result: any): void;
    /** Clear-horizon timestamp (localStorage, per service#platform) — view-owned. */
    getClearedAt(): number;
    uploadFile(args: {
        file: File;
        storagePath: string;
        checkExistence: boolean;
        onProgress?: (p: any) => void;
        setAbort?: (abort: () => void) => void;
    }): Promise<any>;
    /** Mint a temporary CDN URL for a stored file. */
    getTemporaryUrl(storagePath: string): Promise<string>;
    /** Delete a file's AI-index record ("src::<storagePath>") ahead of a
     *  reindex/overwrite so the agent re-creates it fresh instead of colliding/
     *  duplicating. The skapi backend cascades a src:: delete to the record's
     *  reference-linked children. OPTIONAL — hosts that don't implement it fall
     *  through to a plain re-index. Implementations must be best-effort (swallow
     *  "not found" / permission errors so indexing still proceeds). */
    deleteExistingFileRecord?(storagePath: string): Promise<any>;
    /**
     * Create the file's "src::<storagePath>" record before indexing starts, so every pass has a
     * reference target that exists. Optional: a host without it keeps the old behaviour, where
     * whichever pass got there first created the record and the others hoped it had.
     */
    ensureFileIndexRecord?(storagePath: string, meta?: {
        name?: string;
        mime?: string;
        size?: number;
    }, accessGroup?: UploadAccessGroup): Promise<any>;
    /**
     * The access group a file's EXISTING "src::" record is at, or null when it has
     * none (never indexed). Read by the engine BEFORE it deletes that record for a
     * re-index or an overwrite: re-indexing a file is not a decision about who may
     * read it, so the file keeps its group, and it is then passed to
     * ensureFileIndexRecord as `accessGroup` and used for the indexing prompt
     * instead of asking uploadAccessGroup (which may prompt again, or apply a
     * changed project default and declassify a private file). Optional; a host
     * without it re-decides the group as before. Should reject (not answer null)
     * when the record could not be read, so a read failure never re-classifies.
     */
    readFileAccessGroup?(storagePath: string): Promise<UploadAccessGroup | null>;
    /**
     * The access group this file's records must be written at: the uploader's
     * choice, which is the project default or a per-upload answer.
     *
     * Asked PER FILE, and asked AFTER ensureFileIndexRecord has run, because the
     * host is what actually creates the "src::" record and it must report the
     * group it really used. The engine threads the answer into the indexing
     * prompts so the agent's own records land in the same group; a record saved
     * under a different group is in a different table and never comes back with
     * the rest of the file.
     *
     * Optional and may return a promise. A host without it (or one that returns
     * nothing) gets "authorized", which is what every record used before the
     * setting existed.
     */
    uploadAccessGroup?(storagePath: string): UploadAccessGroup | undefined | Promise<UploadAccessGroup | undefined>;
    /**
     * "Has the signed-in user already uploaded this file to this project?" Asked
     * BEFORE a member's bytes go up, only while the skip-duplicates switch resolves
     * on (config.ts resolveSkipDuplicateFiles: the project's `skip_duplicate_files`
     * setting, on by default, restricted by the host's `skipDuplicateFiles: false`).
     * `file.name` is the name as STORED (the last segment of the storage path the
     * host itself produced), `file.size` the byte count. A match means the member
     * is neither uploaded nor indexed: the turn takes the stored copy's url and
     * the chip says so. Null, a rejection or a missing hook all mean "upload as
     * usual"; the engine's findDuplicateUpload is the ready-made implementation.
     */
    findDuplicateUpload?(file: {
        name: string;
        size: number;
        blob?: Blob;
    }): Promise<{
        storagePath: string;
    } | null> | {
        storagePath: string;
    } | null;
    /**
     * Optional. Every linked copy of the project, read fresh (one shared index for
     * identical files; the engine's listLinkedCopies is the ready-made implementation).
     * With it, an Overwrite of an ORIGINAL sends its copies again afterwards (the oldest
     * becomes the new original, the others link to it). Missing or null: nothing is sent.
     */
    findLinkedCopies?(): Promise<Map<string, {
        original: string;
        claim?: string;
        linkedAt?: number;
        owner?: string | null;
    }> | null>;
    /** Map a relative path to the consumer's db storage key (e.g. uid-prefixed). */
    storagePathFor(relPath: string): string;
    getMimeType(name: string): string | null;
    /** Non-dismissible "file exists" prompt → skip, keep+reindex, or overwrite. `storagePath` is the
     *  stored file's, for what the prompt says of it (describeStoredCopy). */
    promptOverwrite(filename: string, storagePath?: string): Promise<'overwrite' | 'reindex' | 'skip'>;
    /** Clear the "apply to all" overwrite choice at the start of a batch. */
    resetOverwriteBatch(): void;
    /** Re-render the attachment chip row (progress / status). */
    renderAttachmentChips(): void;
    /** Enable/disable composer controls during an upload batch. */
    updateComposerControls(): void;
}

/**
 * Background file-indexing turns, collapsed into ONE row per file.
 *
 * A single upload can produce many chat turns: the first "Indexing: <file>" pass
 * plus up to MAX_INDEXING_RESUME_PASSES CONTINUE passes, each with its own
 * request AND response bubble. Rendered flat, that reads as the same task
 * repeating forever, and any real question the user asks in between gets buried.
 *
 * buildChatDisplayList turns the flat message array into a DISPLAY list in which
 * every message belonging to one run of one file (however far apart the passes
 * sit, and whatever else is interleaved between them) is represented by a single
 * group entry, rendered at the position of that run's FIRST loaded pass.
 *
 * First, not newest. The message array is ordered by request CREATION time, and
 * a run's later passes are created one at a time as the previous one resolves —
 * by the client for the paged text path, and by the WORKER itself for the
 * rendered-page (PDF) path, which the client only learns about on its next
 * first-page history fetch. So a pass is routinely created minutes after the
 * upload, on a queue that runs in parallel with the foreground chat. Anchoring
 * at the newest pass meant one such late pass dragged the whole run — every
 * earlier pass with it — below any question the user had asked in the meantime,
 * and made a run that had visibly finished before the question render after it.
 * Anchoring at the first pass puts the row where the run actually began, which
 * is a position no later pass can change:
 *   - a new pass never relocates the row, so nothing under the reader shifts;
 *   - a question asked after the upload always renders below the row, which is
 *     the order it happened in.
 * The cost is that a long-running index does not follow the conversation to the
 * bottom: once the user has chatted past the upload, the spinner and the Stop
 * button sit above their newest turns. That is a scroll away, and the row no
 * longer lies about when the work started.
 *
 * Paging older history is the one thing that CAN move the row: an older page
 * carrying earlier passes of a run already on screen moves it up into that page.
 * That happens at most once per run, only for a run whose start was never
 * loaded (`mayHaveOlder`), and it is the same event that already re-derives
 * `runKey` — so the view treats it as a new row either way.
 *
 * One row per FILE, not per run. A file indexed and later indexed again (a
 * re-upload, an explicit Reindex, a retry after a failure) has several RUNS in
 * the transcript, each opened by its own "A new file has just been uploaded"
 * pass. They are attributed as separate groups (mixing their passes would let an
 * old failure be painted over by a new success, or a new run inherit an old
 * stop), but only the NEWEST run of a file is rendered once the older ones have
 * settled. Two green "Indexed" rows for one file read as a duplicate, not as
 * history, and a superseded run's verdict is not the file's state. An older run
 * that is still working stays visible until it settles, so a double dispatch is
 * never hidden while both chains are live and its Stop button stays reachable.
 *
 * The group deliberately reports no authoritative pass TOTAL. History is paged
 * newest-first, so any total computed from loaded messages is a lower bound that
 * a later scroll-up would contradict. It reports STATE (indexing / indexed /
 * failed), how many passes are currently loaded, and `mayHaveOlder` when the
 * file's first pass is not among them.
 *
 * For the same reason it also reports NOT KNOWING. A run whose start is still
 * being paged in, and a worker-driven run whose queue state has not been asked
 * for yet, are both rows whose state is a moving target — and on a chatbox that
 * was just opened, that is most of them. `resolving` marks those, so the view can
 * say which wait it is waiting on rather than committing to "indexing" or
 * "indexed" on a fraction of the evidence.
 *
 * Pure and view-agnostic: agent.vue and the BunnyQuery widget both render from
 * this, so the two stay identical.
 */

type IndexingGroupStatus = 'active' | 'done' | 'error' | 'cancelled';
type IndexingGroup = {
    /** The FILE this row is about: storage path when known (a file can be
     *  re-uploaded under a name that already exists elsewhere), else name. Shared
     *  by every run of that file, and what ChatSession.cancelIndexingGroup and
     *  _indexKeyOf match on — never use it as a render key.
     *
     *  It IS the key for persistent view state, above all the expansion state. That
     *  used to be keyed by runKey, which is renamed the moment a run's true first
     *  pass loads (see below) — so a row the user had opened silently closed itself
     *  mid-indexing, every time a pass arrived ahead of the earlier ones. This never
     *  changes for the life of a file. The cost is that two runs OF THE SAME FILE
     *  (an index and a later re-index) open and close together, which is a fair
     *  reading of "show me this file's steps" and is not a state the user can be
     *  surprised out of. */
    key: string;
    /** Identity of this ROW: one indexing RUN of that file. A file indexed on
     *  Monday and re-indexed on Wednesday is two runs, and merging them into one
     *  group claimed Monday's passes for Wednesday and let Monday's failure be
     *  overwritten by Wednesday's success. They stay separate groups; what the
     *  view gets is only the newest of them once the rest have settled (see the
     *  file docstring). Named after the run's FIRST loaded pass (see where it is
     *  assigned below), so passes appended to the run and other runs appearing on
     *  either side of it never rename a row already on screen.
     *
     *  This is the RENDER key, and only that. It is renamed when the run's true
     *  first pass finally loads — routine while a worker-driven chain is running,
     *  since a pass adopted from the queue can reach the client before the earlier
     *  ones are paged in — and a rename is exactly right for a DOM key (the row did
     *  change identity) but wrong for anything the USER set. Key that on `key`. */
    runKey: string;
    name: string;
    path?: string;
    mime?: string;
    size?: number;
    /** True when any loaded pass was a re-index of an already-stored file. */
    isReindex: boolean;
    /** Every message of this file, in chat order, with its index in the source
     *  array (so cancel/typewriter paths keep addressing the real message). */
    members: {
        msg: ChatMessage;
        index: number;
    }[];
    /** Indexing passes LOADED (request bubbles), never a server-side total. */
    passCount: number;
    status: IndexingGroupStatus;
    /** Server item ids of the passes that are still queued/running, so the row can
     *  offer a stop button (ChatSession.cancelIndexingGroup cancels each). Empty
     *  when nothing is cancellable — a finished file, or a live pass whose server
     *  id has not come back yet. */
    cancellableIds: string[];
    /** This row is in the middle of stopping: a cancel request is in flight for one
     *  of its passes, or the user stopped the run and a pass is still running. Both
     *  mean the same thing to a view — the Stop has been spent, so the button reads
     *  "Stopping..." and is not offered again. */
    cancelling: boolean;
    /** The user stopped this run.
     *
     *  NOT the same as `status === 'cancelled'`, and the difference is the whole
     *  reason it exists: a stop landing on a pass that is already RUNNING cannot
     *  un-run it, so the row stays `active` until that pass settles. `status` then
     *  describes the work (something is still running) and this describes the user's
     *  decision (no more of it will be started). */
    stopped: boolean;
    /** Why the last cancel attempt failed (e.g. the pass had already finished). */
    cancelError?: string;
    /** The file's first pass is not among the loaded messages, so earlier passes
     *  exist in history that has not been paged in yet. */
    mayHaveOlder: boolean;
    /** Position in the source array this collapsed row renders at: the index of
     *  the run's FIRST loaded pass (see the file docstring for why not the last). */
    anchorIndex: number;
    /** Identity of the turn at `anchorIndex` — its server item id, or its local id
     *  while it has none, or `''` when it has neither. The views stamp this on the
     *  row (`data-row-pos`) so the scroll anchor can tell a row that RELOCATED (an
     *  older page moved the run's start) from one that merely gained a pass. They
     *  must not re-derive it from `members`: which member the row renders at is
     *  this module's decision, and the two silently disagreed once already. */
    anchorId: string;
    /** `members` minus the turns an EXPANDED row should not show: every CONTINUE
     *  request, and the running pass's empty placeholder.
     *
     *  A continuation's request bubble says "Indexing (continuing) <file>" and
     *  nothing else — it repeats the row's own header once per pass, so a long file
     *  read as the same line over and over with the actual findings buried between
     *  them. The pass is still represented, by its RESPONSE. The placeholder goes
     *  for a different reason: the row now carries one loader of its own for as long
     *  as work remains, and two spinners in one open row is noise.
     *
     *  Additive. `members` is untouched and is still what every count, status,
     *  cancel and anchor decision reads — several of them are only correct on the
     *  full list (a `mayHaveOlder` run's members[0] IS a continuation). */
    visibleMembers: {
        msg: ChatMessage;
        index: number;
    }[];
    /** Who advances this file's chain, which decides what can confirm it is over:
     *  'single' one pass and done; 'client' this client dispatches each CONTINUE
     *  pass and stops on the model's completion marker; 'worker' the server advances
     *  the loop off the renderer's page count and the client is only a spectator. */
    driver: 'single' | 'client' | 'worker';
    /** Positively established that no further indexing work will happen for this
     *  run. NOT "the file was fully read" — a cap-out, a failure and a stop are all
     *  finished, and the row's own status says which.
     *
     *  False means "not established", which includes "still running" AND "we have
     *  not been able to find out". The view shows a loader for both, deliberately:
     *  the alternative default is the failure this exists to prevent, a row that
     *  reads "Indexed" between two passes of a file still being read. */
    finished: boolean;
    /** This row cannot honestly claim a state yet, because something it is derived
     *  FROM is still being fetched. Both `status` and `finished` are read off the
     *  passes that happen to be LOADED, and on a freshly opened chatbox that is a
     *  moving target: history pages newest-first, so a long run arrives as a tail
     *  of CONTINUE passes while its beginning is still being paged in. The row was
     *  picking a side through that window — a spinner reading "Indexing" for a file
     *  that finished last week, or a green "Indexed" for one still being read — and
     *  both are verdicts drawn from a fraction of the run.
     *
     *  Only ever set from status 'done'. A loaded pending pass PROVES the run is
     *  live, and an error or a stop is the newest pass's own outcome, which
     *  newest-first paging always has in hand — none of those is a guess, and
     *  hiding any of them behind a loader would lose something the user needs.
     *
     *  For the 'history' reason this means "a fetch is IN FLIGHT", not "the picture
     *  is incomplete". Older history is paged in by explicit triggers only (the
     *  viewport fill, the user scrolling to the top) and nothing auto-fetches on a
     *  row's behalf, so a run whose start is still unloaded once the paging stops
     *  has to go back to reporting what it does know — `mayHaveOlder` and the `+` on
     *  the pass count carry the rest. A "loading..." that never ends is the same lie
     *  pointing the other way.
     *
     *  The 'status' reason is weaker on purpose: "the queue has not answered", which
     *  a permanently failing query never resolves. That is deliberate, because it is
     *  the SAME question as what the row should say when it cannot find out, and
     *  every alternative is worse: a grey clock reading "checking" claims less than
     *  the yellow spinner reading "Indexing" that it replaced. It also self-heals in
     *  practice — the answer is re-sought on every first-page history load and every
     *  settling pass — and gating it on an in-flight query instead would mean
     *  threading a second liveness flag through a retry ladder with nine exit
     *  points, i.e. trading this for a flag that can stick in the other direction. */
    resolving: boolean;
    /** Which wait, so the row can name it instead of just spinning. 'history':
     *  older pages are being fetched and this run's first pass is not among the
     *  loaded ones. 'status': the queue has not yet said whether this file is still
     *  being worked on, which is the only thing that can end a worker-driven run. */
    resolvingReason?: 'history' | 'status';
    /** Synthesized from a durable run:: record: none of the run's passes are
     *  among the loaded messages (bg history still deferred, or the run is older
     *  than the paging cap). Header-and-status only — members/visibleMembers are
     *  empty and there is nothing to cancel; the row is replaced by the real
     *  group the moment actual passes load (same `key`, so expansion state
     *  carries over). */
    stub?: boolean;
    /** The run:: record's stored error text, for a stub row's meta line. */
    stubError?: string;
    /** Why the run failed, in the worker's own words, for the line under a failed row
     *  (a DRM-protected file, a damaged one...). Loaded rows take it from the failed
     *  pass's error bubble, falling back to this run's run:: record; a stub takes it
     *  from its record. Read only while status is 'error'. */
    errorReason?: string;
    /** A run:: row that is live with no pass running yet: waiting in the queue. */
    queued?: boolean;
    /** How long the file took to index (ms), from the run:: record's `started` to its
     *  `finished`. Set only when the record is 'done' and describes THIS run (a stub, or
     *  the newest run of a file whose loaded passes fall inside the record's span; there
     *  the first pass's server time stands in for a `started` it disagrees with). Read
     *  it through indexGroupDurationLabel, which also holds it back from any row that is
     *  not a finished 'done'. */
    durationMs?: number;
    /** When the run started (ms), from its run:: record: the time the row is placed by. */
    placedAt?: number;
    /** This run LINKED the file to an already indexed file with the same content (one
     *  shared index for identical files, identical.ts): no AI ran and the file has no
     *  rows or pages of its own. `original` is the original's storage path when the run::
     *  record named it, else the file name the linked pass's answer gave; `ms` how long
     *  the link took. Read it through indexGroupLinkedLabel. */
    linked?: {
        original: string;
        ms?: number;
    };
    /** The run finished but could not read all of the file (its run:: record says what is
     *  missing). Read it through indexGroupMissingText. */
    missing?: MissingContent;
};
/** What a finished run could not read, from its run:: (or done::) record: the file is searchable
 *  but INCOMPLETE. Written by the worker when a run reaches the end of the file with windows it
 *  had to give up on (an AI provider that will not answer about copyrighted pages...). */
type MissingContent = {
    /** [first, last] page ranges, 1-based. */
    ranges: [number, number][];
    /** How many pages that is (the ranges may be cut short, this is not). */
    pages: number;
    /** Parts with no page number: a stretch of text, some rows, a piece of a recording. */
    parts: number;
    /** The AI provider's own words, when it gave any. */
    reason?: string;
};
/** The missing content a record's `data` describes, or undefined for a whole file. */
declare function missingContentOf(data?: any): MissingContent | undefined;
/** "Missing pages 5-6, 20 (3 pages). The AI provider answered: ..." */
declare function missingContentText(m?: MissingContent | null): string;
type DisplayEntry = {
    kind: 'message';
    msg: ChatMessage;
    index: number;
} | {
    kind: 'indexing';
    group: IndexingGroup;
    index: number;
};
type BuildDisplayListOptions = {
    /** True while older history remains unpaged, which is what makes a group
     *  with no first pass genuinely incomplete rather than merely odd. */
    hasMoreHistory?: boolean;
    /** An OLDER-history fetch is in flight right now — a single page, or the whole
     *  viewport-fill loop (createHistoryFiller's onRunningChange, which spans the
     *  pages between which a per-request flag keeps dropping to false).
     *
     *  Older specifically. A first-page refresh cannot bring in a run's earlier
     *  passes, so counting it here would flip every incomplete row to "still
     *  loading" for the length of a poll that could never have answered it. */
    loadingOlderHistory?: boolean;
    /** Files the SERVER still has unresolved indexing work for, keyed exactly like
     *  IndexingGroup.key (ChatSession.getLiveIndexState). */
    liveIndexKeys?: {
        [fileKey: string]: boolean;
    };
    /** Whether `liveIndexKeys` has been answered at least once for this chat. False
     *  is "we do not know", and a worker-driven run stays unfinished on it. */
    liveIndexChecked?: boolean;
    /** ChatState.liveIndexConfirmed. False: a run that looks stopped is still being checked. Not
     *  given: one look is taken for enough. */
    liveIndexConfirmed?: boolean;
    /** Files of liveIndexKeys with a pass RUNNING (same keys). A live run:: row whose file
     *  is missing here has only waiting passes and is marked `queued`. Absent: unknown, and
     *  no row is marked. */
    liveIndexRunningKeys?: {
        [fileKey: string]: boolean;
    };
    /** The running half of the queue look is complete (liveIndexRunningChecked). With the
     *  pending half cut off (liveIndexChecked false), a file whose run:: record is still
     *  'working' and that is not running is waiting: its row says "Queued" instead of
     *  "Fetching status" until the queue is small enough to list whole. */
    liveIndexRunningChecked?: boolean;
    /** Files carrying the durable done:: completion marker (one prefix sweep),
     *  keyed like IndexingGroup.key (storage path; the bare-name fallback keys
     *  of very old prompts simply never match — they keep the queue inference).
     *  A marker is PROOF the file was read to the end: it settles a worker-run
     *  green without waiting for the queue answer, and it is never withheld by
     *  the resolving logic. A live queue hit still outranks it (a re-index in
     *  flight whose marker-cascade delete lagged). */
    doneKeys?: {
        [fileKey: string]: boolean;
    };
    /** Server item ids of passes that were on a row when the user STOPPED it
     *  (ChatSession.state.stoppedIndexIds). A run holding any of them is a run the
     *  user stopped — see the status derivation for why a stop usually leaves no
     *  other trace in the messages. Ids rather than a file key on purpose: they name
     *  one RUN, so a later re-index of the same file cannot inherit the stop. */
    stoppedIndexIds?: {
        [serverItemId: string]: boolean;
    };
    /** Whether the WORKER drives the windowed text/grid loop (chatEngineConfig's
     *  windowedIndexing). Passed in rather than read from config so this stays a
     *  pure function of its inputs and can be exercised for both settings. */
    windowedIndexing?: boolean;
    /** Durable run:: records, keyed by STORAGE PATH (the consumer's marker
     *  sweep). Each key with no real group in the loaded messages gets a
     *  synthesized header-only row (see IndexingGroup.stub), placed by its
     *  `started` timestamp. A real group for the same file — matched by key,
     *  path, or name — always suppresses the stub: loaded passes are evidence,
     *  the record is only a summary. */
    runStubs?: {
        [storagePath: string]: RunStubInfo;
    };
    /** The platform whose chat this list is for. run:: records are per-FILE,
     *  but a chat is per (project, platform): a run started under Claude has
     *  its passes in the Claude conversation and is invisible to the
     *  OpenAI-scoped queue probe, so its stub could never be covered and never
     *  be confirmed — it just sat there, in a chat it did not belong to.
     *  Records minted before this was stamped carry no platform and are shown
     *  in both, which keeps the leak to the historical set. */
    stubPlatform?: AiPlatformName;
    /** The chat's clear-history horizon (ms epoch). Run records are service-
     *  wide and know nothing about a cleared chat, so without this every
     *  "Clear chat history" resurrects one row per indexed file. A stub whose
     *  run ended (or, unfinished, began) at or before this moment is dropped —
     *  unless the queue says the file is live RIGHT NOW, which no horizon can
     *  make untrue. */
    stubClearedAt?: number;
    /** Finished runs come with their part of the chat: while older history is not loaded
     *  (hasMoreHistory), a run:: row that started and ended before the oldest loaded message
     *  is left out, and appears with the page it belongs to. Without this every file ever
     *  indexed piles up above the oldest loaded message. A run still working, one with no
     *  time, and a chat with no message loaded are never held back. Off by default. */
    stubsWithHistory?: boolean;
    /** Clock injection for tests; defaults to Date.now(). Only run-stub
     *  staleness reads it. */
    now?: number;
};
/** The display-relevant fields of a run:: record (see requests.ts
 *  runIndexUniqueId for the record's contract). */
type RunStubInfo = {
    status: 'working' | 'done' | 'error' | 'cancelled';
    filename?: string;
    started?: number;
    finished?: number;
    error?: string;
    /** The queue its passes wait in ("<user>-bg"). */
    queue?: string;
    /** Chat that owns this run. Absent on records minted before it was
     *  stamped; see BuildDisplayListOptions.stubPlatform. */
    platform?: AiPlatformName;
    /** The run linked the file to an identical file's index (identical.ts): the record's
     *  `linked: true` and the original's storage path (`alias_of`). */
    linked?: boolean;
    alias_of?: string;
    /** What the finished run could not read (missingContentOf). */
    missing?: MissingContent;
    /** How long the link itself took on the server (ms); the record's started..finished
     *  span also holds the time the pass waited in the queue, so it is not used. */
    link_ms?: number;
};
/** A 'working' run record older than this with no live-queue confirmation is
 *  treated as unknown rather than live: a chain that died without reaching any
 *  error path leaves 'working' dangling, and a row must not spin forever on a
 *  claim nothing can end. */
declare const RUN_RECORD_WORKING_STALE_MS: number;
/** Why such a file counts as failed (dev/CLAUDE.md, 2026-12-26: 3,127 production files were shown as
 *  indexed on the strength of an empty queue; most had no data at all). */
declare const INDEX_STOPPED_REASON = "Indexing stopped before the file was confirmed as fully read. Reindex it.";
/**
 * A run whose record still says 'working' long after any run ends. With no done:: marker and nothing
 * in the queue (the caller checks both) its file is NOT indexed: nobody recorded that it was read to
 * the end. The one rule for the chat rows and the Files page.
 *
 * `started` is when the file was SENT, so it can have waited in a long queue ever since. The caller
 * sees its own queue; `foreignQueue`: this run's queue is another user's, which it cannot see, so
 * the file gets a day.
 */
declare function indexRunStopped(run: {
    status?: string;
    started?: number;
} | null | undefined, now?: number, foreignQueue?: boolean): boolean;
declare function parseIndexingLabel(content: string): {
    name: string;
    path?: string;
    continued: boolean;
    isReindex: boolean;
} | null;
/** A 'done' run:: record's span in ms (`finished - started`), or undefined when the
 *  record is not 'done' or either stamp is missing, non-finite, or out of order. The
 *  files page reads the same records, so it uses this too. */
declare function runRecordDurationMs(rec?: {
    status?: string;
    started?: number;
    finished?: number;
} | null): number | undefined;
/**
 * The time a row's file took to index ("12 min 5 s"), or '' when the row should not
 * say one: only a finished, settled 'done' row with a duration from its own run::
 * record. Active, queued, error and cancelled rows get nothing. Shared so agent.vue
 * and the widget print the same text in the same place.
 */
declare function indexGroupDurationLabel(group?: IndexingGroup | null): string;
/**
 * A linked copy's row line ("Same content as A.tif: linked in 0.4 s, no AI used"), or ''
 * for any other row. Shared so agent.vue and the widget print the same text in the same
 * place (they show it instead of the pass count and duration).
 */
declare function indexGroupLinkedLabel(group?: IndexingGroup | null): string;
/** What an INCOMPLETE row's file is missing ("Missing pages 5-6."), or '' for any other row.
 *  Shared so agent.vue and the widget agree on which rows are incomplete. */
declare function indexGroupMissingText(group?: IndexingGroup | null): string;
declare function buildChatDisplayList(messages: ChatMessage[], opts?: BuildDisplayListOptions): DisplayEntry[];

type IndexStep = {
    id: string;
    /** When it was queued (the request id's own time), or 0. */
    at: number;
    /** 'unread': its answer could not be fetched now. Says nothing about the step. */
    state: 'done' | 'running' | 'waiting' | 'error' | 'stopped' | 'unread';
    /** What the AI answered, or the error. */
    text: string;
};
/** The request ids of a file's steps, newest first. */
declare function listIndexSteps(service: string, storagePath: string): Promise<string[]>;
/** The steps behind these ids, in their order. One that no longer exists is left out. */
declare function readIndexSteps(p: {
    service: string;
    owner: string;
    platform: AiPlatformName;
    ids: string[];
}): Promise<IndexStep[]>;
type QueuedIndexPass = {
    id: string;
    path: string;
    name: string;
    running: boolean;
};
/** Every indexing request in a user's queue, to its end. Waiting first, then running: a request
 *  only moves that way, so one that starts between the two reads is still seen. */
declare function listQueuedIndexPasses(p: {
    service: string;
    owner: string;
    platform: AiPlatformName;
    userId?: string;
}): Promise<QueuedIndexPass[]>;
type FileIndexState = 'queued' | 'indexing' | 'indexed' | 'incomplete' | 'failed' | 'stopped' | 'none';
type FileIndexStatus = {
    state: FileIndexState;
    label: string; /** Why, or how long it took. */
    note: string;
};
declare const FILE_INDEX_LABELS: {
    [k in FileIndexState]: string;
};
/** Is this file waiting for its turn, as far as the last look at the queue says? `ownRunOpen`: its
 *  record says this user's run is open, given as the time that run was queued when that is known. */
declare function isFileQueued(service: string, path: string, live: IndexQueueSnapshot | null | undefined, ownRunOpen?: boolean | number): boolean;
/** A file's state from its run record and the last look at the user's queue. */
declare function fileIndexStatus(p: {
    service: string;
    path: string;
    run?: RunStubInfo | null;
    live?: IndexQueueSnapshot | null;
    userId?: string;
}): FileIndexStatus;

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

/** A link to read one stored file with (get-db, a plain presign: not the CDN address). */
type StoredFileLink = (storagePath: string) => Promise<string>;
type StoredFileInfo = {
    md5: string | null; /** ms */
    uploaded: number | null;
};
declare function storedFileInfo(linkOf: StoredFileLink, storagePath: string): Promise<StoredFileInfo | null>;
declare function md5OfFile(file: Blob): Promise<string>;
/** Same bytes as the stored file? null: it could not be told. */
declare function sameAsStored(file: Blob, linkOf: StoredFileLink, storagePath: string): Promise<boolean | null>;
/** What the "File already exists" question says of the stored file. */
type StoredCopyDescription = {
    uploaded: number | null;
    state: FileIndexState | null; /** "Uploaded Dec 28, 2026, 3:37 PM · Indexed", '' when nothing is known. */
    text: string;
};
declare function describeStoredCopy(skapi: any, service: string, storagePath: string, linkOf: StoredFileLink): Promise<StoredCopyDescription>;
/** The words of the "File already exists" question, one place for the site and the widget. */
declare const OVERWRITE_QUESTION: {
    readonly title: "File already exists";
    readonly hint: "Replacing it removes the old file and everything read from it. To keep both, upload the new file under another name.";
    readonly learned: "Replacing it also removes what search has learned about this file from people’s questions and corrections.";
    readonly show: "Show file";
    readonly skip: "Keep the old file";
    readonly reindex: "Read the old file again";
    readonly overwrite: "Replace with the new version";
    readonly applyAll: "Apply to all remaining files";
};

/**
 * Duplicate-upload detection for chat attachments (reliability plan, owner's
 * yes 2026-10-12): "has the signed-in user already uploaded THIS file to this
 * project?", answered from the file records the upload path already writes.
 *
 * WHAT COUNTS AS THE SAME FILE. Same name, same size in bytes, same CONTENT (the md5 storage
 * keeps, compared when the caller gives the file and `linkOf`; 2026-12-28: an edited contract of
 * the same size was skipped), same uploader, and a
 * stored copy that finished indexing or is still being indexed (see findDuplicateUpload).
 * Every upload creates a `src::<storagePath>` record (table `file_summaries`)
 * whose `data.size_bytes` is the byte count and whose `user_id` is the
 * uploader, so a lookup by name narrowed by those two fields finds a file
 * without reading its bytes. A different user's identical file is NOT a
 * duplicate: that user's copy sits at a different access group and path and
 * may be invisible to this one.
 *
 * HOW THE NAME IS FOUND. `getUniqueId` with `condition: '<='` is an ENDS-WITH
 * match on the record id (served from the reversed proxy rows), and a file
 * record's id ends with the file's name: `src::<name>` for a file at the
 * root, `src::<folders>/<name>` otherwise. The match is then narrowed to
 * exactly those two shapes, so `src::report.pdf` is not found by "port.pdf",
 * and to the `src::` prefix, because the `run::` and `done::` index markers
 * end with the same path and are not files.
 *
 * NEVER THROWS. A failed or refused lookup (a signed-out visitor on a
 * require_login project, a region without the proxy rows yet, a network
 * error) answers null, and null means "upload as usual": the check exists to
 * save an indexing run, and must never be able to cost one.
 *
 * TRANSPORT-FREE like the rest of the engine: the caller hands in the skapi
 * instance it owns. The widget passes its own; a host with no instance simply
 * does not wire the hook and uploads as before.
 */

/** The record found, with the storage path the stored file lives at. */
type DuplicateUploadMatch = {
    /** The stored file's db storage path (the record id without `src::`). */
    storagePath: string;
    /** The matching `src::` record id. */
    uniqueId: string;
    /** The file record as read. */
    record: any;
    /** Why it is skipped: the stored copy finished indexing, or is being indexed. */
    indexing?: StoredCopyIndexing;
};
type DuplicateUploadFile = {
    /** The file name as it is STORED: the last segment of the storage path. */
    name: string;
    /** Size in bytes. */
    size: number;
    /** The file itself, to compare its content with the stored copy's (needs opts.linkOf). */
    blob?: Blob;
};
/** The `src::` records to read before giving up; a name is rarely shared this widely. */
declare const DUPLICATE_LOOKUP_MAX_CANDIDATES = 25;
/** Narrow an ends-with listing to real file records for exactly this name. */
declare function isDuplicateCandidateId(uniqueId: unknown, name: string): boolean;
/** How long one check may take. A slower lookup answers "not a duplicate": upload as usual. */
declare const DUPLICATE_LOOKUP_TIMEOUT_MS = 15000;
/** Most ids the ends-with listing fetches. */
declare const DUPLICATE_LOOKUP_LIMIT = 500;
/** The stored copy's indexing state, read from its `done::` and `run::` markers. */
type StoredCopyIndexing = 'done' | 'running' | 'other';
/**
 * This user's stored copy of `file`, when the upload should be SKIPPED, or null to upload as
 * usual. One implementation for the widget and the site (www's duplicates.ts wraps it).
 *
 * THE RULE (owner, 2026-11-20). A `src::` record for `file.name` (root or any folder) whose
 * `data.size_bytes` equals `file.size` and whose `user_id` is `userId`, AND whose stored copy
 * finished indexing or is still being indexed (storedCopyIndexing). A copy whose indexing
 * failed or was cancelled is NOT a duplicate: the upload goes on and reaches the host's usual
 * "already exists: Skip / Reindex / Overwrite" question, instead of being skipped silently
 * with no way to index it again.
 *
 * NEVER THROWS and never takes longer than `opts.timeoutMs` (DUPLICATE_LOOKUP_TIMEOUT_MS): a
 * failed, refused or slow lookup answers null. `opts.service` is passed through to every skapi
 * call when given (the widget and the site name the project on every call).
 */
declare function findDuplicateUpload(skapi: any, file: DuplicateUploadFile, userId: string, opts?: {
    service?: string;
    timeoutMs?: number; /** A plain get-db link of a stored file. */
    linkOf?: StoredFileLink;
}): Promise<DuplicateUploadMatch | null>;

type ExtractDirective = {
    /** db storage path of the file, e.g. "folder/report.docx" (also the src:: value). */
    path: string;
    /** The exact token in the request body to replace with the extracted text. */
    placeholder: string;
    /** Original filename — informational (server logs only). */
    name?: string;
    /** MIME type — informational (server logs only). */
    mime?: string;
};
type FileUrlDirective = {
    /** db storage path of the file, e.g. "folder/report.pdf" (also the src:: value). */
    path: string;
    /** The exact baked url string in the request body to replace with a fresh one. */
    url: string;
    /** Indexing first pass only: link to an indexed file with the same bytes (see requests.ts). */
    share_identical?: boolean;
};
/**
 * True when a file should be EXTRACTED SERVER-SIDE (text inlined for indexing)
 * rather than handed to the agent as a URL to fetch — i.e. binary office
 * documents AND all text/data/code files. Detection is extension-first (so a
 * .csv reported as an Office MIME is still treated as text), with a text-MIME
 * fallback for unlisted extensions.
 */
declare function isServerExtractable(name?: string, mime?: string): boolean;
/** @deprecated renamed to {@link isServerExtractable} (now also covers text files). */
declare const isOfficeFile: typeof isServerExtractable;
/**
 * True when a file should be indexed by PAGING through readFileContent (spreadsheets and
 * PDFs), rather than inline extraction or a web_fetch URL. This is what lets a huge sheet
 * be read row-window by row-window and a scanned PDF be read page-image by page-image,
 * with embedded photos delivered to the vision model.
 */
declare function isPagedReadFile(name?: string, mime?: string): boolean;
/**
 * True for files whose content is VISUAL and must be delivered to the model as IMAGE
 * BLOCKS in the message (rendered pages), because tool-result images render on neither
 * provider. The worker renders a page window to image URLs and injects them (`_skapi_render`
 * directive). Currently PDFs (scanned or not); indexed page-window by page-window with
 * resume advancing the window.
 */
declare function isImageVisionFile(name?: string, mime?: string): boolean;
/**
 * "video", "audio" or null, by extension only: the worker routes by the same list, so a
 * bare audio/* or video/* mime type on a file with no known extension must not send it
 * down this path (the worker would not take it for media).
 */
declare function mediaFileKind(name?: string): 'video' | 'audio' | null;
declare function isMediaFile(name?: string): boolean;
declare function makeExtractPlaceholder(seed: string): string;
/**
 * True when a file should be read server-side, one window at a time, by the worker.
 * PDFs are excluded: they go through the VISION path, where pages are rendered to
 * images because their text layer is often absent or unreliable.
 */
declare function isWindowedReadFile(name?: string, mime?: string): boolean;
interface ComposedUserMessage {
    /** Clean display/history copy (attachment links, NO extraction placeholders). */
    composed: string;
    /** LLM-bound copy — `composed` plus inline office-extraction placeholders. */
    composedForLlm: string;
    /** Office-extraction directives for the proxy worker (undefined if no office files). */
    extractContent?: ExtractDirective[];
    /** JIT url re-mint directives for the worker (non-extractable files: PDFs, images). */
    fileUrls?: FileUrlDirective[];
}
declare function composeUserMessage(text: string, attachmentUrls: Array<{
    name: string;
    url: string;
    storagePath?: string;
}>, opts?: {
    /**
     * Inline each server-extractable attachment's whole text into the
     * prompt (the `_skapi_extract` directives + BEGIN/END FILE CONTENT
     * block). Default true, which is right when the file's content is
     * nowhere else yet.
     *
     * Pass FALSE when the turn is dispatched AFTER the file's indexing run
     * has drained. Extraction is the same server-side download+parse the
     * indexing pass already performed, so inlining repeats it: the worker
     * fetches and re-parses every attachment a second time (which reads,
     * from the outside, exactly like the file being indexed again), and the
     * whole file text is re-sent as prompt tokens. It is also the WORSE
     * copy for anything large, because inline extraction truncates at
     * MAX_EXTRACTED_CHARS while the indexed records cover the file end to
     * end. The model reaches the content through the records
     * (getRecords with reference "src::<path>") or readFileContent.
     */
    inlineExtractedContent?: boolean;
}): ComposedUserMessage;

/**
 * Attachment helpers shared by every consumer's view layer.
 *
 * The upload ORCHESTRATION is per-consumer (agent.vue does admin storage
 * accounting; the widget uses get-signed-url), but the failure-reporting shape
 * is identical, so it lives here. When an upload or its indexing request fails,
 * the orchestrator records the original `error.code` / `error.message` on the
 * attachment (`att.errorCode` / `att.errorDetail`); this groups those failed
 * attachments by (code, description) so a single report dialog can list each
 * distinct error once with all the files it affected.
 */
interface AttachmentFailureGroup {
    /** The failing `error.code` (empty string when the error carried none). */
    code: string;
    /** The failing `error.message` / human description. */
    message: string;
    /** Display names of the attachments that hit this exact (code, message). */
    files: string[];
}
declare function groupAttachmentFailures(attachments: any[]): AttachmentFailureGroup[];

/**
 * BASE PROMPT - Chat assistant
 * ============================================================================
 * System prompt sent on every chat turn. Rebuilt fresh on every send because
 * the project name/description can change at any time.
 *
 * The `${...}` placeholders are filled from the live project (service):
 *   projectId  -> the project ID the assistant is scoped to
 *   serviceName -> project display name   (only added if a description exists)
 *   serviceDescription -> project description     (only added if present)
 */
type ChatSystemPromptParams = {
    /** The project/service ID this assistant is scoped to (formatted form). */
    projectId: string;
    /** Project display name. Only appended when a description is also present. */
    serviceName?: string;
    /** Project description. When present, name + description are appended. */
    serviceDescription?: string;
    /**
     * The opening bubble's text (buildChatGreeting().text). That bubble is
     * client-side chrome and never enters the message history, so the model is
     * told about it here. Without it, "what do you mean?" about its own first
     * line is unanswerable.
     */
    greeting?: string;
    /**
     * Whether this user can attach files. False for an anonymous widget visitor
     * and for a frozen database seen by a non-admin, where the upload
     * instructions below would send them at an affordance they do not have.
     */
    canUpload?: boolean;
    /**
     * Which UI the user is in. The console has pages (Files, Settings) the
     * embedded widget does not, so the "where do I do that" directions are only
     * given when the caller says which one this is.
     */
    client?: 'console' | 'widget';
    /**
     * The access group THIS project's indexer writes its records at, read from
     * the project's BunnyQuery settings record (`bq::settings`, key
     * `upload_access_group`). It used to come from the service record's
     * `default_access_group`, which no longer exists.
     *
     * The MCP auto-fills an index/tag query that names a table but no group with
     * "authorized", which used to be right because every BunnyQuery record was
     * hardcoded to it. Now a project can index at "public" (so an anonymous
     * visitor can read it) or "private", and on those projects the auto-fill
     * silently searches a group the data is not in and answers "nothing found".
     * Defaults to 'authorized', which is what an unset project still uses.
     *
     * A PLAIN table query needs the group just as much, and this is newer: the
     * SDK no longer fills a group in for a table that arrives without one, so the
     * SERVER resolves it, and it resolves it differently per caller. A master
     * (the project's owner) is answered across every access group; a normal
     * signed-in user is answered from access_group 0 alone. So an end user asking
     * about a table indexed at "authorized" would silently search public only,
     * and get "nothing found" over data that is right there. The prompt therefore
     * asks for the group on EVERY query that names a table, not just index/tag
     * ones.
     */
    indexAccessGroup?: string;
    /**
     * Whether THIS chat may reach the open web. The engine attaches Claude's
     * web_search and web_fetch and OpenAI's web_search to a chat request only when the project's
     * web switch is on (the host's `webAccess` option, else the project's
     * `web_access` setting, else off: config.ts webAccessEnabled), and the prompt
     * follows the tool list, so the model is never told to fetch with a tool it
     * does not have. Omitted means off, which is also the engine's default.
     */
    webAccess?: boolean;
};
declare function buildChatSystemPrompt(params: ChatSystemPromptParams): string;

/**
 * BASE PROMPT - Background file-indexing agent (system prompt)
 * ============================================================================
 * System prompt for the BACKGROUND indexing agent (notifyAgentSaveAttachment).
 * Its only job is to read the freshly uploaded file and persist what it learns
 * into the project's knowledge base via the MCP tools. Pairs with the
 * user-message template in ./indexing_user_message.ts.
 */
type IndexingSystemPromptParams = {
    /** The PUBLIC project ID being indexed into (formatted token; the form the MCP tools accept). */
    projectId: string;
    /** Project display name. Only appended when a description is also present. */
    serviceName?: string;
    /** Project description. When present, name + description are appended. */
    serviceDescription?: string;
    /**
     * Access group every record written during this run must carry. Chosen by the
     * uploader (project default, or a per-upload prompt) and already applied to
     * the "src::" file record before indexing starts. Defaults to "authorized",
     * which is what every record written before this setting existed used.
     */
    accessGroup?: UploadAccessGroup;
};
declare function buildIndexingSystemPrompt(params: IndexingSystemPromptParams): string;

/**
 * BASE PROMPT - Background file-indexing agent (user message)
 * ============================================================================
 * USER-role message paired with the indexing system prompt. Sent by
 * notifyAgentSaveAttachment() each time a file is uploaded or re-indexed.
 *
 * NOTE: the leading line "A new file has just been uploaded. Index it now." and
 * the "- name: ..." line are also what the chat client parses to build the
 * "Indexing: <name>" history bubble - keep those fields on their own lines.
 */
type IndexingAttachmentInfo = {
    /** Original file name. */
    name: string;
    /** Storage path within the project's db storage. */
    storagePath: string;
    /** MIME type, if detected. Omitted from the message when unknown. */
    mime?: string;
    /** File size in bytes, if known. Omitted from the message when unknown. */
    size?: number;
    /** Temporary signed URL the agent/MCP fetches to read the file contents. */
    url: string;
    /**
     * Access group every record extracted from this file must be written at.
     *
     * The uploader chooses it (project default, or a per-upload prompt), and the
     * `src::` file record is already created at this group before indexing starts.
     * The rows, chapters and summaries the agent writes have to MATCH it: skapi's
     * access group is part of a record's table key, so a public file whose rows
     * were saved as "authorized" is a file an anonymous visitor can see the name
     * of and none of the contents of. Omitted means "authorized", which is what
     * every record written before this setting existed used.
     */
    accessGroup?: UploadAccessGroup;
};
type BuildIndexingUserMessageOptions = {
    /**
     * For files the layer parses server-side (office, e-book, email) and for text
     * files, the text is inlined server-side: a binary container cannot be read via
     * web_fetch, and a text file is inlined so providers without a file-fetch tool
     * still see it. The proxy worker extracts the text and replaces this exact
     * token with it. When provided, the message embeds the token (and
     * drops the temporary-URL line - there is nothing for the model to fetch).
     */
    inlineContentPlaceholder?: string;
    /**
     * Actual file content parsed CLIENT-SIDE by an attachment-parser plugin (e.g.
     * an .hwp parser). Embedded inline verbatim - no server extraction and no
     * web_fetch for this file. Takes precedence over `inlineContentPlaceholder`.
     */
    inlineContent?: string;
    /**
     * Spreadsheet or PDF: read by PAGING through the readFileContent tool (grid rows +
     * embedded photos / rendered scanned pages), not inline and not by web_fetch. The
     * message instructs the agent to page through EVERY window and datafy each.
     */
    pagedRead?: boolean;
    /**
     * An IMAGE file (2026-11-25). 'attached': the engine attaches it to this message as an
     * image block (jpg/jpeg/png/gif/webp, the ones its image-URL pattern matches). 'maybe': a
     * format the providers do not take (tif/tiff/bmp/heic); a newer worker attaches a
     * converted copy, an older one attaches nothing, so the message never claims a picture.
     */
    imageFile?: 'attached' | 'maybe';
};
/**
 * The access group to write this file's records at. One place, so the user
 * message, the continue message and the system prompt cannot disagree.
 */
declare function indexingAccessGroup(attachment: {
    accessGroup?: UploadAccessGroup | string;
}): UploadAccessGroup;
/** The same group as the model must write it in a tool call: a name in quotes, a level bare. */
declare function indexingAccessGroupLiteral(attachment: {
    accessGroup?: UploadAccessGroup | string;
}): string;
declare function buildIndexingUserMessage(attachment: IndexingAttachmentInfo, options?: BuildIndexingUserMessageOptions): string;
/**
 * Token the WORKER substitutes with the 1-based first page of the window it is about to
 * render, when it builds the next pass of a document from `RENDER_CONTINUE_TEMPLATE`.
 * Must match the worker's RENDER_FROM_TOKEN.
 */
declare const RENDER_FROM_TOKEN = "{{RENDER_FROM}}";
/**
 * User message for a VISION file (PDF): its pages are delivered as RENDERED PAGE IMAGES that
 * the proxy worker injects into THIS message at the `placeholder` token (tool-result images
 * render on neither provider, so the pages must be image blocks in the message itself). Each
 * pass shows one WINDOW of pages starting at `renderFrom` (0-based).
 *
 * The WORKER advances the window: when its renderer reports pages remaining it enqueues the
 * next pass itself, off the true page count, so a document indexes end-to-end with no browser
 * involved. This message therefore only ever describes ONE window, and the model is never
 * asked to decide whether the document is finished.
 *
 * renderFrom === 0 is the FIRST pass (leads with "A new file has just been uploaded." so the
 * client builds the "Indexing: <name>" bubble); a continue pass (built by the worker from
 * buildIndexingRenderContinueTemplate) leads with "CONTINUE indexing" so it is not a duplicate
 * primary bubble.
 */
declare function buildIndexingRenderMessage(attachment: IndexingAttachmentInfo, placeholder: string, renderFrom: number): string;
/**
 * The CONTINUE pass, as a template the worker fills in. `pageLabel` defaults to the
 * RENDER_FROM_TOKEN placeholder, which the worker replaces with the real 1-based start page
 * of the window it is rendering; passing an explicit label produces a ready-to-send message.
 */
declare function buildIndexingRenderContinueTemplate(attachment: IndexingAttachmentInfo, placeholder: string, pageLabel?: string): string;
/**
 * User message for an AUDIO or VIDEO file (2026-12-07). Same worker-driven loop as a PDF
 * (`_skapi_render`, auto_continue), but a window is a PART of the recording, a stretch of
 * time: the worker splices in the part's timestamped transcript (speech recognition run on
 * the server) and, for video, the still frames in it that show something new, each labelled
 * with its time. The worker's note beside them names the part, the exact record to save and
 * whether more parts follow, so this message stays general.
 */
declare function buildIndexingMediaMessage(attachment: IndexingAttachmentInfo, placeholder: string, kind: 'video' | 'audio', renderFrom: number): string;
/** The CONTINUE pass for an audio/video file, as a template the worker fills in. */
declare function buildIndexingMediaContinueTemplate(attachment: IndexingAttachmentInfo, placeholder: string, kind: 'video' | 'audio', partLabel?: string): string;
/**
 * Verbatim page text for SCANNED pages (reliability plan 3.1, owner's yes 2026-10-12).
 *
 * The worker writes a `__PAGES__` record per page. A page WITH a text layer is written
 * server-side before the model call; a page WITHOUT one (a scan) can only come from the
 * model, and the worker's `_fill_vision_pages` fills it from a posted record that names
 * the page (`page`) and carries `page_text`. The signal the model has is the label the
 * worker puts before each image: "Embedded text layer for this page" appears under the
 * label exactly when the page has one (the layer ships the text with the first strip of
 * a page), so "no such block" is "no text layer", and that is the whole rule. Fixed table
 * name, as the system prompt demands for every content kind. Kept short: the owner pays
 * output tokens for the transcription itself, not for the instruction.
 */
declare const PAGE_TEXT_TABLE = "page_texts";
/**
 * User message for a WINDOWED file: the worker splices ONE window of the file's rows or
 * text into this message at `placeholder`, then continues from the reader's own cursor
 * until the file is exhausted.
 *
 * The agent is deliberately NOT asked to page the file itself, and is NOT asked to judge
 * whether it is finished. Both used to be its job, and both failed the same way: the
 * traversal lived inside a single turn's budget, so a large file simply stopped partway
 * with a confident summary of the part it had seen.
 */
declare function buildIndexingWindowMessage(attachment: IndexingAttachmentInfo, placeholder: string, isContinuation: boolean, positionLabel?: string): string;
/**
 * User message for a RESUME pass: a previous indexing pass could not finish this large
 * file, so continue it from where the already-saved records leave off (never restart).
 */
declare function buildIndexingContinueMessage(attachment: IndexingAttachmentInfo): string;

/**
 * The chat's opening line, in ONE place.
 *
 * Both clients paint this bubble themselves (the widget builds DOM nodes,
 * agent.vue renders template markup) because the project name sits inside its
 * own translate="no" element. Forking the sentence between them is how the two
 * copies drifted before, so the sentence lives here and each client only
 * decides how to draw the three pieces.
 *
 * It is ALSO what the assistant is told it opened with (buildChatSystemPrompt's
 * `greeting`): the bubble is pure client-side chrome and never enters the
 * message history, so without this the model cannot answer "what do you mean,
 * indexed?" or "which files should I upload?" about its own first line.
 */
type ChatGreetingParams = {
    /** Project display name. Rendered by the client inside translate="no". */
    projectName?: string;
    /**
     * The project's own opening line, from the `chat_greeting` key of its
     * bq::settings record. When set it REPLACES the built-in sentence outright: the owner wrote the words, so the
     * client does not append instructions they chose not to give.
     *
     * It is returned as `lead` with an empty `name`/`tail`, so both clients draw
     * it through the exact code path they already use for the default sentence.
     * The project name is NOT interpolated into it -- an owner who wants their
     * project named can type the name.
     */
    custom?: string;
};
type ChatGreetingParts = {
    /** Text before the project name. */
    lead: string;
    /** The quoted project name, or "" when the project has no name. */
    name: string;
    /** Text after the project name. */
    tail: string;
    /** The whole line as plain text: what the assistant is told it said. */
    text: string;
};
declare function buildChatGreeting(params: ChatGreetingParams): ChatGreetingParts;
/**
 * Questions a visitor can start with, offered under the greeting while the chat is empty.
 * One list for both clients. Each has to make sense for ANY project, one with no files yet
 * included, so none of them names a subject.
 */
declare function chatStarterQuestions(): string[];

/**
 * Error detection + message extraction (pure). Moved verbatim from the
 * agent.vue / bunnyquery chatbox so both consumers share one implementation.
 */
/**
 * True when a csr-poll answer is the STATUS ENVELOPE rather than a stored body.
 *
 * Duck-typed, because the engine does not import skapi-js and the SDK does not
 * export its own copy. The rule is the SDK's (isPollEnvelope): a request that has
 * a stored result hands that result back verbatim, every other state hands back
 * `{ id, status, in_queue, ... }`. A finalized body is the caller's own content
 * and can itself carry a `status` key (OpenAI's Responses object does), so the
 * id/in_queue pair is demanded too: a provider body would have to reproduce all
 * three to be mistaken for an envelope.
 *
 * It lives HERE, next to the error readers, rather than in session.ts, because
 * both of the things that have to recognise an envelope (the settle that
 * substitutes an assembled body for one, and the error readers below) must agree
 * on what one is. It was written twice once; that is how the error readers came to
 * look one level too shallow.
 */
declare function isCsrStatusEnvelope(res: any): boolean;
/**
 * The real error payload inside a FAILED csr-poll status envelope, or undefined
 * when `input` is not one.
 *
 * THE FAILURE THIS PREVENTS, verbatim from the wire. A buffered turn that fails
 * polls back as the worker's failed payload itself:
 *
 *     { status_code: 401, body: { error: { type, message } }, truncated: false }
 *
 * ...which every predicate below reads correctly. A STREAMED turn that fails does
 * not: the poller (client_secret_key_request_polling) cannot return the error
 * early for a streamed row, because the chunks that arrived before the stream died
 * have to come back in the same response, so it falls through and ships
 *
 *     { id, status: 'failed', queue_name, in_queue, stream, chunks, last_seq,
 *       more, error: <the payload above> }
 *
 * The payload is one level deeper, and every predicate here looked at the top
 * level: `response.error.message` is undefined on it, `response.status_code` is
 * absent, and `response.status` is the string 'failed' rather than a number. So a
 * wrong API key on a streamed turn read as "not an error, and no answer either",
 * which the caller renders as "No text response received from AI provider": the
 * one message that tells the user nothing.
 *
 * Unwrapping HERE, once, is what makes a streamed error and a buffered error take
 * the same path through every reader below. Deliberately not recursive: the value
 * inside an envelope is a provider payload, never another envelope, and a single
 * unwrap cannot loop on a malformed one.
 *
 * A failed envelope with a NULL payload (the worker recorded no detail, or its
 * spill could not be fetched) still yields an object, because the row's status is
 * itself the fact: 'failed' with nothing attached must not read as a clean turn.
 */
declare function csrEnvelopeError(input: any): any;
declare function getErrorMessage(input: any): string;
/**
 * True when the worker has already sent this pass's window again. Its stored
 * error then carries `retried` (the worker's _mark_pass_retried writes it only
 * AFTER the replacement pass was queued, so the flag never promises a retry that
 * does not exist). The failure is real but it is not the file's outcome: the
 * replacement pass is. The file's row must not go red over it, and the bubble is
 * drawn muted rather than as a dead end. Same one-level unwrap as every reader
 * here, so a streamed turn's failure answers the same way as a buffered one.
 */
declare function isRetriedFailure(input: any): boolean;
declare function isErrorResponseBody(response: any): boolean;
declare function isNonRetryableRequestError(input: any): boolean;
declare function isAuthExpiredError(input: any): boolean;
/**
 * True when the AI PROVIDER rejected the project's own API key.
 *
 * Deliberately narrow, and deliberately NOT the same question as
 * isAuthExpiredError: that one is about OUR session/MCP bearer going stale,
 * which the client fixes by refreshing and resending. This one means the key
 * the project owner pasted is wrong or revoked, which only a human can fix.
 *
 * A bare 401 is NOT enough to conclude it (the MCP bearer expiring is also a
 * 401), so this matches only the provider's key-specific markers:
 *   Anthropic -> `authentication_error`, "invalid x-api-key"
 *   OpenAI    -> `invalid_api_key`, "Incorrect API key provided"
 *   Grok      -> "Incorrect API key provided"
 *   Gemini    -> "API key not valid"
 * Accepts a response object, a thrown error, or the message string those get
 * reduced to by getErrorMessage, because the view usually only keeps the text.
 */
declare function isProviderApiKeyError(input: any): boolean;
/**
 * The server's own "that request is gone" answer to a read of it (the row was removed:
 * cancelled while queued, or cleaned up). A fact about the request, unlike every
 * failure isTransportFailure covers.
 */
declare function isNotExistsError(err: any): boolean;
/**
 * True when a READ of a request failed on the way: no network, no answer in time, rate
 * limited, a server fault (5xx), an aborted read. Such a failure says nothing about the
 * request itself, which may be running or already answered, so a caller must never
 * turn it into an error bubble or a failed run record (reconciler plan, section 3 item 4).
 */
declare function isTransportFailure(err: any): boolean;

declare var CONTEXT_WINDOW_DEFAULT: Record<string, number>;
declare var CONTEXT_WINDOW_BY_MODEL: Record<string, number>;
declare var MAX_OUTPUT_BY_MODEL: Record<string, number>;
declare var DEFAULT_CONTEXT_WINDOW: number;
/**
 * Record context windows and output caps from a provider models listing. Reads
 * `max_input_tokens` and `max_tokens` (Anthropic); items without them are
 * skipped, so passing an OpenAI listing is a no-op rather than an error.
 *
 * Note the asymmetry against the static table: Anthropic reports
 * `max_input_tokens` (input only) where CONTEXT_WINDOW_BY_MODEL holds totals, so
 * a registered Claude window is treated as a total and loses its output cap
 * worth of budget. That is deliberate — under-spending the window is safe, and
 * with no compaction beta enabled overrunning it is a hard error.
 */
declare function registerModelContextWindows(models: Array<{
    id?: string;
    max_input_tokens?: number;
    max_tokens?: number;
}> | null | undefined): void;
declare function setProjectContextWindow(projectId: string, tokens: number | null | undefined): void;
declare function getProjectContextWindow(projectId: string): number | null;
declare var MAX_OUTPUT_TOKENS: number;
/**
 * The same ceiling for an INDEXING pass, which is a different job with a different shape.
 *
 * A chat turn has a person waiting, so a long reply is a worse outcome than a truncated
 * one and 25,000 is generous for it. An indexing pass has nobody waiting and one job:
 * emit records for the window it was shown. When it runs out of budget mid-window the
 * worker halves the window and re-sends it (`window_scale 1.0 -> 0.5`), so the file pays
 * roughly twice the passes for the rest of its length.
 *
 * WHY 64,000, measured on a live 465-row spreadsheet (9 passes, project ap21U8y5byIbkGSv):
 *   - gpt-5.6-luna allows 128,000 output tokens, so 25,000 was 19.5% of what it permits.
 *   - Only 1 of those 9 passes hit the cap; the median used 6,370. A cap is a CEILING, not
 *     a target: the model stops when it is done, so raising it costs nothing on the eight
 *     passes that never approach it. It only changes the one that would have truncated.
 *   - Fitting duration against output tokens across the nine: `55.4s + output / 131 tok/s`
 *     (R^2 0.906). The binding constraint is TIME, not the model.
 *   - The worker's upstream timeout is 870s and its Lambda is 900s with a 30s settle
 *     reserve, which puts the theoretical ceiling near 103,000 tokens. 64,000 lands at
 *     about 544s and leaves roughly 300s of margin for a slow provider hour or a pass with
 *     more tool round trips. Spending that margin buys nothing: 64,000 is already enough
 *     for a full 250-row window to finish in one pass, which is the whole point.
 *
 * It does NOT feed OUTPUT_TOKEN_RESERVE below. That reserve exists to size the INPUT
 * budget for buildBoundedChatMessages, which only the chat path calls; an indexing message
 * is built from a file window, not from bounded history. Wiring this into the reserve would
 * shrink a budget this number has nothing to do with.
 *
 * Re-derive rather than nudge: re-run the fit if the model, the Lambda timeout or
 * REQUEST_TIMEOUT changes, and note that a model whose own ceiling is lower still wins
 * (getMaxOutputTokens clamps, so gpt-4o stays at its 4,000).
 */
declare var INDEXING_MAX_OUTPUT_TOKENS: number;
declare var OUTPUT_TOKEN_RESERVE: number;
declare var TOOL_AND_RESPONSE_BUFFER: number;
declare var MIN_INPUT_TOKEN_BUDGET: number;
declare var MIN_PER_REQUEST_INPUT_CAP: number;
/** @deprecated renamed to {@link MIN_PER_REQUEST_INPUT_CAP} (no longer Claude-only). */
declare var CLAUDE_PER_REQUEST_INPUT_CAP: number;
declare var MAX_HISTORY_MESSAGES: number;
declare var HISTORY_TOKEN_BUDGET: number;
declare var INPUT_CAP_RATIO: number;
/** @deprecated renamed to {@link INPUT_CAP_RATIO} (no longer Claude-only). */
declare var CLAUDE_INPUT_CAP_RATIO: number;
declare var HISTORY_BUDGET_RATIO: number;
declare function estimateTextTokens(text: string): number;
declare function estimateMessageTokens(msg: {
    role: string;
    content: string;
}): number;
declare function getModelContextWindow(platform: string, model?: string): number;
/**
 * How many output tokens to ask for. We never want more than MAX_OUTPUT_TOKENS,
 * but a model whose own cap is lower rejects the request outright, so clamp to
 * whichever is smaller. Models with no known cap keep MAX_OUTPUT_TOKENS.
 */
declare function getMaxOutputTokens(platform: string, model?: string, 
/** 'indexing' asks for INDEXING_MAX_OUTPUT_TOKENS instead. Omitted means chat, so every
 *  existing caller keeps the number it had. */
purpose?: 'chat' | 'indexing'): number;
/**
 * The window a request is actually budgeted at: the per-project override when
 * one is set, otherwise DEFAULT_CONTEXT_WINDOW. Both are clamped to the model's
 * hard ceiling, because a budget above the ceiling builds a request the provider
 * rejects, and a stored override outlives the model it was chosen under.
 */
declare function getContextWindow(platform: string, model?: string, projectId?: string): number;
declare function getInputTokenBudget(platform: string, model?: string, projectId?: string): number;
declare function stripFileBlocksFromHistory(content: string): string;
type BoundedChatOptions = {
    platform: string;
    model?: string;
    systemPrompt: string;
    /**
     * The turns, oldest first, the one being sent LAST. An assistant turn may
     * carry `_retrieval` (see retrieval_memory.ts): the note goes on the LLM copy of
     * the question it answered, for the newest RETRIEVAL_NOTES_MAX such turns, within
     * RETRIEVAL_NOTES_TOKEN_BUDGET. Turns without it are sent as they always were.
     */
    history: Array<{
        role: string;
        content: string;
        _retrieval?: RetrievalNote | null;
    }>;
    /** Used to strip/rewrite expired attachment links in older user turns. */
    projectId: string;
    /** Set false to leave every `_retrieval` note out of the request. Default on. */
    retrievalNotes?: boolean;
};
/**
 * Put each carried retrieval note on the question its answer belongs to, newest first, until
 * RETRIEVAL_NOTES_MAX notes or RETRIEVAL_NOTES_TOKEN_BUDGET estimated tokens are
 * used. Returns new message objects for the turns it changed and the originals
 * for the rest; the turn at `latestIndex` (the one being sent) is never touched.
 *
 * On the question, never on the answer: in the model's own earlier words it read as something an
 * answer ends with, and Gemini wrote such a note itself, tools it had not called and files that do
 * not exist included, instead of searching (2026-12-28).
 * Pure, and exported so the bound can be tested without a session.
 */
declare function applyRetrievalNotes<T extends {
    role: string;
    content: string;
    _retrieval?: RetrievalNote | null;
}>(messages: T[], latestIndex: number): {
    messages: T[];
    notesUsed: number;
    noteTokens: number;
};
/**
 * Stands where the answer to an earlier question is missing. A question sent while the one
 * before it is still being answered, or after one whose request failed, used to go out as
 * several user messages in a row, and the model answered all of them (Gemini nearly always).
 * The earlier question stays, since the new one may refer to it.
 */
declare var UNANSWERED_TURN_NOTE: string;
/** Stands for an answer whose text the page does not have (yet): a chat just opened shows a streamed
 *  answer before its text is there (`_streamPending`). Sent empty, Claude refuses the whole request
 *  ("cache_control cannot be set for empty text blocks", seen 2026-12-29). */
declare var ANSWER_NOT_LOADED_NOTE: string;
/** Stands for a question without any text. */
declare var NO_TEXT_NOTE: string;
/** The turns with UNANSWERED_TURN_NOTE after every user turn directly followed by another one. */
declare function closeUnansweredTurns<T extends {
    role: string;
    content: string;
}>(messages: T[]): Array<T | {
    role: string;
    content: string;
}>;
declare function buildBoundedChatMessages(options: BoundedChatOptions): {
    messages: {
        role: string;
        content: string;
    }[];
    droppedCount: number;
    estimatedInputTokens: number;
    estimatedBudget: number;
};

/**
 * Citations and the no-source mark (reliability plan 3.5).
 *
 * The retrieval note (retrieval_memory.ts) already records what a turn READ:
 * the files it queried or linked and the pages searchText found a term on.
 * This module turns that note into what the two clients DRAW under an answer:
 *
 *   - a row of file chips, one per file the ANSWER names (and page, when it names
 *     one the search returned; see cited_files.ts), not everything that was read, each opening the file the way every other stored-file chip does
 *     (the `_expired_.url` placeholder that the client's click handler mints a
 *     fresh url for; the page is in the label only, there is no deep link);
 *   - a small mark when the answer used NO data tool at all, so an answer the
 *     model wrote from its own head is visibly different from one it read.
 *
 * Pure data in, pure data out: no DOM, nothing reactive. Each client renders the
 * parts with the same emitter it already uses for inline links, so a citation
 * chip is byte for byte the chip the model would have written inline, and the
 * same delegated click handler, the same unavailable state and the same minted
 * url cache serve it.
 */

interface Citation {
    /** Storage path, exactly as the note carries it. */
    path: string;
    /** 1-based page, when a searchText hit named one. */
    page?: number;
    /** What the chip says: the file name (last path segment) plus " p.N" when a page is known. */
    label: string;
}
/**
 * The tools that READ project data. An answer whose turn called none of these
 * (and no web tool) was written without looking at anything, which is what the
 * no-source mark says. Names are the MCP tool names as the body carries them.
 */
declare var DATA_TOOL_NAMES: string[];
/** The mark's text, single-sourced so the two clients cannot word it differently. */
declare var NO_DATA_TOOL_MARK: string;
/** The file name of a storage path: its last non-empty segment. */
declare function citationFileName(path: string): string;
/**
 * The citations of one note: only what its answer names (`note.cited`). A note
 * without it (made by a host, not by extractRetrievalNote) gives all it holds.
 * Deduplicated and ordered: files with a page or sheet first (pages ascending
 * within a file), then the files without one, in the note's order. A file
 * that has a page hit is not repeated as a page-less chip. Empty for a null note.
 */
declare function citationsFor(note: RetrievalNote | null | undefined): Citation[];
/** True when `name` is one of the data-reading tools. */
declare function isDataToolName(name: string): boolean;
/**
 * True when the turn has a note and that note shows no data tool and no web
 * tool: the answer was written without reading anything. A null note is
 * UNKNOWN (no body to read, a greeting, an indexing pass), never "no source".
 */
declare function answerUsedNoDataTool(note: RetrievalNote | null | undefined): boolean;
/**
 * The retrieval note of a SETTLED CHAT ANSWER, or null: the one place both
 * clients decide which bubbles get chips and the mark. Not a user turn, not an
 * indexing pass (a collapsed row, never a bubble), not an error, not a bubble
 * still waiting for its answer. The greeting is client chrome with no note.
 */
declare function retrievalNoteOfAnswer(msg: {
    role?: string;
    isError?: boolean;
    isPending?: boolean;
    isBackgroundTask?: boolean;
    _streamPending?: boolean;
    _retrieval?: RetrievalNote | null;
} | null | undefined): RetrievalNote | null;
/** The shape both clients' link emitters accept (a RenderableInlineLink with the view's part tag). */
interface CitationLinkPart {
    type: 'link';
    label: string;
    fullLabel: string;
    href: string;
    expired: boolean;
    expiredHref: string;
    remotePath: string;
}
/** An uploaded file as the same link part: opened by a click, like a file link in an answer. */
declare function storedFileLinkPart(file: {
    path: string;
    name: string;
}, resolveFreshHref?: (expiredHref: string) => string | undefined): CitationLinkPart;
/**
 * One citation as the link part the clients already know how to draw and click:
 * the `_expired_.url` placeholder for the file's storage path (or the fresh url
 * the view has cached for it), the storage path as `remotePath` so the click
 * handler and the unavailable map find it, and NO image, so a cited picture is
 * a chip under the answer rather than a second preview of it. The display label
 * is truncated from the front (truncateLabelForDisplay keeps the tail), so the
 * " p.N" suffix survives a long file name.
 */
declare function citationLinkPart(citation: Citation, resolveFreshHref?: (expiredHref: string) => string | undefined): CitationLinkPart;

/**
 * How a text file the chat offers as a download is encoded and labelled, so that
 * whatever opens it reads the characters correctly, in any language.
 *
 * When the model answers with a fenced ```name.ext block, the client turns that
 * block into a Blob and an <a download>. We always write UTF-8, but several very
 * common consumers do not assume UTF-8 when nothing in the file says so, and fall
 * back to the reader's local ANSI codepage: CP949 in Korea, CP932 in Japan,
 * CP936/CP950 in China and Taiwan, CP1251 for Cyrillic. The file is valid and
 * every non-ASCII character still opens as mojibake.
 *
 * There is no single fix, because the way a file declares "this is UTF-8" is a
 * property of the FORMAT:
 *
 *   - a spreadsheet (csv/tsv) and a Windows text editor read a BOM;
 *   - HTML is opened from disk with no HTTP headers, so only an in-document
 *     <meta charset> survives;
 *   - XML carries its encoding in its declaration, and a WRONG declaration makes
 *     a conforming parser fail outright;
 *   - RTF is 7-bit, so non-ASCII has to be escaped into \uNNNN?;
 *   - JSON, JSONL and YAML are UTF-8 by specification, and a BOM BREAKS them.
 *
 * Anything unrecognised is left byte-for-byte alone: an unknown extension is far
 * more likely to be machine-parsed, where an uninvited BOM is a new bug, than to
 * be opened by a legacy editor.
 *
 * MIRROR of skapi-mcp/download-encoding.js, which does the same job for files the
 * server publishes (writeReport / exportRecordsToFile). A file the user gets from
 * a fenced block and the same file published as a download must behave
 * identically, so the two have to change together.
 */
declare const BOM = "\uFEFF";
/** Files a spreadsheet or a Windows text editor opens directly. */
declare const BOM_EXTS: Set<string>;
/** Read from disk with no HTTP headers, so the declaration must be in the file. */
declare const HTML_EXTS: Set<string>;
declare const XML_EXTS: Set<string>;
declare const RTF_EXTS: Set<string>;
/** Content types by extension. Every text family carries an explicit charset. */
declare const EXT_CONTENT_TYPES: Record<string, string>;
type EncodingClass = 'bom' | 'html' | 'xml' | 'rtf' | 'none';
declare function normalizeExt(ext: string | null | undefined): string;
/** Extension of a filename, '' when it has none. */
declare function extOf(filename: string | null | undefined): string;
/** Which encoding declaration this format understands. */
declare function encodingClassForExt(ext: string | null | undefined): EncodingClass;
/** True when a file with this extension must be written BOM-first. */
declare function needsBomForExt(ext: string | null | undefined): boolean;
/**
 * Content type to declare. Everything textual carries an explicit charset:
 * without one the receiving end guesses, and it guesses the local codepage.
 */
declare function contentTypeForExt(ext: string | null | undefined, fallback?: string): string;
declare function hasBom(text: string): boolean;
declare const HTML_HEAD_WINDOW = 4096;
/**
 * Make an HTML document state its own encoding. Downloaded HTML is opened from
 * disk, where the Content-Type we set no longer exists, so a document with no
 * <meta charset> is decoded with the browser's locale default.
 */
declare function ensureHtmlCharset(text: string): string;
/**
 * Correct an XML declaration that names the wrong encoding.
 *
 * A MISSING declaration is left alone on purpose: XML with none is UTF-8 by
 * specification, so every conforming parser already gets it right. A declaration
 * naming EUC-KR over UTF-8 bytes, on the other hand, makes a parser fail outright.
 */
declare function ensureXmlEncoding(text: string): string;
/** True when the body really is RTF rather than text merely named .rtf. */
declare function looksLikeRtf(text: string): boolean;
/**
 * Escape every non-ASCII character into RTF's \uNNNN? form.
 *
 * RTF is 7-bit: a literal UTF-8 byte in the body is read through the codepage the
 * header declares, which is how Korean, Japanese and Cyrillic RTF turns to
 * mojibake in Word. \uNNNN? is codepage-independent.
 *
 * ASCII is never touched, which matters: backslashes and braces in an RTF body
 * are control syntax, and "escaping" them would destroy the document. \u takes a
 * SIGNED 16-bit value, so anything above 0x7FFF is emitted negative, and astral
 * characters are emitted as their two surrogates.
 */
declare function escapeRtfNonAscii(text: string): string;
/** Apply the format's encoding declaration to a whole document. */
declare function applyEncodingDeclaration(text: string, ext: string | null | undefined): string;
/**
 * Everything a client needs to turn a fenced ```name.ext block into a download:
 * the exact text to put in the Blob and the type to give it.
 */
declare function prepareDownloadText(filename: string, body: string): {
    ext: string;
    text: string;
    contentType: string;
};

declare var EXPIRED_ATTACHMENT_URL_HOST: string;
declare var EXPIRED_ATTACHMENT_URL_ORIGIN: string;
declare var LINK_LABEL_MAX_DISPLAY_CHARS: number;
/**
 * Lifetime of the url minted when a user clicks an expired attachment chip.
 *
 * Mint it as a PLAIN get-db presign, never with generate_temporary_cdn_url: the
 * cdn branch ignores `expires` entirely and hands back a url good for the rest of
 * the current UTC day plus the next one, so a "20 minute" link would in fact live
 * 24 to 48 hours. The dashboard has always done this correctly and the widget did
 * not, which is precisely the kind of divergence a shared constant exists to stop.
 */
declare var EXPIRED_LINK_REFRESH_EXPIRES_SECONDS: number;
/**
 * Lifetime of the url minted for an inline image PREVIEW.
 *
 * Longer than the click url above, and for a different reason. A click hands the
 * user a url they may keep, so it stays short. A preview url is consumed by the
 * page itself and never leaves it, and it is the ONE lever on how long the
 * downloaded picture stays reusable: get_signed_url will not cache a mint for
 * longer than the credential inside it survives, so `browser_cache` cannot buy
 * local availability that `expires` has not paid for. Twenty minutes meant every
 * image re-downloaded three times an hour of ordinary reading.
 *
 * An hour, giving 55 minutes of cache once the server's five minute headroom is
 * taken off. Short enough that a leaked preview url is not a standing grant, long
 * enough that a conversation does not re-fetch its own pictures while the user is
 * still reading it.
 */
declare var PREVIEW_URL_EXPIRES_SECONDS: number;
/**
 * Seconds the browser may reuse a minted preview url (`browser_cache`).
 *
 * A presigned url is a fresh SigV4 query string on every mint, so it can never
 * be a browser cache key on its own and every reload re-downloads every image.
 * Asking for the MINT with a cacheable GET fixes it from the other end: the same
 * url comes back out of the browser cache, so the body already on disk stays
 * addressable.
 *
 * A CEILING, not a promise. get_signed_url caps what it grants at the lifetime of
 * the url inside the response (expires minus headroom, so 15 minutes for the
 * platform's 20 minute url), because a mint cached for longer than its own
 * credential is a guaranteed 403 that the browser keeps serving from its own
 * store. Asking for the week is still right: it says what this client would
 * reuse if the url were stable by construction, and the server decides.
 *
 * What keeps an image painting is the cached BODY, not a live url. Once the
 * browser evicts that body it refetches with a url that has since expired, gets a
 * 403, and the error path re-mints with `refresh` and mintCacheBustStamp. That
 * path is load-bearing, not a rare fallback.
 *
 * A week is the platform default for reading a private file, not a number chosen
 * here: skapi-js reads every private record file with
 * PRIVATE_FILE_BROWSER_CACHE_SECONDS = 7 days against the same 20-minute url, and
 * get_signed_url caps the header at BROWSER_CACHE_MAX_SECONDS = 7 days. A chat
 * that asked for a day was re-downloading images the rest of the product would
 * have served from disk.
 *
 * Applies to previews only. A CLICK must open a live url, so the chip refresh
 * stays on an uncached POST mint.
 */
declare var PREVIEW_BROWSER_CACHE_SECONDS: number;
/**
 * How long a client may keep serving an href it already minted before dropping
 * back to the placeholder and re-minting.
 *
 * DERIVED from the TTL above, with five minutes of headroom, because the
 * invariant "the cache must expire before the url does" used to be a comment
 * next to two independent literals. If it is ever violated a client serves a
 * dead url with no way to notice; deriving it makes that unrepresentable.
 */
declare var LINK_REFRESH_WINDOW_MS: number;
/**
 * Cache generation for the mint request url. BUMP THIS to abandon every mint
 * response browsers are currently holding.
 *
 * Generation 2 retires the entries written before 2026-08-11. Those were stored
 * with `max-age=604800` around a presign that dies in twenty minutes, so from
 * minute 21 each one is a guaranteed 403 that the browser keeps serving from its
 * own store for the rest of the week. The server no longer grants a lifetime a
 * url cannot back (get_signed_url resolve_browser_cache), but that fixes what is
 * written from now on and cannot reach what is already stored on a user's
 * device. Changing the url is the only thing that can: an entry nobody requests
 * again is an entry that cannot answer again.
 */
declare var MINT_CACHE_GENERATION: number;
/**
 * Window stamp for a REFRESH mint.
 *
 * WINDOWED, not Date.now(): a per-call stamp is a new cache key per image per
 * retry, which is what made the original `nocache` parameter worse than the
 * disease. One stamp per refresh window means every repair inside those minutes
 * shares a single entry, and it rotates before the url it carries can die.
 */
declare function mintCacheBustStamp(now?: number): number;
/**
 * The `nocache` value for a preview mint: the generation, plus a window stamp
 * when this mint is a repair.
 *
 * A repair MUST reach the origin, and the request header the clients used to
 * rely on cannot do it. `Cache-Control: no-cache` is not a CORS-safelisted
 * request header, and the record gateway's preflight answers
 * `Access-Control-Allow-Headers` WITHOUT it (verified against the live api on
 * 2026-08-11), so a mint carrying that header is rejected by the browser before
 * it is ever sent. Every repair therefore failed, in every browser, and the chip
 * went straight to "(unavailable)". Only a phone noticed, because only a phone
 * drops image bodies often enough to need the repair at all.
 *
 * A query parameter has no such problem: it is part of the url, so it needs no
 * preflight and no cooperation from the cache.
 */
declare function previewMintCacheToken(refresh?: boolean): string;
/**
 * How long before a presign dies we stop handing it out.
 *
 * A url served with one second left is a 403 with extra steps: the request still
 * has to reach S3, and an image body still has to start arriving.
 */
declare var PRESIGN_SAFETY_MARGIN_MS: number;
/**
 * When the url in hand actually dies, read out of the url itself, or null if it
 * carries no expiry we recognise.
 *
 * Every client-side cache here ages a url from the moment it ARRIVED, which is
 * only the same thing as its lifetime when the mint went to the network. Once
 * mint responses are cacheable that assumption breaks: a mint answered from the
 * browser's store can be nearly as old as its own max-age, and the client then
 * adds its own reuse window on top, so a 20 minute credential can be handed to an
 * <img> half an hour after it was signed. Asking the url when it dies removes the
 * stacking instead of trying to budget for it.
 *
 * Both signature versions, because the platform mints SigV2 through the host
 * bucket and SigV4 elsewhere.
 */
declare function presignExpiryEpochMs(url: string): number | null;
declare function createInlineLinkRegex(): RegExp;
/**
 * Where a link that is still being written starts in the last line of a streaming
 * answer, or -1: `[label](target` with no closing ")", or `[label` with no closing "]".
 * Read with the same grammar as the finished link, so brackets inside a file name or a
 * path ("[[양식]a.docx](db:b/[양식]a") do not end it early.
 */
declare function pendingLinkStart(line: string): number;
/** One `[label](path)` at the start of a string, read with the same grammar. */
declare function leadingFileLink(text: string): {
    label: string;
    path: string;
} | null;
/**
 * The `[name](path)` link the clients write for a stored file (the indexing rows and
 * bubbles), in a form createInlineLinkRegex always reads back, whatever the file is
 * called. A name with unmatched brackets shows its "]" as the full-width one; a path
 * with unmatched parentheses is url-encoded, which the bare-path branch decodes.
 */
declare function storedFileLink(name: string, path: string): string;
declare function safeDecodeURIComponent(v: string): string;
declare function encodePathSegments(path: string): string;
/**
 * A stored-file path the MODEL wrote (a `db:` link target or a `src::` token).
 *
 * The prompt says the path is written exactly as stored, NOT url-encoded, and
 * models do not always obey: a GPT answer linked `db:testing/2023-09%20(1).xlsx`
 * for the stored file `testing/2023-09 (1).xlsx`, and the chip minted a url for a
 * key that does not exist. A stored name CAN contain a literal "%20" too, which
 * is why this does not decode unconditionally. The two are told apart by the one
 * thing an encoder never leaves behind: raw whitespace. A path with a real space
 * in it was not encoded and is kept as written; a path with no whitespace and a
 * valid %XX escape was, and is decoded.
 */
declare function normalizeStoredPathTarget(value: string): string;
declare function normalizeAttachmentPathCandidate(value: string): string;
declare function extractRemotePathFromAttachmentHref(href: string, projectId: string): string | null;
declare function getExpiredAttachmentVisiblePath(remotePath: string, fallback?: string): string;
declare function buildDisplayExpiredAttachmentHref(remotePath: string, fallback?: string): string;
declare function isServiceDbAttachmentHref(href: string, projectId: string): boolean;
/**
 * Read the storage path back out of an `_expired_.url` placeholder.
 *
 * The placeholder is not a display detail: sanitizeAttachmentLinksForHistory
 * writes it into PERSISTED history, and buildBoundedChatMessages replays it into
 * the model's context. So it round-trips constantly and MUST be recognised on the
 * way back in. Returns null for anything that is not the carrier.
 */
declare function readExpiredAttachmentHref(href: string): string | null;
declare function sanitizeAttachmentLinksForHistory(content: string, projectId: string, forAssistant?: boolean): string;
/**
 * Is this markdown link target a URL rather than a db storage path?
 *
 * The inline-link regex decides that by whether the target contains whitespace:
 * its url branch forbids it, its bare-path branch allows it (a db path really can
 * contain spaces). So a url that picked up a stray space anywhere in transit
 * falls out of the url branch and is claimed by the path branch, and the view
 * renders it as an `_expired_.url/https%3A/…` attachment chip that resolves to
 * nothing. The view asks this FIRST, so what a link IS never depends on damage.
 */
declare function isHttpUrlLike(target: string): boolean;
/**
 * Repair whitespace inside a url. RFC 3986 has no legal whitespace anywhere in a
 * URI, so a space in an href is always damage, never content.
 *
 * Two repairs, because the right one differs:
 *   - Our own `/download/<id>` capability links (skapi-mcp file-download.js) are
 *     base64url, optionally with a single `.` separating the payload and hmac of
 *     the older self-describing token. That alphabet cannot contain whitespace,
 *     so the spaces are purely damage and REMOVING them restores the exact link,
 *     which is what makes an already-sent message clickable again. A model
 *     reproducing one of these into its reply is exactly where the spaces come
 *     from, which is also why the id is now short.
 *   - Anything else keeps every character and only has the whitespace encoded,
 *     the same thing a browser does with a space in an href. Stripping would be
 *     wrong there: `…/exports/my report.csv` is a real file whose name has a
 *     space in it, and deleting it points at a file that does not exist.
 */
declare function repairUrlWhitespace(href: string): string;
/**
 * A model reproducing a URL sometimes HTML-escapes its `&` query separators as
 * `&amp;` (or the numeric `&#38;` / `&#x26;`). Left in the href that escaping
 * survives the client's own escapeAttr -> v-html/innerHTML decode round-trip and
 * reaches the browser LITERALLY, so a presigned S3 URL is navigated with its
 * parameters named `amp;Signature`, `amp;Expires`, `amp;response-content-type`,
 * ... — the real params vanish, the signature can't be located, and S3 rejects
 * it (the "링크가 안되" dead export link). Undo just that entity escaping.
 *
 * This is a no-op on a clean URL: a valid link carries a raw `&` between params
 * and percent-encodes (`%26`) any literal ampersand that is data, so a real URL
 * never contains `&amp;` to begin with. Mirrors repairUrlWhitespace: it repairs
 * model damage, not the URL. The loop collapses a doubly-escaped `&amp;amp;` too.
 */
declare function repairUrlEntities(href: string): string;
/**
 * Trim punctuation and unmatched wrappers that cling to a token in prose.
 * `src::a/b.pdf).` -> `src::a/b.pdf`, while a balanced `file (v2).pdf` is kept.
 */
declare function normalizeTrailingInlineToken(value: string): string;
/**
 * Extensions a BROWSER can paint in an <img>, mapped to the content type the
 * presign must declare.
 *
 * The content type is not optional here. get_signed_url only sets
 * ResponseContentType when the caller passes `contentType`, and otherwise falls
 * back to application/octet-stream, which a new tab DOWNLOADS instead of
 * displaying. Since the whole point of the preview is that clicking it shows the
 * picture, the mint has to name the real type.
 *
 * Deliberately narrower than the extraction/vision lists elsewhere in the repo:
 *   heic/heif out: Safari paints them, Chrome and Firefox show a broken image,
 *                  and it is the format every iPhone photo arrives in, so the
 *                  failure would be common and would read as a bug.
 *   tif/wmf/emf out: no mainstream browser paints them.
 *   svg        out: inside an <img> an SVG is script-disabled and safe, but this
 *                  feature's click target is a TOP-LEVEL navigation, where an
 *                  SVG executes its own <script> in the serving origin with that
 *                  origin's cookies, from user-uploaded content. A preview is an
 *                  invitation to click exactly that.
 */
declare var PREVIEWABLE_IMAGE_CONTENT_TYPES: Record<string, string>;
/** Extension of a path or url, query and fragment stripped, '' when none. */
declare function previewableExtOf(nameOrPath: string | null | undefined): string;
declare function isPreviewableImagePath(nameOrPath: string | null | undefined): boolean;
/** Content type to hand the presign so a new tab displays rather than downloads. */
declare function previewImageContentType(nameOrPath: string | null | undefined): string | null;
/** A link the view renders. `expired` means the href is the `_expired_.url`
 *  placeholder and a click must mint a fresh one from `remotePath`. */
interface InlineLinkPart {
    type: 'link';
    label: string;
    fullLabel: string;
    href: string;
    expired: boolean;
    expiredHref?: string;
    remotePath?: string;
    /**
     * Set only for a file WE host whose PATH says a browser can paint it. Its
     * presence IS the "render a preview" decision, so a view never re-tests the
     * label and never tests `href` (which is the _expired_.url placeholder).
     */
    image?: {
        ext: string;
        contentType: string;
    };
    /**
     * A media time, "#t=<seconds>", split off a `db:` target (2026-12-07): the click
     * handlers add it to the freshly signed url so an audio/video file opens at that
     * moment. Never part of the storage path.
     */
    fragment?: string;
}
/** "#t=<seconds>" when `value` is exactly a media time fragment, else undefined. */
declare function mediaTimeFragment(value: string | null | undefined): string | undefined;
interface InlineLinkContext {
    /** Current project id: the leading segment to strip off a db url. */
    projectId: string;
    /** `https://db.<hostDomain>` for this deployment. */
    dbHostPrefix: string;
    /** A fresh url already minted for this placeholder, if the view cached one. */
    resolveFreshHref?: (expiredHref: string) => string | undefined;
}
/**
 * Decide what ONE inline-link regex match actually is, and how to render it.
 *
 * This is the single place that answers "is this an external url, this project's
 * db file, or a bare storage path", for every consumer. It used to live twice,
 * once in agent.vue and once in the widget, and both copies had to be found and
 * corrected for each of the link bugs this file's history records. A view now
 * supplies its own context (project id, db host, cached-href lookup) and does
 * nothing but turn the returned part into markup.
 *
 * `groups` is [g1..g6] from createInlineLinkRegex, in that order:
 *   g1 src::<token>   g2/g3 [label](url)   g4/g5 [label](path)   g6 bare url
 */
declare function classifyInlineLink(full: string, groups: Array<string | undefined>, ctx: InlineLinkContext): {
    part: InlineLinkPart;
    tail?: string;
} | null;
/**
 * "We asked for a url for this file and did not get one."
 *
 * A chip the client cannot mint a url for is not a link: the ↗ is a promise it
 * already knows it cannot keep, and clicking it opens a dead tab or nothing at
 * all. Both views therefore keep a map of failures and render those chips
 * unavailable (renderInlineLinkHtml's `unavailable` option): greyed, ✕ instead
 * of ↗, no href.
 *
 * The MAP lives in the view (agent.vue has to re-render when it changes, and
 * that means a ref), so only the keys are here. A failure is reported with
 * exactly one identifier (an image preview knows the storage path, a click knows
 * the placeholder href), so marking writes one key and the lookup tries all of
 * them.
 */
/**
 * Unicode form is not stable across the places a storage path travels through.
 *
 * macOS hands the browser a DECOMPOSED (NFD) filename, so a Korean name like
 * 운전면허-김대현.jpg arrives as 24 codepoints where the composed (NFC) form is 12.
 * Nothing in this engine normalized either way, so the SAME file could be keyed under
 * two different strings depending on which path it travelled: a mark left by a failed
 * mint under one form would never be cleared by a successful load under the other, and
 * the chip stayed greyed out as "(unavailable)" forever.
 *
 * NFC is the canonical choice: it is what the Unicode standard recommends for
 * interchange, and it is the shorter, more common form on the wire.
 */
declare function canonicalizePathForm(value: string): string;
declare function linkUnavailableKeyForPath(remotePath: string): string;
declare function linkUnavailableKeyForHref(href: string): string;
/**
 * Every key a stored file can be marked under, given only its path.
 *
 * Marking writes ONE key (whichever identifier the failing call had) and the
 * lookup ORs all of them, which is fine in one direction and wrong in the other:
 * a view that later learns the file is reachable knows only the path, and
 * clearing `path:` alone leaves a chip greyed by a failed CLICK (which marks
 * `href:` too) exactly as dead as before. The placeholder href is derived from
 * the path, so both keys can be rebuilt from it.
 */
declare function linkUnavailableKeysForPath(remotePath: string): string[];
declare function isLinkUnavailable(link: {
    href?: string;
    expiredHref?: string;
    remotePath?: string;
} | null | undefined, map: Record<string, boolean | undefined> | null | undefined): boolean;
declare function truncateLabelForDisplay(label: string): string;

/**
 * The chip / preview markup for one classified inline link.
 *
 * `classifyInlineLink` was consolidated into the engine because deciding what a
 * link IS had drifted between the two clients and every link bug had to be found
 * and fixed twice. The EMITTER stayed forked, byte for byte identical in
 * agent.vue and the widget. The image preview is the first behaviour that would
 * have had to be written twice, so the emitter moves here too.
 *
 * Pure string in, pure string out: no DOM, no globals, nothing reactive. That is
 * what lets agent.vue keep memoizing parseMsgParts on the message text alone.
 */
/** Neither client sanitizes bubble HTML (no DOMPurify, no marked sanitize), so
 *  everything interpolated here is escaped at the point of interpolation. */
declare function escapeInlineHtml(v: string | null | undefined): string;
/**
 * Previews per MESSAGE. Each one costs a presign call and an image download the
 * moment it is hydrated, and a reply listing a folder can name dozens. Past this
 * many the link renders as the ordinary text chip.
 */
declare var IMAGE_PREVIEWS_PER_MESSAGE: number;
/**
 * The glyph IS the promise: ↗ says "click this and the file opens". When the
 * client could not get a url for the file, keeping that glyph on a chip it knows
 * is dead is the bug: the click either opens a tab on a 403/404 or, once the
 * href is gone, does nothing at all with no explanation. ✕ says what happened.
 */
declare var INLINE_LINK_GLYPH: string;
declare var INLINE_LINK_UNAVAILABLE_GLYPH: string;
declare var INLINE_LINK_UNAVAILABLE_SUFFIX: string;
/** Widened so each client's local link-part type is assignable. */
interface RenderableInlineLink {
    label: string;
    fullLabel?: string;
    href: string;
    expired: boolean;
    expiredHref?: string;
    remotePath?: string;
    image?: {
        ext: string;
        contentType: string;
    };
    fragment?: string;
}
interface InlineLinkMarkupOptions {
    /** The view's own "a mint is in flight for this href" flag. */
    refreshing?: boolean;
    /** False once the caller has spent its per-message preview budget. */
    allowImagePreview?: boolean;
    /**
     * The view already tried to get a url for this file and failed (see
     * isLinkUnavailable). Renders a dead chip: ✕, greyed, no href.
     */
    unavailable?: boolean;
    /**
     * Render the FULL name and let CSS shorten it to the room it has, instead of
     * the fixed LINK_LABEL_MAX_DISPLAY_CHARS cut. Used by the list of an
     * upload line, where each name has the whole chat width to spend. The name is split into a stem that ellipsizes and a tail (the end of
     * the name plus its extension) that never shrinks, so a name too long for the
     * row still shows what kind of file it is. Ignored on an image preview.
     */
    fitLabel?: boolean;
    /** See linkTitle. */
    folderName?: (folder: string) => string;
}
/**
 * Split a file name into the part a fitted chip may cut (stem) and the part it
 * always shows (tail): the last few characters of the name plus its extension,
 * e.g. "4500.00.0265.001_Non-ret" + "urn Valve.tiff". Counted in code points so a
 * surrogate pair (emoji, rare CJK) is never split in half. Pure: the two halves
 * concatenate back to the input exactly.
 */
declare function splitLabelForFit(name: string): {
    stem: string;
    tail: string;
};
/**
 * What a file link says on hover: where the file is, "/Contracts/2026/lease.pdf", under its own
 * words when those say something else ("lease.pdf p.4"). Any other link says its label.
 * `folderName`: how to show the top folder; users' own folders are named by an id there. '' leaves it out.
 */
declare function linkTitle(link: {
    label?: string;
    fullLabel?: string;
    remotePath?: string;
}, folderName?: (folder: string) => string): string;
declare function renderInlineLinkHtml(link: RenderableInlineLink, opts?: InlineLinkMarkupOptions): string;

/**
 * Give a rendered preview <img> a real src.
 *
 * Why this is not part of the parse: every stored file classifies as
 * `expired: true` with the _expired_.url placeholder as its href, so the url an
 * <img> needs does not exist until something mints it. agent.vue memoizes its
 * parse on the raw message text and drops that cache whenever its link maps
 * change, so minting THROUGH those maps would clear the whole cache once per
 * image and re-run marked over the entire conversation each time. The mint
 * therefore lives here, in a cache that is not reactive and is never read by the
 * parse, and the src is written straight onto the element after render.
 *
 * DOM-free like the rest of the engine: the element type is structural, so a
 * real HTMLImageElement satisfies it while this file imports nothing from
 * lib.dom and touches no global.
 */
interface PreviewImageEl {
    getAttribute(name: string): string | null;
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
    addEventListener(type: string, cb: () => void): void;
}
interface ImagePreviewContext {
    /** Project id. Namespaces the cache, see clearImagePreviewCache. */
    scope: string;
    /**
     * Mint a directly loadable url for a storage path.
     *
     * `contentType` is not advisory. get_signed_url only sets
     * ResponseContentType when the caller passes one and otherwise falls back to
     * application/octet-stream, which a new tab DOWNLOADS instead of displaying.
     * An implementation that drops this argument still paints the preview (an
     * <img> sniffs the bytes) but silently breaks the click.
     *
     * `refresh` asks for a url the browser cache cannot answer. The mint request
     * itself is cacheable (that is what stops a reload re-downloading every
     * image), so a plain re-mint can hand back the very url that just failed;
     * refresh is how the caller escapes its own cache.
     */
    mint: (remotePath: string, contentType: string, refresh?: boolean) => Promise<string>;
    /** An image finished painting. Views use it to re-pin the scroll. */
    onLoad?: (remotePath: string) => void;
    /** A preview gave up. The caption chip is now the whole answer. */
    onError?: (remotePath: string, err: unknown) => void;
    /**
     * This element's box just changed size, and nothing asked it to.
     *
     * Fires at the points where a preview resizes with NO DOM event of its own to
     * announce it: the src lands (a src-less <img> is hidden, so this is where it
     * starts taking space), and the src is dropped for a retry, or a mint fails
     * outright, where an already-painted picture collapses back to nothing.
     * `load` and `error` are deliberately NOT routed through here — both views
     * listen for those on the message box itself, which is also how they cover the
     * images this module never sees, a markdown `![alt](url)` among them.
     *
     * Each of these slides everything below the element, and for a reader scrolled
     * up into history that is a jump in the middle of a sentence. onLoad cannot
     * stand in for it: both views answer that with a scroll-to-bottom-if-pinned,
     * which by definition does nothing for the reader this hurts.
     *
     * Views wire this to their scroll anchor's absorb(). Called SYNCHRONOUSLY, so
     * the measurement it takes is the one the reader is looking at.
     */
    onLayoutChange?: (img: PreviewImageEl, remotePath: string) => void;
}
/**
 * Drop cached preview urls, for one project or all of them.
 *
 * The key carries the project because an identity-blind cache is how one
 * project's content has reached another project's chat before. Call on project
 * switch and on sign-out.
 */
declare function clearImagePreviewCache(scope?: string): void;
/**
 * A url we already hold that is still comfortably alive, or null.
 *
 * Synchronous on purpose. Both views rebuild bubble DOM constantly (the widget
 * tears down and re-creates every node in renderMessages; Vue re-patches v-html
 * whenever the string changes), so an async-only assignment would blank every
 * visible image for a frame on each re-render. Called before paint, this makes a
 * re-render invisible.
 */
declare function peekImagePreviewUrl(ctx: ImagePreviewContext, remotePath: string): string | null;
/**
 * Deduped, TTL-bounded mint for one path.
 *
 * `refresh` skips every cache in the way: this module's in-memory one, and the
 * browser's cache of the mint request itself. It is what the error path uses to
 * replace a url that has expired, and what a view would call to pick up a file
 * that changed.
 */
declare function resolveImagePreviewUrl(ctx: ImagePreviewContext, remotePath: string, contentType: string, refresh?: boolean): Promise<string>;
/**
 * Declare a stored file changed, so the next mint for it goes to the network.
 *
 * The mint request is browser-cached, which is what stops a reload re-downloading
 * every image, but it also means an OVERWRITE is invisible: the file is re-posted
 * to the same storage path, so the mint url is byte-identical, so the browser
 * replays the cached mint and hands back the same signed url and the same cached
 * body. The preview would keep painting the previous picture for a day.
 *
 * Upload paths call this because they are the one place that KNOWS the bytes
 * changed. It is a marker, not a fetch: the refresh happens on the next mint,
 * which is when the new bubble actually renders. In memory only, deliberately.
 */
declare function markImagePreviewStale(scope: string, remotePath: string): void;
/**
 * Hydrate every un-claimed preview <img> in the given list.
 *
 * Idempotent: an element is claimed by its own data-bq-img-state, so a full
 * re-render, a Vue patch, or two calls in one frame cannot mint twice. The
 * caller decides WHICH elements to pass, so a view can move from
 * querySelectorAll to an IntersectionObserver without an engine change.
 */
declare function hydrateImagePreviews(imgs: ArrayLike<PreviewImageEl>, ctx: ImagePreviewContext): void;
declare var PREVIEW_LAYOUT_BOX_SELECTOR: string;
/** The element whose height a preview's own transitions actually change. */
declare function previewLayoutBox<T extends PreviewImageEl>(img: T): T;

/**
 * Chat timestamp formatting, shared so agent.vue and the widget render an
 * identical "small text under the bubble". Pure and locale-aware: it formats a
 * given epoch-ms value, it never reads the current time, so it stays testable and
 * DOM-free.
 */
/** Wall-clock epoch ms. Separate from the engine's monotonic nowMs() (which is
 *  performance.now() when available and therefore NOT epoch): a displayed
 *  timestamp must be wall time. */
declare function wallClockNow(): number;
/**
 * "Jul 24, 2026, 3:42:07 PM" (locale-formatted). Empty string for a missing or
 * non-finite value, so a caller can gate rendering on the result being truthy and
 * a pending bubble (no timestamp yet) simply shows nothing.
 */
declare function formatChatTimestamp(ms?: number): string;
/**
 * "4s", "2m 4s", "1h 2m 4s" — how long one indexing pass took.
 *
 * HOURS ARE THE LARGEST UNIT, deliberately: a pass is a single model turn, so a
 * span of days is not a long read but bad data (a stale `updated` stamp, a clock
 * skew, a row rewritten much later). Rolling those into hours makes them read as
 * the anomaly they are — "49h" — instead of dressing them up as a plausible
 * "2d 1h".
 *
 * A zero unit is dropped rather than padded ("1h 4s", not "1h 0m 4s"); seconds
 * are always shown so the string is never bare.
 *
 * Empty string for anything under a second, negative, or non-finite — a pass
 * cannot take no time, so those are skew or missing data, and callers gate on
 * the result being truthy exactly as they do for formatChatTimestamp.
 */
declare function formatDuration(ms?: number): string;
/**
 * "45 s", "12 min 5 s", "1 h 3 min": how long a whole file took to index, from its run::
 * record's `started` to its `finished`. Coarser than formatDuration on purpose: a file run
 * spans many passes and often minutes, so seconds are dropped once it passes an hour, and a
 * zero unit is left out ("12 min", "1 h"). Hours stay the largest unit for the reason
 * formatDuration gives.
 *
 * Empty string for anything under a second, negative, or non-finite: a file cannot be read
 * in no time, so those are missing data or clock skew, and callers gate on the result.
 */
declare function formatIndexDuration(ms?: number): string;
/**
 * Creation time (ms epoch) of a request id "stamp:entropy", whose stamp is a time_ns written
 * as 8 bytes of base32hex without padding (the worker's and the producer's _generate_req_id).
 * 0 when it is not one.
 */
declare function requestIdTimeMs(rid: string): number;
/**
 * A chat message's time in epoch ms, for ORDERING and grouping (never for display): the time
 * in its request id (`_serverItemId`, "stamp:entropy", the server's clock) when it has one,
 * else its `_ts`, else 0 (unknown). Request-id first so every comparison uses one clock: a
 * live-settled reply's `_ts` is the browser's Date.now(), and mixing the two let a browser
 * running ahead of the server fold a re-index into the previous run. A request and its reply
 * share one id, so nothing is ever ordered between them. A live background pass adopted from
 * the queue has no `_ts` at all until it settles.
 */
declare function messageTimeMs(m: {
    _ts?: number;
    _serverItemId?: string;
} | null | undefined): number;

/** Records per page. Up to four per file, so a page is 100 files or more. Deliberately not the
 *  1000 the project-wide sweeps use: skapi-js keys its cursors by the request, and an equal
 *  request would reset the cursor of a sweep under way on another page. */
declare const INDEX_RUN_PAGE_LIMIT = 400;
/** Indexing rows shown when the chat opens, and added by each scroll to the top. */
declare const INDEX_ROWS_STEP = 30;
/** Files re-read by id in one recheck. */
declare const INDEX_RUN_RECHECK_MAX = 20;
/** A run:: record as the chat reads it; `owner` is the record's author. */
type IndexRunInfo = RunStubInfo & {
    owner?: string;
};
/** The storage path and fields of a run:: record, or null when it is not one. */
declare function indexRunOf(rec: any): {
    path: string;
    info: IndexRunInfo;
} | null;
type IndexRunReader = {
    /** Storage path -> newest run record, of what was read so far. */
    runs: {
        [path: string]: IndexRunInfo;
    };
    /** Storage paths with a done:: marker, of what was read so far. */
    done: {
        [path: string]: boolean;
    };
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
    note: (path: string, patch: Partial<IndexRunInfo> & {
        status: IndexRunInfo['status'];
    }) => void;
};
declare function createIndexRunReader(io: {
    /** One page of the __INDEXING__ table, newest first, after `startKey` (undefined: the first).
     *  Pass `limit: INDEX_RUN_PAGE_LIMIT` and the cursor as startKey, never fetchMore. */
    readPage: (startKey: any) => Promise<any>;
    /** One file's run:: record, null when it has none. Rejects when it could not be read. */
    readRun: (path: string) => Promise<any | null>;
}): IndexRunReader;
/**
 * Index of the first entry to draw. `start` is the window's oldest time (null or 0: the whole
 * list). The cut falls on an indexing row, so a chat with none is never cut, and what is held
 * back is always one piece at the top: nothing goes missing between two rows on screen.
 *
 * `shown` is the chat's own (a new one when the chat changes): the messages drawn while there was
 * no row to cut at. The first row that comes later must not take them away.
 */
type ChatWindowShown = {
    from: number;
};
declare function chatWindowCut(entries: DisplayEntry[], start: number | null, shown?: ChatWindowShown): number;
/**
 * The window's next, older start: `step` more indexing rows than now, never past what was read
 * (`readTo`) and never past the oldest loaded chat message (`chatFrom`, 0 when the conversation
 * is loaded to its beginning), so rows and messages always arrive in their order. The same
 * value as `start` back means there is nothing more to show until a page is read. `start` null:
 * the first window. 0: everything.
 */
declare function olderChatWindow(entries: DisplayEntry[], opts: {
    start: number | null;
    readTo: number;
    chatFrom?: number;
    step?: number;
}): number;
/** Pages of index records one pull at the top may read. The chat itself reads one when it opens and
 *  none after that: another user's files, or another AI's, give no row here, and paging until the
 *  chat could scroll read the whole table for nothing. */
declare const INDEX_PAGES_PER_PULL = 3;
/**
 * What to read next for older history. Whichever ends later holds the older rows back: the
 * conversation as far as it is loaded (`chatFrom`, 0: no message has a time), or the index records
 * as far as they are read. `rowsShown`: the display list has an indexing row, so older messages
 * would be held back until the records are read that far.
 */
declare function olderHistorySource(o: {
    chatWhole: boolean;
    chatFrom: number;
    indexWhole: boolean;
    readTo: number;
    indexPages: number;
    rowsShown: boolean;
}): 'index' | 'chat' | 'none';
/**
 * True once per upward pull of a reader who is at the top already, where no scroll event comes
 * (always so in a chat too short to scroll). A wheel or a trackpad sends many events per pull.
 */
declare function createTopPull(): {
    wheel: (deltaY: number, atTop: boolean) => boolean;
    touchStart: () => void;
    touchMove: (down: number, atTop: boolean) => boolean;
};
/** Time of the oldest loaded message of the conversation (0: none has one). */
declare function oldestChatTime(messages: any[]): number;

/**
 * What a file is, by its name: the letters and digits after the last dot. Whatever follows them is
 * no part of the extension (owner, 2026-12-26): "report.xls의 사본", the name Google Drive gives a
 * copy, "report.xls (1)", "report.xls copy". The worker and the MCP read names the same way
 * (office_extraction.py file_ext, mcp file-name.js). The name itself is never changed: it is what
 * the user sees and where the file is stored.
 */
/** The name up to the end of its extension. */
declare function plainFileName(name: string | null | undefined): string;
/** The extension of a file name or path, lowercase, '' when it has none. */
declare function fileExt(name: string | null | undefined): string;
/**
 * The urls of pictures in a text, whole and in order. The file name decides, to its end: a url used
 * to be cut at its first ".jpg", so "Lace.jpg_q50.jpg" was sent as "Lace.jpg", which does not
 * exist, and the provider refused the whole request.
 */
declare function imageUrlsIn(text: string): string[];
/** The type of a picked file. The browser's own word, unless it has none: '' or the "just bytes" type
 *  it gives a name it does not know, such as a copy ("song.mp3의 사본"). Then by name. */
declare function mimeTypeOfFile(file: {
    name?: string;
    type?: string;
} | null | undefined, byName?: (name: string) => string | null): string | null;
/** Null when the name says nothing. A copy ("song.mp3의 사본") has the type of its file. */
declare function mimeTypeOfName(name: string | null | undefined): string | null;

/**
 * Reading a list to its end, a page at a time.
 *
 * skapi keeps ONE place per query for `fetchMore`, shared by the whole page: two reads of the same
 * query at the same time move each other's place, and pages come twice or not at all (2026-12-26, a
 * search that missed an indexed file). Every read to the end goes through here: it names its own
 * place with `startKey`, so any number of them can run side by side.
 */
type PageOptions = {
    limit: number;
    fetchMore: false;
    ascending?: boolean;
    startKey?: {
        [key: string]: any;
    };
};
/** The place after this page, or undefined at the end of the list. */
declare function nextPlace(res: any): {
    [key: string]: any;
} | undefined;
/** The fetch options of one page; `place` undefined: the first. */
declare function pageOptions(limit: number, place?: {
    [key: string]: any;
}, ascending?: boolean): PageOptions;
/**
 * Reads page after page and hands each to `onPage` (return false to stop there). Resolves true when
 * the list was read to its end, false when it was cut off: by `maxPages`, by `onPage`, or by an
 * answer that says there is more without saying where. Then a missing item proves nothing.
 */
declare function readPages(read: (options: PageOptions) => Promise<any>, onPage: (res: any) => void | boolean, o?: {
    limit?: number;
    ascending?: boolean;
    maxPages?: number;
}): Promise<boolean>;

/**
 * The `ai_agent` service option, parsed and serialized in ONE place.
 *
 * Stored on the skapi service record as up to three '#'-delimited segments:
 *
 *   none                                  AI chat disabled
 *   claude                                platform chosen, no model saved yet
 *   claude#claude-sonnet-4-6              platform + model
 *   claude#claude-sonnet-4-6#400000       platform + model + context-window override
 *
 * The third segment is new and optional, so every value written before it
 * existed parses unchanged with `contextWindow: null`. Nothing writes a third
 * segment without a model, because the window is meaningless without one.
 *
 * This lived as four separate copies (agent.vue, dbfile.vue, service.vue, and
 * the widget's index.js), which is how the format drifts. New callers should
 * import from here rather than re-deriving the split.
 */

type AiAgentPlatform = AiPlatformName | null;
type ParsedAiAgent = {
    /** null when unset or explicitly 'none'. */
    platform: AiAgentPlatform;
    /** '' when no model has been saved. */
    model: string;
    /** Per-project context-window override in tokens, or null to use the model's. */
    contextWindow: number | null;
    /** True when a real platform is configured (i.e. not unset and not 'none'). */
    hasPlatform: boolean;
};
declare function parseAiAgentValue(value: string | null | undefined): ParsedAiAgent;
declare function buildAiAgentValue(platform: string | null | undefined, model?: string | null, contextWindow?: number | null): string;

/**
 * Streamed-turn parser: raw provider SSE bytes in, live answer text + the body a
 * buffered call would have returned out.
 *
 * WHY THIS FILE EXISTS, AND WHY IT IS HERE AND NOT IN SKAPI.
 * skapi's forwardRequest is a byte relay. On a streamed turn the worker reads
 * the destination's response incrementally and appends the raw bytes to a chunk
 * table; it settles the polling row with STATUS ONLY, no body, because the content
 * lives in the chunks. skapi therefore does not know that Anthropic or OpenAI
 * exist, has no dialect list, and parses nothing. BunnyQuery is the party that
 * knows which destination it dialled, so BunnyQuery is the party that parses, and
 * this module is the whole of that knowledge.
 *
 * WHAT ARRIVES. csr-poll hands back `chunks: [{seq, txt}]` (ascending, seq starts
 * at 1) plus `last_seq` to send back as the next `since`. A chunk is whatever the
 * worker's flush happened to contain: it flushes on a byte cap or a time interval,
 * so a chunk boundary lands wherever the socket broke, which is routinely in the
 * MIDDLE of an SSE frame. Half a frame is not data, so every partial is held in a
 * buffer until the rest arrives, and nothing is ever emitted from an incomplete
 * frame. That is what makes this a stateful object fed chunks rather than a
 * function over a whole transcript.
 *
 * REPLAY SAFETY. The parser is a pure function of the chunk SEQUENCE, so a reload
 * or a second tab that starts at seq 1 of a stream it did not initiate rebuilds
 * the identical state. Nothing here depends on having dispatched the request.
 *
 * THE TWO OUTPUTS, AND WHY BOTH ARE NEEDED.
 *   text        the assistant's answer ONLY, for rendering as it arrives. Not tool
 *               arguments, not thinking. Concatenating every delta into one string
 *               is how a half serialised tool call ends up in the middle of a
 *               user's sentence.
 *   finalBody() the assembled provider body, byte equivalent to the buffered
 *               response, so extractClaudeText / extractOpenAIText (requests.ts)
 *               produce the identical string whether the turn was read live or
 *               re-read from history later.
 *
 * THE BUG THIS IS SHAPED AROUND. extractClaudeText joins TEXT BLOCKS with '\n':
 *
 *     content.filter(b => b.type === 'text').map(b => b.text).join('\n')
 *
 * A server-tool turn has text at content index 0, the tool call at 1, its result
 * at 2, and text again at 3. Accumulate every text_delta into one string and those
 * two paragraphs fuse with no separator, so the answer the user watched arrive and
 * the same turn re-read from history are different strings. Blocks are therefore
 * keyed BY INDEX and never merged, and `text` is the join of the text blocks in
 * index order, which is exactly the extractor's rule and not an approximation of
 * it. See tests/sse-stream.cjs, "four separate blocks".
 *
 * NEVER THROWS FROM feed(). Chunks arrive on a poll tick, inside a timer the
 * consumer cannot reasonably wrap; a parse error there would take the whole poll
 * down over one malformed frame. Frames that cannot be understood are counted
 * (`malformedFrames`) and skipped.
 *
 * HONEST TERMINATION, AND WHY IT TAKES TWO FLAGS. `complete` means a terminal event
 * actually arrived. A stream that was cut (deadline, cancelled row, a worker crash
 * after some chunks landed) reports complete:false, and the caller must not present
 * it as a finished answer. A partial answer the reader can see beats an empty turn,
 * but only if it is labelled as partial.
 *
 * That flag alone used to be read as "the answer is whole", and it is not the same
 * claim. An `error` frame IS a terminal event: the provider said the stream is over
 * and nothing more is coming. But the text in hand is only whatever arrived before
 * the error, so the answer is TRUNCATED and the stream is FINISHED at the same
 * time. A caller whose finalize gate read `complete` therefore stored the
 * truncation as the turn's permanent history and, because finalize is also the only
 * way to release chunks, deleted the only copy of the bytes in the same call - for
 * a turn the provider had explicitly told it went wrong. So the two claims are two
 * fields:
 *
 *   complete        a terminal event arrived. Nothing more is coming; stop waiting.
 *   answerComplete  ...and it was a terminal event that means the answer FINISHED
 *                   (message_stop, response.completed, response.incomplete), not
 *                   one that means it DIED (an `error` frame, response.failed, a
 *                   terminal Response carrying an error payload).
 *
 * `response.incomplete` is deliberately on the finished side: the model stopped
 * short at max_output_tokens, but the terminal event carries the complete Response
 * document, so the chunks hold nothing the body does not. A caller deciding what to
 * keep reads `answerComplete`; a caller deciding whether to keep waiting reads
 * `complete`.
 *
 * WHEN THE BYTES ARE NOT SSE AT ALL. skapi's `stream: true` tells the RELAY to read
 * the response incrementally. It does not tell the destination to produce an event
 * stream: that is the caller's own request body. If the body never asked for one
 * (or something in front of the destination buffers the stream back into a single
 * document and drops the framing), the answer arrives as a plain JSON body with not
 * one `data:` line in it. Every frame test below then matches nothing, and the turn
 * used to end as an empty answer with malformedFrames 0, complete false and
 * finalBody() null: the entire reply lost, with nothing in the output saying so, so
 * a client draws an empty bubble and no error. That state is now reported as
 * `unframed`, and the bytes are handed back BOTH ways, because the parser cannot
 * tell an answer from a gateway's error page without knowing the vendor, and it
 * must not:
 *   unframedText  the bytes verbatim, for a body that is not JSON at all (an HTML
 *                 502 page), which finalBody() cannot represent.
 *   finalBody()   the parsed document when the bytes ARE JSON, because a buffered
 *                 body is exactly what finalBody() promises, so the caller's
 *                 existing buffered path (isErrorResponseBody, extractClaudeText,
 *                 extractOpenAIText) reads it with no new branch at all.
 * Noticing that a byte stream carries no SSE framing is framing, not parsing, and
 * JSON.parse is the same transport-level codec this file already runs on every
 * frame payload. Nothing about the document is interpreted: it is handed over
 * whole, and `provider` stays null because no event ever identified one.
 *
 * DOM-free and framework-free like the rest of the engine.
 */
/** One row of csr-poll's `chunks`. */
interface SseChunk {
    seq: number;
    txt: string;
}
/**
 * Which grammar the bytes turned out to be in. Detected, never declared: see
 * detectProvider() below for why the caller is not asked.
 */
type SseProvider = 'claude' | 'openai' | 'gemini';
/**
 * A tool the model reached for, in the order it appeared, so a "querying sales
 * table..." row can be drawn before a single character of answer text exists.
 * Duplicates are kept: two calls to the same tool are two rows, not one.
 */
interface SseToolCall {
    /** Anthropic content index, or OpenAI output index. Identifies the block. */
    index: number;
    /** The name as the provider wrote it, falling back to the block/item type for
     *  a built-in that carries no name of its own (OpenAI's web_search_call). */
    name: string;
    /** The provider's own block/item type: tool_use, server_tool_use,
     *  mcp_tool_use, function_call, mcp_call, web_search_call, ... */
    type: string;
    /** Present on Anthropic mcp_tool_use only. */
    serverName?: string;
    /** The provider's id for the call (Anthropic block id, OpenAI item id), when it
     *  gave one. A result block names its call by this. */
    id?: string;
    /** The call's arguments, parsed, once they have fully arrived. Absent while they
     *  are still streaming and when they would not parse. Render-only: it is what a
     *  "searching for ..." line reads, never something to act on. */
    input?: any;
    /** The tool has answered (a result block or a finished item arrived for it, or
     *  the model went back to writing after it). False while it is still running. */
    done?: boolean;
}
interface SseSnapshot {
    /** null until the first identifying event has been seen. */
    provider: SseProvider | null;
    /** The assistant's answer text so far, joined exactly as the extractor joins
     *  it. Never contains tool arguments or thinking. */
    text: string;
    /** Extended-thinking text so far, for a "thinking..." affordance. Deliberately
     *  a SEPARATE field: it must never be concatenated into `text`. Populated on
     *  BOTH providers (Anthropic thinking blocks, OpenAI reasoning summary and
     *  reasoning text deltas). It used to be Anthropic-only, which meant the field
     *  read as "the model's thinking" on one provider and as "this model did not
     *  think" on the other, and every consumer that did not branch on `provider`
     *  drew the wrong thing. Absorbing exactly that branch is what this module is
     *  for, so the field is filled rather than renamed. */
    thinkingText: string;
    /** Tools reached for, in order of appearance. */
    toolCalls: SseToolCall[];
    /** Convenience projection of toolCalls, same order, duplicates kept. */
    toolNames: string[];
    /** The model is writing the answer right now: the newest thing it started is text.
     *  False again once it goes on to a tool or to thinking, however much text came
     *  before that ("This will take a while, let me check..."). Render-only. */
    writing: boolean;
    /** Anthropic stop_reason ('end_turn' | 'tool_use' | 'max_tokens' | ...), or for
     *  OpenAI the terminal Response's status, or its incomplete_details.reason when
     *  it stopped short ('max_output_tokens'). null until the stream says. */
    stopReason: string | null;
    /** A terminal event ARRIVED. False means the stream was cut and whatever is
     *  here is partial: do not present it as a finished answer.
     *
     *  THIS IS NOT THE FLAG TO STORE BY. It answers "is anything more coming?", not
     *  "is this the whole answer?" - see `answerComplete`. */
    complete: boolean;
    /** The terminal event that arrived means the answer FINISHED, not that it DIED.
     *
     *  True on message_stop, response.completed and response.incomplete; false while
     *  the stream is still running, false when it was cut, and false when it ended
     *  on an `error` frame, on response.failed, or on a terminal Response carrying
     *  an error payload.
     *
     *  THE FAILURE THIS FIELD EXISTS FOR. An `error` frame sets `terminalEvent`, so
     *  `complete` goes true while the text is only what arrived before the error. A
     *  caller that finalizes on `complete` therefore writes that truncation into the
     *  turn's permanent history AND releases the chunks it was assembled from, which
     *  is the one loss in this feature that cannot be undone. Every keep/store gate
     *  reads THIS field; `complete` is for deciding whether to keep waiting. Bytes
     *  that were never SSE at all reach neither: see `unframed`, where it is the
     *  polling row's status and not the parse that says the response finished. */
    answerComplete: boolean;
    /** The exact terminal event: 'message_stop', 'response.completed',
     *  'response.incomplete', 'response.failed', 'error'. null while running. */
    terminalEvent: string | null;
    /** The stream ended in a provider error. */
    errored: boolean;
    /** The provider's error payload, in the shape isErrorResponseBody() detects. */
    error: any;
    /** Frames that could not be parsed, and tool-argument JSON that would not
     *  parse at content_block_stop. Diagnostics: both are zero on a healthy turn. */
    malformedFrames: number;
    malformedToolJson: number;
    /** Bytes were relayed, end() was called, and NOT ONE of them was SSE framing:
     *  no `data:`, no `event:`, not even a comment. The destination answered with a
     *  plain body instead of an event stream. This is NOT malformedFrames: there
     *  were no frames to mangle. Nothing is lost, `unframedText` is the bytes and
     *  finalBody() is the parsed document when they are JSON, so the caller can
     *  either render them through its buffered path or surface a real error.
     *  `complete` stays false here because no terminal EVENT arrived and none ever
     *  will: on an unframed body it is the polling row's own status, not the bytes,
     *  that says whether the response finished. */
    unframed: boolean;
    /** The relayed bytes verbatim when `unframed`, else null. */
    unframedText: string | null;
    /** Highest chunk seq accepted, for the caller's `since` cursor. 0 = none. */
    lastSeq: number;
}
interface SseParser {
    /** Feed raw bytes. Any prefix of a frame is held until the rest arrives. */
    feed(text: string): void;
    /** Feed csr-poll's `chunks` array. Chunks at or below the highest seq already
     *  accepted are DROPPED, so a re-poll from a stale `since` cannot double-append
     *  the same bytes into the answer. */
    feedChunks(chunks: SseChunk[] | null | undefined): void;
    /** No more bytes are coming. Flushes a final frame that arrived without its
     *  terminating blank line. Does NOT mark the stream complete: only a terminal
     *  event does that. It IS what decides `unframed`, because up to this call
     *  "no framing seen yet" and "the first frame has not finished arriving" are
     *  the same state, so a caller that never calls end() never learns the bytes
     *  were not SSE. */
    end(): void;
    snapshot(): SseSnapshot;
    /** The assembled provider body, byte equivalent to a buffered response, or
     *  null when nothing has been assembled. See buildBody() for the two rules:
     *  one about errors, one about bytes that were never SSE. */
    finalBody(): any;
}
/** One Claude text block: its place among the answer's content blocks, and its text. */
type ClaudeTextPart = {
    at: number;
    text: string;
};
/**
 * Claude's text blocks as one answer, shared by the live stream (currentText) and the
 * settled body (requests.ts extractClaudeText) so the two cannot drift.
 *
 * Blocks that FOLLOW EACH OTHER DIRECTLY are one running text: Claude splits a cited
 * answer (web_search always cites, web_fetch when asked) at every citation, in the
 * middle of a sentence, so nothing goes between them. Where a tool block stood between
 * two text blocks (a gap in `at`) they are separate passages, joined with a line break.
 */
declare function joinClaudeText(parts: ClaudeTextPart[]): string;
declare function createSseParser(): SseParser;

/**
 * The progress line under a waiting chat turn: "Searching your files for "oil leak"...".
 *
 * A turn takes about 20 s, and until its first word of answer arrives the bubble
 * used to show nothing but a dot trail. The stream already says what the model is
 * doing (which tool, with what input, whether it answered), so this turns that into
 * one sentence. Both clients render the sentence and nothing else, so they cannot
 * describe the same moment differently.
 *
 * HOW THE SENTENCE IS PICKED
 *   - The step comes from the latest stream snapshot (noteChatActivity, called by
 *     the session on every live paint): thinking (no tool yet), a tool running,
 *     between tools (the last one answered, the model is deciding), or writing.
 *     Text on screen does not end the line: a model often says "this will take a
 *     while" first and then works on, so both clients keep it under the text until
 *     the turn is over.
 *   - Each step has a short list of sentences. The list advances every
 *     ROTATE_MS while the step lasts and loops after its end, so a slow search
 *     or a long first think reads as progress instead of a frozen label.
 *   - A turn with no stream yet (before the first chunk, or a client that does not
 *     stream) is "thinking", timed from when the bubble was first asked about.
 *
 * The trailing dots are NOT part of the sentence: each client draws its own
 * animated dot trail after it (.bq-loader), so they keep moving even when nothing
 * new arrives for a while.
 *
 * Render-only, DOM-free and framework-free like the rest of the engine. Nothing
 * here reads or writes chat state; the two maps below are display memory only and
 * forget entries on their own.
 */

/** How long one sentence stays before the next one in its list. */
declare const CHAT_ACTIVITY_ROTATE_MS = 4000;
/** Writing with no new text for this long is not writing: the model has gone on to work,
 *  and the relay may bring the start of its next tool only when that tool is done. */
declare const CHAT_ACTIVITY_TEXT_QUIET_MS = 3000;
type ChatActivityStep = 'thinking' | 'tool' | 'between' | 'writing';
interface ChatActivity {
    step: ChatActivityStep;
    /** The running tool's name ('tool' step only). */
    tool?: string;
    /** The running tool's input, parsed, when it has arrived ('tool' step only). */
    input?: any;
    /** Wall-clock ms when this step began. */
    since: number;
    /** How much text there was, and when it last grew ('writing' step only). */
    textLength?: number;
    grewAt?: number;
    /** Identifies the step, so a repeat snapshot of the same step keeps `since`. */
    key: string;
}
/**
 * Record what a streaming turn is doing now. Called by the session with every
 * snapshot it paints; cheap, and a repeat of the same step keeps its start time
 * (only a newly arrived input is taken).
 */
declare function noteChatActivity(serverItemId: string, snap: SseSnapshot | null | undefined, now?: number): void;
/** The recorded activity for a bubble, by its server item id. */
declare function chatActivityOf(msg: any): ChatActivity | null;
/**
 * The sentence for a waiting assistant bubble right now, WITHOUT trailing dots.
 * Call it again about once a second to rotate; `lang` is a BCP 47 tag such as
 * navigator.language ("ko-KR" picks Korean, anything else English).
 */
declare function chatActivityLine(msg: any, now?: number, lang?: string): string;
/** The text of the button under the progress line that stops the reply (cancelPendingReply). */
declare function stopResponseLabel(msg: any, lang?: string): string;

declare const MCP_NAME = "BunnyQuery";
declare const DEFAULT_CLAUDE_MODEL = "claude-haiku-5-5";
declare const DEFAULT_OPENAI_MODEL = "gpt-6-luna";
declare const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
declare const DEFAULT_GROK_MODEL = "grok-4.6";
/** The model a project on `platform` uses when it never picked one. */
declare const DEFAULT_MODEL_BY_PLATFORM: Record<AiPlatformName, string>;
/**
 * THE two `stream` flags of a streamed chat turn, produced together or not at all.
 *
 * There are two of them and they are NOT the same flag:
 *
 *   * `transport.stream` is SKAPI's. It tells the polling worker to read the
 *     destination's response incrementally and append the raw bytes to the chunk
 *     table, and it is never sent on to the destination.
 *   * `body.stream` is the DESTINATION's own field, and BunnyQuery is the party
 *     that may set it: skapi relays bytes and knows no vendor, so it cannot know
 *     that Anthropic Messages and OpenAI Responses both happen to spell it
 *     `stream` at the top level of the body.
 *
 * Setting one without the other fails QUIETLY, which is why they are produced by
 * one function from one boolean and returned as one object:
 *
 *   * body streams, skapi buffers -> the row stores an SSE TRANSCRIPT where
 *     extractClaudeText / extractOpenAIText expect a parsed document, so the turn
 *     reads back as an empty answer with nothing in the logs to say why.
 *   * skapi streams, the body never asked -> the destination sends one plain
 *     document, the relay chops it into chunks, the frame parser finds no framing
 *     at all, and the row settles with a status and no body.
 *
 * Two frozen constants rather than a fresh object per call: the pair is a
 * CONSTANT, and an object literal built at each call site is exactly the shape
 * that drifts when someone edits one arm.
 */
type ChatStreamWiring = {
    /** Spread into the forwardRequest OPTIONS (skapi's relay switch). `realtime`
     *  belongs here and never in `body`: it is skapi's, not the destination's. */
    transport: {
        stream?: true;
        realtime?: true;
    };
    /** Spread into `data` (the destination's own switch). */
    body: {
        stream?: true;
    };
};
declare function chatStreamWiring(queue?: string): ChatStreamWiring;
/**
 * The body fields a CHAT turn's answer mode adds, for the one provider and model the turn
 * runs on. An empty object, i.e. nothing at all, for 'standard' (the default) and for any
 * model not known to accept the field, so a project that never set a mode sends the exact
 * request it sent before the setting existed. OpenAI takes `reasoning: {effort}`, Claude
 * takes `output_config: {effort}`. Never used by an indexing pass.
 */
declare function chatEffortFields(platform: AiPlatformName, model: string | undefined, mode: AnswerMode | undefined): Record<string, any>;
/** How a given model should be shown a rendered document. */
type VisionProfile = {
    /** Per-image `detail` (OpenAI only). */
    detail: string;
    /** Pages the worker renders into one window. */
    pagesPerWindow: number;
    /** Horizontal bands per page; 1 renders the whole page as one image. */
    tile: number;
};
/**
 * Resolve the render profile for a model.
 *
 * Three tiers, and they fail for different reasons, which is why one set of knobs cannot
 * serve all of them:
 *   - full: everything ABOVE gpt-5.4-nano - the base models, mini, and every gpt-5.6
 *     including 5.6-nano. These already transcribe dense scans correctly, so they get
 *     'original' detail and are otherwise untouched.
 *   - gpt-5.4-nano: also gets 'original', so it sees exactly the SAME pixels as the full
 *     tier. Its gap therefore is not resolution, and tiling would do nothing for it. What
 *     it lacks is room: a smaller window leaves the same output budget divided between
 *     fewer pages.
 *   - downsampled (below the 'original' floor: gpt-5.3-nano, gpt-5-nano, gpt-4.1-nano):
 *     capped at 'high', which resamples the page onto a 512px grid no matter what DPI it
 *     was rendered at. Render resolution is wasted on these entirely; the only way to give
 *     them readable text is to make each image cover less of the page, which is `tile`.
 */
declare function getVisionProfile(model?: string): VisionProfile;
type ClaudeRole = 'user' | 'assistant';
type ClaudeMessage = {
    role: ClaudeRole;
    content: string;
};
type OpenAIMessage = {
    role: ClaudeRole;
    content: string;
};
type ClaudeMcpToolConfig = {
    enabled?: boolean;
    defer_loading?: boolean;
};
type ClaudeMcpServerRequest = {
    name: string;
    url: string;
    authorizationToken?: string;
    defaultConfig?: ClaudeMcpToolConfig;
    configs?: Record<string, ClaudeMcpToolConfig>;
};
declare function transformContentWithImages(content: string): string | Array<Record<string, any>>;
declare function transformContentWithOpenAIImages(content: string, detail?: string): string | Array<Record<string, any>>;
type CallClaudeWithMcpParams = {
    prompt: string;
    messages?: ClaudeMessage[];
    service: string;
    owner: string;
    userId?: string;
    model?: string;
    maxTokens?: number;
    system?: string;
    mcpServer: ClaudeMcpServerRequest;
    extractContent?: ExtractDirective[];
    fileUrls?: FileUrlDirective[];
    onResponse?: (res: any) => void;
    onError?: (err: any) => void;
    /**
     * Attach Claude's `web_search` and `web_fetch` to this turn. A per-call host value under the
     * same ceiling rule as the config option: the project's `web_access` setting
     * is the most a turn can have, and `false` here (or in the config) takes it
     * off. Omitted follows the config option and the project. See config.ts
     * resolveWebAccess.
     */
    webAccess?: boolean;
    /** The send's client reference (ChatTurnContext.cref), passed to forwardRequest. */
    cref?: string;
};
declare const POLL_INTERVAL = 3000;
declare const STREAM_POLL_INTERVAL = 1000;
declare const MAX_CONCURRENT_BG_POLLS = 6;
/**
 * What a chat turn hands the OpenAI request builder about itself, and what the builder
 * writes back. Created per turn by ChatSession; a host that calls the builder directly
 * and passes nothing gets exactly the request it always got.
 */
type ChatTurnContext = {
    /**
     * Reuse the MCP tool listing OpenAI returned on an earlier chat turn (OpenAI only).
     * Every OpenAI turn otherwise starts with OpenAI asking our MCP server for its tools,
     * four sequential requests (server/discover, initialize, notifications/initialized,
     * tools/list), about 0.6 s before the model starts. OpenAI's docs: "As long as the
     * mcp_list_tools item is present in the context of an API request, the API will not
     * fetch a list of tools from the MCP server again at each turn."
     */
    reuseMcpToolList?: boolean;
    /** The user's message this request answers: the same for every resend of that message. */
    message?: string;
    /** Who the turn runs as. Part of the listing key: a different user can see a different list. */
    userId?: string;
    /** Written by the builder: the key this turn's listing is stored under. */
    mcpToolsKey?: string;
    /** Written by the builder: true when a stored listing rode in this turn's input. */
    mcpToolsInjected?: boolean;
    /** Written by the builder: the project the listing belongs to (for the per-project off verdict). */
    mcpToolsService?: string;
    /** Written by the builder: the id of the listing that rode in this turn's input. */
    mcpToolsItemId?: string;
    /** Written by the builder: the project of a Claude turn (see noteClaudeWebSearchRefusal). */
    claudeService?: string;
    /** Set by ChatSession once the turn's outcome was applied, so a later handler cannot apply it twice. */
    settled?: boolean;
    /** The client reference of this send (reconciler plan, section 3 item 9): sent as
     *  forwardRequest's `cref`, so a send whose ack was lost is found by it and never sent
     *  twice. Set by ChatSession only when the host's skapi-js carries it (crefSupported). */
    cref?: string;
};
declare function callClaudeWithMcp({ prompt, messages, service, owner, userId, model, maxTokens, system, mcpServer, extractContent, fileUrls, webAccess, cref, }: CallClaudeWithMcpParams): Promise<any>;
declare function callClaudeWithPublicMcp(prompt: string, service: string, owner: string, messages?: ClaudeMessage[], system?: string, model?: string, userId?: string, extractContent?: ExtractDirective[], fileUrls?: FileUrlDirective[], onResponse?: (res: any) => void, onError?: (err: any) => void, mcpScope?: {
    anonymous?: boolean;
    publicProjectId?: string;
}, turn?: ChatTurnContext): Promise<any>;
declare function callOpenAIWithPublicMcp(prompt: string, service: string, owner: string, messages?: OpenAIMessage[], system?: string, model?: string, userId?: string, extractContent?: ExtractDirective[], fileUrls?: FileUrlDirective[], onResponse?: (res: any) => void, onError?: (err: any) => void, mcpScope?: {
    anonymous?: boolean;
    publicProjectId?: string;
}, turn?: ChatTurnContext): Promise<any>;
type WirePlatform = 'gemini' | 'grok';
declare function callWirePlatformWithPublicMcp(platform: WirePlatform, prompt: string, service: string, owner: string, messages?: OpenAIMessage[], system?: string, model?: string, userId?: string, extractContent?: ExtractDirective[], fileUrls?: FileUrlDirective[], mcpScope?: {
    anonymous?: boolean;
    publicProjectId?: string;
}, turn?: ChatTurnContext): Promise<any>;
type AttachmentSaveInfo = {
    platform: AiPlatformName;
    model?: string;
    service: string;
    /** The PUBLIC project ID (formatted token, skapi.project_id). Shown to the model; falls back to `service`. */
    publicProjectId?: string;
    owner: string;
    /**
     * Queue base for this indexing pass: "<userId>-bg". REQUIRED, and it must be
     * the SAME value the chat turn uses (ChatSession.dispatchComposedMessage's
     * `id.userId || id.projectId`) — the backend serialises requests that share a
     * queue name and runs different ones IN PARALLEL, so a pass enqueued under a
     * different base does not hold the chat back at all. It was optional once,
     * defaulting to `service`; the chatbox omitted it, and its files were indexed
     * on "<projectId>-bg" while its question ran on "<userId>-bg" — the question
     * was answered from a file nothing had read yet. Pass `userId || projectId`.
     */
    userId: string;
    serviceName?: string;
    serviceDescription?: string;
    attachment: {
        name: string;
        storagePath: string;
        mime?: string;
        size?: number;
        url: string;
        /**
         * Access group this file's records are written at (the uploader's choice,
         * already applied to the "src::" record). Threaded into the indexing
         * prompts so the agent's own records land in the same group; omitted
         * means "authorized", the group everything used before the setting existed.
         */
        accessGroup?: UploadAccessGroup;
    };
    /**
     * Content parsed CLIENT-SIDE by an attachment-parser plugin (e.g. an .hwp
     * parser). When set, it is inlined into the indexing message verbatim and
     * takes precedence over server-side office extraction / web_fetch.
     */
    parsedContent?: string;
    /**
     * True for a RESUME pass: a previous indexing pass could not finish this (large)
     * file, so continue it - always via readFileContent paging, with a "continue"
     * message telling the agent to resume from where the saved records leave off.
     */
    continueIndexing?: boolean;
    /** The pass's client reference, passed to forwardRequest's `cref`: a pass whose ack was
     *  lost on the way is found by it in the queue listing and never sent twice. */
    cref?: string;
    /**
     * For an image-vision file (PDF), the 0-based PAGE the render window should start at.
     * The worker renders [renderFrom, renderFrom+RENDER_PAGES_PER_WINDOW) and injects them
     * as image blocks; the resume loop advances this by a window each pass.
     */
    renderFrom?: number;
    /**
     * One shared index for identical files: whether this FIRST pass may be linked to an
     * already indexed file with the same bytes (the worker then runs no AI for it).
     * Omitted: the project's `share_identical_files` setting decides (on unless the owner
     * turned it off). `false` never asks. Never sent on a continue pass.
     */
    shareIdentical?: boolean;
    /**
     * Index this file in a FIFO group of its own (backend 2026-11-27, FILE_GROUP_HEADER): the
     * user's other files then run beside it instead of one after another, a few at a time.
     * For files indexed from the Files page, a reindex or a cloud import. Leave it off for a
     * chat attachment: the chat turn sent after it waits in the user's indexing line, and
     * only reads the file's records once the passes ahead of it in that line are done.
     */
    fileGroup?: boolean;
};
declare function notifyAgentSaveAttachment(info: AttachmentSaveInfo): Promise<any>;
/**
 * A provider answer that arrives as its JSON TEXT, read as the document it is. The worker
 * stores the answer it writes itself (a linked copy's "Same content as ...", identical.ts
 * parseLinkedReply) as a JSON string, and a status read hands that body back unparsed, so
 * the live row read no text from it until a reload brought the server's response_text.
 * Anything else is handed back as it came.
 */
declare function providerDocument(response: any): any;
declare function extractClaudeText(response: any): string;
declare function extractOpenAIText(response: any): string;
declare function listClaudeModels(service: string, owner: string): Promise<any>;
declare function listOpenAIModels(service: string, owner: string): Promise<any>;
declare const BG_INDEXING_QUEUE_SUFFIX = "-bg";
/**
 * unique_id of the durable "indexing finished" marker record for a stored file.
 *
 * Written by the BACKEND (the polling worker calls the MCP server's
 * /internal/index-complete at the end of an auto_continue chain whose final
 * window reported no more content) and, for completions a client knows
 * deterministically (single-pass settle, client-chain completion token), by the
 * consumer's mintIndexDoneMarker hook — never by the model.
 * The marker record carries `reference: "src::<path>"`, so the reindex flow's
 * delete of the src:: record cascades to it and a re-run starts unmarked.
 *
 * Existence semantics: present = the whole file was read to the end. Absent =
 * unknown (still running, failed partway, indexed before this marker existed,
 * or a single-pass run minted before the client hook existed) - callers must
 * fall back to the live-queue probe (fetchLiveIndexingKeys) before reading
 * absence as anything.
 */
/** What the MCP's /internal/index-reset answered. */
type IndexResetResult = {
    path: string;
    /** The access group the old file record had, or null when there was none. */
    access_group: string | number | null;
    removed: number;
    missing: number;
    failed: number;
    decorations: number;
    ambiguous: number;
    ms?: number;
};
/**
 * Clear a file's index on the SERVER before a Reindex or an Overwrite (owner,
 * 2026-11-20): the MCP's /internal/index-reset removes the file record (and, through its
 * cascade, everything referencing it), the agent's decorated per-window ids and the
 * done::/run:: markers, in parallel, as the signed-in user. Reached through the host's
 * forwardRequest with "$ACCESS_TOKEN", which skapi fills in with the caller's own token,
 * so no client code ever holds it.
 *
 * Resolves to the server's answer, or null when the call could not be made or answered
 * something else (an older MCP without the route, a timeout): the caller then clears
 * the index itself, as it always did. Never rejects.
 */
declare function resetFileIndexOnServer(args: {
    service: string;
    owner?: string;
    storagePath: string;
}): Promise<IndexResetResult | null>;
/** Give a queued-reset file's run record back to the client (its indexing request was not sent). */
declare function releaseServerRunMint(service: string, storagePath: string): void;
/** Ask now, without waiting for it, so the answer is ready when a Reindex or Overwrite queues its
 *  reset. Asks nothing once a yes is known. Never rejects. */
declare function warmQueuedReset(service: string, owner?: string): void;
/**
 * Reindex WITHOUT WAITING for the cleanup (owner, 2026-11-22). Puts the MCP's /internal/index-reset
 * into the user's background indexing queue, the one the indexing request uses, and returns as soon
 * as skapi has queued it. A queue starts an item only after the one before it has answered, so the
 * reset is over before the file's first pass starts, and a closed page leaves nothing half cleared.
 *
 * The file record and the run record are made by the reset itself (`recreate`), after its deletes.
 * The caller must send the indexing request only after this resolves: the order the two reach the
 * queue is the order they run in.
 *
 * True when queued. False (never rejects) when it could not be: the caller clears the index itself.
 */
declare function queueFileIndexReset(args: {
    service: string;
    owner?: string;
    storagePath: string;
    /** The value notifyAgentSaveAttachment gets as info.userId: it names the queue. */
    userId: string;
    accessGroup?: UploadAccessGroup;
    meta?: {
        name?: string;
        mime?: string;
        size?: number;
    };
    run: {
        filename: string;
        started: number;
        platform: AiPlatformName;
    };
    /** The file is indexed in a FIFO group of its own (AttachmentSaveInfo.fileGroup): the reset must
     *  go to that same group, or it would no longer run ahead of the pass. */
    fileGroup?: boolean;
}): Promise<boolean>;
/**
 * The size and type of the copy IN STORAGE, off a HEAD of its download URL. A Reindex keeps the
 * stored file, so its record must describe that and not the file the user picked (same name,
 * possibly other bytes): the duplicate check compares the record's size with later uploads. Fields
 * the answer does not give are left out. Never rejects.
 */
declare function readStoredFileMeta(url: string): Promise<{
    size?: number;
    mime?: string;
}>;
declare function indexDoneUniqueId(storagePath: string): string;
/**
 * unique_id of the per-file indexing RUN record.
 *
 * One record per storage path, newest run wins (a reindex's delete-then-repost
 * of src:: cascade-deletes the old record first, exactly like done::). Minted
 * status='working' by the client the moment it enqueues a run's FIRST pass, and
 * closed (done/error/cancelled) by whichever side observes the ending: the
 * worker via the MCP internal routes for worker-driven chains, the client for
 * deterministic settles, cancels, and dispatch failures. It exists so chat rows
 * and files-page badges can answer "which runs exist and how did they end"
 * from ONE records query instead of scanning bg history.
 *
 * A 'working' record is a claim, not proof: a chain that dies without reaching
 * any error path leaves it dangling, so readers must treat a stale 'working'
 * (old `started`, no live-queue confirmation) as unknown, never as live.
 */
declare function runIndexUniqueId(storagePath: string): string;
type IndexRunStatus = 'working' | 'done' | 'error' | 'cancelled';
type IndexRunPatch = {
    status: IndexRunStatus;
    filename?: string;
    started?: number;
    finished?: number;
    error?: string;
    queue?: string;
    /** Chat that owns this run. A run:: record is keyed by storage path alone,
     *  but a chat is per (project, platform) — without this the Claude chat's
     *  runs surfaced as rows in the same project's ChatGPT chat, where their
     *  passes can never load and the queue probe can never see them. */
    platform?: AiPlatformName;
};
/**
 * Wrapper over the consumer's upsertIndexRunRecord hook. Never throws: a run record
 * must never be able to break the run itself. A missing hook or an unconfigured engine
 * is a no-op.
 *
 * The promise: with `report`, it rejects when the write failed (the hook threw or its
 * promise rejected), so a caller that retries (the settle lock) can see it; without
 * `report` it always resolves (fire and forget).
 */
declare function upsertIndexRunRecordSafe(service: string, storagePath: string, patch: IndexRunPatch, opts?: {
    report?: boolean;
}): Promise<void>;
/**
 * The request header that puts one file's indexing in a FIFO group of its own (backend
 * 2026-11-27, client_secret_key_request _file_group): the SHA-1 (hex) of the file's storage
 * path, the digest the worker names that file's group by. A header and not a body field, so
 * a backend that predates it forwards it to a provider that ignores it. Pass the same path
 * for every request of the file (the index reset queued ahead of it, too): requests of one
 * file keep their order in its group.
 */
declare const FILE_GROUP_HEADER = "x-bq-file-group";
declare function fileGroupHeader(groupKey: string): Record<string, string>;
/** SHA-1 of a string's UTF-8 bytes, as hex. Synchronous, the same in a browser and in Node. */
declare function sha1Hex(text: string): string;
/**
 * The one place the background-indexing queue name is spelled out. The backend
 * serialises requests sharing a queue name and runs different names in PARALLEL,
 * so every indexing pass AND the chat turn that must wait behind them have to
 * resolve to the identical string — see AttachmentSaveInfo.userId for what
 * happens when they do not.
 */
declare function bgIndexingQueueName(userId?: string, service?: string): string;
/**
 * True when a request belongs to the background-indexing queue.
 *
 * Accepts BOTH shapes this value arrives in: the bare queue name the client sends
 * ("<userId>-bg"), and the server qid that comes back on history/poll responses
 * ("<service>:<queue>|<seq>"). Testing the tail of the raw value only works for the
 * first: a qid ends in "|<seq>", so `endsWith('-bg')` is always false for it — which
 * silently meant history items were NEVER recognised as background tasks.
 */
declare function isBgIndexingQueue(queueName?: string): boolean;
type BgTaskEntry = {
    projectId: string;
    platform: AiPlatformName;
    id: string;
    filename: string;
    storagePath?: string;
    isReindex?: boolean;
    mime?: string;
    size?: number;
    status: 'running' | 'pending';
    poll: ((opts: {
        latency: number;
        notify?: boolean;
        onResponse?: (res: any, meta?: {
            executed?: number;
        }) => void;
    }) => Promise<any>) | undefined;
    /** How many CONTINUE passes have already run for this file (resume-across-passes). */
    resumePass?: number;
    /** The STAGED chat turn these files were attached to (ChatSession.stageOutgoingMessage).
     *  drainBgTaskQueue inserts this pass's bubble directly ABOVE that turn's bubble, so the
     *  collapsed row sits where the reader expects it — right before the message the files
     *  came with — from the moment it appears, instead of the turn being moved down past it
     *  once everything finishes. Absent for work with no chat turn behind it (the dbfile
     *  page, an attachment-only send, a worker-adopted pass), which appends as before. */
    stageId?: string;
    /** Settled from the 10-second queue check instead of its own poll (owner, 2026-11-20).
     *  Set by drainBgTaskQueue on every pass when the host has csrHistoryItemLookup, and on
     *  adoption for the worker's lanes. Polls on one queue run one at a time in skapi-js, so
     *  a pass that finished waited behind every pass ahead of it; see
     *  ChatSession._settleByListing. */
    byListing?: boolean;
    /** When this client first tracked the pass (ms). A pass missing from a listing taken
     *  BEFORE that proves nothing about it. */
    adoptedAt?: number;
    /** The identity this pass was dispatched or adopted under, pinned at that moment
     *  (reconciler plan, section 3 item 1). Its settle, its by-id reads and the next
     *  CONTINUE pass of a client-driven file use this, never the identity live at the
     *  time, which a project or platform switch has moved on. Filled by the engine the
     *  first time it sees the entry when a host pushed it without one. */
    identity?: ChatIdentity;
    /** The project owner, pinned with the identity (by-id reads are scoped by it). */
    owner?: string;
    /** History cache key of the chat this pass belongs to, pinned with the identity. */
    ownerKey?: string;
};
declare const INDEXING_COMPLETE_MARKER = "INDEXING_COMPLETE";
declare const EMPTY_INDEXING_REPLY = "Finished reading this file.";
/**
 * `queue` narrows the fetch to one processing chain; `status` narrows it to items
 * in one state. Passing both is how the client asks "is there still unresolved
 * work on the background-indexing queue?" without pulling a page of chat history
 * (see ChatSession._adoptWorkerIndexingPasses) — the server answers that from a
 * status-keyed index, so the reply carries only the live items, not the bodies of
 * everything already finished.
 */
declare function getChatHistory(params: {
    service?: string;
    owner?: string;
    platform: AiPlatformName;
    queue?: string;
    status?: 'pending' | 'running' | 'resolved' | 'failed';
    /** Exact-queue listing: without it the qid range is a PREFIX match, so
     *  queue "u1" also returns "u1-bg" rows. Requires the updated polling
     *  lambda; older backends ignore it (harmless, wider results). */
    queue_exact?: boolean;
    /** Label/marker STUBS instead of full bodies (see the polling lambda).
     *  Older backends ignore it and return full items. */
    compact?: boolean;
    /** Drop one queue's rows from an id-prefix listing — how the surface
     *  chat is fetched WITHOUT the bg-indexing queue while legacy items on
     *  odd queue names survive. Older backends ignore it. */
    queue_exclude?: string;
    /** "ids": the light listing (id, status, times, queue, cref; no bodies). skapi-js 2.7.0. */
    fields?: 'ids';
    /** Only rows newer than this request id. skapi-js 2.7.0. */
    after?: string;
    /** Transport options for a reconciler read (skapi-js 2.7.0): its deadline, an
     *  abort signal, and `fresh` (never join an identical listing in flight). */
    deadline?: number;
    signal?: any;
    fresh?: boolean;
}, fetchOptions: Record<string, any>): Promise<any>;
/** Full server-side id of one history item, for a csr-poll POINT LOOKUP (the
 *  single-item path returns the item WITH bodies — how an expanded row fetches
 *  the passes a compact listing stubbed out). Mirrors the id the SDK builds:
 *  `[METHOD]url#service:` + the item's own `stamp:entropy` id. */
declare function buildHistoryItemFullId(platform: AiPlatformName, service: string, itemId: string): string;

/**
 * History mapping (pure). Moved verbatim from the chatbox. The clear-horizon
 * timestamp and the "Indexing: …" display label are INJECTED (clearedAt param,
 * formatIndexingLabel callback) so the engine touches neither localStorage nor
 * view-specific display formatting. projectId is passed for link sanitization.
 */

declare function filterListByClearHorizon(list: any[], clearedAt: number): any[];
declare function normalizeTextContent(content: any): string;
declare function extractLastUserTextFromRequest(requestBody: any): string;
/** The last user text of a listed row: the compact stub's `request_text` when the
 *  listing was compact (the body never left the server), else read from the full
 *  request echo (a backend without compact stubs). */
declare function listedRequestText(item: any): string;
/** The two openings an indexing prompt can have. A bg-queue item that starts with
 *  neither is an ordinary chat that happened to be routed onto that queue. */
declare function isIndexingRequestText(userText: any): boolean;
type IndexingRequestRef = {
    name: string;
    path?: string;
    mime?: string;
    size?: number;
    /** A CONTINUE pass rather than the run's first. */
    continued: boolean;
};
/**
 * The file an indexing prompt is about, read back out of the prompt itself.
 *
 * The prompt is the only description of the pass that survives on the server, so
 * this is how BOTH a history rebuild and a worker-minted pass the client never
 * dispatched (ChatSession._adoptWorkerIndexingPasses) recover the file. Shared so
 * the two produce the same `_indexFile`, which is what makes them group together.
 */
declare function parseIndexingRequestText(userText: any): IndexingRequestRef | null;
/**
 * One bounded look at the background-indexing queue: which files still have a
 * pass pending or running? This is the same negative signal ChatSession's
 * display layer relies on - for a worker-driven (auto_continue) run, only the
 * queue can say the run is over, because the worker enqueues continuation
 * passes the client never dispatched.
 *
 * Returns the storage path of every live pass (its file name when an older prompt
 * lacks the storage-path line), plus `checked`: false when a
 * page came back full, in which case absence from `keys` proves nothing and
 * the caller must keep whatever state it already had.
 *
 * SCOPE: the probed queue is "<userId>-bg" - THIS user's dispatches only. A
 * chain launched by another collaborator or a widget end-user lives on their
 * queue and is invisible here, so "idle" must never be read as "nobody is
 * indexing this file", only as "this user's runs are over". The durable done::
 * marker (indexDoneUniqueId) is the cross-user signal.
 */
declare function fetchLiveIndexingKeys(params: {
    service: string;
    owner: string;
    platform: AiPlatformName;
    /** Same value the dispatch used - see bgIndexingQueueName. */
    userId?: string;
}, opts?: {
    /** Reuse a shared answer up to this old (default BG_PROBE_TTL_MS); 0 always asks. */
    maxAgeMs?: number;
}): Promise<{
    keys: Set<string>;
    checked: boolean;
    at: number;
    /** Of `keys`, the ones with a pass running now; the rest wait. */
    running: Set<string>;
    /** The running half came back whole, even when the waiting half was cut off. */
    runningChecked: boolean;
}>;
/** Test hook: drop split-fetch state (all keys, or one). */
declare function __resetSplitHistoryState(key?: string): void;
type SplitHistoryResult = {
    list: any[];
    endOfList: boolean;
    startKeyHistory: any[];
    /** True when this chat had never been walked in this session — the first
     *  paint. Consumers gate the "Loading indexing history" hint on it: a
     *  mid-walk tab return restarts the walk for cursor safety but must stay
     *  silent (flashing the hint on every return was the reported bug). */
    firstLoad?: boolean;
    /** Present only when `deferBg` was requested AND bg work remains: resolves
     *  with the stub batch fetched in the background (the per-key lock is held
     *  until it settles, so no other history call can interleave). The caller
     *  merges the batch by timestamp — the same path older pages use. */
    bgPending?: Promise<{
        list: any[];
        endOfList: boolean;
    }>;
};
declare function getSplitChatHistory(params: {
    service: string;
    owner: string;
    platform: AiPlatformName;
    userId?: string;
    /**
     * Scope the SURFACE fetch to this chat's own queue instead of "everything
     * that is not the bg queue".
     *
     * Set for an ANONYMOUS visitor, and only for one. The backend identifies an
     * unauthenticated caller as `ip + "(" + user_agent + ")"`, and the default
     * surface fetch (queue_exclude, no queue) is scoped by exactly that string
     * server side - so two anonymous visitors behind one NAT on the same browser
     * build read each other's transcript, which is the thing per-device history
     * exists to prevent. Reading the device's own queue instead scopes it by a
     * value the client controls and the other device does not share.
     *
     * NOT used for a signed-in caller. Their turns are already scoped by their
     * `sub`, and queue_exact would additionally hide any history sent under a
     * different queue name than the current userId (an older fallback, a
     * pre-rename row), which queue_exclude still returns.
     *
     * The queue name is unguessable but NOT secret: it travels on every request
     * and queue listings are not user-scoped server side. Anonymous transcripts
     * are non-confidential by construction.
     */
    scopeSurfaceToQueue?: boolean;
    /**
     * CHATS ONLY (owner, 2026-11-21): fetch the conversation and NOT the background
     * indexing queue. A file's indexing passes are listed from its own pass records when
     * its row is opened (ChatSession.loadRunPasses), and its row comes from the run::
     * record, so the history pager never walks the indexing queue: reaching the first
     * chat message is the end of history.
     */
    skipBg?: boolean;
}, fetchOptions: Record<string, any>, 
/** Test seam: replaces getChatHistory. Not for production callers. */
_fetchImpl?: typeof getChatHistory): Promise<SplitHistoryResult>;
/**
 * THE chat key. Every cache, every ownership stamp and every "is this turn for
 * the chat on screen?" comparison is built here and nowhere else.
 *
 * It used to be written out by hand in four places. When a third segment was
 * added for the chat identity - a browser can hold an anonymous conversation and
 * a signed-in one on the SAME project, and the two must not share a cache - only
 * one of those four was updated. The rest kept producing the two-segment form,
 * so `key !== getHistoryCacheKey()` became permanently true: every send was
 * treated as belonging to another project, the optimistic bubble and the
 * "Thinking..." placeholder were never pushed, and nothing appeared until the
 * server history caught up. One function, so a twin cannot drift again.
 */
declare function chatCacheKey(projectId: string | undefined, platform: string | undefined, userId?: string): string;
/**
 * The INDEXING scope key: project + platform, deliberately WITHOUT the identity.
 *
 * Claiming, stopping and cancelling a file's indexing are scoped per project and
 * platform because a storage path is project-relative and one ChatSession serves
 * every project. They are NOT per user: an anonymous visitor cannot upload or
 * index at all, so there is no second identity to separate, and folding the
 * identity in here would only have to be threaded through BgTaskEntry to no end.
 *
 * Kept separate from chatCacheKey ON PURPOSE. These two were the same string
 * once, which is exactly how adding a segment to one silently broke the other.
 */
declare function indexScopeKey(projectId: string | undefined, platform: string | undefined): string;
/**
 * Is this bubble part of a send the server has not confirmed yet? The user's message then
 * shows as dots and its reply bubble not at all. Any sign that the send is over (a server
 * id, a cancel, "Not sent", an error, an answer arriving) shows the text: a message must
 * never be left as dots by a flag nobody took off.
 */
declare function isTurnSubmitting(msg: ChatMessage | null | undefined): boolean;
type MapHistoryOptions = {
    clearedAt: number;
    projectId: string;
    /** Chat identity, so the `_ownerKey` stamp matches chatCacheKey(). */
    userId?: string;
    /** View-side display formatter for "Indexing:/Reindexing: …" bubbles. */
    formatIndexingLabel: (name: string, mime?: string, size?: number | null, storagePath?: string, reindex?: boolean, continued?: boolean) => string;
};
declare function mapHistoryListToMessages(list: any[], platform: AiPlatformName, opts: MapHistoryOptions): {
    messages: any[];
    runningItemIds: string[];
    streamPendingItemIds: string[];
};
/**
 * Let a LOCAL copy of a turn survive a page whose copy of it is
 * AUTHORITATIVE-BUT-EMPTY. Mutates `incoming`; returns true when it took anything.
 *
 * THE FAILURE THIS PREVENTS. A streamed turn's row goes 'resolved' the moment the
 * relay finishes, and its answer reaches the row only when csr-finalize stores it,
 * one poll interval plus a round trip later. A first-page history refetch landing
 * inside that window maps the row to a `_streamPending` bubble with no content, and
 * the merge, which believes the server, throws away the local bubble holding the
 * answer the reader is looking at. The window opens on EVERY streamed turn, and a
 * refetch fires from visibilitychange, so it is not a corner case.
 *
 * The rule is the same one the recovery reads: an UNKNOWN answer never overwrites a
 * KNOWN one. Where the local copy is still live (pending, or being painted into),
 * its live-ness is adopted too: without it the merge would hand back a settled
 * bubble the painter can no longer find (_liveTargetIndex wants isPending or
 * _streaming) and that _turnAlreadyRendered would then read as already answered, so
 * the settle would drop the real answer on the floor.
 */
declare function adoptLocalAnswerIntoPage(incoming: ChatMessage, local: ChatMessage): boolean;
/**
 * Keep the LIVE TEXT of a turn the page still shows as running. Mutates `incoming`;
 * true when it took anything.
 *
 * A running row maps to an empty "Thinking..." placeholder (the row has no body
 * yet), so a first-page refetch landing while an answer streams replaced the bubble
 * the reader was watching with an empty one. The painter only paints when the text
 * GROWS past what it already painted, so the bubble then sat on "Thinking..." until
 * a larger chunk arrived and jumped back, or, with every chunk already delivered,
 * stayed blank until the settle retyped the whole answer. The local copy is the same
 * turn (same server id), so its text and its live state come across; the settle
 * still replaces the text with the authoritative answer.
 */
declare function adoptLiveTextIntoRunningRow(incoming: ChatMessage, local: ChatMessage): boolean;
interface RescueDecisionContext {
    /** Is this `_serverItemId` in the page that was just fetched? */
    hasServerId: (id: string) => boolean;
    /**
     * The fetched page already shows a non-background pending assistant.
     *
     * Only meaningful for a bubble with NO server id, where it is the sole
     * available answer to "is this turn already represented?". For a bubble that
     * HAS one, hasServerId answers exactly the same question exactly, and applying
     * this on top of it would drop an in-flight turn whose server copy simply is
     * not in the page that was fetched.
     */
    pageHasPendingAssistant: boolean;
    /** state.sending: an immediate send is in flight for this chat. */
    sending: boolean;
    /** The bubble directly after this one in the local list. */
    next?: ChatMessage | null;
    /** The chat this fetch is FOR. A bubble stamped for another must not cross. */
    loadKey?: string;
}
declare function shouldRescueInFlightMessage(m: ChatMessage, ctx: RescueDecisionContext): boolean;

/**
 * Hold the reader's place in the message list.
 *
 * A chat box mutates constantly WITHOUT the reader asking for it: an older page
 * prepends, a poll resolves, an indexing row splices in or changes label, a link
 * chip goes grey, an image preview finishes decoding, the "Fetching history..."
 * bar appears and disappears. Every one of those changes the height of something
 * that may sit ABOVE the viewport, and the browser answers by keeping scrollTop,
 * which slides the sentence the reader was on out from under them.
 *
 * THE ONE RULE: nothing here stores a position to be applied later. Every method
 * acts at the moment it is called, against the box as it is at that moment, and
 * is finished when it returns.
 *
 * That rule is the whole design, and it was learned the hard way. An earlier
 * version of this module also had a "park the place they left, put them back when
 * they return" half — parked/parkedStuck/returning/returnBudget/sawFrozen, a
 * frozen mode, a retry budget. Every one of those was a stored instruction that
 * some later event would carry out, and the reader's experience of a stored
 * instruction is that the chat throws them somewhere for no reason they can see:
 * they came back from another app, tapped the composer, the on-screen keyboard
 * fired a resize, the resize triggered a fetch, the fetch settled, and the settle
 * dutifully executed an instruction recorded before they ever left. Compensating
 * at the moment of the change needs no such instruction, and a return then needs
 * no handling at all, because nothing moved the reader in the first place.
 *
 * Two shapes, both immediate:
 *
 *   preserve(fn) / capture() + restore(a)
 *       A mutation you can bracket. Measures immediately before and immediately
 *       after, so it is exact even when the mutation tears the list down.
 *
 *   remember() + hold()
 *       A layout change you CANNOT bracket: an image decoding, a font arriving, a
 *       re-parse from a promise. remember() runs from the view's scroll handler,
 *       so the anchor is always the reader's own last position.
 *
 * An opened indexing row (openRow) is a place, not an instruction: it stands in for
 * the anchor row above and is dropped by the same staleness check.
 *
 * hold() is not an exception to the rule, and the staleness check is why. A height
 * change above the viewport does NOT change scrollTop; the browser preserves it,
 * which is precisely why the content appears to jump. So the remembered anchor is
 * valid exactly while `box.scrollTop` still equals the value it was captured at,
 * i.e. while nothing at all has moved the box. The instant that stops being true
 * it is re-measured, never replayed. hold() can therefore only ever undo a height
 * change that just happened, and can never carry out an old intention.
 *
 * Two more consequences worth stating, because both were once done the other way:
 *
 *   NO FREEZE. Compensation runs whether or not the tab is visible. Layout and
 *   getBoundingClientRect are live in a hidden tab; only painting and rAF stop.
 *   Suspending compensation while hidden is what created the need to restore
 *   something afterwards.
 *
 *   A CLAMP IS ACCEPTED. If the content below the reader shrank, their line is
 *   genuinely unreachable and the browser truncates the correction. Retrying that
 *   later is how a correction turns into an ambush.
 *
 * DOM-free like the rest of the engine: the element shapes below are structural,
 * so real DOM nodes satisfy them while this file imports nothing from lib.dom.
 */
interface AnchorRect {
    top: number;
}
interface AnchorRowEl {
    getAttribute(name: string): string | null;
    getBoundingClientRect(): AnchorRect;
    offsetHeight: number;
    parentNode: unknown;
}
/** Anything inside the list that resizes on its own schedule. See absorb(). */
interface AnchorGrowableEl {
    getBoundingClientRect(): AnchorRect;
    offsetHeight: number;
}
interface AnchorBoxEl {
    children: ArrayLike<AnchorRowEl>;
    getBoundingClientRect(): AnchorRect;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
}
interface RowAnchor {
    /** data-row-key of the anchored row, or null when nothing was anchorable. */
    key: string | null;
    /** Offset of that row from the top of the viewport. Negative above the fold. */
    top: number;
    /** data-row-pos, present only on rows that can RELOCATE (see below). */
    pos: string | null;
    /** scrollTop at capture time. The staleness check, and the raw fallback. */
    scrollTop: number;
    /**
     * scrollHeight at capture time. How much the list GREW is the best available
     * answer when the anchored row itself cannot be found again, and the bound on
     * how far a correction can legitimately be.
     */
    scrollHeight: number;
    /**
     * The anchored element itself. A view that patches in place (Vue) keeps the
     * same node across an update, so restore is one rect read instead of a scan;
     * a view that rebuilds the list (the widget) drops it and falls back to the
     * key. Never trusted without re-checking that it is still in the box.
     */
    el: AnchorRowEl | null;
    /**
     * The next few anchorable rows below the primary, each with its own offset.
     *
     * The primary row does not always survive: a refresh can drop it, a collapsed
     * indexing row can be re-identified, an expanded group can fold. Without a
     * fallback the only thing left is lost(), which guesses from the list's total
     * growth — and total growth includes everything added BELOW the reader, so a
     * merge that lands rows on both sides of them over-pays. A second row that is
     * still there beats any guess, and collecting them costs nothing: capture is
     * already walking these rows.
     */
    alts?: Array<{
        key: string;
        top: number;
        pos: string | null;
        el: AnchorRowEl;
    }>;
    /** Taken by capture(true): restore() puts it back for a reader at the bottom too. */
    reading?: boolean;
}
interface ScrollAnchorOptions {
    /** The scrolling message box, or null when it is not mounted. */
    getBox: () => AnchorBoxEl | null;
    /**
     * The reader is pinned to the bottom. There the bottom IS the anchor and the
     * scrollToBottom* paths own the position, so every method here no-ops.
     */
    isStuck: () => boolean;
    /**
     * Fall back to the raw scrollTop when the anchored row cannot be found again.
     *
     * For a view that REBUILDS the list (the widget's renderMessages), detaching
     * every child collapses scrollHeight and the browser clamps scrollTop to 0,
     * so the raw offset is strictly better than the clamp it would otherwise be
     * left with. For a view that patches in place (Vue) the browser has already
     * kept a sane position and re-imposing a stale offset is worse than nothing.
     */
    rawFallback?: boolean;
}
interface ScrollAnchor {
    /**
     * Measure the reader's current place. Null while pinned to the bottom.
     *
     * `reading`: for a change that puts many rows BETWEEN the ones on screen (the indexing
     * rows arriving). Holding the row at the top edge then pushes the rest of the screen
     * away, so the message that fills most of the screen is held instead; at the bottom,
     * the newest message. Null when the bottom itself is the place (no message on screen
     * there): the host pins it as usual.
     */
    capture: (reading?: boolean) => RowAnchor | null;
    /** Put a captured place back. Safe to call with null. */
    restore: (anchor: RowAnchor | null) => void;
    /** capture -> mutate -> restore, for a mutation you can bracket. */
    preserve: <T>(mutate: () => T) => T;
    /** Record the reader's place. Call from the box's scroll handler. */
    remember: () => void;
    /** Put the remembered place back, if it is still the reader's own. */
    hold: () => void;
    /** Pin to the bottom, instantly, recording the write. The ONLY way to pin. */
    pinBottom: () => void;
    /** Absorb one element's own resize. See below. */
    absorb: (el: AnchorGrowableEl | null | undefined) => void;
    /**
     * The reader opened an indexing row. Call BEFORE the list changes. From here on
     * the row itself is the reader's place, and its steps are scrolled into view as
     * they arrive, until the reader scrolls, closes it or sends a message.
     *
     * `atEnd`: the row is the newest thing in the chat, still working, and the reader
     * is at the bottom. Then the bottom is followed, so each new step is seen. Any
     * other row is read from its first line, and the host must release its own
     * bottom pin (isStuck) first.
     *
     * `wasStuck`: the reader was at the bottom, for closeRow to say so.
     */
    openRow: (groupKey: string, atEnd: boolean, wasStuck: boolean) => void;
    /** The reader closed a row. True: they were at the bottom when they opened it and
     *  have not scrolled since, so the host should pin the bottom again. */
    closeRow: (groupKey: string) => boolean;
    /** The box is where an opened row put it, so a scroll event is not the reader's. */
    followsRow: () => boolean;
    /** Drop the remembered place (chat switch, unmount). */
    forget: () => void;
}
declare function createScrollAnchor(options: ScrollAnchorOptions): ScrollAnchor;

/**
 * Keep older history REACHABLE by paging until the message box actually gains
 * something to scroll to.
 *
 * Older history is paged in by one trigger only: the user scrolling to the top
 * of the message box. That trigger has two ways to die, and collapsed indexing
 * rows cause both:
 *
 *   1. The box never scrolls. A file's every indexing pass (the first plus every
 *      CONTINUE pass, request AND response bubble each) folds into ONE row, so a
 *      full history page — twenty-plus messages — can render as a single line.
 *      Content shorter than the viewport fires no scroll event, so page 2 is
 *      never requested and any conversation the user had before that upload is
 *      permanently out of reach.
 *   2. The fetched page adds no height. A page that is entirely the same file's
 *      earlier passes joins the collapsed row already on screen and renders
 *      nothing new. The user, sitting at scrollTop 0, scrolls up again — and
 *      because the position never changed, no further scroll event fires.
 *
 * Both are the same shape: fetch, re-measure, and keep going until the user
 * genuinely gained reachable content, history ran out, or the pager stopped
 * advancing. `isSatisfied` is what differs between the two (can the box scroll
 * at all / did it grow), so the loop below takes it as a predicate.
 *
 * DOM-free like the rest of the engine — the caller supplies the measurement and
 * awaits its own render before measuring, so agent.vue and the widget run the
 * identical loop over their own pagers.
 */
/** Overflow (px) that counts as "the user can scroll here". Comfortably more
 *  than the 60px top threshold that triggers the next page, so a filled box has
 *  real room to scroll rather than sitting one pixel from the trigger. */
declare const HISTORY_FILL_SLACK_PX = 64;
/** Pages one fill pass will request before giving up. Reached only by a chat
 *  whose history really is dozens of pages of one file's indexing passes; the
 *  cap exists so a pager that stops advancing can never spin forever. */
declare const MAX_HISTORY_FILL_PAGES = 24;
type FillHistoryViewportOptions = {
    /** The user has reachable content and paging can stop. Called AFTER the
     *  caller's own render has settled (nextTick / rAF), since only the caller
     *  knows when its view has painted — hence the allowance for a promise. */
    isSatisfied: () => boolean | Promise<boolean>;
    /** All history is loaded — nothing left to page in. */
    isEndOfList: () => boolean;
    /** A history request is already in flight. Waited out, not treated as a stop
     *  condition: a background first-page refresh (the queue-detect tick fires one
     *  every couple of seconds while a file is indexing) would otherwise swallow
     *  the user's scroll-up entirely, and scrolling up again from scrollTop 0
     *  produces no second event to retry with. */
    isLoading: () => boolean;
    /** Messages currently loaded. Used to detect a page that added nothing, which
     *  means the pager is not advancing and looping would never terminate. */
    messageCount: () => number;
    /** Fetch ONE older page (the caller's own fetchMore path, scroll-restore and
     *  all). Return `false` when the request was NOT issued (the caller's own
     *  single-flight guard swallowed it) so the loop retries instead of reading
     *  the unchanged message count as an exhausted pager. Anything else, including
     *  undefined, means it was attempted. */
    fetchOlder: () => Promise<boolean | void | any>;
    /** The chat this fill was started for is gone (project switched, view
     *  unmounted, gate token bumped). Checked between pages so a stale fill can
     *  never keep paging another chat's history. */
    isStale?: () => boolean;
    maxPages?: number;
};
/**
 * Page older history until `isSatisfied`, until history runs out, or until the
 * pager stops advancing. Never throws: a failed page ends the fill, and the
 * user's own scrolling remains the fallback trigger.
 */
declare function fillHistoryViewport(opts: FillHistoryViewportOptions): Promise<void>;
/**
 * One fill loop per view, with predicates COMBINED rather than dropped.
 *
 * Fills come from several places at once — a first page finishing, a window
 * resize, a row being collapsed, and the user's own scroll to the top — and a
 * plain "one at a time, drop the rest" guard picks the wrong winner: a resize
 * fill (satisfied the moment the box can scroll at all) would swallow the user's
 * scroll-up (which needs content specifically ABOVE them), and the scroll-up
 * cannot be retried, because a reader parked at scrollTop 0 produces no further
 * scroll event. Dropping the guard entirely is no better: every frame of a
 * window drag would start its own 24-page loop.
 *
 * So a request that arrives mid-loop ANDs its predicate into the running one:
 * the loop then keeps paging until EVERY caller is satisfied. Predicates that
 * come true are dropped as it goes, so the cost stays flat.
 */
declare function createHistoryFiller(base: Omit<FillHistoryViewportOptions, 'isSatisfied'> & {
    /** Fired when the loop starts FETCHING and when it stops, and only on a real
     *  change.
     *
     *  This — not the caller's own per-request `isLoading` — is what "older
     *  history is still coming in" means to a view. A fill is many pages, and
     *  `isLoading` drops to false between every one of them, so anything
     *  rendered off it flickers once per page for the whole loop. A collapsed
     *  indexing row whose run begins above the loaded window renders exactly
     *  that ("still loading this run" vs a status it cannot know yet), which is
     *  why the loop has to publish its own span.
     *
     *  Fetching, NOT requested. Most fills fetch nothing: they are fired on every
     *  window resize, every row a user collapses, and every first-page load, and
     *  the overwhelmingly common outcome is `isSatisfied` returning true on the
     *  first look. Announcing at request time published a true/false pair for
     *  each of those, and the widget's own satisfied-check spans two animation
     *  frames — long enough for the browser to PAINT the intermediate state. Every
     *  collapsed row strobed through "loading" on every resize tick. So the span
     *  opens at the first actual page request, which is also the first moment the
     *  claim is true. */
    onRunningChange?: (running: boolean) => void;
}): {
    fill: (isSatisfied: () => boolean | Promise<boolean>) => Promise<void>;
    isRunning: () => boolean;
};

/**
 * ChatSession — framework-agnostic stateful chat orchestration.
 *
 * Ported verbatim from the bunnyquery widget's in-place state machine (which was
 * itself ported from agent.vue), with three mechanical substitutions:
 *   CS.<field>        -> this.state.<field>
 *   renderMessages()  -> this.host.notify()
 *   S.<x> / skapi     -> this.host.getIdentity().<x> / this.host.cancelRequest / refreshSession
 *   scroll/refresh    -> this.host.scrollToBottom(IfSticky) / refreshMessageBubble
 * Module-level singletons (bgTaskQueue, aiChatHistoryCache, pendingAgentRequests,
 * cancelledServerIds, historyItemPolls) become instance fields. The provider
 * request builders are reached through the engine (which already has the skapi
 * transport + poll injected via configureChatEngine), so cancel/poll behavior is
 * preserved.
 *
 * The view (per consumer) keeps: rendering, markdown PARSE, DOM refs + scroll
 * measurement, attachment chips, and the auth/account shell. It drives the
 * session via the public methods and re-renders in host.notify().
 */

/** A live poll registered in ChatSession.historyItemPolls. */
type PollHandle = {
    /** 'bg' = background indexing, pausable. 'fg' = a reply the user is waiting on. */
    kind: 'fg' | 'bg';
    /** Absent on an older skapi-js that cannot stop an attached poll. */
    stop?: () => void;
};
/** Where an item stands, by the server's account. Only ever moves forward. */
type OpenItemState = 'queued' | 'running' | 'terminal';
/**
 * An item this page follows (a chat turn or an indexing pass), with the identity it
 * belongs to PINNED at the moment it was added: the dispatch ack, a history page that
 * showed it running or waiting, or a background entry the drain adopted. Every settle,
 * read and follow-up of the item uses this identity, never the one live at the time,
 * which a project, platform or account switch has moved on.
 */
type OpenItem = {
    /** History cache key (chatCacheKey) of the chat the item belongs to. */
    ownerKey: string;
    projectId: string;
    owner: string;
    platform: AiPlatformName;
    /** The server queue it runs on, when known. */
    queue?: string;
    kind: 'chat' | 'indexing';
    state: OpenItemState;
    /** Wall clock when this page started following it: "did the reader watch it live". */
    addedAt: number;
    /** The send's client reference, when known (reconciler plan, section 3 item 9). */
    cref?: string;
    /** An anonymous visitor's item: its row is keyed by the network it was sent from, so
     *  "missing" reads as "no longer reachable from this network". */
    anonymous?: boolean;
    /** performance.now() of the last look that read this item's status. 0 = never. */
    lastConfirmed: number;
    /** The status the last read gave (pending, running, resolved, ...). */
    lastStatus?: string;
    /** The row streams its answer (batch status `stream`). */
    stream?: boolean;
    /** When the worker began executing it (a running read's `executed`): the start of the
     *  pass's duration when an older skapi-js's look, not a poll, settles it. */
    executedAt?: number;
    /** A look saw it terminal while a live poll or stream still held it: the next look
     *  reads it itself if that reader has not settled it by then. */
    terminalSeen?: boolean;
    /** The user id of the identity it was sent under (ChatIdentity.userId), pinned when it
     *  was added. A row is readable only by the caller who made it, so while another
     *  identity is signed in (signed out, another account) the item is left alone: not
     *  read, not settled, never marked "no longer available" (see _recReadable). */
    uid?: string;
    /** Envelope reads that answered body_unavailable (stored, not loadable now), and when
     *  the last one was. See _recBodyUnavailable. */
    unavail?: number;
    unavailAt?: number;
    /** A worker-driven indexing pass read as failed without the worker's `retried` mark:
     *  when that was (performance.now()). Read once more before the failure is shown, as
     *  the worker writes the mark only after it queued the window again (plan 3.8). */
    failedPending?: number;
    /** That second read is due (a complete queue look came, or the wait ran out). */
    failedRecheck?: boolean;
    /** A chat turn sent by this page (dispatchAgentRequest): sends it once more when the
     *  answer a look reads is an expired sign-in (the dispatch poll's one resend). Used once. */
    resend?: (body: any) => void;
    /** The send's turn context (dispatchAgentRequest), settled when a look applies its answer. */
    turn?: ChatTurnContext;
};
/** What trackOpenItem takes: the identity, plus the state the caller saw. */
type OpenItemInit = {
    ownerKey?: string;
    projectId?: string;
    owner?: string;
    platform?: string;
    queue?: string;
    kind?: 'chat' | 'indexing';
    state?: 'queued' | 'running';
    cref?: string;
    anonymous?: boolean;
    /** The identity's user id it was sent under; the live identity's when left out. */
    uid?: string;
};
/** What a caller of applyTerminal / onPollFailure knows about the item. Every field
 *  is optional: the pinned identity of an open item fills the gaps, the live identity
 *  only after that. */
type TerminalContext = {
    ownerKey?: string;
    projectId?: string;
    platform?: string;
    owner?: string;
    queue?: string;
    /** Write the text at once, never typed out. */
    instant?: boolean;
    /** A corrected answer for a turn already settled (a stream read back in full after
     *  an incomplete live parse): replaces the settled text instead of being refused. */
    correction?: boolean;
};
/** Who a page watches the background indexing queue of (see ChatSession.watchIndexQueue). */
type IndexQueueIdentity = {
    projectId: string;
    owner: string;
    platform: AiPlatformName;
    /** The user the queue is named after (the same value the dispatch used). */
    userId?: string;
};
/** A page that shows indexing state from the queue (the dashboard's files page). */
type IndexQueueWatchOptions = {
    /** Read live on every look: null while the page cannot ask (no platform, no key). */
    identity: () => IndexQueueIdentity | null;
    /** The page needs a second look soon (a green waiting for its confirmation). */
    wantsConfirm?: () => boolean;
    /** The page follows runs of its own that the queue cannot show (run:: 'working'
     *  records of other users): recheckRuns is called every FILE_RUN_RECHECK_MS while
     *  this says so and the tab is visible. */
    runsOpen?: () => boolean;
    recheckRuns?: () => void;
};
/** What watchIndexQueue hands back. */
type IndexQueueWatchHandle = {
    /** Stop watching (the page unmounts). */
    stop(): void;
    /** A fresh read unless the last one is younger than `maxAgeMs` (default 0). Resolves
     *  once the look that reads it is over (the snapshot is then in state.indexQueues). */
    refresh(maxAgeMs?: number): Promise<void>;
    /** Something the page waits on changed (wantsConfirm, runsOpen): the chain runs. */
    ensure(): void;
};
/** What a send whose row the server never showed says. */
declare var NOT_SENT_TEXT: string;
/** What a chat turn whose row is gone says ("missing" on a strongly consistent read). */
declare var REQUEST_GONE_TEXT: string;
/** The same for an anonymous visitor, whose rows are keyed by the network they were sent from. */
declare var REQUEST_UNREACHABLE_TEXT: string;
/**
 * The prefix of a still-arriving answer that is safe to render as markdown.
 *
 * Four cuts, each taking the earliest position that could still change meaning:
 *   1. an UNCLOSED ``` fence (odd number of markers) - everything from its opener;
 *   2. an UNCLOSED inline link on the last line - `[label` with no `]`, or
 *      `[label](url` with no `)`, from its `[`;
 *   3. a trailing bare url or `src::` token, from its first character, because a
 *      link is minted from whatever is there and a growing url means a chip whose
 *      href changes on every paint;
 *   4. an unclosed inline-code span on the last line (odd backtick count).
 *
 * Deliberately NOT covered: emphasis markers, half-written table rows and list
 * bullets. Those degrade to a flicker of STYLING, which self-corrects on the next
 * paint; the four above degrade to a wrong link, a wrong chip, or prose shown where
 * a fence was meant, none of which the reader can tell from the real thing.
 */
declare function liveSafePrefix(text: string): string;
/**
 * Where the typewriter should START revealing `fullText`, given what a live stream
 * has already painted into the bubble.
 *
 * The point is that the settle must not replay an answer the reader has already
 * watched arrive: the authoritative text REPLACES the live text (it is the only
 * source of truth), but the characters the two agree on are already on screen and
 * retyping them from zero is the one thing that would make streaming look worse
 * than not streaming.
 *
 * `regions` are the typewriter's own atomic regions. A resume index landing inside
 * one is pushed FORWARD to its end rather than back to its start: forward reveals
 * the link or fence whole, which is the policy those regions exist to enforce, and
 * backward would make the bubble shrink at the exact moment the answer settles.
 *
 * LEADING WHITESPACE IS NORMALISED FIRST, and that is not a nicety. The two strings
 * come from two places that disagree about it by design: the painter writes the
 * parser's `text` UNTRIMMED (currentText says why: trimming a render feed would
 * remove a leading newline and then hand it back when the next delta lands), while
 * every settle path trims, exactly as it trims a buffered answer. And the extractor
 * joins text blocks with '\n', so a model that opens an empty text block before its
 * first tool call, which Claude routinely does, produces a painted answer starting
 * with a newline the authoritative one does not have. Compared raw, the two agree on
 * NOTHING (their first characters differ), the resume index is 0, and the reader
 * watches the entire answer they just read be retyped from zero. Which is the one
 * thing streaming was supposed to stop happening.
 */
declare function typewriterResumeIndex(painted: string, fullText: string, regions: Array<{
    start: number;
    end: number;
}>): number;
/**
 * THE KEEP POLICY, in one place, for every path that can reach csr-finalize.
 *
 * WHY IT IS A FUNCTION AND NOT A LINE IN EACH CALLER. Finalizing does two things in
 * one call: it stores what you hand it as the row's permanent answer, and it
 * DELETES the chunks it was assembled from. Chunks are the only copy of a streamed
 * answer until that call, and there is no way to release them without also storing
 * something, so "may this be kept?" is the single decision that separates a
 * recoverable turn from a permanently truncated one. It was answered in two places
 * that then disagreed: the live settle refused to finalize a failed or cancelled
 * turn (its partial text is the only copy there is, and both ways of releasing it
 * cost something real), while the recovery path computed the same question from
 * parse completeness ALONE - so recovering a failed row finalized it and released
 * exactly the chunks the live policy exists to keep. Two halves of one fix, pulling
 * opposite ways. One predicate, consulted by both, is the fix for that.
 *
 * The three terms, and what each of them is protecting:
 *
 *   THE ROW'S OWN STATUS wins over anything the bytes say. 'failed' means the
 *   destination's account of the turn is the error, not the text that arrived
 *   before it; 'cancelled' means the user's Stop said to discard the half answer,
 *   so writing it into history as the kept version resurrects exactly what the stop
 *   was for; 'stopped' is a poll that was ended, which says nothing about the turn
 *   at all. Pass undefined when the status is genuinely not known (the caller is
 *   looking only at bytes); pass the status whenever there is one, because a caller
 *   that omits a status it HAS is asking the wrong question.
 *
 *   `errored` covers the same refusal expressed by the bytes rather than by the
 *   row: an `error` frame, a response.failed, a terminal Response with an error
 *   payload. See sse.ts's answerComplete for why a terminal event is not the same
 *   claim as a finished answer.
 *
 *   `answerComplete` (NOT `complete`) is the completeness half. A degraded chunk
 *   read - the poller degrades to "no chunks this tick, more=true" on any transient
 *   chunk-table error, and caps one read at 500k characters - hands a settle a
 *   stream that stopped mid-answer while the ROW settles 'resolved' on top of it,
 *   because the row's status describes the destination's request and not our read
 *   of it. Anything short of a finished answer leaves the chunks exactly where they
 *   are, which is what they are for: the turn stays re-readable through
 *   forwardRequestStream and a later load recovers it in full.
 *
 *   A turn the provider ended with an ERROR before writing a word is kept: the error
 *   is all it holds, so storing it loses nothing, and left unstored it was read back
 *   on every visit and shown as an answer "not saved with the conversation". One
 *   that wrote part of an answer first is still never kept.
 *
 *   `unframed` is the one exception to needing a terminal event, and it is not a
 *   loophole: bytes that were never SSE carry no events at all and none is ever
 *   coming, so there it IS the row's status that says the response finished - which
 *   is why this is only ever reached with a 'resolved' row or with no status to
 *   contradict it.
 *
 * Exported so the two clients cannot answer it a third way.
 */
declare function mayKeepStreamedAnswer(snap: any, rowStatus?: string | null): boolean;
/**
 * WHAT A VIEW SHOULD DRAW FOR A TURN WHOSE ANSWER IS STILL IN THE CHUNK STORE.
 *
 * One predicate, on the barrel, because the alternative is each client deciding
 * for itself when a spinner is honest - and the two clients have forked on
 * smaller things than this. Returns:
 *
 *   ''         not this state at all. Either the bubble is not marked, or it HAS
 *              content (the merge adopted a local answer onto it, or a recovery
 *              wrote a truncated one in), in which case there is text to render
 *              and the recovery, if any, is a background correction the reader
 *              does not need to be told about.
 *   'active'   a chunk read is in flight or queued. Draw the loader: this is the
 *              only phase in which something really is coming.
 *   'failed'   the last read failed. Draw the failure and an ask-again control.
 *   'idle'     marked, and nothing is fetching it. Draw an ask-for-it control.
 *
 * THE FAILURE THIS EXISTS TO STOP. A read that was stopped, or that failed, leaves
 * the marker on deliberately (it is the only thing keeping the answer reachable)
 * with no attempt behind it. That used to take the same branch as a live pending
 * turn, so such a bubble spun forever with nothing driving it and no way for the
 * reader to resolve it - while the answer sat in the chunk table the whole time,
 * one recoverStreamedAnswer() call away.
 *
 * A bubble with no `_serverItemId` returns '' on purpose: there is no id to hand
 * recoverStreamedAnswer, so an affordance would be a button that cannot work.
 * Unreachable today (the mapper only ever marks a row it has an id for), stated so
 * that it stays unreachable rather than becoming a dead control.
 */
declare function streamRecoveryPhase(msg: any): '' | 'active' | 'failed' | 'idle';
/**
 * The words for the two phases a reader has to act on. Here rather than in each
 * client for the same reason as the phase itself: two clients wording the same
 * state differently is how one of them ends up saying something untrue.
 *
 * Neither string claims the answer is lost. It is not: the row is unfinalized, so
 * the chunks are retained until somebody finalizes them, and that is exactly why
 * asking again is worth offering.
 */
declare function streamRecoveryLabels(phase: string): {
    note: string;
    action: string;
};
/**
 * The identity a streamed turn was DISPATCHED under, pinned by the caller.
 *
 * Same reason _callProviderFor takes projectId/owner explicitly: a turn can be
 * acked after the user has moved to another project or platform, and a live
 * getIdentity() read at that moment describes where the user is now, not where the
 * turn came from. Every field optional so a caller can pin what it knows and let
 * the rest fall back to the live read.
 */
type StreamDispatchContext = {
    platform?: string;
    projectId?: string;
    owner?: string;
    /** History cache key (chatCacheKey) of the chat the turn belongs to. */
    ownerKey?: string;
};

/** The message of the error an attachment upload rejects with when the user cancelled it. */
declare var UPLOAD_CANCELLED_MESSAGE: string;
/** True for the rejection of an attachment upload the user cancelled (cancelAttachmentUpload). */
declare function isUploadCancelledError(err: any): boolean;
declare class ChatSession {
    host: ChatHost;
    state: ChatState;
    bgTaskQueue: BgTaskEntry[];
    cancelledServerIds: Set<string>;
    /** Files whose indexing the user stopped, keyed exactly as buildChatDisplayList
     *  keys a group (storage path, else filename). Cancelling one pass is not
     *  enough on its own: the client dispatches CONTINUE passes for paged files, so
     *  without this the next pass is enqueued the moment the cancelled one settles.
     *  Cleared when a FIRST pass for the same file is queued again (a re-upload or a
     *  Reindex from the file manager), so stopping a file never poisons it. */
    cancelledIndexKeys: Set<string>;
    pendingAgentRequests: Record<string, Promise<any>>;
    aiChatHistoryCache: Record<string, {
        messages: ChatMessage[];
        endOfList: boolean;
        startKeyHistory: string[];
    }>;
    historyItemPolls: Map<string, PollHandle>;
    /** Non-empty while polling is paused; keyed by reason so overlapping causes
     * (view detached AND tab hidden) do not resume each other prematurely. */
    private _pauseReasons;
    private _resuming;
    private _lidSeq;
    private _stageSeq;
    /** How many attachment-upload batches are running. uploadingAttachments is a
     *  single flag but batches overlap (the composer stays live, so the user can
     *  send a second one while the first uploads), and a nested finish must not
     *  clear the flag out from under the batch still running. */
    private _uploadBatches;
    /** Indexing requests whose ack has not come back yet. Until it does the item
     *  is not on the server's queue, so awaitIndexingDrained cannot see it — and
     *  would read the gap between "pass N settled" and "pass N+1 accepted" as the
     *  file being finished. */
    private _indexDispatchesInFlight;
    /** Live awaitIndexingDrained waiters, one callback each. A nudge only pulls that
     *  waiter's NEXT look forward; it can never make one conclude anything, so a
     *  wrong nudge costs one pair of requests and the look reports busy. Overlapping
     *  waiters are normal — the composer stays live, so a second send can be
     *  uploading while the first waits. */
    private _drainNudges;
    /** Stages whose upload/dispatch chain is still running in THIS page. Lives and
     *  dies with those chains, so it is what tells a staged bubble restored from the
     *  history cache whether anything is still working on it (see
     *  settleDeadStagedMessages). Today the cache dies with the page too and every
     *  restored stage is live; this stays correct if that ever changes. */
    private _liveStages;
    /** Answers whose "Wrong answer?" was already sent, by server id (else local id),
     *  so a history refetch that rebuilds the bubble does not offer it again. */
    private _wrongReported;
    /** Files the SERVER currently has unresolved indexing work for, by the same key
     *  a collapsed row uses (storage path, else filename), and whether we have asked
     *  even once for this chat.
     *
     *  This is the only thing that can tell a WORKER-driven run (a PDF's page loop, a
     *  windowed read) that it is over. Those chains are advanced inside the worker off
     *  the renderer's page count; the client sees passes appear and settle and can
     *  never tell "between passes" from "finished" by looking at them. Asking the
     *  queue is how it finds out. Until it has asked, `checked` is false and the view
     *  says "still working", which is the honest reading of not knowing — and the one
     *  that does not repeat the bug where a row claimed "Indexed" mid-run. */
    /** The chat the live-index snapshot (state.liveIndexKeys) was taken for, so a
     *  project switch drops it. */
    private _liveIndexKey;
    /** The last read of the whole indexing queue, see _readWholeIndexQueue. */
    private _wholeIndexQueue;
    /** When the snapshot was last published (wall clock ms), so a caller that needs
     *  a CURRENT answer can tell whether to re-ask. 0 = never. */
    private _liveIndexAt;
    /** Files this client has an index dispatch in flight for, by scoped path ->
     *  wall clock. See claimIndexRun. */
    private _indexClaims;
    /** bgTaskQueue by the SAME scoped path the claims use -> how many entries
     *  name that file. Derived from the array, never written to directly: see
     *  _bgQueueIndex for when it is rebuilt and why that is exact. */
    private _bgQueueByFile;
    /** What _bgQueueByFile was built from: the array itself, its length and its
     *  first and last entries. Equal stamp = equal contents (see _bgQueueIndex). */
    private _bgQueueStamp;
    /** How many times the index was rebuilt. Diagnostics and tests only: a
     *  3,000-file batch should build it a few thousand times at most (once per
     *  push or settle), never once per claim. */
    _bgQueueIndexRebuilds: number;
    constructor(host: ChatHost);
    /** What the display layer needs to decide whether a run is finished. `keys` holds
     *  every file the server still has indexing work for; `checked` is false until the
     *  first answer for this chat, and false means "we do not know yet". */
    private _firstIndexLookAt;
    getLiveIndexState(): {
        keys: {
            [fileKey: string]: boolean;
        };
        checked: boolean;
        running: {
            [fileKey: string]: boolean;
        };
        runningChecked: boolean;
        settled: {
            [fileKey: string]: boolean;
        };
        confirmed: boolean;
    };
    /** Passes that were on a row when the user stopped it, so the display layer can
     *  still tell that this run was stopped once the stop has left no other trace.
     *  See cancelIndexingGroup, which fills it, and buildChatDisplayList, which is
     *  the only reader. */
    getStoppedIndexIds(): {
        [serverItemId: string]: boolean;
    };
    /**
     * Is this file ALREADY being indexed by this client?
     *
     * One live run per file, and the reason is what a second one looks like: the
     * conversation grows a SECOND collapsed row for the same file (a run is opened
     * by every FIRST pass, so two of them are two rows), the same document is read
     * twice at full provider cost, and the two chains fight over the same records —
     * the delete-then-repost that starts run 2 wipes what run 1 has saved so far.
     *
     * Asked of this client's own live work, so it cannot be wrong in the dangerous
     * direction: a queued/running pass keeps its bgTaskQueue entry until its bubble
     * settles, and a settled run answers false, which is what a genuine later
     * re-index needs.
     *
     * The retry that made this necessary: a chip whose INDEX request failed is
     * handed back to the composer to be retried on the next send, and an index
     * request can fail from the client's side (a lost ack, an expired token on the
     * response) while the server has already queued the pass. The retry then indexes
     * a file that was never not being indexed.
     */
    hasLiveIndexRun(storagePath?: string): boolean;
    /** Storage paths are project-relative, and one ChatSession serves every
     *  project, so a claim has to be scoped the way a stop is (_indexKeyOf). */
    private _indexClaimKey;
    /**
     * bgTaskQueue as a map: scoped path (indexScopeKey(projectId, platform) +
     * '|' + storagePath, the key the claims and the stops use) -> entries.
     *
     * The array stays the source of truth because the engine does not own every
     * write to it: both hosts hand in their own array (the dashboard a Vue
     * reactive one it pushes to from the Files page and splices from its
     * fallback poller), and tests push to it directly. So the map is DERIVED, and
     * rebuilt when a cheap stamp says the array changed: its identity, its length,
     * its first and its last entry.
     *
     * Why that stamp is exact for this array: every write to bgTaskQueue is either
     * a push of a NEW entry object or a splice that removes one (nothing inserts
     * in the middle, replaces in place or re-pushes a removed entry). Under those
     * two operations, same length plus same last entry means the same contents:
     * a push changes the last entry unless that same push is removed again, and a
     * removal changes the length unless a push restores it, which changes the
     * last entry. The first entry is in the stamp as margin. A rebuild is one
     * pass over the array, paid once per change instead of once per claim.
     */
    private _bgQueueIndex;
    /**
     * Take this file's indexing slot, or report that someone already has it.
     *
     * The check-and-CLAIM is what makes it safe against a second caller arriving
     * mid-flight: the claim is written SYNCHRONOUSLY, before the first await, so a
     * concurrent caller sees it even though no request has completed and no queue
     * has admitted anything. Ask-then-dispatch could not do that — every source it
     * consults only learns about a dispatch after the ack.
     *
     * Returns true when the caller owns the slot and should dispatch. A caller that
     * then fails to dispatch MUST releaseIndexRun, or the file waits out the claim
     * (a few minutes) before it can be retried.
     */
    claimIndexRun(storagePath?: string): Promise<boolean>;
    /** The run that was sent when this slot was taken has ended since, by the file's own record. */
    private _claimEnded;
    /**
     * The slot of a file whose stored bytes were just REPLACED. A run under way reads the old ones,
     * so "already being indexed" is no reason to leave it: this waits for that run to end, then takes
     * the slot. False when `cancelled` says so meanwhile, or when it lasts longer than a run does.
     */
    claimOverwrittenIndexRun(storagePath: string, cancelled?: () => boolean): Promise<boolean>;
    /**
     * Is this file in the indexing queue, past the page the snapshot holds? (owner,
     * 2026-12-25: repeated Reindex requests of a file that is still queued are one.)
     *
     * The file's own run:: record is asked first (host.readFileRun): a file with no run, or
     * one that ended, costs that one read, so a bulk upload of new files does not page the
     * queue. 'error' is not an ending here: a send whose answer was lost is written down as
     * failed although the server may have queued it. Only then is the whole queue read.
     */
    private _queuedBeyondSnapshot;
    /** Every file in the indexing queue: storage path -> request ids. Shared by the claims of
     *  a batch for as long as a snapshot is. Pending first, THEN running: a file only moves
     *  that way, so one that starts between the two reads is in the second. */
    private _readWholeIndexQueue;
    /** Give the slot back — the dispatch failed, or was abandoned. */
    releaseIndexRun(storagePath?: string): void;
    /**
     * Index files that are ALREADY STORED again, without uploading anything: the
     * Reindex answer of the "already uploaded" report, offered for the members a send
     * skipped as duplicates (att.duplicates, see uploadSingleAttachment). The same
     * steps the Files page's Reindex takes: claim the file (one already being indexed
     * is left alone), keep its access group (host.readFileAccessGroup, read before the
     * delete), clear the old index, re-create the file record, queue the first pass.
     * Each file appears in the chat as a "Reindexing" row. Never rejects; resolves to
     * the number of files queued.
     */
    reindexStoredFiles(list: Array<{
        storagePath: string;
        name?: string;
        size?: number;
        mime?: string;
    }>): Promise<number>;
    /**
     * ONE SHARED INDEX FOR IDENTICAL FILES: the linked copies that lose their original when
     * `removed` files (or every file under `folders`) go away, per original, oldest first
     * (identical.ts copiesToPromote). Read through host.findLinkedCopies, fresh, and it has
     * to be read BEFORE the delete or reset: those remove nothing from the copies' markers,
     * but a later sweep could no longer tell whose copies they were once a new original
     * exists. Never rejects; [] without the hook or on any failure.
     */
    collectLinkedCopies(removed: string[], folders?: string[]): Promise<{
        original: string;
        copies: string[];
    }[]>;
    /**
     * Send the copies of a removed or overwritten original again (owner decision
     * 2026-11-26): each list's oldest copy first, so its first pass claims the content and
     * is indexed for real (one AI run), then the others, which link to it with no AI call.
     * The share flag rides on every first pass while the project's switch is on (requests.ts
     * notifyAgentSaveAttachment). Through reindexStoredFiles, so each copy keeps its access
     * group and shows as a "Reindexing" row. Resolves to the number of files queued.
     */
    promoteLinkedCopies(plan: {
        original: string;
        copies: string[];
    }[]): Promise<number>;
    /**
     * The same question, asked of the SERVER when this page cannot answer it.
     *
     * hasLiveIndexRun only knows what this page did. That is not enough for the
     * case duplicates actually come from: the first run was started before a
     * reload, or in another tab, or its bubble has since been paged out of the
     * loaded window — and then the retry finds nothing locally and starts a second
     * run of a file that is still being indexed. The queue is the one place that
     * knows, and it is already asked for exactly this list.
     *
     * Only a POSITIVE answer is used. Absence proves nothing here (the query is
     * capped, and `liveIndexChecked` records that), so an unanswerable question
     * falls back to dispatching — the cost of a wrong "no" is the duplicate this
     * exists to prevent, and the cost of a wrong "yes" is a file that never gets
     * indexed at all. Only one of those is recoverable by the user.
     */
    isIndexRunLive(storagePath?: string): Promise<boolean>;
    /** Re-ask the queue which files are still being indexed, unless the answer we
     *  have is younger than `maxAgeMs`. Shared by every caller that needs a current
     *  one; the display layer's own refresh path is the adopt ladder. */
    private _refreshLiveIndexKeys;
    /**
     * Replace the live-index snapshot from a queue query's raw items.
     *
     * Whole-snapshot, never incremental: the query returns everything unresolved on
     * the queue, so a file MISSING from it is precisely the fact we are after. Merging
     * would make a finished file impossible to observe.
     */
    private _recordLiveIndexKeys;
    /** Forget the snapshot: it describes ONE chat's queue, and the answer for the
     *  project the user just switched to is unknown until it is asked for again. */
    private _resetLiveIndexKeys;
    /**
     * Ask the queue what is still indexing, once, for the chat that is on screen.
     *
     * Seeds the snapshot on a history load. Without it a reloaded chat has no way to
     * learn that a run it can see is over: the adopt ladder that normally answers this
     * only fires when a pass SETTLES, and after a reload there is no pass left to
     * settle — so every finished worker-driven row would spin forever.
     *
     * Best-effort: a failure leaves `checked` false, which reads as "still working"
     * rather than as a false all-clear.
     *
     * Delegates to the adopt ladder rather than asking once. A single empty look is
     * exactly what that ladder exists to distrust — the worker writes pass N+1 a few
     * milliseconds AFTER flipping pass N to resolved, so a query landing in that gap
     * sees an empty queue for a chain that is very much alive. One look would turn
     * that into a confident "Indexed" with a green check, on the one scenario this
     * whole feature is for, and nothing would ever re-ask: the ladder is normally
     * triggered by a pass SETTLING, and after a reload there is no pass left to
     * settle. The ladder re-asks at 0/2s/6s, records each answer, and as a bonus
     * adopts and polls any live pass it finds, which makes the row genuinely active
     * instead of merely unconfirmed.
     */
    refreshLiveIndexState(): void;
    /** Forget what we know about which files are indexing — but ONLY when the
     *  snapshot was taken for a different chat than the one on screen now. For a
     *  consumer whose history loading is its own fork and so never reaches
     *  loadHistory's reset — a snapshot describes ONE chat's queue, and carrying it
     *  into another project would let a row there claim to be finished on someone
     *  else's evidence.
     *
     *  Conditional for the same reason loadHistory's own reset is (the
     *  `loadKey !== _liveIndexKey` gate): the view calls this on every mount, and
     *  an unconditional wipe turned every re-entry to the chat into a grey
     *  "Checking status:" sweep across rows whose state was already known. A
     *  RE-entry keeps showing the last answer (green/yellow) while the first-page
     *  refresh re-asks quietly; only a genuine project/platform switch starts from
     *  "not known yet". Claiming `_liveIndexKey` here (before any answer) is the
     *  same fudge loadHistory makes: it marks WHOSE chat the empty snapshot is
     *  for, so repeated calls do not re-wipe, and _recordLiveIndexKeys re-claims
     *  it when the real answer lands. */
    resetLiveIndexState(): void;
    /** Wrap an indexing-request dispatch so awaitIndexingDrained counts it as
     *  live work from the moment it is sent, not from the moment it is acked. */
    trackIndexDispatch<T>(p: Promise<T>): Promise<T>;
    /**
     * Something just happened that plausibly ENDED indexing work, so let any waiting
     * turn look now instead of sitting out the rest of its busy interval.
     *
     * A nudge changes only WHEN a look happens, never what it concludes: the two
     * agreeing idle looks, the confirm gap between them, "a failed look counts as
     * busy" and the minimum wait are all untouched. That is why it is safe to fire
     * from places that are merely good guesses.
     *
     * Fired from end-of-chain points ONLY: the adopt ladder giving up, a resume
     * declining to continue, a pass failing. Not from every settling pass (one nudge
     * per pass per file for the whole run), and not from an indexing request being
     * accepted — see the note in trackIndexDispatch for why that one is actively
     * harmful rather than merely wasteful.
     */
    private _nudgeIndexingDrain;
    /**
     * Register a live poll so (a) a remount dedupes against it instead of stacking a
     * SECOND poll on the same item, and (b) pausePolling can stop it.
     *
     * `stop` comes from the SDK and may be absent on an older skapi-js, in which case the
     * poll simply cannot be stopped and is left running — see pausePolling.
     *
     * (This block documents _trackPoll, further down. The two methods below sit between it
     * and its subject.)
     */
    /**
     * Foreground poll with an early-probe race.
     *
     * skapi's poll() is a bare setInterval(fn, latency) with NO check at t=0, so the earliest a
     * reply can be observed is one full POLL_INTERVAL (3s) after dispatch. For a long generation
     * that granularity is free. For a SHORT one it is nearly pure dead time: a greeting that the
     * provider finishes in 1s still waits until the 3s tick, which measured as a large share of a
     * 5s "yo" round trip.
     *
     * So keep the 3s interval as the steady state, and additionally point-look-up the item a few
     * times early, on a widening schedule. Whichever answers first wins and the other is stopped.
     * The probe uses the csrHistoryItemLookup hook both clients already implement; without it this
     * degrades to exactly the old behaviour.
     *
     * FOREGROUND ONLY. Background indexing polls keep the flat cadence: nobody is watching them,
     * and they are the ones bounded by MAX_CONCURRENT_BG_POLLS, so adding probes there would spend
     * the request budget the cap exists to protect.
     */
    attachForegroundPoll(source: any, itemId: string, opts?: any, ctx?: StreamDispatchContext): any;
    private _fgPollWithEarlyProbe;
    private _trackPoll;
    /** Background polls currently attached, for the MAX_CONCURRENT_BG_POLLS budget.
     *  Counts the registry rather than a separate tally so it cannot drift: every
     *  attach goes through _trackPoll and every detach deletes the entry. Note an
     *  entry left behind by pausePolling on an older skapi-js (no stop handle)
     *  still counts, which is correct — that poll really is still running. */
    private _countBgPolls;
    /** Live streams by server item id. One per in-flight streamed turn. */
    private liveStreams;
    /** When skapi recorded a turn's response as having finished arriving, by server
     *  item id. Read off the terminal envelope of a STREAMED turn (the only settle
     *  that carries it, see _settleLiveStream) and used as the answer bubble's time
     *  in place of this browser's clock. Entries are never removed: a settle reaches
     *  here twice (the poll's onResponse, then the promise), and the value for an id
     *  cannot change. */
    private _respondedAt;
    private _noteRespondedAt;
    /** The time a live answer bubble is stamped with: when skapi received the
     *  response, if the settle told us, else now. "Now" is what every bubble got
     *  before, and it is still right for a buffered turn, whose settle hands back the
     *  destination's body and nothing of skapi's; a history load then replaces it
     *  with the server's value. */
    private _replyStampFor;
    /**
     * Open (or re-open) the live stream for `itemId`, or null when this poll must
     * not carry one.
     *
     * Re-entrant on purpose: an auth-refresh retry re-dispatches the SAME turn under
     * a NEW id, and a re-attach after a tab return replays an existing id from seq 0.
     * Either way the bytes about to arrive are a whole stream, so an existing entry
     * is discarded and a fresh parser takes its place - feeding a replay into the old
     * parser would concatenate the answer with itself.
     *
     * `ctx` IS THE TURN'S OWN IDENTITY, and every caller that has one passes it.
     * This used to read the LIVE getIdentity(), which is a bug of exactly the kind
     * _callProviderFor documents and threads its own parameters to avoid: the user
     * hits Send, then switches project or platform inside the ack round trip, and the
     * stream that opens for the OLD turn is stamped with the NEW identity. What that
     * costs is not cosmetic - `platform` picks which url csr-finalize is addressed
     * with and which extractor reads the assembled body, `projectId`/`owner` scope
     * the finalize itself, and `ownerKey` decides which chat the answer is painted
     * into. Get them from the live read at the wrong moment and the turn is finalized
     * against the wrong service (so its answer is never stored), parsed with the
     * wrong provider's extractor, or painted into a conversation it does not belong
     * to. The live read stays only as the fallback for a caller with nothing pinned.
     */
    private _beginLiveStream;
    /** What a stopped reader had written of a turn that still runs, by item id. */
    private _keptLiveText?;
    private _keptTextOf;
    /** What was written so far of a turn that still runs, whether its reader is attached or
     *  was just stopped. '' for a settled turn, and for a chat other than `ownerKey`. */
    private _liveTextOf;
    /** The chunk sink handed to skapi's poll. Raw relayed text, in order, never parsed
     *  here: the parser owns the grammar and this owns the pacing. */
    private _feedLiveStream;
    /**
     * Write the safe prefix of the answer so far into the turn's bubble.
     *
     * notify() is spent EXACTLY ONCE per turn, on the first paint, because that is a
     * state change the per-bubble refresh cannot express: the bubble stops being a
     * "Thinking..." spinner and becomes text. Every paint after it goes through
     * refreshMessageBubble, which is what keeps a growing answer from rebuilding the
     * whole display list once a second.
     */
    private _paintLiveStream;
    /** The bubble a live stream paints into: the turn's pending assistant placeholder,
     *  found by server item id. Not by _localId, deliberately - a history refetch
     *  replaces the local copy with the server's, and only the id survives that. */
    private _liveTargetIndex;
    /** Hand the host its optional observation update. Guarded: this runs on the paint
     *  path, and a throwing hook must not cost the user the rest of their answer. */
    private _reportLiveStream;
    /** Stop painting and (when the turn really ended) assemble the body. `finished`
     *  is false for a stream being discarded rather than settled: a retry replacing
     *  it, or a stop, neither of which has an answer to assemble. */
    private _closeLiveStream;
    /**
     * Settle a streamed turn: end the parse, decide the body the rest of the session
     * will read, and release the chunks.
     *
     * The substitution is one-directional and never a merge. A response that is a
     * real stored body (a buffered turn, or a streamed one somebody already
     * finalized) is returned untouched, because that is the destination's own answer
     * and the stream is not entitled to overwrite it. Only a STATUS ENVELOPE - the
     * shape a streamed row settles as, having stored nothing - is replaced, and then
     * by the assembled body, which every caller downstream reads with the same
     * extractor it uses for a buffered reply. Idempotent, because it is reached both
     * through the poll's onResponse and through the promise it resolves.
     */
    private _settleLiveStream;
    /**
     * May this parse be STORED as the turn's permanent answer?
     *
     * THE FAILURE THIS PREVENTS. Finalizing does two things at once: it stores what
     * you give it as the row's result, and it DELETES the chunks it was assembled
     * from. So finalizing a truncated parse is not a cosmetic loss, it is the
     * permanent one: the truncation becomes the stored answer and the only copy of
     * the missing part is deleted in the same call. And a truncated parse is a shape
     * this repo has already paid for - a degraded chunk read (the poller degrades to
     * "no chunks this tick, more=true" on any transient chunk-table error, and caps
     * a long answer at 500k characters per response) can hand the settle a stream
     * that stopped mid-answer. The row can settle 'resolved' on top of that, because
     * the ROW's status describes the destination's request, not the client's read of
     * it.
     *
     * THE POLICY ITSELF IS mayKeepStreamedAnswer (top of this file), shared with the
     * recovery path so the two cannot drift apart again - they did, and the drift was
     * silent: the live settle refused a failed turn while the recovery finalized one.
     * What is local to this method is only the two things the free function cannot
     * know: that there is an assembled body at all, and that this call site is
     * reached only on a row that settled 'resolved' (the caller returns before it
     * otherwise), which is the status it therefore states.
     *
     * The test the policy applies is deliberately NOT `complete`: a terminal event
     * arrived and the answer finished are two claims, and an `error` frame satisfies
     * the first while truncating the second. See sse.ts's answerComplete.
     */
    private _mayFinalize;
    /**
     * Store the assembled body as the version history keeps, which is also what
     * releases this request's chunks.
     *
     * The ASSEMBLED BODY and not the extracted text, because the row is read back by
     * mapHistoryListToMessages through extractClaudeText / extractOpenAIText: storing
     * the provider's own document is what makes a streamed turn indistinguishable
     * from a buffered one on the next load, with no branch anywhere in the mapper.
     *
     * BEST EFFORT, and loudly so: the answer is already on screen and already in the
     * history cache by the time this fires. A failure costs the chunks (they stay,
     * and the turn stays re-readable) and a row that reads back empty, never the
     * user's answer in front of them.
     *
     * WHAT IS DELIBERATELY NEVER FINALIZED, because finalize is also the only way to
     * release chunks and it is tempting to reach for it as a cleanup:
     *
     *   - an INCOMPLETE parse (see _mayFinalize). Storing a truncation makes it
     *     permanent AND deletes the part that was missing from it. A stream killed by
     *     an `error` frame is one of these however terminal it looks: the frame ends
     *     the stream, so `complete` is true, while the text is only what arrived
     *     before the error. That is why the gate reads answerComplete.
     *   - a FAILED turn that wrote part of an answer (one that wrote nothing keeps its
     *     error, see mayKeepStreamedAnswer). Its chunks hold the part of the answer that did arrive,
     *     which is the only copy of that text there is, and the two ways to release
     *     them both cost something real: storing the partial makes a truncated answer
     *     the turn's permanent history AND masks the failure on read (csr-poll hands
     *     back a finalized body before it ever looks at the row's error, so the turn
     *     would read back as a clean short answer), while storing the error throws
     *     the partial away outright. Keeping them costs storage on rows that produced
     *     bytes and then failed, which is rare - a failure before the first byte (a
     *     wrong API key, the common case) has no chunks to keep - and the poller
     *     hands those chunks back alongside the error on every later read, so nothing
     *     is stranded, only retained. Retention is the honest trade here; deletion is
     *     not reversible.
     *   - a CANCELLED turn, for the same reason plus one: the user's Stop means the
     *     half answer is to be discarded, so writing it into history as the kept
     *     version would resurrect exactly what the stop was for.
     */
    private _finalizeStreamedTurn;
    /** Painted-but-unsettled live text on a bubble, for the typewriter to resume from.
     *  A pending assistant placeholder is created with content '' by every path that
     *  makes one, so non-empty content on one can only have been painted here. */
    private _paintedTextAt;
    private _streamRecovery?;
    /** The recovery bookkeeping, created on first touch.
     *
     *  LAZY, not constructor-initialised, and for a concrete reason: ChatSession is
     *  also built with Object.create(ChatSession.prototype) by the engine's own test
     *  harnesses, which drive one method against a hand-built state rather than a
     *  whole session. A field only the constructor creates is undefined there, and
     *  the method that reaches for it throws, turning a test of the settle into a
     *  crash about bookkeeping. */
    private _rec;
    /** Remember a turn that ended in the provider's error (see _streamRecovery.found). */
    private _noteReadOutcome;
    /**
     * Put this session's fetching state onto the turn's bubble, so a view can tell a
     * loader that means something from one that means nothing.
     *
     * ONLY EVER ONTO A STILL-MARKED BUBBLE. Once `_streamPending` is off the turn has
     * an answer (or was proven to have none) and this says nothing about it; writing
     * it there would leave a stale 'active' on a settled bubble forever.
     *
     * host.notify() is what redraws the widget, whose renderer is imperative. It is a
     * no-op in agent.vue, whose state is a Vue reactive() - the property write above
     * is what redraws there. Both are covered by doing both, and neither is a
     * substitute for the other.
     */
    private _markRecoveryPhase;
    /**
     * Let LOCAL answers survive a freshly-mapped page whose copies of them are
     * authoritative-but-empty. Call with the page BEFORE it replaces or merges into
     * state.messages; mutates the page's bubbles in place.
     *
     * The adoption itself is history.ts's adoptLocalAnswerIntoPage (shared, so the
     * clients' own mappers cannot fork it). What lives here is the one thing the
     * pure function cannot know: whether the local text is the WHOLE answer. Text
     * left by a stream that ended without a terminal event is not, so that bubble
     * keeps its marker and gets read back even though it has content - otherwise a
     * truncated answer would adopt itself over the row and never be corrected.
     */
    private _adoptLocalAnswers;
    /**
     * This session's fetching state for one turn, from the bookkeeping rather than
     * from any bubble. A queued entry counts as 'active': it is committed to be read,
     * serially, and the reader has no way to tell "being read" from "next in line"
     * apart from the wait.
     */
    private _recoveryPhaseFor;
    /**
     * PUBLIC DELEGATE, for a client that maps and merges its own history page.
     *
     * agent.vue keeps a forked mapper and a forked first-page merge (its mount path
     * runs them, while resumePolling routes through loadHistory below), so both
     * paths are live for the SAME row inside one component. Adoption is part of the
     * merge contract, not an optional extra: without it that fork erases a streamed
     * answer off the screen on every turn, which is the whole of MAJOR 3.
     *
     * Exposed rather than reimplemented because the rule needs the session's own
     * `incomplete` set, which the pure helper (history.ts adoptLocalAnswerIntoPage)
     * cannot see. A client that reached for the helper alone would adopt a TRUNCATED
     * answer over the row and clear the marker that would have gone back for the
     * rest - a fork that reads as correct and loses text.
     *
     * Call it exactly where loadHistory does: on the freshly mapped page, after
     * applyHydratedBodies and BEFORE the page replaces or merges into state.messages.
     */
    adoptLocalAnswers(mapped: ChatMessage[], loadKey?: string): void;
    /**
     * Queue the on-screen turns whose answer is only in the chunk store, newest
     * first, and start draining. Never blocks and never throws.
     *
     * `ownerKey` is the chat the queue entries belong to, snapshotted by the caller:
     * a recovery that lands after the user has moved on writes into that chat's
     * cache, never into whatever list is on screen by then.
     */
    private _scheduleStreamRecovery;
    /**
     * PUBLIC DELEGATE, the other half of what a forked history path needs.
     *
     * Same reason as adoptLocalAnswers: agent.vue's mount path never calls
     * loadHistory, so without this its pages would MARK unfinalized streamed turns
     * and then never read them back - CRITICAL 1 left unfixed on the client's
     * primary path, with the marker making it look handled.
     *
     * Takes the load's SNAPSHOTTED identity rather than reading it live, and that is
     * the reason this exists instead of the caller looping over recoverStreamedAnswer:
     * that one reads getIdentity() at call time (right, for an on-demand affordance
     * the user just clicked), which after a project switch racing the load would
     * finalize the turn against the project they switched TO. Call it AFTER the page
     * is rendered and the loading flags are cleared - it must never hold up the
     * conversation it belongs to.
     */
    scheduleStreamRecovery(ownerKey: string, platform: AiPlatformName, projectId: string, owner: string): void;
    /** Serial drain of the recovery queue. Each entry is one full chunk read. */
    private _drainStreamRecovery;
    /**
     * Read one unfinalized streamed turn back out of the chunk store and put its
     * answer where the turn's answer belongs.
     *
     * Public because the cap above is deliberately small: a host that wants to offer
     * "load the rest" on an older recoverable turn calls this with its
     * `_serverItemId`, and gets the same path the automatic recovery uses. Safe to
     * call for an id that turns out not to be recoverable, and safe to call twice -
     * a second call while the first is still in flight is a no-op.
     *
     * THIS IS THE USER ASKING, and that is why it passes `manual`. The automatic
     * recovery refuses a row it has already tried, so that a re-render, or the
     * history load that every visibilitychange fires, cannot loop on the same
     * chunks. A click is neither of those: it is one bounded request that a person
     * asked for, and applying the loop guard to it made the affordance a button that
     * silently did nothing for exactly the rows most likely to have it - every row
     * an earlier read touched and could not settle.
     */
    recoverStreamedAnswer(itemId: string): Promise<void>;
    private _readBackStreamedTurn;
    /**
     * Write a recovered answer into the turn's bubble (or into the owning chat's
     * cache when the reader has moved on), then store it as the version history
     * keeps.
     *
     * FINALIZING IS WHAT MAKES THIS RUN ONCE. It copies the answer onto the row and
     * releases the chunks, so the next load reads an ordinary turn and no recovery is
     * scheduled for it ever again, by anyone, in any tab. `store` is the caller's
     * decision and carries two gates at once: mayKeepStreamedAnswer, the SAME keep
     * policy the live settle applies (an incomplete, errored or failed read is shown
     * but never stored, because storing it would make the truncation permanent and
     * delete the part that was missing), and whether the body is new at all (one
     * that came off the row is already stored).
     */
    private _applyRecoveredAnswer;
    /**
     * Take the "answer is elsewhere" marker off a turn once it is settled one way or
     * the other. `drop` removes an assistant bubble that turned out to have no answer
     * at all, which restores exactly the list the mapper used to produce for such a
     * row (none), rather than leaving a permanently empty bubble behind.
     *
     * ONLY EVER CALLED FOR A TURN THAT WAS ACTUALLY READ. The marker is the one thing
     * that keeps an unrecovered answer reachable, so it comes off only on the strength
     * of an answer (the recovery wrote one) or of a read that came back empty. A read
     * that FAILED, or one that was STOPPED, knows neither, and taking the marker off
     * on either of those is how a bubble ends up empty forever with its answer still
     * in the chunk table. `drop` is likewise never passed for a bubble that HAS
     * content: an empty row is an empty turn, a failed read is not.
     */
    private _clearStreamPendingMark;
    /**
     * Stop and forget one item's poll. Used after a cancel: the row is either gone
     * (cancelled while queued) or flagged cancelled (cancelled while running), so
     * asking about it again only burns requests. Safe when no poll is attached, and
     * safe on an older skapi-js with no stop handle (the entry is then LEFT in the
     * map so a later drain cannot stack a second, unstoppable poll on the id).
     */
    private _stopPoll;
    /** True while any pause reason is active. */
    isPollingPaused(): boolean;
    /**
     * Stop BACKGROUND polling until resumePolling. Foreground polls (a reply the user is
     * waiting on) keep running deliberately: their results must still land in the history
     * cache so resumePendingRequest can render them on return, otherwise a user who sends
     * a message then navigates away comes back to a permanently stuck "Thinking...".
     *
     * Server-side work is untouched; this only stops asking about it. That is safe for
     * document indexing because the worker drives that loop itself.
     */
    pausePolling(reason: string): void;
    /**
     * Lift a pause reason WITHOUT running the reconcile. For a caller that is about to
     * reload history anyway (a view remounting), letting resumePolling also reconcile
     * would race that load and can double-attach.
     */
    clearPauseReason(reason: string): void;
    /**
     * Clear a pause reason and, once none remain, re-attach polling and reconcile.
     * Deliberately does NOT touch gateRefreshToken: bumping it would silently discard
     * the results of anything still in flight across the pause.
     */
    resumePolling(reason: string): Promise<void>;
    /**
     * Does the chat on screen need its first history page fetched again to stay right?
     * Only when a waiting bubble of THIS chat has nothing that will settle it: no live poll
     * and no entry in bgTaskQueue (whose passes the drain and the queue check follow). Then
     * the page is the only place its poll handle or its answer can come from (a turn on the
     * background queue whose poll paused while the tab was hidden, for instance). A bubble
     * with no server id yet is a send still in flight, which resolves on its own.
     */
    needsHistoryRefetch(): boolean;
    private _newLocalId;
    /**
     * The key every per-chat cache hangs off: the restored message cache, the
     * hydrated-body memo, the live-index key and the per-file storage-path key.
     *
     * It carries the IDENTITY as well as the project and platform. A single
     * browser can hold more than one conversation on one project without a
     * reload — an anonymous visitor who signs in, or a dashboard user who logs
     * out and back in as someone else — and with an identity-free key the
     * previous conversation stayed in the cache and was re-rendered, and written
     * back, as the new one's. `userId` is the same value the request queue is
     * named after, so two identities that share a queue share a cache, which is
     * exactly right.
     */
    getHistoryCacheKey(): string;
    private _hydratedBodies;
    private _hydratingItems;
    /** Re-apply memoized hydrated texts onto freshly-mapped messages. Both
     *  clients call this right after their mapper runs (loadHistory does it
     *  internally); it mutates the given array's items in place. */
    applyHydratedBodies(messages: ChatMessage[]): void;
    /** Fetch the real response bodies for compact history stubs (one csr-poll
     *  point lookup per item id), memoize, and swap them into the live list.
     *  Best-effort: a failed lookup leaves the stub (its head + fallback line
     *  still render) and a later expand retries. */
    hydrateCompactItems(itemIds: string[]): Promise<void>;
    updateHistoryCache(): void;
    /**
     * Give the immediate-send pair the server's id for their turn, the moment the
     * dispatch learns it.
     *
     * WHY THIS EXISTS. An immediate send pushes its user bubble and its
     * "Thinking..." placeholder locally, and until now neither ever carried a
     * _serverItemId — only the QUEUED path stamped one, off its ack. So for the
     * whole life of the turn there was no way to tell the local copy and the
     * server's copy of the SAME turn apart, and the history merge fell back to a
     * heuristic: rescue the local pair unless the freshly-fetched page happens to
     * contain a pending assistant.
     *
     * That heuristic has a hole exactly one poll interval wide. The server settles
     * the request; for up to POLL_INTERVAL the client has not noticed, so
     * `state.sending` is still true and the local pair is still on screen — while a
     * history fetch issued in that window returns the turn ALREADY SETTLED, with no
     * pending assistant in it. The rescue then re-appends the local pair below the
     * server's copy (the question, twice), and when the poll finally resolves,
     * the old positional settle wrote the answer into the rescued placeholder because
     * it was the only pending assistant left (the answer, twice). updateHistoryCache
     * persists the result, so it survives every later visit.
     *
     * Navigating away while waiting and coming back is what lands a fetch in that
     * window: a remount runs refreshGate -> a fresh first page, at an arbitrary
     * moment relative to the 3s poll.
     *
     * With the id on the bubbles, both clients' rescue loops skip them through the
     * dedup they already have (`_serverItemId is in this page`), the reply the
     * dispatch caches inherits the id too, and nothing needs a new special case.
     *
     * Matched by _localId, never by index: a file's indexing rows are spliced in
     * above these bubbles while the request is in flight.
     */
    private _stampTurnWithItemId;
    /** Pinned identity of every item this page follows, by server id. Lazy, like the
     *  stream-recovery bookkeeping, so a session built with Object.create works. */
    private _openItems?;
    /** Items whose result was applied (or that were cancelled), for the life of the page. */
    private _terminalIds?;
    /** Wall clock of the last time the tab was hidden; 0 = never in this page life. */
    private _hiddenAt?;
    private _visibilityWatched?;
    /** The by-id "is the next queued turn running yet" look (see _checkQueuedRunning). */
    private _queuedCheckTimer?;
    private _openMap;
    private _tomb;
    /** Remember when the tab was last hidden, for the "watched live" test. */
    private _watchVisibility;
    /**
     * Follow an item, with its identity pinned NOW (the ack, a page showing it running
     * or waiting, a background entry being adopted). Adding an id already followed
     * changes nothing but its state, and only forward; a terminal id is never reopened.
     */
    trackOpenItem(itemId: string, init: OpenItemInit): void;
    /** The pinned identity of an item this page follows, or null. */
    getOpenItem(itemId: string): OpenItem | null;
    /** True once an item's result was applied (or it was cancelled) in this page. */
    isItemSettled(itemId: string): boolean;
    private _closeItem;
    /** Did the reader watch this turn arrive? Live text was painted into it, or the tab
     *  has stayed visible (with this chat on screen) since the page started following it. */
    private _watchedLive;
    /** The identity a settle uses: the caller's, then the pinned one, then the live one. */
    private _settleIdentity;
    /**
     * Apply how an item ended. The ONLY writer of a settled result; see the section note.
     * `result` is what the server gave back: a provider body, an error body, a cancelled
     * envelope, or a status envelope (which is not a result and is routed instead).
     * True when a bubble was written.
     */
    applyTerminal(itemId: string, result: any, ctx?: TerminalContext): boolean;
    /** Hand a settled provider answer to the host (ChatHost.onProviderAnswer), whichever
     *  path read it. Optional, and never in the way of the settle. */
    private _noteProviderAnswer;
    /** A bubble of this item that still reads as waiting (a stale page can put one back). */
    private _hasWaitingBubble;
    /** The settled copy of a request bubble: its pending and sending flags come off,
     *  everything that places it (file row, queue, chat, time, render key) stays. */
    private _settledUserCopy;
    /**
     * The shared core: settle the item with id `itemId` inside `list`, by id only.
     * Returns what happened and, for a reply to type out, where and from what.
     */
    private _settleInList;
    private _applyTerminalOnScreen;
    /** Put the whole text of a reply (found by local id) into a chat's cache copy. */
    private _patchCachedText;
    /** The same settle for a chat that is not on screen: made in its history cache,
     *  which is what the next visit renders. Never typed. */
    private _applyTerminalToCache;
    /**
     * A read of an item failed (its poll, or a by-id read). Only the server's own answer
     * changes the screen: NOT_EXISTS settles the item as cancelled; a failure on the way
     * (network, timeout, 429, 5xx) or of the sign-in leaves everything as it is, and the
     * next look settles it; any other refusal is shown on the item, by id.
     */
    onPollFailure(itemId: string, err: any, ctx?: TerminalContext): 'cancelled' | 'kept' | 'failed';
    /**
     * A streamed turn's row settled 'resolved' with no body: its answer is in the chunk
     * store. A live stream that is still being fed settles it itself; otherwise the
     * chunks are read back by id, and the read's apply goes through the funnel.
     */
    private _readBackSettledStream;
    /** The server says the item is running (or waiting): move it forward, never back. */
    private _noteServerState;
    /**
     * Show a queued chat turn as RUNNING, found by its server id, because the server said
     * so. This replaces the guess that "the next waiting bubble on screen" was the one
     * the server took next. False when that turn is not waiting on screen.
     */
    private _promoteChatItemToRunning;
    /**
     * After a chat turn ends, ask the SERVER whether the next queued turn of this chat
     * runs now, by id: the oldest waiting main-queue turn with a server id is read once
     * (csrHistoryItemLookup) a few times over a few seconds, and promoted when the row
     * says running. Bounded and single: a new call restarts the ladder. A host without
     * the by-id read gets no promotion; the turn shows as answered when its poll settles.
     */
    /** The chat `key` is on screen and none of its main-queue turns shows as running
     *  (no "Thinking..." of an ordinary turn): the next settle will not come to ask. */
    private _noRunningChatTurnOnScreen;
    private _checkQueuedRunning;
    /**
     * Settle a send that has NO server id: its POST failed, or the POST answered with a
     * body directly. Found by the bubbles' own local ids, never by position.
     */
    private _settleLocalTurn;
    /** A provider body (or error) read as the reply it renders as. */
    private _replyFromBody;
    /**
     * projectId/owner are passed explicitly by every caller: a request can be
     * dispatched after the user moved to another project, and re-reading the live
     * identity here would silently send the turn to THAT project instead of the
     * one it was composed for. Falls back to the live read only when a caller
     * omits them.
     */
    private _callProviderFor;
    /**
     * A fresh per-send record for the request builder (see requests.ts ChatTurnContext).
     * Chat turns only, and only OpenAI reuses a tool listing: Claude's MCP connector has no
     * equivalent item, and indexing passes never come through here. Off unless the host
     * set `reuseMcpToolList: true` in configureChatEngine.
     */
    private _newChatTurn;
    /**
     * What a settled chat turn means for the stored MCP tool listing: a failure drops it
     * when the turn carried it (forgetMcpListToolsOnFailure decides whether reuse also
     * stops); a good OpenAI body refreshes it. A stopped poll or a cancelled row says
     * nothing either way. Applied once per turn: an exception thrown later by a UI
     * handler on the same chain is not a provider failure.
     */
    private _settleChatTurnTools;
    /**
     * Send one chat turn and follow it to its end. Two phases (reconciler plan, section 3
     * item 6):
     *
     * ACK. The POST that puts the turn on the server's queue. Only a 401 on THIS request
     * may refresh the session and send again, once. When it comes back with the server
     * id the turn is stamped (params.onItemId, matched by local id), pinned as an open
     * item, and the sending state clears: pendingAgentRequests[key] (an immediate send's
     * marker) is the ack and nothing longer.
     *
     * FOLLOW. The poll on that id. Whatever it ends with goes through applyTerminal or
     * onPollFailure. A failed READ never sends the turn again: a 401 on a poll tick used
     * to resend the whole prompt as a new request while the first one kept running.
     * The one resend left is the server's own FINAL answer saying the turn's
     * credentials expired (the MCP bearer the turn carried went stale): that turn is
     * over and failed, so one fresh turn is sent in its place.
     *
     * params: key, projectId, owner, aiPlatform, aiModel, systemPrompt, text,
     * boundedMessages, userId (the queue), extractContent, fileUrls, plus
     *   userLid / placeholderLid  the local ids of the turn's bubbles (a send with no
     *                             server id is settled through these);
     *   onItemId(itemId)          the ack, every time an id is learned;
     *   onAck(itemId?)            once, when the POST is over either way;
     *   immediate                 an immediate send: marks pendingAgentRequests[key].
     */
    dispatchAgentRequest(params: any): Promise<any>;
    /**
     * Put a turn on screen the INSTANT the user hits Send, before its attachments
     * have finished uploading. Uploads run in the background now (the composer is
     * cleared and stays usable), so without a staged bubble the message would
     * appear only once its files were up — below anything the user sent in the
     * meantime, in an order that never matches what they typed.
     *
     * Staged bubbles carry _useBgQueue because that is where a turn with
     * attachments ultimately dispatches (behind its own indexing tasks). That flag
     * is also what keeps the queued-turn promotion (_checkQueuedRunning) off them:
     * it follows the SERVER queue, and a staged turn has no server request behind
     * it yet.
     *
     * Returns the id to hand back as PinnedDispatchContext.stageId at dispatch.
     */
    stageOutgoingMessage(displayText: string): string;
    /** Is anything in this page still uploading/dispatching for this stage? */
    isLiveStage(stageId?: string): boolean;
    /**
     * Settle any staged bubble in `list` whose chain no longer exists, and return the
     * list (a new array only if something changed).
     *
     * The caller is a cache restore. A staged bubble is the one kind of message whose
     * resolution lives entirely in page memory — no server request stands behind it
     * yet — so a copy that outlives its upload would render "(Uploading files...)"
     * forever with nothing left to finish it. Today nothing can: this cache dies with
     * the page, so every restored stage is still live and this is a no-op. It exists
     * so that stops being a silent assumption.
     */
    settleDeadStagedMessages(list: ChatMessage[]): ChatMessage[];
    private _stageIndex;
    /**
     * Staged turn, phase 2: its files are up and it is now waiting for the whole
     * indexing chain behind them. Swaps "(Uploading files...)" for
     * "(Indexing files...)"; the bubble stays dimmed, because from the user's side
     * nothing has been handed over yet.
     *
     * It deliberately does NOT say "(In queue)" here. The turn is not queued behind
     * anything the server knows about yet — it is waiting on work that can run for
     * minutes — and claiming otherwise is what made the wait look like a stall.
     */
    markStagedMessageIndexing(stageId: string): void;
    /**
     * Staged turn, phase 3: the last of its files has finished indexing, so the turn
     * is genuinely just queued now. Full opacity + "(In queue)".
     *
     * Clears the PRESENTATIONAL _dimSending only; isSendingToServer stays set until
     * the server actually acks (it is the token that ack matches on). Called by the
     * clients the instant awaitIndexingDrained resolves, i.e. immediately before the
     * dispatch that replaces this bubble — dispatchComposedMessage carries the
     * cleared flag onto the replacement so the turn does not blink back to dimmed.
     */
    markStagedMessageReady(stageId: string): void;
    /**
     * Resolves once this project's background-indexing queue has nothing left to
     * run, so a chat enqueued right after it is genuinely last.
     *
     * Sending the chat as soon as the uploads finish is not enough, which is the
     * whole reason this exists: indexing a file is a CHAIN, and each pass is only
     * enqueued once the previous one lands (the client mints CONTINUE passes for
     * text/grid files, the worker mints them for PDFs and windowed reads). Every
     * one of those passes therefore queues up BEHIND a chat sent at upload time,
     * and the model answers from a file it has only partly read.
     *
     * The queue is read from the server's status index rather than from
     * bgTaskQueue: that mirror holds only what this client dispatched or adopted,
     * and it stops being maintained once the view unmounts. An empty answer has to
     * repeat before it is believed — see INDEXING_DRAIN_IDLE_LOOKS — and a look
     * that fails counts as busy, so a dropped request delays the turn instead of
     * releasing it early.
     *
     * Reads the identity PINNED at Send time, never a live one: the user may be in
     * another project by now, and this must keep asking about the one they sent
     * from.
     */
    awaitIndexingDrained(identity: ChatIdentity): Promise<'drained' | 'timedout' | 'skipped'>;
    /**
     * Abandon a staged turn — its uploads failed outright, so nothing will be
     * dispatched. The bubble stays (the user's text is not silently thrown away)
     * but settles into a plain, non-pending message; the caller reports the
     * failure separately.
     */
    settleStagedMessage(stageId: string): void;
    dispatchComposedMessage(composed: string, useBgQueue?: boolean, composedForLlm?: string, extractContent?: any, fileUrls?: any, pinned?: PinnedDispatchContext): void;
    /**
     * Scroll for a dispatch that is going out NOW, but never for one arriving late.
     *
     * A turn with attachments does not dispatch when the user hits Send: it waits out
     * its uploads and then its whole indexing chain, which is minutes
     * (awaitIndexingDrained). By then the reader has very often scrolled up into
     * history to pass the time, and the forcing scrollToBottom yanked them out of it
     * — and worse, force-pinned stickToBottom, which no-ops every method on the
     * scroll anchor and re-arms the queue-detect poll whose only bail is
     * !stickToBottom.
     *
     * `stageId` is the exact marker for that case: only the attachment path ever
     * produces one. The gesture itself was already paid for at stage time, where
     * stageOutgoingMessage forces the scroll while the user is still looking at the
     * composer. Deliberately NOT gated on "did we find the staged bubble" — a remount
     * rebuilds from the cache and the turn is appended rather than replaced, which is
     * just as late and just as unrequested.
     */
    private scrollForDispatch;
    promoteNextBgQueuedToRunning(): void;
    /**
     * The next queued chat turn shows "Thinking..." once the SERVER says it runs.
     *
     * This used to promote "the first waiting bubble on screen" the moment any turn
     * ended, which was a guess about the server's queue, and wrong whenever the screen
     * and the queue disagreed: a turn still running on the server after a failed read,
     * a cancel in flight, a send whose ack had not come back. Now it asks: the oldest
     * waiting turn is read by id and promoted when its row says running (see
     * _checkQueuedRunning). Kept public under its old name for hosts that call it.
     */
    promoteNextQueuedToRunning(): void;
    /**
     * A queued send's answer, routed through the funnel by its server id. Kept for hosts
     * that call it; the engine's own queued path settles through dispatchAgentRequest.
     * Without a server id there is nothing to settle by, and nothing is written.
     */
    onQueuedSendResponse(_composed: string, response: any, platform: string, serverId?: string, ownerKey?: string): void;
    /** A queued send's failed read, routed through onPollFailure by its server id. */
    onQueuedSendError(_composed: string, err: any, serverId?: string, ownerKey?: string): void;
    cancelQueuedMessage(msg: ChatMessage, idx: number): void;
    /** The button's label and the message it sends, read off the session so the
     *  clients need no extra import. */
    readonly wrongAnswerLabel: string;
    readonly wrongAnswerMessage: string;
    /**
     * Does this bubble get the "Wrong answer?" button: the free function's gate,
     * and only on the latest answer, because the message it sends names no answer
     * and the model reads it right after the last one. An answer already reported
     * keeps its (disabled) button after the complaint turn lands below it.
     */
    canReportWrongAnswer(msg: ChatMessage): boolean;
    /** True when no chat turn follows `msg` in state.messages. Indexing rows and
     *  cancelled turns do not count (neither reaches the model's history). Matched
     *  by identity or by item id, since agent.vue hands in reactive proxies. */
    private _isLatestAnswer;
    /** True once this answer's "Wrong answer?" was sent (one click per answer). */
    wrongAnswerReported(msg: ChatMessage): boolean;
    /**
     * The "Wrong answer?" button: sends WRONG_ANSWER_MESSAGE as an ordinary visible
     * user turn through dispatchComposedMessage, so it reads the same after a reload
     * and both clients behave alike. The answer is marked first, so the button goes
     * disabled at once. False when the bubble does not qualify or was already used.
     * `pinned` is the caller's usual pinned identity and prompt (agent.vue pins them).
     */
    reportWrongAnswer(msg: ChatMessage, pinned?: PinnedDispatchContext): boolean;
    /**
     * Stop waiting for the reply to the chat turn that is running now, and move on.
     *
     * `msg` is the turn's pending ASSISTANT bubble (the dot-trail "Thinking"
     * placeholder), which is where both views draw the control. A turn's two bubbles
     * carry the same _serverItemId, so it is also how the request is found.
     * cancelQueuedMessage is the sibling for a turn still waiting in the queue and
     * takes the USER bubble; the two differ in what they are handed and in what has
     * to be unwound afterwards, not in what the server is asked.
     *
     * What ends the wait:
     *   1. csr-cancel marks the running row cancelled. The worker stops relaying and
     *      never stores an answer for it, so the reply cannot turn up later on this
     *      device or another, and history replays the turn as cancelled;
     *   2. the poll on it is stopped, which settles whichever chain was awaiting it
     *      with a stopped result: dispatchAgentRequest's for an immediate send, the
     *      queued chain for a promoted turn, the history poll after a reload. Each
     *      reads a stopped result as "no reply" and releases its poll registration
     *      (state.sending and pendingAgentRequests were already released at the ack);
     *   3. the bubbles settle at once, without waiting for that chain: the user
     *      bubble takes its cancelled form, the placeholder goes, the id is
     *      tombstoned, and the server is asked whether the next queued turn runs now,
     *      so its own "Thinking" appears when it does.
     *
     * What it does NOT do: the provider call already in flight on the worker runs
     * to its end (a streamed one stops within about a second). A message sent
     * behind it on the same queue starts once the worker acks the cancelled row.
     *
     * Before the ack (no server id yet) the click is remembered and carried out by the
     * send's outcome (_requestCancelBeforeAck), so the control works from the first
     * moment. Refused while a cancel is already out. Indexing passes
     * are not this method's business: their Stop is cancelIndexingGroup, which ends
     * the file's whole chain.
     */
    cancelPendingReply(msg: ChatMessage, idx: number): void;
    /** Index of the turn's pending "Thinking" bubble on screen, by its server id. */
    private _pendingReplyIndexFn;
    /**
     * The server half of a stop-waiting: csr-cancel by id, then settle. Shared by a
     * click on an acked turn and by a click made before the ack (carried out at the ack
     * or a cref match, with the turn's OWN project, owner, platform and queue, and its
     * chat as `ownerKey` so a chat the user has since left is settled in its cache).
     * `unmark` runs when the row was not removed (it had already finished, so its answer
     * comes through the poll: errMsg undefined) or the cancel failed (errMsg set).
     */
    private _sendReplyCancel;
    /**
     * A stop-waiting click on a turn whose POST has not been answered yet (the first
     * seconds of every send: "Reading your question"). There is no server id to cancel
     * by, so the click is remembered against the placeholder's local id and the turn is
     * dimmed as cancelling at once. The send's own outcome carries it out
     * (_takePreAckCancel at each): the ack or a cref match sends the cancel by the new
     * id; a POST that failed, or a send two listings never found ("Not sent"), had no
     * server request to stop, so the turn simply settles as cancelled. A POST answered
     * with the body itself (no queue) shows that answer, like a cancel that reaches a
     * finished row. A reload before the ack forgets the click: the turn then runs.
     */
    private _requestCancelBeforeAck;
    /** Is a cancel click waiting on this send, and on which bubble? Consumed: answered
     *  at most once per click. An immediate send's request bubble is never queued, so
     *  its user id only ever carries a 'queued' click of a queued send. */
    private _takePreAckCancel;
    /** Carry out a pre-ack cancel click now that the turn has its server id. */
    private _cancelAfterAck;
    /**
     * A turn stopped before the server ever had it (its POST failed, or "Not sent"):
     * nothing to cancel there, so its bubbles settle here, by local id, on screen or in
     * its chat's cache. The request takes its cancelled form and the placeholder goes,
     * as _settleCancelledTurn does for a turn that had an id.
     */
    private _settleLocalCancel;
    /** Can the stop-waiting control of this "Thinking" bubble be used now? Before the ack
     *  too: a click then is remembered and carried out when the id arrives. */
    canCancelPendingReply(msg: ChatMessage): boolean;
    /** Can the × of this queued request bubble be used now? An acked one cancels at once;
     *  one whose POST is still out remembers the click (_requestQueuedCancelBeforeAck); a
     *  staged one (files still uploading or indexing) is called off (_cancelStagedTurn). */
    canCancelQueuedMessage(msg: ChatMessage): boolean;
    /** The bubble the × of a message still being submitted (isTurnSubmitting) acts on: the
     *  message itself when it waits behind another turn, else its reply, which is not on
     *  screen yet. */
    private _submittingTarget;
    /** Can the × of this message still being submitted be used now? */
    canCancelSubmitting(msg: ChatMessage): boolean;
    /** Call off a message still being submitted: remembered, and carried out when the
     *  send's outcome is known, like the × it stands in for. */
    cancelSubmitting(msg: ChatMessage): void;
    /** Was this staged turn cancelled by the user (_cancelStagedTurn)? Consumes the
     *  mark: the host asks when it would otherwise wait on the files' indexing or send
     *  the turn, and then does neither. dispatchComposedMessage checks it too, for a
     *  host that does not ask. */
    takeCancelledStage(stageId?: string): boolean;
    /**
     * The queued-message × before the ack: the same idea as _requestCancelBeforeAck for
     * the "Thinking" ×, on the request bubble. The click is remembered by the bubble's
     * local id and the bubble dims as cancelling; the send's outcome carries it out
     * (the ack or a cref match: csr-cancel by the new id; a failed POST or "Not sent":
     * settled as cancelled here; an answer that comes back with no id: shown).
     */
    private _requestQueuedCancelBeforeAck;
    /**
     * Cancel a STAGED turn: its files are still uploading or indexing, and nothing has
     * been sent for it. The bubble takes its cancelled form now and the dispatch that
     * would follow the files (dispatchComposedMessage with this stage) is skipped. The
     * files themselves are not touched: they are already the project's, uploading or
     * indexing in their own rows, with their own cancel and stop controls.
     */
    private _cancelStagedTurn;
    /**
     * The server half of a queued-message cancel by id, with the turn's own identity:
     * a click made before the ack, carried out at the ack or a cref match. Removed: the
     * turn settles as cancelled (on screen, or in the cache of a chat the user left) and
     * the next queued turn may run. Not removed (it had already started) or failed:
     * `unmark` shows why, as cancelQueuedMessage does, and the turn carries on.
     */
    private _sendQueuedCancel;
    /** The cancelled form of a request bubble, with everything that keeps it in
     *  place carried over: the file markers that hold an indexing pass in its
     *  collapsed row, the chat it belongs to, its send time and its render key. */
    private _cancelledCopyOf;
    /**
     * Settle a turn as cancelled wherever it lives, and let the queue move on.
     *
     * On the chat on screen: every pending placeholder carrying the id goes (a
     * history refetch can have re-mapped the running turn into a second one), the
     * request bubble takes its cancelled form, and the next queued turn is promoted
     * so the conversation does not sit on an "(In queue)" bubble with nothing
     * running. For a chat that is NOT on screen (the user moved on while the turn
     * ran, and it was cancelled from elsewhere) the same edit is made in that chat's
     * history cache, which is what the next visit renders.
     *
     * Idempotent on purpose: a cancel this client made settles the bubbles at once,
     * and the chain that was awaiting the poll settles again a moment later when the
     * stop resolves it. The second pass finds nothing to do.
     */
    private _settleCancelledTurn;
    /**
     * _settleCancelledTurn for a chat that is not on screen: the same edit, made in
     * its history cache, by id only. Every bubble of a turn that can be cancelled
     * carries its id: an off-chat send's pair is stamped at the ack like any other
     * (dispatchComposedMessage), and a cancel needs the id to be sent at all. (The
     * positional fallback this had, "the trailing pending placeholder", could take
     * another turn's.)
     */
    private _applyCancelToCache;
    /**
     * Stop indexing a file, from its collapsed row — every pass at once, not just
     * the bubble the user happens to see.
     *
     * A big file is indexed as a CHAIN of passes, so cancelling only the live one
     * accomplishes nothing: the next pass is dispatched as soon as it settles.
     * Three things end the chain:
     *   1. every queued/running pass of this file is cancelled server-side
     *      (csr-cancel deletes a queued row and flags a running one "cancelled",
     *      which is also the worker's gate for NOT enqueueing the next window);
     *   2. the file is remembered in cancelledIndexKeys, so the client-driven
     *      resume (maybeResumeIndexing) stops dispatching CONTINUE passes; and
     *   3. any of its passes still sitting in bgTaskQueue is dropped by the next
     *      drain rather than surfacing a fresh "Indexing…" bubble; and
     *   4. the RUN is remembered (state.stoppedIndexIds), because none of the above
     *      necessarily leaves a mark on the conversation — see below — and without
     *      it the collapsed row reported the stopped file as finished.
     *
     * Records already written by the passes that DID run are kept — this stops the
     * work, it does not undo it.
     */
    cancelIndexingGroup(group: IndexingGroup): void;
    /**
     * Stop indexing a file, or (no `storagePath`) every file in this user's queue. For a page
     * without a chat: it works from the queue itself, not from what a chat has loaded. What was
     * indexed so far is kept. Resolves with the paths that were stopped; rejects when nothing
     * could be stopped because the server could not be reached.
     */
    stopIndexing(ident: IndexQueueIdentity, storagePath?: string): Promise<string[]>;
    /** The files of a send that reached the bucket, for its upload line. Answered once. */
    takeLanded(batchId: string): {
        path: string;
        name: string;
    }[];
    private _landed;
    /** Kept per send, not on the chip: a cancelled chip is gone, but the files of a folder that were
     *  already sent to indexing stay in the bucket. */
    private _bankLanded;
    typewriteIntoIndex(idx: number, fullText: string, localId?: string, paintedText?: string): Promise<void>;
    private typewriterQueue;
    enqueueTypewrite(idx: number, fullText: string, localId?: string, paintedText?: string): Promise<any>;
    _clearPendingUserBubble(itemId: string): void;
    resumePendingRequest(_token: number): Promise<void>;
    private _sched?;
    /** The last counters seen, per "<projectId>|<queue>". */
    private _recCounters?;
    /** performance.now() of the last look that read every open item's status. */
    private _recFullReadAt;
    /** performance.now() of the last return look's start (see resumePolling). */
    private _recReturnAt;
    /** Open items a status frame named since the last look: read by the next one. */
    private _recFrameIds?;
    /** Looks that still read statuses after a counter moved: a queued turn starts a moment
     *  after the one ahead of it finishes, and starting moves no counter. */
    private _recFollowUps;
    /** The backend refused the counters read (too old): statuses are read every look. */
    private _recCountersOff;
    /** The backend refused the batch status read (too old): today's polls instead. */
    private _recReadsOff;
    /** Chunks of a terminal streamed turn read so far, by id (a long answer can take more
     *  than one read, and more than one look). */
    private _recChunks?;
    /** Sends whose POST got no answer, by cref. */
    private _recPending?;
    /** "Not sent. Retry?" replies, by their local id. */
    private _notSent?;
    /** Cancel clicks made before the turn's ack, by local id: the "Thinking"
     *  placeholder's (cancelPendingReply, 'reply') or a queued request bubble's
     *  (cancelQueuedMessage, 'queued'). Carried out by whichever outcome of the send
     *  comes first: the ack, a cref match, a failed POST or "Not sent"
     *  (_takePreAckCancel). */
    private _preAckCancels;
    /** Staged turns (stageOutgoingMessage) the user cancelled while their files were
     *  still uploading or indexing: the dispatch that would follow is skipped. */
    private _cancelledStages;
    /** Chat turns shown as "could not be loaded", tried again later (_recRetryUnloadable). */
    private _recUnloadable?;
    /** A first-page read a look could not run yet (a load in flight, polling paused). */
    private _recFirstPageOwed;
    /** performance.now() of the last first-page read a look started. */
    private _recFirstPageAt;
    /** gateRefreshToken of the last first-page load started (see loadHistory). */
    private _recFirstPageToken;
    /** performance.now() when the last first-page load landed (see loadHistory). */
    private _recFirstPageDoneAt;
    /** performance.now() of the last indexing queue check a look ran. */
    private _recAdoptAt;
    /** Indexing runs whose run:: record says 'working', by "<projectId>|<path>". */
    private _fileRuns?;
    /** Runs a complete queue look found no pass for: not re-opened by the same records. */
    private _fileRunsIdle?;
    private _fileRunCheckAt;
    private _recSyncing;
    /** Pages watching a project's background indexing queue (watchIndexQueue). */
    private _iqWatches;
    private _recNewMode;
    private _recSched;
    /** Is an item the server says is over still open here (one look's grace for its live
     *  reader, or an answer to read again)? Then the next look comes at the fast cadence. */
    private _recFinishing;
    /** Keep the chain running at its cadence while there is anything to follow. */
    private _recEnsure;
    /** A view host may be absent (the dashboard's files page): nothing here may throw then. */
    private _viewMounted;
    private _viewNotify;
    /**
     * Look at the server now. `trigger` says why (default 'return': the user is back, so
     * readers restart and the first page is read). Resolves when that look ends. Any
     * number of calls at once run one look, plus exactly one more for calls that arrive
     * while it runs.
     */
    reconcileNow(trigger?: string): Promise<void>;
    /** The sign-in is back: looks resume at once (state.signInNeeded clears on success). */
    noteSignedIn(): void;
    /** A chat view was (re)opened: a return look (readers, discovery, first page). */
    noteViewOpened(): void;
    /** The host changed bgTaskQueue (the files page pushes passes with no chat view):
     *  the new entries join the open set and the chain runs. */
    noteBgQueueChanged(): void;
    /**
     * True when this page's reconciler follows every bgTaskQueue entry itself, with or
     * without a chat view (the host's skapi-js has the batch reads). A host's own poller of
     * that queue (web-bunnyquery main.vue's fallback poller) then stands down: two
     * followers of one pass race to settle it, and the poller's settle skips the next pass
     * of a file this client drives and its run:: record.
     */
    followsBackgroundQueue(): boolean;
    /** Stop the reconciler's timer (tests, teardown). Any trigger starts it again. */
    stopReconciler(): void;
    /** Diagnostics: the open set's size, looks run, timers armed, pending sends. */
    reconcilerStats(): {
        open: number;
        looks: number;
        timers: number;
        generation: number;
        pendingSends: number;
        fileRuns: number;
        reconnecting: boolean;
        signInNeeded: boolean;
        running: boolean;
    };
    /** The bg entry of a pass, by id. */
    private _bgEntry;
    /** The queue an indexing pass runs on. */
    private _bgQueueOf;
    /**
     * Every bgTaskQueue entry is an open item, whoever pushed it (the engine, the files
     * page with no chat view, a host's own code). Its identity is pinned here when the
     * host pushed it without one, from the identity live now when that is the entry's
     * project.
     */
    private _syncOpenFromBgQueue;
    private _chains?;
    /** Passes whose chain ended (see _forgetChain): never kept again. */
    private _chainEnded?;
    private _chainsRestored;
    private _chainStorage;
    private _chainKey;
    /** Keep every client-driven pass in bgTaskQueue (the newest pass per file wins). */
    private _persistChains;
    /** The chain of this file ended: forget it (only when the kept pass is not newer than
     *  `upToId`, a later run of the same file being newer; without it, whatever is kept). */
    private _forgetChain;
    /** Is a chain of this file kept (this page or another tab of this browser)? */
    private _chainKept;
    /** Once per page, at its first look: the kept chains go back into bgTaskQueue. */
    private _restoreChains;
    /** An open indexing pass whose file this client drives (it sends the next pass). */
    private _isClientDrivenOpen;
    /** What the chain has to follow: anything at all (visible cadence), and what is worth
     *  a look once a minute while the tab is hidden (a client-driven chain: without the
     *  browser its next pass is never sent). Never reads the network. */
    private _recWork;
    /** How a failed read is taken: 'auth' (the sign-in is gone), 'transient' (on the way),
     *  'refused' (the server's own no). */
    private _recErrKind;
    /** The user id signed in now (ChatIdentity.userId), or null when the host cannot say. */
    private _recLiveUid;
    /**
     * Can the caller signed in now read an item sent under `uid`? A row answers only the
     * identity that made it: after a sign-out (or with another account) every read of it
     * would come back "missing" and settle a turn that is fine as "no longer available".
     * Such an item is left exactly as it is (not read, not counted as work) until its user
     * is back. An item pinned before the user was known (uid = the project id, the hosts'
     * fallback) is always read.
     */
    private _recReadable;
    /** The newest server id of a chat known here (on screen, in its cache, or open). */
    private _recNewestKnownId;
    /** Put a send's cref on its bubbles (on screen and in the chat's cache). */
    private _stampCref;
    /** A send whose POST got no answer: its row is looked for by cref (see dispatchAgentRequest). */
    private _recAddPendingSend;
    /** Patch the bubbles of a local turn (by local id), on screen and in its chat's cache. */
    private _markLocalTurn;
    /**
     * Send again a turn that said "Not sent. Retry?". Only ever on the user's click: the
     * reply bubble goes back to waiting and the same send goes out with a new cref. False
     * when `msg` is not such a reply (or was retried already).
     */
    retryNotSent(msg: ChatMessage): boolean;
    /** Is a send of this chat in flight right now (see retryNotSent)? */
    private _chatBusy;
    /** True for a "Not sent. Retry?" reply that retryNotSent can still send. */
    canRetryNotSent(msg: ChatMessage): boolean;
    /**
     * Follow an indexing run from its run:: 'working' record (reconciler plan, section 3
     * item 1): the host passes the project's paths whose record says working, after every
     * read of those records. A run stays open until its record says done/error/cancelled
     * (it leaves the list), or a complete look at the queue finds no pass of it. While one
     * is open and not seen live, a look asks the host to read the records again
     * (host.recheckFileRuns) every FILE_RUN_RECHECK_MS: no fixed number of rounds.
     */
    syncFileRuns(projectId: string, workingPaths: string[], info?: {
        [path: string]: {
            owner?: string;
            filename?: string;
        };
    }): void;
    /** The runs of a project this page follows, by storage path. */
    openFileRuns(projectId: string): string[];
    /**
     * Watch a project's background indexing queue, with or without a chat view (the
     * dashboard's files page draws its "Indexing" and "Indexed" badges from it). The
     * reconciler's one timer chain reads it (no timer or poll of the page's own):
     *  - at once when the watch starts, on every return (tab shown, wake, online,
     *    reconnect) and when a status frame names the indexing queue;
     *  - every 8 s while the queue holds work or the last read came back cut off (once a
     *    minute while status frames arrive);
     *  - every 2.5 s while the page waits for a second, independent look (wantsConfirm);
     *  - never while the tab is hidden (a refresh() still reads).
     * The answer lands in state.indexQueues[projectId] (IndexQueueSnapshot). Runs the page
     * follows itself (runsOpen) get recheckRuns every FILE_RUN_RECHECK_MS from the same
     * chain. A failed read keeps the last snapshot.
     */
    watchIndexQueue(opts: IndexQueueWatchOptions): IndexQueueWatchHandle;
    /** The last read of a project's indexing queue (see watchIndexQueue), or null. */
    indexQueueSnapshot(projectId: string): IndexQueueSnapshot | null;
    private _iqIdentity;
    /** What the watches give the chain to do (see _recWork). */
    private _iqWork;
    /** The watched queues' part of a look: read the ones that are due (see watchIndexQueue). */
    private _iqLook;
    /**
     * A run closed idle (a complete queue look found no pass of it) whose record still says
     * 'working': when it is THIS user's run of a client-driven file and no browser tab here
     * keeps its chain (a reload, a discarded tab, or a browser without localStorage lost
     * it), nothing will ever send its next pass, so run:: says CHAIN_LOST_TEXT. Never for a
     * worker-driven file (the worker writes its endings), another user's run (their chain is
     * in their browser), or a run whose next pass is being looked for.
     */
    /** Files the last queue look listed pending or running, settled bubbles included. */
    private _rawListedIndexKeys;
    /** Runs found idle on one complete look, waiting for a second before "lost" (see below). */
    private _lostLooks;
    private _lostKey;
    private _flipIfChainLost;
    /** A file run the queue says is live, or that this page has a pass queued for. */
    private _fileRunLive;
    /** Ask the host to read the records of open runs that are not seen live. */
    private _recCheckFileRuns;
    /** A COMPLETE look at the queue (both listings shorter than their limit) found no pass
     *  for these runs: they are over. The host reads their records one last time. */
    private _closeIdleFileRuns;
    /**
     * Rule 3 of 4b: on every return each live stream reader is stopped (and its in-flight
     * read aborted) before the look decides anything; a fresh one starts after the look if
     * the turn still streams. A reader whose poll cannot be stopped (an older skapi-js) is
     * left alone, and none is added beside it.
     */
    private _recStopLiveReaders;
    /** Start the one reader of a running streamed turn on screen that has none. */
    private _recStartReaders;
    private _recAttachReader;
    /** One look. See the section note. Never throws; never changes the screen on a failure. */
    private _reconcileLook;
    private _reconcileChatLook;
    /**
     * The look of a host whose skapi-js has no batch reads: today's polls stay, and the
     * look re-attaches what a failed poll let go of (onPollFailure 'kept', a bg entry whose
     * read failed): one by-id read each through csrHistoryItemLookup, a few per look.
     */
    private _reconcileLookLegacy;
    /**
     * The discovery listing: rows of a chat's queue newer than what the page knows, ids and
     * status only. On a return (the chat on screen), and while a send waits for its row
     * (its chat). A row carrying a waiting send's cref IS that send: its bubbles get the id
     * and it is followed like any acked turn. A waiting send no complete listing has shown
     * twice says "Not sent. Retry?". A live row nothing here knows makes the look read the
     * first page.
     */
    private _recDiscover;
    private _recApplyDiscovery;
    /** A waiting send's row was found by its cref: the send was received after all. */
    private _recMatchPending;
    /** Two complete listings never showed the send: it did not reach the server. Shown as
     *  "Not sent. Retry?" and never sent again unless the user asks (retryNotSent). */
    private _recNotSent;
    /** The first history page, merged (loadHistory's own merge), on a return or when a live
     *  row nothing here knows was seen. Not awaited: the look's own reads decide its outcome,
     *  and the merge applies itself. Owed (run by a later look) while a load is in flight or
     *  polling is paused. */
    private _recFirstPage;
    /** The indexing queue check (adoption, page progress, file runs), at its own cadence
     *  inside the one chain. Needs the chat view: what it adopts are rows of that chat. */
    private _recIndexingCheck;
    /**
     * Read the queue counters and, when needed, the status of the open items.
     *
     * WHICH ITEMS. A row read costs as much as the conversation it carries, so a look reads
     * every open item only on a return and at the stale watch (once a minute). Otherwise it
     * reads only the items whose status can have changed: the ones never confirmed or seen
     * terminal, the ones a status frame named, and, when a counter moved or something
     * nudged the look (a settle asking for the next turn, a send), the running items plus
     * the head of each queue's line (a queue runs its requests in order, so only the first
     * few waiting ones can have started). A bulk upload's hundreds of waiting passes are
     * then read once a minute, not on every finish.
     */
    private _recReadStatuses;
    private _recReadGroup;
    private _recApplyStatuses;
    /** A pass the server says runs now: its waiting bubble becomes the running one, by id
     *  (replaces promoteNextBgQueuedToRunning's guess). True when a bubble changed. */
    private _recPromoteBg;
    /** One item the batch read says is over: let a live reader settle it if it is still
     *  being fed (one look's grace), else read it once and apply it. */
    private _recSettleTerminal;
    private _recChunkState;
    /**
     * The envelope read of one terminal item. A streamed turn with no stored answer is read
     * from its cursor (`since`), as many reads as it takes within the look, and is final
     * only when the cursor reaches `final_seq` (without one, when `more` is false); what is
     * read so far is kept for the next look when the deadline comes first.
     */
    private _recReadEnvelope;
    /**
     * An envelope read answered body_unavailable: the answer is stored but could not be
     * loaded now (an S3 read that failed on the server). Read again at every look for the
     * first BODY_UNAVAILABLE_BACKOFF_AFTER tries, then only at the stale watch or a return
     * (_recSettleTerminal). After BODY_UNAVAILABLE_GIVE_UP the turn stops saying
     * "Thinking..." and shows ANSWER_UNLOADABLE_TEXT; a later read that loads the answer
     * replaces that text (_recRetryUnloadable). An indexing pass ends with that error.
     */
    private _recBodyUnavailable;
    /**
     * Chat turns shown as ANSWER_UNLOADABLE_TEXT: one envelope read each at a return or
     * the stale watch, at most UNLOADABLE_RETRIES times. An answer that loads replaces the
     * text (a correction); a row that is gone or failed leaves the text as it is.
     */
    private _recRetryUnloadable;
    /** A streamed turn read whole (or given up on): shown at once, finalized only when
     *  whole and keepable, with if_absent so a complete answer another tab stored wins. */
    private _recApplyStreamed;
    /** Apply one terminal value (a provider body, a failed or cancelled envelope). */
    private _recApplyValue;
    /** An item the server no longer has ("missing" on a strongly consistent read). */
    private _recApplyMissing;
    /** After a terminal apply: an item whose bubble is nowhere (no chat view, no cache of
     *  its chat) is closed all the same; the next history load shows the server's state. */
    private _recAfterApply;
    /**
     * Store a streamed answer as the version history keeps (csr-finalize) with if_absent,
     * in the tab that holds the settle lock. When another tab stored one first ("exists"),
     * the stored one is read back and shown instead.
     */
    private _finalizeAnswer;
    /** Another tab stored this turn's answer first: show the stored one. */
    private _readStoredAnswer;
    /** Record how long a background indexing pass took, on the bubble that just
     *  settled, so the duration shows immediately instead of waiting for whatever
     *  next refetches history.
     *
     *  `_tsStart` is otherwise written only by the history mapper, which reads the
     *  row's `executed`; a live settle never sees the row at all (the poll resolves
     *  with the destination's body). This is the same value by the other route.
     *
     *  `_ts` is stamped too when the branch that built the bubble left it without
     *  one: it is the END of the pass, and the pass ended now. A later history load
     *  replaces both with the server's own numbers.
     *
     *  Indexing passes only: an ordinary turn has no duration to show, and
     *  `_tsStart`'s presence is what both views read to decide. */
    private _stampPassDuration;
    handleHistoryItemResolution(itemId: string, response: any, platform: string, executedAt?: number, ctx?: TerminalContext): void;
    /** The file an already-rendered background pass is about, off its request
     *  bubble. Null for an ordinary turn, which is most of them. */
    private _indexRefOfItem;
    /**
     * A poll that came back saying the request was CANCELLED, rather than with an
     * answer.
     *
     * The server keeps a cancelled request as a terminal row instead of deleting it
     * (that row is the durable record of the stop, and the chat history it belongs
     * to), so a poll still running when the cancel lands now RESOLVES on it. It used
     * to reject with NOT_EXISTS, and the resolution path below reads a status object
     * as an answer with no text — which would stamp "No text response received from
     * AI provider" over a turn the user had just stopped.
     *
     * Reachable whenever the poll was not stopped by whoever cancelled: another tab,
     * another device, or the row being cancelled server-side by the file's own stop.
     */
    private _isCancelledPollResult;
    /**
     * A history-attached poll (the engine's, agent.vue's, the files page's) settled.
     * Routed through the one funnel, by id: see applyTerminal. `ctx` is the identity the
     * caller pinned when it attached the poll; the open item's pinned identity fills
     * whatever it leaves out.
     */
    applyHistoryItemResolution(itemId: string, response: any, platform: string, ctx?: TerminalContext): void;
    /** How a bg task maps onto a collapsed row: the row's own key (storage path
     *  when known, else the filename), scoped to the chat it belongs to. A storage
     *  path is project-relative ("report.xlsx"), and ONE ChatSession serves every
     *  project — unscoped, stopping a file in one project would silently suppress
     *  the same filename's continuations in another. */
    private _indexKeyOf;
    /**
     * Reconcile the bg queue with the files the user has stopped.
     *
     * A FIRST pass (no resumePass) is a fresh indexing request — a re-upload, or a
     * Reindex from the file manager — so it LIFTS the stop: the key is a storage
     * path, and without this an earlier cancel would silently kill every future
     * index of the same path. A continuation of a stopped file is dropped instead,
     * covering the pass that was dispatched in the moment before the cancel landed.
     *
     * "Fresh" is the load-bearing word, and it used to be missing. A run's OWN first
     * pass sits in this queue for as long as it runs (entries are only dropped once
     * their bubble settles), so stopping a file during its first pass — which is
     * exactly when a user who has just uploaded it does — met that first-pass entry
     * on the very next drain and lifted the stop the user had just asked for. The
     * chain then carried on, one worker-minted window after another, with nothing
     * client-side left to suppress it. The ids recorded at stop time are what tells
     * the two apart: a pass that was already there when the user hit Stop cannot be
     * the new request that lifts it.
     */
    private _applyIndexCancellations;
    /**
     * Cancel any live pass of a stopped file that turned up on its own.
     *
     * The client is not the only thing that continues a file: for PDFs and (when
     * windowed indexing is on) text/grid files the WORKER enqueues the next window
     * itself, and that pass reaches the chat through the history poll, never
     * through bgTaskQueue. The worker's own gate stops the chain when the running
     * row is cancelled — but if the row had already finished when the user hit
     * stop, the next window was queued a moment earlier and still arrives. Stop it
     * here rather than making the user hit stop again.
     *
     * Runs from drainBgTaskQueue, which both clients call after a history load.
     */
    private _sweepCancelledIndexing;
    /**
     * True when the WORKER, not this client, drives the rest of this file's chain.
     * The mirror image of the early returns in maybeResumeIndexing: whatever that
     * refuses to continue is exactly what nothing client-side is tracking.
     */
    private _isWorkerDrivenIndexing;
    /**
     * Pick up indexing passes the WORKER minted, which no client ever dispatched.
     *
     * For a PDF (and for text/grid when windowed indexing is on) the worker writes
     * pass N+1's row itself, inside pass N's invocation, right after saving pass
     * N's result. That row reaches this client through nothing at all: it is not in
     * bgTaskQueue (the client never asked for it) and it is not in state.messages
     * (only a first-page history load maps it in, which happens on mount, project
     * switch or tab return). So between two worker passes every pass the client
     * knows about is settled, and the collapsed row renders "Indexed  N passes"
     * with no spinner and no Stop, for a file that is still being read. A user who
     * believes that then asks questions against a half-indexed file — which is what
     * this exists to prevent.
     *
     * So when a background indexing pass settles, ask the bg queue what is still
     * unresolved on it and adopt anything unknown as an ordinary BgTaskEntry.
     * drainBgTaskQueue then treats it exactly like a pass this client dispatched:
     * same bubble, same `_indexFile` (so it joins the file's collapsed row), same
     * poll — and that poll settling runs this again, so the chain is followed to
     * its end. `status`-scoped so the reply carries the live items only, never a
     * page of finished ones with their bodies.
     *
     * Termination: the only trigger is a pass SETTLING, which happens once per
     * pass. An adopted item that is still running is not re-adopted (its id is
     * already polled), and when the queue holds nothing unknown the chain stops on
     * its own. Nothing here is periodic — a timer that re-reads history is the
     * shape that previously looped fetchHistoryPage after an already-DONE index.
     */
    private _adoptingWorkerPasses;
    /** Per project: when a look last CONFIRMED the bg queue held nothing pending or running
     *  (2026-11-20). A recent pass older than this is a finished run, not evidence of live
     *  work, so a tab return no longer re-asks for ten minutes after every run. Memory only:
     *  a reload starts without it and asks once, as before. */
    private _idleVerdictAt;
    /** Newest wall-clock `_ts` of any indexing pass on screen, or 0. */
    private _newestIndexPassTs;
    /** Live indexing work THIS page is tracking for the project: a queued or adopted pass,
     *  an attached bg poll, or a live key a look recorded. No recency guess. */
    private _hasLocalLiveIndexWork;
    private _statusUnsub;
    private _statusSeenConnect;
    /**
     * Re-read the chat from the server now (see the rule above). A thin wrapper over the
     * reconciler's return look: safe to call from any number of triggers at once, runs
     * with no chat view too (the first page is read only when one is mounted, and owed
     * while polling is paused), and resolves when that look ends.
     */
    catchUpHistory(): Promise<void>;
    /**
     * Watch for the moments the user comes back without the tab being hidden first: the
     * computer waking from sleep (the reconciler's timer finds a gap far longer than asked),
     * the network coming back, a page restored from the back-forward cache. Also starts
     * the status push listener. Runs while a chat view is mounted and stops itself when
     * none is.
     */
    private _ensureReturnWatch;
    /** Listen to request status frames while a chat view is mounted (statusPush on). */
    private _startStatusPush;
    private _stopStatusPush;
    /**
     * One status frame event. 'connected' (first connection, and every reconnect after a
     * drop, a sleep or the planned renewal) catches up, because frames sent while the
     * socket was down are lost. A status change of an indexing pass this page does not
     * poll runs the queue check now instead of at its next heartbeat; a pass that IS polled
     * was already woken by skapi-js itself. Chat turns are left to their own polls.
     */
    private _onRequestStatus;
    /** Run the queue check (adopt, settle by listing, page progress) now, through the
     *  reconciler's one chain. */
    private _nudgeQueueCheck;
    private _ensureAdoptTick;
    /** The last COMPLETE running+pending look at this user's bg queue: which pass ids were
     *  live. Complete means both lists came back shorter than their limit, so a tracked pass
     *  missing from it really has left the queue. */
    private _lastLiveLook;
    /** By-listing passes whose by-id lookup is in flight, so one tick never reads a pass twice. */
    private _listingSettling;
    private _listingLookInflight;
    /**
     * Follow an indexing pass found in a loaded history page through the queue check
     * instead of polling it (owner, 2026-11-20): polls on one queue run one at a time in
     * skapi-js, so after a reload mid-run every lane waited behind the first. Only for a
     * pass the worker drives (a client-driven chain is resumed off its dispatching entry,
     * whose pass count caps it) and only when the host can read a row by id. True when the
     * pass is now tracked (the caller then attaches no poll).
     */
    trackHistoryIndexPass(item: any): boolean;
    /**
     * Show a pass as RUNNING once the queue says it is. A pass this client sent starts out
     * waiting (the server queues it), and its own poll's running tick used to be what
     * moved it on. Settled from the listing, it has no poll, so the running listing the
     * 10-second check already takes does it instead (owner, 2026-11-20).
     */
    private _promoteListedRunning;
    /** promoteNextBgQueuedToRunning for one named pass: its waiting request bubble becomes
     *  the running one, with a "Thinking..." placeholder under it. False when that pass has
     *  no waiting bubble (already running, settled, or not on screen). */
    private _promoteBgItemToRunning;
    /**
     * Chats-only history (owner, 2026-11-21): on when the host can list a file's passes
     * (listIndexPasses) and read one by id (csrHistoryItemLookup). The history fetch then
     * skips the indexing queue, a file's row comes from its run:: record, and opening the
     * row loads its passes (loadRunPasses), a page at a time.
     */
    lazyIndexRowsEnabled(): boolean;
    /** How many passes one "Load more" brings into a file's row. */
    static RUN_PASS_PAGE: number;
    /** The paging state of a file's passes, or null before its row was first opened. */
    runPassPaging(storagePath?: string): {
        ids: string[];
        loaded: number;
        loading: boolean;
        done: boolean;
        error?: string;
        pagesRead?: number;
    } | null;
    /**
     * Load the next page of a file's indexing passes into the chat, newest first (owner,
     * 2026-11-21). The ids come from the file's pass records (listIndexPasses, once), each
     * pass is read by id (csrHistoryItemLookup) and lands as the same request + reply bubbles
     * a live pass produces, so its file's row groups it like any other. A pass still running
     * or waiting is left to the live queue check, which shows it as it settles; one already
     * in the chat is not read again. Never throws.
     */
    loadRunPasses(storagePath: string, fileName?: string): Promise<void>;
    /** Insert bubbles before the first message that is newer than them; messages whose time
     *  is unknown are skipped over, and the end of the list takes them otherwise. A message's
     *  time is its `_ts`, else (2026-11-25) the time in its request id: a live worker pass
     *  adopted from the queue carries no `_ts`, and a file's older passes loaded by opening its
     *  row (loadRunPasses) used to land AFTER it, which split one run into two rows. */
    private _insertByTime;
    private _progressInflight;
    /**
     * Refresh the page progress ("175 of 530 pages") of the documents this page is still
     * tracking passes for, one read per file (config readIndexProgress, the MCP's
     * prog::<path> record). Runs on the ADOPT_TICK_MS check; a file with nothing tracked is
     * not asked about. Never throws.
     */
    private _refreshPageProgress;
    /** One file's page progress, read now, or null when it has none. For a page without a chat. */
    readPageProgress(projectId: string, storagePath: string): Promise<{
        saved: number;
        total: number | null;
    } | null>;
    /** The page progress to show for a file's row, or null (see _refreshPageProgress). */
    pageProgressFor(storagePath?: string, fileName?: string): {
        saved: number;
        total: number | null;
    } | null;
    private _noteLiveLook;
    /**
     * Settle indexing passes from the queue instead of from their own polls (owner,
     * 2026-11-20): the worker's lanes AND the first passes this client sent. Runs on the
     * ADOPT_TICK_MS check, beside the adoption look.
     *
     * WHY. skapi-js runs every poll on one queue one at a time, each until its request
     * finishes. The worker runs a document's windows in parallel lanes on that one queue, so
     * a lane that finished waited behind every pass ahead of it (measured: passes done at
     * 17:04 shown at 17:06-17:07, one every ~5 s, after a 3-minute first pass).
     *
     * HOW. One compact listing each of the queue's `resolved` and `failed` rows (stubs, no
     * bodies). A tracked pass found there, or one missing from a COMPLETE running+pending look
     * taken after it was adopted (cancelled, removed), is read ONCE by id through the host's
     * csrHistoryItemLookup, the same row a poll's last read returns, and settled through
     * _settleBgOutcome exactly as its poll would have been. A lookup that still says
     * running/pending (the status index lags the table) leaves the pass for the next tick.
     */
    private _settleByListing;
    /** One by-id read of a by-listing pass, then the shared settle. */
    private _settleListedEntry;
    private _adoptWorkerIndexingPasses;
    /** Anything at all suggesting THIS project's indexing may be live: a queued
     *  local entry, a recorded live key (the adopt look just wrote them), or an
     *  attached poll. Gates the passive adopt ladder's climb. */
    private _hasLiveIndexEvidence;
    /** Any of these ids still queued or still polled, i.e. surviving work. */
    private _isTrackingAny;
    /** One live bg-queue item -> a BgTaskEntry, if it is an indexing pass this
     *  client is not already tracking. Returns whether it was adopted. */
    private _adoptWorkerIndexingItem;
    /** Follow the chain on from a background indexing pass that just settled. */
    private _followWorkerIndexingChain;
    /** Best-effort server-side cancel of a bg-queue item that has no bubble (so
     *  cancelQueuedMessage, which drives one, has nothing to act on). */
    private _cancelServerItem;
    drainBgTaskQueue(): void;
    /**
     * Settle one background pass from the outcome of reading it: its poll (drainBgTaskQueue)
     * or a single by-id lookup made by the 10-second queue check (_settleByListing). Both
     * read the same row the same way, so they share this one path: the resolution, the
     * resume/chain follow-up, the failure bubble and run record, and the queue entry's removal.
     * A stopped poll (isPollStopped) leaves the bubble and the entry as they were.
     */
    private _settleBgOutcome;
    /** Fire the consumer's done::-marker hook for a run whose completion this
     *  client knows DETERMINISTICALLY (see the two call sites in
     *  maybeResumeIndexing). Best-effort by contract; identity-checked so a
     *  project switch mid-settle cannot stamp the wrong service. */
    _mintDoneMarker(entry: BgTaskEntry): void;
    /** Short, storable form of an error body for the run:: record. */
    _runErrorText(response: any): string;
    /** Close the records of a run whose pass settled OFF-POLL — the answer came
     *  back as history (hidden tab, dead poll, resume refetch), so none of the
     *  poll-side settle handlers ran. Only for SINGLE-PASS files, where one
     *  settled pass is deterministically the whole run (the same contract as
     *  maybeResumeIndexing's single-pass branch); paged files stay with their
     *  drivers. Outcome is read from the settled bubbles' own flags, which is
     *  all the history mapping left us. Best-effort and idempotent throughout. */
    _flipRunFromSettledEntry(entry: BgTaskEntry): void;
    /** Close the durable run:: record for an ending THIS client observed.
     *  service comes from the ENTRY, not the current identity: unlike the done::
     *  mint above, a status flip must land even if the user switched projects
     *  mid-settle — otherwise the record lies 'working' forever. Best-effort
     *  through upsertIndexRunRecordSafe; the consumer's precedence guard keeps
     *  repeats and races harmless. */
    _flipRunRecord(entry: BgTaskEntry, status: IndexRunStatus, error?: string): void;
    maybeResumeIndexing(entry: BgTaskEntry, response: any, platform: string): void;
    /**
     * Send the next pass of a client-driven file (maybeResumeIndexing) and follow it. A POST
     * that failed on the way may still have been queued, so with a cref it becomes a pending
     * send the discovery listing looks for on the bg queue: found, it is followed like any
     * pass; not found by two complete listings, it is sent once more with a new cref. A
     * refusal, a second miss, or no way to look for it (no cref, no batch reads) ends the
     * chain: run:: says NEXT_PASS_NOT_SENT_TEXT.
     */
    private _sendNextIndexingPass;
    loadHistory(fetchMore?: boolean, token?: number): Promise<void>;
    /**
     * The user cancelled this chip's upload (the widget's per-chip x or "Cancel all
     * uploads"). Stops the bytes now when they are moving (the host's abort), and
     * leaves a flag every later step of uploadSingleAttachment checks, so a cancel
     * that lands between steps (the get-signed-url round trip before the bytes, or
     * the src:: record and the indexing request after them) still stops the file
     * from being indexed and from being attached to the chat turn. A member whose
     * indexing request has already gone out is past cancelling: it shows as an
     * indexing row with its own Stop. Returns false for a chip that is not being
     * uploaded by this session any more.
     */
    cancelAttachmentUpload(att: any): boolean;
    uploadSingleAttachment(att: any, stageId?: string): Promise<Array<{
        name: string;
        url: string;
        storagePath: string;
    }>>;
    uploadPendingAttachments(batchId?: string, stageId?: string): Promise<Array<{
        name: string;
        url: string;
        storagePath?: string;
    }>>;
    stop(): void;
    bumpGate(): void;
}

type ChatUploadFile = {
    path: string;
    name: string;
};
type ChatUpload = {
    id: string;
    at: number;
    platform?: string;
    files: ChatUploadFile[];
};
declare function newChatUpload(files: ChatUploadFile[], at: number, platform?: string): ChatUpload;
/** What to hand postRecord, one after another, to keep this upload. */
declare function chatUploadRecords(upload: ChatUpload, userId: string): any[];
/** The getRecords query for a user's uploads. */
declare const chatUploadQuery: (userId: string) => {
    table: {
        name: string;
        access_group: string;
    };
    index: {
        name: string;
        value: string;
    };
};
/** The uploads behind these records, oldest first. */
declare function chatUploadsOf(records: any[]): ChatUpload[];
declare const chatUploadLabel: (upload: ChatUpload) => string;
/** After the first record is written: the line's time by the server's clock, which the messages
 *  carry (`saved`: what postRecord answered). */
declare function chatUploadTime(at: number, record: any, saved: any): number;
type ChatRow = {
    kind: 'message';
    msg: any;
    index: number;
} | {
    kind: 'upload';
    upload: ChatUpload;
};
/**
 * The conversation as it is drawn: its messages, without the indexing passes the engine keeps among
 * them, and each upload before the first message sent after it. An upload older than the oldest
 * loaded message waits for the page it belongs to (`whole`: there is no older page).
 */
declare function chatRows(messages: any[], uploads: ChatUpload[], o: {
    platform?: string;
    clearedAt?: number;
    whole?: boolean;
}): ChatRow[];

/** Tag on every linked copy's done:: marker. */
declare const LINKED_COPY_TAG = "bq_linked";
/** unique_id prefix of the content claims. */
declare const CONTENT_CLAIM_PREFIX = "cas::";
/** What a linked copy's done:: (or run::) record says about its link. */
type LinkedMarker = {
    /** Storage path of the original whose index this copy shares. */
    original: string;
    /** The claim id the link was made under ("cas::<scope>::<key>"), when recorded. */
    claim?: string;
    /** When the link was written (ms), when recorded. */
    linkedAt?: number;
    /** The copy's own access group, when recorded. */
    group?: string | number | null;
    /** The copy's uploader, when recorded. */
    owner?: string | null;
    /** The content key the copy was linked under, when recorded. */
    contentKey?: string;
};
/** The link a done:: or run:: record's `data` describes, or null when it is not a linked copy's. */
declare function linkedMarkerOf(data: any): LinkedMarker | null;
/** The last segment of a storage path. */
declare function fileNameOf(path: string): string;
type CopyStatusKind = 'linked' | 'waiting' | 'original_failed' | 'original_removed';
type CopyStatus = {
    kind: CopyStatusKind;
    /** Storage path of the original. */
    original: string;
    /** The chip's text. */
    label: string;
    /** The chip's tooltip. */
    title: string;
    /** True for the two states in which the copy has no index anyone can search (red). */
    broken: boolean;
};
/** What the original's own markers say, for copyStatusOf. */
type OriginalState = {
    /** The original has a done:: marker of its own (not a linked one). */
    done?: boolean;
    /** Its newest run:: record's status, when there is one. */
    run?: string;
    /** The content key its own done:: marker records (the MCP writes it when the original
     *  finishes), when known. Different from the copy's: the original now holds other content. */
    contentKey?: string;
};
/**
 * A linked copy's status for the Files page and the widget:
 *   'original_removed'  its claim id is not among the live claims (the original was deleted,
 *                       or reset and not indexed again), or the original has no markers left;
 *   'original_failed'   the original's newest run ended in an error or was cancelled;
 *   'waiting'           the original is still being indexed;
 *   'linked'            the original is indexed: search and totals count the content once.
 * `liveClaims` is the set of live "cas::" ids (listContentClaims), or null when it could not
 * be read: then the claim is not used as evidence either way.
 */
declare function copyStatusOf(marker: LinkedMarker, original?: OriginalState | null, liveClaims?: Set<string> | null): CopyStatus;
/** "1 copy" / "3 copies": the chip on an original. */
declare function copyCountLabel(n: number): string;
/** The tooltip of an original's copy chip, naming the copies. */
declare function copyCountTitle(copies: string[]): string;
/** Copies per original, oldest link first: Map(original path -> copy paths). */
declare function copiesByOriginal(linked: Map<string, LinkedMarker> | {
    [path: string]: LinkedMarker;
}): Map<string, string[]>;
/**
 * A short duration for a link ("0.4 s", "1.9 s", "12 s", then formatIndexDuration's words).
 * A link takes about a second, so the whole-second helper would print nothing for it.
 */
declare function formatLinkDuration(ms?: number): string;
/** The chat indexing row's line for a linked copy: "Same content as A: linked in 0.4 s, no AI used". */
declare function linkedRowLabel(original: string, ms?: number): string;
/**
 * A linked pass's answer, as the worker writes it ("[skapi] Same content as "A.tif": linked
 * to its index in 1.9 s, no AI used. ..."), read back: { original (the file NAME it gives),
 * ms }, or null for any other text.
 */
declare function parseLinkedReply(text: any): {
    original: string;
    ms?: number;
} | null;
/** Who sends the copies again: the signed-in user, and whether they own the project. */
type PromotionActor = {
    userId?: string | null;
    isProjectOwner?: boolean;
};
/**
 * The linked copies `actor` may send to indexing again (review 2026-11-26): every copy for the
 * project owner, otherwise only the copies the actor uploaded (the marker's copy_owner). Another
 * user's copy is never re-indexed from this user's session: it would read that user's file
 * (perhaps a private one) and write its index under this user's records and upload group. A copy
 * left out keeps its link; once the original holds other content the server answers it as having
 * no index, the Files page shows it red ("Original removed or failed") and its Reindex fixes it.
 */
declare function promotableCopies(linked: Map<string, LinkedMarker> | {
    [path: string]: LinkedMarker;
}, actor: PromotionActor): Map<string, LinkedMarker>;
/**
 * The copies to send again when originals go away (a delete, a folder delete, an Overwrite
 * of an original), per original, oldest first. The first copy of each list becomes the new
 * original (one real AI run, sent with the share flag so it claims the content); the others
 * are sent after it and link to it. Copies that are themselves being removed are left out, and
 * with `actor`, the copies that user may not re-index (promotableCopies).
 * `removed`: the storage paths going away; `removedFolders`: folder paths whose whole
 * content goes away.
 */
declare function copiesToPromote(linked: Map<string, LinkedMarker> | {
    [path: string]: LinkedMarker;
}, removed: string[], removedFolders?: string[], actor?: PromotionActor | null): {
    original: string;
    copies: string[];
}[];
/**
 * The live content claim ids of a project ("cas::..."), from one prefix listing of unique
 * ids (open to every signed-in caller, whatever group the claim is in), or null when it
 * could not be read or was cut off (then absence proves nothing).
 */
declare function listContentClaims(skapi: any, service: string, maxPages?: number): Promise<Set<string> | null>;
/**
 * Every linked copy of a project, fresh: Map(copy path -> LinkedMarker), from the done::
 * markers tagged "bq_linked". Null when it could not be read. Used before a delete or an
 * Overwrite, where a 30-second-old sweep could miss a copy linked a moment ago.
 */
declare function listLinkedCopies(skapi: any, service: string, maxPages?: number): Promise<Map<string, LinkedMarker> | null>;
type IdenticalFileEntry = {
    path: string;
    group?: any;
    uploader?: string | null;
    indexed?: boolean;
    indexed_at?: number | null;
};
type IdenticalGroup = {
    content_key: string;
    original: IdenticalFileEntry;
    copies: IdenticalFileEntry[];
};
type IdenticalScan = {
    complete: boolean;
    scanned: number;
    total: number;
    groups: IdenticalGroup[];
    skipped?: {
        path: string;
        reason: string;
    }[];
};
/**
 * The owner's scan for identical files that are indexed separately (MCP
 * /internal/identical-files). Calls again while the server says it is not complete (each
 * call keeps what the last one read), up to `maxCalls`. `onProgress` hears each answer.
 * Rejects with the server's words when it refuses (not the owner, no session).
 */
declare function findIdenticalFiles(args: {
    service: string;
    owner?: string;
    maxCalls?: number;
    budgetS?: number;
    onProgress?: (scan: IdenticalScan) => void;
}): Promise<IdenticalScan>;
/**
 * Link one copy to an original the owner confirmed (MCP /internal/identical-link, no AI):
 * the copy's own index is removed and it shares the original's. Resolves to the server's
 * answer ({ linked: true, ... }) or { linked: false, reason } when it was refused. Never
 * rejects.
 */
declare function linkIdenticalFile(args: {
    service: string;
    owner?: string;
    copy: string;
    original: string;
}): Promise<{
    linked: boolean;
    reason?: string;
    [k: string]: any;
}>;
/** Plain words for identical-link's refusal reasons. */
declare function identicalLinkReasonText(reason?: string): string;

export { AI_PLATFORMS, ANSWER_MODES, ANSWER_MODE_HINTS, ANSWER_MODE_LABELS, ANSWER_MODE_OPTIONS, ANSWER_MODE_SETTING_LABEL, ANSWER_NOT_LOADED_NOTE, type AiAgentPlatform, type AiPlatformName, type AnchorBoxEl, type AnchorRowEl, type AnswerMode, type AttachmentFailureGroup, type AttachmentParser, type AttachmentSaveInfo, BG_INDEXING_QUEUE_SUFFIX, BOM, BOM_EXTS, type BgTaskEntry, type BoundedChatOptions, type BuildDisplayListOptions, type BuildIndexingUserMessageOptions, CHAT_ACTIVITY_ROTATE_MS, CHAT_ACTIVITY_TEXT_QUIET_MS, CHAT_GREETING_MAX_LENGTH, CLAUDE_INPUT_CAP_RATIO, CLAUDE_PER_REQUEST_INPUT_CAP, CONTENT_CLAIM_PREFIX, CONTEXT_WINDOW_BY_MODEL, CONTEXT_WINDOW_DEFAULT, type CallClaudeWithMcpParams, type ChatActivity, type ChatActivityStep, type ChatEngineConfig, type ChatGreetingParams, type ChatGreetingParts, type ChatHost, type ChatIdentity, type ChatMessage, type ChatRow, ChatSession, type ChatState, type ChatStreamWiring, type ChatSystemPromptParams, type ChatTurnContext, type ChatUpload, type ChatUploadFile, type ChatWindowShown, type Citation, type CitationLinkPart, type ClaudeMcpServerRequest, type ClaudeMcpToolConfig, type ClaudeMessage, type ClaudeRole, type ClaudeTextPart, type ComposedUserMessage, type CopyStatus, type CopyStatusKind, DATA_TOOL_NAMES, DEFAULT_ANSWER_MODE, DEFAULT_CLAUDE_MODEL, DEFAULT_CONTEXT_WINDOW, DEFAULT_GEMINI_MODEL, DEFAULT_GROK_MODEL, DEFAULT_MODEL_BY_PLATFORM, DEFAULT_OPENAI_MODEL, DEFAULT_SHARE_IDENTICAL_FILES, DEFAULT_SKIP_DUPLICATE_FILES, DEFAULT_UPLOAD_ACCESS_GROUP, DEFAULT_WEB_ACCESS, DUPLICATE_LOOKUP_LIMIT, DUPLICATE_LOOKUP_MAX_CANDIDATES, DUPLICATE_LOOKUP_TIMEOUT_MS, type DisplayEntry, type DuplicateUploadFile, type DuplicateUploadMatch, EMPTY_INDEXING_REPLY, EXPIRED_ATTACHMENT_URL_HOST, EXPIRED_ATTACHMENT_URL_ORIGIN, EXPIRED_LINK_REFRESH_EXPIRES_SECONDS, EXT_CONTENT_TYPES, type EncodingClass, type ExtractDirective, FILE_GROUP_HEADER, FILE_INDEX_LABELS, FOLDER_ACCESS_GROUPS_KEY, type FileIndexState, type FileIndexStatus, type FillHistoryViewportOptions, GEMINI_INTERACTIONS_API_URL, GROK_RESPONSES_API_URL, HISTORY_BUDGET_RATIO, HISTORY_FILL_SLACK_PX, HISTORY_TOKEN_BUDGET, HTML_EXTS, HTML_HEAD_WINDOW, IMAGE_PREVIEWS_PER_MESSAGE, INDEXING_COMPLETE_MARKER, INDEXING_MAX_OUTPUT_TOKENS, INDEX_PAGES_PER_PULL, INDEX_ROWS_STEP, INDEX_RUN_PAGE_LIMIT, INDEX_RUN_RECHECK_MAX, INDEX_STOPPED_REASON, INLINE_LINK_GLYPH, INLINE_LINK_UNAVAILABLE_GLYPH, INLINE_LINK_UNAVAILABLE_SUFFIX, INPUT_CAP_RATIO, type IdenticalFileEntry, type IdenticalGroup, type IdenticalScan, type ImagePreviewContext, type IndexQueueIdentity, type IndexQueueSnapshot, type IndexQueueWatchHandle, type IndexQueueWatchOptions, type IndexResetResult, type IndexRunInfo, type IndexRunPatch, type IndexRunReader, type IndexRunStatus, type IndexStep, type IndexingAttachmentInfo, type IndexingFileRef, type IndexingGroup, type IndexingGroupStatus, type IndexingRequestRef, type IndexingSystemPromptParams, type InlineLinkContext, type InlineLinkMarkupOptions, type InlineLinkPart, LINKED_COPY_TAG, LINK_LABEL_MAX_DISPLAY_CHARS, LINK_REFRESH_WINDOW_MS, LOOK_DEADLINE_MS, LOOK_FAST_MS, LOOK_SLOW_MS, LOOK_STALE_MS, type LinkedMarker, type LiveStreamUpdate, type LookOutcome, type LookRequest, LookScheduler, type LookTrigger, MAX_CONCURRENT_BG_POLLS, MAX_HISTORY_FILL_PAGES, MAX_HISTORY_MESSAGES, MAX_OUTPUT_BY_MODEL, MAX_OUTPUT_TOKENS, MAX_PARSED_CONTENT_CHARS, MAX_UPLOAD_ACCESS_LEVEL, MCP_NAME, MINT_CACHE_GENERATION, MIN_INPUT_TOKEN_BUDGET, MIN_PER_REQUEST_INPUT_CAP, MIN_UPLOAD_ACCESS_LEVEL, type MapHistoryOptions, type MissingContent, NOT_SENT_TEXT, NO_DATA_TOOL_MARK, NO_TEXT_NOTE, type NamedUploadAccessGroup, OUTPUT_TOKEN_RESERVE, OVERWRITE_QUESTION, type OpenAIMessage, type OpenItem, type OpenItemInit, type OriginalState, PAGE_TEXT_TABLE, POLL_INTERVAL, PRESIGN_SAFETY_MARGIN_MS, PREVIEWABLE_IMAGE_CONTENT_TYPES, PREVIEW_BROWSER_CACHE_SECONDS, PREVIEW_LAYOUT_BOX_SELECTOR, PREVIEW_URL_EXPIRES_SECONDS, PROJECT_SETTINGS_ACCESS_GROUP, PROJECT_SETTINGS_TABLE, PROJECT_SETTINGS_UNIQUE_ID, type PageOptions, type ParsedAiAgent, type PinnedDispatchContext, type PreviewImageEl, type ProjectAccessSetting, type ProjectSettingsData, type ProjectSettingsReader, type PromotionActor, type QueuedIndexPass, RENDER_FROM_TOKEN, REQUEST_GONE_TEXT, REQUEST_UNREACHABLE_TEXT, RETRIEVAL_NOTES_MAX, RETRIEVAL_NOTES_TOKEN_BUDGET, RETRIEVAL_NOTE_MAX_CHARS, RETRIEVAL_NOTE_MAX_ITEMS, RETRIEVAL_NOTE_PREFIX, RTF_EXTS, RUN_RECORD_WORKING_STALE_MS, type RenderableInlineLink, type RescueDecisionContext, type RetrievalHit, type RetrievalNote, type RowAnchor, type RunStubInfo, SHARE_IDENTICAL_FILES_KEY, STREAM_POLL_INTERVAL, type ScrollAnchor, type ScrollAnchorOptions, type SseChunk, type SseParser, type SseProvider, type SseSnapshot, type SseToolCall, type StoredCopyDescription, type StoredCopyIndexing, type StoredFileInfo, type StoredFileLink, type StreamDispatchContext, TOOL_AND_RESPONSE_BUFFER, type TerminalContext, UNANSWERED_TURN_NOTE, UPLOAD_ACCESS_GROUPS, UPLOAD_ACCESS_HINTS, UPLOAD_ACCESS_LABELS, UPLOAD_ACCESS_OPTIONS, UPLOAD_CANCELLED_MESSAGE, type UploadAccessGroup, type VisionProfile, XML_EXTS, __resetSplitHistoryState, accessSettingForPathFrom, accessSettingFrom, adoptLiveTextIntoRunningRow, adoptLocalAnswerIntoPage, answerModeFrom, answerUsedNoDataTool, applyEncodingDeclaration, applyRetrievalNotes, asAiPlatform, asksUploadAccessForPathFrom, asksUploadAccessFrom, bgIndexingQueueName, buildAiAgentValue, buildBoundedChatMessages, buildChatDisplayList, buildChatGreeting, buildChatSystemPrompt, buildDisplayExpiredAttachmentHref, buildHistoryItemFullId, buildIndexingContinueMessage, buildIndexingMediaContinueTemplate, buildIndexingMediaMessage, buildIndexingRenderContinueTemplate, buildIndexingRenderMessage, buildIndexingSystemPrompt, buildIndexingUserMessage, buildIndexingWindowMessage, cachedProjectSettings, callClaudeWithMcp, callClaudeWithPublicMcp, callOpenAIWithPublicMcp, callWirePlatformWithPublicMcp, canUploadAtAccessGroup, canonicalizePathForm, chatActivityLine, chatActivityOf, chatCacheKey, chatEffortFields, chatEngineConfig, chatGreetingFrom, chatRows, chatStarterQuestions, chatStreamWiring, chatUploadLabel, chatUploadQuery, chatUploadRecords, chatUploadTime, chatUploadsOf, chatWindowCut, citationFileName, citationLinkPart, citationsFor, classifyInlineLink, clearAttachmentParsers, clearImagePreviewCache, clearProjectSettings, closeUnansweredTurns, composeUserMessage, configureChatEngine, configureProjectSettings, contentTypeForExt, copiesByOriginal, copiesToPromote, copyCountLabel, copyCountTitle, copyStatusOf, createHistoryFiller, createIndexRunReader, createInlineLinkRegex, createScrollAnchor, createSseParser, createTopPull, crefSupported, csrEnvelopeError, describeStoredCopy, encodePathSegments, encodingClassForExt, ensureHtmlCharset, ensureXmlEncoding, escapeInlineHtml, escapeRtfNonAscii, estimateMessageTokens, estimateTextTokens, extOf, extractClaudeText, extractLastUserTextFromRequest, extractOpenAIText, extractRemotePathFromAttachmentHref, extractRetrievalNote, fetchLiveIndexingKeys, fileExt, fileGroupHeader, fileIndexStatus, fileNameOf, fillHistoryViewport, filterListByClearHorizon, findAttachmentParser, findDuplicateUpload, findIdenticalFiles, folderAccessGroupForPathFrom, folderAccessGroupsFrom, formatChatTimestamp, formatDuration, formatIndexDuration, formatLinkDuration, formatRetrievalNote, getAttachmentParsers, getChatHistory, getContextWindow, getErrorMessage, getExpiredAttachmentVisiblePath, getInputTokenBudget, getMaxOutputTokens, getModelContextWindow, getProjectContextWindow, getSplitChatHistory, getVisionProfile, groupAttachmentFailures, hasBom, hydrateImagePreviews, identicalLinkReasonText, imageUrlsIn, indexDoneUniqueId, indexGroupDurationLabel, indexGroupLinkedLabel, indexGroupMissingText, indexRunOf, indexRunStopped, indexScopeKey, indexingAccessGroup, indexingAccessGroupLiteral, isAiPlatform, isAuthExpiredError, isBgIndexingQueue, isCsrStatusEnvelope, isDataToolName, isDuplicateCandidateId, isErrorResponseBody, isFileQueued, isHttpUrlLike, isImageVisionFile, isIndexingRequestText, isLinkUnavailable, isMediaFile, isNonRetryableRequestError, isNotExistsError, isOfficeFile, isPagedReadFile, isPreviewableImagePath, isProviderApiKeyError, isResponsesPlatform, isRetriedFailure, isRetrievalNote, isReturnTrigger, isServerExtractable, isServiceDbAttachmentHref, isTransportFailure, isTurnSubmitting, isUploadAccessLevel, isUploadCancelledError, isWindowedReadFile, joinClaudeText, leadingFileLink, linkIdenticalFile, linkTitle, linkUnavailableKeyForHref, linkUnavailableKeyForPath, linkUnavailableKeysForPath, linkedMarkerOf, linkedRowLabel, listClaudeModels, listContentClaims, listIndexSteps, listLinkedCopies, listOpenAIModels, listQueuedIndexPasses, listedRequestText, liveSafePrefix, loadProjectSettings, looksLikeRtf, makeExtractPlaceholder, mapHistoryListToMessages, markImagePreviewStale, mayKeepStreamedAnswer, md5OfFile, mediaFileKind, mediaTimeFragment, messageTimeMs, mimeTypeOfFile, mimeTypeOfName, mintCacheBustStamp, missingContentOf, missingContentText, needsBomForExt, newChatUpload, newClientRef, nextPlace, normalizeAnswerMode, normalizeAttachmentPathCandidate, normalizeChatGreeting, normalizeExt, normalizeFolderPath, normalizeProjectAccessSetting, normalizeShareIdenticalFiles, normalizeSkipDuplicateFiles, normalizeStoredPathTarget, normalizeTextContent, normalizeTrailingInlineToken, normalizeUploadAccessGroup, normalizeWebAccess, noteChatActivity, notifyAgentSaveAttachment, olderChatWindow, olderHistorySource, oldestChatTime, pageOptions, parseAiAgentValue, parseAttachmentContent, parseIndexingLabel, parseIndexingRequestText, parseLinkedReply, patchProjectSettings, peekImagePreviewUrl, pendingLinkStart, plainFileName, platformApiUrl, prepareDownloadText, presignExpiryEpochMs, previewImageContentType, previewLayoutBox, previewMintCacheToken, previewableExtOf, primeProjectSettings, projectAccessSetting, projectAccessSettingForPath, projectAnswerMode, projectAsksUploadAccess, projectAsksUploadAccessForPath, projectChatGreeting, projectFolderAccessGroups, projectSettingsSettled, projectShareIdenticalFiles, projectSkipDuplicateFiles, projectUploadAccessGroup, projectUploadAccessGroupForPath, projectWebAccess, promotableCopies, providerBodyWasRead, providerDocument, queueFileIndexReset, readExpiredAttachmentHref, readIndexSteps, readPages, readStoredFileMeta, readyProjectSettings, reconcilerReadsEnabled, recordAccessGroupOf, registerAttachmentParser, registerModelContextWindows, releaseServerRunMint, renderInlineLinkHtml, repairUrlEntities, repairUrlWhitespace, requestIdTimeMs, resetFileIndexOnServer, resolveAnswerMode, resolveImagePreviewUrl, resolveSkipDuplicateFiles, resolveWebAccess, retrievalNoteFromText, retrievalNoteOfAnswer, runIndexUniqueId, runRecordDurationMs, runSettleSideEffect, safeDecodeURIComponent, sameAsStored, sanitizeAttachmentLinksForHistory, setProjectContextWindow, setProjectSettings, sha1Hex, shareIdenticalFilesFrom, shouldRescueInFlightMessage, sideEffectDone, skapiSupportsStreaming, skipDuplicateFilesEnabled, skipDuplicateFilesFrom, splitLabelForFit, statusPushEnabled, statusPushLive, stopResponseLabel, storedFileInfo, storedFileLink, storedFileLinkPart, streamRecoveryEnabled, streamRecoveryLabels, streamRecoveryPhase, stripFileBlocksFromHistory, transformContentWithImages, transformContentWithOpenAIImages, truncateLabelForDisplay, typewriterResumeIndex, uploadAccessGroupForPathFrom, uploadAccessGroupFrom, uploadAccessGroupOfRecord, uploadAccessHint, uploadAccessLabel, uploadAccessLevelOf, upsertIndexRunRecordSafe, wallClockNow, warmQueuedReset, webAccessEnabled, webAccessFrom, withoutWrittenNote };
