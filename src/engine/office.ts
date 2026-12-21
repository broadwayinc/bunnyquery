/**
 * Office-file server-side extraction helpers.
 *
 * Office documents (Microsoft .docx/.xlsx/.pptx, Hancom .hwpx, etc.) can't be
 * read by web_fetch (binary/zip), and neither can an RFC822 email (.eml), whose
 * body and attachments are MIME-encoded. The proxy worker downloads them from db
 * storage, extracts their text server-side, and substitutes that text for a
 * placeholder token in the request body (carried under the reserved
 * `_skapi_extract` key, which the producer strips before the upstream call).
 */

// A directive telling the proxy worker which office file to download + extract
// and which placeholder token in the request body to substitute.
export type ExtractDirective = {
	/** db storage path of the file, e.g. "folder/report.docx" (also the src:: value). */
	path: string;
	/** The exact token in the request body to replace with the extracted text. */
	placeholder: string;
	/** Original filename — informational (server logs only). */
	name?: string;
	/** MIME type — informational (server logs only). */
	mime?: string;
};

// A directive telling the proxy worker to re-mint a fresh, short-lived URL for a
// file the model fetches by url (PDFs, images — anything NOT server-extractable)
// right before the upstream call, so a queued request never hands the model a
// stale link. The worker mints from `path` and swaps `url` (the exact baked url
// string) everywhere it appears in the request body.
export type FileUrlDirective = {
	/** db storage path of the file, e.g. "folder/report.pdf" (also the src:: value). */
	path: string;
	/** The exact baked url string in the request body to replace with a fresh one. */
	url: string;
	/** Indexing first pass only: link to an indexed file with the same bytes (see requests.ts). */
	share_identical?: boolean;
};

// Files whose text the worker extracts SERVER-SIDE and inlines for indexing,
// instead of handing the agent a URL to fetch. Two groups:
//   (1) BINARY document formats the model can't read at all (OOXML, Hancom
//       HWP/HWPX, OpenDocument, EPUB): the worker parses them. RFC822 email
//       (.eml) belongs here although it is nominally text: it is a MIME
//       container whose body is quoted-printable/base64 and whose attachments
//       are base64 blobs, so it must be PARSED on the server, never decoded as
//       text (a text route would inline the attachment blobs as prose).
//   (2) TEXT/data/markup/code formats. These ARE readable via web_fetch, BUT
//       some providers (OpenAI's Responses API) have no working file-fetch tool,
//       so the agent can't retrieve the URL at all. Extracting them server-side
//       (the worker just decodes the bytes) makes indexing provider-independent.
const OFFICE_FILE_EXTENSIONS = new Set([
	'doc', 'docx', 'docm',
	'xls', 'xlsx', 'xlsm',
	'ppt', 'pptx', 'pptm',
	'hwp', 'hwpx',
	'ods', 'odt', 'odp',
	'epub',
	'eml',
]);

const TEXT_FILE_EXTENSIONS = new Set([
	'csv', 'tsv', 'tab', 'txt', 'text', 'log', 'md', 'markdown', 'rst',
	'json', 'ndjson', 'jsonl', 'geojson', 'xml', 'yaml', 'yml', 'toml',
	'ini', 'conf', 'cfg', 'properties', 'env', 'rtf', 'html', 'htm',
	'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java',
	'kt', 'c', 'h', 'cpp', 'cc', 'hpp', 'cs', 'php', 'swift', 'sh', 'bash',
	'zsh', 'sql', 'css', 'scss', 'less', 'vue', 'svelte', 'tex', 'srt', 'vtt',
]);

// MIME types that indicate decodable text even when the extension is unknown
// (the worker has the same fallback, so any text/* file is extracted server-side).
function isTextMime(m: string): boolean {
	return (
		m.startsWith('text/') ||
		m.endsWith('+json') || m.endsWith('+xml') || m.endsWith('+yaml') ||
		m === 'application/json' || m === 'application/ld+json' ||
		m === 'application/xml' || m === 'application/yaml' || m === 'application/x-yaml' ||
		m === 'application/javascript' || m === 'application/x-javascript' ||
		m === 'application/x-sh' || m === 'application/x-ndjson' ||
		m === 'application/csv' || m === 'application/rtf' ||
		m === 'application/sql' || m === 'application/toml'
	);
}

