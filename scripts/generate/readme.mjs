// The operation tables of the README.

export const START = '<!-- generated operations: start -->';
export const END = '<!-- generated operations: end -->';

const cell = (text) => (text ?? '').replace(/\|/g, '\\|');

/** `sections` is a list of `{ name, options }`, one per resource. */
export function readmeBlock(sections) {
	const tables = sections.map(({ name, options }) =>
		[
			`#### ${name}`,
			'',
			'| Operation | Description |',
			'|---|---|',
			...options.map((o) => `| ${cell(o.name)} | ${cell(o.description ?? o.action)} |`),
		].join('\n'),
	);
	return `${START}\n\n${tables.join('\n\n')}\n\n${END}`;
}

export function replaceBlock(readme, block) {
	const [start, end] = [readme.indexOf(START), readme.indexOf(END)];
	if (start < 0 || end < start) return undefined;
	return readme.slice(0, start) + block + readme.slice(end + END.length);
}
