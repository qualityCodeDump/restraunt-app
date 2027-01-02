# Restaurant Ordering Platform (MVP Demo)

Consolidated single-page React + Vite web application backed by **Firebase Spark** (Cloud Firestore + Firebase Authentication + Firebase Hosting). Governed by `docs/rules.md` and `docs/workflows.md`.

## Current Milestone: M8 — Item Unavailable Flow *(Implemented — pending manual verification, 2027-01-01)* · M7 *(Complete — 2027-01-01)*

- Provisioned Firebase project: `gen-lang-client-0751534156`
- Named Firestore database: `ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`
- Routes: `/` (overview + slug lookup + role shortcut), `/customer/:slug` (public dark menu + cart + signed-in latest-order strip), `/customer/:slug/checkout` (incl. 5-min same-device duplicate warning), `/customer/:slug/orders`, `/customer/:slug/orders/:orderId` (incl. extended-deadline notice, item-change diff & audit history), `/signin`, `/restaurant` (dark owner/staff dashboard + `ItemUnavailableSheet`), `/restaurant/menu` (owner CRUD + staff sold-out toggle), `/restaurant/history` (paginated order history + original vs. updated diff), `/admin`
- Sync architecture: **30-second polling** (no `onSnapshot` listeners used)
- Security rules: `firestore.rules` adds M8 single-use `pending -> pending` `+10m` deadline extension, `pending|accepted` item replace/remove with write-once `original*` snapshot & `statusHistory` tail equality, empty-items denial (`items.size() >= 1`), while preserving all M1–M7 rules unchanged.
- Milestone specifications & test cases: `docs/M0.md`–`docs/M7.md` *(Complete)*, `docs/M8.md` *(Implemented — pending manual verification)*

No Cloud Functions, Cloud Storage, FCM, external audio files, or billing-required features exist in M8.

---

## Documentation Layout (`docs/`)

All project Markdown files live under `docs/`:

| File | Purpose |
|---|---|
| `docs/README.md` | Setup, CI/CD pipeline guide, local seed instructions, and repo index (this file) |
| `docs/rules.md` | Project contract, constraints, and milestone roadmap |
| `docs/workflows.md` | Full MVP workflows, state machine, permissions, and decisions |
| `docs/M0.md` | Milestone M0 specifications, CI/CD contract, and verified test list |
| `docs/M1.md` | Milestone M1 data model, security rules, composite index, seed strategy, and test list |
| `docs/M2.md` | Milestone M2 custom claims, guard decision matrix, claims script guide, and test list |
| `docs/M3.md` | Milestone M3 cart contract, revalidation rules, dark UI baseline, deferred backlog, and test list |
| `docs/M4.md` | Milestone M4 checkout, idempotency, cap-10 rules validation, and test list |
| `docs/M5.md` | Milestone M5 30s polling, lazy expiry, cancel while pending, order history, and composite index fallback |
| `docs/M6.md` | Milestone M6 consolidated restaurant dashboard, Web Audio alerts, fulfilment/payment, presence heartbeat & index fallback |
| `docs/M7.md` | Milestone M7 menu management, owner CRUD, staff sold-out toggle, soft-delete invariant & hidden-category revalidation |
| `docs/M8.md` | Milestone M8 item unavailable flow, write-once `original*` audit, empty-items guard & client-side duplicate warning |
| `docs/test-cases.md` | Persistent regression test-case registry across all milestones |

---

## Run Locally

Requires Node `24` (pinned in `.nvmrc` to satisfy `firebase@13.5.1` engine requirements `>=24.12.0`).

```bash
npm ci --legacy-peer-deps
npm run dev
```

The dev server starts on `http://localhost:3000`.

To verify TypeScript types, Firestore Security Rules lint, and the production bundle:

```bash
npm run lint
npx eslint firestore.rules
npm run build
```

---

## M1 Local Setup: Composite Index, Seed Data & Isolation Verification

### 1. Composite index (`restaurants`: `slug` ASC, `status` ASC)

