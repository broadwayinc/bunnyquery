/**
 * AI request builders + dispatch transport (framework-agnostic).
 *
 * Ported from www.skapi.com/src/code/ai_agent.ts. The only changes vs the
 * original are dependency-injection seams:
 *   - `skapi.clientSecretRequest*`  -> resolveForwardRequest*() in config.ts,
 *                                    which dispatches through the host's
 *                                    `forwardRequest*` keys (the only ones read)
 *   - MCP endpoint URL              -> chatEngineConfig().mcpBaseUrl
 *   - `poll` on each request        -> pollOpt() (set per consumer; see config.ts)
 *   - Vue `reactive`/`ref` removed  (bgTaskQueue is app-level
 *                                    state that stays in the consumer, not here;
 *                                    only the BgTaskEntry TYPE lives here)
 */
import { withoutWrittenNote } from './retrieval_memory';
import { platformApiUrl, type AiPlatformName } from './platforms';
import { buildIndexingSystemPrompt, buildIndexingUserMessage, buildIndexingContinueMessage, buildIndexingRenderMessage, buildIndexingRenderContinueTemplate, buildIndexingMediaMessage, buildIndexingMediaContinueTemplate, buildIndexingWindowMessage } from './prompts';
import { fileExt, imageUrlsIn } from './file_name';
import { isServerExtractable, isPagedReadFile, isImageVisionFile, mediaFileKind, isWindowedReadFile, makeExtractPlaceholder, makeRenderPlaceholder, makeWindowPlaceholder, RENDER_PAGES_PER_WINDOW, type ExtractDirective, type FileUrlDirective } from './office';
import { readPages } from './paging';
import { chatEngineConfig, resolveForwardRequest, resolveForwardRequestHistory, pollOpt, windowedIndexingEnabled, liveStreamingEnabled, liveStreamingSocketEnabled, resolveWebAccess, resolveAnswerMode, statusPushEnabled } from './config';
import { type AnswerMode, type UploadAccessGroup, projectShareIdenticalFiles, normalizeUploadAccessGroup } from './project_settings';
import { csrEnvelopeError } from './errors';
import { joinClaudeText, type ClaudeTextPart } from './sse';
import type { ChatIdentity } from './host';
// Output sizing lives in budget.ts so the request cap and the reserve the input
// budget subtracts cannot drift; getMaxOutputTokens also clamps per model.
import { getMaxOutputTokens, getModelContextWindow } from './budget';

export const ANTHROPIC_MESSAGES_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_MODELS_API_URL = 'https://api.anthropic.com/v1/models';
const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_MCP_BETA = 'mcp-client-2025-11-20';
const ANTHROPIC_WEB_FETCH_BETA = 'web-fetch-2025-09-10';
const ANTHROPIC_PROMPT_CACHING_BETA = 'prompt-caching-2024-07-31';
const ANTHROPIC_BETA_HEADER = `${ANTHROPIC_MCP_BETA},${ANTHROPIC_WEB_FETCH_BETA},${ANTHROPIC_PROMPT_CACHING_BETA}`;
const WEB_FETCH_MAX_USES = 40;
const WEB_FETCH_MAX_CONTENT_TOKENS = 200000;
// The web tools a chat turn and an indexing pass share, built in one place so the two
// cannot drift in how they spell them. A CHAT turn carries them only when the
// project's web switch is on (see webToolsForChat); an INDEXING pass keeps them
// unconditionally, as it always has.
const claudeWebFetchTool = () => ({
	type: 'web_fetch_20250910',
	name: 'web_fetch',
	max_uses: WEB_FETCH_MAX_USES,
	citations: { enabled: true },
	max_content_tokens: WEB_FETCH_MAX_CONTENT_TOKENS,
});

// Chat turns only, beside web_fetch: web_fetch opens an address that is already in the
// conversation, web_search finds one. The basic version, which every Claude model takes;
// the later ones run the search inside code execution, which Haiku 4.5 does not take.
// Generally available, so it needs no beta header. Each search is billed to the key's account.
const claudeWebSearchTool = () => ({
	type: 'web_search_20250305',
	name: 'web_search',
});
/**
 * Projects whose Claude account refuses web_search: an administrator can switch it off in
 * the Claude Console, and Claude then refuses the WHOLE request (HTTP 400), not the search.
 * Memory only: a reload tries again, so switching it back on there needs nothing here.
 */
const claudeWebSearchOff = new Set<string>();

export const OPENAI_RESPONSES_API_URL = 'https://api.openai.com/v1/responses';
const OPENAI_MODELS_API_URL = 'https://api.openai.com/v1/models';
const DEFAULT_OPENAI_IMAGE_DETAIL = 'auto';
const OPENAI_WEB_SEARCH_ENABLED = true;
const OPENAI_WEB_SEARCH_EXTERNAL_WEB_ACCESS = true;
const openaiWebSearchTool = () => ({
	type: 'web_search',
	external_web_access: OPENAI_WEB_SEARCH_EXTERNAL_WEB_ACCESS,
});
/**
 * The web tool list of a CHAT turn: the provider's tools when the switch is on,
 * nothing when it is off. Off is the default (project_settings.ts
 * DEFAULT_WEB_ACCESS): the answer then comes from the project's files and
 * database alone, which is what the grounding rules promise. The switch is
 * resolved by the caller (resolveWebAccess: the project's `web_access` setting
 * is the ceiling, a host option may only restrict) so this stays a pure
 * function of it.
 */
const webToolsForChat = (platform: AiPlatformName, webAccess: boolean | undefined, service: string): any[] => {
	if (webAccess !== true) return [];
	if (platform === 'claude') return claudeWebSearchOff.has(service) ? [claudeWebFetchTool()] : [claudeWebSearchTool(), claudeWebFetchTool()];
	if (platform === 'grok') return [{ type: 'web_search' }];
	// Google refuses the whole request when the key's project has no billing and google_search
	// is listed; skapi's worker then sends it once more without that tool.
	if (platform === 'gemini') return [{ type: 'google_search' }, { type: 'url_context' }];
	return OPENAI_WEB_SEARCH_ENABLED ? [openaiWebSearchTool()] : [];
};
export const MCP_NAME = 'BunnyQuery';

// The model a project uses when it never picked one (the settings page shows the same
// constants). Owner's choice 2026-10-19: Haiku 5.5 on Claude, GPT-6 Luna on OpenAI (both
// have rows in budget.ts: 1,000,000 / 1,050,000 context, 128,000 output). Before that,
// 2026-10-12 to 2026-10-19: Sonnet 5.5 and GPT-6.1 Sol.
export const DEFAULT_CLAUDE_MODEL = 'claude-haiku-5-5';
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
// Not 4.7: xAI runs every 4.7 request three times, so each record is saved three times. Not 4.3:
// it hangs when it has to save a full page of rows (both measured 2026-12-22).
export const DEFAULT_GROK_MODEL = 'grok-4.6';

/** The model a project on `platform` uses when it never picked one. */
export const DEFAULT_MODEL_BY_PLATFORM: Record<AiPlatformName, string> = {
	claude: DEFAULT_CLAUDE_MODEL,
	openai: DEFAULT_OPENAI_MODEL,
	gemini: DEFAULT_GEMINI_MODEL,
	grok: DEFAULT_GROK_MODEL,
};

const mcpUrl = () => chatEngineConfig().mcpBaseUrl;

/**
 * The MCP endpoint an INDEXING pass points at.
 *
 * Same server, same auth, same tools it can actually call: `?profile=index` only narrows
 * the tools/list the model is SHOWN. An indexing pass reads one window of one file and
 * writes records for it, so being told about deleteRecords, exportRecordsToFile,
 * writeReport, getTemporaryUrl, getProfile and getProjectInfos costs about 2,400 tokens
 * on every pass of every file and buys nothing: there is no user attached to hand a
 * download or a report to, and re-index clears old records server-side before the pass
 * runs. Measured: 30,577 B -> 20,755 B.
 *
 * A CHAT turn keeps the full list and always will. It is open ended, a person can ask
 * for anything, and a tool that is missing from the list is a dead end the model cannot
 * reason its way out of.
 *
 * Degrades in both directions, which is why it is a query param: an MCP server that
 * predates it ignores the parameter and serves the full list, and a client that predates
 * it just sends no parameter. Neither needs the other deployed first.
 */
/**
 * Append query parameters to an MCP endpoint, preserving any the base already carries.
 *
 * An explicit path before the query. The configured base has no trailing slash
 * ("https://mcp-dev.broadwayinc.computer"), and appending "?profile=index" straight onto an
 * authority with no path yields a URL that is legal but that intermediaries and clients
 * normalise inconsistently. "/?profile=index" is unambiguous everywhere.
 *
 * Every parameter here is a HINT the server may ignore, which is what lets the two sides
 * deploy in either order: a server that predates one ignores it, and a client that predates
 * it sends nothing. The worker strips the whole query before appending its own /internal
 * paths (_mcp_endpoint_and_token), so nothing added here reaches those routes.
 */
function withMcpParams(base: string, params: Record<string, string | number | undefined>): string {
	if (!base) return base;
	const pairs = Object.keys(params)
		.filter(k => params[k] !== undefined && params[k] !== null && params[k] !== '')
		.map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k])));
	if (!pairs.length) return base;
	const [addr, existing] = base.split('?');
	// Only supply the missing root path. Appending a slash to a base that ALREADY has a
	// path would change where the request lands on a server mounted under one.
	const hasPath = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/./i.test(addr);
	const path = hasPath ? addr : addr.replace(/\/+$/, '') + '/';
	return path + '?' + (existing ? existing + '&' : '') + pairs.join('&');
}

/**
 * How large a page of a paginated tool result this model can afford.
 *
 * The server slices big results into pages and the model spends one round trip per page, so
 * the page size sets how long reading a large record set takes: 1000 spreadsheet records is
 * 74 round trips at the server's floor of 10,000 chars and 13 at 60,000. The server cannot
 * know which model is on the other end of an MCP connection, so it is told.
 *
 * The MODEL's own ceiling, not getContextWindow(): the project's context-window setting
 * budgets this client's FIRST request, while these pages accumulate in the provider's
 * server-side tool loop, which runs against what the model can actually hold.
 */
const mcpContextParam = (platform: AiPlatformName, model?: string) =>
	getModelContextWindow(platform, model);

/**
 * Gemini's own MCP client gives one tool call 10 seconds and then drops the whole answer, so its
 * address asks the server to reply within `wait` seconds even when the tool is still working
 * (mcp slow-calls.js). Undefined, so absent from the address, for every other platform.
 */
const mcpSlowCallWait = (platform: AiPlatformName) => platform === 'gemini' ? 6 : undefined;

const mcpIndexingUrl = (platform: AiPlatformName = 'openai', model?: string) =>
	withMcpParams(mcpUrl(), { profile: 'index', ctx: mcpContextParam(platform, model), wait: mcpSlowCallWait(platform) });
// A CHAT turn asks the server for its `chat` profile: the data tools only (reads and the
// record writes a user may ask for), with readFileContent worded for reading rather than
// indexing, and none of the owner, hosting, ticket, secret-key or user-management tools. The
// server treats a profile as a narrowing of what the caller may see, so it is safe on the
// anonymous /p/ route too. Reliability plan 4.2 (2026-10-12).
//
// `turn` names the user's message this request answers. The server deletes files only in a later
// message than the one it asked in (mcp file-delete.js), and offers deleting only when it is there.
const mcpChatUrl = (endpointUrl: string, platform: AiPlatformName, model?: string, turn?: ChatTurnContext) =>
	withMcpParams(endpointUrl, { profile: 'chat', ctx: mcpContextParam(platform, model), wait: mcpSlowCallWait(platform), turn: turn?.message });

/**
 * Where a chat turn's MCP tools point, and what they authenticate with.
 *
 * A SIGNED-IN turn uses the server's root endpoint with the literal
 * '$ACCESS_TOKEN', which the backend substitutes from the caller's
 * `x-access-token` header before the request leaves for the provider.
 *
 * An ANONYMOUS turn has no such header, so that substitution yields an EMPTY
 * credential: `authorization_token: ""` for Claude, `Bearer ` for OpenAI. That is
 * worse than sending none. The MCP server cannot identify a project from an empty
 * token, so every tool call 401s — and a pass whose calls all 401 is exactly what
 * the polling worker classifies as an auth outage, which STOPS the chain. A
 * provider that validates the field would reject the whole request before that.
 *
 * So an anonymous turn points at the project-scoped endpoint `/p/<project id>`
 * and sends NO credential. That route is anonymous by construction: read-only,
 * one project, public records only, and a bearer on it is ignored rather than
 * honoured.
 *
 * The project id is the PUBLIC compound token, matching the route's own pattern
 * and the form the tools accept; the raw regional code would not match.
 */
