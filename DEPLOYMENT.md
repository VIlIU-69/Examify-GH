# Examify GH — Production Deployment and Recovery

## Production architecture

- **GitHub `main`** is the source of truth.
- **GitHub Actions** validates and deploys the approved `main` commit.
- **Cloudflare Worker `examify-gh`** remains the production host.
- Production URL: https://examify-gh.sperryaarons.workers.dev
- Supabase remains the application backend; this deployment package does not change Supabase.

## What is published

The workflow stages only the repository-root `index.html` as `dist/index.html`. Wrangler publishes `dist/` as static assets. Repository documentation, scripts, and workflow files are not copied into the public asset directory.

The configuration deliberately retains the observed Worker name and compatibility date. It uses direct static-asset serving (`run_worker_first: false`) and keeps the existing `workers.dev` endpoint enabled.

## Required GitHub settings

The repository must already contain:

- Secret: `CLOUDFLARE_API_TOKEN`
- Variable: `CLOUDFLARE_ACCOUNT_ID`

The Cloudflare token needs permission to deploy and manage Worker scripts/versions/deployments for this account. Do not place the token in repository files.

Create or review the GitHub environment named **`production`**:

1. Open the repository **Settings**.
2. Open **Environments**.
3. Create/select `production`.
4. Enable required reviewers and select the authorized reviewer(s).
5. If available, enable **Prevent self-review**.\n6. Restrict deployments to the `main` branch (or the exact approved production branch policy).\n7. Save the protection rule.

The YAML reference to `environment: production` does not itself create reviewer protection. Configure this in GitHub before merging the deployment package.

## Normal deployment

1. Changes are reviewed in a pull request.
2. The frontend validation workflow checks the HTML and JavaScript, stages `index.html`, and runs Wrangler in dry-run mode.
3. After the pull request is approved and merged to `main`, the production workflow validates the exact merge commit.
4. The `production` environment approval gate must be satisfied.
5. GitHub Actions deploys that commit to the existing `examify-gh` Worker.
6. A live homepage smoke test checks for a successful HTTP response and the expected page title.

The smoke test is a basic availability/content check. It does not replace a human login and application workflow check after the first pipeline deployment.

## Rollback

Rollback is a deliberate manual action and requires the `production` environment gate.

1. Open **Actions** in the GitHub repository.
2. Select **Examify GH Manual Production Rollback**.
3. Select **Run workflow**.
4. Enter the UUID of a previously deployed, deployable version belonging to Worker `examify-gh`.
5. Enter exactly `ROLLBACK EXAMIFY GH`.
6. Run the workflow and approve the `production` environment if GitHub requests approval.

The workflow checks the confirmation phrase, validates the UUID format, confirms that the selected version is listed as deployable for this exact Worker, then creates a deployment routing 100% of traffic to that version. It finishes with a homepage smoke test.

**Important:** choose a version that has been independently confirmed as a healthy release. Do not assume that an older version is safe merely because it exists. Record the version ID and deployment date for every known-good release.

## Safety rules

- Do not disable Cloudflare's existing Git-based build/publish setting until the GitHub Actions pipeline has successfully deployed and the live application has been checked.
- Do not run two production deployment channels in parallel. After the GitHub Actions path is proven, arrange the Cloudflare build-setting cutover as a separate reviewed step.
- Do not merge deployment configuration until the `production` environment reviewer protection is configured.
- Do not commit API tokens, passwords, or Supabase secrets.
- Do not change the existing Worker name or production URL in this package.
- This package does not alter Supabase schema, Edge Functions, authentication, or application logic.

## Toolchain pin

The workflows pin Wrangler to `4.177.0` rather than using a floating `latest` tag. Updating this version should be a separate reviewed change.
