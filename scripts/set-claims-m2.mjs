#!/usr/bin/env node
/**
 * Local idempotent custom-claims script for Milestone M2 (zero npm dependencies).
 *
 * Uses Node 24 built-in `crypto` + `fetch` against the Firebase Identity Toolkit REST API.
 * Works on the Firebase Spark plan (no Cloud Functions, no Blaze billing, no firebase-admin).
 *
 * Required environment variable:
 *   GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/local-auth-admin-key.json
 *
 * Required IAM role on that service account (separate from Hosting deploy SA & M1 seed SA):
 *   roles/firebaseauth.admin (Firebase Authentication Admin)
 *
 * Config input (external JSON file, never commit real emails):
 *   node scripts/set-claims-m2.mjs /absolute/path/to/claims-m2.json
 *   (or set M2_CLAIMS_CONFIG=/absolute/path/to/claims-m2.json)
 *
 * Template: scripts/claims-m2.sample.json
 *
 * NEVER commit service account JSON keys or personal emails to git.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const firebaseConfigPath = path.join(repoRoot, 'firebase-applet-config.json');

const VALID_ROLES = new Set(['customer', 'staff', 'owner', 'admin']);
const TENANT_ROLES = new Set(['owner', 'staff']);
const TOKEN_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';

function fail(message) {
  console.error(`\n[set-claims-m2] ERROR: ${message}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 1. Validate firebase-applet-config.json
// ---------------------------------------------------------------------------
if (!fs.existsSync(firebaseConfigPath)) {
  fail(`Missing firebase-applet-config.json at ${firebaseConfigPath}`);
}
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
const projectId = firebaseConfig.projectId;
if (!projectId) {
  fail('firebase-applet-config.json must define projectId.');
}

// ---------------------------------------------------------------------------
// 2. Validate claims config file path (CLI arg or M2_CLAIMS_CONFIG)
// ---------------------------------------------------------------------------
const claimsConfigPath = process.argv[2] || process.env.M2_CLAIMS_CONFIG;
if (!claimsConfigPath || !claimsConfigPath.trim()) {
  fail(
    'No claims config file provided.\n' +
      'Pass a JSON file path as the first argument or via M2_CLAIMS_CONFIG:\n' +
      '  node scripts/set-claims-m2.mjs /absolute/path/to/claims-m2.json\n' +
      'See scripts/claims-m2.sample.json for the expected shape.'
  );
}

const resolvedClaimsPath = path.resolve(claimsConfigPath);
if (!fs.existsSync(resolvedClaimsPath)) {
  fail(`Claims config file not found: ${resolvedClaimsPath}`);
}

let claimsConfig;
try {
  claimsConfig = JSON.parse(fs.readFileSync(resolvedClaimsPath, 'utf8'));
} catch (err) {
  fail(`Could not parse claims JSON at ${resolvedClaimsPath}: ${err.message}`);
}

if (!claimsConfig || !Array.isArray(claimsConfig.users) || claimsConfig.users.length === 0) {
  fail('Claims JSON must contain a non-empty "users" array.');
}

// Validate every entry before making any network requests
const normalizedEntries = claimsConfig.users.map((entry, idx) => {
  if (!entry || typeof entry !== 'object') {
    fail(`users[${idx}] must be an object.`);
  }
  const email = typeof entry.email === 'string' ? entry.email.trim().toLowerCase() : '';
  if (!email || !email.includes('@')) {
    fail(`users[${idx}].email must be a valid email address.`);
  }
  const role = typeof entry.role === 'string' ? entry.role.trim().toLowerCase() : '';
  if (!VALID_ROLES.has(role)) {
    fail(
      `users[${idx}].role "${entry.role}" is invalid. Allowed values: ${Array.from(VALID_ROLES).join(', ')}.`
    );
  }

  const rawRestaurantId = entry.restaurantId;
  const restaurantId =
    typeof rawRestaurantId === 'string' && rawRestaurantId.trim()
      ? rawRestaurantId.trim()
      : undefined;

  const allowMissingRestaurantId = entry.allowMissingRestaurantId === true;
  if (TENANT_ROLES.has(role) && !restaurantId && !allowMissingRestaurantId) {
    fail(
      `users[${idx}] (${email}) has role "${role}" without "restaurantId".\n` +
        'Set "restaurantId" (e.g. "tenant-a") or explicitly add "allowMissingRestaurantId": true ' +
        'for the intentional M2 negative test case.'
    );
  }
  if (!TENANT_ROLES.has(role) && restaurantId) {
    fail(
      `users[${idx}] (${email}) has role "${role}" which must not specify "restaurantId".`
    );
  }

  if (entry.deactivated !== undefined && typeof entry.deactivated !== 'boolean') {
    fail(`users[${idx}].deactivated must be a boolean if provided.`);
  }

  const customClaims = { role };
  if (restaurantId) {
    customClaims.restaurantId = restaurantId;
  }
  if (entry.deactivated === true) {
    customClaims.deactivated = true;
  }

  return {
    email,
    customClaims,
    allowMissingRestaurantId: TENANT_ROLES.has(role) && !restaurantId && allowMissingRestaurantId,
  };
});

// ---------------------------------------------------------------------------
// 3. Validate GOOGLE_APPLICATION_CREDENTIALS
// ---------------------------------------------------------------------------
const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credsPath || !credsPath.trim()) {
  fail(
    'GOOGLE_APPLICATION_CREDENTIALS is not set.\n' +
      'Set it to a local service-account JSON key granted roles/firebaseauth.admin (outside the repo):\n' +
      '  export GOOGLE_APPLICATION_CREDENTIALS="/absolute/path/to/auth-admin-key.json"\n' +
      '  node scripts/set-claims-m2.mjs /absolute/path/to/claims-m2.json'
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

if (!serviceAccount.client_email || !serviceAccount.private_key || !serviceAccount.token_uri) {
  fail('Service-account JSON is missing client_email, private_key, or token_uri.');
}

if (serviceAccount.project_id && serviceAccount.project_id !== projectId) {
  fail(
    `Service-account project_id (${serviceAccount.project_id}) does not match ` +
      `firebase-applet-config.json projectId (${projectId}).`
  );
}

// ---------------------------------------------------------------------------
// 4. Mint OAuth2 access token using RS256 JWT assertion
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
      scope: TOKEN_SCOPE,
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
// 5. Identity Toolkit REST helpers
// ---------------------------------------------------------------------------
const apiBase = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}`;

async function lookupByEmail(accessToken, email) {
  const res = await fetch(`${apiBase}/accounts:lookup`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: [email] }),
  });

  const text = await res.text();
  if (!res.ok) {
    fail(`accounts:lookup failed for ${email} (${res.status}): ${text}`);
  }
  const data = JSON.parse(text);
  const user = Array.isArray(data.users) ? data.users[0] : null;
  if (!user || !user.localId) {
    fail(
      `No Firebase Auth user found for "${email}". ` +
        'Create the user in Firebase Console → Authentication → Users (or sign in with Google once) first.'
    );
  }
  return user;
}

async function lookupByUid(accessToken, localId) {
  const res = await fetch(`${apiBase}/accounts:lookup`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ localId: [localId] }),
  });

  const text = await res.text();
  if (!res.ok) {
    fail(`Verification accounts:lookup failed for UID ${localId} (${res.status}): ${text}`);
  }
  const data = JSON.parse(text);
  return Array.isArray(data.users) ? data.users[0] : null;
}

async function setCustomAttributes(accessToken, localId, customClaims) {
  const serialized = JSON.stringify(customClaims);
  if (serialized.length > 1000) {
    fail(`Custom claims JSON exceeds Firebase 1000-byte limit for UID ${localId}.`);
  }

  const res = await fetch(`${apiBase}/accounts:update`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      localId,
      customAttributes: serialized,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    fail(`accounts:update failed for UID ${localId} (${res.status}): ${body}`);
  }
}

// ---------------------------------------------------------------------------
// 6. Execute idempotent claim updates + read-back verification
// ---------------------------------------------------------------------------
async function main() {
  console.log(`\n[set-claims-m2] Project: ${projectId}`);
  console.log(`[set-claims-m2] Account: ${serviceAccount.client_email}`);
  console.log(`[set-claims-m2] Config:  ${resolvedClaimsPath}`);
  console.log(`[set-claims-m2] Processing ${normalizedEntries.length} user(s)...\n`);

  const accessToken = await getAccessToken();
  const results = [];

  for (const entry of normalizedEntries) {
    if (entry.allowMissingRestaurantId) {
      console.warn(
        `  [warn] ${entry.email}: intentionally omitting restaurantId (negative-test entry).`
      );
    }

    const found = await lookupByEmail(accessToken, entry.email);
    await setCustomAttributes(accessToken, found.localId, entry.customClaims);
    const verifiedUser = await lookupByUid(accessToken, found.localId);

    const parsedClaims = verifiedUser?.customAttributes
      ? JSON.parse(verifiedUser.customAttributes)
      : {};

    const expectedJson = JSON.stringify(entry.customClaims);
    const actualJson = JSON.stringify(parsedClaims);
    const matched = expectedJson === actualJson;

    results.push({
      email: entry.email,
      uid: found.localId,
      claims: actualJson,
      status: matched ? 'VERIFIED' : 'MISMATCH',
    });

    if (!matched) {
      fail(
        `Verification mismatch for ${entry.email} (${found.localId}): ` +
          `expected ${expectedJson}, got ${actualJson}`
      );
    }
    console.log(`  [ok] ${entry.email} (${found.localId}) -> ${actualJson}`);
  }

  console.log('\n[set-claims-m2] Verification summary:\n');
  console.log('  Status     Email                                UID                           Claims');
  console.log('  ---------  -----------------------------------  ----------------------------  ------');
  for (const row of results) {
    console.log(
      `  ${row.status.padEnd(9)}  ${row.email.padEnd(35)}  ${row.uid.padEnd(28)}  ${row.claims}`
    );
  }
  console.log(
    '\n[set-claims-m2] Complete (idempotent). Signed-in users must refresh their ID token ' +
      '(click "Refresh token" on /signin or sign out and back in) to receive updated claims.\n'
  );
}

main().catch((err) => fail(err.message || String(err)));
