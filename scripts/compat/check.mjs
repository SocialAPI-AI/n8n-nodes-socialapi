#!/usr/bin/env node
// Decides whether a built package keeps the workflows made with an older version working.
//
//   node scripts/compat/check.mjs [--base <package folder>] [--head <package folder>]
//
// Without --base it compares with the latest version on npm, without --head it checks this
// checkout. Exit 0: compatible, and stdout ends with `change=` and `version=`. Exit 1: breaking,
// one `break: ` line per break on stderr and no version. Exit 2: the check could not run.
//
// Both versions get the same saved workflows, made and read with n8n's own helpers, and run them
// against a fake API. The check allows a release without a person, so a doubt counts as a break.
// Not compared: what the trigger does with an incoming event, which its own tests cover, and code
// that acts only on two option or boolean values together where no field shows for that pair.
//
// A break that a person accepted goes into accepted.json, for one base version only:
//   { "break": "<the line without `break: `>", "reason": "...", "base": "<version>" }
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, parse, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const PACKAGE = 'n8n-nodes-socialapi';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(import.meta.url);

// Nodes turn dates into UTC. A fixed zone gives the same break lines on every machine.
process.env.TZ = 'UTC';

const DISPLAY_ONLY = new Set(['notice', 'callout', 'button']);
const SUPPORTED = new Set(
	'boolean number string options multiOptions dateTime json color hidden collection fixedCollection'.split(
		' ',
	),
);

let NodeHelpers;

/** Built packages need n8n-workflow, which n8n provides. Here it comes from this repository. */
function provideN8n() {
	if (NodeHelpers) return;
	({ NodeHelpers } = require('n8n-workflow'));
	const url = pathToFileURL(require.resolve('n8n-workflow')).href;
	module.registerHooks({
		resolve: (name, context, next) =>
			name === 'n8n-workflow'
				? { url, format: 'commonjs', shortCircuit: true }
				: next(name, context),
	});
}

const withFunctions = (_, value) => (typeof value === 'function' ? String(value) : value);
const plain = (value) =>
	value === undefined ? undefined : JSON.parse(JSON.stringify(value, withFunctions));
const show = (value) => (value === undefined ? 'nothing' : JSON.stringify(value));
const quote = JSON.stringify;
const oneLine = (text) => text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ');

// ---------------------------------------------------------------- packages

/** One node version or credential: its fields and the object that runs it. */
function readType(impl, typeVersion) {
	const { description } = impl;
	const fields = description?.properties ?? impl.properties ?? [];
	const node = description
		? {
				id: '1',
				name: description.displayName,
				type: description.name,
				typeVersion,
				position: [0, 0],
			}
		: null;
	return { impl, description: description ?? null, fields, node, loaded: {} };
}

function loadPackage(dir) {
	const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	const create = (file) => {
		const className = parse(file).name.split('.')[0]; // n8n finds the class by its file name
		const Class = require(resolve(dir, file))[className];
		if (!Class) throw new Error(`${file} does not export ${className}`);
		return new Class();
	};
	const credentials = new Map(
		(pkg.n8n?.credentials ?? []).map(create).map((impl) => [impl.name, readType(impl)]),
	);
	const nodes = new Map();
	for (const impl of (pkg.n8n?.nodes ?? []).map(create)) {
		const versions = impl.nodeVersions
			? Object.entries(impl.nodeVersions).map(([version, one]) => [Number(version), one])
			: [impl.description.version].flat().map((version) => [version, impl]);
		nodes.set(
			impl.description.name,
			new Map(versions.map(([version, one]) => [version, readType(one, version)])),
		);
	}
	if (!nodes.size) throw new Error('package.json lists no n8n nodes');
	return { dir, pkg, nodes, credentials };
}

// ---------------------------------------------------------------- saved workflows

/** What n8n stores: values equal to the default are left out. */
const stored = (type, values) =>
	NodeHelpers.getNodeParameters(type.fields, values, false, false, type.node, type.description);

/** What n8n gives a node that reads a stored workflow: defaults are filled in again. */
const effective = (type, saved) =>
	NodeHelpers.getNodeParameters(type.fields, saved, true, false, type.node, type.description);

const isShown = (type, field, values, root) =>
	!DISPLAY_ONLY.has(field.type) &&
	NodeHelpers.displayParameter(values, field, type.node, type.description, root);

const optionValues = (type, field) => [
	...(field.options ?? []).map((option) => option.value),
	...(type.loaded[field.typeOptions?.loadOptionsMethod]?.values ?? []),
];

/**
 * Every field that shows with these values, by path, for example `filters.sort`. Each comes with its
 * value, for a field that takes several items the one in the first item.
 */
function shownFields(type, root) {
	const found = new Map();
	const walk = (fields, values, prefix) => {
		for (const field of fields) {
			const path = prefix + field.name;
			if (found.has(path) || !isShown(type, field, values, root)) continue;
			const value = values[field.name];
			found.set(path, { field, value });
			if (field.type === 'collection') walk(field.options, [value].flat()[0] ?? {}, `${path}.`);
			if (field.type === 'fixedCollection')
				for (const group of field.options) {
					const item = value?.[group.name];
					found.set(`${path}.${group.name}`, {
						field: { name: group.name, type: 'group' },
						value: item,
					});
					walk(group.values, [item].flat()[0] ?? {}, `${path}.${group.name}.`);
				}
		}
	};
	walk(type.fields, root, '');
	return found;
}

