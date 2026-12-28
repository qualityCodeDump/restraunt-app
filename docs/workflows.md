# Restaurant Ordering Platform: MVP Workflows

Draft for approval · Based on Product Requirements v1.0 and later technical decisions · 27 December 2026

**How to read this:** items marked **\[P\]** are proposals that the requirements do not confirm. Unmarked items come from the requirements. Codes such as **D1** point to open decisions in the last section.

**Architecture baseline for the demo:** Firebase Spark plan only. Firestore is the database, Firebase Authentication handles sign-in, and Firebase Hosting serves the consolidated web app. No Cloud Functions or Cloud Storage are used during the demo. Order expiry is computed lazily on read; a scheduled Cloud Function is added only when moving to Blaze.

## 1. Customer workflow

### 1.1 Entry and browsing

1. Customer opens the restaurant’s own link. The link alone determines which restaurant’s data is shown.
2. The menu loads without login, showing branding, open or closed state, categories and items. **\[P\]** It also shows the restaurant’s phone number and food licence (FSSAI) number.
3. Customer views image, description, ingredients, price and calories (only if entered).
4. Sold-out items stay visible but cannot be added **\[P\]**. Hidden items do not appear.

| Restaurant state | What the customer can do |
| --- | --- |
| Switch on, within opening hours, restaurant device connected | Browse and order |
| Outside opening hours | Browse; checkout is blocked and the next opening time is shown |
| Switch off, or no restaurant device connected | Browse and see an unavailable message; checkout is blocked |
| Account deactivated | See a neutral “not taking orders” page **\[P\]** |

### 1.2 Item selection and cart

1. Customer chooses a size (required where sizes exist), add-ons, quantity and an optional short note.
2. Item goes into the cart, which is kept on the device without login **\[P\]** and is separate for each restaurant.
3. Customer can edit quantity, change options or remove items.
4. On opening the cart and again at checkout, the app rechecks availability and prices against Firestore. Changes are shown and must be acknowledged. Security Rules enforce order invariants.

### 1.3 Checkout, authentication and COD order

1. Customer taps Checkout.
2. If not signed in: tap Continue with Google (Firebase Authentication). Inside Instagram or another in-app browser, first ask the customer to open the link in Chrome or Safari, and carry the cart across. The cart is preserved. A returning customer with a valid session skips this step.
3. Customer confirms the name from Google and enters a phone number (first time; the number is not verified) and chooses delivery or takeaway, limited to what the restaurant offers.
4. **Delivery:** customer picks a saved address or adds one: flat or house, street, landmark and a map location (current location or a pin) **\[P\]**. The app calculates the straight-line (Haversine) distance and checks it against the radius (**D4**). Full server-side radius enforcement is deferred to Blaze.
5. **Outside the radius:** delivery is blocked with a clear message. Takeaway is offered if enabled.
6. Summary shows items, subtotal, delivery fee, total, “Cash on Delivery” (“Pay at pickup” for takeaway) and the cancellation rule.
7. Customer taps **Place order** once. The button locks while sending.
8. The app and Firestore Security Rules check session, ordering state, item shape, tenant, role and basic order invariants, then create the order as **Pending**. The total is recalculated and validated as far as Security Rules allow; the phone’s figure is never trusted as the source of truth. Full server-side price and radius enforcement is deferred to a Cloud Function on Blaze.

### 1.4 Confirmation and tracking

1. Confirmation screen shows order number, summary and “Waiting for the restaurant to accept”. It must not say the order is confirmed yet **\[P\]**.
2. The status page updates by polling every 30 seconds; live listeners are optional later.
3. **Cancel** is available only while Pending.
4. If rejected, expired or cancelled, the page shows what happened and a button to call the restaurant. No email or SMS is sent, so a returning customer sees the latest order’s status at the top of the menu.
5. Order history lists this restaurant’s orders only. **\[P\]** “Reorder” is left for later.

### 1.5 Customer errors

