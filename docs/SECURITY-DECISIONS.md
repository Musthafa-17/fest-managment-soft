# Security decisions and open items

This file records what was changed in the hardening pass, and — more importantly
— what was **deliberately not changed**, because it needs a product decision or
a runtime that cannot be verified from the repository alone.

---

## Applied in this pass

### Request handling order (`server.ts`)

Before: `express.json({ limit: "512kb" })` ran **before** the firewall, so a body
was parsed before any check, and the payload scanner rejected any query string
containing `../` or `$`-prefixed keys — including legitimate page URLs.

Now:

1. `firewallHeadersMiddleware` — security headers + CSP.
2. `firewallRequestGuard` — method allowlist, URI length, blocked probe paths,
   percent-decoding, rate limiting. **No body access.**
3. `express.json()` — body parsed only after the request passed step 2.
4. JSON error handler — malformed bodies get a 400 and a telemetry entry.
5. `firewallPayloadGuard` — XSS/SQLi/prototype-pollution signatures, `/api/*`
   only. Path traversal is checked against the **path**, and `../` inside a
   free-text body value is no longer rejected.

### Client IP resolution

`getClientIp()` used `x-forwarded-for[0]`, which the client controls, so the
per-IP rate limiter could be bypassed with a forged header. It now uses
`req.ip` (honours `trust proxy`).

### Rate limiting

Static assets (`*.js`, `*.css`, images, fonts, …) are exempt. A single school
NAT serving a whole campus was previously able to exhaust the 360 req/min web
bucket with ordinary page loads.

### Content-Security-Policy

`'unsafe-eval'` was removed (no first-party `eval`/`new Function`;
html2pdf/html2canvas/chart.js/xlsx/jsPDF do not need it). `cdnjs.cloudflare.com`
and `cdn.jsdelivr.net` **must stay** — the melad pages load html2canvas,
html2pdf, JSZip, chart.js and xlsx from them.

### Firestore rules

* `institutes/{id}/results/{resultId}`: public reads now require
  `existing().status == 'published'`. Public pages already query with
  `where('status','==','published')`, and `top-scorers.js` was updated to add
  that filter (it previously filtered client-side only, which does not satisfy
  the rule because rules are not filters).
* Leader sessions (`isMeladLeaderSession`) and institute admins keep full access.

### Telemetry honesty

`/api/security/events` now returns `scope: "process"` and `processStartedAt`, and
the Security Monitor shows that the counters are per-process (they reset on
deploy and are not shared between instances). They were never cluster-wide.

### Error messages

`handleFirestoreError()` used to throw `JSON.stringify({ authInfo: { email, uid } })`.
It now throws a `FirestoreOperationError` with a human-readable, PII-free
message, keeping the diagnostic details on the error object for the console
only. 58 call sites are unchanged.

### Configuration instead of literals

The bootstrap super admin is now `PRIMARY_ADMIN_EMAIL` (server),
`VITE_PRIMARY_ADMIN_EMAIL` (React) and `window.FMS_PRIMARY_ADMIN_EMAIL` (melad),
all defaulting to `festmanagementsoft@gmail.com`.
**`firestore.rules` still hard-codes the address** — rules cannot read
configuration, so rotating it is a coordinated rules + server + client release.

---

## Open items that need a decision

### 0. Judging appears to be non-functional against the deployed rules (HIGH)

`public/melad/js/judge-portal.js` authenticates with **no Firebase Auth session at
all**: it reads `?token=instId_judgeId_suffix`, then `institutes/{instId}/judges/{judgeId}`
(world-readable), and stores `standaloneJudgeId` in `sessionStorage`.

But every write it performs is gated on an authenticated admin:

* `results` — `allow create, update, delete: if isMeladInstituteAdmin(instituteId)`
* `markEntries` — `allow create, update: if ... isMeladInstituteAdmin() || isMeladLeaderSession()`

`judge-portal.js` writes marks with `runTransaction()` against
`institutes/{id}/results/result_<programId>` (line ~524). With the rules above,
those writes are **denied**, so a judge's save/submit silently fails. Check this
against production before the next festival — either judging has been failing
quietly, or the live rules differ from the repository.

Fixing it properly is the same work as item 1: give judges a real session
(`judgeSessions/{uid}` created from a valid judge id), add
`isMeladJudgeSession(instituteId)`, and grant that role scoped writes.

Until then, the judge portal's realtime results listener was narrowed to
`where("status", "==", "published")` so it at least does not spam permission
errors when the results rule denies drafts.

### 1. Participant documents are world-readable (HIGH)

`firestore.rules`, `institutes/{id}/programs/{programId}/participants`:

```
allow get: if isValidId(participantId);
allow list: if true;
```

These documents contain student names and chest numbers, so any anonymous user
who knows the project ID can enumerate them.

**Why it was not simply locked down:** the judge portal authenticates with
*nothing but a public document id in the URL*. `public/melad/pages/judge-portal.html`
reads `?token=instId_judgeId_suffix`, then `institutes/{instId}/judges/{judgeId}`
(public `get`), then the participants collection. Restricting participants to
`isMeladInstituteAdmin()` would break judging during a live festival, and there
is no Firebase Auth session to key on.

**Proposed fix (needs a maintenance window):**

1. Enable anonymous auth (or judge email link sign-in).
2. Add `institutes/{id}/judgeSessions/{uid}` mirroring `leaderSessions`, with
   `create` requiring a real `judges/{judgeId}` id in the payload.
3. Add `isMeladJudgeSession(instituteId)` to the rules and use it for
   `participants`.
4. Update `judge-portal.js` to sign in before reading participants.

Even after that, the judge URL token remains a bearer credential in a URL
(browser history, referrer, shared links). Longer term, judges should get
short-lived signed sessions rather than static doc ids.

### 2. Two frontends, one of them dead in production

`src/` (React) is unreachable in every deployment — `server.ts` redirects its
routes to `public/melad`, `firebase.json` only publishes `dist/melad`, and
`vercel.json` rewrites `/` to `/melad/index.html`. Roughly 40k lines, all the
typed `src/lib` layer and all unit tests live on the undeployed side.

Pick one and delete the other in a single, reviewable change. Until then every
bug fix is a coin flip. Deleting a frontend is a product decision, so it was not
done here.

### 3. Firebase SDK loaded twice, in two major versions

28 files under `public/melad/js` import
`https://www.gstatic.com/firebasejs/12.10.0/firebase-*.js`, while the React
edition uses npm `firebase@^13.4.0`. Consequences: doubled downloads if both
editions load, version skew, no SRI, and the melad edition cannot start if
`www.gstatic.com` is blocked — even though it ships a service worker that claims
offline support.

Bundling the melad modules (Vite already exists in the repo) or self-hosting one
SDK version fixes this. It was not done here because the deployed frontend
cannot be smoke-tested in this environment.

### 4. `xlsx@0.18.5` has known CVEs

CVE-2023-30533 (prototype pollution) and CVE-2024-22363 (ReDoS). The fix
(≥ 0.19.3) is **not published to npm** — it ships from `cdn.sheetjs.com` — so
upgrading means either vendoring that build or moving to `exceljs`. Used by
`src/pages/admin/StudentsPortalPage.jsx` (static import, ~429 kB chunk) and by
`public/melad/js/students.js` (CDN dynamic load).

### 5. Unbounded collection reads

83 `getDocs(collection(...))` calls without a `limit` in `public/melad/js`
(31 in `firebase.js` alone), plus `limit(500)` dumps in
`src/lib/festivalService.js`. Each page load costs O(collection) reads. Add
`limit()`/pagination per call site, keeping the indexes added in
`firestore.indexes.json` in sync.

### 6. Security telemetry is in-memory

`securityEvents`, `securityCounts`, `ipRateBuckets` and `cachedCerts` are module
scope. Acceptable for a single instance, wrong for anything scaled. Persisting
them (Firestore/Cloud Logging) or moving to a shared limiter is an
infrastructure decision.

### 7. Security rules are still only half-tested

`firestore.rules.test.ts` exports 14 adversarial cases and asserts nothing. Add
`@firebase/rules-unit-testing`, run the emulator in CI, and turn those cases into
real expectations. This is the highest-value test work left.

### 8. The melad edition is not type-checked or linted

`tsconfig.json` covers `server.ts` and `src/lib/**/*.ts` only; `npm run lint`
covers `firestore.rules` only. Adding ESLint to `public/melad/js` (41 modules,
~60k lines) would surface a large first-run backlog — best done file by file.

### 9. Repository history

`fest-management-soft.zip`, `melad-software--main-1.zip` and
`miladflow-master.zip` (~32 MB) were removed in this pass and `*.zip` added to
`.gitignore`, but they remain in history, so the clone stays ~47 MB. Purging
needs `git filter-repo`/BFG plus a coordinated force-push — a deliberate,
communicated operation, not something to do silently.

<a id="licensing"></a>
### 10. Licensing

The old README claimed "Fully licensed" but the repository has no `LICENSE`
file and `package.json` says `"private": true`. Someone who owns the product has
to choose a licence before this is distributed.