/** Every field, also those that do not show, with its path and the field that holds it. */
function allFields(type) {
	const entries = [];
	const walk = (fields, prefix, parent) => {
		for (const field of fields) {
			if (DISPLAY_ONLY.has(field.type)) continue;
			const path = prefix + field.name;
			if (!SUPPORTED.has(field.type))
				throw new Error(
					`the check does not know the type ${quote(field.type)} of field ${quote(path)}`,
				);
			const entry = { field, path, prefix, parent };
			entries.push(entry);
			if (field.type === 'collection') walk(field.options, `${path}.`, entry);
			if (field.type === 'fixedCollection')
				for (const group of field.options) walk(group.values, `${path}.${group.name}.`, entry);
		}
	};
	walk(type.fields, '');
	return entries;
}

/** A value a user could enter, other than the default where the field allows that. */
function example(type, field) {
	const { minValue = 1, maxValue = Infinity } = field.typeOptions ?? {};
	switch (field.type) {
		case 'boolean':
		case 'hidden':
			return field.default;
		case 'number': {
			const next = Math.max((Number(field.default) || 0) + 1, minValue);
			return next > maxValue ? maxValue - 1 : next;
		}
		case 'options': {
			const values = optionValues(type, field);
			return values.includes(field.default) ? field.default : values[0];
		}
		case 'multiOptions':
			return optionValues(type, field);
		case 'dateTime':
			return '2030-01-02T03:04:05'; // n8n's date picker gives no UTC offset
		case 'json':
			return String(field.default).trim().startsWith('[')
				? `[{"name":"${field.name}_1"}]`
				: `{"name":"${field.name}_1"}`;
		default:
			return /url$/i.test(field.name) ? `https://${field.name}.test` : `${field.name}_1`;
	}
}

const wrap = (field, value) =>
	field.typeOptions?.multipleValues && field.type !== 'fixedCollection' ? [value] : value;

/** The values worth a run of their own. */
function alternatives(type, field) {
	const { minValue = 0, maxValue = 1000 } = field.typeOptions ?? {};
	const values = {
		boolean: () => [true, false],
		options: () => optionValues(type, field),
		multiOptions: () => optionValues(type, field).map((value) => [value]),
		number: () => [example(type, field), minValue, maxValue],
		collection: () => [],
		fixedCollection: () => [],
		group: () => [],
		hidden: () => [],
	}[field.type];
	return (values ? values() : [example(type, field)]).map((value) => wrap(field, value));
}

/** The value of one field: the picked one, else an example when all or required inputs are filled. */
function valueOf(type, field, path, full, picks) {
	if (path in picks) return picks[path];
	const picked = (at) => Object.keys(picks).some((key) => key === at || key.startsWith(`${at}.`));
	const fill = (fields, at, keep) =>
		Object.fromEntries(
			fields
				.filter((child) => !DISPLAY_ONLY.has(child.type))
				.map((child) => [child, `${at}.${child.name}`])
				.filter(([child, childPath]) => full || keep || child.required || picked(childPath))
				.map(([child, childPath]) => [child.name, valueOf(type, child, childPath, full, picks)]),
		);
	if (field.type === 'collection') return wrap(field, fill(field.options, path, false));
	if (field.type === 'fixedCollection') {
		const groups = field.options.filter(
			(group) => full || field.required || picked(`${path}.${group.name}`),
		);
		return Object.fromEntries(
			groups.map((group) => {
				const item = fill(group.values, `${path}.${group.name}`, true);
				const several = full ? [item, item] : [item];
				return [group.name, field.typeOptions?.multipleValues ? several : item];
			}),
		);
	}
	const isEmpty = [undefined, null, ''].includes(field.default) || field.default?.length === 0;
	return full || (field.required && isEmpty) ? wrap(field, example(type, field)) : field.default;
}

/** The saved form of one set of inputs. `fixed` holds the resource and operation. */
function save(type, fixed, full, picks) {
	const values = { ...fixed };
	let size;
	do {
		size = Object.keys(values).length;
		for (const field of type.fields)
			if (!(field.name in values) && isShown(type, field, values))
				values[field.name] = valueOf(type, field, field.name, full, picks);
	} while (Object.keys(values).length > size); // a value can make other fields show
	return stored(type, values);
}

/** Whether the check knows every value a user can give this field. */
const isClosed = (field) =>
	field.type === 'boolean' ||
	(['options', 'multiOptions'].includes(field.type) && !field.typeOptions?.loadOptionsMethod);

/** Values to try for a field that a display condition names. `named` are those in the condition. */
function valuesFor(type, field, named) {
	const known = isClosed(field) ? [] : named.map((value) => wrap(field, value));
	const values = [...known, ...alternatives(type, field), field.default];
	return values.filter((value, i) => values.findIndex((v) => isDeepStrictEqual(v, value)) === i);
}

