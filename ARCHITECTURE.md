# Examify GH — Architecture

_Last updated: 23 December 2026_

## 1. System overview

```text
Teacher's browser
      |
      v
Examify GH frontend (GitHub source: index.html)
      |
      +----------------------+
      |                      |
      v                      v
Supabase Auth           Supabase Edge Functions
      |                      |
      v                      v
Supabase database       AI providers / validation
                             |
                             v
                    Generated paper and marking scheme

Production delivery:
GitHub main (approved merge)
      |
      v
GitHub Actions (validation, then deployment)
      |
      v
Existing Cloudflare Worker: examify-gh
      |
      v
Existing workers.dev production URL
```

## 2. Platform responsibilities

### GitHub
- Canonical source for frontend code and deployment configuration.
- Pull requests and commit history provide review and traceability.
- `main` is protected; implementation work is performed on a separate branch.

### GitHub Actions
- The only intended production deployment channel.
- Runs frontend validation for pull requests.
- Deploys the approved `main` version to the existing Cloudflare Worker.
- Hosts a separate manually triggered rollback workflow.
- Uses GitHub Actions secrets/variables for deployment credentials.

### Cloudflare Workers
- Hosts the production application.
- Preserve Worker name `examify-gh`.
- Preserve URL `https://examify-gh.sperryaarons.workers.dev`.
- Do not create a parallel production publishing path or rename the Worker.

### Supabase
- Provides authentication, database, and Edge Functions.
- Database and backend changes require their own reviewed migrations, tests, and rollback plans. A Cloudflare Worker rollback does not reverse database changes.

## 3. Deployment safety model
1. Changes are prepared on a branch other than `main`.
2. A pull request targets `main`.
3. GitHub Actions validates the frontend.
4. The owner reviews the changes and test results.
5. The owner explicitly approves the release.
6. The approved merge to `main` triggers the production workflow.
7. The live Worker is smoke-tested and the release identifiers are recorded.
8. If necessary, the owner manually triggers the guarded rollback workflow.

## 4. Credentials
Expected GitHub repository Actions configuration:
- Secret: `CLOUDFLARE_API_TOKEN`
- Variable: `CLOUDFLARE_ACCOUNT_ID`

Never place token values in this document, source code, commits, issue comments, screenshots, or logs. Use a narrowly scoped Cloudflare token sufficient to deploy the existing Worker. Do not use the global API key.

## 5. Current technical decisions and constraints
- Existing production Worker version 22 was previously observed with ID `3606d24a-81da-4a18-9015-b5ca47c9eb8e`. This is a historical reference, not yet independently smoke-tested.
- Cloudflare metadata showed asset serving at `/`, but did not conclusively identify the local asset directory. Confirm the deployment layout before setting `wrangler.toml` or equivalent configuration.
- Existing repository root was last observed to contain `index.html` and `README.md`.
- No production deployment has been authorised by this architecture document.
- The GitHub connector previously returned HTTP 403 on branch creation. The owner will upload prepared files manually unless write access is verified later.

## 6. Application/backend principles to preserve
- Terms acceptance timestamps and terms version remain server-controlled.
- Teachers cannot change their own role; only authorised administrators can manage roles.
- Ordinary users must not execute privileged/admin functions.
- Wallet balances and coin transactions must be enforced server-side, atomically, and idempotently.
- Failed generation must not charge coins.
- Gemini is the planned primary generator; Groq is the independent reviewer. Groq-generated fallback output must not be treated as independently verified by Groq itself.
- Provider disagreement must not silently select a winner; uncertain cases should be flagged for teacher review.
- Deterministic validation should check numbering, mark totals, answer-key completeness, and marking-scheme completeness.
- These are target design constraints; do not assume they have all been implemented.

## 7. Change management
Frontend deployments and Supabase migrations are separate release concerns. Record the Git commit, Worker version, migration identifier, test results, and rollback path for each release.
