# Project Rules: Restaurant Ordering Platform (MVP Demo)

**Status:** Active — single source of truth  
**Derived from:** `docs/workflows.md` (`Restaurant Ordering Platform MVP Workflows.md`, updated 27 Dec 2026)  
**Purpose:** Guide AI-assisted development in Google AI Studio from initial setup through demo completion, without creating unnecessary migration work for production.

> If anything in a prompt conflicts with this file, **this file wins**. If a requirement is missing from both this file and the workflows document, **ask the human before implementing.**

---

## 0. How to use this file with AI Studio

- Every prompt must reference the relevant section(s) here and in the workflows document.
- Build strictly in milestone order (Section 4). Do not start a milestone until the previous one meets its completion criteria.
- Treat “Out of scope” (2.2) and “Never do” (1.x) as hard walls, not suggestions.
- When a design choice is not covered, pick the simplest option that satisfies Section 2 and ask for confirmation only if it affects data shape or security.

---

## 1. Non-negotiable rules

### 1.1 Zero cost during demo
- **Never** require Cloud Functions, Cloud Storage, or any paid Firebase/third-party service during the demo.
- **Never** instruct the user to enable billing or upgrade to Blaze.
- **Never** introduce a feature whose only viable implementation needs a paid tier.

### 1.2 Architecture (locked)
- **One consolidated web app**, role-based routes: `/customer/:slug`, `/restaurant`, `/admin`.
- **Firestore** is the only database.
- **Firebase Authentication** is the only identity provider:
  - Customers: Google sign-in.
  - Owner, Staff, Admin: email + password.
- **No custom backend server. No Cloud Functions.** Clients read/write Firestore under Security Rules.
- **30-second polling** is the synchronization mechanism. Firestore realtime listeners are optional later and must not be required for the demo.
- **Firebase Hosting** serves the SPA and static menu images.

### 1.3 Data integrity
- **Never trust client-calculated totals** as the source of truth. Client computes; Security Rules validate as far as possible.
- Every order status change records `updatedBy`, `updatedAt`, and a reason where required.
- **Payment status is tracked separately** from order status.
- **Placed orders never change** when the menu changes (items are embedded/snapshotted at order time).
- All timestamps stored in **UTC**; displayed in **IST (Asia/Kolkata)**.

### 1.4 Security
- Every Firestore read/write must be checked by Security Rules.
- **Tenant isolation is mandatory**: a user belonging to Restaurant A must never read or write Restaurant B data.
- Role enforcement via **custom claims**: `role ∈ {customer, staff, owner, admin}` and `restaurantId` for staff/owner.
- Deactivated users are refused at rule level.
- Never embed service-account keys or Admin SDK credentials in the client. Any one-time admin script runs **locally**.

### 1.5 Order state machine
- Only transitions defined in Section 4 of the workflows document are allowed.
- `completed`, `rejected`, `cancelled`, `expired` are **final**.
- On Spark, **Expired is computed on read** when `now > expiresAt`. Security Rules **reject acceptance after `expiresAt`**. A persisted Expired transition is deferred to Blaze.
- `Accept`/`Reject` after expiry must be refused.

### 1.6 Query discipline
- All list queries must be **paginated**. Never fetch an unbounded collection.
- Apply limits to order history, menu lists, admin lists, and polling queries.
- Avoid queries that scan entire collections on every page load or every poll cycle.

### 1.7 Scope walls
- No payment gateway. COD / pay-at-pickup only.
- No email or SMS notifications.
- No push notifications (FCM) in the demo.
- No direct browser-to-storage uploads. Menu images are static Hosting assets or manually entered URLs.
- No in-app user creation from admin; use Firebase Console or a local script.

---

## 2. Technical & architectural constraints

### 2.1 Stack

| Layer | Choice | Note |
|---|---|---|
| Plan | Firebase Spark | No billing, no card |
| Database | Cloud Firestore | NoSQL; embed order items |
| Auth | Firebase Authentication | Google + email/password |
| Hosting | Firebase Hosting | SPA + static images |
| Sync | 30s polling | Reconnect refetch required |
| Expiry | Lazy on read | `now > expiresAt` |
| Realtime | Optional later | Never required for demo |

