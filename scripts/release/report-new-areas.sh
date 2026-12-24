#!/usr/bin/env bash
# Opens one `new-api-area` issue for each new area of the API. An area whose issue
# is closed is decided, so it gets no second one.
#
# Environment: GH_TOKEN and GH_REPO (for gh), NEW_AREAS (the lines
# `new-area=<tag>: <number> operations`).
set -euo pipefail

titles=$(gh issue list --state all --limit 10000 --json title --jq '.[].title')
gh label create new-api-area --force --color a2eeef --description 'The API has an area that the node does not cover'

mapfile -t lines <<<"$NEW_AREAS"
for line in "${lines[@]}"; do
	[[ $line == new-area=*:* ]] || continue
	area=${line#new-area=}
	count=${area##*: }
	area=${area%: *}
	title="New API area: $area"
	if grep -Fxq -- "$title" <<<"$titles"; then
		continue
	fi
	gh issue create --title "$title" --label new-api-area --body "The API spec has a new area, \"$area\", with $count. The node leaves it out until you decide.

RELEASING.md explains how to add the area or leave it out. Close this issue when that is done. The weekly update will not open another one for this area."
done
