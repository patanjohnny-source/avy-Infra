import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLLECTION_READ_LIMITS,
  FIRESTORE_PRICING_URL,
  buildFirestoreUpgradeUrl,
  extractReadableSyncError,
  formatFirestoreQuotaNotice,
  isFirestoreQuotaError,
} from './firestoreQuota';

test('isFirestoreQuotaError detects Firebase resource-exhausted and free daily read quota errors', () => {
  const realQuotaMsg =
    'Quota limit exceeded. Retry after quota limits are reset or enable billing for this project to avoid quota checks. Cause - Quota exceeded for quota metric \'Free daily read units per project (free tier database)\' and limit \'Free daily read units per project (free tier database) per day\' of service \'firestore.googleapis.com\' for consumer \'project_number:23299927028\'.';

  assert.equal(isFirestoreQuotaError(new Error(realQuotaMsg)), true);
  assert.equal(
    isFirestoreQuotaError({ code: 'resource-exhausted', message: 'Resource exhausted' }),
    true
  );
  assert.equal(
    isFirestoreQuotaError(
      JSON.stringify({
        error: realQuotaMsg,
        operationType: 'get',
        path: 'settlements',
      })
    ),
    true
  );
  assert.equal(
    isFirestoreQuotaError(
      "Quota exceeded for quota metric 'Free daily write units per project (free tier database)'"
    ),
    true
  );
});

test('isFirestoreQuotaError ignores permission-denied and offline errors', () => {
  assert.equal(
    isFirestoreQuotaError({
      code: 'permission-denied',
      message: 'Missing or insufficient permissions.',
    }),
    false
  );
  assert.equal(
    isFirestoreQuotaError(new Error('Failed to get document because the client is offline.')),
    false
  );
  assert.equal(isFirestoreQuotaError(null), false);
});

test('buildFirestoreUpgradeUrl produces expected Firebase console upgrade URL', () => {
  const url = buildFirestoreUpgradeUrl(
    'formal-box-nflln',
    'ai-studio-remixavyinfratil-1f556754-ef66-4f1d-9fb8-1610d403c60f'
  );
  assert.equal(
    url,
    'https://console.firebase.google.com/project/formal-box-nflln/firestore/databases/ai-studio-remixavyinfratil-1f556754-ef66-4f1d-9fb8-1610d403c60f/data?openUpgradeDialog=true'
  );
  assert.equal(FIRESTORE_PRICING_URL, 'https://firebase.google.com/pricing#cloud-firestore');
});

test('extractReadableSyncError unpacks JSON FirestoreErrorInfo and quota errors cleanly', () => {
  const wrappedQuota = new Error(
    JSON.stringify({
      error: "Quota limit exceeded. 'Free daily read units per project (free tier database)'",
      operationType: 'get',
      path: 'projects',
    })
  );
  assert.equal(extractReadableSyncError(wrappedQuota), formatFirestoreQuotaNotice());

  const wrappedPermission = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      operationType: 'get',
      path: 'projects',
    })
  );
  assert.equal(extractReadableSyncError(wrappedPermission), 'Missing or insufficient permissions.');
});

test('COLLECTION_READ_LIMITS defines positive bounded limits for all workspace collections', () => {
  const required = [
    'company_profiles',
    'projects',
    'towers',
    'flats',
    'employees',
    'employee_docs',
    'employee_backups',
    'deployments',
    'assignments',
    'attendance',
    'advances',
    'expenses',
    'settlements',
    'site_logs',
    'billing_docs',
    'company_documents',
    'team_messages',
    'payment_deletion_logs',
    'photo_reports',
    'photo_report_items',
    'qr_passes',
  ];
  for (const col of required) {
    assert.ok(COLLECTION_READ_LIMITS[col] > 0, `Missing limit for ${col}`);
  }
});