function mcpEndpointFor(
	anonymous: boolean | undefined,
	publicProjectId: string | undefined,
	service: string,
): { url: string; token?: string } {
	if (!anonymous) return { url: mcpUrl(), token: '$ACCESS_TOKEN' };
	const project = publicProjectId || service;
	return { url: String(mcpUrl()).replace(/\/+$/, '') + '/p/' + project };
}
// Every request below is built with `secretName` and sent through here. Which of
// the host's two transport families it reaches, and the rename back to
// `clientSecretName` for a host on the old one, is decided in resolveForwardRequest
// and nowhere else, so no builder ever spells the old name.
const forwardRequest = (opts: any) => resolveForwardRequest()(neutralizeConversation(opts));

/**
 * The backend fills $CLIENT_SECRET, $ACCESS_TOKEN and $ID_TOKEN into the strings of a
 * request. Conversation text (what a user typed, earlier turns, the system text) must never
 * be filled in: typed "$ACCESS_TOKEN" would put the user's own sign-in token into the model's
 * context and the saved chat, and "$CLIENT_SECRET" the project's key wherever its secret is
 * not header-only. So in `messages`, `input` and `system` a word joiner (U+2060, invisible,
 * read the same by the model) goes after the "$", and the backend no longer sees the token.
 * Headers, `tools` and `mcp_servers` are left alone: the engine's own $ACCESS_TOKEN lives there.
 */
const CONVERSATION_FIELDS = ['messages', 'input', 'system'];
const SERVER_PLACEHOLDER_RE = /\$(CLIENT_SECRET|ACCESS_TOKEN|ID_TOKEN)/g;

function neutralizePlaceholders(value: any): any {
	if (typeof value === 'string') {
		if (value.indexOf('$') === -1) return value;
		return value.replace(SERVER_PLACEHOLDER_RE, (_m: string, name: string) => '$⁠' + name);
	}
	if (Array.isArray(value)) {
		let changed = false;
		const out = value.map((item) => {
			const next = neutralizePlaceholders(item);
			if (next !== item) changed = true;
			return next;
		});
		return changed ? out : value;
	}
	if (value && typeof value === 'object') {
		let out: Record<string, any> | null = null;
		for (const key of Object.keys(value)) {
			const next = neutralizePlaceholders(value[key]);
			if (next !== value[key]) {
				if (!out) out = { ...value };
				out[key] = next;
			}
		}
		return out || value;
	}
	return value;
}

export function neutralizeConversation(opts: any): any {
	const data = opts && opts.data;
	if (!data || typeof data !== 'object' || Array.isArray(data)) return opts;
	let nextData: Record<string, any> | null = null;
	for (const field of CONVERSATION_FIELDS) {
		if (!(field in data)) continue;
		const next = neutralizePlaceholders(data[field]);
		if (next !== data[field]) {
			if (!nextData) nextData = { ...data };
			nextData[field] = next;
		}
	}
	return nextData ? { ...opts, data: nextData } : opts;
}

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
export type ChatStreamWiring = {
	/** Spread into the forwardRequest OPTIONS (skapi's relay switch). `realtime`
	 *  belongs here and never in `body`: it is skapi's, not the destination's. */
	transport: { stream?: true; realtime?: true };
	/** Spread into `data` (the destination's own switch). */
	body: { stream?: true };
};
const CHAT_STREAM_ON: ChatStreamWiring = Object.freeze({
	transport: Object.freeze({ stream: true as true }),
	body: Object.freeze({ stream: true as true }),
}) as ChatStreamWiring;
const CHAT_STREAM_OFF: ChatStreamWiring = Object.freeze({
	transport: Object.freeze({}),
	body: Object.freeze({}),
}) as ChatStreamWiring;

/**
 * Both stream flags for a CHAT turn, on whenever the host handed over the streaming hooks.
 *
 * Chat turns only. Deliberately NOT called from:
 *   * the model LISTING calls (listClaudeModels / listOpenAIModels) - plain GETs
 *     with no body at all, and a listing has nothing to stream;
 *   * notifyAgentSaveAttachment (background INDEXING) - see the note there.
 *
 * `queue` is asked for because a chat turn sent WITH ATTACHMENTS runs on the
 * background queue ("<userId>-bg") so it waits behind its own files, and that one
 * must not stream either. Not for the indexing reasons above: the reason is
 * RECOVERY. A streamed row keeps no body, so its only recovery after a reload is a
 * poll re-attached with a reader, and the re-attach loop classifies everything on
 * the bg queue as a background poll (flat cadence, no reader, that is what the
 * MAX_CONCURRENT_BG_POLLS budget is for). Such a turn would therefore settle on an
 * empty envelope and the answer would be gone. Losing the live rendering on the
 * one kind of turn that already waited minutes for its files is the cheaper half of
 * that trade.
 */
const CHAT_STREAM_ON_REALTIME: ChatStreamWiring = Object.freeze({
	// `realtime` rides on the TRANSPORT arm only. It is a skapi option, not a field
	// the destination understands, so it must never reach `data`: the body arm stays
	// exactly what it is with the socket off.
	transport: Object.freeze({ stream: true as true, realtime: true as true }),
	body: Object.freeze({ stream: true as true }),
}) as ChatStreamWiring;

export function chatStreamWiring(queue?: string): ChatStreamWiring {
	if (!liveStreamingEnabled()) return CHAT_STREAM_OFF;
	if (isBgIndexingQueue(queue)) return CHAT_STREAM_OFF;
	// Socket delivery is a separate opt-in from streaming itself: see
	// the `liveStreaming` key in config.ts for why a host that does not own its skapi instance
	// should leave it off.
	return liveStreamingSocketEnabled() ? CHAT_STREAM_ON_REALTIME : CHAT_STREAM_ON;
}

// Resolve the per-image `detail` for OpenAI. The version match tolerates a
// trailing variant/date suffix (`gpt-5.4-nano`, `-mini`, `-2026-01-01`, …):
// previously the pattern was anchored with no suffix allowed, so EVERY suffixed
// model silently fell through to 'auto' — i.e. the cheap tiers that most need
// resolution were the ones getting downsampled images.
//
// Variants used to resolve to 'high' rather than 'original' on the reasoning that
// 'high' is universally supported and an unsupported value would fail the whole
// request. The cost of that caution turned out to be real: 'high' downsamples to
// a 512px grid, so the small tiers that most need resolution were reading dense
// scans at the lower of the two settings, and gpt-5.4-nano reports it cannot make
// out the text where gpt-5.4 (on 'original') can. Variants now get 'original' too.
//
// If a variant rejects 'original' the failure is loud and immediate (a terminal
// 400 on the whole request, no retry), so flip VARIANT_IMAGE_DETAIL back to
// 'high' and it is undone. That is the one word to change.
const VARIANT_IMAGE_DETAIL = 'original';

// Extra Responses-API knobs for NANO models on INDEXING passes only.
//
// `detail` (above) governs what the model SEES; these govern how it thinks and how completely it
// writes. Nano strips vision detail to hit its latency target and compresses layout when
// transcribing, which is the documented reason to raise verbosity FOR IT SPECIFICALLY. mini and the
// base/named models do not need it, so they are excluded rather than paying its output cost.
//
// Deliberately NOT applied to chat: high verbosity makes ordinary replies longer and worse, and the
// chat path has no transcription job to justify it.
//
// Two things to keep in mind, both of which is why these are separate switches:
//   1. An UNKNOWN body field is fatal here, not ignored. The engine already documents it for
//      `_skapi_window`: it "reaches the provider as an unknown body field and the call fails
//      terminally with no retry". If a field name is wrong, EVERY indexing pass dies. Set either
//      constant to null to remove the field entirely.
//   2. Reasoning tokens are billed against max_output_tokens on this API. An indexing pass spends
//      its output budget emitting postRecords calls, so buying reasoning takes budget away from the
//      records themselves and can truncate them.
//
// Effort was OFF, and the measurement that turned it on: across one nano run's photo records, only
// 5 of 28 image text fields carried a concrete identifier read off the tag (a part number, a tag id).
// The other 23 held a generic scene description. Reading small handwriting off a photographed label
// is exactly the kind of work a moment of deliberation buys, so it went on at the LOWEST setting.
//
// It stays 'low' for a nano that already transcribes correctly (5.6-nano), because effort is
// billed against the same budget as the records and buying it where it is not needed can only
// truncate them.
//
// OLDEST_NANO_REASONING_EFFORT raises it for gpt-5.4-nano and below ONLY, which is the tier that
// actually reads dense scans badly. It is 'high', and what makes that affordable is not one change
// but two:
//   - that tier's render window is SMALL_TIER_PAGES_PER_WINDOW pages, not five, so the same cap is
//     divided between far fewer pages to begin with; and
//   - the worker now DETECTS a pass that ran out of output budget (_output_truncation_reason) and
//     re-runs that window at half the page count instead of advancing past it.
// Before the detector, over-buying reasoning was unsafe in a way that did not show up: a truncated
// pass still returned 200, so the page loop moved on and the rest of that window's records were
// lost silently. With it, spending too much on reasoning costs an extra pass instead of data.
//
// Still the first knob to lower if the logs start showing repeated truncation retries, and
// re-measure that 5-of-28 ratio rather than assuming. null removes the field entirely.
const VARIANT_TEXT_VERBOSITY: string | null = 'high';
const VARIANT_REASONING_EFFORT: string | null = 'low';
const OLDEST_NANO_REASONING_EFFORT: string | null = 'high';

/**
 * True only for a NANO model, including a dated nano snapshot. NOT mini, not a base model, and not
 * a named variant like gpt-5.6-luna: those transcribe faithfully on their own and do not need the
 * knob, so paying its output cost on them would be waste.
 */
const isOpenAINano = (model?: string) => {
	const normalized = (model || DEFAULT_OPENAI_MODEL).trim().toLowerCase();
	if (!/(^|-)nano(-|$)/.test(normalized)) return false;

	// Family floor, same shape as getOpenAIImageDetail's. "Contains nano" alone also matches
	// gpt-4.1-nano and anything else a project might name, and these are body fields an older
	// model REJECTS rather than ignores: one 400 with no retry kills every indexing pass.
	return openAITakesReasoningEffort(normalized);
};

/**
 * The family floor for `text.verbosity` and `reasoning.effort` on OpenAI: only gpt-5.4 and
 * newer are known to take them. Shared by the indexing knob above and the chat answer mode
 * (chatEffortFields), because an older model REJECTS these fields rather than ignoring them.
 * Anything that does not parse as gpt-<major>[.<minor>][-variant] answers false.
 */
const openAITakesReasoningEffort = (model?: string) => {
	const normalized = (model || DEFAULT_OPENAI_MODEL).trim().toLowerCase();
	const match = normalized.match(/^gpt-(\d+)(?:\.(\d+))?(-[a-z0-9.\-]+)?$/);
	if (!match) return false;
	const major = Number(match[1]);
	const minor = match[2] === undefined ? null : Number(match[2]);
	return major > 5 || (major === 5 && minor !== null && minor >= 4);
};

/**
 * True for the Claude models known to take `output_config.effort` (GA, no beta header):
 * Opus 4.5 and newer, the 4.6 and newer family (Sonnet 4.6, Opus 4.6 to 4.8), Sonnet 5.x,
 * Opus 5.x, Haiku 5.5 and newer, and every Fable and Mythos model. The field is an ERROR on
 * Haiku 4.5, Sonnet 4.5 and older, so those, and any id that does not parse, answer false.
 * A dated snapshot ("claude-opus-4-5-20251101") reads as its base model.
 */
const claudeTakesEffort = (model?: string) => {
	const normalized = (model || DEFAULT_CLAUDE_MODEL).trim().toLowerCase().replace(/\[1m\]$/, '');
	const match = normalized.match(/^claude-([a-z]+)(?:-(\d{1,2}))?(?:-(\d{1,2}))?(?:-\d{8})?$/);
	if (!match) return false;
	const family = match[1];
	if (family === 'fable' || family === 'mythos') return true;
	if (match[2] === undefined) return false;
	const major = Number(match[2]);
	const minor = match[3] === undefined ? 0 : Number(match[3]);
	if (family === 'opus') return major > 4 || (major === 4 && minor >= 5);
	if (family === 'sonnet') return major > 4 || (major === 4 && minor >= 6);
	if (family === 'haiku') return major > 5 || (major === 5 && minor >= 5);
	return false;
};