### 2.2 Explicitly out of scope for the demo

Cloud Functions · Cloud Storage · FCM · Firestore realtime listeners (required) · scheduled jobs · managed exports/backups · payment gateway · email/SMS · in-app admin user creation · multi-image uploads.

### 2.3 Data model (target shape)

**Collections**

- `restaurants/{restaurantId}`
  - `name`, `slug`, `phone`, `fssaiNumber`, `branding`, `location {lat, lng}`, `deliveryRadiusKm`, `deliveryFee`, `openingHours`, `isOpen`, `status ∈ {setup, active, deactivated}`, `deviceLastSeenAt`
  - Subcollections: `categories`, `menuItems`, `orders`, `customers`
- `restaurants/{restaurantId}/categories/{categoryId}`
  - `name`, `order`, `hidden`
- `restaurants/{restaurantId}/menuItems/{itemId}`
  - `name`, `categoryId`, `description`, `ingredients`, `price`, `imageUrl`, `sizes`, `addons`, `calories`, `visible`, `soldOut`
- `restaurants/{restaurantId}/orders/{orderId}`
  - `requestId`, `customerId`, `customerName`, `customerPhone`, `type ∈ {delivery, takeaway}`, `address`, `items[]` (embedded), `subtotal`, `deliveryFee`, `total`, `status`, `paymentStatus`, `expiresAt`, `extendedOnce`, `statusHistory[]`, `createdAt`, `updatedAt`, `updatedBy`
- `restaurants/{restaurantId}/customers/{uid}`
  - per-tenant profile, saved addresses, pointer to history
- `users/{uid}` (global profile)
  - `name`, `phone`, `email`

**Order item (embedded, denormalized):** `itemId`, `name`, `sizeLabel`, `addons[]`, `unitPrice`, `quantity`, `note`, `lineTotal`.

**Enums**
- Order status: `pending | accepted | ready | out_for_delivery | completed | rejected | cancelled | expired`
- Payment status: `due | collected | not_collected`

> Embed `items[]` inside the order. Never rely on live menu reads to render a placed order.

### 2.4 Security Rules — must enforce

- Public read of restaurant branding/menu by slug; **all writes require auth**.
- Tenant isolation: `request.auth.token.restaurantId == restaurantId` (matched against the subcollection path ID) for staff/owner operations.
- Role checks per Section 2.8 of the workflows document (Owner vs Staff).
- Status transitions valid per the lifecycle table; final states immutable.
- Accept/reject refused when `now > expiresAt`.
- Order creation validates: sum of `lineTotal == subtotal`; `subtotal + deliveryFee == total`; required fields present; `type` matches restaurant capability; `requestId` present.
- Staff cannot edit menu prices or delivery settings (owner only).
- Deactivated users refused.

---

## 3. Development guidelines

### 3.1 Prompting discipline
- Each prompt names the milestone and references the relevant sections of this file + workflows doc.
- Prefer small, verifiable prompts (one milestone slice at a time).
- Ask for a manual test plan alongside every build step.

### 3.2 Testing
- Every milestone lists **manual test steps** in its completion criteria.
- Security Rules must include **isolation tests** (cross-tenant read/write blocked) before sign-off.
- Test Google sign-in on a **real phone** and inside **Instagram’s in-app browser**.
- Verify a full end-to-end order after each milestone that touches the order flow.

### 3.3 Code organization
- One module for Firestore reads/writes, one for Security Rules, one for Auth.
- Shared enums for statuses and roles — no duplicated status strings.
- No dead code, no commented-out Cloud Function stubs left in the demo branch.

### 3.4 Anti-patterns (do not do)
- Adding Cloud Functions “just for this one thing.”
- Using `onSnapshot` everywhere when polling was chosen.
- Storing client-supplied totals without rule validation.
- Unbounded queries or missing pagination.
- Deeply nested subcollections that will be painful to migrate.
- Hard-coding a single restaurant ID in the client.

### 3.5 Regression discipline (mandatory)

