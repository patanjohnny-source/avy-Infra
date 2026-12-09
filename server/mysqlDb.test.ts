import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOSTINGER_MYSQL_SCHEMA_STATEMENTS,
  applyRoleWriteGuard,
  createDbToken,
  extractRelationalRowsFromWorkspace,
  resolveMySqlConfig,
  sanitizeWorkspaceSnapshotForStorage,
  verifyDbToken,
} from './mysqlDb.ts';

test('resolveMySqlConfig parses individual MYSQL_* environment variables', () => {
  const cfg = resolveMySqlConfig({
    MYSQL_HOST: 'srv123.hstgr.io',
    MYSQL_PORT: '3306',
    MYSQL_DATABASE: 'u12345_avy',
    MYSQL_USER: 'u12345_admin',
    MYSQL_PASSWORD: 'secret-pass',
    MYSQL_SSL: 'true',
  });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.host, 'srv123.hstgr.io');
  assert.equal(cfg.port, 3306);
  assert.equal(cfg.database, 'u12345_avy');
  assert.equal(cfg.user, 'u12345_admin');
  assert.equal(cfg.password, 'secret-pass');
  assert.equal(cfg.ssl, true);
});

test('resolveMySqlConfig parses DATABASE_URL connection string', () => {
  const cfg = resolveMySqlConfig({
    DATABASE_URL: 'mysql://u999:p%40ss@127.0.0.1:3307/avy_live?ssl=true',
  });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.uriProvided, true);
  assert.equal(cfg.host, '127.0.0.1');
  assert.equal(cfg.port, 3307);
  assert.equal(cfg.database, 'avy_live');
  assert.equal(cfg.user, 'u999');
  assert.equal(cfg.password, 'p@ss');
  assert.equal(cfg.ssl, true);
});

test('createDbToken and verifyDbToken validate HMAC tokens and reject tampered tokens', () => {
  const secret = 'test-signing-secret-0123456789abcdef';
  const token = createDbToken(
    {
      sub: 'admin',
      role: 'admin',
      displayName: 'AVY INFRA Admin',
      workspaceKey: 'default',
    },
    secret,
    3600
  );

  const verified = verifyDbToken(token, secret);
  assert.ok(verified);
  assert.equal(verified?.role, 'admin');
  assert.equal(verified?.workspaceKey, 'default');

  const tampered = `${token.slice(0, -4)}xxxx`;
  assert.equal(verifyDbToken(tampered, secret), null);
  assert.equal(verifyDbToken(token, 'wrong-secret'), null);
});

test('applyRoleWriteGuard blocks employee writes and preserves admin secrets for supervisor writes', () => {
  const existing = {
    companyProfile: { companyName: 'AVY', adminPassword: 'super-secret-password', adminEditPin: '9999' },
    billingDocuments: [{ id: 'bill-1' }],
    settlements: [{ id: 'set-1' }],
    paymentDeletionLogs: [{ id: 'del-1' }],
    attendance: [],
  };

  const empRes = applyRoleWriteGuard({ role: 'employee', incoming: existing, existing });
  assert.equal(empRes.allowed, false);

  const supIncoming = {
    companyProfile: { companyName: 'Hacked', adminPassword: 'hacked', adminEditPin: '0000' },
    billingDocuments: [],
    settlements: [],
    paymentDeletionLogs: [],
    attendance: [{ id: 'att-1', status: 'present' }],
  };
  const supRes = applyRoleWriteGuard({ role: 'supervisor', incoming: supIncoming, existing });
  assert.equal(supRes.allowed, true);
  assert.equal((supRes.snapshot?.companyProfile as Record<string, unknown>).adminPassword, 'super-secret-password');
  assert.deepEqual(supRes.snapshot?.billingDocuments, [{ id: 'bill-1' }]);
  assert.deepEqual(supRes.snapshot?.attendance, [{ id: 'att-1', status: 'present' }]);
});

test('extractRelationalRowsFromWorkspace normalizes projects, crew, attendance, and advances', () => {
  const clean = sanitizeWorkspaceSnapshotForStorage({
    companyProfile: { companyName: 'AVY INFRA' },
    projects: [{ id: 'p1', name: 'Skyline', location: 'Hyd', status: 'active' }],
    employees: [{ id: 'e1', empCode: 'AVY-001', fullName: 'Raju', role: 'Mason', dailyRate: 1100 }],
    attendance: [
      { id: 'a1', date: '2026-12-07', employeeId: 'e1', status: 'present', dailyWageEarned: 1100 },
    ],
    advances: [{ id: 'adv1', date: '2026-12-07', employeeId: 'e1', advanceType: 'daily_food', amount: 150 }],
  });
  assert.ok(clean);
  const rows = extractRelationalRowsFromWorkspace(clean!);
  assert.equal(rows.projects.length, 1);
  assert.equal(rows.employees[0].daily_rate, 1100);
  assert.equal(rows.attendance[0].status, 'present');
  assert.equal(rows.advances[0].amount, 150);
  assert.equal(HOSTINGER_MYSQL_SCHEMA_STATEMENTS.length, 8);
});
