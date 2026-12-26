/**
 * What a file is, by its name: the letters and digits after the last dot. Whatever follows them is
 * no part of the extension (owner, 2026-12-26): "report.xls의 사본", the name Google Drive gives a
 * copy, "report.xls (1)", "report.xls copy". The worker and the MCP read names the same way
 * (office_extraction.py file_ext, mcp file-name.js). The name itself is never changed: it is what
 * the user sees and where the file is stored.
 */

/** The name up to the end of its extension. */
export function plainFileName(name: string | null | undefined): string {
	return String(name || '').replace(/(\.[a-z0-9]+)[^a-z0-9./][^./]*$/i, '$1');
}

/** The extension of a file name or path, lowercase, '' when it has none. */
export function fileExt(name: string | null | undefined): string {
	const m = /\.([a-z0-9]+)[^./]*$/i.exec(String(name || ''));
	return m ? m[1].toLowerCase() : '';
}

const PROVIDER_IMAGES = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp']);

/**
 * The urls of pictures in a text, whole and in order. The file name decides, to its end: a url used
 * to be cut at its first ".jpg", so "Lace.jpg_q50.jpg" was sent as "Lace.jpg", which does not
 * exist, and the provider refused the whole request.
 */
export function imageUrlsIn(text: string): string[] {
	const out: string[] = [];
	const found = String(text || '').match(/\bhttps?:\/\/[^\s<>"'()\[\]{}|\\^`]+/gi) || [];
	for (const raw of found) {
		const url = raw.split('#')[0].replace(/[.,;:!*_~]+$/, '');
		let path = url.split('?')[0].replace(/^https?:\/\/[^/]*/i, '');
		try { path = decodeURIComponent(path); } catch { /* not encoded: as it is */ }
		if (PROVIDER_IMAGES.has(fileExt(path))) out.push(url);
	}
	return out;
}
