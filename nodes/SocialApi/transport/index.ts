import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
} from 'n8n-workflow';

/** Pure builder for an n8n HTTP request against the SocialAPI v1 REST API. */
export function buildRequestOptions(
	baseUrl: string,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject | FormData,
	qs?: IDataObject,
): IHttpRequestOptions {
	const base = baseUrl.replace(/\/+$/, '');
	const options: IHttpRequestOptions = {
		method,
		url: `${base}/v1${path}`,
		json: true,
	};
	if (body !== undefined) options.body = body as IDataObject;
	if (qs !== undefined && Object.keys(qs).length > 0) options.qs = qs;
	// The API reads a list as a repeated parameter; n8n's default is `name[0]`.
	if (Object.values(qs ?? {}).some(Array.isArray)) options.arrayFormat = 'repeat';
	return options;
}

/** n8n's date picker omits the UTC offset; the API only accepts RFC3339, so send UTC with `Z`. */
export const toRfc3339 = (v: unknown): string | undefined => {
	if (!v) return undefined;
	const d = new Date(v as string);
	return isNaN(d.getTime()) ? (v as string) : d.toISOString();
};

/** An id the user must correct; `execute` reports it as a NodeOperationError. */
export class InvalidIdError extends Error {}

/**
 * Encode an id as one part of a request path. `:` and `,` are legal there and
 * stay raw, because the API expects LinkedIn URNs unencoded.
 */
export function encodePathPart(value: unknown): string {
	const id = String(value ?? '');
	if (!id.trim()) throw new InvalidIdError('An ID is missing or empty');
	// encodeURIComponent keeps dots, and URL parsing would then drop the part.
	if (id === '.' || id === '..') throw new InvalidIdError(`The ID "${id}" is not valid`);
	return encodeURIComponent(id).replace(/%3A/g, ':').replace(/%2C/g, ',');
}

/** Make an authenticated request to SocialAPI. */
export async function apiRequest(
	this: IExecuteFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject | FormData,
	qs?: IDataObject,
	extra?: Partial<IHttpRequestOptions>,
): Promise<any> {
	const credentials = await this.getCredentials('socialApiApi');
	const baseUrl = (credentials.baseUrl as string) || 'https://api.social-api.ai';
	const options = { ...buildRequestOptions(baseUrl, method, path, body, qs), ...extra };
	return this.helpers.httpRequestWithAuthentication.call(this, 'socialApiApi', options);
}

/** Split a list response into its rows and the object that holds them; `rows` is a path such as `data.keywords`. */
export function readPage(
	page: IDataObject,
	rows = 'data',
): { holder: IDataObject | undefined; data: IDataObject[] } {
	const keys = rows.split('.');
	const last = keys.pop() as string;
	const holder = keys.reduce<IDataObject | undefined>((o, k) => o?.[k] as IDataObject, page);
	return { holder, data: (holder?.[last] as IDataObject[]) ?? [] };
}

/**
 * Follow keyset pagination (`next_cursor`) until exhausted, collecting `data[]`.
 * SocialAPI list responses are `{ data: [...] }` with the cursor at `pagination.next_cursor` or `next_cursor`.
 */
export async function apiRequestAllItems(
	this: IExecuteFunctions,
	method: IHttpRequestMethods,
	path: string,
	qs: IDataObject = {},
	rows?: string,
): Promise<IDataObject[]> {
	const out: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const page: IDataObject = await apiRequest.call(this, method, path, undefined, {
			...qs,
			...(cursor ? { cursor } : {}),
		});
		const { holder, data } = readPage(page, rows);
		out.push(...data);
		// Inbox and posts lists nest the cursor under `pagination`; media and mentions keep it top-level.
		const pagination = holder?.pagination as IDataObject | undefined;
		cursor = ((pagination?.next_cursor ?? holder?.next_cursor) as string) || undefined;
	} while (cursor);
	return out;
}
