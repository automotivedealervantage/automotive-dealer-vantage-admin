# Automotive Dealer Vantage Management — DMS Admin Panel

The Dealer Management System (DMS) for Automotive Dealer Vantage. It runs on its own subdomain
(for example `dms.<domain>`), separately from the public website (`automotive-dealer-vantage-website`).

- **Stack:** Next.js 16 (App Router), React 19 and TypeScript, with plain CSS (no UI framework).
- **Auth:** a signed, HTTP-only session cookie (JWT, HS256). Passwords are hashed with bcrypt.
- **Data:** goes through a `DataStore` interface.
  - Today it uses a **local JSON store** with demo data (`DATA_STORE=local`).
  - A Firebase (Firestore) adapter will be added once the credentials are available.
- **Excel exports:** generated server-side with `exceljs`.

## Getting started

```bash
npm install
cp .env.example .env.local      # then set SESSION_SECRET (see the file for a generator)
npm run dev                     # http://localhost:3001
```

On first start, demo data is created in `.data/store.json`. The demo login IDs and passwords are written to
`.data/DEMO_LOGINS.md`. The `.data/` folder is git-ignored; never commit it or share those passwords.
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

## Environment variables

See `.env.example`.

- **Required:** `SESSION_SECRET` (32+ random characters).
- **Optional:** `SESSION_HOURS` and `NEXT_PUBLIC_WEBSITE_URL`.
- **Reserved for later:** the `FIREBASE_*` and `MAIL_*` variables.

On the website, set `NEXT_PUBLIC_DMS_LOGIN_URL` to this app's `/login` URL so the "DMS Login" button points here.

## Logins and roles

| Login type | Login ID | Department | Sees |
| --- | --- | --- | --- |
| **Super Admin** | Super Admin username | — | Every dealer and branch, plus admin setup |
| **Dealer** | Dealer code (e.g. `DEMO01`) | Sales / Service / Admin | All branches of that dealer |
| **Branch** | Branch code (e.g. `DEMO01-HQ`) | Sales / Service / Admin | Only that branch |

Each dealer and branch has a separate password for each department. The department chosen at login decides the modules:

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
    api/export/[key]            Excel exports
  components/                   AppShell, DataTable, EntityForm, FilterBar, ScopeSelects, ui
  lib/                          types, permissions, business rules, form + table definitions (shared client/server)
  server/
    auth/                       session, password, login/OTP actions, data-access layer
    store/                      DataStore interface, local JSON store, demo seed
    modules/                    per-module form sections, columns, list queries and server actions
```

## Still to do

- [ ] Firebase / Firestore `DataStore` adapter and data migration from the existing system
- [ ] SMTP sending for claim follow-up emails (they are saved as *Queued* for now)
- [ ] SMS gateway for password-reset OTPs (the demo shows the OTP on screen)
- [ ] Bulk Excel import for PDI and RTO
- [ ] End existing sessions when a password is changed or reset
