# Publishing

This document describes how `@hcs-witness/mcp` is published to npm: the first
version, created by a staged publication (staged publishing), then the switch
to OIDC trusted publishing for all subsequent versions.

Two workflows exist:

- `.github/workflows/first-publish.yml`: triggered manually
  (`workflow_dispatch`) on a `vX.Y.Z` tag, it stages the version with
  `npm stage publish`, a granular token limited to staging and provenance.
  It is used only once: it fails if the package already exists on the registry.
- `.github/workflows/release.yml`: triggered by pushing a tag, it publishes
  directly through trusted publishing with provenance. Its `publish` job
  only runs if the repository variable `NPM_TRUSTED_PUBLISHING` is `true`;
  as long as it is not defined, the job is skipped and the run does not
  fail.

Both workflows run the same checks, in the same order: `npm ci`,
`format:check`, `lint`, `typecheck`, `knip`, `build`, `test:cov`, audit,
`npm pack --dry-run`, tag equal to the `package.json` version, tagged commit
contained in `main`.

## Prerequisites

- npm account with 2FA enabled and the right to create packages in the
  `@hcs-witness` scope.
- GitHub environment `npm-release` (required reviewers recommended).
- npm CLI 11.15.0 or later for staged publishing (installed exactly
  by `first-publish.yml`), 11.5.1 or later for trusted
  publishing (installed by `release.yml`).

## 1. First publication (package creation)

1. On npmjs.com, Access Tokens, Generate New Token: granular token
   - Packages and scopes: **Read and write (stage only)**, limited to the
     `@hcs-witness` scope (Only select packages and scopes);
   - Bypass two-factor authentication: unchecked;
   - Organizations: No access;
   - short expiration (a few days).
2. In GitHub, environment `npm-release`, add the environment secret
   `NPM_STAGE_TOKEN` with this token. Do not create the
   `NPM_TRUSTED_PUBLISHING` variable.
3. Check that `package.json` carries the target version (`1.0.0`) and that the
   commit is on `main`, then create and push the `v1.0.0` tag. The
   `release.yml` run triggered by this push is skipped (`publish` job skipped).
4. Actions, workflow `first-publish`, Run workflow, choosing the
   `v1.0.0` tag as ref. The workflow refuses any other ref.
5. The workflow stages the version. npm then creates the package with a
   public placeholder version `0.0.0-stage`; version `1.0.0` and its
   contents stay invisible until approval.

## 2. Promotion

A maintainer, with 2FA:

```sh
npm stage list @hcs-witness/mcp
npm stage view <stage-id>
npm stage download <stage-id>   # tarball inspection
npm stage approve <stage-id> --otp <code>
```

Or from npmjs.com, **Staged Packages** tab, **Approve** button. A
rejected version is removed with `npm stage reject <stage-id>`. Then check
the package page, the `latest` dist-tag and the provenance.

## 3. Switch to trusted publishing

1. On npmjs.com, package `@hcs-witness/mcp`, Settings, Trusted publishing,
   GitHub Actions:
   - Organization or user: `hcs-witness`; Repository: `mcp`;
   - Workflow filename: `release.yml`;
   - Environment name: `npm-release`;
   - Allowed actions: check direct publishing (`npm publish`); staging
     always remains allowed.
2. In GitHub, set the repository variable `NPM_TRUSTED_PUBLISHING` to
   `true`.
3. Push the tag of the next version within 2 days: a trusted publisher
   configuration that has not completed a successful publish within 2 days
   expires and must be recreated.
4. Delete the `NPM_STAGE_TOKEN` secret from the `npm-release` environment,
   then revoke the token on npmjs.com (Access Tokens).
5. Recommended: package, Settings, Publishing access, **Require two-factor
   authentication and disallow tokens**. Trusted publishing is not
   affected by this setting.

`first-publish.yml` can stay in the repository: without the secret it fails,
and the package existence check blocks it in any case.

## Subsequent releases

Update `version` in `package.json` and `CHANGELOG.md` on `main`, then
push the `vX.Y.Z` tag (or `vX.Y.Z-suffix`, published under the `next` dist-tag).
`release.yml` does the rest.

## References

- https://docs.npmjs.com/staged-publishing
- https://docs.npmjs.com/cli/v11/commands/npm-stage
- https://docs.npmjs.com/about-access-tokens
- https://docs.npmjs.com/trusted-publishers
- https://docs.npmjs.com/generating-provenance-statements