| Situation | Behaviour |
| --- | --- |
| Google sign-in cancelled or blocked | Keep the cart; offer retry or open in Chrome or Safari; show the restaurant’s phone |
| Item sold out during checkout | Highlight it; customer removes or changes it before ordering |
| Price changed | Show old and new total; require confirmation |
| Ordering turned off during checkout | Block the order, keep the cart, show the message |
| Location permission denied, including inside Instagram’s browser | Let the customer place a pin or search for the address **\[P\]** |
| Network fails while placing | Say the result is being checked, then retry with the same request ID so only one order can exist |
| Session expires | Verify again; cart is preserved |

## 2. Restaurant workflow

### 2.1 Login and shift start

1. Owner or Staff opens the restaurant app and signs in with their own **email and password** in Firebase Authentication. Deactivated users are refused.
2. **\[P\]** Staff tap **Start receiving orders**, which enables sound and plays a test alert. Browsers generally block sound until the user interacts with the page.
3. **\[P\]** The device stays plugged in, with the app open and the screen awake.

### 2.2 Dashboard

- Pending orders sit at the top with a countdown.
- Active orders are grouped by status.
- The online ordering switch and connection status are always visible.
- History is one tap away.

### 2.3 Incoming order

1. A new order appears, highlighted, with a repeating sound until someone accepts or rejects it, or it expires.
2. Staff open it: customer name and phone, delivery address or takeaway, items, options, notes, total.
3. **Accept**, or **Reject** with a reason **\[P\]**.
4. If two people act at once, the first action wins and the other sees the current state.

### 2.4 Fulfilment

| Order type | Staff taps after accepting | Customer sees |
| --- | --- | --- |
| Delivery | Out for delivery, then Delivered | Preparing, On the way, Delivered |
| Takeaway | Ready, then Picked up | Preparing, Ready, Completed |

- **\[P\]** Accepted and Preparing are one state, which saves a tap.
- When completing, staff record **Cash collected** or **Not collected**.
- Cancelling after acceptance requires a reason.

### 2.5 Unavailable item in an order

1. Staff open the order and tap **Item unavailable**. On a Pending order this extends the deadline by 10 minutes, once per order, so there is time to call.
2. Staff phone the customer.
3. Staff record the outcome: **replace**, **remove** (**D8**), **cancel**, or **could not reach**.
4. For a change, the app shows the new total, which staff read to the customer before saving. The original order, who recorded the change and when are all kept.
5. **\[P\]** If the customer cannot be reached, staff cancel with a reason. Nothing is substituted.
6. Staff are prompted to mark the item sold out.

### 2.6 Availability

- New orders are allowed only when the switch is on, the time is within opening hours **and** a restaurant device is connected.
- The Owner sets daily opening hours. **\[P\]** Support closed days and hours past midnight, in India time. Turning the switch on does not override closed hours.
- Ordering pauses automatically when no restaurant device has been connected for about 3 minutes **\[P\]**, and resumes when one reconnects **\[P\]**. On Spark this is derived from the restaurant device’s last-seen timestamp; full server-side enforcement is deferred to Blaze. The dashboard explains why it paused.
- A pause blocks new orders only. Accepted orders continue, and Pending orders stay actionable with their countdown **\[P\]**.

### 2.7 Menu management

1. Manage categories: create, rename, reorder, hide.
2. Add or edit an item: name, category, description, ingredients, price, image, sizes, add-ons, optional calories, visibility.
3. Mark sold out or available in one tap.
4. Delete removes the item from the menu but keeps it in past orders.
5. Changes apply to new carts and checkouts. Placed orders never change when the menu does.

**Demo limitation:** menu images are referenced by URL and served as static assets from Firebase Hosting, or entered manually. Direct browser uploads to Cloud Storage are deferred to the Blaze plan.

### 2.8 Permissions

| Action | Owner | Staff |
| --- | --- | --- |
| Handle orders, view history | Yes | Yes |
| Switch ordering on or off | Yes | Yes |
| Mark items sold out | Yes | Yes **\[P\]** |
| Edit menu and prices | Yes | No **\[P\]** |
| Delivery settings | Yes | No **\[P\]** |
| Add or remove staff | Yes | No **\[P\]** |
| Export data | Yes | No **\[P\]** |

