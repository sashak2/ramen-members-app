# Deploying to prod (step 17)

Prod (`RamenApp-prod`) is only deployed by GitHub Actions, after my approval.
The laptop never deploys prod (it may run `cdk diff` and `cdk synth`).

## How a deploy runs

Every merge to `main` starts the `Deploy` workflow (`.github/workflows/deploy.yml`):

1. **CI**: the same checks as on a PR (`ci.yml`).
2. **Deploy dev**: deploys `RamenApp-dev`, then the smoke test.
3. **Deploy prod**: only if dev passed. Waits for my approval
   (environment `prod`), then deploys `RamenApp-prod` and runs the smoke test.

Both deploy jobs use the same steps (`deploy-stage.yml`). Each job first
checks that its commit is still the newest on `main`; an older run stops
there with a red error, so old code can never replace newer code.

Each stage has its own lock (`deploy-dev`, `deploy-prod`): one deploy per
stage at a time. A prod job waiting for approval does not block dev.

## Approve or reject

**Web:** Actions → the `Deploy` run → **Review deployments** → tick `prod`
→ optional comment → **Approve and deploy** (or **Reject**).

**PowerShell (`gh`):** first make sure only the newest run is waiting (see
"Only one waiting run" below), then:

```powershell
$repo = 'sashak2/ramen-members-app'
$runId = (gh run list --workflow deploy.yml --limit 1 --json databaseId | ConvertFrom-Json)[0].databaseId
$pending = gh api "repos/$repo/actions/runs/$runId/pending_deployments" | ConvertFrom-Json
$pending | ForEach-Object { "$($_.environment.id)  $($_.environment.name)" }
$envId = $pending[0].environment.id
gh api --method POST "repos/$repo/actions/runs/$runId/pending_deployments" -F "environment_ids[]=$envId" -f state=approved -f comment='Looks good on dev'
```

(`ConvertFrom-Json` instead of `--jq`: Windows PowerShell 5.1 breaks `"` inside
arguments to programs, so a `--jq` filter with quotes fails.)

Use `state=rejected` to reject. Then follow the run with `gh run watch $runId`.

**Expected:** the list shows one line like `12345678  prod`. An empty list
(`$pending[0]` fails with "Cannot index into a null array") means this run's
prod job is only `pending`: an older run is still waiting and holds the lock.

- **Not approved within 30 days:** the job fails by itself. Nothing is deployed.
- **Rejected:** the run is marked failed. Nothing is deployed.
- **Several merges while I wait:** approve only the newest run. An older run
  stops at the "newest commit" check; a run waiting behind the lock can be
  replaced by an even newer one (shown as cancelled).

## Only one waiting run (found in M7)

A prod job that is **waiting** for approval keeps the `deploy-prod` lock until
it is approved, rejected, cancelled or 30 days old. Newer prod jobs then show
`pending` (not `waiting`), and `pending_deployments` answers an empty list for
them. Each merge cancels the previous _pending_ one, but never the waiting one.
So before approving, cancel every older waiting run (safe: a waiting job has
not deployed anything):

```powershell
gh run list --workflow deploy.yml --status waiting --json databaseId,displayTitle | ConvertFrom-Json | Format-Table
```

**Expected:** one line, the newest merge. For each older line:

```powershell
gh run cancel 12345678   # the older run's databaseId from the list above
```

Wait about a minute: the newest run's prod job changes from `pending` to
`waiting` and can be approved.

## See what will change (optional)

For a change that touches IAM, Cognito or the tables, compare first from the
laptop (read-only; the code must be at the same commit as the run):

```powershell
git switch main; git pull
cd infra; npx cdk diff RamenApp-prod; cd ..
```

## If a prod deploy fails

- **Smoke test red, deploy green:** the new version is live but not working.
  Fix it with a new PR, or roll back (below).
- **CloudFormation error during an update:** CloudFormation rolls back by
  itself (`UPDATE_ROLLBACK_COMPLETE`); prod keeps the old version. Read the
  first error in the log or in the console (CloudFormation → `RamenApp-prod` →
  Events), fix it with a PR, approve again.
- **The first create failed** (`ROLLBACK_COMPLETE`): the stack can't be
  updated, and termination protection stops CDK from deleting it. Tables, the
  user pool and the web bucket stay behind (RETAIN). From the laptop:
  turn off termination protection
  (`aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name RamenApp-prod`),
  re-run the job (CDK deletes the failed stack and creates it again), then
  delete the leftover resources in the console (turn off their deletion
  protection first). Their names are new each time, so they don't block the
  retry.
- **Job timed out or was cancelled during the deploy:** CloudFormation
  continues by itself. Wait for the stack to finish, check its status, then
  re-run the job.

## Roll back a bad version

1. On GitHub, open the merged PR → **Revert** → this creates a revert PR.
2. CI runs → squash merge → dev deploys → approve prod.

`main` stays the truth: dev and prod always run what is on `main`.
Re-running an old run is blocked by the "newest commit" check on purpose.
A code rollback does not undo data changes; tables have point-in-time
recovery (35 days).

## Protection in prod

- Stack: termination protection (set in `ramen-app-stack.ts`, test in
  `infra/test/stack.test.ts`).
- Tables and user pool: deletion protection + RETAIN; web bucket: RETAIN.
- To ever delete prod on purpose: turn off termination protection, then
  deletion protection on each table and the user pool.
