import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT = fileURLToPath(new URL('generate.mjs', import.meta.url));
const OUT = 'nodes/SocialApi/generated';
const root = mkdtempSync(join(tmpdir(), 'generate-'));
after(() => rmSync(root, { recursive: true, force: true }));

const json = (schema) => ({ content: { 'application/json': { schema } } });
const list = (item) => ({ type: 'array', items: item });
const text = { type: 'string' };
const id = (name) => ({ name, in: 'path', required: true, schema: text });
const query = (name, schema, more = {}) => ({ name, in: 'query', schema, ...more });
const op = (operationId, tag, summary, more = {}) => ({
	operationId,
	tags: [tag],
	summary,
	responses: { 200: json({ type: 'object', properties: { id: text } }) },
	...more,
});
const page = (properties) => ({ 200: json({ type: 'object', properties }) });

/** A small API: Things (some written by hand), a skipped tag, and every kind of field. */
function inputs() {
	return {
		spec: {
			openapi: '3.0.0',
			components: {
				schemas: {
					Color: { type: 'string', enum: ['dark_red', 'blue'] },
					Part: {
						type: 'object',
						required: ['name'],
						properties: { name: { type: 'string', example: 'wheel' }, note: text },
					},
				},
			},
			paths: {
				'/things': {
					get: op('listThings', 'Things', 'List things', {
						description: 'Returns your **things**, newest first. Uses a cursor.',
						parameters: [
							query('cursor', text),
							query('limit', { type: 'integer' }),
							query('tag', list(text), { description: 'Tags to look for' }),
						],
						responses: page({
							data: list({ $ref: '#/components/schemas/Part' }),
							next_cursor: text,
						}),
					}),
					post: op('createThing', 'Things', 'Create a thing', {
						requestBody: json({
							type: 'object',
							required: ['title', 'color', 'parts'],
							properties: {
								title: { type: 'string', description: "The thing's `title`" },
								color: { allOf: [{ $ref: '#/components/schemas/Color' }] },
								parts: list({ $ref: '#/components/schemas/Part' }),
								weight: { type: 'number', minimum: 1, description: 'Weight in kg. Defaults to 1' },
								is_new: { type: 'boolean', description: 'Set to true to mark it as new.' },
								secret_note: {
									type: 'string',
									description: 'SecretNote replaces the note of the thing.',
								},
								sold_at: { type: 'string', format: 'date-time' },
								labels: list(text),
								sizes: list({ type: 'integer' }),
								colors: list({ $ref: '#/components/schemas/Color' }),
								skipped: text,
							},
						}),
					}),
				},
				'/things/{thing_id}': {
					get: op('getThing', 'Things', 'Get a thing', {
						parameters: [id('thing_id'), query('fields', text), query('lang', text)],
					}),
					delete: op('deleteThing', 'Things', 'Delete a thing', {
						parameters: [id('thing_id')],
						responses: { 204: {} },
					}),
				},
				'/things/{thing_id}/photo': {
					get: op('getPhoto', 'Things', 'Get the photo', {
						parameters: [id('thing_id')],
						responses: {
							200: { content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } },
						},
					}),
				},
				'/things/import': {
					post: op('importThings', 'Things', 'Import things', {
						requestBody: {
							content: {
								'multipart/form-data': {
									schema: {
										type: 'object',
										required: ['file'],
										properties: {
											file: { type: 'string', format: 'binary', description: 'CSV file' },
										},
									},
								},
							},
						},
					}),
				},
				'/keys': { get: op('listKeys', 'Keys', 'List keys') },
			},
		},
		triage: {
			'tag:Keys': 'Admin.',
			'DELETE /things/{id}': 'Too dangerous.',
			'POST /things#skipped': 'Not for users.',
		},
		overrides: {
			resources: { Things: { value: 'thing', name: 'Thing' } },
			options: { blue: 'Sky Blue' },
			fields: {},
			operations: {},
		},
		manifest: {
			ops: [
				{
					action: 'thing.get',
					method: 'GET',
					path: '/things/{thing}',
					always: [],
					sends: ['lang'],
				},
			],
		},
	};
}