/** The display conditions of a field: the field they look at, and whether a value of it meets them. */
function conditionsOf(type, { field, prefix }) {
	const operands = (value) =>
		(typeof value === 'object' && value !== null
			? Object.values(value).flatMap(operands)
			: [value]
		).flatMap((one) => (typeof one === 'number' ? [one, one + 1, one - 1] : [one]));
	return ['show', 'hide'].flatMap((rule) =>
		Object.entries(field.displayOptions?.[rule] ?? {}).map(([name, expected]) => {
			const key = name.replace(/^\//, ''); // a leading slash looks from the top, not from the neighbours
			const displayOptions = { [rule]: { [name]: expected } };
			return {
				path: name === key ? prefix + key : key,
				isVersion: name.startsWith('@'),
				named: [expected].flat().flatMap((value) => (value?._cnd ? operands(value) : [value])),
				holds: (value) => isShown(type, { type: field.type, displayOptions }, { [key]: value }),
			};
		}),
	);
}

/** The fields that the given resource and operation do not rule out. */
function fieldsFor(type, fixed) {
	const isOpen = (entry) =>
		(!entry.parent || isOpen(entry.parent)) &&
		conditionsOf(type, entry).every(
			({ path, isVersion, holds }) => !(isVersion || path in fixed) || holds(fixed[path]),
		);
	return allFields(type).filter(isOpen);
}

/** Merge two lists of inputs. Each member of both is used at least once, if it agrees with another. */
function merge(left, right) {
	const used = new Set();
	const joined = [];
	for (const a of left)
		for (const b of right) {
			if (used.has(a) && used.has(b)) continue;
			if (Object.keys(a).some((key) => key in b && !isDeepStrictEqual(a[key], b[key]))) continue;
			used.add(a).add(b);
			joined.push({ ...a, ...b });
		}
	return joined;
}

/**
 * Inputs that make a field show, at least one set for each value that its conditions name. `entries`
 * are the fields a user can fill. An empty list means that no input makes the field show, undefined
 * that the check found none.
 */
function waysToShow(type, entries, fixed, entry, open = []) {
	if (open.includes(entry)) return undefined;
	const next = [...open, entry];
	let ways = entry.parent ? waysToShow(type, entries, fixed, entry.parent, next) : [{}];
	for (const { path, isVersion, named, holds } of conditionsOf(type, entry)) {
		if (isVersion || path in fixed) continue; // see fieldsFor
		if (!ways?.length) return ways;
		const choices = [];
		let isUnknown = false;
		for (const control of entries.filter((one) => one.path === path)) {
			const shown = waysToShow(type, entries, fixed, control, next);
			const values = valuesFor(type, control.field, named).filter(holds);
			if (!shown || (!values.length && !isClosed(control.field))) isUnknown = true;
			choices.push(
				...merge(
					shown ?? [],
					values.map((value) => ({ [path]: value })),
				),
			);
		}
		if (choices.length) {
			ways = merge(ways, choices);
			if (!ways.length) return undefined;
		} else if (isUnknown) return undefined;
		else if (!holds(undefined)) return [];
	}
	return ways;
}

/**
 * The saved workflows to compare, made with the base: only the required inputs and all inputs, each
 * once for every way to make a field of the base or the head show, and once more per alternative
 * value of every field that shows.
 */
function* savedWorkflows(type, head, fixed) {
	const fields = fieldsFor(type, fixed);
	const headFields = fieldsFor(head, fixed);
	const waysOf = (entry) => waysToShow(type, fields, fixed, entry) ?? [];
	const starts = [{}, ...headFields.flatMap(waysOf)];
	for (const entry of fields) {
		const ways = waysOf(entry);
		starts.push(...ways);
		// The head can show the same field under other conditions: try the values that those name.
		for (const other of ways.length ? headFields.filter(({ path }) => path === entry.path) : [])
			for (const { path, named } of conditionsOf(type, other))
				for (const control of fields.filter((one) => one.path === path && !(path in fixed)))
					for (const value of valuesFor(type, control.field, named))
						starts.push({ ...ways[0], [path]: value });
	}
	const different = new Map(starts.map((picks) => [quote(picks), picks]));
	const queue = [...different.values()].flatMap((picks) => [
		{ full: false, picks },
		{ full: true, picks },
	]);
	const seen = new Set();
	const expanded = { true: new Set(), false: new Set() };
	for (const { full, picks } of queue) {
		const saved = save(type, fixed, full, picks);
		const key = quote([full, saved]);
		if (seen.has(key)) continue;
		seen.add(key);
		const shown = shownFields(type, effective(type, saved));
		yield { saved, full, shown };
		for (const [path, { field }] of shown) {
			if (path in fixed || expanded[full].has(field)) continue;
			expanded[full].add(field);
			for (const value of alternatives(type, field))
				queue.push({ full, picks: { ...picks, [path]: value } });
		}
	}
}

/** `resource.operation` of a node, with the values that select it. */
function operationsOf(type) {
	const valuesOf = (name, values) => {
		const field = type.fields.find((one) => one.name === name && isShown(type, one, values));
		return field
			? optionValues(type, field).map((value) => ({ ...values, [name]: value }))
			: [values];
	};
	const all = valuesOf('resource', {}).flatMap((values) => valuesOf('operation', values));
	return new Map(
		all.map((fixed) => [
			[fixed.resource, fixed.operation].filter((v) => v !== undefined).join('.'),
			fixed,
		]),
	);
}

// ---------------------------------------------------------------- runs against a fake API

const ROWS = [
	{ id: 'row_1', name: 'Row 1', event: 'comment.received' },
	{ id: 'row_2', name: 'Row 2', event: 'post.published' },
];
const MAX_REQUESTS = 20;

/** A request body as data. JSON leaves out what these classes hold. */
async function readBody(body) {
	if (body instanceof URLSearchParams || body instanceof FormData) {
		const entries = [...body].map(async ([name, value]) => [name, await readBody(value)]);
		return { [body.constructor.name]: await Promise.all(entries) };
	}
	if (body instanceof Blob)
		return { name: body.name, type: body.type, content: await readBody(await body.arrayBuffer()) };
	if (body instanceof ArrayBuffer) return Buffer.from(body).toString('base64');
	if (!Array.isArray(body) && !ArrayBuffer.isView(body)) onlyPlain('body', body);
	return body;
}

function onlyPlain(part, value) {
	if (typeof value !== 'object' || value === null) return;
	const prototype = Object.getPrototypeOf(value);
	if (prototype !== Object.prototype && prototype !== null)
		throw new Error(`the check cannot read a ${part} of type ${value.constructor?.name}`);
}

/** Run one function of a node on a saved workflow and record its requests and its result. */
async function run(fn, type, credentials, { saved, savedCredentials, data = {}, nested, hook }) {
	const requests = [];
	const send = async (credential, options, credentialOptions) => {
		if (requests.length === MAX_REQUESTS) throw new Error(`more than ${MAX_REQUESTS} requests`);
		const {
			method = 'GET',
			url: address,
			baseURL,
			qs,
			headers = {},
			body: content,
			...others
		} = options;
		onlyPlain('qs', qs);
		onlyPlain('headers', headers);
		const url = new URL(address, baseURL);
		const query = {};
		for (const [key, value] of url.searchParams)
			query[key] = key in query ? [query[key], value].flat() : value;
		for (const [key, value] of Object.entries(qs ?? {}))
			if (value !== undefined && value !== null)
				query[key] = typeof value === 'object' ? value : String(value);
		const names = Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]);
		requests.push(
			plain({
				credential,
				credentialOptions,
				method: method.toUpperCase(),
				user: url.username && `${url.username}:${url.password}`,
				host: url.origin,
				path: url.pathname,
				query,
				headers: Object.fromEntries(names),
				body: await readBody(content),
				options: others,
			}),
		);
		// Lists carry the cursor of the next page at one of two places. Only the first page has one.
		const cursor = { next_cursor: requests.length === 1 ? 'cursor_2' : null };
		const answer = {
			data: ROWS,
			...(nested ? { pagination: cursor } : cursor),
			id: 'new_1',
			secret: 'secret_1',
			media_id: 'media_1',
			upload_url: 'https://storage.test/upload_1',
		};
		const body = options.encoding === 'arraybuffer' ? Buffer.from('file') : answer;
		if (!options.returnFullResponse) return body;
		return { statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body };
	};
	try {
		const parameters = effective(type, saved);
		const getNodeParameter = (path, ...rest) => {
			const fallback = hook ? rest[0] : rest[1]; // hooks have no item index
			const value = path.split('.').reduce((at, key) => at?.[key], parameters);
			if (value === undefined && fallback === undefined)
				throw new Error(`Could not get parameter ${quote(path)}`);
			return structuredClone(value === undefined ? fallback : value);
		};
		const silent = () => {};
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter,
			getCurrentNodeParameter: (path) => parameters[path],
			getCurrentNodeParameters: () => parameters,
			getNode: () => ({ ...type.node, parameters }),
			getCredentials: async (name) => {
				if (!credentials.has(name)) throw new Error(`no credential ${quote(name)}`);
				return effective(credentials.get(name), savedCredentials[name] ?? {});
			},
			getWorkflowStaticData: () => data,
			getNodeWebhookUrl: (name) => `https://n8n.test/${name}`,
			continueOnFail: () => false,
			logger: { debug: silent, info: silent, warn: silent, error: silent },
			helpers: {
				httpRequest: (options) => send(undefined, options),
				httpRequestWithAuthentication: send,
				returnJsonArray: (rows) => [rows].flat().map((json) => ({ json })),
				assertBinaryData: () => ({ fileName: 'file.jpg', mimeType: 'image/jpeg' }),
				getBinaryDataBuffer: async () => Buffer.from('file'),
			},
		};
		return { requests, result: plain(await fn.call(context)) };
	} catch (error) {
		return { requests, error: String(error?.message ?? error) };
	}
}