Defined in `firestore.indexes.json` and referenced in `firebase.json` under the named database entry. Deploy it once using either option:

**Option A — Firebase CLI (local):**
```bash
firebase deploy --only firestore:indexes
```

**Option B — 1-minute manual Firebase Console fallback:**
1. Open Firebase Console → **Build → Firestore Database** and select database **`ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`**.
2. Go to **Indexes → Composite → Add index**.
3. Collection ID: `restaurants`.
4. Field 1: `slug` (`Ascending`).
5. Field 2: `status` (`Ascending`).
6. Query scope: **Collection** → **Create** (wait ~1–2 minutes until **Enabled**).

*(Do **not** deploy Firestore rules or indexes from the Hosting-only GitHub Actions workflow.)*

### 2. Local idempotent seed script (`scripts/seed-m1.mjs`)

Uses Node 24 built-in `crypto` and `fetch` against the Firestore REST API (no `firebase-admin` dependency).

1. In Google Cloud Console for `gen-lang-client-0751534156`, create a **separate** local service account (do not reuse `github-hosting-deploy`) with role **`roles/datastore.user`** (*Cloud Datastore User*).
2. Download its JSON key **outside the repository** (never commit it).
3. Run:
   ```bash
   export GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/local-datastore-user-key.json"
   node scripts/seed-m1.mjs
   ```
   *(Safe to re-run — uses idempotent `PATCH` upserts.)*

This seeds two tenants into `ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`:
- **Tenant A** (`tenant-a`, slug `demo-restaurant`): active, 2 visible categories + 1 hidden category, 5 menu items (including 1 `soldOut: true` and 1 `visible: false`), 2 sample orders (`ord-seed-a1` 1-item takeaway, `ord-seed-a2` 2-item delivery reference shape — service account bypasses rules), 1 sample customer.
- **Tenant B** (`tenant-b`, slug `other-restaurant`): active, 1 visible category, 2 items, 1 sample order.
- **Inactive user fixture** (`users/user-seed-inactive`, `active: false`).

### 3. Verify isolation rules (`scripts/verify-isolation-m1.mjs`)

For fresh environments or after reseeding (verified 10/10 on 2026-12-28):

```bash
node scripts/verify-isolation-m1.mjs
```

Runs 10 unauthenticated REST checks confirming public reads succeed (`200`), while hidden categories/items, `orders`, `customers`, `users`, removed `healthcheck`, and unauthenticated writes are all denied (`403`).

---

## M2 Local Setup: Custom Claims Script & Browser Verification

1. **Create a separate Auth Admin service account** in Google Cloud Console for `gen-lang-client-0751534156` (do **not** reuse `github-hosting-deploy` or the M1 `roles/datastore.user` service account):
   - Role: **`roles/firebaseauth.admin`** (*Firebase Authentication Admin*).
   - Download its JSON key **outside the repository** (never commit it).
2. **Create test users** in **Firebase Console → Authentication → Users** (Email/Password for owner, staff, admin, deactivated, and missing-tenant owner). For the customer Google test user, sign in once via `/signin` with Google.
3. **Prepare local claims JSON** outside the repository by copying `scripts/claims-m2.sample.json` and replacing placeholder emails with your test users (seeded `demo-restaurant` ID is **`tenant-a`**).
4. **Run the zero-dependency claims script** (idempotent; verifies via `accounts:lookup` read-back):
   ```bash
   export GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/local-auth-admin-key.json"
   node scripts/set-claims-m2.mjs /absolute/path/to/claims-m2.json
   ```
5. **Browser verification:** Open `/signin`, test each role against `/`, `/customer/demo-restaurant`, `/restaurant`, and `/admin` per `docs/M2.md`, and use **Refresh token** after updating any claims. *(Verified complete 2026-12-29.)*

---

## M3 Local Testing Note: Refreshing `deviceLastSeenAt`

