# Restaurant Ordering Platform (MVP Demo) — Milestone M0

Consolidated single-page React + Vite web application backed by **Firebase Spark** (Cloud Firestore + Firebase Authentication + Firebase Hosting). Governed by `rules.md`.

## Current Milestone: M0 — Scaffold Only

- Provisioned Firebase project: `gen-lang-client-0751534156`
- Named Firestore database: `ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`
- Routes scaffolded: `/`, `/customer/:slug`, `/restaurant`, `/admin`
- Sync architecture: **30-second polling** (no `onSnapshot` listeners used)
- Temporary verification rule: `firestore.rules` permits public single-document `get` and authenticated verified `create` on `healthcheck/{docId}` only. **Remove or tighten this rule in Milestone M1.**

No restaurant/menu data, order logic, Cloud Functions, Cloud Storage, FCM, or billing-required features exist in M0.

---

## Run Locally

```bash
npm install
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

## Deploy to Firebase Hosting

1. Install the Firebase CLI if needed:
   ```bash
   npm install -g firebase-tools
   ```
2. Sign in to Google:
   ```bash
   firebase login
   ```
3. Build the SPA into `dist/`:
   ```bash
   npm run build
   ```
4. Deploy Hosting (uses `.firebaserc` and `firebase.json` SPA rewrite):
   ```bash
   firebase deploy --only hosting
   ```
5. (Optional — rules are already deployed from AI Studio) Re-deploy Firestore rules manually if edited locally:
   ```bash
   firebase deploy --only firestore:rules
   ```

---

## Manual Firebase Console Steps (Required Before M0 Sign-Off)

1. **Confirm Spark plan (no billing attached)**
   - Open [Firebase Console](https://console.firebase.google.com/project/gen-lang-client-0751534156/usage).
   - Go to **Settings (gear icon) → Usage and billing**.
   - Confirm the project is on **Spark** (Free) and no billing account is linked.
2. **Verify Google Sign-In & enable Email/Password**
   - Go to **Build → Authentication → Sign-in method**.
   - Verify **Google** is **Enabled**. (Provisioned automatically by AI Studio.)
   - Click **Add new provider → Email/Password**, toggle **Enable**, and click **Save**.
     *(AI Studio does not auto-enable Email/Password; this is required for Owner, Staff, and Admin logins starting in M2.)*
3. **Check Authorized domains**
   - Go to **Build → Authentication → Settings → Authorized domains**.
   - Confirm `gen-lang-client-0751534156.firebaseapp.com`, `gen-lang-client-0751534156.web.app`, `localhost`, and your AI Studio dev domain are listed so popup sign-in succeeds everywhere.
4. **Verify end-to-end connection test**
   - Open the app URL (`/`).
   - Click **Test Firebase connection**.
   - Complete the Google sign-in popup.
   - Confirm the UI prints **Write and server read-back succeeded** with a `healthcheck/hc_...` document path and both UTC and IST (`Asia/Kolkata`) timestamps.
   - Optionally open **Build → Firestore Database → Data** (select database `ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`) to confirm the document exists under `healthcheck`.
5. **Confirm M0 Hosting URL**
   - After running `firebase deploy --only hosting`, open `https://gen-lang-client-0751534156.web.app` and verify `/`, `/customer/test-slug`, `/restaurant`, and `/admin` all load cleanly on direct refresh.

---

## Key Files

| File | Purpose |
|---|---|
| `rules.md` | Project contract and milestone checklist |
| `firebase-applet-config.json` | Web SDK Firebase configuration (project + named database ID) |
| `firebase.json` / `.firebaserc` | Firebase Hosting SPA rewrite & CLI project mapping |
| `firebase-blueprint.json` | Intermediate schema blueprint (temporary M0 `Healthcheck` only) |
| `firestore.rules` | Temporary M0 security rules (default-deny + `healthcheck` only) |
| `src/lib/firebase.ts` | Firebase App, Auth, and Firestore initialization |
| `src/lib/auth.ts` | Google sign-in/out and auth state subscription |
| `src/lib/firestore.ts` | Startup reachability check and M0 `healthcheck` write/read-back |
| `src/lib/firestoreErrors.ts` | Structured Firestore error wrapper |
| `tests/test-cases.md` | Persistent regression test-case registry |
