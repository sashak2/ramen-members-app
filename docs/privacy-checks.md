# Privacy checks (step 18, web app rows added in M5.4 and M6.4, QR rows in M7.4, staff rows in M8.4, scan rows in M9.4)

The privacy plan makes promises about the data the app keeps. This page lists
where each promise is checked. There are three kinds of checks:

- **Tests** (`npm test -w @ramen/infra` and `npm test -w @ramen/web`, also in
  CI on every PR): check the CDK code and the web app before anything is
  deployed.
- **Live check** (`npm run privacy-check -w @ramen/infra -- <dev|prod>`): reads
  the deployed stack in AWS. It catches what tests can't see, such as a log
  group that a Lambda created by itself, or an email address that reached a
  log line. Read-only; it never prints personal data, only counts.
- **By hand**: things only a person can judge.

| Promise in the privacy plan                                                                                                                                                                            | Tests                                                                                                | Live check | By hand                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------ |
| Only the email is collected (no name, phone, ...)                                                                                                                                                      | `privacy.test.ts`, `web/test/sign-in.test.ts` (sign-up sends only the email, no password)            | yes        | log in screen asks only for the email                                                                              |
| Users store only email + our id                                                                                                                                                                        | `auth.test.ts` (app can't write `userId`)                                                            | yes        |                                                                                                                    |
| No email address in logs                                                                                                                                                                               | `privacy.test.ts`, `api/test/pre-token.test.ts`                                                      | yes        |                                                                                                                    |
| Technical logs kept 30 days                                                                                                                                                                            | `privacy.test.ts`                                                                                    | yes        |                                                                                                                    |
| Audit log 2 months, visits 30 days (TTL)                                                                                                                                                               | `data.test.ts` (TTL on), `api/test/lib/stamp-plan.test.ts` (expiry times)                            | yes        | Live since M10.5: visits expire within 31 days, log rows within 61                                                 |
| Backups 35 days (point-in-time recovery)                                                                                                                                                               | `data.test.ts`                                                                                       | yes        |                                                                                                                    |
| No access logs (API, CloudFront, S3)                                                                                                                                                                   | `privacy.test.ts`, `web.test.ts`                                                                     | yes        |                                                                                                                    |
| Data stays in Canada (ca-central-1)                                                                                                                                                                    | `privacy.test.ts` (SES region)                                                                       | yes        | CloudFront is global: app files only                                                                               |
| Web bucket private, HTTPS only                                                                                                                                                                         | `web.test.ts`                                                                                        | yes        |                                                                                                                    |
| API throttled                                                                                                                                                                                          | `privacy.test.ts`                                                                                    | yes        |                                                                                                                    |
| Prod data can't be deleted by accident                                                                                                                                                                 | `data.test.ts`, `auth.test.ts`, `stack.test.ts`                                                      | yes        |                                                                                                                    |
| Privacy notice before "Send me a code" + details                                                                                                                                                       | `web/test/screens/SignInScreen.test.tsx`                                                             |            | manager confirms the text and the contact                                                                          |
| Web app loads nothing from other sites (no fonts, trackers)                                                                                                                                            | `privacy.test.ts` (built page + CSS)                                                                 |            | DevTools → Network: only the app, Cognito and the API                                                              |
| Sign out removes the login from the phone                                                                                                                                                              | `web/test/sign-in.test.ts`                                                                           |            | DevTools → Application → Local Storage is empty                                                                    |
| App screens and console never show tokens or error details                                                                                                                                             | `web/test/screens/*.test.tsx`                                                                        |            | email shown masked (m•••@example.com)                                                                              |
| A member reads only their own card; card answers aren't cached                                                                                                                                         | `api/test/routes.test.ts` (user id only from the token, `no-store`)                                  |            |                                                                                                                    |
| The card API logs numbers only (no email, no user id)                                                                                                                                                  | `api/test/routes.test.ts`                                                                            | yes        |                                                                                                                    |
| The web app keeps only the login tokens and one flag                                                                                                                                                   | `web/test/screens/CardTab.test.tsx` (reset flag)                                                     |            | DevTools → Local Storage: `CognitoIdentityServiceProvider.…` + `ramen.resetNoticeSeen` (only after a reset)        |
| The Account tab doesn't claim "we only store your email"                                                                                                                                               | `web/test/screens/MemberHome.test.tsx`                                                               |            |                                                                                                                    |
| No QR code reaches a log line                                                                                                                                                                          | `api/test/lib/log.test.ts` (`rq1.…` → `[qr]`), `api/test/routes.test.ts`                             | yes        |                                                                                                                    |
| The QR signing key is never in code, GitHub or the template; only the member API (to sign) and the staff API (to check, M9) read it                                                                    | `infra/test/qr-key.test.ts`                                                                          |            | `npm run qr-verify` (laptop, admin login) holds it in memory only, never prints it                                 |
| A QR code shows only the random member id and works 60 s at most                                                                                                                                       | `api/test/lib/qr-token.test.ts`                                                                      |            | `npm run qr-verify -w @ramen/infra -- dev <token>`                                                                 |
| Staff profiles hold only a first name and branch ids (never an email)                                                                                                                                  | `api/test/lib/staff-profile.test.ts`, `infra/test/staff-admin.test.ts`                               | yes        |                                                                                                                    |
| Staff are told what is recorded about them before they use the scanner                                                                                                                                 | `web/test/screens/StaffSignInScreen.test.tsx`                                                        |            | screen 8a notice; manager confirms the text                                                                        |
| `GET /staff/me` gives no email; its log line has counts only                                                                                                                                           | `api/test/routes.test.ts`                                                                            | yes        |                                                                                                                    |
| The tablet keeps only its branch (code + name), never who chose it                                                                                                                                     | `web/test/staff/tablet-branch.test.ts`, `web/test/screens/StaffHome.test.tsx`                        |            | DevTools → Local Storage: `ramen.staffBranch` stays after Sign out, the `CognitoIdentityServiceProvider.…` keys go |
| A QR code works once; its guard holds only random ids, a branch and times, and expires about 16 minutes after the scan (the 15-minute scan session for Add stamp, M10.3)                               | `api/test/lib/qr-guard.test.ts`, `api/test/staff-scan.test.ts`, `api/test/staff-scan-wiring.test.ts` | yes        |                                                                                                                    |
| A scan shows staff stamps and rewards only (no email, no member id); its log lines have counts and refusal reasons only                                                                                | `api/test/domain/staff-card-view.test.ts`, `api/test/staff-scan.test.ts`                             | yes        |                                                                                                                    |
| Only the staff API writes: `QR#` guards on their own; member items (`MEMBER#`), guard checks and log rows (`DAY#`, add only) only inside the stamp transaction (M10.3); the member API stays read-only | `infra/test/api-data-access.test.ts`                                                                 |            |                                                                                                                    |
| Camera pictures never leave the tablet; only the code's text and the tablet's branch are sent                                                                                                          | `web/test/staff-scan-api.test.ts`, `web/test/screens/ScanScreen.test.tsx`                            |            | DevTools → Network: one `POST …/staff/scan` per scan; Payload = `token` + `branchId`                               |
| Members' phones don't download the staff camera code                                                                                                                                                   | `infra/test/web.test.ts` (not in the service worker's list)                                          |            | DevTools → Network on the member card: no `CameraView-….js`                                                        |
| A stamp's records (VISIT, log rows) hold only ids, a branch, numbers and times; never an email or a name                                                                                               | `api/test/lib/stamp-plan.test.ts`, `api/test-db/stamp-transaction.db.test.ts`                        | yes        | M10.5: "Visits hold only …" and "Log rows hold only …"                                                             |
| Add stamp never sends a member id: it sends the scan id, and the server takes the member from the QR guard                                                                                             | `api/test/lib/stamp.test.ts`, `api/test/staff-stamp.test.ts`, `web/test/staff-scan-api.test.ts`      |            |                                                                                                                    |
| A stamp's log lines have numbers only (no member, staff, scan or stamp id)                                                                                                                             | `api/test/staff-stamp.test.ts`                                                                       |            |                                                                                                                    |
| A card change always comes with its log row: one transaction, and IAM allows those writes only inside a transaction                                                                                    | `infra/test/api-data-access.test.ts`, `api/test-db/stamp-transaction.db.test.ts`                     |            |                                                                                                                    |
| Delete my data                                                                                                                                                                                         | come with the MVP (M13)                                                                              |            | manager confirms (see plan)                                                                                        |

## Run the live check

```powershell
aws login --profile ramen-admin
npm run privacy-check -w @ramen/infra -- dev
npm run privacy-check -w @ramen/infra -- prod
```

Each line says `PASS` or `FAIL`; the last line counts them (24 checks since
M10.5: M7.4 added "No QR codes in the logs", M8.4 "Staff profiles hold only a
first name + branches", which scans the App table for `STAFF#` items, M9.4
"QR guards hold only ids, a branch and times", which scans for `QR#` items and
also checks each one expires within 17 minutes of its scan (7 before M10.3),
and M10.5 "Visits hold only ids, a branch, numbers and times (30 days)"
(`VISIT#` items, expiring within 31 days) and "Log rows hold only ids, a
branch, numbers and times (2 months)" (the log table's `DAY#` rows, expiring
within 61 days). All of them report only field names and counts. Items whose
time is over wait for TTL, usually a few days, so their count can be more
than zero). Exit code 0 means everything passed. Run it after a change to logging, Cognito or the tables,
and before showing the app to anyone.

## Check the web app by hand (M5.4)

Open the app, press F12, then:

- **Network** tab (tick "Preserve log"), sign in and out: every request goes
  to the app's own `….cloudfront.net` address,
  `cognito-idp.ca-central-1.amazonaws.com` or the API
  (`….execute-api.ca-central-1.amazonaws.com`). Nothing else.
- **Application → Local Storage**: `CognitoIdentityServiceProvider.…` keys
  while signed in; none after Sign out. `ramen.resetNoticeSeen` (the value
  `1`, no personal data) only appears after a card reset.
- **Console**: no email address and no token (`eyJ…`) in any line.

## Known limits

- CloudFront's newer "standard logging v2" (CloudWatch delivery) is not
  checked; we never turn it on.
- The log search reads the last 30 days, which is all there is, since logs
  expire after 30 days.

## Check a QR code (M7.4)

`qr-verify` checks one token with a deployed stack's real key, the same way
the staff scan does (M9). It only reads: unlike a scan, it doesn't use up the
code. Read-only; it prints the result only, never the key
or the token.

```powershell
npm run qr-verify -w @ramen/infra -- dev $qr.token
```

`VALID` (exit code 0) or `REFUSED` with `EXPIRED`, `BAD_SIGNATURE` (changed,
or signed with another stage's key) or `MALFORMED` (exit code 1).
