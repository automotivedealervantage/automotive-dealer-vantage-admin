# Automotive Dealer Vantage Management: Super Admin panel

The **Super Admin** app of the DMS, deployed on its own subdomain (for example `admin.yourdomain.com`).
Dealers and branches log in on the main website (`automotive-dealer-vantage-website` repository). Both apps share the same Firestore data.

**What Super Admin does here:**
- creates dealers and their branches, with a separate password for each department (Sales, Service, Admin);
- changes or resets those passwords, activates, deactivates or deletes dealers and branches;
- sees and manages every module's data across all dealers and branches (vehicles, claims, TAT, service tracker, credit bills, motor & chassis, reports, exports);
- runs the Super Admin uploads (Warranty, FSC, Accident);
- manages customer types, answers support tickets and reads the audit log.

Only the Super Admin login is accepted here; Dealer and Branch logins are refused (and the website refuses Super Admin).
Each app has its own session cookie, token audience and `SESSION_SECRET`, so a session from one app never works in the other.

- **Stack:** Next.js 16 (App Router), React 19, TypeScript, plain CSS.
- **Auth:** signed HTTP-only session cookie (JWT, HS256); passwords hashed with bcrypt and stored in Firestore.
- **Data:** Cloud Firestore through the Firebase Admin SDK (server only). No demo or pre-built data.

> Shared core code (`src/lib`, `src/server`, `src/components`, the DMS pages) is the same as in the website repository.
> `src/lib/app.ts` sets `APP_KIND = "admin"` here. Change shared code in both repositories.

## Getting started

Requires Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local      # set SESSION_SECRET, SUPERADMIN_* and FIREBASE_*
npm run dev                     # http://localhost:3001
```

The Super Admin is created in Firestore from the `SUPERADMIN_*` values the first time someone logs in.
After that the password lives (hashed) in Firestore and is changed from **My Account**.

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server on port 3001 |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm run firebase:env -- "<key.json>"` | Copy a Firebase service-account key into `.env.local` and test the connection |

## Environment variables

See `.env.example`. Never commit `.env.local` or any key file.

| Variable | Needed | Purpose |
|---|---|---|
| `SESSION_SECRET` | Yes | 32+ random characters. **Different** from the website's. |
| `SESSION_HOURS` | No | Session length in hours (default 12). |
| `SUPERADMIN_ID` / `SUPERADMIN_PASSWORD` / `SUPERADMIN_MOBILE` | Yes | Creates the Super Admin on first login. |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | Yes | Service account (server only). Same project as the website. |
| `NEXT_PUBLIC_WEBSITE_URL` | No | Main website, for the "Back to website" link. |
| `SMS_PROVIDER`, `MAIL_*` | Later | SMS for OTP reset; SMTP for emails. |

Firestore rules must deny all browser access (the server uses the service account). They are in `firestore.rules`; deploy them with `firebase deploy --only firestore:rules --project <project-id>`:

```
rules_version = '2';
service cloud.firestore { match /databases/{database}/documents { match /{document=**} { allow read, write: if false; } } }
```

## How data is stored in Firestore

Both apps use the **same Firebase project**. All reads and writes go through the server (Firebase Admin SDK). Nothing is pre-loaded: Super Admin creates the dealers and branches, and the dealers and branches create their own records.

```
superAdmins/superadmin                       Super Admin profile (login ID, mobile, active)
credentials/{LOGIN_ID}                       one per login ID: role, account, bcrypt hashes
                                               SUPER_ADMIN -> passwordHash
                                               DEALER / BRANCH -> passwords.sales / service / admin
loginGuards/{ROLE:LOGIN_ID}                  failed-login counter and lockout
passwordResets/{id}                          OTP resets (used once SMS is connected)
auditLogs/{id}                               Super Admin activity
dealers/{dealerId}                           dealer profile (code, name, mobile, active)
  customerTypes|emailSettings|auditLogs|...  dealer-level records          id: {dealerId}_{key}
  branches/{branchId}                        branch profile                  id: {dealerId}_{key}
    vehicles/{id}                            branch records                  id: {branchId}_{key}
    claims, otherClaims, accidentClaims, tat, serviceVehicles, serviceEntries,
    serviceCalls, creditBills, motorChassis, supportTickets, vehicleAlerts, vehicleAlertEvents, emailLogs, auditLogs, ...
```

- **Login IDs are unique across all roles.** Creating a dealer or branch writes its profile and its `credentials` document in one transaction; deleting it removes both.
- **Record ids carry their parents** (`{dealerId}_{branchKey}_{recordKey}`), so any record can be opened directly by id. A branch's list reads only that branch's folder; a dealer's list reads the dealer and its branches; Super Admin reads everything.
- **The dealer and branch of a record never change** after it is created.
- `src/server/store/paths.ts` defines the layout; `src/server/store/firestore.ts` implements it.


## Creating logins

1. **Dealers → New dealer:** Dealer ID (2-30 letters, numbers or `-`), name, mobile, and at least one department password.
2. **Branches → New branch:** pick the dealer, then Branch ID, name, mobile and department passwords.
3. Give each dealer or branch its ID and department passwords. They log in on the main website.
4. To change a password, open the dealer or branch and type a new one (blank keeps the current one).
5. **Make Inactive** logs that dealer or branch out at once. **Delete** works only while it has no records.

## Deploy on Vercel (subdomain)

1. In Vercel, **Add New → Project** and import this repository (preset **Next.js**).
2. Add the environment variables above (its own `SESSION_SECRET`), then **Deploy**. `vercel.json` runs it in Mumbai (`bom1`).
3. Under **Settings → Domains**, add `admin.yourdomain.com` and create the CNAME record Vercel shows.
4. Open the subdomain, log in as Super Admin and create the dealers and branches.

The app sends `X-Robots-Tag: noindex` and `robots.txt` disallows everything.

## Project structure

```
src/
  app/
    login, forgot-password      Super Admin login
    page.tsx                    / -> /dashboard
    (app)/                      logged-in area (sidebar shell)
      admin/                      dealers, branches, customer types, audit log
      dashboard, vehicles, claims, other-claims, accident-claims, tat,
      service-tracker, credit-bills, motor-chassis, email-followups,
      reports, support, alerts, uploads, account
    api/export, api/upload-template, auth/signout
  components/                   AppShell, DataTable, EntityForm, FilterBar, ScopeSelects, ui
  lib/                          app.ts (APP_KIND), types, permissions, business rules
  server/
    auth/                       session, passwords, login, credentials registry
    store/                      Firestore store and folder layout (paths.ts)
    modules/                    per-module lists, forms and server actions (admin.actions.ts: dealer/branch logins)
```
