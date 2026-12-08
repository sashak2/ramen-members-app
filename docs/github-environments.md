# GitHub environments (step 14)

These settings live in GitHub (Settings → Environments), not in code.
This page records them so they can be checked or set up again.

| Setting                        | dev                              | prod                              |
| ------------------------------ | -------------------------------- | --------------------------------- |
| Required reviewers             | none                             | sashak2                           |
| Prevent self-review            | –                                | off (I work alone)                |
| Wait timer                     | none                             | none                              |
| Allow administrators to bypass | off                              | off                               |
| Deployment branches and tags   | Selected: branch `main`          | Selected: branch `main`           |
| Variable `AWS_DEPLOY_ROLE_ARN` | ARN of `ramen-github-deploy-dev` | ARN of `ramen-github-deploy-prod` |
| Secret `SES_SENDER_EMAIL`      | the demo sender email            | the demo sender email             |

## Why

- The names `dev` and `prod` must match the AWS trust policy in
  `infra/lib/github-oidc-stack.ts` exactly
  (`...:environment:dev` / `...:environment:prod`).
- Only jobs that name an environment get its variables and secrets, and only
  from `main`, so pull request jobs never get AWS access.
- The role ARN is a variable: it is not secret (an AWS account id is not a
  password), and a readable value is easier to check in logs.
- The sender email is a secret, because Actions logs of a public repo are
  public and GitHub masks secret values in logs.
- prod waits for my approval. Admin bypass is off, so every prod deploy
  shows an approval step, also for me.

## Check

```powershell
gh variable list --env dev
gh secret list --env prod
gh api repos/sashak2/ramen-members-app/environments
```