/** The effort a chat answer mode asks for; null for 'standard' (send nothing). */
const ANSWER_MODE_EFFORT: Record<AnswerMode, 'low' | 'high' | null> = {
	standard: null,
	fast: 'low',
	thorough: 'high',
};

/**
 * The body fields a CHAT turn's answer mode adds, for the one provider and model the turn
 * runs on. An empty object, i.e. nothing at all, for 'standard' (the default) and for any
 * model not known to accept the field, so a project that never set a mode sends the exact
 * request it sent before the setting existed. OpenAI takes `reasoning: {effort}`, Claude
 * takes `output_config: {effort}`. Never used by an indexing pass.
 */
export function chatEffortFields(platform: AiPlatformName, model: string | undefined, mode: AnswerMode | undefined): Record<string, any> {
	const effort = mode ? ANSWER_MODE_EFFORT[mode] : null;
	if (!effort) return {};
	if (platform === 'openai') return openAITakesReasoningEffort(model) ? { reasoning: { effort } } : {};
	if (platform === 'gemini') return { reasoning: { effort } };
	if (platform === 'grok') return { reasoning: { effort: effort === 'high' && /^grok-4\.3(-|$)/.test(model || DEFAULT_GROK_MODEL) ? 'medium' : effort } };
	return claudeTakesEffort(model) ? { output_config: { effort } } : {};
}

/**
 * The indexing-only body knobs, for the ONE tier that needs them: gpt-5.4-nano.
 *
 * Both conditions are load-bearing and mean different things. isOpenAINano is the gpt-5.4
 * FLOOR - below it these fields are rejected rather than ignored, and one 400 kills every
 * indexing pass. isOldestNano is the CEILING - 5.5-nano and 5.6-nano transcribe correctly
 * on their own, so they are left on the provider's defaults exactly like mini and the base
 * models. Every other model gets an empty object, i.e. no `text` and no `reasoning` at all.
 */
const variantIndexingOptions = (model?: string) => {
	if (!isOpenAINano(model) || !isOldestNano(model)) return {};
	return {
		...(VARIANT_TEXT_VERBOSITY ? { text: { verbosity: VARIANT_TEXT_VERBOSITY } } : {}),
		...(OLDEST_NANO_REASONING_EFFORT ? { reasoning: { effort: OLDEST_NANO_REASONING_EFFORT } } : {}),
	};
};
const getOpenAIImageDetail = (model?: string) => {
	const normalized = (model || DEFAULT_OPENAI_MODEL).trim().toLowerCase();
	const match = normalized.match(/^gpt-(\d+)(?:\.(\d+))?(-[a-z0-9.\-]+)?$/);
	if (!match) {
		return DEFAULT_OPENAI_IMAGE_DETAIL;
	}

	const major = Number(match[1]);
	const minor = match[2] === undefined ? null : Number(match[2]);
	const isVariant = !!match[3];

	const supportsOriginal = major > 5 || (major === 5 && minor !== null && minor >= 4);
	if (!supportsOriginal) {
		return DEFAULT_OPENAI_IMAGE_DETAIL;
	}

	return isVariant ? VARIANT_IMAGE_DETAIL : 'original';
};

// Per-image `detail` for WORKER-RENDERED document pages (the `_skapi_render`
// path). Same resolution as above with one difference: these are dense scans
// whose entire purpose is to be read, so 'auto' is never acceptable — it lets
// the API downsample exactly the pixels the model needs to OCR. Floor it at
// 'high'; models that support full-resolution 'original' still get it.
//
// Without this the worker falls back to its own model-blind default ('high'),
// which silently denies the strongest models the 'original' detail they support.
const getRenderImageDetail = (model?: string) => {
	const detail = getOpenAIImageDetail(model);
	return detail === DEFAULT_OPENAI_IMAGE_DETAIL ? 'high' : detail;
};

/**
 * A nano at gpt-5.4 or OLDER.
 *
 * This is the observed quality boundary, not a guessed one: gpt-5.4-nano and below
 * transcribe dense scans poorly, while mini, the base models and every gpt-5.6 model
 * (5.6-nano included) read the same documents correctly. So only this tier gets
 * compensated, and everything above it is left exactly as it was — on 'original' detail
 * and a full window, because nothing about it needs fixing and every compensation costs
 * either passes or output budget.
 */
/** The id parses as a gpt version we can reason about. An id that does NOT (o3,
 *  chatgpt-4o-latest, any custom name) is left entirely alone: we cannot tell what it is,
 *  and every compensation here is either a body field that can 400 or a change to how many
 *  images it receives. Unknown means untouched. */
const OPENAI_VERSIONED_ID = /^gpt-(\d+)(?:\.(\d+))?(-[a-z0-9.\-]+)?$/;
const isRecognisedOpenAIVersion = (model?: string) =>
	OPENAI_VERSIONED_ID.test((model || DEFAULT_OPENAI_MODEL).trim().toLowerCase());

const isOldestNano = (model?: string) => {
	const normalized = (model || DEFAULT_OPENAI_MODEL).trim().toLowerCase();
	if (!/(^|-)nano(-|$)/.test(normalized)) return false;
	const match = normalized.match(/^gpt-(\d+)(?:\.(\d+))?(-[a-z0-9.\-]+)?$/);
	// Called "nano" but not a naming we recognise: treat it as the weak tier. It also
	// fails the 'original' gate, so it is caught by the downsampled branch first anyway.
	if (!match) return true;
	const major = Number(match[1]);
	const minor = match[2] === undefined ? null : Number(match[2]);
	if (major < 5) return true;
	if (major > 5) return false;
	return minor === null || minor <= 4;
};

// Pages in one render window for a SMALL tier, against RENDER_PAGES_PER_WINDOW (5) for a
// full one.
//
// This is the lever that does not risk a 400. The output budget is one number for the whole
// pass (getMaxOutputTokens, and reasoning is billed against it), so a window of 5 dense pages leaves
// a small model a couple of thousand tokens per page and it starts sampling rows instead of
// transcribing them - which is exactly the "saved 5 line items" on a page holding twenty.
// Halving the window does not raise the cap, it just stops dividing it so many ways, and the
// worker's page loop already runs as many windows as a file needs.
const SMALL_TIER_PAGES_PER_WINDOW = 2;

// Horizontal bands per page for a tier whose images the API DOWNSAMPLES before the model
// sees them ('high' resamples onto a 512px tile grid). For those models the render DPI is
// irrelevant - the pixels are thrown away upstream - so the only way to hand them more
// readable text is to make each image cover less of the page. Two bands doubles the
// resolution the model effectively gets, at the cost of one extra image per page.
//
// Bands are horizontal so a table row is never cut down its middle, and they overlap
// slightly so a line landing on the seam appears whole in one of them.
const DOWNSAMPLED_TIER_TILE = 2;

