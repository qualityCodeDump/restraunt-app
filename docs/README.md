# Restaurant Ordering Platform (MVP Demo) — Milestone M0

Consolidated single-page React + Vite web application backed by **Firebase Spark** (Cloud Firestore + Firebase Authentication + Firebase Hosting). Governed by `docs/rules.md`.

## Current Milestone: M0 — Scaffold & Hosting CI/CD

- Provisioned Firebase project: `gen-lang-client-0751534156`
- Named Firestore database: `ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`
- Routes scaffolded: `/`, `/customer/:slug`, `/restaurant`, `/admin`
- Sync architecture: **30-second polling** (no `onSnapshot` listeners used)
- Temporary verification rule: `firestore.rules` permits public single-document `get` and authenticated verified `create` on `healthcheck/{docId}` only. **Remove or tighten this rule in Milestone M1.**
- Milestone specification & full M0 test list: `docs/M0.md`

No restaurant/menu data, order logic, Cloud Functions, Cloud Storage, FCM, or billing-required features exist in M0.

---

## Documentation Layout (`docs/`)

All project Markdown files live under `docs/`:

| File | Purpose |
|---|---|
| `docs/README.md` | Setup, CI/CD pipeline guide, manual console checklist, and repo index (this file) |
| `docs/rules.md` | Project contract, constraints, and milestone roadmap |
| `docs/M0.md` | Milestone M0 niche specifications, CI/CD contract, and full M0 test case list |
| `docs/test-cases.md` | Persistent regression test-case registry across all milestones |
| `docs/workflows.md` | *(Not yet present in repo; add here when `Restaurant Ordering Platform MVP Workflows.md` is committed)* |

When referencing documentation from prompts, PRs, or code comments, always use `docs/<file>.md` paths.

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

## CI/CD — GitHub Actions → Firebase Hosting

Production Hosting deployments run via **GitHub Actions** with no dependency on any developer's local machine:

```
Google AI Studio → GitHub (main branch) → GitHub Actions → Firebase Hosting
```

- **Workflow file:** `.github/workflows/deploy-hosting.yml`
- **Triggers:** `push` to `main` and manual `workflow_dispatch` (enforced via `if: github.ref == 'refs/heads/main'` so non-`main` refs never deploy).
- **Concurrency:** group `production` with `cancel-in-progress: false` (concurrent runs queue instead of cancelling or overwriting each other).
- **Checks before deploy:** `npm ci --legacy-peer-deps` → `npm run lint` (`tsc --noEmit`) → `npx eslint firestore.rules` → `npm run build`. Any failure stops the job before deployment.
- **Deployment scope:** Uses `FirebaseExtended/action-hosting-deploy@v0` with `channelId: live` and `projectId: gen-lang-client-0751534156`. Deploys **ONLY** Firebase Hosting (`dist/`). It never modifies or deploys Firestore rules, Firestore data, or Firebase Authentication.
- **Auth:** Uses repository secret `FIREBASE_SERVICE_ACCOUNT` containing the JSON key for dedicated service account `github-hosting-deploy@gen-lang-client-0751534156.iam.gserviceaccount.com` (roles: `Firebase Hosting Admin`, `Service Usage Consumer`, `API Keys Viewer` — no Auth Admin, no Blaze required).

### Triggering a manual deployment

1. Open the repository on GitHub.
2. Go to **Actions → Deploy Firebase Hosting**.
3. Click **Run workflow**.
4. Confirm branch is **`main`** (runs from other branches are skipped).
5. Click **Run workflow** and wait for all steps to complete.

### Rotating the `FIREBASE_SERVICE_ACCOUNT` secret

1. In Google Cloud Console for project `gen-lang-client-0751534156`, open **IAM & Admin → Service Accounts**.
2. Select `github-hosting-deploy@gen-lang-client-0751534156.iam.gserviceaccount.com` → **Keys**.
3. Click **Add key → Create new key → JSON** and download the key file. *(Never commit this file to git.)*
4. On GitHub, open **Settings → Secrets and variables → Actions → Repository secrets**.
5. Edit `FIREBASE_SERVICE_ACCOUNT`, paste the full contents of the new JSON key, and save.
6. Trigger a manual workflow run from `main` and confirm deployment succeeds.
7. Return to GCP **Service Accounts → Keys**, **delete the old key**, and delete the downloaded JSON file from your computer.

---

## Manual Firebase Console Checklist (M0 Sign-Off)

1. **Confirm Spark plan (no billing attached)** — Confirmed on **Spark** (Free) with no billing account linked for `gen-lang-client-0751534156`.
2. **Verify Google Sign-In & enable Email/Password**
   - Go to **Build → Authentication → Sign-in method**.
   - Verify **Google** is **Enabled**.
   - Enable **Email/Password** and click **Save** (required for Owner, Staff, and Admin logins starting in M2).
3. **Check Authorized domains**
   - Go to **Build → Authentication → Settings → Authorized domains**.
   - Confirm `gen-lang-client-0751534156.firebaseapp.com`, `gen-lang-client-0751534156.web.app`, `localhost`, and your AI Studio dev domain are listed.
4. **Verify end-to-end connection test**
   - Open `/` on the production Hosting URL (or preview URL).
   - Click **Test Firebase connection**, complete Google sign-in, and confirm **Write and server read-back succeeded** with UTC and IST (`Asia/Kolkata`) timestamps.
5. **Confirm Hosting deployment & SPA routing (`TC-M0-10`)**
   - Follow the verification steps in `docs/test-cases.md` under `TC-M0-10` on `https://gen-lang-client-0751534156.web.app` (including direct page refresh on `/`, `/customer/anything`, `/restaurant`, and `/admin`).

---

## Key Root Configuration Files

| File | Purpose |
|---|---|
| `.github/workflows/deploy-hosting.yml` | GitHub Actions workflow deploying `dist/` to Firebase Hosting only |
| `.nvmrc` | Node version pin (`24`) used by local dev and CI |
| `package.json` / `package-lock.json` | Dependencies, scripts, and locked npm dependency tree for `npm ci` |
| `firebase-applet-config.json` | Web SDK Firebase configuration (project + named database ID) |
| `firebase.json` / `.firebaserc` | Firebase Hosting SPA rewrite & CLI project mapping |
| `firebase-blueprint.json` | Intermediate schema blueprint (temporary M0 `Healthcheck` only) |
| `firestore.rules` | Temporary M0 security rules (default-deny + `healthcheck` only) |
| `eslint.config.mjs` | ESLint flat config for `firestore.rules` security linting |
| `src/lib/firebase.ts` | Firebase App, Auth, and Firestore initialization |
| `src/lib/auth.ts` | Google sign-in/out and auth state subscription |
| `src/lib/firestore.ts` | Startup reachability check and M0 `healthcheck` write/read-back |
| `src/lib/firestoreErrors.ts` | Structured Firestore error wrapper |