/**
 * True when a file should be EXTRACTED SERVER-SIDE (text inlined for indexing)
 * rather than handed to the agent as a URL to fetch — i.e. binary office
 * documents AND all text/data/code files. Detection is extension-first (so a
 * .csv reported as an Office MIME is still treated as text), with a text-MIME
 * fallback for unlisted extensions.
 */
export function isServerExtractable(name?: string, mime?: string): boolean {
	const ext = (name || '').split('.').pop()?.toLowerCase() || '';
	if (OFFICE_FILE_EXTENSIONS.has(ext)) return true;
	if (TEXT_FILE_EXTENSIONS.has(ext)) return true;
	const m = (mime || '').toLowerCase();
	if (isTextMime(m)) return true;
	return (
		m.includes('officedocument') ||
		m.includes('opendocument') ||
		m.includes('hwp') ||
		m.includes('epub') ||
		m === 'application/msword' ||
		m === 'application/vnd.ms-excel' ||
		m === 'application/vnd.ms-powerpoint'
	);
}

/** @deprecated renamed to {@link isServerExtractable} (now also covers text files). */
export const isOfficeFile = isServerExtractable;

// Extensions read WINDOW-BY-WINDOW via the readFileContent tool instead of inlined once.
//
// Anything NOT in this set falls back to one-shot server extraction, which is capped at
// MAX_EXTRACTED_CHARS (200k). Measured against real files, that cap was discarding the
// overwhelming majority of every large non-spreadsheet upload:
//   5MB .txt   -> 4.0% indexed (4.8M characters silently dropped)
//   4.8MB .json-> 4.2%
//   1.9M-char Korean .txt -> 10.5%
//   .docx      -> 70.6%
// The truncation was invisible: the agent received a plausible-looking document and had
// no way to know most of it was missing. Windowing these types is what makes "index the
// whole file" true rather than aspirational.
//
// CSV/TSV specifically must be here rather than in the inline path: the layer now gives
// them ROW-bounded windows with absolute row numbers, where the character windower used
// to split rows across boundaries and emit no row numbers at all.
// Only extensions the LAYER can actually extract belong here (_OFFICE_EXTRACTORS in
// office_extraction.py). Listing one it cannot read would page a file the reader answers
// with UNSUPPORTED_FORMAT on every window.
//
// The document formats below were extractable all along and simply were not listed, so
// every one of them took the 200k one-shot path and was silently truncated - .hwp most
// painfully, since the layer carries a full OLE/CFB + AES-128 parser for it.
//
// Deliberately NOT here: the ~40 source/config extensions the layer also decodes (.py,
// .sql, .css, .toml ...). They are windowable, but adding them moves every small code
// upload from one pass to multi-pass worker indexing, which is a cost change that wants
// measuring on its own rather than riding along with this one.
//
// .eml is paged for the same reason the documents are: an email carrying a
// spreadsheet or a long reply thread routinely exceeds the 200k one-shot cap, and
// its layer extractor ships in the same change as this entry (listed before the
// layer lands, it would page UNSUPPORTED_FORMAT on every window).
const PAGED_READ_EXTENSIONS = new Set([
	// grids
	'xls', 'xlsx', 'xlsm', 'ods',
	// delimited text (row-windowed by the layer)
	'csv', 'tsv', 'tab',
	// documents
	'pdf', 'docx', 'docm', 'pptx', 'pptm', 'doc', 'ppt',
	// Korean word processor (OLE/CFB and OOXML-style variants)
	'hwp', 'hwpx',
	// opendocument text/presentation (ods is a grid, listed above)
	'odt', 'odp',
	// other long-form documents
	'epub', 'rtf', 'html', 'htm',
	'eml', // email (RFC822): body plus attachment text, char-windowed
	// plain text / data / markup
	'txt', 'md', 'markdown', 'log', 'json', 'jsonl', 'ndjson', 'xml', 'yaml', 'yml',
]);

/**
 * True when a file should be indexed by PAGING through readFileContent (spreadsheets and
 * PDFs), rather than inline extraction or a web_fetch URL. This is what lets a huge sheet
 * be read row-window by row-window and a scanned PDF be read page-image by page-image,
 * with embedded photos delivered to the vision model.
 */
export function isPagedReadFile(name?: string, mime?: string): boolean {
	const ext = (name || '').split('.').pop()?.toLowerCase() || '';
	if (PAGED_READ_EXTENSIONS.has(ext)) return true;
	// An audio/video file is read part by part too (2026-12-07): every "who drives the rest
	// of this file" check starts here, and a recording must never count as one pass.
	if (isMediaFile(name)) return true;
	const m = (mime || '').toLowerCase();
	return (
		m === 'application/pdf' ||
		m === 'application/vnd.ms-excel' ||
		m.includes('spreadsheetml') ||
		m.includes('opendocument.spreadsheet')
	);
}