/** The saved form of the credentials that the base offers. */
const saveCredentials = (base, full) =>
	Object.fromEntries([...base.credentials].map(([name, type]) => [name, save(type, {}, full, {})]));

/** Ask the fake API for the options of every field that loads them. */
async function loadOptions({ nodes, credentials }, savedCredentials) {
	for (const type of [...nodes.values()].flatMap((versions) => [...versions.values()]))
		for (const [name, fn] of Object.entries(type.impl.methods?.loadOptions ?? {})) {
			const loaded = await run(fn, type, credentials, { saved: {}, savedCredentials, hook: true });
			type.loaded[name] = {
				...loaded,
				values: (loaded.result ?? []).map((option) => option.value),
			};
		}
}

// ---------------------------------------------------------------- comparison

function* differences(before, after, path = '') {
	if (isDeepStrictEqual(before, after)) return;
	const isObject = (value) => typeof value === 'object' && value !== null;
	if (isObject(before) && isObject(after) && Array.isArray(before) === Array.isArray(after))
		for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
			yield* differences(before[key], after[key], path ? `${path}.${key}` : key);
	else yield [path, before, after];
}

class Comparison {
	breaks = new Set();
	added = false;
	seen = new Set(); // fields of the base that were compared, or whose gap is reported
	#compared = new Map();
	#values = new Map();