Permissions are enforced by Firestore Security Rules; Staff use the same interface with fewer allowed actions.

## 3. Platform administration workflow

### 3.1 Onboarding

1. Admin signs in with a stronger method, including a second factor **\[P\]**.
2. Creates the restaurant, which gets a unique tenant ID and ordering link, in **Setup** state.
3. Adds branding, contact details, location, opening hours, delivery and takeaway settings, radius and fee.
4. Uploads the initial menu.
5. Creates the Owner account in Firebase Authentication. For the Spark demo, this is done in the Firebase Console or by a one-time local admin script; in-app user creation and custom-claim assignment are deferred until a server/Cloud Function is available.
6. Contract, setup fee and subscription are recorded in Excel, outside the app.
7. **\[P\]** Runs a test order with the Owner on their real device.
8. Activates the restaurant.

### 3.2 Ongoing support

- Edit settings, reset Owner access, activate or deactivate.
- **Subscriptions are tracked in Excel; the app only activates or deactivates restaurants**.
- **\[P\]** Any admin access to a restaurant’s customer data is logged.

### 3.3 Termination

| Stage | What happens |
| --- | --- |
| Ending | New orders are disabled. Open orders are finished or cancelled with a reason |
| Grace period | Records are preserved; the Owner can sign in and export orders, customers and menu |
| Closed | Data is deleted or anonymised under the agreed policy and law (**D9**) |

**\[P\]** A late subscription payment should trigger reminders and a warning period, never a sudden shutdown during service (**D10**).

## 4. Order lifecycle

Order status and payment status are tracked separately. Every change records who made it and when. Only an authorized Firestore write under Security Rules can change a status. On Spark, **Expired** may be derived on read until a scheduled Cloud Function is added on Blaze.

![Diagram: Every order ends completed, rejected, expired or cancelled (order lifecycle and payment status)](images/chart-577cffc33ca91428.png)

+ After acceptance
  + Accepted
  + Ready
  + Out for delivery
+ Pending
+ Rejected
+ Expired
+ Cancelled
+ Completed
+ handed over
+ Payment is tracked separately
+ Due
+ Collected
+ Not collected
+ Pending → Rejected: staff rejects
+ Pending → Expired: deadline passes
+ Pending → Cancelled: cancelled before acceptance
+ Pending → Accepted: staff accepts
+ Accepted → Ready: takeaway
+ Accepted → Out for delivery: delivery
+ After acceptance → Cancelled: reason
+ Ready → Completed
+ Out for delivery → Completed
+ Due → Collected
+ Due → Not collected

| From | To | Who | Condition |
| --- | --- | --- | --- |
| New | Pending | Customer | All app and Security Rules checks pass |
| Pending | Accepted | Owner or Staff | Before expiry |
| Pending | Rejected | Owner or Staff | Reason **\[P\]** |
| Pending | Cancelled | Customer, or Staff after an item call | Not yet accepted |
| Pending | Expired | System / read-time evaluation | 10 minutes without acceptance, or 20 if extended for an item call. On Spark, past-deadline Pending orders are treated as Expired on read; Security Rules reject acceptance after the deadline. Persisted transition is deferred to Blaze. |
| Accepted | Ready | Owner or Staff | Takeaway |
| Accepted | Out for delivery | Owner or Staff | Delivery |
| Ready or Out for delivery | Completed | Owner or Staff | Record cash outcome |
| Accepted, Ready or Out for delivery | Cancelled | Owner or Staff | Reason required |

Completed, Rejected, Cancelled and Expired are final. A refused delivery or uncollected takeaway is **Cancelled**, with payment **Not collected**.

On the Spark demo, “Expired” is a computed state when `now > expiresAt`. The UI must show Expired and block staff acceptance. The formal persisted status transition is added with a scheduled Cloud Function after moving to Blaze.

Payment status starts as **Due** and becomes **Collected** or **Not collected**.

## 5. Data exchange and synchronization

