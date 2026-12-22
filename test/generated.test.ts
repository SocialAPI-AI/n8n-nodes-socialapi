import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { SocialApi } from '../nodes/SocialApi/SocialApi.node';
import { generatedProperties } from '../nodes/SocialApi/generated';
import { moreFields } from '../nodes/SocialApi/generated/moreFields';
import { generatedFields, generatedOperations } from '../nodes/SocialApi/generated/operations';

const readJson = (file: string) => JSON.parse(readFileSync(join(__dirname, '..', file), 'utf8'));
const spec = readJson('openapi.json');
const triage: Record<string, string> = readJson('integration-triage.json');
const manifest: Array<{ action: string; method: string; path: string }> =
	readJson('integration-ops.json').ops;

type Sent = {
	method: string;
	url: string;
	body?: unknown;
	qs?: IDataObject;
	arrayFormat?: string;
	encoding?: string;
};

const properties = new SocialApi().description.properties;
const shows = (p: INodeProperties, resource: string, operation: string) =>
	!!p.displayOptions?.show?.resource?.includes(resource) &&
	!!p.displayOptions.show.operation?.includes(operation);

/**
 * Run an operation as n8n does: every parameter starts at its default. `items` holds what the user
 * fills in for each item, and `answers` what the API returns, in order.
 */
async function run(
	action: string,
	items: IDataObject[],
	// An empty object, which is also an empty file for the operations that download one.
	answers: unknown[] = [{ body: Buffer.alloc(0), headers: {} }],
	continueOnFail = false,
) {
	const [resource, operation] = action.split('.');
	const defaults = Object.fromEntries(
		properties.filter((p) => shows(p, resource, operation)).map((p) => [p.name, p.default]),
	);
	const sent: Sent[] = [];
	const ctx = {
		getInputData: () => items.map(() => ({ json: {} })),
		getNodeParameter: (name: string, i: number, fallback?: unknown) =>
			({ resource, operation, ...defaults, ...items[i] })[name] ?? fallback,
		continueOnFail: () => continueOnFail,
		getNode: () => ({ name: 'SocialAPI', type: 'socialApi', typeVersion: 1, parameters: {} }),
		getCredentials: async () => ({ baseUrl: 'https://api.test' }),
		helpers: {
			httpRequestWithAuthentication: async (_credential: string, options: Sent) => {
				sent.push(options);
				return answers[Math.min(sent.length, answers.length) - 1];
			},
			assertBinaryData: () => ({ fileName: 'posts.csv', mimeType: 'text/csv' }),
			getBinaryDataBuffer: async (_i: number, field: string) => Buffer.from(`file in ${field}`),
			prepareBinaryData: async (data: Buffer, fileName?: string, mimeType?: string) => ({
				data: data.toString(),
				fileName,
				mimeType,
			}),
			returnJsonArray: (d: IDataObject | IDataObject[]) => [d].flat().map((json) => ({ json })),
		},
	} as unknown as IExecuteFunctions;
	const [rows] = await new SocialApi().execute.call(ctx);
	return { sent, rows, json: rows.map((r) => r.json) };
}

const url = (path: string) => `https://api.test/v1${path}`;

type Field = { name: string; description?: string; schema?: IDataObject };
type Operation = {
	parameters?: Field[];
	requestBody?: { content: Record<string, { schema: { $ref: string } }> };
};

/** What the spec says about the inputs of an operation. */
const fieldsOf = (action: string) => {
	const parts = [generatedOperations[action], ...(moreFields[action] ?? [])].filter(Boolean);
	return parts.flatMap(({ method, path }) => {
		const op: Operation = spec.paths[path][method.toLowerCase()];
		const [body] = Object.values(op.requestBody?.content ?? {});
		const name = body?.schema.$ref?.split('/').pop() as string;
		const inBody = Object.entries<Field>(spec.components.schemas[name]?.properties ?? {});
		return [
			...(op.parameters ?? []),
			...inBody.map(([key, schema]) => ({
				name: key,
				description: schema.description,
				schema: schema as unknown as IDataObject,
			})),
		];
	});
};

/** Every generated input of the node, also those inside a collection, with its operation. */
const generatedInputs = generatedProperties.flatMap((p) => {
	const { resource, operation } = p.displayOptions!.show!;
	const own = p.type === 'collection' ? (p.options as INodeProperties[]) : [p];
	return own.map((f) => ({ action: `${resource![0]}.${operation![0]}`, f }));
});

