import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bash } from './bash.mjs';

const script = fileURLToPath(new URL('update.sh', import.meta.url)).replaceAll('\\', '/');
const root = mkdtempSync(join(tmpdir(), 'update-'));
after(() => rmSync(root, { recursive: true, force: true }));

const readme = (operations) => `# Node

### Post

| Operation | Description |
|---|---|
${operations.map((name) => `| ${name} | Does it |`).join('\n')}
`;

// A small repository with the files that the update touches. Each test changes a copy of it.
// Its last commit added the operation Pin after the last version tag, v1.2.10.
const start = join(root, 'start');
mkdirSync(join(start, 'nodes/SocialApi/generated'), { recursive: true });
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const commit = (files, tag) => {
	for (const [file, text] of Object.entries(files)) writeFileSync(join(start, file), text);
	git(start, 'add', '-A');
	git(
		start,
		...['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'],
		...['commit', '--quiet', '-m', 'change'],
	);
	if (tag) git(start, 'tag', tag);
};
git(start, 'init', '--quiet');
git(start, 'config', 'core.autocrlf', 'false');
commit(
	{
		'package.json': '{ "name": "small", "version": "1.2.11" }\n',
		'package-lock.json': '{ "name": "small", "version": "1.2.11", "lockfileVersion": 3 }\n',
		'openapi.json': '{}\n',
		'README.md': readme([]),
		'nodes/SocialApi/generated/post.ts': 'export {};\n',
	},
	'v1.2.9',
);
commit({ 'README.md': readme(['Create']) }, 'v1.2.10');
commit({ 'README.md': readme(['Create', 'Pin']) });

let copies = 0;
/** Runs the script with DRY_RUN=1 on a copy where `changes` are written, and checks that it changed nothing. */
async function dryRun(env, changes = {}) {
	const dir = join(root, `copy-${++copies}`);
	cpSync(start, dir, { recursive: true });
	for (const [file, text] of Object.entries(changes)) writeFileSync(join(dir, file), text);
	const state = () => [
		git(dir, 'status', '--porcelain', '--branch', '-uall'),
		git(dir, 'for-each-ref'),
		readFileSync(join(dir, 'package.json'), 'utf8'),
	];
	const before = state();
	const result = await new Promise((resolve) => {
		execFile(
			bash,
			[script],
			{
				cwd: dir,
				env: { ...process.env, VERSION: '', PUBLISH: '', GH_TOKEN: '', ...env, DRY_RUN: '1' },
			},
			(error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }),
		);
	});
	assert.deepEqual(state(), before, 'a dry run changes nothing');
	const commands = result.stdout.split('\n').filter((line) => /^(git|npm|gh) /.test(line));
	return { ...result, commands };
}

describe('update.sh', { concurrency: 4 }, () => {
	for (const PUBLISH of ['true', 'false']) {
		test(`does nothing without a change and a version, with PUBLISH ${PUBLISH}`, async () => {
			const result = await dryRun({ PUBLISH });
			assert.equal(result.status, 0, result.stderr);
			assert.match(result.stdout, /nothing changed/i);
			assert.match(result.stdout, /nothing to release/i);
			assert.deepEqual(result.commands, []);
		});
	}

	test('says that a version is ready when publishing is off', async () => {
		const result = await dryRun({ VERSION: '1.3.0', PUBLISH: 'false' });
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /1\.3\.0 is ready.*PUBLISH/);
		assert.deepEqual(result.commands, []);
	});

	for (const [name, env] of [
		['publishing is off', { VERSION: '1.3.0', PUBLISH: 'false' }],
		['PUBLISH is not set', { VERSION: '1.3.0' }],
		['there is no new version', { PUBLISH: 'true' }],
	]) {
		test(`only commits and pushes when ${name}`, async () => {
			const result = await dryRun(env, { 'nodes/SocialApi/generated/story.ts': 'export {};\n' });
			assert.equal(result.status, 0, result.stderr);
			assert.deepEqual(result.commands, [
				'git add -A -- openapi.json nodes/SocialApi/generated README.md',
				'git commit --quiet -m chore: update from the API spec',
				'git push origin HEAD:refs/heads/master',
			]);
		});
	}

	const release = (version) => [
		`git tag v${version}`,
		`git push --atomic origin HEAD:refs/heads/master refs/tags/v${version}`,
		`gh release create v${version} --verify-tag --title v${version} --notes Added operations:`,
		`gh workflow run release.yml --ref v${version}`,
	];
	const releaseCommit = [
		'npm version 1.3.0 --no-git-tag-version --allow-same-version --ignore-scripts',
		'git add -A -- openapi.json nodes/SocialApi/generated README.md package.json package-lock.json',
		'git commit --quiet -m chore: release v1.3.0',
	];

	test('releases with the generated files that changed', async () => {
		const result = await dryRun(
			{ VERSION: '1.3.0', PUBLISH: 'true' },
			{ 'README.md': readme(['Create', 'Pin', 'Share']) },
		);
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(result.commands, [...releaseCommit, ...release('1.3.0')]);
		assert.match(result.stdout, /^- Post: Share$/m);
	});

	test('releases what master already holds, with the operations since the last version tag', async () => {
		const result = await dryRun({ VERSION: '1.3.0', PUBLISH: 'true' });
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(result.commands, [...releaseCommit, ...release('1.3.0')]);
		assert.match(result.stdout, /^- Post: Pin$/m);
		assert.doesNotMatch(result.stdout, /Post: Create/);
	});

	test('only tags when package.json already holds the version', async () => {
		const result = await dryRun({ VERSION: '1.2.11', PUBLISH: 'true' });
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(result.commands, release('1.2.11'));
	});

	for (const version of ['v1.3.0', '1.3', '1.3.0-beta.1', '1.3.0; echo hi', '1.3.0\n1.4.0']) {
		test(`refuses the version ${JSON.stringify(version)}`, async () => {
			const result = await dryRun(
				{ VERSION: version, PUBLISH: 'true' },
				{ 'openapi.json': '[]\n' },
			);
			assert.equal(result.status, 1);
			assert.match(result.stderr, /VERSION/);
			assert.deepEqual(result.commands, []);
		});
	}
});