/**
 * True for files whose content is VISUAL and must be delivered to the model as IMAGE
 * BLOCKS in the message (rendered pages), because tool-result images render on neither
 * provider. The worker renders a page window to image URLs and injects them (`_skapi_render`
 * directive). Currently PDFs (scanned or not); indexed page-window by page-window with
 * resume advancing the window.
 */
export function isImageVisionFile(name?: string, mime?: string): boolean {
	const ext = (name || '').split('.').pop()?.toLowerCase() || '';
	return ext === 'pdf' || (mime || '').toLowerCase() === 'application/pdf' || isMediaFile(name);
}

// Audio and video files (2026-12-07). They take the same worker-driven render loop as a PDF
// (`_skapi_render`, auto_continue): the worker has the file transcribed and its keyframes
// picked on the media Lambda, then shows the model one stretch of time per pass (transcript
// plus the frames that show something new). Must match the worker's media_index.MEDIA_*_EXTS.
const MEDIA_VIDEO_EXTENSIONS = new Set([
	'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', '3gpp', '3g2',
	// Not 'ts': that is TypeScript far more often than an MPEG transport stream, and code
	// files are read as text. Recorded streams arrive as .mts / .m2ts.
	'mts', 'm2ts', 'ogv', 'asf',
]);
const MEDIA_AUDIO_EXTENSIONS = new Set([
	'mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'wma', 'amr', 'aiff', 'aif',
	'caf', 'weba', 'mka',
]);

/**
 * "video", "audio" or null, by extension only: the worker routes by the same list, so a
 * bare audio/* or video/* mime type on a file with no known extension must not send it
 * down this path (the worker would not take it for media).
 */
export function mediaFileKind(name?: string): 'video' | 'audio' | null {
	const base = (name || '').split('/').pop() || '';
	const ext = base.includes('.') ? (base.split('.').pop() || '').toLowerCase() : '';
	if (MEDIA_VIDEO_EXTENSIONS.has(ext)) return 'video';
	if (MEDIA_AUDIO_EXTENSIONS.has(ext)) return 'audio';
	return null;
}

export function isMediaFile(name?: string): boolean {
	return mediaFileKind(name) !== null;
}

// Monotonic counter so placeholders are unique even for same-named files in one
// request. Token shape must match the worker's _EXTRACT_PLACEHOLDER_RE:
// {{SKAPI_FILE_CONTENT::<id>}}.
let _extractPlaceholderSeq = 0;
export function makeExtractPlaceholder(seed: string): string {
	_extractPlaceholderSeq += 1;
	const slug = (seed || 'file').replace(/[^a-zA-Z0-9]+/g, '_').slice(-48);
	return `{{SKAPI_FILE_CONTENT::${slug}-${_extractPlaceholderSeq}}}`;
}

// Placeholder marking WHERE the worker injects a window of rendered page/photo IMAGE blocks
// (the `_skapi_render` directive). Distinct token from the text-extraction placeholder.
let _renderPlaceholderSeq = 0;
export function makeRenderPlaceholder(seed: string): string {
	_renderPlaceholderSeq += 1;
	const slug = (seed || 'file').replace(/[^a-zA-Z0-9]+/g, '_').slice(-48);
	return `{{SKAPI_RENDER::${slug}-${_renderPlaceholderSeq}}}`;
}

// Page/photo images per render window. Must match the server default so the client's
// resume window (from = pass * PAGES) lines up with what the worker renders.
export const RENDER_PAGES_PER_WINDOW = 5;

// Token the WORKER substitutes with a human description of the next window's position.
// Shared with the render loop so one substitution path serves both.
export const WINDOW_CURSOR_TOKEN = '{{RENDER_FROM}}';

let _windowPlaceholderSeq = 0;

/**
 * Placeholder the worker replaces with ONE window of a file's text/grid content.
 * Distinct token from the render (page-image) and extract (whole-file) placeholders so
 * a stale token from either can never be mistaken for this one.
 */
export function makeWindowPlaceholder(seed: string): string {
	_windowPlaceholderSeq += 1;
	const slug = (seed || 'file').replace(/[^a-zA-Z0-9]+/g, '_').slice(-48);
	return `{{SKAPI_WINDOW::${slug}-${_windowPlaceholderSeq}}}`;
}

