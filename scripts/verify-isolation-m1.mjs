#!/usr/bin/env node
/**
 * Unauthenticated Firestore Security Rules isolation verification for Milestone M1.
 * Runs against the live named database from firebase-applet-config.json with zero credentials.
 *
 * Requires: M1 firestore.rules deployed AND scripts/seed-m1.mjs run locally first
 *           (and composite index restaurants slug ASC, status ASC ready).
 *
 * Usage:
 *   node scripts/verify-isolation-m1.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const baseUrl =
  `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}` +
  `/databases/${encodeURIComponent(config.firestoreDatabaseId)}/documents`;

const checks = [
  {
    id: 'ISO-01',
    name: 'Public GET active restaurant (tenant-a)',
    url: `${baseUrl}/restaurants/tenant-a`,
    method: 'GET',
    expect: 200,
  },
  {
    id: 'ISO-02',
    name: 'Public GET active restaurant by slug query (composite index)',
    url: `${baseUrl}:runQuery`,
    method: 'POST',
    body: {
      structuredQuery: {
        from: [{ collectionId: 'restaurants' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: 'slug' },
                  op: 'EQUAL',
                  value: { stringValue: 'demo-restaurant' },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: 'status' },
                  op: 'IN',
                  value: {
                    arrayValue: {
                      values: [
                        { stringValue: 'active' },
                        { stringValue: 'deactivated' },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
        limit: 1,
      },
    },
    expect: 200,
  },
  {
    id: 'ISO-03',
    name: 'Hidden category denied (tenant-a/categories/cat-a-hidden)',
    url: `${baseUrl}/restaurants/tenant-a/categories/cat-a-hidden`,
    method: 'GET',
    expect: 403,
  },
  {
    id: 'ISO-04',
    name: 'Hidden menu item denied (tenant-a/menuItems/item-a-hidden)',
    url: `${baseUrl}/restaurants/tenant-a/menuItems/item-a-hidden`,
    method: 'GET',
    expect: 403,
  },
  {
    id: 'ISO-05',
    name: 'Private order denied (tenant-a/orders/ord-seed-a1)',
    url: `${baseUrl}/restaurants/tenant-a/orders/ord-seed-a1`,
    method: 'GET',
    expect: 403,
  },
  {
    id: 'ISO-06',
    name: 'Private customer profile denied (tenant-a/customers/cust-seed-a1)',
    url: `${baseUrl}/restaurants/tenant-a/customers/cust-seed-a1`,
    method: 'GET',
    expect: 403,
  },
  {
    id: 'ISO-07',
    name: 'Global users doc denied (users/user-seed-inactive)',
    url: `${baseUrl}/users/user-seed-inactive`,
    method: 'GET',
    expect: 403,
  },
  {
    id: 'ISO-08',
    name: 'Removed M0 healthcheck denied (healthcheck/ping)',
    url: `${baseUrl}/healthcheck/ping`,
    method: 'GET',
    expect: 403,
  },
  {
    id: 'ISO-09',
    name: 'Unauthenticated PATCH restaurant denied (tenant-a)',
    url: `${baseUrl}/restaurants/tenant-a`,
    method: 'PATCH',
    body: { fields: { isOpen: { booleanValue: false } } },
    expect: 403,
  },
  {
    id: 'ISO-10',
    name: 'Unauthenticated PATCH menu item denied (tenant-a/menuItems/item-a-1)',
    url: `${baseUrl}/restaurants/tenant-a/menuItems/item-a-1`,
    method: 'PATCH',
    body: { fields: { price: { integerValue: '1' } } },
    expect: 403,
  },
];

async function run() {
  console.log(`\n[verify-isolation-m1] Testing ${config.projectId} / ${config.firestoreDatabaseId}\n`);
  let failed = 0;

  for (const check of checks) {
    const res = await fetch(check.url, {
      method: check.method,
      headers: check.body ? { 'Content-Type': 'application/json' } : undefined,
      body: check.body ? JSON.stringify(check.body) : undefined,
    });
    const ok = res.status === check.expect;
    if (!ok) failed++;
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${check.id}  expected=${check.expect} got=${res.status}  ${check.name}`
    );
  }

  console.log(`\nDone: ${checks.length - failed}/${checks.length} passed.\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('[verify-isolation-m1] ERROR:', err);
  process.exit(1);
});