- Every prompt that creates or changes functionality must include:
  - new test cases for the created/changed functionality
  - a full run of all existing test cases (regression), not only the new ones
- Maintain a persistent `docs/test-cases.md` with IDs (e.g. `TC-M0-01`), feature, steps, and expected result.
- A milestone cannot be marked complete if any existing test case fails.
- Test results must be reported as a table: ID, description, pass/fail, notes.
- If a previously passing case breaks, treat it as a blocker and fix before continuing.

#### Milestone-file pattern
Every milestone has a `docs/M<number>.md` containing niche specifications and that milestone's test cases. All milestone test cases are part of the regression run.

---

## 4. Milestones & completion criteria

### M0 — Firebase project + AI Studio scaffold
- [x] Firebase provisioned via AI Studio (Spark, no billing).
- [x] Firestore created; Auth providers enabled (Google, email/password).
- [x] Hosting configured; SPA boots at Hosting URL.
- [x] Routes scaffolded: `/`, `/customer/:slug`, `/restaurant`, `/admin`.
- [x] A test write from the client reaches Firestore.
- **Done when:** app loads at Hosting URL, Google sign-in succeeds, and a test document is written and read back.

### M1 — Data model + Security Rules foundation
- [x] Collections match Section 2.3.
- [x] Deny-by-default Security Rules deployed; allow rules for public menu read.
- [x] Local seed script creates one restaurant, categories, menu items.
- [x] Isolation tests: cross-tenant read and write blocked.
- **Done when:** seed data renders on `/customer/:slug`, and a second tenant cannot read the first tenant’s orders.
> **Progress (2026-12-28):** Verified complete — composite index (`restaurants`: `slug` ASC, `status` ASC) enabled, `scripts/seed-m1.mjs` ran twice idempotently (Tenant A `demo-restaurant`, Tenant B `other-restaurant`, hidden/sold-out items, orders/customer, `user-seed-inactive`), `scripts/verify-isolation-m1.mjs` passed 10/10, and browser checks passed on `https://gen-lang-client-0751534156.web.app`.

### M2 — Roles, custom claims, guard routing
- [x] Local admin script sets claims for one owner, one staff, one admin, one customer.
- [x] Client reads claims and routes each role to its interface.
- [x] Deactivated user refused at rules level.
- **Done when:** each role lands on the correct route and a deactivated user sees refusal.
> **Progress (2026-12-29):** Verified complete — `roles/firebaseauth.admin` key created, `scripts/set-claims-m2.mjs` ran twice idempotently, Hosting redeployed via GitHub Actions on `main`, and all M2 browser checks (`TC-M2-08`–`TC-M2-16`) plus M1 public menu regression spot-check passed on `https://gen-lang-client-0751534156.web.app`.

### M3 — Customer browsing + cart
- [x] Menu loads by slug without login; shows open/closed state and branding.
- [x] Sold-out items visible but not addable; hidden items absent.
- [x] Cart stored on device, separate per restaurant.
- [x] Cart and checkout re-check price/availability against Firestore.
- **Done when:** browse → add → edit → remove works; sold-out and price-change acknowledgements are enforced.
> **Progress (2026-12-30):** Complete — all M3 automated and manual test cases (`TC-M3-01`–`TC-M3-18`) verified **PASS** on `https://gen-lang-client-0751534156.web.app`.

### M4 — Checkout, auth, order creation
- [x] Google sign-in gate at checkout; cart preserved across sign-in.
- [x] First-time phone entry; delivery/takeaway limited to restaurant capability.
- [x] Address picker + client-side Haversine radius check.
- [x] Order created as `pending`; Security Rules validate totals, type, and `requestId`.
- [x] Double tap / retry with same `requestId` creates exactly one order.
- **Done when:** a valid order is created, an out-of-radius delivery is blocked, and a duplicate submit does not create two orders.
> **Progress (2026-12-30):** Complete — all M4 automated and manual test cases (`TC-M4-01`–`TC-M4-19`), Firestore Console checks, Rules Playground privilege-escalation denials, and M1/M2/hard-refresh regression spot-checks verified **PASS** on `https://gen-lang-client-0751534156.web.app`.

