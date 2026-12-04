# Automotive Dealer Vantage Management — DMS Admin Panel

The Dealer Management System (DMS) for Automotive Dealer Vantage. It runs on its own subdomain
(for example `dms.<domain>`), separately from the public website (`automotive-dealer-vantage-website`).

- **Stack:** Next.js 16 (App Router), React 19 and TypeScript, with plain CSS (no UI framework).
- **Auth:** a signed, HTTP-only session cookie (JWT, HS256). Passwords are hashed with bcrypt.
- **Data:** goes through a `DataStore` interface with two implementations:
  - `DATA_STORE=local`: fake demo data in `.data/store.json`, for development only.
  - `DATA_STORE=firebase`: Cloud Firestore through the Firebase Admin SDK (server only). Production uses this.
- **Excel exports:** generated server-side with `exceljs`.

## Getting started

```bash
npm install
cp .env.example .env.local      # then set SESSION_SECRET (see the file for a generator)
npm run dev                     # http://localhost:3001
```

Set `SUPERADMIN_PASSWORD` (and optionally `SUPERADMIN_ID` / `SUPERADMIN_MOBILE`) in `.env.local`.
The Super Admin account is created from these values the first time someone logs in as Super Admin.

With `DATA_STORE=local`, demo dealers, branches and records are created in `.data/store.json` on first start.
The demo dealer/branch login IDs and password are written to `.data/DEMO_LOGINS.md`. The `.data/` folder is git-ignored; never commit it or share those passwords.
To start the demo data over, run `npm run reset-demo` and restart.

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server on port 3001 |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm run reset-demo` | Delete local demo data (re-created on next start) |

> The local JSON store is for development and demos only. Vercel's file system is read-only and not shared
> between instances, so production must use `DATA_STORE=firebase` once the Firebase adapter is connected.

## Connecting Firebase

1. **Create the database:** in Firebase Console, open **Firestore Database → Create database**. Choose location **asia-south1 (Mumbai)**, which cannot be changed later, and **production mode**.
2. **Lock down direct access:** set the Firestore **Rules** to deny all browser access. Only this server, using the service account, reads and writes data:
   ```
   rules_version = '2';
   service cloud.firestore { match /databases/{database}/documents { match /{document=**} { allow read, write: if false; } } }
   ```
3. **Download a key:** go to **Project settings → Service accounts → Generate new private key** and save the JSON file. Never commit it, and never share it in chat or email.
4. **Save the key and check the connection:** run `npm run firebase:env -- "<path to the .json>"`. This copies the key into `.env.local` and checks that Firestore can be reached.
5. **Switch to Firebase:** set `DATA_STORE=firebase` and restart. Log in as Super Admin with the `SUPERADMIN_*` values, then create the dealers and branches with their department passwords.

On Vercel, add `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` (the value written to `.env.local`) under Environment Variables.

The Firebase **web** config (`apiKey`, `appId` and so on) is not needed. Browsers never talk to Firebase directly.

## Environment variables

See `.env.example`.

- **Required:** `SESSION_SECRET` (32+ random characters) and `SUPERADMIN_PASSWORD`.
- **Firebase:** `DATA_STORE=firebase` plus `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`.
- **Optional:** `SESSION_HOURS` and `NEXT_PUBLIC_WEBSITE_URL`.
- **Reserved for later:** the `MAIL_*` variables.

On the website, set `NEXT_PUBLIC_DMS_LOGIN_URL` to this app's `/login` URL so the "DMS Login" button points here.

## Logins and roles

| Login type | Login ID | Department | Sees |
| --- | --- | --- | --- |
| **Super Admin** | `SUPERADMIN_ID` (default `SUPERADMIN`) | — | Every dealer and branch, plus admin setup |
| **Dealer** | Dealer code (e.g. `DEMO01`) | Sales / Service / Admin | All branches of that dealer |
| **Branch** | Branch code (e.g. `DEMO01-HQ`) | Sales / Service / Admin | Only that branch |

This is the same login flow as the client's original app. Super Admin creates each dealer and branch and sets a separate password for each department. The department chosen at login decides the modules:

| Module | Sales | Service | Admin | Super Admin |
| --- | :-: | :-: | :-: | :-: |
| Dashboard, Follow-up & Alerts, Support | ✓ | ✓ | ✓ | ✓ |
| Vehicle Master, Sold, Other Dealer Sale, Insurance | ✓ | | ✓ | ✓ |
| Warranty / FSC claims | | ✓ | ✓ | ✓ |
| Other claims *(Sales/Service see only their department's claims)* | ✓ | ✓ | ✓ | ✓ |
| Accident claims, TAT, Service Tracker, Motor & Chassis, Credit Bills | | ✓ | ✓ | ✓ |
| Claim email follow-up | ✓ | ✓ | ✓ | ✓ |
| Email settings (edit) | | | Dealer Admin | ✓ |
| Reports | Other claims + vehicles | ✓ | ✓ | ✓ |
| Dealers, branches, customer types, audit log | | | | ✓ |

The full matrix is in `src/lib/permissions.ts`.

**Only Super Admin can:**
- delete records (bulk delete with cascade);
- change claim core fields (invoice date, SAP RSO no., claim value);
- reset vehicle transfers;
- remove credit-bill payments;
- reply to and change the status of support tickets.

### How access is enforced

- `src/proxy.ts` sends anyone without a valid session to `/login`.
- Every page calls `requireUser` / `requireModule` / `requireSuperAdmin` (`src/server/auth/dal.ts`). Pages a role cannot open go to `/forbidden`.
- Every server action re-checks the permission and loads records through `getOwned`. A record outside the user's dealer or branch returns *not found*, never an error that reveals it exists.
- Branch users are always fixed to their own branch on create and update; Dealer users are fixed to their dealer.
- Excel exports (`/api/export/[key]`) use the same module check and scope as the on-screen list.
- Activity feeds and email history hide entries from modules the user cannot access.
- Failed logins are rate-limited per login ID. Every create, update, delete, export, login and password change is written to the audit log.

## Bulk Excel uploads

These are the same uploads as the client's app. Open them from the list pages ("Bulk upload" / "Import Excel") or at `/uploads/<key>`. Each upload page has a **Download template** button.

| Upload | Who | What happens |
| --- | --- | --- |
| `pdi` | Vehicle Master users | New STOCK vehicles. Existing chassis numbers in the dealer, and repeats in the file, are skipped. |
| `rto` | Vehicle Master users | Existing STOCK vehicles become SOLD and are added to Service Tracker (services 1-6). Already sold and other-dealer vehicles are skipped. |
| `warranty` | Super Admin | New claims. Any error, including a Ref No that already exists, saves nothing. |
| `fsc` | Super Admin | New claims, plus updates to existing ones matched by Ref No (the rejection value is kept). Any error saves nothing. |
| `accident` | Super Admin | New claims. Any error, including a Claim ID that already exists, saves nothing. |
| `service` | Service Tracker users | Vehicles are added (with services 1-6) or updated, matched by Frame No in the branch. |

Every upload has the same limits and behaviour:
- **Limits:** `.xlsx` files only, at most 5 MB and 2,000 rows.
- **Headings:** matched ignoring case, spaces and punctuation, and the client's alternative headings are accepted.
- **Dates:** accepted as Excel dates, `DD-MM-YYYY` or `YYYY-MM-DD`.
- **Results:** shown row by row as Added, Updated, Skipped or Failed, with the reason.
- **Audit:** each upload writes one audit-log entry.
- **Claim status:** worked out from the amounts, as in the client's code.

## Project structure

```
src/
  app/
    login, forgot-password      public auth pages
    (app)/                      logged-in area (sidebar shell)
      dashboard, alerts, account, reports, support
      admin/                    Super Admin: dealers, branches, customer types, audit log
      vehicles/                 PDI stock, RTO (marks SOLD + creates Service Tracker), transfer, insurance
      claims/[type]/            warranty | fsc  (HOS- / FSC- running numbers per branch)
      other-claims, accident-claims, tat, service-tracker, credit-bills, motor-chassis
      email-followups/          pending-claims composer, settings, history
      uploads/[key]/            bulk Excel uploads (PDI, RTO, Warranty, FSC, Accident, Service Tracker)
    api/export/[key]            Excel exports
    api/upload-template/[key]   blank upload templates
  components/                   AppShell, DataTable, EntityForm, FilterBar, ScopeSelects, ui
  lib/                          types, permissions, business rules, form + table definitions (shared client/server)
  server/
    auth/                       session, password, login/OTP actions, data-access layer
    store/                      DataStore interface, local JSON store, demo seed
    modules/                    per-module form sections, columns, list queries and server actions
```

## Still to do

- [ ] Test the Firestore adapter against the real project (needs the service-account key)
- [ ] Data migration from the existing system
- [ ] SMTP sending for claim follow-up emails (they are saved as *Queued* for now)
- [ ] SMS gateway for password-reset OTPs (the demo shows the OTP on screen)
- [ ] End existing sessions when a password is changed or reset
