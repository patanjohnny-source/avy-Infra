import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHostingerEnvSnippet,
  resolveEffectiveDatabaseBackend,
} from './hostingerSync';

test('resolveEffectiveDatabaseBackend prefers Hostinger MySQL when connected in auto mode', () => {
  assert.equal(
    resolveEffectiveDatabaseBackend({
      mysqlConnected: true,
      googleConnected: true,
      preference: 'auto',
    }),
    'hostinger_mysql'
  );
  assert.equal(
    resolveEffectiveDatabaseBackend({
      mysqlConnected: true,
      googleConnected: false,
      preference: 'auto',
    }),
    'hostinger_mysql'
  );
});

test('resolveEffectiveDatabaseBackend falls back to Google Cloud or local when MySQL is unavailable', () => {
  assert.equal(
    resolveEffectiveDatabaseBackend({
      mysqlConnected: false,
      googleConnected: true,
      preference: 'auto',
    }),
    'google_cloud'
  );
  assert.equal(
    resolveEffectiveDatabaseBackend({
      mysqlConnected: false,
      googleConnected: false,
      preference: 'auto',
    }),
    'local'
  );
});

test('resolveEffectiveDatabaseBackend honors explicit google_cloud preference when Google is connected', () => {
  assert.equal(
    resolveEffectiveDatabaseBackend({
      mysqlConnected: true,
      googleConnected: true,
      preference: 'google_cloud',
    }),
    'google_cloud'
  );
});

test('buildHostingerEnvSnippet produces valid MySQL env variable block', () => {
  const snippet = buildHostingerEnvSnippet({
    host: 'localhost',
    database: 'u123_avy',
    user: 'u123_admin',
  });
  assert.match(snippet, /MYSQL_HOST="localhost"/);
  assert.match(snippet, /MYSQL_DATABASE="u123_avy"/);
  assert.match(snippet, /MYSQL_USER="u123_admin"/);
});
