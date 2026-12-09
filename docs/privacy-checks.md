# Privacy checks (step 18)

The privacy plan makes promises about the data the app keeps. This page lists
where each promise is checked. There are three kinds of checks:

- **Tests** (`npm test -w @ramen/infra`, also in CI on every PR): check the
  CDK code before anything is deployed.
- **Live check** (`npm run privacy-check -w @ramen/infra -- <dev|prod>`): reads
  the deployed stack in AWS. It catches what tests can't see, such as a log
  group that a Lambda created by itself, or an email address that reached a
  log line. Read-only; it never prints personal data, only counts.
- **By hand**: things only a person can judge.

| Promise in the privacy plan                       | Tests                                           | Live check | By hand                              |
| ------------------------------------------------- | ----------------------------------------------- | ---------- | ------------------------------------ |
| Only the email is collected (no name, phone, ...) | `privacy.test.ts`                               | yes        | sign-up screen (MVP)                 |
| Users store only email + our id                   | `auth.test.ts` (app can't write `userId`)       | yes        |                                      |
| No email address in logs                          | `privacy.test.ts`, `api/test/pre-token.test.ts` | yes        |                                      |
| Technical logs kept 30 days                       | `privacy.test.ts`                               | yes        |                                      |
| Audit log 2 months, visits 30 days (TTL)          | `data.test.ts` (TTL on)                         | yes        | TTL values come with the MVP         |
| Backups 35 days (point-in-time recovery)          | `data.test.ts`                                  | yes        |                                      |
| No access logs (API, CloudFront, S3)              | `privacy.test.ts`, `web.test.ts`                | yes        |                                      |
| Data stays in Canada (ca-central-1)               | `privacy.test.ts` (SES region)                  | yes        | CloudFront is global: app files only |
| Web bucket private, HTTPS only                    | `web.test.ts`                                   | yes        |                                      |
| API throttled                                     | `privacy.test.ts`                               | yes        |                                      |
| Prod data can't be deleted by accident            | `data.test.ts`, `auth.test.ts`, `stack.test.ts` | yes        |                                      |
| Delete my data, privacy notice, retention values  | come with the MVP                               |            | manager confirms (see plan)          |

## Run the live check

```powershell
aws login --profile ramen-admin
npm run privacy-check -w @ramen/infra -- dev
npm run privacy-check -w @ramen/infra -- prod
```

Each line says `PASS` or `FAIL`; the last line counts them. Exit code 0 means
everything passed. Run it after a change to logging, Cognito or the tables,
and before showing the app to anyone.

## Known limits

- CloudFront's newer "standard logging v2" (CloudWatch delivery) is not
  checked; we never turn it on.
- The log search reads the last 30 days, which is all there is, since logs
  expire after 30 days.