The three interfaces never talk to each other directly. The shared Firebase backend holds the only true state: Firestore for data, Firebase Authentication for identity, and Firestore Security Rules for tenant and role enforcement. In the Spark demo there is no custom server; clients read and write Firestore directly under Security Rules. A Cloud Function is added on Blaze for full server-side validation and scheduled expiry.

![Diagram: All three interfaces sync through one backend (data exchange between three interfaces)](images/chart-9022f0281c841fc8.png)

*The text below describes the image above and may be incomplete or inexact.*

+ Customer app
+ Sends orders, cancels · Gets menu, live status
+ Restaurant app
+ Sends status, menu edits · Gets new orders, alerts
+ Platform admin
+ Sends setup, account state · Gets restaurant records
+ Shared backend: the only true state (highlighted) · Checks tenant and role on every request · Server timer expires unanswered orders
+ Customer app → Shared backend: the only true state
+ Shared backend: the only true state → Customer app
+ Restaurant app → Shared backend: the only true state
+ Shared backend: the only true state → Restaurant app
+ Platform admin → Shared backend: the only true state
+ Shared backend: the only true state → Platform admin

Diagram note: “Server timer expires unanswered orders” maps to lazy expiry on Spark; “checks tenant and role” maps to Firestore Security Rules.

| Data | Written by | Read by | Timing |
| --- | --- | --- | --- |
| Branding and settings | Admin, Owner (limited) | Customer, Restaurant | On load and on change |
| Menu and availability | Admin, Owner, Staff (sold out) | Customer | Polled or refreshed on reopen; always rechecked at checkout |
| Ordering on or off | Owner, Staff, System | Customer | Polled; rechecked at order placement |
| New order | Customer through Firestore under Security Rules | Restaurant | 30-second polling plus refetch on reconnect; Firestore realtime listeners optional later |
| Status changes | Restaurant, Customer, System / read-time expiry | Customer, Restaurant | 30-second polling; realtime listeners optional later |
| Account and subscription state | Admin | All | Enforced by Security Rules on each request |

- **Reconnecting:** after any disconnection, an app reloads current orders from Firestore before allowing actions.
- **Offline:** the restaurant app shows a prominent warning and does not queue accept or reject actions.
- **Expiry:** On Spark, expiry is computed lazily on read using the stored `expiresAt`. Any Pending order past its deadline is shown as Expired, and Security Rules refuse acceptance after the deadline. A scheduled Cloud Function that persists the Expired transition is added on Blaze.
- **Validation boundary:** Security Rules enforce tenant, role, allowed status transitions and basic order invariants. Full server-side total and Haversine-radius enforcement is a known demo limitation and moves to a Cloud Function on Blaze.
- **Customer notices:** the status page updates by polling while open and works only while open (**D2**).

## 6. Edge cases and failure scenarios

| Scenario | Handling |
| --- | --- |
| Double tap or retried request | One request ID creates one order |
| Same cart ordered twice within minutes | Warn the customer before the second order **\[P\]** |
| Customer cancels as staff accept | First change saved in Firestore wins; both screens update |
| Staff act on an expired order | Refuse and show Expired |
| Restaurant device offline, silent or out of battery | **Ordering pauses automatically**; pending orders expire normally |
| Staff accept but forget later updates | Highlight stale orders **\[P\]**; no automatic completion |
| Wrong status tapped | Confirm final actions; allow one step back from Ready or Out for delivery, logged **\[P\]** |
| Fake or abusive COD orders | Google sign-in, a call to check doubtful first orders, basic pending-order limits in Security Rules, per-restaurant blocked numbers **\[P\]**; full rate limits deferred to Blaze |
| Automated or repeated order spam | Basic limits per account in Security Rules; full limits per device and network deferred to Blaze |
| Address inside radius but hard to find | Staff call; landmark and pin shown |
| Radius or fee changed during checkout | Recalculate and ask the customer to confirm |
| Staff member leaves | Owner deactivates them and their sessions end |
| Restaurant A requests B’s data | Security Rules refuse; covered by isolation tests before every release |
| Image entry or upload fails | Keep the form contents and allow retry; demo images are static Hosting assets or URLs, direct Cloud Storage upload deferred to Blaze |
| Backend or database quota exhausted | Show “cannot take orders now” with the phone number; alert the platform team before limits are reached |
| Accidental data loss | Restore from manual JSON export for demo; scheduled exports and tested procedure added on Blaze **\[P\]** |

