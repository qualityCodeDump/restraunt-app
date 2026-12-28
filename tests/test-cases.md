# Test Cases Registry — Restaurant Ordering Platform (MVP Demo)

Persistent test-case registry required by `rules.md` Section 3.5. Every milestone adds new test cases and re-runs all previous cases as regression.

---

## Milestone M0 — Firebase project + AI Studio scaffold

| ID | Feature | Steps | Expected Result |
|---|---|---|---|
| `TC-M0-01` | Zero-cost Spark architecture (no paid services) | Inspect `package.json`, `firebase.json`, and `src/` for Cloud Functions, Cloud Storage SDK usage, FCM, or custom backend server routes. | No `firebase-functions`, no `firebase/storage` or `firebase/messaging` imports, no custom backend server started in `package.json`. |
| `TC-M0-02` | Temporary Firestore rules & ESLint check | Inspect `firestore.rules` for default-deny catch-all, temporary M0 warning comment, `healthcheck/{docId}` public `get` + verified authenticated `create`, `list`/`update`/`delete` denied. Run `npx eslint firestore.rules`. | Exit code 0 with zero ESLint errors/warnings. Rules deployed cleanly via `DeployRules`. |
| `TC-M0-03` | No `onSnapshot` & no hard-coded restaurant ID | Search `src/` for `onSnapshot`, `restaurantId`, and any hardcoded restaurant identifier. | Zero matches for `onSnapshot`. Zero hardcoded restaurant IDs. |
| `TC-M0-04` | Firebase client SDK config & named database | Inspect `src/lib/firebase.ts` and `firebase-applet-config.json`. | `getFirestore(app, firebaseConfig.firestoreDatabaseId)` passes explicit named DB ID (`ai-studio-restaurantorderi-032b5ea4-693b-427f-9cab-7f2c6b64281d`). |
| `TC-M0-05` | Hosting SPA rewrite & CLI project config | Inspect `firebase.json` and `.firebaserc`. | `hosting.public` is `dist`, rewrite maps `**` to `/index.html`, default project matches `gen-lang-client-0751534156`. |
| `TC-M0-06` | TypeScript lint & production build | Run `npm run lint` and `npm run build` (`compile_applet` + `lint_applet`). | Both succeed with zero errors and output `dist/index.html`. |
| `TC-M0-07` | SPA routes wired in router | Inspect `src/App.tsx` and open `/`, `/customer/any-slug`, `/restaurant`, `/admin` (including direct page reload). | All four routes resolve to their intended placeholder screens with no 404. `/customer/:slug` displays the dynamic `:slug` value. |
| `TC-M0-08` | Landing page “Test Firebase connection” (Google sign-in + write + read-back) | Open `/` in a browser, click **Test Firebase connection**, complete Google sign-in popup. | User signs in, one non-PII doc is created at `healthcheck/hc_<uid>_<ts>`, read back via `getDocFromServer`, and displayed with UTC and IST (`Asia/Kolkata`) timestamps. |
| `TC-M0-09` | Auth providers & billing (Firebase Console manual) | In Firebase Console check **Usage and billing** and **Authentication → Sign-in method**. | Plan is **Spark** with no billing account attached. **Google** and **Email/Password** are both enabled. Authorized domains include Hosting and dev URLs. |
| `TC-M0-10` | Deployed Firebase Hosting URL check (manual) | Run `firebase deploy --only hosting` and open `https://gen-lang-client-0751534156.web.app`. Test `/`, `/customer/test-slug`, `/restaurant`, `/admin`, and the connection test button. | App loads cleanly at the Hosting URL, SPA routes work on refresh, and the connection test succeeds. |
