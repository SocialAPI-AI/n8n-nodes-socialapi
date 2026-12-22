#!/usr/bin/env bash
# Commits the generated files to master and, when publishing is on, tags the new
# version and starts the release workflow on that tag.
#
# Environment: VERSION (empty: nothing to release), PUBLISH (`true` to release),
# GH_TOKEN (for gh), DRY_RUN (`1` prints the commands and runs none of them).
set -euo pipefail

version=${VERSION:-}
files=(openapi.json nodes/SocialApi/generated README.md)

export GIT_AUTHOR_NAME='github-actions[bot]'
export GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com'
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME
export GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL

run() {
	if [[ ${DRY_RUN:-} == 1 ]]; then
		printf '%s\n' "$*"
	else
		"$@"
	fi
}

# Prints `- <heading>: <operation>` for each row of the operation tables in a README.
operations() {
	awk -F'|' '
		/^#/ { heading = $0; sub(/^#+ */, "", heading) }
		/^\|/ {
			gsub(/^ +| +$/, "", $2)
			if ($2 != "Operation" && $2 !~ /^[: -]*$/) print "- " heading ": " $2
		}' | LC_ALL=C sort -u
}

if [[ -n $version && ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
	echo "VERSION must look like 1.2.3, but it is: $version" >&2
	exit 1
fi

changes=$(git status --porcelain -- "${files[@]}")
if [[ -z $changes ]]; then
	echo 'Nothing changed in the generated files.'
	exit 0
fi

if [[ ${PUBLISH:-} != true || -z $version ]]; then
	run git add -A -- "${files[@]}"
	run git commit --quiet -m 'chore: update from the API spec'
	run git push origin HEAD:refs/heads/master
	exit 0
fi

tag=v$version
added=$(LC_ALL=C comm -13 <(git show HEAD:README.md | operations) <(operations <README.md))
if [[ -n $added ]]; then
	notes=$'Added operations:\n\n'$added
else
	notes='No new operations. This version updates the existing ones from the API spec.'
fi

# package.json can already hold this version when it was raised by hand and never released.
run npm version "$version" --no-git-tag-version --allow-same-version --ignore-scripts
run git add -A -- "${files[@]}" package.json package-lock.json
run git commit --quiet -m "chore: release $tag"
run git tag "$tag"
run git push --atomic origin HEAD:refs/heads/master "refs/tags/$tag"
run gh release create "$tag" --verify-tag --title "$tag" --notes "$notes"
# A tag pushed with the workflow's own token starts no workflow, so start it here.
run gh workflow run release.yml --ref "$tag"