/** How a given model should be shown a rendered document. */
export type VisionProfile = {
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
export function getVisionProfile(model?: string): VisionProfile {
	const detail = getRenderImageDetail(model);
	// An id we cannot parse is left exactly as it was: full window, no tiling. Treating
	// "unknown" as "weak" would quietly change how much work every custom or aliased model
	// does, on no evidence at all.
	if (!isRecognisedOpenAIVersion(model)) {
		return { detail, pagesPerWindow: RENDER_PAGES_PER_WINDOW, tile: 1 };
	}
	if (detail !== 'original') {
		return { detail, pagesPerWindow: SMALL_TIER_PAGES_PER_WINDOW, tile: DOWNSAMPLED_TIER_TILE };
	}
	if (isOldestNano(model)) {
		return { detail, pagesPerWindow: SMALL_TIER_PAGES_PER_WINDOW, tile: 1 };
	}
	return { detail, pagesPerWindow: RENDER_PAGES_PER_WINDOW, tile: 1 };
}

export type ClaudeRole = 'user' | 'assistant';

export type ClaudeMessage = {
	role: ClaudeRole;
	content: string;
};

export type OpenAIMessage = {
	role: ClaudeRole;
	content: string;
};

export type ClaudeMcpToolConfig = {
	enabled?: boolean;
	defer_loading?: boolean;
};

export type ClaudeMcpServerRequest = {
	name: string;
	url: string;
	authorizationToken?: string;
	defaultConfig?: ClaudeMcpToolConfig;
	configs?: Record<string, ClaudeMcpToolConfig>;
};

// An IMAGE file being indexed (2026-11-25), and whether its indexing message carries it as an
// image block. 'attached' only when the file's URL is one imageUrlsIn turns into a block
// (so the message never claims a picture that is not there); 'maybe' for an image format the
// providers do not take, which a newer worker attaches as a converted copy and an older one
// does not attach at all; undefined for every other file.
const INDEX_IMAGE_OTHER_EXT = new Set(['tif', 'tiff', 'bmp', 'heic', 'heif']);
function indexingImageFile(attachment: { name?: string; storagePath?: string; url?: string }): 'attached' | 'maybe' | undefined {
	const url = typeof attachment.url === 'string' ? attachment.url : '';
	if (url && imageUrlsIn(url).length) return 'attached';
	if (INDEX_IMAGE_OTHER_EXT.has(fileExt(attachment.name)) || INDEX_IMAGE_OTHER_EXT.has(fileExt(attachment.storagePath))) return 'maybe';
	return undefined;
}

export function transformContentWithImages(
	content: string,
): string | Array<Record<string, any>> {
	if (typeof content !== 'string' || !content) {
		return content;
	}

	const matches = imageUrlsIn(content);

	if (!matches || !matches.length) {
		return content;
	}

	const seen = new Set<string>();
	const imageBlocks: Array<Record<string, any>> = [];

	for (const url of matches) {
		if (seen.has(url)) continue;
		seen.add(url);
		imageBlocks.push({
			type: 'image',
			source: { type: 'url', url },
		});
	}

	return [...imageBlocks, { type: 'text', text: content }];
}

function prepareClaudeMessages(messages: ClaudeMessage[]) {
	if (!messages.length) return messages;
	// Only transform the most recent user message. Historical user messages
	// may reference image URLs that are now stale (deleted, moved, expired).
	const lastIndex = messages.length - 1;
	const last = messages[lastIndex];
	if (last.role !== 'user') return messages;
	const content = transformContentWithImages(last.content);
	if (content === last.content) return messages;
	const next = messages.slice();
	next[lastIndex] = { role: last.role, content } as unknown as ClaudeMessage;
	return next;
}

export function transformContentWithOpenAIImages(
	content: string,
	detail = DEFAULT_OPENAI_IMAGE_DETAIL,
): string | Array<Record<string, any>> {
	if (typeof content !== 'string' || !content) {
		return content;
	}

	const matches = imageUrlsIn(content);

	if (!matches || !matches.length) {
		return content;
	}

	const seen = new Set<string>();
	const imageBlocks: Array<Record<string, any>> = [];

	for (const url of matches) {
		if (seen.has(url)) continue;
		seen.add(url);
		imageBlocks.push({
			type: 'input_image',
			image_url: url,
			detail,
		});
	}

	return [{ type: 'input_text', text: content }, ...imageBlocks];
}

function prepareOpenAIMessages(
	messages: OpenAIMessage[],
	detail = DEFAULT_OPENAI_IMAGE_DETAIL,
) {
	if (!messages.length) return messages;
	const lastIndex = messages.length - 1;
	const last = messages[lastIndex];
	if (last.role !== 'user') return messages;
	const content = transformContentWithOpenAIImages(last.content, detail);
	if (content === last.content) return messages;
	const next = messages.slice();
	next[lastIndex] = { role: last.role, content } as unknown as OpenAIMessage;
	return next;
}

// Attach a cache_control breakpoint to the last message of the stable history
// prefix (everything except the final user turn) so Anthropic re-uses it at
// ~10% input-token billing.
function applyHistoryCacheBreakpoint(messages: any[]): any[] {
	if (messages.length < 2) return messages;
	const breakpointIndex = messages.length - 2;
	return messages.map((m, i) => {
		if (i !== breakpointIndex) return m;
		const blocks = Array.isArray(m.content)
			? m.content.slice()
			: [{ type: 'text', text: m.content }];
		if (!blocks.length) return m;
		const lastBlockIndex = blocks.length - 1;
		blocks[lastBlockIndex] = {
			...blocks[lastBlockIndex],
			cache_control: { type: 'ephemeral' },
		};
		return { ...m, content: blocks };
	});
}

export type CallClaudeWithMcpParams = {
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
// Poll cadence for every client-secret request the chat waits on. Shared by the
// engine's own poll sites and imported by agent.vue; the widget carries its own
// copy in src/index.js that must be kept in step.
export const POLL_INTERVAL = 3000;
// Poll cadence while a turn is STREAMING, i.e. while the poll is also reading the
// relayed chunks. Faster than POLL_INTERVAL because on a streaming poll the tick is
// not just "is it done yet", it is the delivery of the answer: at 3s the reader
// watches the text arrive in three-second steps.
//
// 1s and not less, because the relay coalesces its writes to about one per second
// (the worker's byte budget, see the polling worker's _STREAM_FLUSH_INTERVAL_S), so
// a faster poll reads the same rows again and buys nothing but requests. It is also
// what makes "roughly one paint per second" fall out of the transport rather than
// out of a timer the paint path has to guess at.
export const STREAM_POLL_INTERVAL = 1000;
// Ceiling on how many BACKGROUND indexing polls may be attached at once, across
// every poll site (the engine's drain, the engine's history load, and each
// client's own fallback poller).
//
// Every unresolved bg item used to get its own poll, and a poll is a
// POLL_INTERVAL setInterval firing one request per tick. A bulk upload from the
// db-files page enqueues one indexing pass per FILE, so uploading 10,000 files
// attached 10,000 concurrent intervals: ~3,300 requests/second against a browser
// that opens six connections per host. The resulting request backlog starved the
// uploads themselves, which is the "frozen tab that eventually finishes" users
// reported.
//
// Capping costs nothing, because the server settles one queue's passes in FIFO
// order (a single SQS MessageGroupId per `<user>-bg` queue). A pass cannot
// finish before the ones ahead of it, so asking about the newest 9,994 is pure
// waste. Each resolution frees a slot, which the next-OLDEST unpolled entry
// takes on the drain that follows. Spending the budget oldest-first is
// load-bearing: spend it on the newest and the batch wedges, since those cannot
// settle until the ones ahead of them do and nothing ahead would hold a poll.
//
// FOREGROUND polls (a reply the user is actively waiting on) are never capped.
export const MAX_CONCURRENT_BG_POLLS = 6;

/**
 * What a chat turn hands the OpenAI request builder about itself, and what the builder
 * writes back. Created per turn by ChatSession; a host that calls the builder directly
 * and passes nothing gets exactly the request it always got.
 */
export type ChatTurnContext = {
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

type McpListToolsItem = { type: 'mcp_list_tools'; id: string; server_label: string; tools: any[] };

/**
 * The last good `mcp_list_tools` output item per listing key, for this page's lifetime.
 * Memory only: a reload starts empty and its first turn lets OpenAI fetch the list.
 *
 * The key is everything that can change what tools/list answers: the exact server_url
 * (endpoint, `profile` and `ctx`), signed in or anonymous, the project, and the user.
 */
const mcpListToolsCache = new Map<string, McpListToolsItem>();
/**
 * Set once a turn that carried a stored listing was refused as a malformed request
 * (see forgetMcpListToolsOnFailure). From then on this page never injects one again.
 */
let mcpListToolsReuseOff = false;

/**
 * Per project, in this browser: OpenAI refused the injected item itself. Kept in
 * localStorage so an account that will not take the item (for example one with zero
 * data retention) costs one failed turn per browser, not one per page load. Wrapped in
 * try/catch everywhere: storage can be missing or blocked, and then the verdict simply
 * lasts for this page (mcpListToolsReuseOff).
 */
const MCP_LIST_TOOLS_OFF_PREFIX = 'bunnyquery:mcp-list-tools-off:';

function mcpListToolsOffStored(service: string): boolean {
	try {
		return typeof localStorage !== 'undefined' && !!localStorage.getItem(MCP_LIST_TOOLS_OFF_PREFIX + service);
	} catch (_) {
		return false;
	}
}

function storeMcpListToolsOff(service: string | undefined): void {
	if (!service) return;
	try {
		if (typeof localStorage !== 'undefined') localStorage.setItem(MCP_LIST_TOOLS_OFF_PREFIX + service, String(Date.now()));
	} catch (_) {
		// Storage blocked: the page-level flag still holds for this page.
	}
}

/**
 * The server's enqueue step replaces these literals in every string of the request
 * data with the project's secret or the caller's tokens. Before tool-list reuse, tool
 * descriptions never passed through that step (OpenAI fetched them itself). A listing
 * that mentions one of them is therefore never stored, so it can never be injected.
 * Chat-profile tool text should not contain them in the first place.
 */
const SERVER_PLACEHOLDERS = ['$CLIENT_SECRET', '$ACCESS_TOKEN', '$ID_TOKEN'];

function failureText(failure: any): string {
	const env = csrEnvelopeError(failure);
	const f = env !== undefined ? env : failure;
	if (f == null) return '';
	if (typeof f === 'string') return f.toLowerCase();
	let text = '';
	try { text = JSON.stringify(f) || ''; } catch (_) { text = ''; }
	if (typeof f.message === 'string') text += ' ' + f.message;
	return text.toLowerCase();
}

function failureStatus(failure: any): number | undefined {
	const env = csrEnvelopeError(failure);
	const f = env !== undefined ? env : failure;
	if (!f || typeof f !== 'object') return undefined;
	const v = typeof f.status_code === 'number' ? f.status_code : typeof f.status === 'number' ? f.status : undefined;
	return v;
}

function mcpListToolsKey(serverUrl: string, anonymous: boolean | undefined, service: string, publicProjectId: string | undefined, userId: string | undefined): string {
	return JSON.stringify([serverUrl, anonymous ? 'anonymous' : 'signed-in', service, publicProjectId || '', userId || '']);
}

/**
 * Keep the listing a settled OpenAI chat turn returned, under the key its request was
 * built with. Only an item from our own server (server_label === MCP_NAME) that carries
 * no error and a tools array is kept, and it is kept exactly as received. A body with no
 * such item (an error, or a turn that already carried the stored item, which OpenAI then
 * does not list again) leaves the stored entry as it is.
 */
export function rememberMcpListTools(turn: ChatTurnContext | undefined, body: any): void {
	if (!turn || !turn.mcpToolsKey || mcpListToolsReuseOff) return;
	const output = body && Array.isArray(body.output) ? body.output : null;
	if (!output) return;
	for (let i = output.length - 1; i >= 0; i--) {
		const item = output[i];
		if (!item || item.type !== 'mcp_list_tools' || item.server_label !== MCP_NAME) continue;
		if (item.error || typeof item.id !== 'string' || !item.id || !Array.isArray(item.tools)) continue;
		let toolsText = '';
		try { toolsText = JSON.stringify(item.tools); } catch (_) { return; }
		if (SERVER_PLACEHOLDERS.some((ph) => toolsText.indexOf(ph) !== -1)) return;
		mcpListToolsCache.set(turn.mcpToolsKey, { type: 'mcp_list_tools', id: item.id, server_label: item.server_label, tools: item.tools });
		return;
	}
}

/**
 * A chat turn failed. If it carried a stored listing, that entry is always dropped, so
 * the next message goes out the way it did before reuse existed (OpenAI fetches the list
 * itself) and a good answer stores a fresh one. How far the verdict reaches depends on
 * the failure:
 * - the error names the item (`mcp_list_tools` or the injected id): reuse stays off for
 *   this project in this browser (localStorage) and for this page;
 * - any other malformed-request refusal (HTTP 400 / 422, `invalid_request_error`):
 *   reuse stays off for this page;
 * - anything else (rate limit, provider 5xx, network, a timeout): only the entry goes.
 * The failed turn itself is not retried: its error shows like any other provider error.
 */
export function forgetMcpListToolsOnFailure(turn: ChatTurnContext | undefined, failure?: any): void {
	if (!turn || !turn.mcpToolsInjected) return;
	if (turn.mcpToolsKey) mcpListToolsCache.delete(turn.mcpToolsKey);
	const text = failureText(failure);
	const status = failureStatus(failure);
	const namesItem = text.indexOf('mcp_list_tools') !== -1 || (!!turn.mcpToolsItemId && text.indexOf(turn.mcpToolsItemId.toLowerCase()) !== -1);
	if (namesItem) {
		mcpListToolsReuseOff = true;
		storeMcpListToolsOff(turn.mcpToolsService);
		return;
	}
	if (status === 400 || status === 422 || text.indexOf('invalid_request_error') !== -1) mcpListToolsReuseOff = true;
}

/**
 * A Claude chat turn failed. When Claude says web search is not enabled for the account
 * (see claudeWebSearchOff), the project's next turns on this page go without it; web_fetch
 * stays. The failed turn itself is not sent again: its error shows like any other, and it
 * says what to switch on.
 */
export function noteClaudeWebSearchRefusal(turn: ChatTurnContext | undefined, failure?: any): void {
	if (!turn || !turn.claudeService) return;
	if (/web[ _]search[^.]*(not (been )?enabled|disabled)/.test(failureText(failure))) claudeWebSearchOff.add(turn.claudeService);
}

export async function callClaudeWithMcp({
	prompt,
	messages,
	service,
	owner,
	userId,
	model = DEFAULT_CLAUDE_MODEL,
	maxTokens = 1000,
	system,
	mcpServer,
	extractContent,
	fileUrls,
	webAccess,
	cref,
}: CallClaudeWithMcpParams) {
	// Resolved HERE and not only in callClaudeWithPublicMcp, so a host calling this
	// builder directly gets the same switch: the project's setting is the ceiling,
	// and an explicit `false` (here or in the config) restricts below it.
	const web = await resolveWebAccess(service, typeof webAccess === 'boolean' ? webAccess : undefined);
	// The project's answer mode. Empty (no field at all) for 'standard' and for a model
	// that does not take `output_config.effort`. Same store as the web switch above, so
	// this joins the read that already settled rather than starting a second one.
	const effortFields = chatEffortFields('claude', model, await resolveAnswerMode(service));
	const mcpServerDefinition: Record<string, any> = {
		type: 'url',
		name: mcpServer.name,
		url: mcpServer.url,
	};

	if (mcpServer.authorizationToken) {
		mcpServerDefinition.authorization_token = mcpServer.authorizationToken;
	}

	// ONE decision, spread in TWO places. See chatStreamWiring: the transport half
	// is skapi's relay switch and the body half is Anthropic's own, and a turn that
	// carries one without the other fails silently rather than loudly. The queue is
	// the same expression the request uses below, so an attachment turn (which runs
	// on the bg queue) is recognised and left buffered.
	const stream = chatStreamWiring(userId || service);

	return forwardRequest({
		secretName: 'claude',
		queue: userId || service,
		service,
		owner,
		...pollOpt(),
		...stream.transport,
		...(cref ? { cref } : {}),
		url: ANTHROPIC_MESSAGES_API_URL,
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': '$CLIENT_SECRET',
			'anthropic-version': ANTHROPIC_VERSION,
			'anthropic-beta': ANTHROPIC_BETA_HEADER,
		},
		data: {
			model,
			max_tokens: maxTokens,
			// `output_config: {effort}` for a fast or thorough project, nothing otherwise.
			...effortFields,
			// Top level beside model/messages/mcp_servers, which is where the
			// Messages API takes it.
			...stream.body,
			...(extractContent && extractContent.length
				? { _skapi_extract: extractContent }
				: {}),
			...(fileUrls && fileUrls.length
				? { _skapi_file_urls: fileUrls }
				: {}),
			...(system
				? {
						system: [
							{
								type: 'text',
								text: system,
								cache_control: { type: 'ephemeral' },
							},
						],
					}
				: {}),
			messages: (() => {
				const prepared =
					messages && messages.length
						? prepareClaudeMessages(messages)
						: [
								{
									role: 'user',
									content: transformContentWithImages(prompt),
								},
							];
				return applyHistoryCacheBreakpoint(prepared as any[]);
			})(),
			mcp_servers: [mcpServerDefinition],
			tools: [
				{
					type: 'mcp_toolset',
					mcp_server_name: mcpServer.name,
					...(mcpServer.defaultConfig
						? { default_config: mcpServer.defaultConfig }
						: {}),
					...(mcpServer.configs ? { configs: mcpServer.configs } : {}),
				},
				// `web_search` and `web_fetch` ride here only when the project's web
				// switch is on. The beta header above is left as it is: it only makes
				// the web_fetch TYPE available, and a request that does not list the
				// tool cannot use it.
				...webToolsForChat('claude', web, service),
			],
		},
	});
}

export async function callClaudeWithPublicMcp(
	prompt: string,
	service: string,
	owner: string,
	messages?: ClaudeMessage[],
	system?: string,
	model?: string,
	userId?: string,
	extractContent?: ExtractDirective[],
	fileUrls?: FileUrlDirective[],
	onResponse?: (res: any) => void,
	onError?: (err: any) => void,
	mcpScope?: { anonymous?: boolean; publicProjectId?: string },
	turn?: ChatTurnContext,
) {
	const endpoint = mcpEndpointFor(mcpScope?.anonymous, mcpScope?.publicProjectId, service);
	if (turn) turn.claudeService = service;
	return callClaudeWithMcp({
		cref: turn?.cref,
		prompt,
		messages,
		service,
		owner,
		userId,
		model: model || DEFAULT_CLAUDE_MODEL,
		maxTokens: getMaxOutputTokens('claude', model || DEFAULT_CLAUDE_MODEL),
		system,
		extractContent,
		fileUrls,
		mcpServer: {
			name: MCP_NAME,
			url: mcpChatUrl(endpoint.url, 'claude', model || DEFAULT_CLAUDE_MODEL, turn),
			// Omitted entirely for an anonymous turn; the `if (mcpServer.authorizationToken)`
			// guard below drops the key rather than sending an empty one.
			authorizationToken: endpoint.token,
		},
		onResponse,
		onError,
	});
}

export async function callOpenAIWithPublicMcp(
	prompt: string,
	service: string,
	owner: string,
	messages?: OpenAIMessage[],
	system?: string,
	model?: string,
	userId?: string,
	extractContent?: ExtractDirective[],
	fileUrls?: FileUrlDirective[],
	onResponse?: (res: any) => void,
	onError?: (err: any) => void,
	mcpScope?: { anonymous?: boolean; publicProjectId?: string },
	turn?: ChatTurnContext,
) {
	const endpoint = mcpEndpointFor(mcpScope?.anonymous, mcpScope?.publicProjectId, service);
	const resolvedModel = model || DEFAULT_OPENAI_MODEL;
	const imageDetail = getOpenAIImageDetail(resolvedModel);
	const serverUrl = mcpChatUrl(endpoint.url, 'openai', resolvedModel, turn);
	// The project's web switch: host option, then the `web_access` setting, then
	// off. Awaited so the first turn after a page load reads the stored value.
	const web = await resolveWebAccess(service);
	// The project's answer mode, from the same settled read. Empty (no `reasoning`
	// key at all) for 'standard' and for a model older than gpt-5.4.
	const effortFields = chatEffortFields('openai', resolvedModel, await resolveAnswerMode(service));
	// The tool listing an earlier chat turn got for this exact server_url, user and
	// project, if the caller opted in. See ChatTurnContext.
	let listedTools: McpListToolsItem | undefined;
	if (turn) {
		turn.mcpToolsKey = undefined;
		turn.mcpToolsInjected = false;
		turn.mcpToolsService = undefined;
		turn.mcpToolsItemId = undefined;
		if (turn.reuseMcpToolList && !mcpListToolsReuseOff && !mcpListToolsOffStored(service)) {
			// without the message's own mark, which is another one each time
			turn.mcpToolsKey = mcpListToolsKey(mcpChatUrl(endpoint.url, 'openai', resolvedModel), mcpScope?.anonymous, service, mcpScope?.publicProjectId, turn.userId);
			turn.mcpToolsService = service;
			listedTools = mcpListToolsCache.get(turn.mcpToolsKey);
			turn.mcpToolsInjected = !!listedTools;
			if (listedTools) turn.mcpToolsItemId = listedTools.id;
		}
	}
	const messageList =
		messages && messages.length
			? prepareOpenAIMessages(messages, imageDetail)
			: [
				{
					role: 'user' as const,
					content: transformContentWithOpenAIImages(prompt, imageDetail),
				},
			];

	const responseInput = [
		...(system
			? [
				{
					role: 'system',
					content: system,
				},
			]
			: []),
		// Right after the system message, exactly as OpenAI returned it, so OpenAI
		// skips asking the MCP server for its tools again. Absent unless stored.
		// This item passes through the server's $CLIENT_SECRET / $ACCESS_TOKEN /
		// $ID_TOKEN substitution; rememberMcpListTools never stores a listing that
		// contains one of those literals.
		...(listedTools
			? [{ type: listedTools.type, id: listedTools.id, server_label: listedTools.server_label, tools: listedTools.tools }]
			: []),
		...messageList.map((m) => ({
			role: m.role,
			content: m.content,
		})),
	];

	// ONE decision, spread in TWO places - see chatStreamWiring.
	const stream = chatStreamWiring(userId || service);

	return forwardRequest({
		secretName: 'openai',
		queue: userId || service,
		service,
		owner,
		...pollOpt(),
		...stream.transport,
		...(turn && turn.cref ? { cref: turn.cref } : {}),
		url: OPENAI_RESPONSES_API_URL,
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			Authorization: 'Bearer $CLIENT_SECRET',
		},
		data: {
			model: resolvedModel,
			max_output_tokens: getMaxOutputTokens('openai', resolvedModel),
			// `reasoning: {effort}` for a fast or thorough project, nothing otherwise.
			...effortFields,
			// Top level beside model/input/tools, which is where the Responses API
			// takes it.
			...stream.body,
			...(extractContent && extractContent.length
				? { _skapi_extract: extractContent }
				: {}),
			...(fileUrls && fileUrls.length
				? { _skapi_file_urls: fileUrls }
				: {}),
			input: responseInput,
			tools: [
				{
					type: 'mcp',
					server_label: MCP_NAME,
					server_url: serverUrl,
					require_approval: 'never',
					// No `headers` at all for an anonymous turn: `Bearer ` with an
					// empty token is a credential the MCP server rejects, and the
					// project-scoped endpoint needs none.
					...(endpoint.token
						? { headers: { Authorization: 'Bearer ' + endpoint.token } }
						: {}),
				},
				// `web_search` rides here only when the project's web switch is on.
				...webToolsForChat('openai', web, service),
			],
		},
	});
}

// ── Grok and Gemini ─────────────────────────────────────────────────────────
//
// Both requests are written in the Responses format and carry `_skapi_wire`, which skapi's
// worker takes off before sending (infra provider_wire.py): for Grok it blanks the MCP
// credentials xAI repeats in its answer, for Gemini it also translates the request and the
// answer. Nothing here touches the Claude and OpenAI builders.
type WirePlatform = 'gemini' | 'grok';

/** Per-image `detail`. Gemini's 'original' becomes its finest resolution; Grok documents only 'high'. */
const wireImageDetail = (platform: WirePlatform, rendered: boolean) =>
	platform === 'gemini' && rendered ? 'original' : 'high';

const wireVisionProfile = (platform: WirePlatform): VisionProfile =>
	platform === 'gemini'
		// Shown five pages at once, Flash-Lite saved 10 of 36 rows (2026-12-22).
		? { detail: 'original', pagesPerWindow: SMALL_TIER_PAGES_PER_WINDOW, tile: 1 }
		: { detail: 'high', pagesPerWindow: SMALL_TIER_PAGES_PER_WINDOW, tile: DOWNSAMPLED_TIER_TILE };

const wireHeaders = (platform: WirePlatform): Record<string, string> => ({
	'content-type': 'application/json',
	...(platform === 'gemini' ? { 'x-goog-api-key': '$CLIENT_SECRET' } : { Authorization: 'Bearer $CLIENT_SECRET' }),
});

const wireMcpTool = (serverUrl: string, token?: string) => ({
	type: 'mcp',
	server_label: MCP_NAME,
	server_url: serverUrl,
	...(token ? { headers: { Authorization: 'Bearer ' + token } } : {}),
});

/** Neither takes a GIF, and an unreadable picture refuses the whole request. Its link stays in the text. */
function wireContent(content: string, detail: string): string | Array<Record<string, any>> {
	const out = transformContentWithOpenAIImages(content, detail);
	if (!Array.isArray(out)) return out;
	const kept = out.filter((part) => part.type !== 'input_image' || !/\.gif(?:\?|$)/i.test(String(part.image_url)));
	return kept.length > 1 ? kept : content;
}

const wireBody = (platform: WirePlatform) => ({
	_skapi_wire: platform === 'gemini' ? 'interactions' : 'responses',
	// Neither keeps a copy of the conversation (xAI keeps one 30 days otherwise, Google 55).
	store: false,
});

export async function callWirePlatformWithPublicMcp(
	platform: WirePlatform,
	prompt: string,
	service: string,
	owner: string,
	messages?: OpenAIMessage[],
	system?: string,
	model?: string,
	userId?: string,
	extractContent?: ExtractDirective[],
	fileUrls?: FileUrlDirective[],
	mcpScope?: { anonymous?: boolean; publicProjectId?: string },
	turn?: ChatTurnContext,
) {
	const endpoint = mcpEndpointFor(mcpScope?.anonymous, mcpScope?.publicProjectId, service);
	const resolvedModel = model || DEFAULT_MODEL_BY_PLATFORM[platform];
	const web = await resolveWebAccess(service);
	const effortFields = chatEffortFields(platform, resolvedModel, await resolveAnswerMode(service));
	const list: OpenAIMessage[] = messages && messages.length ? messages : [{ role: 'user', content: prompt }];
	const lastIndex = list.length - 1;
	const stream = chatStreamWiring(userId || service);

	return forwardRequest({
		secretName: platform,
		queue: userId || service,
		service,
		owner,
		...pollOpt(),
		...stream.transport,
		...(turn && turn.cref ? { cref: turn.cref } : {}),
		url: platformApiUrl(platform),
		method: 'POST',
		headers: wireHeaders(platform),
		data: {
			...wireBody(platform),
			model: resolvedModel,
			max_output_tokens: getMaxOutputTokens(platform, resolvedModel),
			...effortFields,
			...stream.body,
			...(extractContent && extractContent.length ? { _skapi_extract: extractContent } : {}),
			...(fileUrls && fileUrls.length ? { _skapi_file_urls: fileUrls } : {}),
			input: [
				...(system ? [{ role: 'system', content: system }] : []),
				// Pictures of the newest message only: older links may have expired.
				...list.map((m, i) => ({
					role: m.role,
					content: i === lastIndex && m.role === 'user' ? wireContent(m.content, wireImageDetail(platform, false)) : m.content,
				})),
			],
			tools: [
				wireMcpTool(mcpChatUrl(endpoint.url, platform, resolvedModel, turn), endpoint.token),
				...webToolsForChat(platform, web, service),
			],
		},
	});
}

export type AttachmentSaveInfo = {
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

// RESUME pass: continue indexing a large file a previous pass could not finish. Same
// dispatch as notifyAgentSaveAttachment, but forced onto the paging path with a
// "continue from where the saved records leave off" message.
export async function notifyAgentContinueIndexing(info: AttachmentSaveInfo) {
	return notifyAgentSaveAttachment({ ...info, continueIndexing: true });
}

// Background "save into knowledge" call (not a chat turn). A client-parsed file
// (parser plugin) is inlined directly; otherwise office files get the
// _skapi_extract directive + a placeholder, and everything else gets a URL.
export async function notifyAgentSaveAttachment(info: AttachmentSaveInfo) {
	const { platform, service, owner, attachment, parsedContent } = info;

	// A CONTINUE pass resumes a large file that a previous pass could not finish.
	const continuing = !!info.continueIndexing;

	// Durable run record, minted the moment a run's FIRST pass is enqueued (every
	// first-pass site funnels through this function, so one mint covers them all;
	// resume passes belong to the existing run and must not touch it). Ordering is
	// safe by construction: every caller runs its delete-then-repost + src:: mint
	// BEFORE calling here, so the record's `reference: src::<path>` resolves. The
	// dispatch promise is tapped below so an enqueue that never reached the queue
	// closes the record as an error instead of leaving 'working' dangling.
	// Not when the server writes it: a queued reset makes the record after its deletes
	// (queueFileIndexReset); one written here would land first and be deleted by it.
	if (!continuing && !serverMintsRun.delete(runMintKey(service, attachment.storagePath))) {
		upsertIndexRunRecordSafe(service, attachment.storagePath, {
			status: 'working',
			filename: attachment.name,
			started: Date.now(),
			queue: bgIndexingQueueName(info.userId, service),
			platform: platform,
		});
	}
	const tapDispatchFailure = (p: Promise<any>): Promise<any> => {
		if (continuing) return p;
		return p.then(
			(ack: any) => { queuedResets.delete(runMintKey(service, attachment.storagePath)); return ack; },
			(err: any) => {
				// After the file's queued reset, which would write 'working' over it.
				void queuedResetDone(runMintKey(service, attachment.storagePath)).then(() => upsertIndexRunRecordSafe(service, attachment.storagePath, {
					status: 'error',
					finished: Date.now(),
					error: (err && (err.message || String(err))) || 'The indexing request could not be enqueued.',
				}));
				throw err;
			},
		);
	};

	// VISION files (PDFs) are delivered as rendered page IMAGES injected into the message by
	// the worker (`_skapi_render`), because tool-result images render on neither provider.
	// Both the first pass and every resume pass use this; renderFrom advances the page window.
	const visionFile = !parsedContent && isImageVisionFile(attachment.name, attachment.mime);
	// An audio/video file rides the same loop; only its messages differ (a window is a part
	// of the recording, see buildIndexingMediaMessage).
	const mediaKind = visionFile ? mediaFileKind(attachment.name) : null;
	const renderFrom = Math.max(0, info.renderFrom || 0);
	const renderPlaceholder = visionFile ? makeRenderPlaceholder(attachment.storagePath) : undefined;
	// Tell the worker what image `detail` to stamp on the injected page blocks.
	// The worker is model-blind, so without this it applies a one-size default and
	// the strongest models never get the 'original' detail they support. Only
	// meaningful for OpenAI — Claude has no per-image detail knob and the worker
	// ignores the field for it.
	const renderDetail = platform === 'openai'
		? getRenderImageDetail(info.model || DEFAULT_OPENAI_MODEL)
		: platform === 'gemini' || platform === 'grok'
			? wireImageDetail(platform, true)
			: undefined;
	// `auto_continue` + `continue_text` hand the page loop to the WORKER: when its renderer
	// reports pages left after this window, it builds the next pass from this template
	// (substituting the window's 1-based start page for RENDER_FROM_TOKEN) and enqueues it
	// itself. That is what makes a 500-page document index end-to-end — the loop no longer
	// depends on the tab staying open, nor on the model correctly declaring itself unfinished.
	// Window size and per-page tiling are resolved from the MODEL, not fixed: see
	// getVisionProfile. Claude keeps the full window (renderDetail is OpenAI-only, and its
	// own resizing behaviour is a separate question this does not try to answer).
	const visionProfile: VisionProfile = platform === 'openai'
		? getVisionProfile(info.model || DEFAULT_OPENAI_MODEL)
		: platform === 'gemini' || platform === 'grok'
		? wireVisionProfile(platform)
		: { detail: '', pagesPerWindow: RENDER_PAGES_PER_WINDOW, tile: 1 };
	const skapiRender = visionFile && renderPlaceholder
		? {
			_skapi_render: [
				{
					// A recording's pass is one PART (the worker ignores count for it; 1 says so).
					path: attachment.storagePath, from: renderFrom, count: mediaKind ? 1 : visionProfile.pagesPerWindow,
					placeholder: renderPlaceholder, name: attachment.name, mime: attachment.mime, detail: renderDetail,
					tile: visionProfile.tile,
					auto_continue: true,
					continue_text: mediaKind
						? buildIndexingMediaContinueTemplate(attachment, renderPlaceholder, mediaKind)
						: buildIndexingRenderContinueTemplate(attachment, renderPlaceholder),
				},
			],
		}
		: {};

	// SERVER-DRIVEN windowed read. When enabled, the worker reads one window of the file
	// per request and continues from the reader's own cursor until the file is exhausted,
	// so the traversal no longer lives inside the model's turn budget.
	//
	// Flag-gated because the BACKEND MUST SHIP FIRST: against a worker that does not strip
	// `_skapi_window`, the directive reaches the provider as an unknown body field and the
	// call fails terminally with no retry.
	const windowedRead =
		!visionFile && !parsedContent && windowedIndexingEnabled() &&
		isWindowedReadFile(attachment.name, attachment.mime);
	const windowPlaceholder = windowedRead ? makeWindowPlaceholder(attachment.storagePath) : undefined;
	const skapiWindow = windowedRead && windowPlaceholder
		? {
			_skapi_window: [
				{
					path: attachment.storagePath,
					cursor: null,
					placeholder: windowPlaceholder,
					name: attachment.name,
					mime: attachment.mime,
					kind: 'window',
					// Same per-image `detail` the render path sends. Without it the worker falls
					// back to its model-blind default of 'high', so a spreadsheet's embedded
					// photos were tiled at lower resolution than the SAME model gets for a PDF
					// page or a chat attachment. That is why a model could describe an attached
					// photo but reported the pictures inside a sheet as only partly legible.
					detail: renderDetail,
					auto_continue: true,
					continue_text: buildIndexingWindowMessage(attachment, windowPlaceholder, true),
				},
			],
		}
		: {};

	// Spreadsheets are read by PAGING through readFileContent (grid rows), NOT inlined - so
	// they skip the inline server-extract and the agent is told to page the whole file.
	const pagedRead = !visionFile && !windowedRead && (continuing || (!parsedContent && isPagedReadFile(attachment.name, attachment.mime)));

	// Client-parsed content wins over server-side extraction.
	const serverExtract = !visionFile && !windowedRead && !continuing && !parsedContent && !pagedRead && isServerExtractable(attachment.name, attachment.mime);
	const placeholder = serverExtract ? makeExtractPlaceholder(attachment.storagePath) : undefined;
	const extractContent: ExtractDirective[] | undefined =
		serverExtract && placeholder
			? [{ path: attachment.storagePath, placeholder, name: attachment.name, mime: attachment.mime }]
			: undefined;
	const skapiExtract =
		extractContent && extractContent.length
			? {
				_skapi_extract: extractContent.map((d) => ({
					...d,
					// FIRST pass of an INDEXING run only: tells the worker to also pull the
					// file's embedded pictures into __MEDIA__ and register their records.
					// Chat-turn extraction (callClaudeWithMcp / callOpenAIWithPublicMcp)
					// never sets this, so merely ATTACHING a file to a chat message cannot
					// write media records; a CONTINUE pass skips it because the first pass
					// already saved (the save is whole-file, not windowed).
					save_media: !continuing,
				})),
			}
			: {};

	// Ask the worker to re-sign this file's url at EXECUTION time.
	//
	// The url below was minted when the file was uploaded. Indexing for a project
	// runs on ONE FIFO group, one pass at a time, so a row queued behind a bulk
	// upload can wait hours or days before it fires - by which point that url can
	// be dead, the provider's fetch returns nothing, and the file is recorded as
	// indexed with an empty index behind it. The worker rebuilds the body from the
	// row on every delivery, so re-signing there means the url only has to outlive
	// ONE invocation however long the wait was.
	//
	// Sent for every indexing pass, including CONTINUE passes: a chain spanning
	// days is exactly where the baked url is oldest. Harmless where the file's
	// content arrives another way (server-side extraction, rendered pages) - the
	// url still appears as the attachment link, and a dead link in front of the
	// model is worth avoiding either way.
	// index_end (2026-11-25): a file read in ONE pass (an image, or any file not rendered,
	// windowed or paged) has no chain for the worker to end, so its done:: and run:: were
	// written only by a page that saw the pass settle, and a page closed or opened mid-pass
	// left it 'working' or flipped it to "the page was closed". With the flag the worker writes
	// the ending itself (an older worker ignores the key). The client still writes its own,
	// with the same verdict rule, so the two never disagree.
	const singlePass = !visionFile && !windowedRead && !pagedRead && !continuing;
	// An IMAGE file read in this one pass (2026-11-25): its message asks for a transcription at
	// any angle plus text_rotation, and claims an attached image only when this engine attaches
	// one (see indexingImageFile). On OpenAI the entry also carries the image `detail` the
	// model takes, for the image block a newer worker adds for a converted TIFF (an older
	// worker ignores the key).
	const imageFile = singlePass && !parsedContent && !serverExtract ? indexingImageFile(attachment) : undefined;
	const fileUrlDetail = imageFile && platform === 'openai'
		? getOpenAIImageDetail(info.model || DEFAULT_OPENAI_MODEL)
		: imageFile && (platform === 'gemini' || platform === 'grok')
			? wireImageDetail(platform, true)
			: undefined;
	// ONE SHARED INDEX FOR IDENTICAL FILES (owner, 2026-11-26): on a run's FIRST pass only,
	// and only while the project's switch is on, the entry asks the worker to link this file
	// to an already indexed file with the same stored bytes instead of reading it (no AI
	// call; the MCP's content-dedup.js decides and writes the markers). A continue pass never
	// carries it, and the worker ignores it there anyway. An older worker ignores the key.
	const shareIdentical = !continuing && info.shareIdentical !== false
		&& (info.shareIdentical === true || projectShareIdenticalFiles(service));
	const skapiFileUrls = attachment.url && attachment.storagePath
		? {
			_skapi_file_urls: [{
				path: attachment.storagePath, url: attachment.url,
				...(singlePass ? { index_end: true } : {}),
				...(fileUrlDetail ? { detail: fileUrlDetail } : {}),
				...(shareIdentical ? { share_identical: true } : {}),
			}],
		}
		: {};
	// The file's own FIFO group (AttachmentSaveInfo.fileGroup). On every pass of the file, so a
	// pass the client sends itself joins the group the worker's own continuations use.
	const groupHeader = info.fileGroup && attachment.storagePath ? fileGroupHeader(attachment.storagePath) : {};

	const userMessage = (visionFile && renderPlaceholder && mediaKind)
		? buildIndexingMediaMessage(attachment, renderPlaceholder, mediaKind, renderFrom)
		: (visionFile && renderPlaceholder)
		? buildIndexingRenderMessage(attachment, renderPlaceholder, renderFrom)
		: (windowedRead && windowPlaceholder)
		? buildIndexingWindowMessage(attachment, windowPlaceholder, false)
		: continuing
			? buildIndexingContinueMessage(attachment)
			: buildIndexingUserMessage(
				attachment,
				parsedContent
					? { inlineContent: parsedContent }
					: placeholder
						? { inlineContentPlaceholder: placeholder }
						: pagedRead
							? { pagedRead: true }
							: imageFile
								? { imageFile }
								: undefined,
			);

	const systemPrompt = buildIndexingSystemPrompt({
		// The model copies this id verbatim into project_id tool calls, so it must be
		// the PUBLIC token whenever the host supplied one; the raw code is rejected
		// by the tools' schema pattern.
		projectId: info.publicProjectId || service,
		serviceName: info.serviceName,
		serviceDescription: info.serviceDescription,
		// Per-FILE, not per-project: one project holds public and private files at
		// once, so this travels on the attachment rather than the identity.
		accessGroup: attachment.accessGroup,
	});

	// INDEXING NEVER STREAMS, on either platform, whatever `liveStreaming` says.
	// chatStreamWiring is deliberately not called below, and neither `stream` flag
	// appears in either branch. Three reasons, any one of which is sufficient:
	//
	//   1. Nobody is watching. A pass runs on the background queue behind a chain
	//      that can span days; there is no bubble to paint it into, so the only
	//      thing streaming would buy is a chunk table to clean up.
	//   2. The worker has to READ this response. `auto_continue` (render and window
	//      passes) decides whether to enqueue the next window from the reply, and
	//      the truncation and auth-outage checks that stop a chain read it too.
	//      Those need a real JSON body, and a streamed row settles with a status and
	//      no body at all.
	//   3. The worker degrades such a pass anyway (it clears `strm` before the call
	//      fires), so asking would be a request the backend is guaranteed to refuse
	//      to honour - and one that leaves the row briefly marked as streaming,
	//      which is exactly the state csr-finalize gates on.
	if (platform === 'openai') {
		const resolvedModel = info.model || DEFAULT_OPENAI_MODEL;
		const imageDetail = getOpenAIImageDetail(resolvedModel);
		return tapDispatchFailure(forwardRequest({
			secretName: 'openai',
			queue: bgIndexingQueueName(info.userId, service),
			service,
			owner,
			...pollOpt(),
			...(info.cref ? { cref: info.cref } : {}),
			// Status push for this pass and the continuations the worker queues from it
			// (see ChatEngineConfig.statusPush). Absent unless the host turned it on.
			...(statusPushEnabled() ? { notify: true } : {}),
			url: OPENAI_RESPONSES_API_URL,
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				Authorization: 'Bearer $CLIENT_SECRET',
				...groupHeader,
			},
			data: {
				model: resolvedModel,
				max_output_tokens: getMaxOutputTokens('openai', resolvedModel, 'indexing'),
				// Nano-only transcription knobs. Indexing only; see variantIndexingOptions.
				...variantIndexingOptions(resolvedModel),
				...skapiExtract,
				...skapiRender,
				...skapiWindow,
				...skapiFileUrls,
				input: [
					{ role: 'system', content: systemPrompt },
					{
						role: 'user',
						content: transformContentWithOpenAIImages(userMessage, imageDetail),
					},
				],
				tools: [
					{
						type: 'mcp',
						server_label: MCP_NAME,
						server_url: mcpIndexingUrl('openai', resolvedModel),
						require_approval: 'never',
						headers: { Authorization: 'Bearer $ACCESS_TOKEN' },
					},
					// UNCONDITIONAL, unlike a chat turn: the project's web switch
					// governs answers, not indexing. Kept exactly as it was.
					...(OPENAI_WEB_SEARCH_ENABLED ? [openaiWebSearchTool()] : []),
				],
			},
		}));
	}

	if (platform === 'gemini' || platform === 'grok') {
		const wireModel = info.model || DEFAULT_MODEL_BY_PLATFORM[platform];
		return tapDispatchFailure(forwardRequest({
			secretName: platform,
			queue: bgIndexingQueueName(info.userId, service),
			service,
			owner,
			...pollOpt(),
			...(info.cref ? { cref: info.cref } : {}),
			...(statusPushEnabled() ? { notify: true } : {}),
			url: platformApiUrl(platform),
			method: 'POST',
			headers: { ...wireHeaders(platform), ...groupHeader },
			data: {
				...wireBody(platform),
				model: wireModel,
				max_output_tokens: getMaxOutputTokens(platform, wireModel, 'indexing'),
				// Without it Flash-Lite does not think at all and stops partway down a page
				// (measured 2026-12-22: 10 of 36 rows; with it, all of them). Grok thinks hard by
				// itself: on 'low' it saves the same rows in half the time and tokens.
				reasoning: { effort: platform === 'gemini' ? 'medium' : 'low' },
				...skapiExtract,
				...skapiRender,
				...skapiWindow,
				...skapiFileUrls,
				input: [
					{ role: 'system', content: systemPrompt },
					{ role: 'user', content: wireContent(userMessage, wireImageDetail(platform, true)) },
				],
				// No web search: a file is indexed from its own content.
				tools: [wireMcpTool(mcpIndexingUrl(platform, wireModel), '$ACCESS_TOKEN')],
			},
		}));
	}

	const resolvedModel = info.model || DEFAULT_CLAUDE_MODEL;
	return tapDispatchFailure(forwardRequest({
		secretName: 'claude',
		queue: bgIndexingQueueName(info.userId, service),
		service,
		owner,
		...pollOpt(),
		...(info.cref ? { cref: info.cref } : {}),
		// Status push for this pass and the continuations the worker queues from it
		// (see ChatEngineConfig.statusPush). Absent unless the host turned it on.
		...(statusPushEnabled() ? { notify: true } : {}),
		url: ANTHROPIC_MESSAGES_API_URL,
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': '$CLIENT_SECRET',
			'anthropic-version': ANTHROPIC_VERSION,
			'anthropic-beta': ANTHROPIC_BETA_HEADER,
			...groupHeader,
		},
		data: {
			model: resolvedModel,
			max_tokens: getMaxOutputTokens('claude', resolvedModel, 'indexing'),
			...skapiExtract,
			...skapiRender,
			...skapiWindow,
			...skapiFileUrls,
			system: [
				{
					type: 'text',
					text: systemPrompt,
					cache_control: { type: 'ephemeral' },
				},
			],
			messages: [
				{
					role: 'user',
					content: transformContentWithImages(userMessage),
				},
			],
			mcp_servers: [
				{
					type: 'url',
					name: MCP_NAME,
					url: mcpIndexingUrl('claude', resolvedModel),
					authorization_token: '$ACCESS_TOKEN',
				},
			],
			tools: [
				{
					type: 'mcp_toolset',
					mcp_server_name: MCP_NAME,
				},
				// UNCONDITIONAL, unlike a chat turn: the project's web switch governs
				// answers, not indexing. Kept exactly as it was.
				claudeWebFetchTool(),
			],
		},
	}));
}

