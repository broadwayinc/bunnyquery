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
export function escapeInlineHtml(v: string | null | undefined): string {
	return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
		return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[ch];
	});
}

/**
 * Previews per MESSAGE. Each one costs a presign call and an image download the
 * moment it is hydrated, and a reply listing a folder can name dozens. Past this
 * many the link renders as the ordinary text chip.
 */
export var IMAGE_PREVIEWS_PER_MESSAGE = 8;

/**
 * The glyph IS the promise: ↗ says "click this and the file opens". When the
 * client could not get a url for the file, keeping that glyph on a chip it knows
 * is dead is the bug: the click either opens a tab on a 403/404 or, once the
 * href is gone, does nothing at all with no explanation. ✕ says what happened.
 */
export var INLINE_LINK_GLYPH = '↗';
export var INLINE_LINK_UNAVAILABLE_GLYPH = '✕';
export var INLINE_LINK_UNAVAILABLE_SUFFIX = ' (unavailable)';

/** Widened so each client's local link-part type is assignable. */
export interface RenderableInlineLink {
	label: string;
	fullLabel?: string;
	href: string;
	expired: boolean;
	expiredHref?: string;
	remotePath?: string;
	image?: { ext: string; contentType: string };
	fragment?: string;
}

export interface InlineLinkMarkupOptions {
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

/** Characters of the name kept beside the extension in a fitted label's tail. */
var FIT_LABEL_TAIL_CHARS = 8;

/**
 * Split a file name into the part a fitted chip may cut (stem) and the part it
 * always shows (tail): the last few characters of the name plus its extension,
 * e.g. "4500.00.0265.001_Non-ret" + "urn Valve.tiff". Counted in code points so a
 * surrogate pair (emoji, rare CJK) is never split in half. Pure: the two halves
 * concatenate back to the input exactly.
 */
export function splitLabelForFit(name: string): { stem: string; tail: string } {
	var chars = Array.from(String(name == null ? '' : name));
	var dot = -1;
	for (var i = chars.length - 1; i > 0; i--) {
		if (chars[i] === '.') { dot = i; break; }
		if (chars[i] === ' ' || chars[i] === '/' || chars.length - i > 10) break;
	}
	// A short name has nothing worth keeping apart: one stem cut at the end reads
	// the same, and an all-tail name could never shrink.
	var extStart = dot > 0 && dot < chars.length - 1 ? dot : chars.length;
	var tailStart = Math.max(0, extStart - FIT_LABEL_TAIL_CHARS);
	if (tailStart < 4) return { stem: chars.join(''), tail: '' };
	return { stem: chars.slice(0, tailStart).join(''), tail: chars.slice(tailStart).join('') };
}

/**
 * What a file link says on hover: where the file is, "/Contracts/2026/lease.pdf", under its own
 * words when those say something else ("lease.pdf p.4"). Any other link says its label.
 * `folderName`: how to show the top folder; users' own folders are named by an id there. '' leaves it out.
 */
export function linkTitle(link: { label?: string; fullLabel?: string; remotePath?: string }, folderName?: (folder: string) => string): string {
	var full = link.fullLabel || link.label || '';
	if (!link.remotePath) return full;
	var parts = link.remotePath.split('/').filter(function (p) { return !!p; });
	var name = parts[parts.length - 1] || '';
	if (parts.length > 1 && folderName) {
		var top = folderName(parts[0]);
		if (top) parts[0] = top; else parts.shift();
	}
	var where = '/' + parts.join('/');
	return !full || full === name || full === link.remotePath || full === where ? where : full + '\n' + where;
}

export function renderInlineLinkHtml(link: RenderableInlineLink, opts?: InlineLinkMarkupOptions): string {
	var o = opts || {};
	var unavailable = !!o.unavailable;
	// A dead chip is never also "fetching...": the mint that would have cleared
	// that state is the one that failed.
	var refreshing = !unavailable && !!o.refreshing;
	var full = link.fullLabel || link.label;
	// No preview either. The <img> hides itself when its url fails, but a
	// re-render emits a FRESH element with no state, so leaving the preview in
	// would re-mint and re-fail once per render for the rest of the session.
	var preview = !!link.image && !!link.remotePath && o.allowImagePreview !== false && !unavailable;

	var cls = ['bq-link-button'];
	if (link.expired) cls.push('is-expired');
	if (refreshing) cls.push('is-refreshing');
	if (unavailable) cls.push('is-unavailable');
	if (preview) cls.push('is-image-preview');

	// The glyph is its own element so chat.css can make it an atomic inline: an
	// underline propagates into every in-flow inline descendant of the anchor and
	// nothing inside can cancel it, so the ↗ was underlined along with the label
	// whenever the chip was. The spacing that used to be a literal space is a
	// margin on the span for the same reason (a space is decorated too).
	var glyphHtml = '<span class="bq-link-glyph" translate="no">'
		+ (unavailable ? INLINE_LINK_UNAVAILABLE_GLYPH : INLINE_LINK_GLYPH) + '</span>';
	var stateSuffix = unavailable ? INLINE_LINK_UNAVAILABLE_SUFFIX : refreshing ? ' (fetching...)' : '';
	var fit = !!o.fitLabel && !preview;
	if (fit) cls.push('bq-link-fit');
	var labelHtml;
	if (fit) {
		// Three flex items (see .bq-link-fit in chat.css): the stem shrinks with an
		// ellipsis, the tail and the state suffix never do. The full name is also
		// the anchor's title, so a cut name is one hover away.
		var split = splitLabelForFit(full);
		labelHtml = glyphHtml
			+ '<span class="bq-link-stem">' + escapeInlineHtml(split.stem) + '</span>'
			+ (split.tail ? '<span class="bq-link-tail">' + escapeInlineHtml(split.tail) + '</span>' : '')
			+ (stateSuffix ? '<span class="bq-link-tail">' + escapeInlineHtml(stateSuffix) + '</span>' : '');
	} else {
		labelHtml = glyphHtml + escapeInlineHtml(link.label + stateSuffix);
	}
	var attrs = ['class="' + cls.join(' ') + '"'];
	// NO href when the file is unavailable. That is what disables the click:
	// an anchor with no href does not navigate, is not a tab stop and takes the
	// default cursor, so nothing else has to remember to swallow the event.
	if (unavailable) attrs.push('aria-disabled="true"', 'data-bq-unavailable="1"');
	else attrs.push('href="' + escapeInlineHtml(link.href) + '"', 'target="_blank"', 'rel="noopener noreferrer"');
	attrs.push('title="' + escapeInlineHtml(linkTitle(link, o.folderName) + (unavailable ? INLINE_LINK_UNAVAILABLE_SUFFIX : '')) + '"');
	// `download` is ignored cross-origin and forces a save same-origin. On a
	// preview it states the wrong intent: the user clicked a picture to LOOK at
	// it. Every other chip keeps the attribute exactly where it was.
	if (!preview && !unavailable) attrs.push('download="' + escapeInlineHtml(full) + '"');
	attrs.push('data-bq-link="1"');
	// Deliberately NOT marked expired: `data-bq-expired` is what tells the
	// delegated click handler to mint a fresh url, and this is the chip whose
	// mint just failed.
	if (link.expired && !unavailable) attrs.push('data-bq-expired="1"');
	if (link.expiredHref) attrs.push('data-bq-expired-href="' + escapeInlineHtml(link.expiredHref) + '"');
	if (link.remotePath) attrs.push('data-bq-remote-path="' + escapeInlineHtml(link.remotePath) + '"');
	// A media time (links.ts mediaTimeFragment): the click handler adds it to the fresh url.
	if (link.fragment) attrs.push('data-bq-fragment="' + escapeInlineHtml(link.fragment) + '"');
	if (link.fullLabel) attrs.push('data-bq-full-label="' + escapeInlineHtml(link.fullLabel) + '"');

	if (!preview) return '<a ' + attrs.join(' ') + '>' + labelHtml + '</a>';

	// NO src attribute. A stored file always classifies as the _expired_.url
	// placeholder until something mints a real url, so a src written here would be
	// a guaranteed broken image on every reload. The element carries the PATH and
	// hydrateImagePreviews fills the src in a DOM pass that runs after render.
	//
	// The caption is not decoration, it is the FALLBACK: if the url dies or the
	// file is gone the <img> hides itself and what is left is exactly the text
	// chip this feature replaced, still clickable.
	return '<a ' + attrs.join(' ') + '>' +
		'<img class="bq-img-preview" alt="' + escapeInlineHtml(full) + '"' +
		' data-bq-img-path="' + escapeInlineHtml(link.remotePath || '') + '"' +
		' data-bq-img-type="' + escapeInlineHtml(link.image ? link.image.contentType : '') + '"' +
		// decoding="async" but NOT loading="lazy". Lazy guarantees the bytes arrive
		// exactly when the image is near the viewport, which is the one case the
		// scroll anchor deliberately declines to compensate for (growth at or below
		// the fold happened on screen, under a line the reader is looking at) — so it
		// shoved up to 320px of text under their eyes on every scroll toward it. It
		// saved no mint either: hydration mints for every preview in the DOM
		// regardless of viewport. It was also what turned the widget's per-notify
		// teardown into a 13x amplifier (6224px vs 450px measured).
		' decoding="async">' +
		// Minting the url is a network round trip before the image even starts
		// downloading, so the wait is real and needs a state. Inline load, so the
		// dot trail, never the jumping bunny. CSS hides it the moment the <img>
		// gains a src, so no JS removes DOM and nothing re-parses.
		'<span class="bq-loader" data-bq-img-loader="1"></span>' +
		'<span class="bq-img-preview-caption" translate="no">' + labelHtml + '</span>' +
		'</a>';
}
