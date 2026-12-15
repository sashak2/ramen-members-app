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

## Staff mode and adding a staff member (M8)

Staff open the same app at **`/staff`** (e.g. `http://localhost:5173/staff`),
sign in with their own email code and choose the tablet's branch once.

In the demo, **the developer** adds staff (it needs the AWS admin login);
managers get a Staff page in the app in v2 (decision 17).

1. The person signs up in the app first (member page or `/staff`), with an
   email that is verified in SES (sandbox).
2. From the repo root:

   ```powershell
   aws login --profile ramen-admin
   $email = Read-Host "Staff email"
   npm run -s add-staff -w @ramen/infra -- dev $email Mika br1 br2
   ```

   `dev` or `prod`; a first name only (letters, at most 20); branch ids
   separated by spaces. It writes the `STAFF#<userId>` / `PROFILE` item, then
   adds the person to the `staff` group. Run it again to change the name or
   branches.

3. The person signs in again at `/staff` (a group change needs a new token).

**In the AWS console instead** (no checks, so type carefully): Cognito → the
user pool → Users → the person → copy `custom:userId`; DynamoDB → the
`…AppTable…` table → Explore table items → Create item (JSON view, "View
DynamoDB JSON" off):

```json
{
  "PK": "STAFF#<userId>",
  "SK": "PROFILE",
  "type": "STAFF",
  "userId": "<userId>",
  "displayName": "Mika",
  "branchIds": ["br1"],
  "createdAt": "2026-12-13T20:00:00.000Z",
  "updatedAt": "2026-12-13T20:00:00.000Z"
}
```

then Cognito → the user → Group memberships → Add user to group → `staff`.
A typo makes `GET /staff/me` answer 500 for that person; running `add-staff`
with the same values writes a correct item.

**Remove a staff member:** Cognito → the user → Group memberships → remove
from `staff`, and delete their `STAFF#…` item in DynamoDB. Their member
account and card stay; staff mode closes for them within an hour (next
token refresh).

## Scanning a member's code (M9)

At `/staff`, after choosing the tablet's branch, the scan screen turns the
camera on (the browser asks once; allow it). Hold the member's Card tab
15–25 cm in front of the camera: the app reads the code, checks it with the
API and shows the member's stamps and ready rewards (screen 5). **Add stamp**
(M10) adds today's stamp: one a day per member at all branches together, and
the scan stays usable for 15 minutes, so you can take the order first. If the
connection drops, **Try again** is safe: it sends the same stamp again and
can't add a second one. **Scan next member** turns the camera on again.
Using rewards comes in M11, Undo in M12.

- The camera only works on `https://` pages and on `localhost`, so test on a
  phone or tablet with the deployed address (e.g. `https://….cloudfront.net/staff`).
- Each code works **once** and for 60 seconds; the member's phone shows a new
  one every 30 seconds. "QR code already used" or "QR code expired": scan the
  code that is on their screen now.
- The camera turns off when the screen closes or the tablet sleeps. Pictures
  never leave the tablet; only the code's text and the tablet's branch are sent.
- "Camera is off": allow the camera for this site in the browser settings,
  then tap Try again. On Windows also check Settings → Privacy & security →
  Camera.

## Testing with DynamoDB Local (M10)

The tests in `api/test-db/` run against **DynamoDB Local**, AWS's own
DynamoDB engine for testing, on your computer (no AWS account, no cost).
They check what fakes can't: conditional writes and, from M10.3, the stamp
transaction. They are kept out of `npm test`, so the normal tests stay fast
and need no Java.

One-time setup on Windows (Java 21 + DynamoDB Local 3.x, no Docker):

```powershell
winget install --id Microsoft.OpenJDK.21 -e
# Download https://d1ni2b6xgvw0s0.cloudfront.net/v2.x/dynamodb_local_latest.zip
# (and its .sha256), check it, unzip to C:\tools\dynamodb-local
```

Each time, in a separate PowerShell window (leave it open; Ctrl+C stops it):

```powershell
cd C:\tools\dynamodb-local
java "-Djava.library.path=./DynamoDBLocal_lib" -jar DynamoDBLocal.jar -inMemory -port 8000
```

Then, in the repo:

```powershell
npm run test:db -w @ramen/api
```

`-inMemory` keeps nothing on disk: stopping it deletes every table. Each test
file makes its own tables with random names and deletes them afterwards. The
tests only talk to `localhost` / `127.0.0.1` (`DYNAMODB_ENDPOINT`, default
`http://localhost:8000`) with made-up keys, never to real AWS. In CI the same
tests run against AWS's `amazon/dynamodb-local` Docker image (a service
container in `ci.yml`).

More docs: `docs/`.