## 7. Unresolved decisions

### Business decisions

| Code | Question | Recommended default |
| --- | --- | --- |
| D1 | Are opening hours needed, or only a manual switch? | Decided: daily hours plus the on/off switch |
| D2 | How is a customer told of acceptance, rejection or expiry after closing the page? | Decided: status shown in the web app only; no email or SMS |
| D3 | Minimum order value for delivery? | Optional per restaurant |
| D5 | Should an offline restaurant device pause ordering automatically? | Decided: yes |
| D7 | How do Owner and Staff sign in? | Decided: individual email and password; no shared login |
| D8 | May an item simply be removed, as well as replaced or the order cancelled? | Yes, with the customer’s agreement |
| D9 | Grace period and retention? | 30-day grace period; get legal advice on India’s data protection (DPDP) rules and record-keeping duties |
| D10 | What happens on non-payment? | Reminders, 7-day warning, then pause new orders |
| D11 | Are menu prices tax-inclusive, and are packaging charges needed? | Show one clear final total; confirm tax treatment with an accountant |

### Technical decisions made

| Code | Decision |
| --- | --- |
| D4 | Straight-line distance by the Haversine formula; each restaurant sets location, radius and flat fee. Demo calculates in app; server-side enforcement deferred to Blaze. |
| D6 | Firebase Authentication: Google sign-in for customers; email and password for Owners, Staff and platform admins; phone OTP later; no custom OTP |
| D12 | Firebase Spark plan: Firestore, Auth and Hosting; Firestore Security Rules isolate restaurants; no Cloud Functions or Cloud Storage during the demo |
| D13 | Dashboard alerts via 30-second polling in the first build; Firestore realtime listeners and push notifications in a later phase |
| D14 | One login identity, with a separate profile, addresses and order history per restaurant |
| D15 | Expiry computed lazily on read using `expiresAt`; Security Rules reject acceptance after the deadline; scheduled Cloud Function added on Blaze |
| D16 | Subscriptions managed manually in Excel |

## 8. Risks these decisions create

| Risk | Why it matters | Proposed response |
| --- | --- | --- |
| Google sign-in fails in in-app browsers | [Google blocks it in embedded webviews](https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html), and many customers arrive from Instagram | Detect early, guide them to Chrome or Safari, keep the cart, and test on real phones |
| Status is visible only in the web app | A customer who closes the page may not learn of a rejection or expiry | Show a “keep this page open” note and the latest status on return; staff can call |
| Phone numbers are unverified | Fake COD orders are easier | Pending-order limits, blocking, and a call before cooking doubtful orders |
| Staff password resets need email | Firebase Authentication’s default password-reset email is sufficient for the demo but has delivery and quota limits | Use Firebase Auth reset emails for the demo; configure a production email provider before launch if needed |
| Spark quota exhaustion | Exceeding a Spark quota disables that Firebase product for the rest of the month; there is no billing fallback | Monitor Firebase usage, keep test data small, paginate all queries, and move to Blaze before live service |
| No managed Firestore export/backup on Spark | Managed Firestore export requires Cloud Storage/Blaze | Use a manual JSON export script for the demo; add scheduled exports after moving to Blaze |
| No Cloud Functions on Spark | Full server-side price, radius and rate-limit enforcement cannot run in a trusted server process | Security Rules enforce tenant, role, status transitions and basic invariants; client validation covers the demo; add a Cloud Function on Blaze before production |
| Alerts only while the dashboard is open | A closed app or sleeping screen means missed orders | Keep the screen awake, sound an in-app alert, and rely on the automatic pause |

Firebase is provisioned through Google AI Studio; no Supabase project or service key is required. Web hosting is Firebase Hosting. The demo remains entirely on the Spark plan; Cloud Functions, Cloud Storage, scheduled expiry and managed backups are added when the project moves to Blaze.