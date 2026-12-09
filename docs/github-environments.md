# GitHub environments (step 14, used by deploys since steps 16–17)

These settings live in GitHub (Settings → Environments), not in code.
This page records them so they can be checked or set up again.

| Setting                        | dev                              | prod                              |
| ------------------------------ | -------------------------------- | --------------------------------- |
| Required reviewers             | none                             | sashak2                           |
| Prevent self-review            | –                                | off (I work alone)                |
| Wait timer                     | none                             | none                              |
| Allow administrators to bypass | off                              | off                               |
| Deployment branches and tags   | Selected: branch `main`          | Selected: branch `main`           |
| Secret `AWS_DEPLOY_ROLE_ARN`   | ARN of `ramen-github-deploy-dev` | ARN of `ramen-github-deploy-prod` |
| Secret `SES_SENDER_EMAIL`      | the demo sender email            | the demo sender email             |

## Why

- The names `dev` and `prod` must match the AWS trust policy in
  `infra/lib/github-oidc-stack.ts` exactly
  (`...:environment:dev` / `...:environment:prod`).
- Only jobs that name an environment get its variables and secrets, and only
  from `main`, so pull request jobs never get AWS access.
- The role ARN is a secret since step 16 (it was a variable in step 14). An
  AWS account id is not a password, but the logs of a public repo are public:
  as a secret, the ARN (and with it the account id) shows as `***`.
  `deploy.yml` also sets `mask-aws-account-id: true`, so the account id is
  hidden in the rest of the deploy log too.
- The sender email is a secret, because Actions logs of a public repo are
  public and GitHub masks secret values in logs.
- prod waits for my approval. Admin bypass is off, so every prod deploy
  shows an approval step, also for me.

## How the deploy workflow uses them (step 17)

- `deploy.yml` calls `deploy-stage.yml` twice: with `stage: dev`, then (after
  dev and its smoke test pass) with `stage: prod`. The stage name is also the
  environment name, so the job gets that environment's secrets and rules.
- The prod job waits for my approval up to 30 days, then fails by itself.
- `deploy.yml` passes `secrets: inherit` to `deploy-stage.yml`. Without it,
  the called job gets **no** secrets, not even its own environment's (the
  first step 17 run failed with "Could not load credentials"). `inherit` also
  passes repository-level secrets, so **don't add any repository-level
  secrets**: keep them in the environments. `gh secret list` (no `--env`)
  must stay empty.
- Each stage has its own concurrency lock on the job (`deploy-dev`,
  `deploy-prod`), not on the whole workflow: a prod job waiting for approval
  would otherwise hold the lock and block every dev deploy.
- How to approve, reject, and handle failures: `docs/deploy-prod.md`.

## Check

```powershell
gh secret list --env dev
gh secret list --env prod
gh variable list --env dev   # empty since step 16
gh api repos/sashak2/ramen-members-app/environments
```