- Customer carts are saved in `localStorage` under `op_cart_v1:<restaurantId>` (no login required, isolated per restaurant).
- Because `scripts/seed-m1.mjs` sets `deviceLastSeenAt` to `now` once, `/customer/demo-restaurant` shows **Open now** immediately after seeding and transitions to **`paused_offline` ("Temporarily unavailable") after ~3 minutes**.
  - To test the **Open now → Cart verified** path, re-run `node scripts/seed-m1.mjs` (with your local `roles/datastore.user` key) and reload `/customer/demo-restaurant`.
  - To test the **blocked checkout** path, wait >3 minutes and open the cart drawer (cart remains editable and saved).

### Optional checkout debug logging (disabled by default)

To inspect the exact outgoing order payload and full Firestore error (`code`, `message`) on checkout failure, run in browser DevTools:

```js
localStorage.setItem('debug_checkout', '1');
```

Retry **Place order** and inspect the `[debug_checkout]` `console.error` entries. Turn it off afterward with `localStorage.removeItem('debug_checkout')`.

---

## M5 Local Setup: Composite Index (`orders`: `customerId` ASC, `createdAt` DESC)

Required for `/customer/:slug/orders` (order history) and the signed-in latest-order status strip on `/customer/:slug`. Defined in `firestore.indexes.json` alongside the existing `restaurants` index.

**Option A — Firebase CLI (local):**
```bash
firebase deploy --only firestore:indexes
```

**Option B — 1-minute manual Firebase Console fallback:**
1. Open Firebase Console → **Build → Firestore Database** and select database **`ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`**.
2. Go to **Indexes → Composite → Add index**.
3. Collection ID: **`orders`**.
4. Field 1: **`customerId`** (`Ascending`).
5. Field 2: **`createdAt`** (`Descending`).
6. Query scope: **Collection** → **Create** (wait ~1–2 minutes until **Enabled**).

*(Do **not** deploy Firestore rules or indexes from the Hosting-only GitHub Actions workflow.)*

---

## M6 Local Setup: Composite Index (`orders`: `status` ASC, `createdAt` DESC) & Heartbeat Caveat

Required for `/restaurant` active order queues and status-filtered `/restaurant/history` queries. Defined in `firestore.indexes.json` alongside both existing indexes.

**Option A — Firebase CLI (local):**
```bash
firebase deploy --only firestore:indexes
```

**Option B — 1-minute manual Firebase Console fallback:**
1. Open Firebase Console → **Build → Firestore Database** and select database **`ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`**.
2. Go to **Indexes → Composite → Add index**.
3. Collection ID: **`orders`**.
4. Field 1: **`status`** (`Ascending`).
5. Field 2: **`createdAt`** (`Descending`).
6. Query scope: **Collection** → **Create** (wait ~1–2 minutes until **Enabled**).

**Heartbeat-pause caveat:** The dashboard sends `deviceLastSeenAt` every ~60 seconds only while the tab is **visible and online**. If the tab stays hidden or offline for **>3 minutes**, auto-pause (`paused_offline`) kicks in and blocks new customer orders (existing pending/active orders remain actionable). Keep `/restaurant` visible on an always-on tablet or second screen during service.

---

## CI/CD — GitHub Actions → Firebase Hosting

```
Google AI Studio → GitHub (main branch) → GitHub Actions → Firebase Hosting
```

- **Workflow file:** `.github/workflows/deploy-hosting.yml`
- **Triggers:** `push` to `main` and manual `workflow_dispatch` (guarded by `if: github.ref == 'refs/heads/main'`).
- **Concurrency:** group `production` with `cancel-in-progress: false`.
- **Checks before deploy:** `npm ci --legacy-peer-deps` → `npm run lint` (`tsc --noEmit`) → `npx eslint firestore.rules` → `npm run build`.
- **Deployment scope:** Deploys **ONLY** Firebase Hosting (`dist/` to `channelId: live`, `projectId: gen-lang-client-0751534156`). Never deploys or modifies Firestore rules, indexes, data, or Auth.
- **Auth:** Repository secret `FIREBASE_SERVICE_ACCOUNT` (`github-hosting-deploy@gen-lang-client-0751534156.iam.gserviceaccount.com`).

