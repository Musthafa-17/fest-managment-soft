# Fest Management Soft

Multi-institution festival management suite: public results hub, live standings,
stage schedules, judge mark entry, certificates, finance ledger and a platform
admin console.

---

## What runs where (read this first)

This repository contains **two frontends**. Only one of them is deployed.

| Path | Stack | Status |
| --- | --- | --- |
| `public/melad/` | Plain ES-module JS, served as static files | **Canonical / deployed** (`firebase.json` → `hosting.public: dist/melad`) |
| `src/` (React + Vite) | React 18, React Router, Vite | **Legacy** — only reachable at `/legacy-admin` and `/legacy-login`; `/`, `/results`, `/schedule`, `/live-display`, `/admin/*` are redirected to the melad pages by `server.ts` |

`server.ts` can serve either edition locally, but in production the melad pages
are what users see. See `docs/SECURITY-DECISIONS.md` for the open decision about
consolidating on one frontend — until that lands, **check which edition you are
editing before fixing a bug**.

Deployment targets (all three exist today, they are not equivalent):

* **Firebase Hosting** — `.github/workflows/firebase-hosting.yml`, serves
  `dist/melad` and deploys `firestore.rules`.
* **Vercel** — `vercel.json`, serves the melad pages.
* **Node/Express** — `server.ts`, additionally provides `/api/*`.

> ⚠️ `/api/*` only exists when the Express server is deployed. On Firebase
> Hosting and Vercel the SPA rewrites answer those paths with HTML, so the admin
> access-request email and the Security Monitor need `VITE_API_BASE_URL`
> (client) pointing at a Node deployment.

---

## Requirements

* Node **24.12+** recommended (the Firebase Auth dependency declares it);
  the Express server alone runs on Node **≥ 22.18**.
* A Firebase project with Firestore and Google sign-in enabled.

## Getting started

```bash
npm ci
cp .env.example .env        # fill in what you need; everything is optional
npm run dev                 # tsx server.ts on http://0.0.0.0:3000
```

`npm run dev` serves the melad edition from `public/melad`, mounts `/api/*` and
adds Vite middleware for the React edition in development.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server (`tsx server.ts`) |
| `npm start` | Production server (`node server.ts`, needs Node ≥ 22.18) |
| `npm run build` | Vite production build into `dist/` |
| `npm run preview` | Preview the built bundle |
| `npm test` | Unit tests (`node:test` via `tsx`) |
| `npm run typecheck` | `tsc --noEmit` over `server.ts` + `src/lib/**/*.ts` |
| `npm run lint` | Firestore security-rules lint |
| `npm run verify` | Lint + typecheck + test + build (same gates as CI) |

## Tests

Unit tests live next to the code they cover as `src/lib/*.test.ts` and run on the
built-in Node test runner:

```bash
npm test
```

`firestore.rules.test.ts` currently only exports the "Dirty Dozen" payload list;
it is not executed. Wiring it up requires `@firebase/rules-unit-testing` and a
Firestore emulator — tracked in `docs/SECURITY-DECISIONS.md`.

## Configuration

All variables are listed and explained in `.env.example`. The important ones:

| Variable | Scope | Effect |
| --- | --- | --- |
| `PRIMARY_ADMIN_EMAIL` | server | Bootstrap super admin (`firestore.rules` must be updated too) |
| `VITE_PRIMARY_ADMIN_EMAIL` | client build | Same address, baked into the bundle |
| `VITE_API_BASE_URL` | client build | Absolute origin of the Express API when the UI is static-hosted |
| `GEMINI_API_KEY` | server | Enables `/api/ai/*`; absent ⇒ 503 + Local Only mode |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `ADMIN_EMAIL_WEBHOOK_URL` | server | Admin access-request delivery |

The melad pages read the same two client settings from globals, so a static
deployment can override them without rebuilding:

```html
<script>
  window.FMS_PRIMARY_ADMIN_EMAIL = "festmanagementsoft@gmail.com";
  window.FMS_API_BASE_URL = "https://api.example.com";
</script>
```

Both default to the previous hard-coded behaviour when omitted.

## Repository layout

```
server.ts                  Express server: /api/*, firewall, static hosting
firestore.rules            Security rules (both data models, see below)
firestore.indexes.json     Composite indexes for the shipped queries
public/melad/              Deployed frontend (pages/, js/, css/, sw-app.js)
src/                       Legacy React frontend + typed lib layer (src/lib)
src/lib/*.test.ts          Unit tests
docs/                      Decisions, security spec & operational notes
```

Firestore holds **two parallel data models**: `festivals/{edition}/...` (used by
the React edition and documented in `docs/security_spec.md`) and
`institutes/{instituteId}/...` (used by the deployed melad edition). Rules cover
both; when you change one, check whether the other needs the same guard.

## Deployment

* **Firebase Hosting**: push to `main`. CI runs lint → typecheck → test → build,
  then deploys hosting **and** Firestore rules.
* **Vercel**: uses `vercel.json` (`npm run build`, output `dist`).
* **Node**: `npm ci --omit=dev && npm start` behind a TLS proxy; the server
  trusts one proxy hop, so keep `trust proxy` aligned with your platform.

## Licensing

`package.json` sets `"private": true` and this repository has **no LICENSE
file**. Add one before distributing the source; the previous README's "Fully
licensed" claim was not backed by a licence. See
`docs/SECURITY-DECISIONS.md#licensing`.
