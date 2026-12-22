// Decides what to generate, and finds the problems that a person must solve.
import { findRows, kindOf, loadSpec, routeKey } from './spec.mjs';

/** Names the node uses for itself. */
const RESERVED = ['resource', 'operation', 'returnAll', 'additionalFields', 'moreFields'];

/** The fields that the requests in nodes/SocialApi/actions/generated.ts cannot send, one text each. */
function unsendable(op, fields, flat) {
	return fields.flatMap((f) => {
		const kind = kindOf(f, flat);
		const inForm = op.form && f.in === 'body';
		let what;
		if (inForm && ['json', 'list', 'multiOptions'].includes(kind))
			what = 'an object or a list in form data';
		if (f.in === 'query' && kind === 'json') what = 'an object in the query';
		if (!inForm && kind === 'file') what = 'a file outside form data';
		return what ? [`the node cannot send the field ${f.name}, ${what}`] : [];
	});
}

export function plan({ spec, triage, overrides, manifest }) {
	const problems = [];
	const { operations, flat } = loadSpec(spec);
	const byKey = new Map(operations.map((op) => [op.key, op]));

	// What is left out. An entry that no longer matches the spec is a decision to take again.
	const skips = new Set();
	for (const [entry, reason] of Object.entries(triage)) {
		const [, tag, method, path, field] =
			entry.match(/^(?:tag:(.+)|([A-Z]+) ([^#]+)(?:#(.+))?)$/) ?? [];
		const key = method && routeKey(method, path);
		const found = tag
			? operations.some((op) => op.tag === tag)
			: byKey.get(key)?.fields.some((f) => !field || f.name === field) ||
				(!field && byKey.has(key));
		if (!found)
			problems.push(`integration-triage.json: "${entry}" matches nothing in the spec, delete it`);
		if (!reason) problems.push(`integration-triage.json: "${entry}" has no reason`);
		skips.add(tag ? entry : key + (field ? `#${field}` : ''));
	}

	for (const [id, override] of Object.entries(overrides.operations)) {
		const op = operations.find((o) => o.id === id);
		if (!op) problems.push(`generator.overrides.json: no operation ${id} in the spec, delete it`);
		for (const [name, { required }] of Object.entries(override.fields ?? {})) {
			const field = op?.fields.find((f) => f.name === name);
			if (op && !field)
				problems.push(`generator.overrides.json: ${id} has no field ${name}, delete it`);
			if (field && required) field.required = true;
		}
	}

	/** The fields a user fills in: not the skipped ones, and not those the paging sets. */
	const openFields = (op) => {
		const paged = op.fields.some((f) => f.name === 'cursor');
		return op.fields.filter(
			(f) =>
				(f.required || !skips.has(`${op.key}#${f.name}`)) &&
				!(paged && ['cursor', 'limit'].includes(f.name)),
		);
	};

	// The hand-written operations: do they still fit the API, and which optional fields do they lack?
	const extended = [];
	for (const { action, method, path, always, sends } of manifest.ops) {
		const name = `${action} (${method} ${path})`;
		const op = byKey.get(routeKey(method, path));
		if (!op) {
			problems.push(`${name}: the API operation is gone from the spec`);
			continue;
		}
		const inputs = op.fields.filter((f) => f.in !== 'path');
		for (const f of [...inputs.filter((input) => input.required), ...op.elsewhere])
			if (!always.includes(f.name))
				problems.push(`${name}: the API requires ${f.name}, which the node does not always send`);
		for (const sent of sends)
			if (!inputs.some((f) => f.name === sent))
				problems.push(`${name}: the node sends ${sent}, which the API does not take`);
		const fields = openFields(op).filter((f) => !f.required && !sends.includes(f.name));
		for (const text of unsendable(op, fields, flat)) problems.push(`${name}: ${text}`);
		// The requests of the trigger node cover an API operation, but have no fields.
		const [resource, operation, ...rest] = action.split('.');
		if (!rest.length && fields.length) extended.push({ op, resource, operation, fields });
	}

	const covered = new Set(manifest.ops.map((a) => routeKey(a.method, a.path)));
	const taken = new Set(manifest.ops.map((a) => a.action));
	const generated = [];
	const newAreas = new Map();
	for (const op of operations) {
		if (covered.has(op.key) || skips.has(op.key) || skips.has(`tag:${op.tag}`)) continue;
		const resource = overrides.resources[op.tag]?.value;
		if (!resource) {
			newAreas.set(op.tag, (newAreas.get(op.tag) ?? 0) + 1);
			continue;
		}
		const problem = (text) => problems.push(`${op.method} ${op.path}: ${text}`);
		if (!/^[A-Za-z]\w*$/.test(op.id ?? ''))
			problem(`the operationId "${op.id}" cannot be an operation value`);
		if (taken.has(`${resource}.${op.id}`))
			problem(`the operationId "${op.id}" is already an operation of the resource ${resource}`);
		taken.add(`${resource}.${op.id}`);
		if (op.oddBody) problem('the request body is not an object sent as JSON or form data');
		const fields = openFields(op);
		unsendable(op, fields, flat).forEach(problem);
		for (const p of op.elsewhere)
			problem(`the API requires the ${p.in} parameter ${p.name}, which the node cannot send`);
		if (op.download && op.method !== 'GET')
			problem('the answer is a file, which the node only gets with GET');
		for (const [i, f] of fields.entries()) {
			if (RESERVED.includes(f.name)) problem(`the node itself uses the field name ${f.name}`);
			if (fields.findIndex((other) => other.name === f.name) !== i)
				problem(`the field ${f.name} is in two places of the request`);
		}
		const rows = findRows(op, flat);
		const paged = op.fields.some((f) => f.name === 'cursor');
		if (fields.some((f) => f.in === 'body') && (paged || op.method === 'GET'))
			problem('the node sends no body with a GET or a cursor list');
		if (paged && !rows?.cursor)
			problem('takes a cursor, but its response has no list with a next_cursor beside it');
		generated.push({ op, resource, fields, rows: rows?.path, paged });
	}

	const handWritten = new Set(manifest.ops.map((a) => a.action.split('.')[0]));
	return { problems, generated, extended, newAreas, handWritten, flat };
}
