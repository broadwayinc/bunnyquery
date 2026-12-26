/**
 * Reading a list to its end, a page at a time.
 *
 * skapi keeps ONE place per query for `fetchMore`, shared by the whole page: two reads of the same
 * query at the same time move each other's place, and pages come twice or not at all (2026-12-26, a
 * search that missed an indexed file). Every read to the end goes through here: it names its own
 * place with `startKey`, so any number of them can run side by side.
 */
export type PageOptions = { limit: number; fetchMore: false; ascending?: boolean; startKey?: { [key: string]: any } };

/** The place after this page, or undefined at the end of the list. */
export function nextPlace(res: any): { [key: string]: any } | undefined {
	if (!res || res.endOfList !== false) return undefined;
	const key = res.startKey;
	return key && typeof key === 'object' && Object.keys(key).length ? key : undefined;
}

/** The fetch options of one page; `place` undefined: the first. */
export function pageOptions(limit: number, place?: { [key: string]: any }, ascending?: boolean): PageOptions {
	const opts: PageOptions = { limit, fetchMore: false };
	if (typeof ascending === 'boolean') opts.ascending = ascending;
	if (place) opts.startKey = place;
	return opts;
}

/**
 * Reads page after page and hands each to `onPage` (return false to stop there). Resolves true when
 * the list was read to its end, false when it was cut off: by `maxPages`, by `onPage`, or by an
 * answer that says there is more without saying where. Then a missing item proves nothing.
 */
export async function readPages(
	read: (options: PageOptions) => Promise<any>,
	onPage: (res: any) => void | boolean,
	o: { limit?: number; ascending?: boolean; maxPages?: number } = {},
): Promise<boolean> {
	let place: { [key: string]: any } | undefined;
	for (let page = 0; !(o.maxPages && page >= o.maxPages); page++) {
		const res = await read(pageOptions(o.limit || 1000, place, o.ascending));
		const more = onPage(res) !== false;
		if (!res || res.endOfList !== false) return true;
		place = nextPlace(res);
		if (!more || !place) return false;
	}
	return false;
}
