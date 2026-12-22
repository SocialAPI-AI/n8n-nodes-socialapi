import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bash } from './bash.mjs';

const root = mkdtempSync(join(tmpdir(), 'report-'));
after(() => rmSync(root, { recursive: true, force: true }));

// Stands in for gh: writes down each call and answers `gh issue list` with $LIST.
writeFileSync(
	join(root, 'gh'),
	`#!/usr/bin/env bash
printf '%s\\n' "$*" >>"$LOG"
if [[ "$1 $2" == 'issue list' ]]; then printf '%s' "$LIST"; fi
`,
	{ mode: 0o755 },
);

/** Runs a script and returns what it asked gh to do, one string per call. */
function report(script, env) {
	const log = join(root, `${script}.log`);
	writeFileSync(log, '');
	execFileSync(bash, [fileURLToPath(new URL(script, import.meta.url)).replaceAll('\\', '/')], {
		env: {
			...process.env,
			PATH: root + delimiter + process.env.PATH,
			LOG: log.replaceAll('\\', '/'),
			GITHUB_WORKFLOW: 'Release',
			GITHUB_SERVER_URL: 'https://github.com',
			GITHUB_REPOSITORY: 'owner/repo',
			GITHUB_RUN_ID: '42',
			...env,
		},
	});
	return readFileSync(log, 'utf8').split(/^(?=(?:issue|label) )/m);
}

test('a failure opens an issue with the run and the breaks', () => {
	const calls = report('report-failure.sh', {
		LIST: '',
		BREAKS: 'break: post create: text is gone',
	});
	const [created, ...more] = calls.filter((call) => call.startsWith('issue create'));
	assert.deepEqual(more, []);
	assert.match(created, /--label update-failed/);
	assert.match(created, /https:\/\/github\.com\/owner\/repo\/actions\/runs\/42/);
	assert.match(created, /^break: post create: text is gone$/m);
});

test('a failure comments on the issue that is already open', () => {
	const calls = report('report-failure.sh', { LIST: '7\n', BREAKS: '' });
	assert.equal(calls.filter((call) => call.startsWith('issue create')).length, 0);
	const [comment, ...more] = calls.filter((call) => call.startsWith('issue comment'));
	assert.deepEqual(more, []);
	assert.match(comment, /^issue comment 7 /);
	assert.match(comment, /actions\/runs\/42/);
	assert.doesNotMatch(comment, /break/);
});

test('a new area gets one issue, and none when an issue has that title', () => {
	const calls = report('report-new-areas.sh', {
		LIST: 'New API area: Stories\nNew API area: Ads: Meta reports\n',
		NEW_AREAS: 'new-area=Stories: 3 operations\nnew-area=Ads: Meta: 12 operations\n',
	});
	assert.match(
		calls.find((call) => call.startsWith('issue list')),
		/--state all/,
	);
	const created = calls.filter((call) => call.startsWith('issue create'));
	assert.equal(created.length, 1);
	assert.match(created[0], /--title New API area: Ads: Meta --label new-api-area /);
	assert.match(created[0], /12 operations/);
});
