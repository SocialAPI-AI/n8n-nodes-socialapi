import type { IExecuteFunctions, INodePropertyOptions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { SocialApi } from '../nodes/SocialApi/SocialApi.node';
import { generatedOperations } from '../nodes/SocialApi/generated/operations';
import { encodePathPart } from '../nodes/SocialApi/transport';

/** Run one operation with the same value in every id field; return the requests it makes. */
async function run(resource: string, operation: string, id: string, continueOnFail = false) {
	const requests: string[] = [];
	const params: Record<string, unknown> = {
		resource,
		operation,
		returnAll: false,
		limit: 10,
		filters: {},
		updateFields: {},
		moreFields: {},
		uploadOptions: {},
		source: 'binary',
		components: '[]',
	};
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string) => params[name] ?? (/id$/i.test(name) ? id : 'x'),
		continueOnFail: () => continueOnFail,
		getNode: () => ({ name: 'SocialAPI', type: 'socialApi', typeVersion: 1, parameters: {} }),
		getCredentials: async () => ({ baseUrl: 'https://api.test' }),
		helpers: {
			httpRequestWithAuthentication: async (_c: string, o: { method: string; url: string }) => {
				requests.push(`${o.method} ${o.url}`);
				return { data: [], media_id: id, upload_url: 'https://storage.test/put' };
			},
			httpRequest: async () => ({}),
			assertBinaryData: () => ({}),
			getBinaryDataBuffer: async () => Buffer.from('x'),
			returnJsonArray: () => [],
		},
	} as unknown as IExecuteFunctions;
	const output = await new SocialApi().execute.call(ctx);
	return { requests, output };
}

const ID = 'a/../b?c#d';
const ENC = 'a%2F..%2Fb%3Fc%23d';

// Every operation that puts an id in its path, with the request it must make.
const withId: Array<[string, string, string]> = [
	['account', 'listPages', `GET /accounts/${ENC}/pages`],
	['account', 'getLimits', `GET /accounts/${ENC}/limits`],
	['account', 'disconnect', `DELETE /accounts/${ENC}`],
	['brand', 'update', `PATCH /brands/${ENC}`],
	['brand', 'delete', `DELETE /brands/${ENC}`],
	['comment', 'getAll', `GET /inbox/comments/${ENC}`],
	['comment', 'reply', `POST /inbox/comments/${ENC}`],
	['comment', 'getReplies', `GET /inbox/comments/${ENC}/${ENC}/replies`],
	['comment', 'delete', `DELETE /inbox/comments/${ENC}/${ENC}`],
	['comment', 'hide', `POST /inbox/comments/${ENC}/${ENC}/hide`],
	['comment', 'unhide', `DELETE /inbox/comments/${ENC}/${ENC}/hide`],
	['comment', 'like', `POST /inbox/comments/${ENC}/${ENC}/like`],
	['comment', 'unlike', `DELETE /inbox/comments/${ENC}/${ENC}/like`],
	['comment', 'privateReply', `POST /inbox/comments/${ENC}/${ENC}/private-reply`],
	['conversation', 'get', `GET /inbox/conversations/${ENC}`],
	['conversation', 'listMessages', `GET /inbox/conversations/${ENC}/messages`],
	['conversation', 'send', `POST /inbox/conversations/${ENC}/messages`],
	['conversation', 'senderAction', `POST /inbox/conversations/${ENC}/sender-action`],
	['conversation', 'markRead', `POST /inbox/conversations/${ENC}/read`],
	['conversation', 'update', `PATCH /inbox/conversations/${ENC}`],
	['media', 'upload', `POST /media/${ENC}/verify`],
	['media', 'delete', `DELETE /media/${ENC}`],
	['mention', 'getAll', `GET /accounts/${ENC}/mentions`],
	['mention', 'reply', `POST /accounts/${ENC}/mentions/reply`],
	['post', 'get', `GET /posts/${ENC}`],
	['post', 'getMetrics', `GET /posts/${ENC}/metrics`],
	['post', 'delete', `DELETE /posts/${ENC}`],
	['post', 'publish', `POST /posts/${ENC}/publish`],
	['post', 'retry', `POST /posts/${ENC}/retry`],
	['post', 'unpublish', `POST /posts/${ENC}/unpublish`],
	['post', 'update', `PATCH /posts/${ENC}`],
	['review', 'getAll', `GET /inbox/reviews/${ENC}`],
	['review', 'reply', `POST /inbox/reviews/${ENC}/reply`],
	['whatsapp', 'listTemplates', `GET /platforms/whatsapp/accounts/${ENC}/templates`],
	['whatsapp', 'sendTemplate', `POST /platforms/whatsapp/accounts/${ENC}/send-template`],
];

