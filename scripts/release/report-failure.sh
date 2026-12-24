#!/usr/bin/env bash
# Reports a failed run: comments on the open `update-failed` issue, or opens one.
#
# Environment: GH_TOKEN and GH_REPO (for gh), BREAKS (the `break:` lines, can be
# empty), and the GITHUB_* variables that every workflow run has.
set -euo pipefail

body="The workflow \"$GITHUB_WORKFLOW\" failed: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
if [[ -n ${BREAKS:-} ]]; then
	body+=$'\n\nThe new API spec breaks existing n8n workflows:\n\n```text\n'$BREAKS$'\n```'
fi
body+=$'\n\nRELEASING.md explains what to do. Close this issue when a new run succeeds.'

number=$(gh issue list --label update-failed --state open --limit 1 --json number --jq '.[].number')
if [[ -n $number ]]; then
	gh issue comment "$number" --body "$body"
else
	gh label create update-failed --force --color d73a4a --description 'The weekly update or a release failed'
	gh issue create --title 'The update or the release failed' --label update-failed --body "$body"
fi
