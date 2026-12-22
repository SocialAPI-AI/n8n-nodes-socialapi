// Prints values as TypeScript, laid out as prettier does with this repo's settings.
// The spec is outside input: every text goes through `quote`, so it cannot become code.

const WIDTH = 100;
const TAB = 2;
const SHORT_KEY = 'name: '.length;

export function quote(text) {
	const inner = JSON.stringify(text)
		.slice(1, -1)
		.replace(/\\"/g, '"')
		.replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
	const mark = text.split("'").length > text.split('"').length ? '"' : "'";
	return mark + inner.replaceAll(mark, `\\${mark}`) + mark;
}

const keyOf = (key) => (/^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key));
const isObject = (value) => typeof value === 'object' && value !== null;

/** Two or more objects in a list always get a line each. */
const mustBreak = (value) =>
	isObject(value) &&
	((Array.isArray(value) &&
		value.length > 1 &&
		value.every((v) => isObject(v) && Object.keys(v).length > 1)) ||
		Object.values(value).some(mustBreak));

function inline(value) {
	if (typeof value === 'string') return quote(value);
	if (!isObject(value)) return String(value);
	if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
	const pairs = entries(value).map(([k, v]) => `${keyOf(k)}: ${inline(v)}`);
	return pairs.length ? `{ ${pairs.join(', ')} }` : '{}';
}

const entries = (value) => Object.entries(value).filter(([, v]) => v !== undefined);

/** `lead` is the text already on the line: a key, or the start of the statement. */
export function print(value, depth = 0, lead = '') {
	const line = inline(value);
	const fits = depth * TAB + lead.length + line.length + 1 <= WIDTH;
	if (!mustBreak(value) && fits) return lead + line;
	const pad = '\t'.repeat(depth + 1);
	if (!isObject(value)) {
		// A long text goes on its own line, unless the key is too short to gain any room.
		return lead.length > SHORT_KEY ? `${lead.trimEnd()}\n${pad}${line}` : lead + line;
	}
	const body = Array.isArray(value)
		? value.map((v) => `${pad}${print(v, depth + 1)},\n`)
		: entries(value).map(([k, v]) => `${pad}${print(v, depth + 1, `${keyOf(k)}: `)},\n`);
	const [open, close] = Array.isArray(value) ? '[]' : '{}';
	return `${lead}${open}\n${body.join('')}${'\t'.repeat(depth)}${close}`;
}
