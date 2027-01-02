#!/usr/bin/env node
/**
 * Local idempotent seed script for Milestone M1 (zero npm dependencies).
 *
 * Uses Node 24 built-in `crypto` + `fetch` against the Firestore REST API.
 * Targets the named Firestore database explicitly from firebase-applet-config.json.
 *
 * Required environment variable:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/local-datastore-user-key.json
 *
 * Required IAM role on that service account (separate from Hosting deploy SA):
 *   roles/datastore.user (Cloud Datastore User)
 *
 * NEVER commit the service account JSON key to git.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const configPath = path.join(repoRoot, 'firebase-applet-config.json');

function fail(message) {
  console.error(`\n[seed-m1] ERROR: ${message}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 1. Validate firebase-applet-config.json & GOOGLE_APPLICATION_CREDENTIALS
// ---------------------------------------------------------------------------
if (!fs.existsSync(configPath)) {
  fail(`Missing firebase-applet-config.json at ${configPath}`);
}
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const projectId = firebaseConfig.projectId;
const databaseId = firebaseConfig.firestoreDatabaseId;

if (!projectId || !databaseId) {
  fail('firebase-applet-config.json must define both projectId and firestoreDatabaseId.');
}
if (databaseId === '(default)') {
  fail('Refusing to seed (default); expected named database ID.');
}

const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credsPath || !credsPath.trim()) {
  fail(
    'GOOGLE_APPLICATION_CREDENTIALS is not set.\n' +
      'Set it to a local service-account JSON key granted roles/datastore.user (outside the repo):\n' +
      '  export GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/seed-key.json"\n' +
      '  node scripts/seed-m1.mjs'
  );
}

if (!fs.existsSync(credsPath)) {
  fail(`GOOGLE_APPLICATION_CREDENTIALS file not found: ${credsPath}`);
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
} catch (err) {
  fail(`Could not parse JSON at ${credsPath}: ${err.message}`);
}

if (
  !serviceAccount.client_email ||
  !serviceAccount.private_key ||
  !serviceAccount.token_uri
) {
  fail(
    'Service-account JSON is missing client_email, private_key, or token_uri.'
  );
}

if (serviceAccount.project_id && serviceAccount.project_id !== projectId) {
  fail(
    `Service-account project_id (${serviceAccount.project_id}) does not match ` +
      `firebase-applet-config.json projectId (${projectId}).`
  );
}

// ---------------------------------------------------------------------------
// 2. Mint OAuth2 access token using RS256 JWT assertion
// ---------------------------------------------------------------------------
function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessToken() {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: serviceAccount.token_uri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer
    .sign(serviceAccount.private_key)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const assertion = `${signingInput}.${signature}`;

  const response = await fetch(serviceAccount.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    fail(`OAuth2 token exchange failed (${response.status}): ${body}`);
  }

  const data = await response.json();
  if (!data.access_token) {
    fail('OAuth2 token response did not include access_token.');
  }
  return data.access_token;
}

// ---------------------------------------------------------------------------
// 3. Firestore REST value encoder (supports maps, arrays, timestamps, null)
// ---------------------------------------------------------------------------
const TIMESTAMP_TAG = '__firestore_timestamp__';
const ts = (isoString) => ({ [TIMESTAMP_TAG]: isoString });

function toFirestoreValue(value) {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof value === 'object') {
    if (TIMESTAMP_TAG in value) {
      return { timestampValue: value[TIMESTAMP_TAG] };
    }
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  throw new Error(`Unsupported value type: ${typeof value}`);
}

function toFirestoreDocument(data) {
  const fields = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return { fields };
}

async function upsertDoc(accessToken, docPath, data) {
  const url =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
    `/databases/${encodeURIComponent(databaseId)}/documents/${docPath}`;

  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(toFirestoreDocument(data)),
  });

  if (!response.ok) {
    const body = await response.text();
    fail(`Failed writing ${docPath} (${response.status}): ${body}`);
  }
  console.log(`  [ok] ${docPath}`);
}

// ---------------------------------------------------------------------------
// 4. Deterministic seed fixtures (Two tenants for isolation testing)
// ---------------------------------------------------------------------------
const nowIso = new Date().toISOString();
const expiresIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();

const standardHours = {
  mon: { closed: false, open: '09:00', close: '23:00' },
  tue: { closed: false, open: '09:00', close: '23:00' },
  wed: { closed: false, open: '09:00', close: '23:00' },
  thu: { closed: false, open: '09:00', close: '23:00' },
  fri: { closed: false, open: '09:00', close: '00:30' }, // past-midnight demo
  sat: { closed: false, open: '09:00', close: '00:30' },
  sun: { closed: false, open: '10:00', close: '22:30' },
};

const seedDocs = [
  // ---- Tenant A: active, slug `demo-restaurant` ----
  {
    path: 'restaurants/tenant-a',
    data: {
      name: 'Spice Route Kitchen',
      slug: 'demo-restaurant',
      phone: '+91 98765 43210',
      fssaiNumber: '11223344556677',
      branding: {
        tagline: 'Regional Indian plates cooked fresh to order.',
        accentColor: '#0F766E',
      },
      location: { lat: 12.9716, lng: 77.5946 },
      deliveryRadiusKm: 5,
      deliveryFee: 40,
      supportsDelivery: true,
      supportsTakeaway: true,
      openingHours: standardHours,
      isOpen: true,
      status: 'active',
      deviceLastSeenAt: ts(nowIso),
    },
  },
  {
    path: 'restaurants/tenant-a/categories/cat-a-starters',
    data: { name: 'Starters', order: 1, hidden: false },
  },
  {
    path: 'restaurants/tenant-a/categories/cat-a-mains',
    data: { name: 'Mains', order: 2, hidden: false },
  },
  {
    path: 'restaurants/tenant-a/categories/cat-a-hidden',
    data: { name: 'Internal Drafts', order: 99, hidden: true },
  },
  {
    path: 'restaurants/tenant-a/menuItems/item-a-1',
    data: {
      name: 'Paneer Tikka',
      categoryId: 'cat-a-starters',
      description: 'Char-grilled cottage cheese marinated in spiced yoghurt.',
      ingredients: 'Paneer, yoghurt, Kashmiri chilli, ginger, garlic, capsicum',
      price: 260,
      imageUrl: 'https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=NHwxMjA3fDA%3D',
      sizes: [
        { label: 'Regular (6 pcs)', price: 260 },
        { label: 'Large (10 pcs)', price: 390 },
      ],
      addons: [
        { label: 'Extra Mint Chutney', price: 25 },
        { label: 'Pickled Onions', price: 20 },
      ],
      calories: 420,
      visible: true,
      soldOut: false,
    },
  },
  {
    path: 'restaurants/tenant-a/menuItems/item-a-2',
    data: {
      name: 'Crispy Corn Chaat',
      categoryId: 'cat-a-starters',
      description: 'Tossed sweet corn kernels with lime, onion, and house chaat spice.',
      ingredients: 'Sweet corn, red onion, coriander, lime juice, chaat masala',
      price: 190,
      imageUrl: 'https://images.unsplash.com/photo-1708782340424-70ad28d9e020?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=NHwxMjA3fDA%3D',
      sizes: [],
      addons: [{ label: 'Roasted Peanuts', price: 20 }],
      calories: 310,
      visible: true,
      soldOut: false,
    },
  },
  {
    path: 'restaurants/tenant-a/menuItems/item-a-3',
    data: {
      name: 'Butter Chicken',
      categoryId: 'cat-a-mains',
      description: 'Tandoori chicken simmered in a rich tomato and cashew gravy.',
      ingredients: 'Chicken, tomato, butter, cream, cashew, fenugreek leaves',
      price: 340,
      imageUrl: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=NHwxMjA3fDA%3D',
      sizes: [
        { label: 'Half', price: 220 },
        { label: 'Full', price: 340 },
      ],
      addons: [{ label: 'Garlic Naan', price: 65 }],
      calories: 590,
      visible: true,
      soldOut: false,
    },
  },
  {
    path: 'restaurants/tenant-a/menuItems/item-a-soldout',
    data: {
      name: 'Malabar Parotta Combo',
      categoryId: 'cat-a-mains',
      description: 'Flaky layered flatbread served with slow-cooked vegetable kurma.',
      ingredients: 'Refined flour, coconut milk, mixed vegetables, curry leaves',
      price: 240,
      imageUrl: 'https://images.unsplash.com/photo-1683533761804-5fc12be0f684?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=NHwxMjA3fDA%3D',
      sizes: [],
      addons: [],
      calories: null,
      visible: true,
      soldOut: true,
    },
  },
  {
    path: 'restaurants/tenant-a/menuItems/item-a-hidden',
    data: {
      name: 'Upcoming Seasonal Thali (Hidden)',
      categoryId: 'cat-a-mains',
      description: 'Draft item — must never appear on the public customer menu.',
      ingredients: 'Seasonal vegetables',
      price: 450,
      imageUrl: '',
      sizes: [],
      addons: [],
      calories: null,
      visible: false,
      soldOut: false,
    },
  },
  // Private Tenant A records used to prove isolation (MUST be denied publicly)
  {
    path: 'restaurants/tenant-a/orders/ord-seed-a1',
    data: {
      requestId: 'seed-req-a1',
      customerId: 'cust-seed-a1',
      customerName: 'Test Customer A',
      customerPhone: '+91 90000 00001',
      type: 'takeaway',
      address: null,
      items: [
        {
          itemId: 'item-a-1',
          name: 'Paneer Tikka',
          sizeLabel: 'Regular (6 pcs)',
          addons: [{ label: 'Extra Mint Chutney', price: 25 }],
          unitPrice: 285,
          quantity: 1,
          note: 'Medium spice',
          lineTotal: 285,
        },
      ],
      subtotal: 285,
      deliveryFee: 0,
      total: 285,
      status: 'pending',
      paymentStatus: 'due',
      expiresAt: ts(expiresIso),
      extendedOnce: false,
      statusHistory: [
        {
          from: null,
          to: 'pending',
          updatedBy: 'cust-seed-a1',
          updatedAt: ts(nowIso),
        },
      ],
      createdAt: ts(nowIso),
      updatedAt: ts(nowIso),
      updatedBy: 'cust-seed-a1',
    },
  },
  // Reference 2-item Delivery order (bypasses Security Rules — shape reference only)
  {
    path: 'restaurants/tenant-a/orders/ord-seed-a2',
    data: {
      requestId: 'ord-seed-a2',
      customerId: 'cust-seed-a1',
      customerName: 'Test Customer A',
      customerPhone: '+91 90000 00001',
      type: 'delivery',
      address: {
        label: 'Home',
        flatOrHouse: '12B',
        street: '100 Feet Road, Indiranagar',
        landmark: 'Opposite Metro Pillar 45',
        lat: 12.9716,
        lng: 77.5946,
      },
      items: [
        {
          itemId: 'item-a-1',
          name: 'Paneer Tikka',
          sizeLabel: 'Regular (6 pcs)',
          addons: [{ label: 'Extra Mint Chutney', price: 25 }],
          unitPrice: 285,
          quantity: 1,
          note: 'Medium spice',
          lineTotal: 285,
        },
        {
          itemId: 'item-a-2',
          name: 'Crispy Corn Chaat',
          sizeLabel: null,
          addons: [],
          unitPrice: 190,
          quantity: 2,
          note: '',
          lineTotal: 380,
        },
      ],
      subtotal: 665,
      deliveryFee: 40,
      total: 705,
      status: 'pending',
      paymentStatus: 'due',
      expiresAt: ts(expiresIso),
      extendedOnce: false,
      statusHistory: [
        {
          from: null,
          to: 'pending',
          updatedBy: 'cust-seed-a1',
          updatedAt: ts(nowIso),
        },
      ],
      createdAt: ts(nowIso),
      updatedAt: ts(nowIso),
      updatedBy: 'cust-seed-a1',
    },
  },
  {
    path: 'restaurants/tenant-a/customers/cust-seed-a1',
    data: {
      uid: 'cust-seed-a1',
      name: 'Test Customer A',
      phone: '+91 90000 00001',
      savedAddresses: [],
      lastOrderId: 'ord-seed-a1',
    },
  },

  // ---- Tenant B: active, slug `other-restaurant` ----
  {
    path: 'restaurants/tenant-b',
    data: {
      name: 'Coastal Bowl Co.',
      slug: 'other-restaurant',
      phone: '+91 91234 56789',
      fssaiNumber: '99887766554433',
      branding: {
        tagline: 'Warm rice bowls and coastal curries.',
        accentColor: '#1E293B',
      },
      location: { lat: 13.0827, lng: 80.2707 },
      deliveryRadiusKm: 4,
      deliveryFee: 35,
      supportsDelivery: true,
      supportsTakeaway: true,
      openingHours: standardHours,
      isOpen: true,
      status: 'active',
      deviceLastSeenAt: ts(nowIso),
    },
  },
  {
    path: 'restaurants/tenant-b/categories/cat-b-bowls',
    data: { name: 'Signature Bowls', order: 1, hidden: false },
  },
  {
    path: 'restaurants/tenant-b/menuItems/item-b-1',
    data: {
      name: 'Malabar Fish Curry Bowl',
      categoryId: 'cat-b-bowls',
      description: 'Steamed matta rice topped with kokum and coconut fish curry.',
      ingredients: 'Fish fillet, coconut milk, kokum, matta rice, curry leaves',
      price: 360,
      imageUrl: '',
      sizes: [],
      addons: [{ label: 'Papadam', price: 20 }],
      calories: 540,
      visible: true,
      soldOut: false,
    },
  },
  {
    path: 'restaurants/tenant-b/menuItems/item-b-2',
    data: {
      name: 'Avial Coconut Rice Bowl',
      categoryId: 'cat-b-bowls',
      description: 'Mixed root vegetables in a mild coconut-yoghurt sauce over rice.',
      ingredients: 'Drumstick, carrot, yam, coconut, yoghurt, rice',
      price: 270,
      imageUrl: '',
      sizes: [],
      addons: [],
      calories: 460,
      visible: true,
      soldOut: false,
    },
  },
  {
    path: 'restaurants/tenant-b/orders/ord-seed-b1',
    data: {
      requestId: 'seed-req-b1',
      customerId: 'cust-seed-b1',
      customerName: 'Test Customer B',
      customerPhone: '+91 90000 00002',
      type: 'delivery',
      address: {
        label: 'Home',
        flatOrHouse: '14B',
        street: 'Beach Road',
        landmark: 'Near Lighthouse',
        lat: 13.08,
        lng: 80.275,
      },
      items: [
        {
          itemId: 'item-b-1',
          name: 'Malabar Fish Curry Bowl',
          sizeLabel: null,
          addons: [],
          unitPrice: 360,
          quantity: 1,
          note: '',
          lineTotal: 360,
        },
      ],
      subtotal: 360,
      deliveryFee: 35,
      total: 395,
      status: 'pending',
      paymentStatus: 'due',
      expiresAt: ts(expiresIso),
      extendedOnce: false,
      statusHistory: [
        {
          from: null,
          to: 'pending',
          updatedBy: 'cust-seed-b1',
          updatedAt: ts(nowIso),
        },
      ],
      createdAt: ts(nowIso),
      updatedAt: ts(nowIso),
      updatedBy: 'cust-seed-b1',
    },
  },

  // ---- Inactive user fixture for M2 rules revocation test ----
  {
    path: 'users/user-seed-inactive',
    data: {
      name: 'Deactivated Test User',
      phone: '+91 90000 00099',
      email: 'inactive-test@example.com',
      active: false,
    },
  },
];

// ---------------------------------------------------------------------------
// 5. Execute idempotent seed
// ---------------------------------------------------------------------------
async function main() {
  console.log(`\n[seed-m1] Project:  ${projectId}`);
  console.log(`[seed-m1] Database: ${databaseId}`);
  console.log(`[seed-m1] Account:  ${serviceAccount.client_email}`);
  console.log(`[seed-m1] Seeding ${seedDocs.length} documents...\n`);

  const accessToken = await getAccessToken();
  for (const doc of seedDocs) {
    await upsertDoc(accessToken, doc.path, doc.data);
  }

  const refTwoItemOrder = seedDocs.find((d) => d.path === 'restaurants/tenant-a/orders/ord-seed-a2');
  if (refTwoItemOrder) {
    console.log('\n[seed-m1] Reference 2-item order (bypasses rules — reference only):');
    console.log('  Doc ID: ord-seed-a2');
    console.log('  Path:   restaurants/tenant-a/orders/ord-seed-a2');
    console.log(JSON.stringify(refTwoItemOrder.data, null, 2));
  }

  console.log('\n[seed-m1] Seed complete (idempotent). Test these URLs:');
  console.log('  - /customer/demo-restaurant  (Tenant A: sold-out visible, hidden absent)');
  console.log('  - /customer/other-restaurant (Tenant B)\n');
}

main().catch((err) => fail(err.message || String(err)));
