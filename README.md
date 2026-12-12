# Ramen Shop Members App (demo)

A digital stamp card web app (PWA) for a ramen shop, built as a demo with test data only.

- `web/` – React PWA
- `api/` – AWS Lambda functions (TypeScript)
- `infra/` – AWS CDK app (TypeScript)

Region: ca-central-1. No secrets or AWS keys are stored in this repo.

## Run the web app on the laptop

The dev server talks to the **dev** stack (its API allows `http://localhost:5173`).

```powershell
aws login --profile ramen-admin
npm run dev-web-config -w @ramen/infra   # saves web/config.local.json (git-ignored)
npm run dev -w @ramen/web                # http://localhost:5173
```

Sign in with an email that is verified in SES (sandbox): the code arrives by
email (check the spam folder).

**Catch:** the laptop's web app talks to the API that is deployed on dev, not
to the API code on your branch. When a PR changes what the API answers (e.g.
M6.3 added fields to `GET /me/card`), the new web app can show "Something went
wrong" on the laptop until the PR is merged and deployed: test those screens
on dev after the merge.

More docs: `docs/`.
