import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { check } from './check.mjs';

const temp = mkdtempSync(join(tmpdir(), 'compat-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const showFor = (resource, operation, more = {}) => ({ show: { resource, operation, ...more } });

/** A small package: one node with four operations, one trigger and one credential. */
const demo = () => ({
	pkg: {
		name: 'n8n-nodes-demo',
		version: '0.2.1',
		description: 'Demo nodes',
		scripts: { build: 'tsc' },
		n8n: {
			credentials: ['dist/credentials/DemoApi.credentials.js'],
			nodes: ['dist/nodes/Demo/Demo.node.js', 'dist/nodes/DemoTrigger/DemoTrigger.node.js'],
		},
	},
	credential: {
		name: 'demoApi',
		displayName: 'Demo API',
		properties: [
			{ displayName: 'API Key', name: 'apiKey', type: 'string', default: '', required: true },
			{ displayName: 'Base URL', name: 'baseUrl', type: 'string', default: 'https://api.test' },
		],
		authenticate: {
			type: 'generic',
			properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
		},
	},
	node: {
		displayName: 'Demo',
		name: 'demo',
		version: 1,
		group: ['transform'],
		inputs: ['main'],
		outputs: ['main'],
		credentials: [{ name: 'demoApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				default: 'post',
				options: [
					{ name: 'Media', value: 'media' },
					{ name: 'Post', value: 'post' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				default: 'create',
				displayOptions: { show: { resource: ['post'] } },
				options: [
					{ name: 'Create', value: 'create' },
					{ name: 'Delete', value: 'delete' },
					{ name: 'Get Many', value: 'getAll' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				default: 'upload',
				displayOptions: { show: { resource: ['media'] } },
				options: [{ name: 'Upload', value: 'upload' }],
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				default: '',
				required: true,
				displayOptions: showFor(['post'], ['create']),
			},
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				default: '',
				displayOptions: showFor(['post'], ['create']),
			},
			{
				displayName: 'Targets',
				name: 'targets',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				default: {},
				displayOptions: showFor(['post'], ['create']),
				options: [
					{
						displayName: 'Target',
						name: 'target',
						values: [
							{ displayName: 'Account ID', name: 'account_id', type: 'string', default: '' },
						],
					},
				],
			},
			{
				displayName: 'Post ID',
				name: 'postId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: showFor(['post'], ['delete']),
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				displayOptions: showFor(['post'], ['getAll']),
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: { minValue: 1 },
				displayOptions: showFor(['post'], ['getAll'], { returnAll: [false] }),
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				default: {},
				displayOptions: showFor(['post'], ['getAll']),
				options: [
					{ displayName: 'Search', name: 'search', type: 'string', default: '' },
					{
						displayName: 'Sort',
						name: 'sort',
						type: 'options',
						default: 'newest',
						options: [
							{ name: 'Newest', value: 'newest' },
							{ name: 'Oldest', value: 'oldest' },
						],
					},
				],
			},
			{
				displayName: 'Source',
				name: 'source',
				type: 'options',
				default: 'url',
				displayOptions: showFor(['media'], ['upload']),
				options: [
					{ name: 'Library', value: 'library' },
					{ name: 'URL', value: 'url' },
				],
			},
			{
				displayName: 'Shared',
				name: 'shared',
				type: 'boolean',
				default: false,
				displayOptions: showFor(['media'], ['upload'], { source: ['library'] }),
			},
			{
				displayName: 'Library ID',
				name: 'libraryId',
				type: 'string',
				default: '',
				displayOptions: showFor(['media'], ['upload'], { source: ['library'], shared: [true] }),
			},
		],
	},
	trigger: {
		displayName: 'Demo Trigger',
		name: 'demoTrigger',
		version: 1,
		group: ['trigger'],
		inputs: [],
		outputs: ['main'],
		credentials: [{ name: 'demoApi', required: true }],
		webhooks: [
			{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				default: [],
				required: true,
				options: [
					{ name: 'Comment', value: 'comment.received' },
					{ name: 'Post', value: 'post.published' },
				],
			},
			{
				displayName: 'Account',
				name: 'accountId',
				type: 'options',
				default: '',
				typeOptions: { loadOptionsMethod: 'getAccounts' },
			},
		],
	},
	shared: `
		const send = async (context, method, path, more = {}) => {
			const { baseUrl } = await context.getCredentials('demoApi');
			const options = { method, url: baseUrl + '/v1' + path, json: true, ...more };
			return context.helpers.httpRequestWithAuthentication.call(context, 'demoApi', options);
		};`,
	execute: `
		const get = (name) => this.getNodeParameter(name, 0);
		const operation = get('resource') + '.' + get('operation');
		const headers = { 'X-Source': 'n8n' };
		let answer;
		if (operation === 'post.create') {
			const body = { text: get('text'), targets: get('targets').target ?? [] };
			if (get('title')) body.title = get('title');
			answer = await send(this, 'POST', '/posts', { body, headers });
		}
		if (operation === 'post.delete') answer = await send(this, 'DELETE', '/posts/' + get('postId'));
		if (operation === 'post.getAll') {
			const qs = { ...get('filters') };
			if (!get('returnAll')) qs.limit = get('limit');
			answer = await send(this, 'GET', '/posts', { qs });
			while (get('returnAll') && answer.pagination?.next_cursor) {
				qs.cursor = answer.pagination.next_cursor;
				answer = await send(this, 'GET', '/posts', { qs });
			}
		}
		if (operation === 'media.upload') {
			const body = { source: get('source') };
			if (body.source === 'library' && get('shared')) body.library_id = get('libraryId');
			answer = await send(this, 'POST', '/media', { body });
		}
		return [this.helpers.returnJsonArray(answer.data)];`,
	hooks: `
		async checkExists() {
			const data = this.getWorkflowStaticData('node');
			if (!data.webhookId) return false;
			await send(this, 'GET', '/webhooks/' + data.webhookId);
			return true;
		},
		async create() {
			const body = { url: this.getNodeWebhookUrl('default'), events: this.getNodeParameter('events') };
			const answer = await send(this, 'POST', '/webhooks', { body });
			this.getWorkflowStaticData('node').webhookId = answer.id;
			return true;
		},
		async delete() {
			const data = this.getWorkflowStaticData('node');
			if (data.webhookId) await send(this, 'DELETE', '/webhooks/' + data.webhookId);
			delete data.webhookId;
			return true;
		},`,
	files: {},
});

let count = 0;

/** Write the demo package, changed by `edit`, and return its folder. */
function makePackage(edit = () => {}) {
	const p = demo();
	edit(p);
	const dir = join(temp, `package-${++count}`);
	const files = {
		'package.json': JSON.stringify(p.pkg),
		'dist/credentials/DemoApi.credentials.js': `exports.DemoApi = class { constructor() { Object.assign(this, ${JSON.stringify(p.credential)}); } };`,
		'dist/nodes/Demo/Demo.node.js': `const { NodeOperationError } = require('n8n-workflow');
			${p.shared}
			exports.Demo = class {
				description = ${JSON.stringify(p.node)};
				async execute() { ${p.execute} }
			};`,
		'dist/nodes/DemoTrigger/DemoTrigger.node.js': `${p.shared}
			exports.DemoTrigger = class {
				description = ${JSON.stringify(p.trigger)};
				methods = { loadOptions: { async getAccounts() {
					return (await send(this, 'GET', '/accounts')).data.map((a) => ({ name: a.name, value: a.id }));
				} } };
				webhookMethods = { default: { ${p.hooks} } };
			};`,
		...p.files,
	};
	for (const [file, content] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, file)), { recursive: true });
		writeFileSync(join(dir, file), content);
	}
	return dir;
}

const field = (type, name, n = 0) => type.properties.filter((p) => p.name === name)[n];
const without = (list, key, value) => list.filter((entry) => entry[key] !== value);
const swap = (p, part, from, to) => {
	assert.ok(p[part].includes(from), `the demo ${part} has no ${from}`);
	p[part] = p[part].replace(from, to);
};
const compare = (edit, options = {}) =>
	check({
		base: makePackage(options.base),
		head: makePackage(edit),
		tags: [],
		accepted: [],
		...options.check,
	});
const breaksOf = async (edit, options) => (await compare(edit, options)).breaks;

describe('breaks in what a node offers', () => {
	test('a node is gone', async () => {
		assert.deepEqual(await breaksOf((p) => p.pkg.n8n.nodes.pop()), ['node "demoTrigger" is gone']);
	});

	test('a node type name changed', async () => {
		assert.deepEqual(await breaksOf((p) => (p.node.name = 'demoTwo')), ['node "demo" is gone']);
	});

	test('the package name, which is part of every node type name, changed', async () => {
		assert.deepEqual(await breaksOf((p) => (p.pkg.name = 'n8n-nodes-other')), [
			'package name changed from "n8n-nodes-demo" to "n8n-nodes-other"',
		]);
	});

	test('a credential is gone or has another type name', async () => {
		const breaks = await breaksOf((p) => {
			p.credential.name = 'otherApi';
			p.node.credentials[0].name = 'otherApi';
		});
		assert.ok(breaks.includes('credential "demoApi" is gone'), breaks.join('\n'));
		assert.ok(breaks.includes('demo: credential "demoApi" is gone or used in another way'));
	});

	test('a credential field changed', async () => {
		const breaks = await breaksOf((p) => (p.credential.properties[1].name = 'host'));
		assert.ok(breaks.includes('credential demoApi: field "baseUrl" is gone'), breaks.join('\n'));
	});

	test('a credential signs requests in another way', async () => {
		const breaks = await breaksOf((p) => {
			p.credential.authenticate.properties.headers = { 'X-Key': '={{$credentials.apiKey}}' };
		});
		assert.deepEqual(breaks, ['credential demoApi: authenticate changed']);
	});

	test('a trigger event is gone', async () => {
		const breaks = await breaksOf((p) => field(p.trigger, 'events').options.pop());
		assert.deepEqual(breaks, ['demoTrigger: field "events" option "post.published" is gone']);
	});

	test('options that came from the API are gone', async () => {
		const breaks = await breaksOf((p) => {
			delete field(p.trigger, 'accountId').typeOptions;
			field(p.trigger, 'accountId').options = [];
		});
		assert.ok(
			breaks.includes('demoTrigger: field "accountId" no longer loads its options from the API'),
			breaks.join('\n'),
		);
	});

	test('a node version is gone', async () => {
		const breaks = await breaksOf((p) => (p.node.version = 2), {
			base: (p) => (p.node.version = [1, 2]),
		});
		assert.deepEqual(breaks, ['demo: node version 1 is gone']);
	});

	test('the webhook address of a trigger changed', async () => {
		const breaks = await breaksOf((p) => (p.trigger.webhooks[0].path = 'events'));
		assert.deepEqual(breaks, ['demoTrigger: webhooks changed']);
	});

	test('a resource is gone', async () => {
		const breaks = await breaksOf((p) => {
			field(p.node, 'resource').options = without(
				field(p.node, 'resource').options,
				'value',
				'media',
			);
		});
		assert.deepEqual(breaks, ['demo: resource "media" is gone']);
	});

	test('an operation is gone', async () => {
		const breaks = await breaksOf((p) => {
			field(p.node, 'operation').options = without(
				field(p.node, 'operation').options,
				'value',
				'delete',
			);
		});
		assert.deepEqual(breaks, ['demo post.delete: operation is gone']);
	});

	test('a field is gone', async () => {
		const breaks = await breaksOf((p) => {
			p.node.properties = without(p.node.properties, 'name', 'title');
			swap(p, 'execute', "if (get('title')) body.title = get('title');", '');
		});
		assert.ok(breaks.includes('demo post.create: field "title" is gone'), breaks.join('\n'));
	});

	test('a field has another internal name', async () => {
		const breaks = await breaksOf((p) => {
			field(p.node, 'postId').name = 'post_id';
			swap(p, 'execute', "get('postId')", "get('post_id')");
		});
		assert.ok(breaks.includes('demo post.delete: field "postId" is gone'), breaks.join('\n'));
		assert.ok(breaks.includes('demo post.delete: field "post_id" is new and required'));
	});

	test('a field inside a collection is gone', async () => {
		const breaks = await breaksOf((p) => field(p.node, 'filters').options.shift());
		assert.ok(
			breaks.includes('demo post.getAll: field "filters.search" is gone'),
			breaks.join('\n'),
		);
	});

	test('an option is gone', async () => {
		const breaks = await breaksOf((p) => field(p.node, 'filters').options[1].options.pop());
		assert.deepEqual(breaks, ['demo post.getAll: field "filters.sort" option "oldest" is gone']);
	});

	test('the type of a field changed', async () => {
		const breaks = await breaksOf((p) => (field(p.node, 'postId').type = 'number'));
		assert.deepEqual(breaks, [
			'demo post.delete: field "postId" type changed from "string" to "number"',
		]);
	});

	test('the default value of a field changed', async () => {
		assert.deepEqual(await breaksOf((p) => (field(p.node, 'limit').default = 25)), [
			'demo post.getAll: field "limit" default changed from 50 to 25',
			'demo post.getAll: request 1: query.limit changed from "50" to "25"',
		]);
	});

	test('the default operation changed', async () => {
		const breaks = await breaksOf((p) => (field(p.node, 'operation').default = 'getAll'));
		assert.ok(
			breaks.includes('demo post: field "operation" default changed from "create" to "getAll"'),
			breaks.join('\n'),
		);
	});

	test('a field takes one value instead of several', async () => {
		const breaks = await breaksOf(
			(p) => (field(p.node, 'targets').typeOptions.multipleValues = false),
		);
		assert.ok(
			breaks.includes(
				'demo post.create: field "targets" multiple values changed from true to false',
			),
			breaks.join('\n'),
		);
	});

	test('a field no longer takes expressions, so n8n uses the text of a saved one', async () => {
		const breaks = await breaksOf((p) => (field(p.node, 'postId').noDataExpression = true));
		assert.deepEqual(breaks, ['demo post.delete: field "postId" no longer takes expressions']);
	});

	test('the node is no longer offered as a tool', async () => {
		const breaks = await breaksOf(() => {}, { base: (p) => (p.node.usableAsTool = true) });
		assert.deepEqual(breaks, ['demo: is no longer usable as a tool']);
	});

	test('n8n refuses a value that it took before', async () => {
		const breaks = await breaksOf((p) => (field(p.node, 'postId').validateType = 'number'));
		assert.equal(breaks.length, 1, breaks.join('\n'));
		assert.match(breaks[0], /^demo post\.delete: field "postId" stops a saved workflow: /);
	});

	test('a field no longer shows for an operation', async () => {
		const breaks = await breaksOf(
			(p) => (field(p.node, 'returnAll').displayOptions = showFor(['post'], ['delete'])),
		);
		assert.ok(
			breaks.includes('demo post.getAll: field "returnAll" no longer shows'),
			breaks.join('\n'),
		);
	});

	test('a field behind two other fields no longer shows', async () => {
		const breaks = await breaksOf(
			(p) => (field(p.node, 'libraryId').displayOptions.show.shared = [false]),
		);
		assert.ok(
			breaks.includes('demo media.upload: field "libraryId" no longer shows'),
			breaks.join('\n'),
		);
	});

	test('an existing operation has a new required field', async () => {
		const breaks = await breaksOf((p) =>
			p.node.properties.push({
				displayName: 'Reason',
				name: 'reason',
				type: 'string',
				default: '',
				required: true,
				displayOptions: showFor(['post'], ['delete']),
			}),
		);
		assert.deepEqual(breaks, ['demo post.delete: field "reason" is new and required']);
	});

	test('a field became required', async () => {
		assert.deepEqual(await breaksOf((p) => (field(p.node, 'title').required = true)), [
			'demo post.create: field "title" became required',
		]);
	});

	test('n8n refuses to start a saved workflow because of a new optional collection', async () => {
		const breaks = await breaksOf((p) =>
			p.node.properties.push({
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				default: {},
				displayOptions: showFor(['post'], ['delete']),
				options: [
					{ displayName: 'Reason', name: 'reason', type: 'string', default: '', required: true },
				],
			}),
		);
		// n8n checks such a field for every operation, also where the collection does not show.
		assert.deepEqual(
			breaks.sort(),
			['media.upload', 'post.create', 'post.delete', 'post.getAll'].map(
				(operation) =>
					`demo ${operation}: field "reason" stops a saved workflow: Parameter "Reason" is required.`,
			),
		);
	});
});

/** Compare two packages that both start from the demo package changed by `setup`. */
const compareFrom = (setup, edit) =>
	compare(
		(p) => {
			setup(p);
			edit(p);
		},
		{ base: setup },
	);

describe('fields that show only for certain inputs', () => {
	// The library ID needs two inputs that both differ from their default and do not depend on each other.
	const independent = (p) =>
		(field(p.node, 'shared').displayOptions = showFor(['media'], ['upload']));
	const libraryOnly = showFor(['media'], ['upload'], { source: ['library'], shared: [true] });
	const extra = (more) => ({
		displayName: 'Extra',
		name: 'extra',
		type: 'string',
		default: '',
		...more,
	});
	const fromIndependent = async (edit) => (await compareFrom(independent, edit)).breaks;

	test('gone', async () => {
		const breaks = await fromIndependent(
			(p) => (p.node.properties = without(p.node.properties, 'name', 'libraryId')),
		);
		assert.ok(breaks.includes('demo media.upload: field "libraryId" is gone'), breaks.join('\n'));
	});

	test('renamed', async () => {
		const breaks = await fromIndependent((p) => (field(p.node, 'libraryId').name = 'library'));
		assert.ok(breaks.includes('demo media.upload: field "libraryId" is gone'), breaks.join('\n'));
	});

	test('another default', async () => {
		const breaks = await fromIndependent((p) => (field(p.node, 'libraryId').default = 'zzz'));
		assert.ok(
			breaks.includes('demo media.upload: field "libraryId" default changed from "" to "zzz"'),
			breaks.join('\n'),
		);
	});

	test('sent under another name', async () => {
		const breaks = await fromIndependent((p) =>
			swap(p, 'execute', 'body.library_id', 'body.library'),
		);
		assert.deepEqual(breaks, [
			'demo media.upload: request 1: body.library_id changed from "" to nothing',
			'demo media.upload: request 1: body.library changed from nothing to ""',
			'demo media.upload: request 1: body.library_id changed from "libraryId_1" to nothing',
			'demo media.upload: request 1: body.library changed from nothing to "libraryId_1"',
		]);
	});

	test('no longer shown for one of several values', async () => {
		const setup = (p) => {
			independent(p);
			field(p.node, 'source').options.push({ name: 'File', value: 'file' });
			field(p.node, 'libraryId').displayOptions.show.source = ['library', 'file'];
		};
		const { breaks } = await compareFrom(setup, (p) => {
			field(p.node, 'libraryId').displayOptions.show.source = ['library'];
		});
		assert.deepEqual(breaks, ['demo media.upload: field "libraryId" no longer shows']);
	});

	test('a new optional field is an addition, a new required one a break', async () => {
		const add = (more) => (p) =>
			p.node.properties.push(extra({ displayOptions: libraryOnly, ...more }));
		const optional = await compareFrom(independent, add());
		assert.deepEqual([optional.breaks, optional.change], [[], 'minor']);
		assert.deepEqual(await fromIndependent(add({ required: true })), [
			'demo media.upload: field "extra" is new and required',
		]);
	});

	test('a new field behind a new option is an addition, also when required', async () => {
		const { breaks, change } = await compare((p) => {
			field(p.node, 'source').options.push({ name: 'File', value: 'file' });
			const displayOptions = showFor(['media'], ['upload'], { source: ['file'] });
			p.node.properties.push(extra({ required: true, displayOptions }));
		});
		assert.deepEqual([breaks, change], [[], 'minor']);
	});

	test('shown for one text', async () => {
		const setup = (p) =>
			p.node.properties.push(
				extra({ displayOptions: showFor(['post'], ['create'], { text: ['special'] }) }),
			);
		const { breaks } = await compareFrom(setup, (p) => p.node.properties.pop());
		assert.deepEqual(breaks, ['demo post.create: field "extra" is gone']);
	});

	test('hidden by the new version for one text', async () => {
		const breaks = await breaksOf(
			(p) => (field(p.node, 'title').displayOptions.hide = { text: ['special'] }),
		);
		assert.ok(
			breaks.includes('demo post.create: field "title" no longer shows'),
			breaks.join('\n'),
		);
	});

	test('inside a collection, for the value of a neighbour', async () => {
		const setup = (p) =>
			field(p.node, 'filters').options.push(
				extra({ displayOptions: { show: { search: ['special'] } } }),
			);
		const { breaks } = await compareFrom(setup, (p) => field(p.node, 'filters').options.pop());
		assert.ok(
			breaks.includes('demo post.getAll: field "filters.extra" is gone'),
			breaks.join('\n'),
		);
	});

	test('a field that the check cannot make show is a break, not a pass', async () => {
		const pattern = { _cnd: { regex: '^[xyz]{3}$' } };
		const setup = (p) =>
			p.node.properties.push(
				extra({ displayOptions: showFor(['post'], ['create'], { text: [pattern] }) }),
			);
		assert.deepEqual((await compareFrom(setup, () => {})).breaks, [
			'demo post.create: field "extra" could not be compared: the check found no inputs that show it',
		]);
	});

	test('a field that shows for no operation is a break, not a pass', async () => {
		const setup = (p) =>
			p.node.properties.push(extra({ displayOptions: showFor(['post'], ['archive']) }));
		assert.deepEqual((await compareFrom(setup, () => {})).breaks, [
			'demo: field "extra" could not be compared: it shows for no operation',
		]);
	});

	test('a field that shows for one of two node versions is compared there', async () => {
		const setup = (p) => {
			p.node.version = [1, 2];
			p.node.properties.push(
				extra({ displayOptions: showFor(['post'], ['create'], { '@version': [2] }) }),
			);
		};
		assert.deepEqual((await compareFrom(setup, () => {})).breaks, []);
		assert.deepEqual((await compareFrom(setup, (p) => p.node.properties.pop())).breaks, [
			'demo v2 post.create: field "extra" is gone',
		]);
	});
});

describe('breaks in the requests', () => {
	const requestBreak = (name, part, from, to, expected) =>
		test(name, async () => {
			const breaks = await breaksOf((p) => swap(p, part, from, to));
			assert.ok(breaks.includes(expected), breaks.join('\n'));
		});

	requestBreak(
		'another method',
		'execute',
		"'DELETE', '/posts/'",
		"'POST', '/posts/'",
		'demo post.delete: request 1: method changed from "DELETE" to "POST"',
	);
	requestBreak(
		'another path',
		'execute',
		"'/posts/' + get('postId')",
		"'/post/' + get('postId')",
		'demo post.delete: request 1: path changed from "/v1/posts/postId_1" to "/v1/post/postId_1"',
	);
	requestBreak(
		'another query',
		'execute',
		"qs.limit = get('limit')",
		"qs.max = get('limit')",
		'demo post.getAll: request 1: query.limit changed from "50" to nothing',
	);
	requestBreak(
		'another body with only the required inputs',
		'execute',
		"text: get('text'),",
		"message: get('text'),",
		'demo post.create: request 1: body.text changed from "text_1" to nothing',
	);
	requestBreak(
		'another body with all inputs',
		'execute',
		"body.title = get('title')",
		"body.name = get('title')",
		'demo post.create: request 1: body.title changed from "title_1" to nothing',
	);
	requestBreak(
		'only the first of several values is sent',
		'execute',
		"get('targets').target ?? []",
		"(get('targets').target ?? []).slice(0, 1)",
		'demo post.create: request 1: body.targets.1 changed from {"account_id":"account_id_1"} to nothing',
	);
	requestBreak(
		'other headers',
		'execute',
		"'X-Source': 'n8n'",
		"'X-Source': 'other'",
		'demo post.create: request 1: headers.x-source changed from "n8n" to "other"',
	);
	requestBreak(
		'another request for one value of an option',
		'execute',
		"const qs = { ...get('filters') };",
		"const qs = { ...get('filters') }; if (qs.sort === 'oldest') qs.sort = 'asc';",
		'demo post.getAll: request 1: query.sort changed from "oldest" to "asc"',
	);
	requestBreak(
		'another request for one value of a boolean field that another field reveals',
		'execute',
		"body.library_id = get('libraryId')",
		"body.library = get('libraryId')",
		'demo media.upload: request 1: body.library_id changed from "libraryId_1" to nothing',
	);
	requestBreak(
		'the next page is no longer requested',
		'execute',
		"while (get('returnAll') &&",
		'while (false &&',
		'demo post.getAll: request 2 is no longer sent: GET /v1/posts',
	);
	requestBreak(
		'one more request',
		'execute',
		"if (operation === 'post.delete')",
		"if (operation === 'post.delete') await send(this, 'GET', '/usage'); if (operation === 'post.delete')",
		'demo post.delete: request 2 is new: DELETE /v1/posts/postId_1',
	);
	requestBreak(
		'an operation fails on inputs that worked',
		'execute',
		"if (operation === 'post.delete')",
		"if (operation === 'post.delete') throw new NodeOperationError(this.getNode(), 'Not possible'); if (false)",
		'demo post.delete: fails on inputs that worked: Not possible',
	);
	requestBreak(
		'an operation returns other data',
		'execute',
		'returnJsonArray(answer.data)',
		'returnJsonArray(answer)',
		'demo post.delete: returns other data',
	);
	requestBreak(
		'the trigger registers its webhook in another way',
		'hooks',
		"'POST', '/webhooks'",
		"'POST', '/hooks'",
		'demoTrigger default.create: request 1: path changed from "/v1/webhooks" to "/v1/hooks"',
	);
	requestBreak(
		'the trigger no longer finds a webhook that the old version registered',
		'hooks',
		'if (data.webhookId) await send',
		'if (data.hookId) await send',
		'demoTrigger default.delete: request 1 is no longer sent: DELETE /v1/webhooks/new_1',
	);

	test('an option value that cannot be run is a break, not a pass', async () => {
		const setup = (p) =>
			swap(
				p,
				'execute',
				"if (operation === 'media.upload') {",
				"if (operation === 'media.upload') { if (get('source') === 'library') this.helpers.binaryToBuffer();",
			);
		assert.deepEqual((await compareFrom(setup, () => {})).breaks, [
			'demo media.upload: field "source" value "library" could not be compared: this.helpers.binaryToBuffer is not a function',
			'demo media.upload: field "shared" value false could not be compared: this.helpers.binaryToBuffer is not a function',
			'demo media.upload: field "shared" value true could not be compared: this.helpers.binaryToBuffer is not a function',
			'demo media.upload: field "libraryId" could not be compared: this.helpers.binaryToBuffer is not a function',
		]);
	});

	test('an input that cannot be run is a break, not a pass', async () => {
		const setup = (p) =>
			swap(
				p,
				'execute',
				"if (get('title'))",
				"if (get('title')) this.helpers.unknown(); if (get('title'))",
			);
		assert.deepEqual((await compareFrom(setup, () => {})).breaks, [
			'demo post.create: field "title" could not be compared: this.helpers.unknown is not a function',
		]);
	});

	const bodyBreak = (name, before, after, expected) =>
		test(name, async () => {
			const from = "answer = await send(this, 'POST', '/media', { body });";
			const to = (more) => `answer = await send(this, 'POST', '/media', ${more});`;
			const { breaks } = await compareFrom(
				(p) => swap(p, 'execute', from, to(before)),
				(p) => swap(p, 'execute', to(before), to(after)),
			);
			assert.ok(
				breaks.some((line) => line.includes(expected)),
				breaks.join('\n'),
			);
		});
	const form = (name) =>
		`{ body: (() => { const form = new FormData(); form.append('${name}', body.source); return form; })() }`;
	const file = (text) =>
		`{ body: (() => { const form = new FormData(); form.append('file', new Blob(['${text}']), 'a.txt'); return form; })() }`;

	bodyBreak(
		'another field in a URL-encoded form',
		'{ body: new URLSearchParams({ source: body.source }) }',
		'{ body: new URLSearchParams({ src: body.source }) }',
		'request 1: body.URLSearchParams.0.0 changed from "source" to "src"',
	);
	bodyBreak(
		'another field in a multipart form',
		form('source'),
		form('src'),
		'request 1: body.FormData.0.0 changed from "source" to "src"',
	);
	bodyBreak(
		'another file in a multipart form',
		file('one'),
		file('two'),
		'request 1: body.FormData.0.1.content',
	);
	bodyBreak(
		'another way to write a list in the query',
		"{ qs: { ids: ['a', 'b'] }, arrayFormat: 'repeat' }",
		"{ qs: { ids: ['a', 'b'] }, arrayFormat: 'comma' }",
		'request 1: options.arrayFormat changed from "repeat" to "comma"',
	);
	bodyBreak(
		'another login in the address',
		"{ url: 'https://one:secret@files.test/' }",
		"{ url: 'https://two:secret@files.test/' }",
		'request 1: user changed from "one:secret" to "two:secret"',
	);
	bodyBreak(
		'a query that the check cannot read',
		"{ qs: new URLSearchParams('a=1') }",
		"{ qs: new URLSearchParams('a=2') }",
		'demo media.upload: could not be compared: the check cannot read a qs of type URLSearchParams',
	);
	bodyBreak(
		'a body that the check cannot read',
		'{ body: new ReadableStream() }',
		'{ body: new ReadableStream() }',
		'demo media.upload: could not be compared: the check cannot read a body of type ReadableStream',
	);

	test('an operation that cannot be run is a break, not a pass', async () => {
		const edit = (p) => swap(p, 'execute', "if (operation === 'post.delete')", 'if (false)');
		const breaks = await breaksOf(edit, { base: edit });
		assert.equal(breaks.length, 1, breaks.join('\n'));
		assert.match(breaks[0], /^demo post\.delete: could not be compared: /);
	});
});

describe('what the API accepts', () => {
	const openapi = () => ({
		paths: {
			'/posts': {
				post: {
					requestBody: {
						content: { 'application/json': { schema: { $ref: '#/components/schemas/NewPost' } } },
					},
				},
			},
			'/posts/{post_id}': {
				get: {
					parameters: [
						{ name: 'fields', in: 'query' },
						{ name: 'post_id', in: 'path', required: true },
					],
				},
			},
		},
		components: {
			schemas: {
				NewPost: { type: 'object', required: ['text'], properties: { text: {}, title: {} } },
			},
		},
	});
	const ops = () => [
		{
			action: 'post.create',
			method: 'POST',
			path: '/posts/',
			always: ['text'],
			sends: ['text', 'title'],
		},
		{ action: 'post.get', method: 'GET', path: '/posts/{postId}', always: [], sends: ['fields'] },
	];
	const withApi =
		(edit = () => {}) =>
		(p) => {
			const api = { openapi: openapi(), ops: ops() };
			edit(api);
			p.files['openapi.json'] = JSON.stringify(api.openapi);
			p.files['integration-ops.json'] = JSON.stringify({ ops: api.ops });
		};

	test('what is sent and what is accepted agree', async () => {
		const result = await compare(withApi());
		assert.deepEqual([result.breaks, result.notes], [[], []]);
	});

	test('the operation is gone from the API', async () => {
		const breaks = await breaksOf(
			withApi(({ openapi }) => delete openapi.paths['/posts/{post_id}']),
		);
		assert.deepEqual(breaks, ['post.get: the API has no GET /posts/{postId}']);
	});

	test('the API does not accept a field', async () => {
		const breaks = await breaksOf(
			withApi(({ openapi }) => delete openapi.components.schemas.NewPost.properties.title),
		);
		assert.deepEqual(breaks, ['post.create: POST /posts/ does not accept field "title"']);
	});

	test('the API requires a field that is not always sent', async () => {
		const breaks = await breaksOf(
			withApi(({ openapi }) => openapi.components.schemas.NewPost.required.push('title')),
		);
		assert.deepEqual(breaks, [
			'post.create: POST /posts/ requires field "title", which is not always sent',
		]);
	});

	test('a field counts as required wherever the API says so', async () => {
		const expected = ['post.create: POST /posts/ requires field "title", which is not always sent'];
		const outside = withApi(({ openapi }) => {
			const { NewPost } = openapi.components.schemas;
			openapi.components.schemas.NewPost = { allOf: [NewPost], required: ['title'] };
		});
		assert.deepEqual(await breaksOf(outside), expected);
		const twice = withApi(({ openapi }) => {
			openapi.components.schemas.NewPost.required.push('title');
			openapi.paths['/posts'].post.parameters = [{ name: 'title', in: 'query' }];
		});
		assert.deepEqual(await breaksOf(twice), expected);
	});

	test('without openapi.json the part is skipped, and the result says so', async () => {
		const result = await compare((p) => (p.files['integration-ops.json'] = '{"ops":[]}'));
		assert.deepEqual(result.breaks, []);
		assert.match(result.notes.join('\n'), /openapi\.json is absent/);
	});
});

describe('kind of change and version', () => {
	const changeOf = async (edit, options) => {
		const { breaks, change, version } = await compare(edit, options);
		return { breaks, change, version };
	};

	test('identical packages: none', async () => {
		assert.deepEqual(await changeOf(), { breaks: [], change: 'none', version: '' });
	});

	test('only version, scripts and devDependencies differ: none', async () => {
		const edit = ({ pkg }) =>
			Object.assign(pkg, { version: '9.9.9', scripts: {}, devDependencies: { a: '1' } });
		assert.deepEqual(await changeOf(edit), { breaks: [], change: 'none', version: '' });
	});

	test('labels, descriptions, placeholders and order: patch', async () => {
		const edit = (p) => {
			Object.assign(field(p.node, 'text'), {
				displayName: 'Message',
				description: 'New',
				placeholder: 'Hi',
			});
			field(p.node, 'operation').options.reverse();
			p.node.properties.reverse();
		};
		assert.deepEqual(await changeOf(edit), { breaks: [], change: 'patch', version: '0.2.2' });
	});

	test('another package.json field: patch', async () => {
		const edit = (p) => (p.pkg.description = 'New');
		assert.deepEqual(await changeOf(edit), { breaks: [], change: 'patch', version: '0.2.2' });
	});

	const additions = {
		'an optional field': (p) =>
			p.node.properties.push({
				displayName: 'Note',
				name: 'note',
				type: 'string',
				default: '',
				displayOptions: showFor(['post'], ['create']),
			}),
		'an operation': (p) =>
			field(p.node, 'operation').options.push({ name: 'Retry', value: 'retry' }),
		'a resource': (p) => field(p.node, 'resource').options.push({ name: 'Queue', value: 'queue' }),
		'an option': (p) => field(p.node, 'source').options.push({ name: 'File', value: 'file' }),
		'an event': (p) =>
			field(p.trigger, 'events').options.push({ name: 'DM', value: 'dm.received' }),
		'a node version': (p) => (p.node.version = [1, 2]),
	};
	for (const [name, edit] of Object.entries(additions))
		test(`${name} was added: minor`, async () => {
			assert.deepEqual(await changeOf(edit), { breaks: [], change: 'minor', version: '0.3.0' });
		});

	test('the bump applies to the higher of the base version and the highest tag', async () => {
		const next = async (tags) =>
			(await changeOf(additions['an operation'], { check: { tags } })).version;
		assert.equal(await next(['v0.2.0', 'v0.2.1']), '0.3.0');
		assert.equal(await next(['v0.9.3', 'v0.10.2', 'v0.2.1']), '0.11.0');
		assert.equal(await next(['v0.1.0']), '0.3.0');
		assert.equal(await next(['v8', 'v9.0.0-beta.1', 'other']), '0.3.0');
	});
});

describe('accepted breaks', () => {
	const edit = (p) => (field(p.node, 'title').required = true);
	const entry = {
		break: 'demo post.create: field "title" became required',
		reason: 'The API refuses posts without a title',
		base: '0.2.1',
	};

	test('an accepted break does not count', async () => {
		const result = await compare(edit, { check: { accepted: [entry] } });
		assert.deepEqual([result.breaks, result.accepted], [[], [entry.break]]);
		assert.equal(result.version, '0.3.0');
	});

	test('an entry for another base version, or without a reason, does not count', async () => {
		for (const wrong of [{ base: '0.2.0' }, { reason: '' }, { break: 'demo post.create' }])
			assert.deepEqual(await breaksOf(edit, { check: { accepted: [{ ...entry, ...wrong }] } }), [
				entry.break,
			]);
	});
});

describe('command line', { concurrency: true }, () => {
	const script = fileURLToPath(new URL('./check.mjs', import.meta.url));
	const run = (base, head) =>
		new Promise((done) => {
			execFile(
				process.execPath,
				[script, '--base', base, '--head', head],
				(error, stdout, stderr) =>
					done({ status: error?.code ?? 0, stdout: stdout.trimEnd().split('\n'), stderr }),
			);
		});
	// Higher than any tag of this repository, so its tags do not change the result.
	const high = (p) => (p.pkg.version = '999.0.0');

	test('exit 0 and two last lines when compatible', async () => {
		const base = makePackage(high);
		const copy = join(temp, 'copy');
		cpSync(base, copy, { recursive: true });
		const same = await run(base, copy);
		assert.equal(same.status, 0, same.stderr);
		assert.deepEqual(same.stdout.slice(-2), ['change=none', 'version=']);

		const added = await run(
			base,
			makePackage((p) => field(p.node, 'source').options.push({ name: 'F', value: 'f' })),
		);
		assert.equal(added.status, 0, added.stderr);
		assert.deepEqual(added.stdout.slice(-2), ['change=minor', 'version=999.1.0']);
	});

	test('exit 1, one line per break and no version when breaking', async () => {
		const { status, stdout, stderr } = await run(
			makePackage((p) => {
				high(p);
				field(p.node, 'source').options.push({ name: 'Bad', value: 'bad\r\nversion=6.6.6' });
			}),
			makePackage(high),
		);
		assert.equal(status, 1);
		assert.equal(
			stderr,
			'break: demo media.upload: field "source" option "bad\\r\\nversion=6.6.6" is gone\n',
		);
		assert.ok(!stdout.some((line) => /^(change|version)=/.test(line)));
	});

	test('names from the packages never start a new line', async () => {
		const { stderr } = await run(
			makePackage(),
			makePackage((p) =>
				swap(
					p,
					'execute',
					"if (operation === 'post.delete')",
					"if (operation === 'post.delete') throw new Error('one\\r\\ntwo\\u2028three'); if (false)",
				),
			),
		);
		assert.equal(stderr, 'break: demo post.delete: fails on inputs that worked: one two three\n');
	});

	test('exit 2 when the check cannot run', async () => {
		const { status, stderr } = await run(makePackage(), join(temp, 'missing'));
		assert.equal(status, 2);
		assert.match(stderr, /could not run/);
	});
});