let count = 0;
/** Write the inputs into a checkout of their own and run the generator there. */
function checkout({ spec, triage, overrides, manifest }) {
	const cwd = join(root, `case${++count}`);
	const write = (file, value) => {
		mkdirSync(dirname(join(cwd, file)), { recursive: true });
		writeFileSync(join(cwd, file), typeof value === 'string' ? value : JSON.stringify(value));
	};
	write('openapi.json', spec);
	write('integration-triage.json', triage);
	write('generator.overrides.json', overrides);
	write('integration-ops.json', manifest);
	write(
		'README.md',
		'# Node\n\n<!-- generated operations: start -->\nold\n<!-- generated operations: end -->\n\nEnd\n',
	);
	const run = (...args) => {
		const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
			cwd,
			encoding: 'utf8',
		});
		return { status, stdout, stderr };
	};
	const files = () =>
		readdirSync(cwd, { recursive: true, withFileTypes: true })
			.filter((f) => f.isFile())
			.map((f) => join(f.parentPath, f.name))
			.sort()
			.map((f) => [f, readFileSync(f, 'utf8')]);
	const load = (file) => import(pathToFileURL(join(cwd, OUT, file)));
	return { cwd, write, run, files, load, read: (f) => readFileSync(join(cwd, f), 'utf8') };
}

/** The generated resource `thing`, with its fields by operation. */
async function thing(change = () => {}) {
	const all = inputs();
	change(all);
	const repo = checkout(all);
	const result = repo.run();
	assert.equal(result.stderr, '');
	assert.equal(result.status, 0);
	const { operations, fields } = await repo.load('descriptions/thing.ts');
	const { generatedOperations, generatedFields } = await repo.load('operations.ts');
	const of = (operation) => {
		const own = fields.filter((f) => f.displayOptions.show.operation[0] === operation);
		const more = own.flatMap((f) => (f.type === 'collection' ? f.options : []));
		return Object.fromEntries([...own, ...more].map((f) => [f.name, f]));
	};
	return { repo, result, operations, generatedOperations, generatedFields, of };
}

describe('operations', () => {
	it('adds what is neither written by hand nor skipped, whatever the path variables are called', async () => {
		const { generatedOperations } = await thing();
		assert.deepEqual(Object.keys(generatedOperations), [
			'thing.createThing',
			'thing.getPhoto',
			'thing.importThings',
			'thing.listThings',
		]);
		assert.equal(generatedOperations['thing.getPhoto'].method, 'GET');
		assert.equal(generatedOperations['thing.getPhoto'].path, '/things/{thing_id}/photo');
	});

	it('drops an operation once it is written by hand', async () => {
		const { generatedOperations } = await thing(({ manifest }) =>
			manifest.ops.push({
				action: 'thing.photo',
				method: 'GET',
				path: '/things/{id}/photo',
				always: [],
				sends: [],
			}),
		);
		assert.equal('thing.getPhoto' in generatedOperations, false);
		assert.equal('thing.importThings' in generatedOperations, true);
	});

	it('labels them from the summary and the first sentence of the description', async () => {
		const { operations } = await thing();
		assert.deepEqual(operations, [
			{ name: 'Create a Thing', value: 'createThing', action: 'Create a thing' },
			{ name: 'Get the Photo', value: 'getPhoto', action: 'Get the photo' },
			{ name: 'Import Things', value: 'importThings', action: 'Import things' },
			{
				name: 'List Things',
				value: 'listThings',
				action: 'List things',
				description: 'Returns your things, newest first',
			},
		]);
	});

	it('reports a tag without a resource and leaves it out', async () => {
		const { result, generatedOperations } = await thing(({ spec }) => {
			spec.paths['/rockets'] = {
				get: op('listRockets', 'Rockets', 'List rockets'),
				post: op('launchRocket', 'Rockets', 'Launch'),
			};
		});
		assert.equal(result.stdout, 'new-area=Rockets: 2 operations\n');
		assert.equal(Object.keys(generatedOperations).join().includes('ocket'), false);
	});
});

