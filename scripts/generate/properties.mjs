// Builds the n8n fields and operations a user sees.
import { exampleOf, kindOf } from './spec.mjs';
import {
	describe,
	firstSentence,
	isCodeComment,
	label,
	plain,
	titleCase,
	whether,
} from './text.mjs';

const LONG_TEXT = ['text', 'description'];
/** n8n's own check of community packages warns about a longer hint. */
const MAX_HINT = 120;
const hintOf = (text) => `Example: ${text}`;
const compare = (a, b) => a.localeCompare(b, 'en');

/** The operation in the list of its resource. */
export function operationOption({ op }, overrides) {
	const own = overrides.operations[op.id] ?? {};
	const action = plain(op.summary).replace(/\.$/, '');
	const name = own.name ?? titleCase(action);
	const description = describe(own.description ?? firstSentence(op.text));
	return {
		name,
		value: op.id,
		action: own.action ?? action.charAt(0).toUpperCase() + action.slice(1),
		description: description?.toLowerCase() === name.toLowerCase() ? undefined : description,
	};
}

function choices(values, overrides) {
	const options = values.map((value) => ({
		name: overrides.options[value] ?? label(value),
		value,
	}));
	// n8n wants lists of five or more in alphabetical order.
	return options.length < 5 ? options : options.sort((a, b) => compare(a.name, b.name));
}

function example(schema, flat) {
	const all = [false, true].map((onlyRequired) =>
		JSON.stringify(exampleOf(schema, flat, onlyRequired)),
	);
	return all.find((text) => text && text !== '{}' && hintOf(text).length <= MAX_HINT);
}

/** One input field, without the operation it belongs to. */
function field(f, op, overrides, flat) {
	const own = overrides.operations[op.id]?.fields?.[f.name] ?? {};
	const shared = overrides.fields[f.name] ?? {};
	const { schema } = f;
	const kind = kindOf(f, flat);
	const displayName = own.label ?? shared.label ?? label(f.name);

	// The wording: written by hand for this operation, by hand for every operation, or the spec's.
	let text = own.description ?? shared.description;
	if (!text && !isCodeComment(f.name, f.text)) text = kind === 'boolean' ? whether(f.text) : f.text;
	let description = describe(text);
	const same = description
		?.replace(/^The\s/, '')
		.replace(/\.$/, '')
		.toLowerCase();
	if (same === displayName.toLowerCase()) description = undefined;

	const base = { displayName, name: f.name };
	const placeholder =
		typeof schema.example === 'string' && !/\b(?:id|url|json)\b/i.test(schema.example)
			? `e.g. ${schema.example}`
			: undefined;
	switch (kind) {
		case 'options': {
			const options = choices(schema.enum, overrides);
			const preset = [own.default, schema.default, schema.example, schema.enum[0]].find((v) =>
				schema.enum.includes(v),
			);
			return { ...base, type: 'options', options, default: preset, description };
		}
		case 'multiOptions':
			return {
				...base,
				type: 'multiOptions',
				options: choices(flat(schema.items).enum, overrides),
				default: [],
				description,
			};
		case 'list':
			return {
				...base,
				type: flat(schema.items).type === 'string' ? 'string' : 'number',
				typeOptions: { multipleValues: true },
				default: [],
				description,
			};
		case 'json': {
			const shown = own.example ?? shared.example ?? example(schema, flat);
			const hint = shown && hintOf(typeof shown === 'string' ? shown : JSON.stringify(shown));
			return { ...base, type: 'json', default: '', description, hint };
		}
		case 'file':
			return {
				...base,
				displayName: 'Input Binary Field',
				type: 'string',
				default: 'data',
				description: own.description
					? description
					: describe(`Name of the binary field that holds the file. ${plain(text)}`),
			};
		case 'number': {
			if (f.name === 'limit') return LIMIT;
			const { minimum: minValue, maximum: maxValue } = schema;
			const hasRange = minValue !== undefined || maxValue !== undefined;
			const start = own.default ?? schema.default ?? minValue ?? schema.example;
			// n8n starts a number at 0, which the API can refuse or read as a real value.
			const unset = [
				description?.replace(/\.?$/, '.'),
				'Set a value, because the field starts at 0.',
			];
			return {
				...base,
				type: 'number',
				typeOptions: hasRange ? { minValue, maxValue } : undefined,
				default: start ?? 0,
				description: start === undefined ? unset.filter(Boolean).join(' ') : description,
			};
		}
		case 'boolean':
			return {
				...base,
				type: 'boolean',
				default: schema.default ?? schema.example === true,
				description,
			};
		case 'dateTime':
			return { ...base, type: 'dateTime', default: '', description };
		default:
			return {
				...base,
				type: 'string',
				typeOptions: own.password
					? { password: true }
					: LONG_TEXT.includes(f.name)
						? { rows: 3 }
						: undefined,
				default: schema.default ?? '',
				placeholder: own.password ? undefined : placeholder,
				description,
			};
	}
}

const LIMIT = {
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	typeOptions: { minValue: 1 },
	default: 50,
	description: 'Max number of results to return',
};
const RETURN_ALL = {
	displayName: 'Return All',
	name: 'returnAll',
	type: 'boolean',
	default: false,
	description: 'Whether to return all results or only up to a given limit',
};

function collection(name, displayName, fields, show) {
	const options = fields.sort((a, b) => compare(a.displayName, b.displayName));
	return {
		displayName,
		name,
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show },
		options,
	};
}

/** Every field of a generated operation. */
export function operationFields({ op, resource, fields, paged }, overrides, flat) {
	const show = { resource: [resource], operation: [op.id] };
	const build = (required) =>
		fields.filter((f) => f.required === required).map((f) => field(f, op, overrides, flat));
	const optional = build(false);
	return [
		...build(true).map(({ displayName, name, type, ...rest }) => ({
			displayName,
			name,
			type,
			required: true,
			displayOptions: { show },
			...rest,
		})),
		...(op.download
			? [
					{
						displayName: 'Put Output File in Field',
						name: 'binaryPropertyName',
						type: 'string',
						required: true,
						displayOptions: { show },
						default: 'data',
						description: 'Name of the binary field to put the file in',
					},
				]
			: []),
		...(paged
			? [
					{ ...RETURN_ALL, displayOptions: { show } },
					{ ...LIMIT, displayOptions: { show: { ...show, returnAll: [false] } } },
				]
			: []),
		...(optional.length
			? [collection('additionalFields', 'Additional Fields', optional, show)]
			: []),
	];
}

/** The optional fields that a hand-written operation lacks, from each API operation it calls. */
export function moreFields(parts, overrides, flat) {
	const [{ resource, operation }] = parts;
	const fields = parts.flatMap(({ op, fields }) =>
		fields.map((f) => field(f, op, overrides, flat)),
	);
	const show = { resource: [resource], operation: [operation] };
	return collection('moreFields', 'More Fields', fields, show);
}
