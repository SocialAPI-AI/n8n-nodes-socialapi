import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { apiRequest, encodePathPart } from '../SocialApi/transport';
import { verifyDelivery } from './helpers';

const NO_SECRET =
	'This trigger has no signing secret, so it cannot check the request. Deactivate the workflow and activate it again to register a new webhook.';

/** Delete a webhook in SocialAPI. A failure is logged, so it never blocks the workflow. */
async function deleteWebhook(this: IHookFunctions, webhookId: string): Promise<void> {
	try {
		await apiRequest.call(
			this as unknown as IExecuteFunctions,
			'DELETE',
			`/webhooks/${encodePathPart(webhookId)}`,
		);
	} catch (error) {
		// A 404 means the webhook is already gone, which is the goal.
		if (error instanceof NodeApiError && error.httpCode === '404') return;
		this.logger.warn(
			`SocialAPI Trigger: could not delete webhook ${webhookId}: ${(error as Error).message}`,
		);
	}
}

export class SocialApiTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SocialAPI Trigger',
		name: 'socialApiTrigger',
		// The icon carries its own white background, so one file suits both themes.
		icon: { light: 'file:socialApi.svg', dark: 'file:socialApi.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts a workflow on SocialAPI events (comments, DMs, reviews, mentions, posts)',
		defaults: { name: 'SocialAPI Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'socialApiApi', required: true }],
		webhooks: [
			{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
		],
		properties: [
			{
				displayName: 'Event Names or IDs',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: [],
				options: [],
				typeOptions: { loadOptionsMethod: 'getEvents' },
				description:
					'Which event types should start the workflow. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Account ID Filter',
				name: 'accountId',
				type: 'string',
				default: '',
				description: 'If set, only emit events for this connected account',
			},
		],
	};

	methods = {
		loadOptions: {
			async getEvents(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const res = await apiRequest.call(this, 'GET', '/webhooks/events');
				const data = (res.data as IDataObject[]) ?? [];
				return data.map((e) => ({
					name: `${e.event as string}${e.description ? `: ${e.description as string}` : ''}`,
					value: e.event as string,
				}));
			},
		},
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				// The API returns the secret only at registration, so a webhook without a
				// stored one is registered again.
				if (!data.webhookId || !data.webhookSecret) return false;
				try {
					await apiRequest.call(
						this as unknown as IExecuteFunctions,
						'GET',
						`/webhooks/${encodePathPart(data.webhookId)}`,
					);
					return true;
				} catch {
					delete data.webhookId;
					delete data.webhookSecret;
					return false;
				}
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				const events = this.getNodeParameter('events') as string[];
				if (!events.length)
					throw new NodeOperationError(this.getNode(), 'Select at least one event');
				let res: IDataObject;
				try {
					res = await apiRequest.call(
						this as unknown as IExecuteFunctions,
						'POST',
						'/webhooks',
						{ url, events },
					);
				} catch (error) {
					// Surface the registration failure's HTTP status/body to the user.
					throw new NodeApiError(this.getNode(), error as JsonObject);
				}
				if (!res.secret) {
					if (res.id) await deleteWebhook.call(this, res.id as string);
					throw new NodeOperationError(
						this.getNode(),
						'SocialAPI did not return a signing secret, so the trigger cannot check incoming events. Activate the workflow again.',
					);
				}
				const data = this.getWorkflowStaticData('node');
				const withoutSecret = data.webhookSecret ? undefined : data.webhookId;
				data.webhookId = res.id;
				data.webhookSecret = res.secret;
				if (withoutSecret) await deleteWebhook.call(this, withoutSecret as string);
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.webhookId) {
					await deleteWebhook.call(this, data.webhookId as string);
					delete data.webhookId;
					delete data.webhookSecret;
				}
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const body = req.body as IDataObject;
		const staticData = this.getWorkflowStaticData('node');
		const secret = staticData.webhookSecret as string | undefined;

		const refuse = (message: string): IWebhookResponseData => {
			this.getResponseObject().status(401).send(message);
			return { noWebhookResponse: true };
		};
		if (!secret) {
			this.logger.warn(`SocialAPI Trigger: ${NO_SECRET}`);
			return refuse(NO_SECRET);
		}

		// Verify against the RAW request bytes the server signed, not a
		// re-serialization of the parsed body (key order/whitespace would differ
		// and break the HMAC). n8n populates `req.rawBody` for webhook nodes.
		const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
		if (!rawBody || !verifyDelivery(rawBody, this.getHeaderData() as IDataObject, secret)) {
			return refuse('invalid signature');
		}

		// Registration handshake: ACK with 200, do not start a workflow run.
		const event = (body.event as string) || '';
		if (event === 'webhook.test' || (body.data as IDataObject)?.verification === true) {
			return { webhookResponse: { ok: true } };
		}

		// Optional account filter.
		const accountFilter = this.getNodeParameter('accountId') as string;
		if (accountFilter) {
			const evtAccount = ((body.data as IDataObject)?.account_id as string) || '';
			if (evtAccount && evtAccount !== accountFilter) {
				return { webhookResponse: { ok: true } };
			}
		}

		return { workflowData: [this.helpers.returnJsonArray(body)] };
	}
}