### M5 — Confirmation + tracking (polling)
- [x] Confirmation shows “Waiting for the restaurant to accept.”
- [x] Status page polls every 30s; refetch on reconnect.
- [x] Cancel available only while pending.
- [x] Rejected/expired/cancelled shows reason and call button.
- **Done when:** a restaurant status change is reflected on the customer page within one poll cycle; cancel and call button behave correctly.
> **Progress (2026-12-30):** Complete — `orders (customerId ASC, createdAt DESC)` composite index Enabled, Hosting redeployed on `main`, and all M5 automated and manual checks (`TC-M5-01`–`TC-M5-16`), Rules Playground denials/caps, Console sanity checks, and M1–M4 regression spot-checks verified **PASS** on `https://gen-lang-client-0751534156.web.app`.

### M6 — Restaurant dashboard + accept/reject + fulfilment/payment + availability/auto-pause *(consolidated from original M6, M7, M9)*
- [x] Pending orders at top with countdown.
- [x] New order alert with sound after user interaction.
- [x] Accept / Reject (reason) actions; staff `pending → cancelled` requires reason.
- [x] Concurrent actions: first write wins; loser sees current state.
- [x] Accept refused after `expiresAt`.
- [x] Delivery: `accepted → out_for_delivery → completed`.
- [x] Takeaway: `accepted → ready → completed`.
- [x] Cash `collected` / `not_collected` recorded at completion.
- [x] Cancel after acceptance requires a reason.
- [x] Online switch (owner/staff) + `deviceLastSeenAt` heartbeat (~60s; auto-pause at ~3 min hidden/offline).
- [x] Dashboard explains the pause reason; pause blocks new orders only; accepted/pending remain actionable.
- **Done when:** two dashboard sessions handle concurrent actions correctly, expired orders cannot be accepted, both order types complete with cash status, and simulated offline device triggers pause while pending orders stay actionable.
> **Progress (2026-12-31):** Complete — `orders (status ASC, createdAt DESC)` composite index Enabled, Hosting redeployed via GitHub Actions on `main`, seed refreshed, and all M6 automated and manual checks (`TC-M6-01`–`TC-M6-18`), Rules Playground security matrix, Firestore Console sanity checks, and M1–M5 regression spot-checks verified **PASS** on `https://gen-lang-client-0751534156.web.app`.

### M7 — Menu management *(original M8)*
- [x] Category CRUD (create, rename, reorder, hide).
- [x] Item CRUD with static image URL.
- [x] One-tap sold-out toggle.
- [x] Delete removes from menu but keeps order history intact.
- [x] Staff blocked from price edits by rules.
- **Done when:** owner edits menu, staff is blocked, and placed orders retain the original item data.
> **Progress (2027-01-01):** Complete — Hosting redeployed via GitHub Actions on `main`, seed refreshed, and all M7 automated and manual checks (`TC-M7-01`–`TC-M7-22`), Rules Playground security matrix, Firestore Console audit (`updatedAt`/`updatedBy`, soft-deleted shape, 3 indexes unchanged), and M1–M6 regression spot-checks verified **PASS** on `https://gen-lang-client-0751534156.web.app`.

### M8 — Item unavailable flow *(`docs/workflows.md` §2.5 — deferred from M6)*
- [ ] **Item unavailable** on Pending extends `expiresAt` by 10 minutes (`extendedOnce: true`, once per order).
- [ ] Record outcome: `replace`, `remove`, `cancel`, or `could not reach` (preserving original order snapshot and audit entry).
- [ ] Prompt staff to mark unavailable item sold out (reusing M7 `menuItems.soldOut` toggle).
- **Done when:** all four outcomes work with full audit trail and single-use deadline extension enforced by Security Rules.
> **Progress (2027-01-01):** Implemented — M8 rules (`pending` single-use `+10m` extend, `pending|accepted` item replace/remove with write-once `original*` snapshot, `statusHistory` tail equality, empty-items denial), `ItemUnavailableSheet`, customer diff/history views, and client-side 5-min same-cart duplicate warning deployed/ready; pending manual verification (`TC-M8-08`–`TC-M8-20`) on `https://gen-lang-client-0751534156.web.app`.

