// Runs n8n's community package review (the ESLint pass) on this checkout, so that a package the
// review would reject is caught before it is published. It checks the source and the built files.
// Run it with `npm run scan`, after `npm run build`.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const SCANNER = '@n8n/scan-community-package@1.8.0';

// Without built files the scanner only warns, and would pass a package it has not checked.
if (!existsSync('dist')) {
	console.error('There is no dist folder. Run `npm run build` first.');
	process.exit(1);
}

// `npm exec` keeps the scanner out of node_modules, where its TypeScript would replace the one that
// builds the node. --ignore-scripts: a dependency of the scanner has an install script that starts
// npx, which then waits forever for this same install.
const { status } = spawnSync(
	'npm',
	[
		'exec',
		'--yes',
		'--ignore-scripts',
		`--package=${SCANNER}`,
		'--',
		'scan-community-package',
		'.',
	],
	{ stdio: 'inherit', shell: process.platform === 'win32' },
);
process.exitCode = status ?? 1;