describe('fields', () => {
	it('shows required inputs directly and the others in Additional Fields', async () => {
		const { of } = await thing();
		const fields = of('createThing');
		for (const name of ['title', 'color', 'parts']) assert.equal(fields[name].required, true, name);
		assert.deepEqual(
			fields.additionalFields.options.map((f) => f.displayName),
			['Colors', 'Is New', 'Labels', 'Secret Note', 'Sizes', 'Sold At', 'Weight'],
		);
	});

	it('gives each type of the spec its n8n type', async () => {
		const { of } = await thing();
		const f = of('createThing');
		const types = Object.fromEntries(Object.entries(f).map(([name, { type }]) => [name, type]));
		assert.deepEqual(types, {
			title: 'string',
			color: 'options',
			parts: 'json',
			additionalFields: 'collection',
			colors: 'multiOptions',
			is_new: 'boolean',
			labels: 'string',
			secret_note: 'string',
			sizes: 'number',
			sold_at: 'dateTime',
			weight: 'number',
		});
		assert.deepEqual(f.color.options, [
			{ name: 'Dark Red', value: 'dark_red' },
			{ name: 'Sky Blue', value: 'blue' },
		]);
		assert.deepEqual(f.labels.typeOptions, { multipleValues: true });
		assert.deepEqual(f.sizes.typeOptions, { multipleValues: true });
		assert.deepEqual(f.weight.typeOptions, { minValue: 1 });
		assert.equal(f.parts.hint, 'Example: [{"name":"wheel"}]');
	});

	it('starts a number at a value the API takes, or says that the user has to set one', async () => {
		const { of } = await thing(({ spec }) => {
			const { properties } =
				spec.paths['/things'].post.requestBody.content['application/json'].schema;
			properties.height = { type: 'integer', default: 7, minimum: 1 };
			properties.since = { type: 'integer', description: 'Unix timestamp' };
		});
		const f = of('createThing');
		assert.equal(f.weight.default, 1);
		assert.equal(f.height.default, 7);
		assert.equal(f.since.default, 0);
		assert.equal(
			f.since.description,
			'Unix timestamp. Set a value, because the field starts at 0.',
		);
	});

	it('takes descriptions from the spec in the form n8n wants', async () => {
		const { of } = await thing();
		const f = of('createThing');
		assert.equal(f.title.description, "The thing's title");
		assert.equal(f.weight.description, 'Weight in kg. Defaults to 1.');
		assert.equal(f.is_new.description, 'Whether to mark it as new');
	});

	it('shows an example as a placeholder, and in a hint only when it is short enough for n8n', async () => {
		const { of } = await thing(({ spec }) => {
			const { properties } =
				spec.paths['/things'].post.requestBody.content['application/json'].schema;
			properties.title.example = 'Blue wheel';
			properties.parts.example = [{ name: 'w'.repeat(110) }];
		});
		const f = of('createThing');
		assert.equal(f.title.placeholder, 'e.g. Blue wheel');
		assert.equal('hint' in f.parts, false);
	});

	it('leaves a missing or unusable description out', async () => {
		const { of } = await thing();
		const f = of('createThing');
		assert.equal('description' in f.sold_at, false);
		assert.equal('description' in f.secret_note, false);
	});

	it('prefers the wording of the overrides', async () => {
		const { of } = await thing(({ overrides }) => {
			overrides.fields.sold_at = { label: 'Sale Date', description: 'Day of the sale' };
			overrides.operations.createThing = {
				fields: {
					secret_note: { description: 'Text that only you see' },
					weight: { default: 5 },
					color: { default: 'blue' },
				},
			};
		});
		const f = of('createThing');
		assert.equal(f.sold_at.displayName, 'Sale Date');
		assert.equal(f.sold_at.description, 'Day of the sale');
		assert.equal(f.secret_note.description, 'Text that only you see');
		assert.equal(f.weight.default, 5);
		assert.equal(f.color.default, 'blue');
	});

	it('gives a cursor list Return All and Limit instead of the paging inputs', async () => {
		const { of, generatedOperations } = await thing();
		const fields = of('listThings');
		assert.deepEqual(Object.keys(fields), ['returnAll', 'limit', 'additionalFields', 'tag']);
		assert.deepEqual(fields.limit.displayOptions.show.returnAll, [false]);
		assert.equal(generatedOperations['thing.listThings'].paged, true);
		assert.equal(generatedOperations['thing.listThings'].rows, 'data');
	});

	it('finds the rows of a list that are not in data', async () => {
		const { generatedOperations } = await thing(({ spec }) => {
			const inner = { type: 'object', properties: { words: list(text), next_cursor: text } };
			spec.paths['/things'].get.responses = page({ data: inner });
		});
		assert.equal(generatedOperations['thing.listThings'].rows, 'data.words');
	});

	it('asks for a binary field to upload and to download a file', async () => {
		const { of, generatedOperations } = await thing();
		assert.equal(of('importThings').file.displayName, 'Input Binary Field');
		assert.equal(of('importThings').file.default, 'data');
		assert.equal(generatedOperations['thing.importThings'].form, true);
		assert.equal(of('getPhoto').binaryPropertyName.default, 'data');
		assert.equal(generatedOperations['thing.getPhoto'].download, true);
	});

	it('gives a hand-written operation the optional fields it lacks', async () => {
		const { of, generatedFields } = await thing();
		assert.deepEqual(
			of('get').moreFields.options.map((f) => f.name),
			['fields'],
		);
		assert.deepEqual(generatedFields, { 'thing.get': ['fields'] });
	});
});