/**
 * A provider answer that arrives as its JSON TEXT, read as the document it is. The worker
 * stores the answer it writes itself (a linked copy's "Same content as ...", identical.ts
 * parseLinkedReply) as a JSON string, and a status read hands that body back unparsed, so
 * the live row read no text from it until a reload brought the server's response_text.
 * Anything else is handed back as it came.
 */
export function providerDocument(response: any): any {
	if (typeof response !== 'string') return response;
	var t = response.trim();
	if (t.charAt(0) !== '{' || t.charAt(t.length - 1) !== '}') return response;
	try {
		var doc = JSON.parse(t);
		return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : response;
	} catch (e) {
		return response;
	}
}

export function extractClaudeText(response: any) {
	response = providerDocument(response);
	if (!Array.isArray(response?.content)) {
		return '';
	}

	const parts: ClaudeTextPart[] = [];
	response.content.forEach((block: any, at: number) => {
		if (block?.type === 'text') parts.push({ at, text: block.text || '' });
	});
	return withoutWrittenNote(joinClaudeText(parts));
}

export function extractOpenAIText(response: any) {
	return withoutWrittenNote(readOpenAIText(response));
}

function readOpenAIText(response: any) {
	response = providerDocument(response);
	if (
		typeof response?.output_text === 'string' &&
		response.output_text.length
	) {
		return response.output_text;
	}

	if (Array.isArray(response?.output)) {
		const text = response.output
			.flatMap((item: any) => item?.content || [])
			.filter((part: any) => part?.type === 'output_text')
			.map((part: any) => part.text || '')
			.join('\n')
			.trim();

		if (text) {
			return text;
		}
	}

	const content = response?.choices?.[0]?.message?.content;

	if (typeof content === 'string') {
		return content;
	}

	if (Array.isArray(content)) {
		return content
			.map((part: any) => {
				if (typeof part === 'string') {
					return part;
				}
				if (part?.type === 'text') {
					return part.text || '';
				}
				return '';
			})
			.join('\n');
	}

	return '';
}

