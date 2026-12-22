# Releasing

`master` holds the source of the node. A tag `v<version>` on `master` is a release, and `release.yml` publishes that tag to npm.

## The weekly update

The workflow [Update from the API spec](.github/workflows/update.yml) runs every Monday at 06:17 UTC:

1. It downloads the public API spec to `openapi.json` and generates the operations from it.
2. It lints, builds, tests and scans the package, then compares it with the version on npm. The comparison also gives the next version: minor when something was added, patch when only existing content changed.
3. It commits `openapi.json`, `nodes/SocialApi/generated` and the operation list in `README.md` to `master`. When none of them changed, it stops here.
4. When publishing is on and there is a new version, it sets the version in `package.json` and `package-lock.json`, tags the commit, creates the GitHub release and starts `release.yml` on the tag.

The release workflow publishes only when it runs on a tag that equals `v` plus the version in `package.json`. When npm already has that version, it publishes nothing and succeeds.

## Start it by hand

Open **Actions**, select **Update from the API spec** and click **Run workflow**, or run:

```bash
gh workflow run update.yml
```

The update always works on `master`.

## Turn publishing on or off

The repository variable `PUBLISH` decides whether the weekly update releases. Find it under **Settings > Secrets and variables > Actions > Variables**, or set it with:

```bash
gh variable set PUBLISH --body true
```

With `true`, the update releases. With any other value, or without the variable, the update only commits the generated files to `master`.

After you turn publishing on, the next update that changes a generated file releases everything on `master`. To release what is already there without waiting for a change, release by hand.

## Release by hand

The weekly update releases only when it changes a generated file itself. Release by hand after you merge a pull request that has anything else to publish: a fix in the trigger, for example, or generated files that you refreshed on your computer.

```bash
git switch master && git pull
npm version minor   # or patch; sets the version, commits and tags
git push --atomic origin master "v$(node -p "require('./package.json').version")"
```

The pushed tag starts `release.yml`. If `package.json` already has the version you want and that version has no tag, skip `npm version` and run `git tag "v<version>"` instead.

## Issues that the workflows open

### `update-failed`

The weekly update or a release failed. The issue links to the run. While it is open, each new failure adds a comment to it. Close it when a new run succeeds.

- **The issue lists `break:` lines.** The new API spec would break workflows that people already use, so nothing was committed. Run the update on your computer (see below). Then keep the old behavior with an entry in `generator.overrides.json`, or accept the break by adding it to `scripts/compat/accepted.json`. Open a pull request with the result, including the refreshed `openapi.json` and the generated files. After the merge, [release by hand](#release-by-hand). The update would find nothing left to change, so it would succeed without a release.
- **The generator failed.** Its log has one line for each problem that a person must solve. Solve them in a pull request. If it includes refreshed generated files, [release by hand](#release-by-hand) after the merge. If not, start the update by hand.
- **`master` moved during the build.** Start the update by hand.
- **The update failed after it pushed the tag.** The version is on `master` but not on npm. Create the GitHub release if it is missing, then start the release on the tag: `gh workflow run release.yml --ref v<version>`.
- **The release failed.** If the cause was temporary, run the failed jobs again. If the code needs a fix, merge it and [release a new version by hand](#release-by-hand). Do not move the tag.

To run the update on your computer:

```bash
npm ci --ignore-scripts
curl --fail --output openapi.json https://raw.githubusercontent.com/SocialAPI-AI/socialapi-cli/main/openapi.json
npm run generate
npm run build
node scripts/compat/check.mjs
```

### `new-api-area`

The API has an area that the node does not cover. The update leaves it out and continues with the rest. Decide what to do, in a pull request:

- Add the area: map it in `generator.overrides.json` and run `npm run generate`.
- Leave it out: add `"tag:<area>"` to `integration-triage.json` with the reason.

After you merge a pull request that changes generated files, [release by hand](#release-by-hand): the update does not release files that are already on `master`. If the pull request changes only `integration-triage.json`, there is nothing to release.

Then close the issue. The update will not open another one for an area whose issue is closed.

## After the release

n8n detects the new version on npm and reviews it. You do not have to submit it. The review reads the source at the commit that npm provenance names, which is the tagged commit, so the generated files must be in that commit.
