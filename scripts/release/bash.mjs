import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/** The bash that the tests use. On Windows a plain `bash` can be the one of WSL, so take the one of Git. */
export const bash =
	process.platform === 'win32'
		? join(
				execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
				'../../../bin/bash.exe',
			)
		: 'bash';