// MODEL LISTINGS NEVER STREAM. Both are plain GETs with no body: there is no
// destination-side `stream` field to pair skapi's with, and a listing is one small
// document that a caller reads whole. Neither carries `poll` either, so there is
// not even a reader to hand chunks to. chatStreamWiring is deliberately not called
// here - the pair is chat-turn-only.
export async function listClaudeModels(service: string, owner: string) {
	return forwardRequest({
		secretName: 'claude',
		service,
		owner,
		url: ANTHROPIC_MODELS_API_URL,
		method: 'GET',
		headers: {
			'x-api-key': '$CLIENT_SECRET',
			'anthropic-version': ANTHROPIC_VERSION,
		},
	});
}

export async function listOpenAIModels(service: string, owner: string) {
	return forwardRequest({
		secretName: 'openai',
		service,
		owner,
		url: OPENAI_MODELS_API_URL,
		method: 'GET',
		headers: {
			Authorization: 'Bearer $CLIENT_SECRET',
		},
	});
}

// Suffix for the background-indexing queue. Must sort *before* ':' (ASCII 58)
// so the chat-history BETWEEN query never includes bg-queue items. '-' (45) works.
export const BG_INDEXING_QUEUE_SUFFIX = '-bg';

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
export type IndexResetResult = {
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
export async function resetFileIndexOnServer(args: { service: string; owner?: string; storagePath: string }): Promise<IndexResetResult | null> {
	try {
		const base = String(mcpUrl() || '').replace(/\/+$/, '');
		if (!base || !args || !args.service || !args.storagePath) return null;
		const res: any = await forwardRequest({
			service: args.service,
			...(args.owner ? { owner: args.owner } : {}),
			url: base + '/internal/index-reset',
			method: 'POST',
			headers: { 'content-type': 'application/json', Authorization: 'Bearer $ACCESS_TOKEN' },
			data: { project_id: args.service, path: args.storagePath },
		});
		const body = typeof res === 'string' ? JSON.parse(res) : res;
		if (body && typeof body === 'object' && typeof body.removed === 'number' && body.path === args.storagePath) {
			return body as IndexResetResult;
		}
		return null;
	} catch {
		return null;
	}
}

// Files whose next 'working' run record the SERVER writes, because their reset was queued.
const serverMintsRun = new Set<string>();
// The queued resets by the same key, for as long as their file's indexing request is not accepted.
const queuedResets = new Map<string, any>();
/** Resolves once this file's queued reset has run, or after a minute; at once when there is none. */
function queuedResetDone(key: string): Promise<void> {
	const ack = queuedResets.get(key);
	queuedResets.delete(key);
	if (!ack || typeof ack.poll !== 'function') return Promise.resolve();
	return Promise.race([
		Promise.resolve().then(() => ack.poll({ latency: 2000 })).then(() => undefined, () => undefined),
		new Promise<void>((r) => { setTimeout(r, 60000); }),
	]);
}
const runMintKey = (service: string, storagePath: string) => service + '\u0000' + storagePath;

/** Give a queued-reset file's run record back to the client (its indexing request was not sent). */
export function releaseServerRunMint(service: string, storagePath: string): void {
	serverMintsRun.delete(runMintKey(service, storagePath));
}

// Whether the MCP re-creates the file and run records after a queued reset. Asked with
// {probe: true}, which removes nothing; a server from before it answers 400. Only a yes is
// kept: a no is asked again next time, so a restarted server is picked up without a reload.
let queuedResetServer = '';
// The probe in flight, shared: a batch of files asks once, not once each.
let queuedResetProbe: Promise<boolean> | null = null;
function mcpTakesQueuedReset(base: string, service: string, owner?: string): Promise<boolean> {
	if (queuedResetServer === base) return Promise.resolve(true);
	if (!queuedResetProbe) {
		const probe = Promise.resolve().then(() => forwardRequest({
			service,
			...(owner ? { owner } : {}),
			url: base + '/internal/index-reset',
			method: 'POST',
			headers: { 'content-type': 'application/json', Authorization: 'Bearer $ACCESS_TOKEN' },
			data: { probe: true },
		})).then((res: any) => {
			const body = typeof res === 'string' ? JSON.parse(res) : res;
			const yes = !!(body && body.recreate === true);
			if (yes) queuedResetServer = base;
			return yes;
		}).catch(() => false);
		queuedResetProbe = probe;
		probe.then(() => { if (queuedResetProbe === probe) queuedResetProbe = null; });
	}
	return queuedResetProbe;
}

/** Ask now, without waiting for it, so the answer is ready when a Reindex or Overwrite queues its
 *  reset. Asks nothing once a yes is known. Never rejects. */
export function warmQueuedReset(service: string, owner?: string): void {
	const base = String(mcpUrl() || '').replace(/\/+$/, '');
	if (base && service) void mcpTakesQueuedReset(base, service, owner);
}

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
export async function queueFileIndexReset(args: {
	service: string;
	owner?: string;
	storagePath: string;
	/** The value notifyAgentSaveAttachment gets as info.userId: it names the queue. */
	userId: string;
	accessGroup?: UploadAccessGroup;
	meta?: { name?: string; mime?: string; size?: number };
	run: { filename: string; started: number; platform: AiPlatformName };
	/** The file is indexed in a FIFO group of its own (AttachmentSaveInfo.fileGroup): the reset must
	 *  go to that same group, or it would no longer run ahead of the pass. */
	fileGroup?: boolean;
}): Promise<boolean> {
	const base = String(mcpUrl() || '').replace(/\/+$/, '');
	if (!base || !args?.service || !args.storagePath) return false;
	// An MCP from before `recreate` would run the reset and leave the file with no file record.
	if (!(await mcpTakesQueuedReset(base, args.service, args.owner))) return false;
	const queue = bgIndexingQueueName(args.userId, args.service);
	const key = runMintKey(args.service, args.storagePath);
	serverMintsRun.add(key);
	try {
		const ack: any = await forwardRequest({
			service: args.service,
			...(args.owner ? { owner: args.owner } : {}),
			queue,
			// As for the indexing request: with it the widget's skapi-js answers once it is queued.
			...pollOpt(),
			url: base + '/internal/index-reset',
			method: 'POST',
			headers: {
				'content-type': 'application/json', Authorization: 'Bearer $ACCESS_TOKEN',
				...(args.fileGroup ? fileGroupHeader(args.storagePath) : {}),
			},
			data: {
				project_id: args.service,
				path: args.storagePath,
				recreate: {
					access_group: normalizeUploadAccessGroup(args.accessGroup),
					meta: {
						name: args.meta?.name,
						mime: args.meta?.mime,
						size: typeof args.meta?.size === 'number' ? args.meta.size : undefined,
					},
					run: { ...args.run, queue },
				},
			},
		});
		queuedResets.set(key, ack);
		return true;
	} catch (err) {
		serverMintsRun.delete(key);
		console.warn('[chat-engine] queueFileIndexReset: could not queue the reset, clearing in the page instead', args.storagePath, err);
		return false;
	}
}

export type QueuedIndexReset = { id: string; url: string; path: string; running: boolean };

/** The resets above that still wait or run in a user's queue: a Stop must take a waiting one back,
 *  or it clears the index later and marks the file as being indexed, with no pass behind it. */
export async function listQueuedIndexResets(p: { service: string; owner?: string; userId?: string }): Promise<QueuedIndexReset[]> {
	const base = String(mcpUrl() || '').replace(/\/+$/, '');
	if (!base) return [];
	const url = base + '/internal/index-reset';
	const found: { [id: string]: QueuedIndexReset } = {};
	for (const status of ['pending', 'running'] as const) {
		await readPages((o) => resolveForwardRequestHistory()(
			{ url, method: 'POST', service: p.service, owner: p.owner, queue: bgIndexingQueueName(p.userId, p.service), status, queue_exact: true } as any,
			Object.assign({ ascending: false }, o),
		) as Promise<any>, (res) => {
			for (const item of (res && res.list) || []) {
				let body: any = item && item.request_body;
				if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
				const path = body && (body.path || (body.data && body.data.path));
				if (item?.id && typeof path === 'string') found[item.id] = { id: item.id, url, path, running: status === 'running' };
			}
		}, { limit: 50 });
	}
	return Object.keys(found).map((id) => found[id]);
}

/**
 * The size and type of the copy IN STORAGE, off a HEAD of its download URL. A Reindex keeps the
 * stored file, so its record must describe that and not the file the user picked (same name,
 * possibly other bytes): the duplicate check compares the record's size with later uploads. Fields
 * the answer does not give are left out. Never rejects.
 */
export async function readStoredFileMeta(url: string): Promise<{ size?: number; mime?: string }> {
	if (!url) return {};
	try {
		const res = await fetch(url, { method: 'HEAD' });
		if (!res.ok) return {};
		const out: { size?: number; mime?: string } = {};
		const len = res.headers.get('content-length');
		if (len !== null && /^\d+$/.test(len.trim())) out.size = Number(len);
		const type = (res.headers.get('content-type') || '').split(';')[0].trim();
		if (type && type !== 'application/octet-stream' && type !== 'binary/octet-stream') out.mime = type;
		return out;
	} catch {
		return {};
	}
}

export function indexDoneUniqueId(storagePath: string): string {
	return 'done::' + storagePath;
}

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
export function runIndexUniqueId(storagePath: string): string {
	return 'run::' + storagePath;
}

export type IndexRunStatus = 'working' | 'done' | 'error' | 'cancelled';

export type IndexRunPatch = {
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
export function upsertIndexRunRecordSafe(service: string, storagePath: string, patch: IndexRunPatch, opts?: { report?: boolean }): Promise<void> {
	const report = !!(opts && opts.report);
	if (!service || !storagePath) return Promise.resolve();
	let out: any;
	try {
		const hook = chatEngineConfig().upsertIndexRunRecord;
		if (typeof hook !== 'function') return Promise.resolve();
		out = hook({ service, storagePath, patch });
	} catch (e) {
		return report ? Promise.reject(e) : Promise.resolve();
	}
	const p = Promise.resolve(out).then(function () { return undefined; });
	return report ? p : p.catch(function () { return undefined; });
}

/**
 * The request header that puts one file's indexing in a FIFO group of its own (backend
 * 2026-11-27, client_secret_key_request _file_group): the SHA-1 (hex) of the file's storage
 * path, the digest the worker names that file's group by. A header and not a body field, so
 * a backend that predates it forwards it to a provider that ignores it. Pass the same path
 * for every request of the file (the index reset queued ahead of it, too): requests of one
 * file keep their order in its group.
 */
export const FILE_GROUP_HEADER = 'x-bq-file-group';
export function fileGroupHeader(groupKey: string): Record<string, string> {
	return groupKey ? { [FILE_GROUP_HEADER]: sha1Hex(groupKey) } : {};
}

/** SHA-1 of a string's UTF-8 bytes, as hex. Synchronous, the same in a browser and in Node. */
export function sha1Hex(text: string): string {
	const bytes = new TextEncoder().encode(String(text));
	const bitLen = bytes.length * 8;
	const words = new Uint32Array((((bytes.length + 8) >> 6) + 1) * 16);
	for (let i = 0; i < bytes.length; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
	words[bytes.length >> 2] |= 0x80 << (24 - (bytes.length % 4) * 8);
	words[words.length - 1] = bitLen >>> 0;
	words[words.length - 2] = Math.floor(bitLen / 0x100000000);
	let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
	const w = new Uint32Array(80);
	for (let off = 0; off < words.length; off += 16) {
		for (let t = 0; t < 16; t++) w[t] = words[off + t];
		for (let t = 16; t < 80; t++) {
			const x = w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16];
			w[t] = (x << 1) | (x >>> 31);
		}
		let a = h0, b = h1, c = h2, d = h3, e = h4;
		for (let t = 0; t < 80; t++) {
			let f: number, k: number;
			if (t < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
			else if (t < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
			else if (t < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
			else { f = b ^ c ^ d; k = 0xca62c1d6; }
			const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]) >>> 0;
			e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = tmp;
		}
		h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
	}
	return [h0, h1, h2, h3, h4].map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

/**
 * The one place the background-indexing queue name is spelled out. The backend
 * serialises requests sharing a queue name and runs different names in PARALLEL,
 * so every indexing pass AND the chat turn that must wait behind them have to
 * resolve to the identical string — see AttachmentSaveInfo.userId for what
 * happens when they do not.
 */
export function bgIndexingQueueName(userId?: string, service?: string): string {
	return (userId || service || '') + BG_INDEXING_QUEUE_SUFFIX;
}

/**
 * True when a request belongs to the background-indexing queue.
 *
 * Accepts BOTH shapes this value arrives in: the bare queue name the client sends
 * ("<userId>-bg"), and the server qid that comes back on history/poll responses
 * ("<service>:<queue>|<seq>"). Testing the tail of the raw value only works for the
 * first: a qid ends in "|<seq>", so `endsWith('-bg')` is always false for it — which
 * silently meant history items were NEVER recognised as background tasks.
 */
export function isBgIndexingQueue(queueName?: string): boolean {
	if (typeof queueName !== 'string' || !queueName) return false;
	const prefix = queueName.split('|')[0];
	const idx = prefix.lastIndexOf(':');
	const name = idx === -1 ? prefix : prefix.slice(idx + 1);
	return name.slice(-BG_INDEXING_QUEUE_SUFFIX.length) === BG_INDEXING_QUEUE_SUFFIX;
}

// Pending background-indexing task descriptor. NOTE: the live mutable queue
// (a Vue `reactive([])` in agent.vue, a plain array in bunnyquery) is app-level
// state owned by the consumer — only the TYPE lives in the engine.
export type BgTaskEntry = {
	projectId: string;
	platform: AiPlatformName;
	id: string;
	filename: string;
	storagePath?: string;
	isReindex?: boolean;
	mime?: string;
	size?: number;
	status: 'running' | 'pending';
	// `onResponse` receives the settled value plus a `meta` of facts about the
	// REQUEST rather than the response: `executed` is when the worker began
	// running it, which rides on a running poll tick's status envelope and is
	// therefore free to a caller already polling.
	poll: ((opts: { latency: number; notify?: boolean; onResponse?: (res: any, meta?: { executed?: number }) => void }) => Promise<any>) | undefined;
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

// Token the indexing agent appends to its final message ONLY when it has fully read and
// saved the whole file. Its ABSENCE is what tells the client to run another CONTINUE pass.
//
// Applies to the TEXT/GRID paging path only. The vision path (rendered PDF pages) no longer
// asks the model whether it is finished — the worker advances that loop off the renderer's
// page count — so this marker has no say in whether a PDF keeps going.
export const INDEXING_COMPLETE_MARKER = 'INDEXING_COMPLETE';
// What an indexing pass's bubble says when its ENTIRE answer was the completion
// token and stripping it left nothing. Without a stand-in the history mappers emit
// no bubble at all for that pass (their `else if (assistantText)` guard fails on the
// empty string) while the live path emits one — so the same run read as finished
// live and unfinished after a reload, and the row's loader came back.
export const EMPTY_INDEXING_REPLY = 'Finished reading this file.';
// Cap on CONTINUE passes per file, so a file the agent can never mark complete (or a
// pathological loop) stops instead of re-dispatching forever. The text/grid paging path
// reads MANY windows within a single pass (the agent loops readFileContent in one turn), so
// a small cap suffices.
export const MAX_INDEXING_RESUME_PASSES = 6;

// Records per chat-history page. Bigger than skapi's own default so the first load
// (and each scroll-up page) covers more of the conversation in one round-trip — a
// short page leaves the box unfilled and forces the viewport-fill loop to page
// again immediately. Callers that want a narrower page (the queue/status probes in
// ChatSession) pass their own `limit`, which wins over this default.
// 500, up from 100: an indexing run is dozens of rows that collapse into ONE visible
// row, so a screenful of history behind a few indexed files took 5+ sequential
// round trips to assemble (cursor paging cannot be parallelised - each page's
// startKey comes from the previous response). The number is a CAP, not a payload
// size: DynamoDB stops a page at 1MB regardless and hands back a cursor, and the
// backend passes the limit through without looping, so heavy indexing rows page at
// the same bytes per trip as before while light chat rows now arrive 500 at a time.
export const CHAT_HISTORY_PAGE_LIMIT = 500;

/**
 * `queue` narrows the fetch to one processing chain; `status` narrows it to items
 * in one state. Passing both is how the client asks "is there still unresolved
 * work on the background-indexing queue?" without pulling a page of chat history
 * (see ChatSession._adoptWorkerIndexingPasses) — the server answers that from a
 * status-keyed index, so the reply carries only the live items, not the bodies of
 * everything already finished.
 */
export async function getChatHistory(
	params: {
		service?: string; owner?: string; platform: AiPlatformName; queue?: string;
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
	},
	fetchOptions: Record<string, any>,
) {
	const url = platformApiUrl(params.platform);
	const p = Object.assign(
		{
			url,
			method: 'POST',
		},
		{ service: params.service, owner: params.owner },
		params.queue ? { queue: params.queue } : {},
		params.status ? { status: params.status } : {},
		params.queue_exact ? { queue_exact: true } : {},
		params.compact ? { compact: true } : {},
		params.queue_exclude ? { queue_exclude: params.queue_exclude } : {},
		params.fields ? { fields: params.fields } : {},
		params.after ? { after: params.after } : {},
		params.deadline ? { deadline: params.deadline } : {},
		params.signal ? { signal: params.signal } : {},
		params.fresh ? { fresh: true } : {},
	);

	return resolveForwardRequestHistory()(
		p as { url: string; method: 'POST'; queue?: string; status?: string },
		Object.assign({ ascending: false, limit: CHAT_HISTORY_PAGE_LIMIT }, fetchOptions),
	);
}

/** Full server-side id of one history item, for a csr-poll POINT LOOKUP (the
 *  single-item path returns the item WITH bodies — how an expanded row fetches
 *  the passes a compact listing stubbed out). Mirrors the id the SDK builds:
 *  `[METHOD]url#service:` + the item's own `stamp:entropy` id. */
export function buildHistoryItemFullId(platform: AiPlatformName, service: string, itemId: string): string {
	const url = platformApiUrl(platform);
	return `[POST]${url.toLowerCase()}#${service}:${itemId}`;
}