	broke(line) {
		this.breaks.add(oneLine(line));
	}

	/**
	 * Compare the fields of one operation, for every saved workflow, and yield these to be run.
	 * `places` names the owner of the fields.
	 */
	*workflows(places, base, head, fixed) {
		const seen = new Set();
		for (const workflow of savedWorkflows(base, head, fixed)) {
			this.#fields(places, base, head, workflow);
			for (const { field } of workflow.shown.values()) seen.add(field);
			yield workflow;
		}
		const fields = fieldsFor(base, fixed);
		const gap = ({ path }) =>
			this.broke(
				`${places[path] ?? places.all}: field ${quote(path)} could not be compared: the check found no inputs that show it`,
			);
		for (const entry of fields) {
			const isMissed =
				!seen.has(entry.field) && waysToShow(base, fields, fixed, entry)?.length !== 0;
			if (isMissed) gap(entry);
			if (isMissed || seen.has(entry.field)) this.seen.add(entry.field);
		}
		const paths = new Set(fields.map(({ path }) => path));
		for (const entry of fieldsFor(head, fixed)) {
			if (paths.has(entry.path)) continue;
			this.added = true;
			if (entry.field.required && !waysToShow(base, fields, fixed, entry)) gap(entry);
		}
	}

	/** Report the fields that no operation showed. Call it after all operations. */
	reportUnseen(label, type) {
		for (const { field, path } of allFields(type))
			if (!this.seen.has(field))
				this.broke(
					`${label}: field ${quote(path)} could not be compared: it shows for no operation`,
				);
	}

	#fields(places, base, head, { saved, shown: before }) {
		const placeOf = (path) => places[path] ?? places.all;
		let after, refused;
		try {
			const parameters = effective(head, saved);
			after = shownFields(head, parameters);
			refused = NodeHelpers.getNodeParametersIssues(
				head.fields,
				{ parameters, ...head.node },
				head.description,
			);
		} catch (error) {
			this.broke(`${places.all}: a saved workflow can no longer be read: ${error.message}`);
			return;
		}
		const required = new Set(); // reported here, so n8n's message about them is left out
		const parentIn = (fields, path) =>
			!path.includes('.') || fields.has(path.slice(0, path.lastIndexOf('.')));

