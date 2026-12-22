import type { IHookFunctions, INode, IWebhookFunctions } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { SocialApiTrigger } from '../nodes/SocialApiTrigger/SocialApiTrigger.node';

const SECRET = 'whsec_test';
const SENT_AT = 1790000000;
const BODY = '{"event":"comment.received","data":{"id":"c1","account_id":"acc_1"}}';
// Worked out with `openssl dgst -sha256 -hmac whsec_test` over "<timestamp>.<body>" and "<body>".
const V2 = 'sha256=8632c6f22ec355dd06e8b056b052dc67d250cad70b3b7684874edf63f9b18877';
const V1 = 'sha256=13ebefe6972fa3ca2e6e280e3999233c253fb651a4c0f20ebee9ecec97b44dc0';

const node: INode = {
	id: 'n1',
	name: 'SocialAPI Trigger',
	type: 'n8n-nodes-socialapi.socialApiTrigger',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

afterEach(() => jest.restoreAllMocks());

describe('SocialApiTrigger webhook', () => {
	/** Deliver one request, `age` seconds after it was signed. */
	async function deliver({
		headers = {
			'x-socialapi-timestamp': String(SENT_AT),
			'x-socialapi-signature-v2': V2,
			'x-socialapi-signature': V1,
		} as Record<string, string>,
		body = BODY,
		age = 0,
		staticData = { webhookId: 'wh_1', webhookSecret: SECRET } as Record<string, unknown>,
		rawBody = Buffer.from(body) as Buffer | null,
	} = {}) {
		jest.spyOn(Date, 'now').mockReturnValue((SENT_AT + age) * 1000);
		const send = jest.fn();
		const status = jest.fn(() => ({ send }));
		const warn = jest.fn();
		const ctx = {
			getRequestObject: () => ({ body: JSON.parse(body), rawBody }),
			getHeaderData: () => headers,
			getResponseObject: () => ({ status }),
			getWorkflowStaticData: () => staticData,
			getNodeParameter: () => '',
			logger: { warn },
			helpers: { returnJsonArray: (d: unknown) => [{ json: d }] },
		} as unknown as IWebhookFunctions;
		const result = await new SocialApiTrigger().webhook.call(ctx);
		return { result, status, send, warn };
	}
	const accepted = { workflowData: [[{ json: JSON.parse(BODY) }]] };

	async function expectRefused(args: Parameters<typeof deliver>[0]) {
		const { result, status } = await deliver(args);
		expect(status).toHaveBeenCalledWith(401);
		expect(result).toEqual({ noWebhookResponse: true });
	}

	const v2Headers = (signature: string, timestamp = String(SENT_AT)) => ({
		'x-socialapi-timestamp': timestamp,
		'x-socialapi-signature-v2': signature,
		'x-socialapi-signature': V1,
	});

	it('starts the workflow on a right v2 signature', async () => {
		expect((await deliver()).result).toEqual(accepted);
	});

	it.each([-300, 300])('accepts a request signed %d seconds from now', async (age) => {
		expect((await deliver({ age })).result).toEqual(accepted);
	});

	it.each([-301, 301])('refuses a request signed %d seconds from now', async (age) => {
		await expectRefused({ age });
	});

	it('refuses a wrong v2 signature, even when the v1 signature is right', async () => {
		await expectRefused({ headers: v2Headers('sha256=' + '0'.repeat(64)) });
		await expectRefused({ headers: v2Headers('') });
		await expectRefused({ headers: v2Headers('é'.repeat(V2.length)) });
	});

	it('refuses a changed body', async () => {
		await expectRefused({ body: BODY.replace('c1', 'c2') });
	});

	it('refuses a timestamp that was changed, is missing or is not a number', async () => {
		await expectRefused({ headers: v2Headers(V2, String(SENT_AT + 1)) });
		await expectRefused({ headers: v2Headers(V2, 'soon') });
		await expectRefused({ headers: { 'x-socialapi-signature-v2': V2 } });
	});

	it('checks the raw bytes, not the parsed body', async () => {
		await expectRefused({ rawBody: Buffer.from(BODY + ' ') });
		await expectRefused({ rawBody: null });
	});

	it('accepts a v1 signature when no v2 header was sent', async () => {
		const { result } = await deliver({ headers: { 'x-socialapi-signature': V1 } });
		expect(result).toEqual(accepted);
	});

	it('refuses a wrong v1 signature and a request without any signature', async () => {
		await expectRefused({ headers: { 'x-socialapi-signature': V2 } });
		await expectRefused({ headers: {} });
	});

	it('starts no workflow without a stored secret, and says what to do', async () => {
		for (const headers of [{}, v2Headers(V2)]) {
			const { result, status, send, warn } = await deliver({ headers, staticData: {} });
			expect(status).toHaveBeenCalledWith(401);
			expect(result).toEqual({ noWebhookResponse: true });
			const message = expect.stringContaining('Deactivate the workflow and activate it again');
			expect(send).toHaveBeenCalledWith(message);
			expect(warn).toHaveBeenCalledWith(message);
		}
	});
});

describe('SocialApiTrigger activation', () => {
	/** What n8n does on activation and on start: checkExists, then create if it says no. */
	async function activate(
		staticData: Record<string, unknown>,
		http: (request: string) => unknown = () => ({}),
	) {
		const requests: string[] = [];
		const warn = jest.fn();
		const ctx = {
			getWorkflowStaticData: () => staticData,
			getNodeWebhookUrl: () => 'https://n8n.test/webhook/1',
			getNodeParameter: () => ['comment.received'],
			getNode: () => node,
			getCredentials: async () => ({ baseUrl: 'https://api.test' }),
			helpers: {
				httpRequestWithAuthentication: async (_c: string, o: { method: string; url: string }) => {
					const request = `${o.method} ${o.url.replace('https://api.test/v1', '')}`;
					requests.push(request);
					return http(request);
				},
			},
			logger: { warn },
		} as unknown as IHookFunctions;
		const { checkExists, create } = new SocialApiTrigger().webhookMethods.default;
		const run = async () => (await checkExists.call(ctx)) || (await create.call(ctx));
		const error = await run().then(
			() => undefined,
			(e) => e,
		);
		return { requests, error, warn };
	}

	it('keeps a registered webhook whose secret is stored', async () => {
		const staticData = { webhookId: 'wh_1', webhookSecret: 's1' };
		const { requests, error } = await activate(staticData);
		expect(error).toBeUndefined();
		expect(requests).toEqual(['GET /webhooks/wh_1']);
		expect(staticData).toEqual({ webhookId: 'wh_1', webhookSecret: 's1' });
	});

	it('registers again when no secret is stored, then removes the old webhook', async () => {
		const staticData = { webhookId: 'wh_1' };
		const { requests, error } = await activate(staticData, (r) =>
			r === 'POST /webhooks' ? { id: 'wh_2', secret: 's2' } : {},
		);
		expect(error).toBeUndefined();
		expect(requests).toEqual(['POST /webhooks', 'DELETE /webhooks/wh_1']);
		expect(staticData).toEqual({ webhookId: 'wh_2', webhookSecret: 's2' });
	});

	it('stays active and logs when the old webhook cannot be removed', async () => {
		const staticData = { webhookId: 'wh_1' };
		const { error, warn } = await activate(staticData, (r) => {
			if (r === 'POST /webhooks') return { id: 'wh_2', secret: 's2' };
			throw new NodeApiError(node, { message: 'upstream down' }, { httpCode: '503' });
		});
		expect(error).toBeUndefined();
		expect(warn.mock.calls[0][0]).toContain('wh_1');
		expect(staticData).toEqual({ webhookId: 'wh_2', webhookSecret: 's2' });
	});

	it('fails the activation with a clear message when the API returns no secret', async () => {
		const staticData = {};
		const { requests, error } = await activate(staticData, () => ({ id: 'wh_2' }));
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toContain('did not return a signing secret');
		expect(requests).toEqual(['POST /webhooks', 'DELETE /webhooks/wh_2']);
		expect(staticData).toEqual({});
	});
});
