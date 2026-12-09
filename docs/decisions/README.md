# Decisions

Short notes on important choices: what we decided, why, and what we didn't choose.

| #   | Decision                                                                                                            | Date       |
| --- | ------------------------------------------------------------------------------------------------------------------- | ---------- |
| 1   | Region ca-central-1; one AWS account, two stacks (dev, prod)                                                        | 2026-12-04 |
| 2   | DynamoDB (RamenApp + RamenLog) and AWS CDK in TypeScript                                                            | 2026-12-04 |
| 3   | SES sandbox for the demo; no domain yet                                                                             | 2026-12-04 |
| 4   | Laptop signs in with `aws login` (temporary credentials, no access keys)                                            | 2026-12-05 |
| 5   | GitHub environments `dev` and `prod`: deploy from `main` only; prod needs my approval                               | 2026-12-08 |
| 6   | `deploy.yml` deploys `RamenApp-dev` on every merge to `main`; the laptop no longer deploys dev                      | 2026-12-08 |
| 7   | Prod is deployed only by `deploy.yml` after dev passes and I approve; newest commit only; laptop never deploys prod | 2026-12-08 |