### Triggering a manual deployment

1. Open **Actions → Deploy Firebase Hosting** on GitHub.
2. Click **Run workflow**, confirm branch is **`main`**, and click **Run workflow**.

### Rotating the `FIREBASE_SERVICE_ACCOUNT` secret

1. In GCP Console (`gen-lang-client-0751534156`) → **IAM & Admin → Service Accounts** → `github-hosting-deploy@...` → **Keys**.
2. Create a new JSON key *(never commit it)*.
3. Update GitHub repository secret **`FIREBASE_SERVICE_ACCOUNT`** with the new JSON contents.
4. Trigger a manual workflow run on `main` and verify success.
5. Delete the old key in GCP and remove the local JSON download.

---

## Key Root Configuration Files

| File | Purpose |
|---|---|
| `.github/workflows/deploy-hosting.yml` | GitHub Actions workflow deploying `dist/` to Firebase Hosting only |
| `.nvmrc` | Node version pin (`24`) used by local dev and CI |
| `package.json` / `package-lock.json` | Dependencies, scripts, and locked npm dependency tree |
| `firebase-applet-config.json` | Web SDK Firebase configuration (project + named database ID) |
| `firebase.json` / `.firebaserc` | Firebase Hosting SPA rewrite, rules & indexes mapping, CLI project ID |
| `firebase-blueprint.json` | M1 domain schema blueprint matching `docs/rules.md` §2.3 |
| `firestore.rules` | M8 security rules (M7 rules intact + single-use `pending` `+10m` extend, `pending|accepted` item replace/remove with write-once `original*`, tail history check) |
| `firestore.indexes.json` | Composite indexes (`restaurants`: `slug, status`; `orders`: `customerId, createdAt`; `orders`: `status, createdAt`) — unchanged in M8 |
| `eslint.config.mjs` | ESLint flat config for `firestore.rules` security linting |
| `scripts/seed-m1.mjs` | Zero-dependency local idempotent Firestore seed script |
| `scripts/verify-isolation-m1.mjs` | Unauthenticated REST isolation verification script |
| `scripts/set-claims-m2.mjs` | Zero-dependency local Identity Toolkit custom-claims script |
| `scripts/claims-m2.sample.json` | Sample JSON template for M2 custom claims (uses `tenant-a`) |
| `src/lib/models.ts` | Shared enums and TypeScript models |
| `src/lib/hours.ts` | IST opening hours & 3-minute offline auto-pause evaluator |
| `src/lib/orderStatus.ts` | Pure M5 lazy expiry, countdown, status labels, and cancel-reason helpers |
| `src/lib/restaurantOrders.ts` | Pure M6 restaurant transition matrix, queue grouping/sorting, and history filters |
| `src/lib/menuManagement.ts` | Pure M7 menu validators, safe `imageUrl` allowlist, reorder math & public item filtering |
| `src/lib/orderUnavailable.ts` | Pure M8 item-unavailable replace/remove, empty-order guard, `+10m` extend & write-once `original*` helpers |
| `src/lib/alertSound.ts` | Zero-asset Web Audio API repeating chime synthesizer for incoming orders |
| `src/lib/firestore.ts` | Bounded Firestore reads, idempotent create, transactional order transitions/extensions/item edits, presence & M7 menu CRUD |
| `src/lib/cart.ts` | Versioned device-local cart storage, merge/math helpers, and `revalidateCart` |
| `src/lib/roles.ts` | Role parsing, safe `?next=` sanitizer, and guard decision helper |
| `src/hooks/useAuth.ts` | Shared auth context reading ID token claims and own `users/{uid}.active` flag |
| `src/components/ItemOptionsModal.tsx` | Dark bottom-sheet option selector (required size pills, add-ons, note, stepper) |
| `src/components/CartDrawer.tsx` | Dark cart drawer with inline live revalidation & price acknowledgement |
| `src/components/ItemUnavailableSheet.tsx` | Dark inline restaurant panel for unavailable items, `+10m` extend, 4 outcomes & sold-out prompt |