### M9 — Admin onboarding + support *(original M10)*
- [ ] Admin creates restaurant record (status `setup`), branding, settings, menu.
- [ ] Admin activates/deactivates restaurants.
- [ ] Admin cannot read customer data without an explicit logged action (demo-level note in UI).
- **Done when:** a full onboarding from `setup` to `active` runs, and deactivation blocks new orders.

### M10 — Edge cases + failure handling *(original M11)*
- [ ] Double tap, network retry, session expiry, sold-out mid-checkout, price change confirmation, ordering turned off mid-checkout.
- [ ] Offline restaurant shows warning; actions not queued.
- **Done when:** every row in Section 6 of the workflows document has been exercised at least once.

### M11 — Demo verification *(original M12 — zero-cost sign-off)*
- [ ] Firebase usage dashboard checked; Spark quotas healthy.
- [ ] No billing account attached; no paid features in code.
- [ ] README with setup and seed steps.
- [ ] Manual test script covering all workflows.
- **Done when:** an end-to-end demo runs cleanly on Spark with zero billing enabled.

---

## 5. Post-demo (Blaze migration checklist — not part of demo completion)

- [ ] Enable Blaze.
- [ ] Add Cloud Function for persisted expiry + full total/radius validation.
- [ ] Add Cloud Storage for direct image uploads.
- [ ] Add scheduled Firestore export + tested restore procedure.
- [ ] Move admin user creation in-app.
- [ ] Add Firestore realtime listeners where polling is now the bottleneck.
- [ ] Add FCM push notifications.
- [ ] Configure production email (SMTP) for password resets if needed.

---

## 5.1 Customer-facing design-system baseline

Adopted in Milestone M3 (`src/index.css`, `docs/M3.md`) and shared by the restaurant dashboard & history routes (`/restaurant`, `/restaurant/history` as of Milestone M6) for unified low-glare readability across customer and kitchen surfaces:
- **Palette:** Deep charcoal/forest-black surfaces (`#111612` canvas, `#18201A` panels, `#202A23` elevated cards, `#2A362E` hairline borders), lime-green primary accent (`#8CE070` / hover `#9AE67E`) with dark `#111612` text, crisp white/light-gray typography (`#F5F7F5` / `#B7C2BA` / `#87968B`).
- **Shapes & currency:** Soft rounded corners (`16px–24px`), pill CTAs/chips (`rounded-full`), tabular numerals, INR `₹` (`en-IN`) formatting only.
- **Responsiveness:** Local UI interactions respond in `<100ms` via optimistic/local state, CSS transitions, and `touch-action: manipulation`; async Firestore checks show non-blocking inline verifying states.
- **No mockup creep:** Never introduce search/AI badges, filters, ratings/stars, unrequested promo banners, bottom tab bars, or splash onboarding gates unless explicitly approved into a milestone.

---

## 5.2 Deferred backlog (docs only — do NOT implement until scheduled)

- **Offer banner:** Owner-toggled restaurant offer strip shown on the customer menu. Deferred to **M8 or later**. Requires a restaurant schema field, owner-write Security Rules, a restaurant dashboard toggle, seed update, and tests.
- **Full onboarding screen:** Deferred. The compact optional menu hero header (branding + one featured visible available item) is the only M3 adaptation.
- **Bottom tab bar:** Deferred until multiple customer destinations exist (post **M5/M7**).
- **Map tap-to-pin picker:** Interactive tap-to-pin map (e.g. Leaflet/OpenStreetMap or paid Maps) for selecting delivery coordinates. Deferred — M4 uses GPS (“Use my current location”) + manual `lat`/`lng` inputs with zero external map dependencies.

---

## 6. If stuck or ambiguous

1. Re-read Sections 1 and 2 — most conflicts are resolved there.
2. Choose the simplest option that keeps tenant isolation, valid transitions, and Spark-only constraints intact.
3. If the choice changes **data shape**, **Security Rules**, or **cost tier**, stop and ask the human.
4. Never silently add a paid dependency to work around a limitation.

---

**This file is the contract.** Every prompt, test, and review must reference it.