describe('output', () => {
	it('stays the same in a second run, with the fields of the hand-written operations', async () => {
		const { repo } = await thing();
		const before = repo.files();
		assert.equal(repo.run().status, 0);
		assert.deepEqual(repo.files(), before);
		assert.match(repo.read(`${OUT}/operations.ts`), /'thing\.get': \['fields'\]/);
	});

	it('does not depend on the order of the spec or on what was generated before', async () => {
		const { repo } = await thing();
		const before = repo.files().filter(([name]) => !name.endsWith('openapi.json'));
		const { spec } = inputs();
		spec.paths = Object.fromEntries(Object.entries(spec.paths).reverse());
		repo.write('openapi.json', spec);
		repo.write(`${OUT}/descriptions/old.ts`, 'export const old = 1;\n');
		assert.equal(repo.run().status, 0);
		assert.deepEqual(
			repo.files().filter(([name]) => !name.endsWith('openapi.json')),
			before,
		);
	});

	it('has LF line endings and replaces only its block of the README', async () => {
		const { repo } = await thing();
		for (const [name, content] of repo.files()) assert.equal(content.includes('\r'), false, name);
		const readme = repo.read('README.md');
		assert.match(readme, /^# Node\n\n<!-- generated operations: start -->\n/);
		assert.match(readme, /<!-- generated operations: end -->\n\nEnd\n$/);
		assert.match(readme, /\| List Things \| Returns your things, newest first \|/);
		assert.equal(readme.includes('old'), false);
	});

	it('keeps a text of the spec from becoming code or HTML', async () => {
		const evil = "'; process.exit(7); //` ${1} \\ <script>x</script>";
		const { of } = await thing(({ spec }) => {
			spec.paths['/things'].post.requestBody.content[
				'application/json'
			].schema.properties.title.description = `A title ${evil}`;
		});
		assert.equal(
			of('createThing').title.description,
			"A title '; process.exit(7); // ${1} \\ &lt;script&gt;x&lt;/script&gt;",
		);
	});

	it('accepts an optional header, and the one that the credential sends', async () => {
		const header = (name, more) => ({ name, in: 'header', schema: text, ...more });
		const { generatedOperations } = await thing(({ spec }) => {
			spec.paths['/things'].post.parameters = [
				header('X-Trace'),
				header('Authorization', { required: true }),
			];
		});
		assert.equal('X-Trace' in generatedOperations['thing.createThing'].fields, false);
	});

	it('leaves out an optional field it cannot send once that field is skipped', async () => {
		const { of } = await thing(({ spec, triage }) => {
			spec.paths['/things'].get.parameters.push(query('filter', { type: 'object' }));
			triage['GET /things#filter'] = 'The node cannot send an object in the query.';
		});
		assert.equal('filter' in of('listThings'), false);
	});

	it('reads another spec with --spec', () => {
		const { spec, ...rest } = inputs();
		const repo = checkout({ spec: 'not JSON', ...rest });
		repo.write('other.json', spec);
		assert.equal(repo.run('--spec', 'other.json').status, 0);
	});
});

describe('problems', () => {
	const form = (spec) =>
		spec.paths['/things/import'].post.requestBody.content['multipart/form-data'].schema.properties;
	const key = (more) => ({ name: 'X-Key', in: 'header', schema: text, ...more });
	const cases = {
		'a file answer to another method than GET': [
			({ spec }) => {
				const path = spec.paths['/things/{thing_id}/photo'];
				path.post = path.get;
				delete path.get;
			},
			'POST /things/{thing_id}/photo: the answer is a file, which the node only gets with GET',
		],
		'an object in form data': [
			({ spec }) => (form(spec).crop = { type: 'object', properties: { width: text } }),
			'POST /things/import: the node cannot send the field crop, an object or a list in form data',
		],
		'a list in form data': [
			({ spec }) => (form(spec).labels = list(text)),
			'POST /things/import: the node cannot send the field labels, an object or a list in form data',
		],
		'a list of choices in form data': [
			({ spec }) => (form(spec).colors = list({ $ref: '#/components/schemas/Color' })),
			'POST /things/import: the node cannot send the field colors, an object or a list in form data',
		],
		'an object in the query': [
			({ spec }) => spec.paths['/things'].get.parameters.push(query('filter', { type: 'object' })),
			'GET /things: the node cannot send the field filter, an object in the query',
		],
		'a file outside form data': [
			({ spec }) =>
				(spec.paths['/things'].post.requestBody.content['application/json'].schema.properties.scan =
					{ type: 'string', format: 'binary' }),
			'POST /things: the node cannot send the field scan, a file outside form data',
		],
		'a required header': [
			({ spec }) => (spec.paths['/things'].post.parameters = [key({ required: true })]),
			'POST /things: the API requires the header parameter X-Key, which the node cannot send',
		],
		'a required header of a hand-written operation': [
			({ spec }) => spec.paths['/things/{thing_id}'].get.parameters.push(key({ required: true })),
			'thing.get (GET /things/{thing}): the API requires X-Key, which the node does not always send',
		],
		'an object in the query of a hand-written operation': [
			({ spec }) =>
				spec.paths['/things/{thing_id}'].get.parameters.push(query('filter', { type: 'object' })),
			'thing.get (GET /things/{thing}): the node cannot send the field filter, an object in the query',
		],
		'a cursor list with a body': [
			({ spec }) =>
				(spec.paths['/things'].get.requestBody = json({ type: 'object', properties: { a: text } })),
			'GET /things: the node sends no body with a GET or a cursor list',
		],
		'an operation value that is taken': [
			({ manifest }) =>
				manifest.ops.push({
					action: 'thing.listThings',
					method: 'GET',
					path: '/keys',
					always: [],
					sends: [],
				}),
			'GET /things: the operationId "listThings" is already an operation of the resource thing',
		],
		'a hand-written operation that needs a new input': [
			({ spec }) => (spec.paths['/things/{thing_id}'].get.parameters[1].required = true),
			'thing.get (GET /things/{thing}): the API requires fields, which the node does not always send',
		],
		'a hand-written operation that is gone': [
			({ spec }) => delete spec.paths['/things/{thing_id}'].get,
			'thing.get (GET /things/{thing}): the API operation is gone from the spec',
		],
		'a hand-written field that is gone': [
			({ spec }) => spec.paths['/things/{thing_id}'].get.parameters.pop(),
			'thing.get (GET /things/{thing}): the node sends lang, which the API does not take',
		],
		'a skip entry that matches nothing': [
			({ triage }) => (triage['GET /nothing'] = 'Old.'),
			'integration-triage.json: "GET /nothing" matches nothing in the spec, delete it',
		],
		'a skip entry without a reason': [
			({ triage }) => (triage['tag:Keys'] = ''),
			'integration-triage.json: "tag:Keys" has no reason',
		],
		'an override for an operation that is gone': [
			({ overrides }) => (overrides.operations.nothing = {}),
			'generator.overrides.json: no operation nothing in the spec, delete it',
		],
		'a field in two places': [
			({ spec }) => (spec.paths['/things'].post.parameters = [query('title', text)]),
			'POST /things: the field title is in two places of the request',
		],
		'a cursor list without a next cursor': [
			({ spec }) => (spec.paths['/things'].get.responses = page({ data: list(text) })),
			'GET /things: takes a cursor, but its response has no list with a next_cursor beside it',
		],
	};
	for (const [name, [change, line]] of Object.entries(cases)) {
		it(`stops for ${name} and writes nothing`, () => {
			const all = inputs();
			change(all);
			const repo = checkout(all);
			const before = repo.files();
			assert.deepEqual(repo.run(), { status: 1, stdout: '', stderr: `${line}\n` });
			assert.deepEqual(repo.files(), before);
		});
	}
});
