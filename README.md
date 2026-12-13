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

More docs: `docs/`.
