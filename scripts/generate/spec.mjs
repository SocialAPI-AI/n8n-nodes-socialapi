// Reads the OpenAPI spec into a flat list of operations.

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const JSON_TYPE = 'application/json';
const FORM_TYPE = 'multipart/form-data';
/** OpenAPI says to ignore these as parameters: the HTTP client and the credential set them. */
const OWN_HEADERS = ['accept', 'content-type', 'authorization'];

/** `METHOD /path` without the names of the path variables, which the spec may change. */
export const routeKey = (method, path) =>
	`${method.toUpperCase()} ${path.replace(/\{[^}]*\}/g, '{}').replace(/(.)\/$/, '$1')}`;

export function loadSpec(spec) {
	/** Follow `$ref` and merge `allOf`, so that every schema has its own type, enum and example. */
	const flat = (schema) => {
		if (!schema) return {};
		if (schema.$ref) {
			const target = schema.$ref
				.slice(2)
				.split('/')
				.reduce((node, key) => node?.[key], spec);
			if (!target) throw new Error(`${schema.$ref} is not in the spec`);
			return flat(target);
		}
		if (!schema.allOf) return schema;
		const { allOf, ...own } = schema;
		return Object.assign({}, ...allOf.map(flat), own);
	};

	const operations = [];
	for (const [path, item] of Object.entries(spec.paths)) {
		for (const method of METHODS) {
			const op = item[method];
			if (!op) continue;
			const fields = [];
			const elsewhere = [];
			for (const raw of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
				const p = flat(raw);
				if (p.in !== 'path' && p.in !== 'query') {
					if (p.required && !OWN_HEADERS.includes(p.name.toLowerCase()))
						elsewhere.push({ name: p.name, in: p.in });
					continue;
				}
				const schema = flat(p.schema);
				fields.push({
					name: p.name,
					in: p.in,
					required: p.in === 'path' || !!p.required,
					schema: { ...schema, example: p.example ?? schema.example },
					text: p.description ?? schema.description,
				});
			}
			const content = flat(op.requestBody).content;
			const bodyType = content && [JSON_TYPE, FORM_TYPE].find((t) => t in content);
			const body = bodyType && flat(content[bodyType].schema);
			for (const [name, schema] of Object.entries(body?.properties ?? {})) {
				fields.push({
					name,
					in: 'body',
					required: !!body.required?.includes(name),
					schema: flat(schema),
					text: schema.description ?? flat(schema).description,
				});
			}
			const status = Object.keys(op.responses ?? {})
				.filter((s) => /^2\d\d$/.test(s))
				.sort()[0];
			const answer = flat(op.responses?.[status]).content ?? {};
			operations.push({
				key: routeKey(method, path),
				method: method.toUpperCase(),
				path,
				id: op.operationId,
				tag: op.tags?.[0],
				summary: op.summary,
				text: op.description,
				fields,
				// Required headers and cookies, which the node cannot send.
				elsewhere,
				form: bodyType === FORM_TYPE,
				// A body the generator cannot turn into fields.
				oddBody: !!content && !body?.properties,
				response: answer[JSON_TYPE] && flat(answer[JSON_TYPE].schema),
				download: Object.keys(answer).length > 0 && !answer[JSON_TYPE],
			});
		}
	}
	return { operations, flat };
}

/**
 * Where a list response keeps its rows, as a path such as `data` or `data.keywords`,
 * and whether the next cursor is beside them, which is where the node looks for it.
 */
export function findRows(op, flat) {
	const at = (schema, prefix) => {
		const props = Object.entries(schema?.properties ?? {}).map(([name, s]) => [name, flat(s)]);
		const arrays = props.filter(([, s]) => s.type === 'array').map(([name]) => name);
		const name = arrays.includes('data') ? 'data' : arrays.length === 1 ? arrays[0] : undefined;
		if (!name) return undefined;
		const page = Object.fromEntries(props);
		const cursor = !!(page.next_cursor ?? page.pagination?.properties?.next_cursor);
		return { path: prefix + name, cursor };
	};
	const data = flat(op.response?.properties?.data);
	const found = at(op.response, '');
	if (found?.path === 'data') return found;
	if (op.fields.some((f) => f.name === 'cursor')) return found ?? at(data, 'data.');
	return /^list/.test(op.id) ? found : undefined;
}

/** How a field is shown and sent. */
export function kindOf({ schema }, flat) {
	const { type, format } = schema;
	const items = flat(schema.items);
	if (schema.enum) return 'options';
	if (type === 'array' && items.enum) return 'multiOptions';
	if (type === 'array' && ['string', 'number', 'integer'].includes(items.type)) return 'list';
	if (type === 'string' && format === 'binary') return 'file';
	if (type === 'string' && format === 'date-time') return 'dateTime';
	if (type === 'integer' || type === 'number') return 'number';
	return type === 'string' || type === 'boolean' ? type : 'json';
}

/** An example value from the spec: its own examples, and otherwise one built from its parts. */
export function exampleOf(schema, flat, onlyRequired = false, depth = 0) {
	const s = flat(schema);
	if (s.example !== undefined) return s.example;
	if (s.enum) return s.enum[0];
	if (depth > 5) return undefined;
	if (s.type === 'array') {
		const item = exampleOf(s.items, flat, onlyRequired, depth + 1);
		return item === undefined ? undefined : [item];
	}
	const pairs = [];
	for (const [name, prop] of Object.entries(s.properties ?? {})) {
		const required = s.required?.includes(name);
		if (onlyRequired && !required) continue;
		const value = exampleOf(prop, flat, onlyRequired, depth + 1);
		if (value !== undefined) pairs.push([name, value]);
	}
	return pairs.length ? Object.fromEntries(pairs) : undefined;
}