const withoutId = [
	'account.connect',
	'account.exchange',
	'account.getAll',
	'brand.create',
	'brand.getAll',
	'comment.listPosts',
	'conversation.getAll',
	'media.getAll',
	'media.storage',
	'post.create',
	'post.getAll',
	'post.getConstraints',
	'post.validate',
	'queue.getAll',
];

describe('ids in request paths', () => {
	it('covers every hand-written operation of the node', () => {
		const all = new SocialApi().description.properties
			.filter((p) => p.name === 'operation')
			.flatMap((p) =>
				(p.options as INodePropertyOptions[]).map(
					(o) => `${p.displayOptions?.show?.resource?.[0]}.${o.value}`,
				),
			)
			.filter((action) => !(action in generatedOperations));
		expect([...withId.map(([r, o]) => `${r}.${o}`), ...withoutId].sort()).toEqual(all.sort());
	});

	it.each(withId)('%s %s keeps the id one encoded path part', async (resource, operation, want) => {
		const [method, path] = want.split(' ');
		const { requests } = await run(resource, operation, ID);
		expect(requests[requests.length - 1]).toBe(`${method} https://api.test/v1${path}`);
	});

	it.each(withId)('%s %s refuses the ids "..", "." and ""', async (resource, operation) => {
		for (const [id, message] of [
			['..', 'The ID ".." is not valid'],
			['.', 'The ID "." is not valid'],
			['', 'An ID is missing or empty'],
		]) {
			const err = await run(resource, operation, id).catch((e) => e);
			expect(err).toBeInstanceOf(NodeOperationError);
			expect(err.message).toBe(message);
			expect(err.context.itemIndex).toBe(0);
		}
	});

	it('sends a LinkedIn id unchanged', async () => {
		const urn = 'urn:li:comment:(urn:li:activity:1,2)';
		const { requests } = await run('comment', 'hide', urn);
		expect(requests).toEqual([`POST https://api.test/v1/inbox/comments/${urn}/${urn}/hide`]);
		expect(new URL(requests[0].slice(5)).pathname).toBe(`/v1/inbox/comments/${urn}/${urn}/hide`);
	});

	it('returns the error on the item when Continue On Fail is on', async () => {
		const { requests, output } = await run('post', 'get', '..', true);
		expect(requests).toEqual([]);
		expect(output).toEqual([
			[{ json: { error: 'The ID ".." is not valid' }, pairedItem: { item: 0 } }],
		]);
	});
});

describe('encodePathPart', () => {
	it.each([
		['a.b', 'a.b'],
		['..a', '..a'],
		['sapi_cmt_1', 'sapi_cmt_1'],
		[42, '42'],
		['a/b', 'a%2Fb'],
		['50% é', '50%25%20%C3%A9'],
	])('encodes %p as %p', (value, want) => {
		expect(encodePathPart(value)).toBe(want);
	});

	it.each([undefined, null, '', '  '])('refuses the missing value %p', (value) => {
		expect(() => encodePathPart(value)).toThrow('An ID is missing or empty');
	});

	it.each(['.', '..'])('refuses %p', (value) => {
		expect(() => encodePathPart(value)).toThrow(`The ID "${value}" is not valid`);
	});
});
