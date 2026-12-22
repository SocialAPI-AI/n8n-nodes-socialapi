import type { INodeProperties } from 'n8n-workflow';
const showFor = (ops: string[]) => ({ show: { resource: ['conversation'], operation: ops } });

export const conversationFields: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['conversation'] } },
		options: [
			{ name: 'Get', value: 'get', action: 'Get a conversation' },
			{ name: 'Get Many', value: 'getAll', action: 'Get many conversations' },
			{ name: 'List Messages', value: 'listMessages', action: 'List messages' },
			{ name: 'Mark Read', value: 'markRead', action: 'Mark a conversation as read' },
			{ name: 'Send Message', value: 'send', action: 'Send a direct message' },
			{
				name: 'Send Typing or Seen',
				value: 'senderAction',
				action: 'Show typing or mark messages as seen',
				description:
					'Show the person a typing indicator, or mark their messages as seen, without sending a message',
			},
			{ name: 'Update', value: 'update', action: 'Archive or unarchive a conversation' },
		],
		default: 'getAll',
	},
	{
		displayName: 'Conversation ID',
		name: 'conversationId',
		type: 'string',
		default: '',
		required: true,
		displayOptions: showFor(['get', 'listMessages', 'send', 'senderAction', 'markRead', 'update']),
	},
	{
		displayName: 'Text',
		name: 'text',
		type: 'string',
		typeOptions: { rows: 3 },
		default: '',
		required: true,
		displayOptions: showFor(['send']),
	},
	{
		displayName: 'Account ID',
		name: 'account_id',
		type: 'string',
		default: '',
		required: true,
		displayOptions: showFor(['send', 'senderAction']),
		description: 'The connected account that owns the conversation. It is the sender.',
	},
	{
		displayName: 'Action',
		name: 'senderAction',
		type: 'options',
		default: 'typing_on',
		required: true,
		options: [
			{
				name: 'Mark Seen',
				value: 'mark_seen',
				description:
					'Show the person their messages were seen. Unlike Mark Read, the person sees this. Not supported on Telegram.',
			},
			{
				name: 'Typing Off',
				value: 'typing_off',
				description: 'Hide the typing indicator. Does nothing on WhatsApp and Telegram.',
			},
			{
				name: 'Typing On',
				value: 'typing_on',
				description:
					'Show a typing indicator. It clears after about 20 seconds (25 on WhatsApp) or when you send a message. On Telegram, it clears after about 5 seconds. Not supported on Bluesky.',
			},
		],
		displayOptions: showFor(['senderAction']),
		description:
			"Instagram and Messenger accept this only within 24 hours of the person's last message",
	},
	{
		displayName: 'Status',
		name: 'status',
		type: 'options',
		default: 'archived',
		options: [
			{ name: 'Active', value: 'active' },
			{ name: 'Archived', value: 'archived' },
		],
		displayOptions: showFor(['update']),
		description: 'Archive the conversation, or move it back to active',
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: showFor(['getAll']),
		options: [
			{ displayName: 'Account ID', name: 'account_id', type: 'string', default: '' },
			{ displayName: 'Brand ID', name: 'brand_id', type: 'string', default: '' },
			{
				displayName: 'Page ID',
				name: 'page_id',
				type: 'string',
				default: '',
				description:
					'Only conversations on this page of a multi-page account, such as a Facebook Page',
			},
			{ displayName: 'Platform', name: 'platform', type: 'string', default: '' },
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: 'active',
				options: [
					{ name: 'Active', value: 'active' },
					{ name: 'Archived', value: 'archived' },
				],
			},
		],
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: showFor(['getAll', 'listMessages']),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		description: 'Max number of results to return',
		typeOptions: { minValue: 1 },
		displayOptions: {
			show: {
				resource: ['conversation'],
				operation: ['getAll', 'listMessages'],
				returnAll: [false],
			},
		},
	},
];