		for (const [path, { field: old }] of before) {
			const now = after.get(path)?.field;
			const label = `${placeOf(path)}: field ${quote(path)}`;
			if (now) {
				this.#field(label, base, old, head, now, path in places);
				if (now.required && !old.required) required.add(now.name);
			} else if (parentIn(after, path)) {
				const elsewhere = head.fields.some((field) => field.name === path);
				this.broke(`${label} ${elsewhere ? 'no longer shows' : 'is gone'}`);
			}
		}
		for (const [path, { field }] of after) {
			if (before.has(path)) continue;
			this.added = true;
			if (field.required && parentIn(before, path)) {
				this.broke(`${placeOf(path)}: field ${quote(path)} is new and required`);
				required.add(field.name);
			}
		}
		// n8n does not run a node with such an issue. The rules above miss some of its reasons.
		const known = NodeHelpers.getNodeParametersIssues(
			base.fields,
			{ parameters: effective(base, saved), ...base.node },
			base.description,
		);
		for (const [name, messages] of Object.entries(refused?.parameters ?? {}))
			if (!known?.parameters?.[name] && !required.has(name))
				this.broke(
					`${places.all}: field ${quote(name)} stops a saved workflow: ${[messages].flat().join(' ')}`,
				);
	}

	/** Compare one field. The options of the resource and operation fields are compared elsewhere. */
	#field(label, base, old, head, now, isSelector) {
		if (old.type !== now.type) {
			this.broke(`${label} type changed from ${quote(old.type)} to ${quote(now.type)}`);
			return;
		}
		if (!isDeepStrictEqual(old.default, now.default))
			this.broke(`${label} default changed from ${show(old.default)} to ${show(now.default)}`);
		const several = [old, now].map((field) => Boolean(field.typeOptions?.multipleValues));
		if (several[0] !== several[1])
			this.broke(`${label} multiple values changed from ${several[0]} to ${several[1]}`);
		if (now.required && !old.required) this.broke(`${label} became required`);
		// n8n cuts the `=` off a saved expression in such a field.
		if (now.noDataExpression && !old.noDataExpression)
			this.broke(`${label} no longer takes expressions`);
		if (isSelector || !['options', 'multiOptions'].includes(old.type)) return;

		const loaders = [base, head].map(
			(type, i) => type.loaded[[old, now][i].typeOptions?.loadOptionsMethod],
		);
		if (loaders[0] && !loaders[1]) {
			this.broke(`${label} no longer loads its options from the API`);
			return;
		}
		if (loaders[0])
			this.runs(`${label} options`, ...loaders.map(({ requests, error }) => ({ requests, error })));
		const [had, has] = [optionValues(base, old), optionValues(head, now)];
		for (const value of had)
			if (!has.includes(value)) this.broke(`${label} option ${show(value)} is gone`);
		if (has.some((value) => !had.includes(value))) this.added = true;
	}

	/** Compare what one run did in both versions. `shown` are the inputs of the run. */
	runs(place, before, after, shown = new Map()) {
		const note = (results, key, isOk) => {
			const { ok, error } = results.get(key) ?? {};
			results.set(key, { place, ok: ok || isOk, error: error ?? before.error });
		};
		note(this.#compared, place, !before.error && before.requests.length > 0);
		for (const [path, { field, value }] of shown) {
			const label = `${place}: field ${quote(path)}`;
			if (['boolean', 'options', 'multiOptions'].includes(field.type))
				for (const one of [value ?? []].flat())
					note(this.#values, `${label} value ${show(one)}`, !before.error);
			else if (
				!/ollection$|^group$/.test(field.type) &&
				![undefined, field.default].includes(value)
			)
				note(this.#values, label, !before.error);
		}

		const line = ({ method, path }) => `${method} ${path}`;
		if (!before.error && after.error)
			this.broke(`${place}: fails on inputs that worked: ${after.error}`);
		before.requests.forEach((request, i) => {
			if (after.requests[i])
				for (const [part, from, to] of differences(request, after.requests[i]))
					this.broke(
						`${place}: request ${i + 1}: ${part} changed from ${show(from)} to ${show(to)}`,
					);
			else if (before.error || !after.error)
				this.broke(`${place}: request ${i + 1} is no longer sent: ${line(request)}`);
		});
		if (before.error) return; // more than a failed run got to is no loss
		after.requests.slice(before.requests.length).forEach((request, i) => {
			this.broke(`${place}: request ${before.requests.length + i + 1} is new: ${line(request)}`);
		});
		if (!after.error && !isDeepStrictEqual(before.result, after.result))
			this.broke(`${place}: returns other data`);
	}

	/** What never ran to its end in the base was not compared, so it is not known to be the same. */
	reportGaps() {
		for (const [place, { ok, error }] of this.#compared)
			if (!ok) this.broke(`${place}: could not be compared: ${error ?? 'it sends no request'}`);
		for (const [label, { place, ok, error }] of this.#values)
			if (!ok && this.#compared.get(place).ok)
				this.broke(`${label} could not be compared: ${error}`);
	}
}

async function compareNode(
	result,
	label,
	base,
	head,
	baseCredentials,
	headCredentials,
	savedCredentials,
) {
	for (const key of ['group', 'inputs', 'outputs', 'webhooks'])
		if (!isDeepStrictEqual(base.description[key], head.description[key]))
			result.broke(`${label}: ${key} changed`);

	// n8n makes a second node type, the tool, from this flag.
	if (base.description.usableAsTool && !head.description.usableAsTool)
		result.broke(`${label}: is no longer usable as a tool`);

	const uses = (type) =>
		(type.description.credentials ?? []).map(({ name, required, displayOptions }) => ({
			name,
			required: Boolean(required),
			displayOptions,
		}));
	for (const use of uses(base))
		if (!uses(head).some((other) => isDeepStrictEqual(use, other)))
			result.broke(`${label}: credential ${quote(use.name)} is gone or used in another way`);
	for (const use of uses(head))
		if (!uses(base).some(({ name }) => name === use.name)) {
			result.added = true;
			if (use.required) result.broke(`${label}: credential ${quote(use.name)} is new and required`);
		}

	const both = async (place, functions, options, data = [{}, {}]) => {
		const before = await run(functions[0], base, baseCredentials, { ...options, data: data[0] });
		const after = await run(functions[1], head, headCredentials, { ...options, data: data[1] });
		result.runs(place, before, after, options.shown);
	};
	const headOperations = operationsOf(head);
	const headResources = new Set([...headOperations.values()].map(({ resource }) => resource));
	const baseOperations = operationsOf(base);
	if ([...headOperations.keys()].some((key) => !baseOperations.has(key))) result.added = true;

	for (const [key, fixed] of baseOperations) {
		const { resource } = fixed;
		if (!headOperations.has(key)) {
			result.broke(
				headResources.has(resource)
					? `${label} ${key}: operation is gone`
					: `${label}: resource ${quote(resource)} is gone`,
			);
			for (const { field } of fieldsFor(base, fixed)) result.seen.add(field);
			continue;
		}
		const all = key ? `${label} ${key}` : label;
		const places = {
			all,
			...('resource' in fixed && { resource: label }),
			...('operation' in fixed && {
				operation: resource === undefined ? label : `${label} ${resource}`,
			}),
		};
		const { execute, webhookMethods = {} } = base.impl;
		if (!execute && !Object.keys(webhookMethods).length)
			throw new Error(
				`the check cannot run ${label}: it has no execute function and no webhook hooks`,
			);

		for (const { saved, full, shown } of result.workflows(places, base, head, fixed)) {
			const options = { saved, shown, savedCredentials: savedCredentials[full] };
			if (execute)
				for (const nested of [true, false])
					await both(all, [execute, head.impl.execute], { ...options, nested });
			for (const [set, hooks] of Object.entries(webhookMethods)) {
				const place = (hook) => `${label} ${set}.${hook}`;
				const pair = (hook) => [hooks[hook], head.impl.webhookMethods?.[set]?.[hook]];
				const created = [{}, {}];
				await both(place('create'), pair('create'), { ...options, hook: true }, created);
				// Nothing registered yet, registered by each version itself, registered by the old version.
				for (const data of [[{}, {}], created, [created[0], created[0]]])
					for (const hook of Object.keys(hooks))
						await both(
							place(hook),
							pair(hook),
							{ ...options, hook: true },
							data.map((one) => ({ ...one })),
						);
			}
		}
	}
}

/** Compare what the hand-written operations send with what the API accepts. */
function compareApi(result, dir) {
	const read = (file) =>
		existsSync(join(dir, file)) ? JSON.parse(readFileSync(join(dir, file), 'utf8')) : undefined;
	const spec = read('openapi.json');
	if (!spec) return ['openapi.json is absent, so the requests were not compared with the API'];
	const { ops } = read('integration-ops.json') ?? {};
	if (!ops) throw new Error('integration-ops.json is missing');

	const follow = (part) => {
		while (part?.$ref)
			part = part.$ref
				.split('/')
				.slice(1)
				.reduce((at, key) => at?.[key], spec);
		return part ?? {};
	};
	const shape = (method, path) =>
		`${method} ${path.replace(/\{[^}]*\}/g, '{}').replace(/(.)\/$/, '$1')}`;
	const accepted = new Map();
	for (const [path, item] of Object.entries(spec.paths))
		for (const [method, operation] of Object.entries(item)) {
			const fields = new Map();
			const add = (name, required) => fields.set(name, fields.get(name) || Boolean(required));
			const addSchema = (schema) => {
				const {
					properties = {},
					required = [],
					allOf = [],
					oneOf = [],
					anyOf = [],
				} = follow(schema);
				for (const name of Object.keys(properties)) add(name, false);
				for (const name of required) add(name, true);
				[...allOf, ...oneOf, ...anyOf].forEach(addSchema);
			};
			for (const content of Object.values(follow(operation.requestBody).content ?? {}))
				addSchema(content.schema);
			for (const parameter of [item.parameters ?? [], operation.parameters ?? []]
				.flat()
				.map(follow))
				if (parameter.in !== 'path') add(parameter.name, parameter.required);
			accepted.set(shape(method.toUpperCase(), path), fields);
		}
	for (const { action, method, path, sends, always } of ops) {
		const fields = accepted.get(shape(method, path));
		const call = `${method} ${path}`;
		if (!fields) result.broke(`${action}: the API has no ${call}`);
		for (const name of fields ? sends : [])
			if (!fields.has(name))
				result.broke(`${action}: ${call} does not accept field ${quote(name)}`);
		for (const [name, required] of fields ?? [])
			if (required && !always.includes(name))
				result.broke(`${action}: ${call} requires field ${quote(name)}, which is not always sent`);
	}
	return [];
}

/** Whether what npm delivers differs, apart from the version and what only developers use. */
function shipsOtherContent(base, head) {
	const fields = ({ pkg: { version, scripts, devDependencies, ...rest } }) => rest;
	const files = ({ dir }) =>
		readdirSync(join(dir, 'dist'), { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) => relative(dir, join(entry.parentPath, entry.name)))
			.sort();
	const [old, now] = [files(base), files(head)];
	return (
		!isDeepStrictEqual(fields(base), fields(head)) ||
		!isDeepStrictEqual(old, now) ||
		old.some(
			(file) => !readFileSync(join(base.dir, file)).equals(readFileSync(join(head.dir, file))),
		)
	);
}

function nextVersion(change, baseVersion, tags) {
	const numbers = (version) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
	if (!numbers(baseVersion)) throw new Error(`the base version ${quote(baseVersion)} is not x.y.z`);
	const [[major, minor, patch]] = [baseVersion, ...tags.map((tag) => tag.replace(/^v/, ''))]
		.map(numbers)
		.filter(Boolean)
		.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
	return change === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

/** Compare two package folders. `tags` are the git tags, `accepted` the list in accepted.json. */
export async function check({ base: baseDir, head: headDir, tags, accepted }) {
	provideN8n();
	const base = loadPackage(baseDir);
	const head = loadPackage(headDir);
	const savedCredentials = {
		true: saveCredentials(base, true),
		false: saveCredentials(base, false),
	};
	await loadOptions(base, savedCredentials.false);
	await loadOptions(head, savedCredentials.false);

	const result = new Comparison();
	if (base.pkg.name !== head.pkg.name)
		result.broke(`package name changed from ${quote(base.pkg.name)} to ${quote(head.pkg.name)}`);

	for (const [name, old] of base.credentials) {
		const now = head.credentials.get(name);
		if (!now) {
			result.broke(`credential ${quote(name)} is gone`);
			continue;
		}
		const all = `credential ${name}`;
		const source = (value) => quote(value, withFunctions);
		for (const key of ['extends', 'authenticate', 'preAuthentication'])
			if (source(old.impl[key]) !== source(now.impl[key])) result.broke(`${all}: ${key} changed`);
		Array.from(result.workflows({ all }, old, now, {}));
		result.reportUnseen(all, old);
	}
	for (const [name, versions] of base.nodes) {
		if (!head.nodes.has(name)) result.broke(`node ${quote(name)} is gone`);
		for (const [version, old] of head.nodes.has(name) ? versions : []) {
			const now = head.nodes.get(name).get(version);
			if (!now) {
				result.broke(`${name}: node version ${version} is gone`);
				for (const { field } of allFields(old)) result.seen.add(field);
				continue;
			}
			const label = versions.size > 1 ? `${name} v${version}` : name;
			await compareNode(
				result,
				label,
				old,
				now,
				base.credentials,
				head.credentials,
				savedCredentials,
			);
		}
		if (head.nodes.has(name)) for (const old of versions.values()) result.reportUnseen(name, old);
	}
	for (const kind of ['nodes', 'credentials'])
		for (const name of head[kind].keys()) if (!base[kind].has(name)) result.added = true;
	for (const [name, versions] of head.nodes)
		for (const version of versions.keys())
			if (!base.nodes.get(name)?.has(version)) result.added = true;
	result.reportGaps();
	const notes = compareApi(result, headDir);

	const isAccepted = (line) =>
		accepted.some(
			(entry) => entry.break === line && entry.reason && entry.base === base.pkg.version,
		);
	const lines = [...result.breaks];
	const acceptedBreaks = lines.filter(isAccepted);
	let change = 'none';
	if (shipsOtherContent(base, head)) change = 'patch';
	// A break that a person accepted is worth a minor version too.
	if (result.added || acceptedBreaks.length) change = 'minor';
	return {
		baseVersion: base.pkg.version,
		breaks: lines.filter((line) => !isAccepted(line)),
		accepted: acceptedBreaks,
		notes,
		change,
		version: change === 'none' ? '' : nextVersion(change, base.pkg.version, tags),
	};
}

// ---------------------------------------------------------------- command line

/** Download the latest version from npm into a temporary folder that goes away with this process. */
function downloadLatest() {
	const dir = mkdtempSync(join(tmpdir(), 'compat-base-'));
	process.on('exit', () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
	const options = { cwd: dir, encoding: 'utf8' };
	const packed = execSync(
		`npm pack ${PACKAGE}@latest --ignore-scripts --prefer-online --silent`,
		options,
	);
	execFileSync('tar', ['-xzf', packed.trim().split(/\r?\n/).at(-1)], options);
	return join(dir, 'package');
}

async function main() {
	const { values } = parseArgs({ options: { base: { type: 'string' }, head: { type: 'string' } } });
	const { baseVersion, breaks, accepted, notes, change, version } = await check({
		base: values.base ? resolve(values.base) : downloadLatest(),
		head: resolve(values.head ?? ROOT),
		tags: execFileSync('git', ['tag', '--list', 'v*'], { cwd: ROOT, encoding: 'utf8' }).split(
			/\r?\n/,
		),
		accepted: JSON.parse(readFileSync(new URL('./accepted.json', import.meta.url), 'utf8')),
	});
	console.log(oneLine(`Compared with version ${baseVersion}.`));
	for (const note of notes) console.log(`Note: ${note}.`);
	for (const line of accepted) console.log(`accepted: ${line}`);
	for (const line of breaks) console.error(`break: ${line}`);
	if (!breaks.length) console.log(`change=${change}\nversion=${version}`);
	process.exitCode = breaks.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = 2; // stays when a node never finishes a run
	main().catch((error) => {
		console.error(`The check could not run: ${error.message}`);
		process.exitCode = 2;
	});
}
