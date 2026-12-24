// Turns names and texts of the spec into labels and descriptions that follow n8n's lint rules.

const WORDS = {
	api: 'API',
	dm: 'DM',
	id: 'ID',
	ids: 'IDs',
	linkedin: 'LinkedIn',
	pin: 'PIN',
	sms: 'SMS',
	tiktok: 'TikTok',
	uri: 'URI',
	url: 'URL',
	urls: 'URLs',
	whatsapp: 'WhatsApp',
	youtube: 'YouTube',
};
const SMALL_WORDS =
	/\b(?:an?d?|a[st]|because|but|by|en|for|i[fn]|neither|nor|o[fnr]|only|over|per|so|some|tha[tn]|the|to|up|upon|vs?\.?|versus|via|when|with|without|yet)\b/i;

/** Title Case as n8n's lint rule computes it: small words stay lower, mixed case stays as it is. */
export function titleCase(text) {
	return text.replace(/[^\s:–—-]+/g, (word, index) => {
		if (/.(?=[A-Z]|\..)/.test(word)) return word;
		const edge = index === 0 || index + word.length === text.length;
		if (SMALL_WORDS.test(word) && !edge) return word;
		return word.replace(/[A-Za-z0-9\u00C0-\u00FF]/, (c) => c.toUpperCase());
	});
}

/** `account_id` becomes `Account ID`; `FOOD_AND_DRINK` becomes `Food and Drink`. */
export const label = (name) =>
	titleCase(
		String(name)
			.split(/[_\s]+/)
			.map((w) => WORDS[w.toLowerCase()] ?? w.toLowerCase())
			.join(' '),
	);

/** Plain text on one line: no Markdown, and the spelling that n8n's lint rules ask for. */
export function plain(text) {
	return (text ?? '')
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s*(?:#+|[-*+]|\d+\.)\s+/gm, '')
		.replace(/\*\*([^*]+)\*\*/g, '$1')
		.replace(/`+/g, '')
		.replace(/\s+/g, ' ')
		.replace(/\bid(s?)\b/gi, 'ID$1')
		.replace(/\burl(s?)\b/gi, 'URL$1')
		.replace(/\bjson\b/gi, 'JSON')
		.replace(/omma separated/g, 'omma-separated')
		.trim();
}

const upperFirst = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** One sentence has no final period, several have one. */
function punctuate(text) {
	const sentences = text.replace('e.g.', '').split('. ').length;
	if (sentences === 1) return text.replace(/\.$/, '');
	return text.endsWith('.') ? text : `${text}.`;
}

/** Text for a description, or undefined when there is none. `<` and `>` would be read as HTML. */
export function describe(text) {
	const clean = plain(text);
	if (!clean) return undefined;
	return punctuate(upperFirst(clean)).replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The first sentence, for the operation list and the README. */
export const firstSentence = (text) =>
	plain(text).split(/(?<!\be\.g\.|\bi\.e\.)(?<=[.!?])\s+(?=\w)/)[0];

/**
 * A comment of the API's Go code that starts with the name of the Go field, such as
 * `FirstComment replaces the auto-first-comment`. It means nothing to a workflow user.
 */
export function isCodeComment(name, text) {
	const [first = '', second = ''] = plain(text).split(' ');
	const verb = /^(?:is|are|must|optionally|applies|[a-z]+[^s]s)$/.test(second);
	const sameName = first.toLowerCase() === name.replace(/_/g, '').toLowerCase();
	return verb && (sameName || /^[A-Z]+[a-z]+[A-Z]\w*$/.test(first));
}

/** n8n wants every boolean description to start with "Whether"; undefined when the text cannot. */
export function whether(text) {
	const clean = plain(text);
	if (/^whether\b/i.test(clean)) return clean;
	const order = clean.match(/^Set (?:to )?true to (.*)$/i);
	return order ? `Whether to ${order[1]}` : undefined;
}
