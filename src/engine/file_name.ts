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

/** The type of a file by its name, for every file BunnyQuery reads or shows. Same table as the MCP's
 *  cloud-import/content-types.js; tests/parity.test.cjs compares them. */
const MIME_BY_EXT: { [ext: string]: string } = {
	txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json',
	html: 'text/html', htm: 'text/html', js: 'text/javascript', ts: 'text/plain', css: 'text/css', xml: 'application/xml',
	yaml: 'text/yaml', yml: 'text/yaml', rtf: 'application/rtf', pdf: 'application/pdf',
	doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	hwp: 'application/x-hwp', hwpx: 'application/hwp+zip', epub: 'application/epub+zip', eml: 'message/rfc822', zip: 'application/zip',
	png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
	bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
	mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
	avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg',
	'3gp': 'video/3gpp', '3gpp': 'video/3gpp', '3g2': 'video/3gpp2', mts: 'video/mp2t', m2ts: 'video/mp2t', ogv: 'video/ogg',
	asf: 'video/x-ms-asf',
	mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
	opus: 'audio/opus', flac: 'audio/flac', wma: 'audio/x-ms-wma', amr: 'audio/amr', aiff: 'audio/aiff', aif: 'audio/aiff',
	caf: 'audio/x-caf', weba: 'audio/webm', mka: 'audio/x-matroska',
};

/** The type of a picked file. The browser's own word, unless it has none: '' or the "just bytes" type
 *  it gives a name it does not know, such as a copy ("song.mp3의 사본"). Then by name. */
export function mimeTypeOfFile(file: { name?: string; type?: string } | null | undefined, byName: (name: string) => string | null = mimeTypeOfName): string | null {
	const type = String((file && file.type) || '');
	const generic = !type || /^(application|binary)\/octet-stream$/i.test(type);
	return generic ? byName(String((file && file.name) || '')) || type || null : type;
}

/** Null when the name says nothing. A copy ("song.mp3의 사본") has the type of its file. */
export function mimeTypeOfName(name: string | null | undefined): string | null {
	const ext = fileExt(name);
	return Object.prototype.hasOwnProperty.call(MIME_BY_EXT, ext) ? MIME_BY_EXT[ext] : null;
}