/**
 * True when a file should be read server-side, one window at a time, by the worker.
 * PDFs are excluded: they go through the VISION path, where pages are rendered to
 * images because their text layer is often absent or unreliable.
 */
export function isWindowedReadFile(name?: string, mime?: string): boolean {
	if (isImageVisionFile(name, mime)) return false;
	return isPagedReadFile(name, mime);
}

export interface ComposedUserMessage {
	/** Clean display/history copy (attachment links, NO extraction placeholders). */
	composed: string;
	/** LLM-bound copy — `composed` plus inline office-extraction placeholders. */
	composedForLlm: string;
	/** Office-extraction directives for the proxy worker (undefined if no office files). */
	extractContent?: ExtractDirective[];
	/** JIT url re-mint directives for the worker (non-extractable files: PDFs, images). */
	fileUrls?: FileUrlDirective[];
}

// Compose the user's chat message from the typed text + uploaded attachment URLs.
// Identical for every consumer (agent.vue + the BunnyQuery widget): appends a
// markdown "Attached files" link block, and for server-extractable files
// (.docx/.xlsx/.pptx/.hwpx/.eml, text/data/code) adds inline extraction placeholders to the LLM copy
// ONLY (the proxy worker substitutes their text server-side; the display/history
// copy stays clean so stale tokens never accumulate across replayed turns).
// The directive `path` is the db storage path (uid-prefixed where applicable),
// NOT the link label — it falls back to the label when no storagePath is given
// (agent.vue uploads FLAT, so storagePath === name there).
export function composeUserMessage(
	text: string,
	attachmentUrls: Array<{ name: string; url: string; storagePath?: string }>,
	opts?: {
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
	},
): ComposedUserMessage {
	const inlineExtracted = opts?.inlineExtractedContent !== false;
	let composed = text;
	let composedForLlm = composed;
	if (attachmentUrls.length > 0) {
		const lines = attachmentUrls.map((u) => `- [${u.name}](${u.url})`);
		composed = `${text}\n\nAttached files:\n${lines.join('\n')}`;
		composedForLlm = composed;
	}
	let extractContent: ExtractDirective[] | undefined;
	let fileUrls: FileUrlDirective[] | undefined;
	if (attachmentUrls.length > 0) {
		const extractFiles = inlineExtracted
			? attachmentUrls.filter((u) => isServerExtractable(u.name))
			: [];
		if (extractFiles.length > 0) {
			const directives: ExtractDirective[] = [];
			const sections = extractFiles.map((u) => {
				const storagePath = u.storagePath || u.name;
				const placeholder = makeExtractPlaceholder(storagePath);
				directives.push({ path: storagePath, placeholder, name: u.name });
				return `===== ${u.name} =====\n----- BEGIN FILE CONTENT -----\n${placeholder}\n----- END FILE CONTENT -----`;
			});
			extractContent = directives;
			// Built on composedForLlm, not composed: the link block above may
			// already carry the model-bound urls.
			composedForLlm =
				`${composedForLlm}\n\nExtracted content of attached office files ` +
				`(read inline below; do NOT fetch their URLs):\n\n` +
				sections.join('\n\n');
		}
		// Files the model fetches by url (NOT server-extractable: PDFs, images)
		// are flagged for the worker to mint a fresh link just before the
		// upstream call, so a request that waited in the queue never hands over
		// a stale link. A store file link now lives 10 minutes for anything but
		// a public file (dev/CDN_FILE_PLAN.md 4.2), so this is what keeps a
		// queued request working. The worker mints the CDN link (never an S3
		// presign: a presign is bound to the one method it was signed for and
		// a provider's HEAD probe got 403 from it, which is why this was off
		// from 2026-07-27 to 2026-10-24); the CDN link answers HEAD and GET.
		// The worker also checks that the user who asked may read each path
		// before it mints or extracts anything.
		const WORKER_URL_REMINT_ENABLED = true;
		const urlFiles = WORKER_URL_REMINT_ENABLED
			? attachmentUrls.filter((u) => u.url && !isServerExtractable(u.name))
			: [];
		if (urlFiles.length > 0) {
			fileUrls = urlFiles.map((u) => ({ path: u.storagePath || u.name, url: u.url }));
		}
	}
	return { composed, composedForLlm, extractContent, fileUrls };
}
