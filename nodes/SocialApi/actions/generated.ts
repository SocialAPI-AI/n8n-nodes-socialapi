import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INodeExecutionData,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import type { ResourceExecute } from './index';
import { moreFields } from '../generated/moreFields';
import { generatedOperations } from '../generated/operations';
import { apiRequest, apiRequestAllItems, encodePathPart, readPage, toRfc3339 } from '../transport';

/** What a generated operation sends. The generator writes these from the API spec. */
export interface GeneratedRequest {
	method: IHttpRequestMethods;
	path: string;
	/** Required fields are parameters of the node; the others sit in a collection. */
	fields?: Record<
		string,
		{ in: 'query' | 'body'; required?: boolean; kind?: 'dateTime' | 'file' | 'json' | 'list' }
	>;
	/** Where a list response keeps its rows, such as `data` or `data.keywords`. */
	rows?: string;
	/** The list has a cursor, so the node shows Return All and Limit. */
	paged?: boolean;
	/** The body is sent as form data. */
	form?: boolean;
	/** The response is a file. */
	download?: boolean;
}

/** Read the fields of a request, converted to what the API takes. Fields left empty are not sent. */
function readFields(
	ctx: IExecuteFunctions,
	{ method, fields = {} }: GeneratedRequest,
	collection: string,
	i: number,
): { query: IDataObject; body: IDataObject } {
	const optional = ctx.getNodeParameter(collection, i, {}) as IDataObject;
	const sent = { query: {} as IDataObject, body: {} as IDataObject };
	for (const [name, field] of Object.entries(fields)) {
		let value: unknown = field.required ? ctx.getNodeParameter(name, i) : optional[name];
		if (value === undefined || value === null) continue;
		if (field.kind === 'dateTime') value = toRfc3339(value);
		if (field.kind === 'list') value = [value].flat(2).filter((v) => v !== '');
		if (field.kind === 'json' && typeof value === 'string') {
			if (!value.trim() && !field.required) continue;
			try {
				value = JSON.parse(value);
			} catch {
				throw new NodeOperationError(ctx.getNode(), `The field ${name} must be valid JSON`, {
					itemIndex: i,
				});
			}
		}
		// An update sends an empty value, because that is how a user clears a text or a list.
		const clears = field.in === 'body' && ['PATCH', 'PUT'].includes(method);
		const isEmpty = value === '' || (field.kind === 'list' && !(value as unknown[]).length);
		if (value === undefined || (isEmpty && !field.required && !clears)) continue;
		sent[field.in][name] = value as IDataObject;
	}
	return sent;
}

/** Turn a body into form data; a file field names the binary field of the item. */
async function toForm(
	ctx: IExecuteFunctions,
	fields: GeneratedRequest['fields'],
	body: IDataObject,
	i: number,
): Promise<FormData> {
	const form = new FormData();
	for (const [name, value] of Object.entries(body)) {
		if (fields?.[name].kind !== 'file') {
			form.append(name, String(value));
			continue;
		}
		const meta = ctx.helpers.assertBinaryData(i, value as string);
		const buffer = await ctx.helpers.getBinaryDataBuffer(i, value as string);
		const type = meta.mimeType || 'application/octet-stream';
		form.append(name, new Blob([buffer], { type }), meta.fileName || 'upload.bin');
	}
	return form;
}

async function download(
	ctx: IExecuteFunctions,
	path: string,
	query: IDataObject,
	i: number,
): Promise<INodeExecutionData[]> {
	const property = ctx.getNodeParameter('binaryPropertyName', i) as string;
	const res = await apiRequest.call(ctx, 'GET', path, undefined, query, {
		json: false,
		encoding: 'arraybuffer',
		returnFullResponse: true,
	});
	const headers = (res.headers ?? {}) as Record<string, string | undefined>;
	const fileName = headers['content-disposition']?.match(/filename="?([^";]+)"?/i)?.[1];
	const mimeType = headers['content-type']?.split(';')[0];
	const file = await ctx.helpers.prepareBinaryData(Buffer.from(res.body), fileName, mimeType);
	return [{ json: {}, binary: { [property]: file } }];
}

async function executeGenerated(
	ctx: IExecuteFunctions,
	request: GeneratedRequest,
	i: number,
): Promise<INodeExecutionData[]> {
	const { method, rows } = request;
	const wrap = (d: unknown) => ctx.helpers.returnJsonArray(d as IDataObject);
	const path = request.path.replace(/\{(\w+)\}/g, (_, name: string) =>
		encodePathPart(ctx.getNodeParameter(name, i)),
	);
	const { query, body } = readFields(ctx, request, 'additionalFields', i);
	if (request.download) return download(ctx, path, query, i);

	if (request.paged) {
		if (ctx.getNodeParameter('returnAll', i))
			return wrap(await apiRequestAllItems.call(ctx, method, path, query, rows));
		const limit = ctx.getNodeParameter('limit', i) as number;
		const page = await apiRequest.call(ctx, method, path, undefined, { ...query, limit });
		return wrap(readPage(page, rows).data.slice(0, limit));
	}

	const hasBody = Object.values(request.fields ?? {}).some((f) => f.in === 'body');
	const payload = request.form ? await toForm(ctx, request.fields, body, i) : body;
	const res = await apiRequest.call(ctx, method, path, hasBody ? payload : undefined, query);
	// Many deletes and updates answer without a body.
	if (!res) return wrap(method === 'DELETE' ? { deleted: true } : { success: true });
	return wrap(rows ? readPage(res, rows).data : (res.data ?? res));
}

/**
 * Give a hand-written operation the fields of its generated "More Fields" collection: they join
 * the request on its way out. Without any, the context is returned as it is.
 */
function withMoreFields(ctx: IExecuteFunctions, action: string, i: number): IExecuteFunctions {
	const additions = (moreFields[action] ?? [])
		.map((request) => ({ request, ...readFields(ctx, request, 'moreFields', i) }))
		.filter(({ query, body }) => Object.keys({ ...query, ...body }).length > 0);
	if (!additions.length) return ctx;

	const send = async (credential: string, original: IHttpRequestOptions) => {
		const options = { ...original };
		for (const { request, query, body } of additions) {
			const path = request.path.replace(/\{\w+\}/g, '[^/]+');
			const matches = new RegExp(`/v1${path}/?$`).test(options.url);
			if (!matches || request.method !== options.method) continue;
			if (Object.keys(body).length) options.body = { ...(options.body as IDataObject), ...body };
			if (Object.keys(query).length) {
				options.qs = { ...options.qs, ...query };
				options.arrayFormat = 'repeat';
			}
		}
		return ctx.helpers.httpRequestWithAuthentication.call(ctx, credential, options);
	};
	const helpers = { ...ctx.helpers, httpRequestWithAuthentication: send };
	return Object.create(ctx, { helpers: { value: helpers } }) as IExecuteFunctions;
}

/** Run a generated operation, or the hand-written one with its generated extra fields. */
export async function runOperation(
	this: IExecuteFunctions,
	handler: ResourceExecute,
	resource: string,
	operation: string,
	i: number,
): Promise<INodeExecutionData[]> {
	const action = `${resource}.${operation}`;
	const request = generatedOperations[action];
	if (request) return executeGenerated(this, request, i);
	return handler.call(withMoreFields(this, action, i), operation, i);
}