describe('coverage of the API', () => {
	const key = (method: string, path: string) =>
		`${method.toUpperCase()} ${path.replace(/\{\w+\}/g, '{}').replace(/(.)\/$/, '$1')}`;
	const operations = Object.entries<Record<string, { tags: string[] }>>(spec.paths).flatMap(
		([path, methods]) =>
			Object.entries(methods).map(([method, op]) => ({ key: key(method, path), tag: op.tags[0] })),
	);
	const available = new Set(
		[...Object.values(generatedOperations), ...manifest].map((o) => key(o.method, o.path)),
	);
	const skipped = new Set(
		Object.keys(triage).map((k) =>
			k.startsWith('tag:') ? k : key(...(k.split(' ') as [string, string])),
		),
	);

	it('has every operation of the spec in the node or in the skip list', () => {
		const missing = operations.filter(
			(o) => !available.has(o.key) && !skipped.has(o.key) && !skipped.has(`tag:${o.tag}`),
		);
		expect(operations.length).toBeGreaterThan(200);
		expect(missing).toEqual([]);
	});

	it('shows every generated operation once, under a name of its own', () => {
		const lists = properties.filter((p) => p.name === 'operation');
		const shown = lists.flatMap((p) =>
			(p.options as Array<{ value: string }>).map(
				(o) => `${p.displayOptions?.show?.resource?.[0]}.${o.value}`,
			),
		);
		expect(new Set(shown).size).toBe(shown.length);
		expect(shown).toEqual(expect.arrayContaining(Object.keys(generatedOperations)));
		for (const p of lists) {
			const names = (p.options as Array<{ name: string }>).map((o) => o.name);
			expect(new Set(names).size).toBe(names.length);
		}
	});

	it('starts every number inside the range of the spec, or tells the user to set it', () => {
		// The range is in the schema, or only in the text: "1 to 365", "(1-100, default 20)", "max 50".
		const rangeOf = ({ description = '', schema = {} }: Field) => {
			const [, from, to] = description.match(/(\d+)(?: to |-|–)(\d+)/) ?? [];
			const [, max] = description.match(/max(?:imum)? (\d+)/) ?? [];
			return [schema.minimum ?? from ?? -Infinity, schema.maximum ?? to ?? max ?? Infinity].map(
				Number,
			);
		};
		const checked = generatedInputs
			.filter(({ f }) => f.type === 'number' && !f.typeOptions?.multipleValues)
			.map(({ action, f }) => {
				const [min, max] = rangeOf(fieldsOf(action).find((s) => s.name === f.name)!);
				const start = f.default as number;
				const inRange = start >= min && start <= max && (start !== 0 || min === 0);
				return {
					field: `${action}.${f.name}`,
					fine: inRange || /Set a value/.test(f.description!),
				};
			});
		expect(checked.length).toBeGreaterThan(5);
		expect(checked.filter((c) => !c.fine)).toEqual([]);
	});

	it('gives only JSON examples that have every required key', () => {
		type Schema = {
			$ref?: string;
			allOf?: Schema[];
			required?: string[];
			properties?: Record<string, Schema>;
			items?: Schema;
		};
		const missing = (schema: Schema, value: unknown, at: string): string[] => {
			if (schema.$ref) {
				return missing(spec.components.schemas[schema.$ref.split('/').pop()!], value, at);
			}
			if (Array.isArray(value)) {
				return value.flatMap((v, i) => missing(schema.items ?? {}, v, `${at}[${i}]`));
			}
			if (typeof value !== 'object' || value === null) return [];
			const { allOf = [], required = [], properties = {} } = schema;
			return [
				...allOf.flatMap((part) => missing(part, value, at)),
				...required.filter((key) => !(key in value)).map((key) => `${at}.${key}`),
				...Object.entries(value).flatMap(([key, v]) =>
					missing(properties[key] ?? {}, v, `${at}.${key}`),
				),
			];
		};
		const examples = generatedInputs
			.filter(({ f }) => f.type === 'json')
			.flatMap(({ action, f }) =>
				[f.hint, f.description]
					.map((text) => text?.match(/: ([[{].*[\]}])\.?$/)?.[1])
					.filter((json) => json !== undefined)
					.map((json) => ({ action, f, value: JSON.parse(json!) })),
			);
		expect(examples.length).toBeGreaterThan(30);
		expect(
			examples.flatMap(({ action, f, value }) =>
				missing(
					fieldsOf(action).find((s) => s.name === f.name)!.schema as Schema,
					value,
					`${action}.${f.name}`,
				),
			),
		).toEqual([]);
	});

	it('leaves out the ads operations', () => {
		expect(
			Object.keys(generatedOperations).filter((a) => /\/ads\//.test(generatedOperations[a].path)),
		).toEqual([]);
		expect(triage['tag:Ads']).toBeTruthy();
	});
});

describe('generated operations', () => {
	const withId = Object.entries(generatedOperations).filter(([, o]) => o.path.includes('{'));

	it.each(withId)('%s puts each id in its path, encoded', async (action, request) => {
		const names = [...request.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
		const ids = Object.fromEntries(names.map((name) => [name, `${name}/1`]));
		const json = Object.entries(request.fields ?? {}).filter(
			([, f]) => f.required && f.kind === 'json',
		);
		const { sent } = await run(action, [
			{ ...ids, ...Object.fromEntries(json.map(([n]) => [n, '[]'])) },
		]);
		expect(sent[0].method).toBe(request.method);
		expect(sent[0].url).toBe(url(request.path.replace(/\{(\w+)\}/g, '$1%2F1')));
	});

	it.each(withId)('%s names the item that has no id', async (action, request) => {
		const names = [...request.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
		const ids = Object.fromEntries(names.map((name) => [name, 'x']));
		const json = Object.entries(request.fields ?? {}).filter(
			([, f]) => f.required && f.kind === 'json',
		);
		const good = { ...ids, ...Object.fromEntries(json.map(([n]) => [n, '[]'])) };
		const error = await run(action, [good, { ...good, [names[0]]: '' }]).catch((e) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toBe('An ID is missing or empty');
		expect(error.context.itemIndex).toBe(1);
	});

	it('sends query fields, and nothing for an empty field', async () => {
		const { sent, json } = await run(
			'analytics.getPostAnalytics',
			[
				{
					post_id: 'p1',
					additionalFields: { from: '2026-12-01', to: '', metrics: 'likes,views' },
				},
			],
			[{ data: { series: [] } }],
		);
		expect(sent).toEqual([
			{
				method: 'GET',
				url: url('/posts/p1/analytics'),
				json: true,
				qs: { from: '2026-12-01', metrics: 'likes,views' },
			},
		]);
		expect(json).toEqual([{ series: [] }]);
	});

	it('sends body fields, with JSON parsed', async () => {
		const { sent } = await run('queue.createQueue', [
			{
				brand_id: 'b1',
				name: 'Evenings',
				slots: '[{"day":"tuesday","time":"19:00"}]',
				timezone: 'Europe/Paris',
				additionalFields: { active: false },
			},
		]);
		expect(sent[0].url).toBe(url('/queues'));
		expect(sent[0].body).toEqual({
			brand_id: 'b1',
			name: 'Evenings',
			slots: [{ day: 'tuesday', time: '19:00' }],
			timezone: 'Europe/Paris',
			active: false,
		});
	});

	it('sends an emptied text or list of an update, and not a JSON field left blank', async () => {
		const { sent } = await run('google.updateGoogleLocation', [
			{
				account_id: 'a1',
				additionalFields: { ad_phone: '', labels: [''], categories: '', validate_only: true },
			},
		]);
		expect(sent[0]).toMatchObject({ method: 'PUT', qs: { validate_only: true } });
		expect(sent[0].body).toEqual({ ad_phone: '', labels: [] });
	});

	it('names the field and the item when JSON is not valid', async () => {
		const good = { brand_id: 'b', name: 'n', slots: '[]', timezone: 'UTC' };
		const error = await run('queue.createQueue', [good, { ...good, slots: '[{' }]).catch((e) => e);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toBe('The field slots must be valid JSON');
		expect(error.context.itemIndex).toBe(1);
	});

	it('lists up to the limit', async () => {
		const { sent, json } = await run(
			'automation.listAutomationFirings',
			[{ automation_id: 'aut', limit: 2 }],
			[{ data: [{ id: 1 }, { id: 2 }, { id: 3 }], next_cursor: 'c' }],
		);
		expect(sent).toHaveLength(1);
		expect(sent[0].qs).toEqual({ limit: 2 });
		expect(json).toEqual([{ id: 1 }, { id: 2 }]);
	});

	it.each([
		[
			'automation.listAutomationFirings',
			{ automation_id: 'x' },
			(rows: unknown, next_cursor?: string) => ({ data: rows, next_cursor }),
		],
		[
			'google.listGoogleMedia',
			{ account_id: 'x' },
			(rows: unknown, next_cursor?: string) => ({ items: rows, next_cursor }),
		],
		[
			'google.listGoogleSearchKeywords',
			{ account_id: 'x', start_month: '2026-10', end_month: '2026-11' },
			(rows: unknown, next_cursor?: string) => ({ data: { keywords: rows, next_cursor } }),
		],
	])('%s returns every page with Return All', async (action, fields, answer) => {
		const { sent, json } = await run(
			action,
			[{ ...fields, returnAll: true }],
			[answer([{ id: 1 }], 'c2'), answer([{ id: 2 }])],
		);
		expect(json).toEqual([{ id: 1 }, { id: 2 }]);
		expect(sent.map((s) => s.qs?.cursor)).toEqual([undefined, 'c2']);
	});

	it('returns no item for a list that is null', async () => {
		const { json } = await run(
			'google.listGoogleAttributes',
			[{ account_id: 'a' }],
			[{ data: null }],
		);
		expect(json).toEqual([]);
	});

	it('uploads the file of a binary field', async () => {
		const { sent } = await run('post.importPosts', [
			{ file: 'attachment', additionalFields: { dry_run: 'true' } },
		]);
		expect(sent[0]).toMatchObject({
			method: 'POST',
			url: url('/posts/import'),
			qs: { dry_run: 'true' },
		});
		const file = (sent[0].body as FormData).get('file') as File;
		expect([file.name, file.type, await file.text()]).toEqual([
			'posts.csv',
			'text/csv',
			'file in attachment',
		]);
	});

	it('downloads a file into a binary field', async () => {
		const { sent, rows } = await run(
			'conversation.getInboxMedia',
			[{ media_id: 'm1', binaryPropertyName: 'photo' }],
			[
				{
					body: Buffer.from('bytes'),
					headers: {
						'content-type': 'image/png',
						'content-disposition': 'inline; filename="a.png"',
					},
				},
			],
		);
		expect(sent[0]).toMatchObject({ url: url('/inbox/media/m1'), encoding: 'arraybuffer' });
		expect(rows).toEqual([
			{ json: {}, binary: { photo: { data: 'bytes', fileName: 'a.png', mimeType: 'image/png' } } },
		]);
	});

	it('reports what it did when the API answers without a body', async () => {
		const { sent, json } = await run(
			'account.deletePinterestBoard',
			[{ account_id: 'a', board_id: 'b' }],
			[''],
		);
		expect(sent).toEqual([{ method: 'DELETE', url: url('/accounts/a/boards/b'), json: true }]);
		expect(json).toEqual([{ deleted: true }]);

		const verify = { account_id: 'a', code: '123456' };
		const other = await run('whatsapp.verifyWhatsappPhoneNumber', [verify], ['']);
		expect(other.json).toEqual([{ success: true }]);
	});
});

describe('hand-written operations', () => {
	const target = { targets: { target: [{ account_id: 'a' }] } };

	it('sends Send Typing or Seen', async () => {
		const { sent } = await run('conversation.senderAction', [
			{ conversationId: 'c/1', account_id: 'a', senderAction: 'mark_seen' },
		]);
		expect(sent).toEqual([
			{
				method: 'POST',
				url: url('/inbox/conversations/c%2F1/sender-action'),
				json: true,
				body: { account_id: 'a', action: 'mark_seen' },
			},
		]);
	});

	it.each(Object.keys(generatedFields))(
		'%s is unchanged while More Fields is empty',
		async (action) => {
			const item = {
				postId: 'p',
				commentId: 'c',
				conversationId: 'v',
				accountId: 'a',
				account_id: 'a',
				text: 't',
			};
			// A workflow saved before the update has no such field; a new one has an empty collection.
			const before = await run(action, [{ ...item, moreFields: undefined }]);
			const after = await run(action, [{ ...item, moreFields: {} }]);
			expect(after.sent).toEqual(before.sent);
			const names = generatedFields[action];
			const { body, qs } = after.sent[0];
			expect(
				Object.keys({ ...(body as IDataObject), ...qs }).filter((k) => names.includes(k)),
			).toEqual([]);
		},
	);

	it('adds a filled field to the body', async () => {
		const { sent } = await run('post.create', [
			{
				text: 'Hi',
				...target,
				moreFields: { segments: '[{"text":"More"}]', stagger: '', platform_data: '{"x":{"a":1}}' },
			},
		]);
		expect(sent).toEqual([
			{
				method: 'POST',
				url: url('/posts'),
				json: true,
				body: {
					text: 'Hi',
					targets: [{ account_id: 'a' }],
					segments: [{ text: 'More' }],
					platform_data: { x: { a: 1 } },
				},
			},
		]);
	});

	it('adds a filled field to the query, on every page', async () => {
		const { sent, json } = await run(
			'comment.getAll',
			[{ postId: 'p', account_id: 'a', returnAll: true, moreFields: { q: 'price' } }],
			[{ data: [{ id: 1 }], pagination: { next_cursor: 'n' } }, { data: [{ id: 2 }] }],
		);
		expect(sent.map((s) => s.qs)).toEqual([
			{ account_id: 'a', q: 'price' },
			{ account_id: 'a', cursor: 'n', q: 'price' },
		]);
		expect(json).toEqual([{ id: 1 }, { id: 2 }]);
	});

	it('uses the fields of the item it runs for', async () => {
		const { sent } = await run('account.getLimits', [
			{ accountId: 'a', moreFields: { page_id: 'p1' } },
			{ accountId: 'b' },
		]);
		expect(sent.map((s) => s.qs)).toEqual([{ page_id: 'p1' }, undefined]);
	});
});

it('ships only the built files and has no runtime dependencies', () => {
	expect(readJson('package.json').files).toEqual(['dist']);
	expect(readJson('package.json').dependencies).toBeUndefined();
});
