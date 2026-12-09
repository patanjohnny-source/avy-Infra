import type { WorkspaceSnapshot } from '../data/seedData';
import type { AuthRole, WorkspaceSession } from './authAccess';

export type StorageModePreference = 'auto' | 'hostinger_mysql' | 'google_cloud';
export type EffectiveDatabaseBackend = 'hostinger_mysql' | 'google_cloud' | 'local';

export interface HostingerDbStatus {
  mysqlConfigured: boolean;
  connected: boolean;
  host: string;
  port: number;
  database: string;
  hasWorkspaceData: boolean;
  version: number;
  ownerEmail: string;
  lastUpdatedAt: string | null;
  lastError: string | null;
}

export interface HostingerSyncAuditEntry {
  id: number;
  workspaceKey: string;
  actorEmail: string;
  actorRole: string;
  eventType: string;
  summary: string;
  createdAt: string;
}

export interface HostingerLoginResponse {
  ok: boolean;
  error?: string;
  mysqlConnected?: boolean;
  dbToken?: string;
  session?: WorkspaceSession;
  exists?: boolean;
  version?: number;
  updatedAt?: string | null;
  snapshot?: WorkspaceSnapshot | null;
}

export interface HostingerGoogleAuthResponse {
  ok: boolean;
  error?: string;
  dbToken?: string;
  email?: string;
  name?: string;
  uid?: string;
  mysqlConnected?: boolean;
  hasWorkspaceData?: boolean;
  version?: number;
}

export function resolveEffectiveDatabaseBackend(params: {
  mysqlConnected: boolean;
  googleConnected: boolean;
  preference: StorageModePreference;
}): EffectiveDatabaseBackend {
  const { mysqlConnected, googleConnected, preference } = params;
  if (preference === 'hostinger_mysql' && mysqlConnected) {
    return 'hostinger_mysql';
  }
  if (preference === 'google_cloud' && googleConnected) {
    return 'google_cloud';
  }
  if (preference === 'auto' && mysqlConnected) {
    return 'hostinger_mysql';
  }
  if (googleConnected) {
    return 'google_cloud';
  }
  if (mysqlConnected) {
    return 'hostinger_mysql';
  }
  return 'local';
}

export function buildHostingerEnvSnippet(opts?: {
  host?: string;
  port?: string;
  database?: string;
  user?: string;
}): string {
  return [
    `MYSQL_HOST="${opts?.host || 'localhost'}"`,
    `MYSQL_PORT="${opts?.port || '3306'}"`,
    `MYSQL_DATABASE="${opts?.database || 'u123456789_avyinfra'}"`,
    `MYSQL_USER="${opts?.user || 'u123456789_avyadmin'}"`,
    'MYSQL_PASSWORD="YOUR_HOSTINGER_MYSQL_PASSWORD"',
    'MYSQL_SSL="false"',
  ].join('\n');
}

export async function fetchHostingerDbStatus(): Promise<HostingerDbStatus | null> {
  try {
    const res = await fetch('/api/db/status', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as HostingerDbStatus;
  } catch {
    return null;
  }
}

export async function fetchHostingerBranding(): Promise<{
  mysqlConfigured: boolean;
  connected: boolean;
  hasWorkspaceData?: boolean;
  branding: { companyName: string; tagline: string; logoDataUrl: string } | null;
} | null> {
  try {
    const res = await fetch('/api/db/branding', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as {
      mysqlConfigured: boolean;
      connected: boolean;
      hasWorkspaceData?: boolean;
      branding: { companyName: string; tagline: string; logoDataUrl: string } | null;
    };
  } catch {
    return null;
  }
}

export async function authenticateHostingerLogin(params: {
  role: AuthRole;
  identifier: string;
  secret: string;
}): Promise<HostingerLoginResponse> {
  const res = await fetch('/api/db/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as HostingerLoginResponse;
  return data;
}

export async function authenticateHostingerGoogle(
  idToken: string
): Promise<HostingerGoogleAuthResponse> {
  const res = await fetch('/api/db/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  return (await res.json()) as HostingerGoogleAuthResponse;
}

export async function loadHostingerWorkspace(dbToken: string): Promise<{
  exists: boolean;
  version: number;
  ownerEmail: string;
  updatedAt: string | null;
  snapshot: WorkspaceSnapshot | null;
}> {
  const res = await fetch('/api/db/workspace', {
    headers: {
      Authorization: `Bearer ${dbToken}`,
    },
    cache: 'no-store',
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Hostinger MySQL load failed (${res.status}).`);
  }
  return (await res.json()) as {
    exists: boolean;
    version: number;
    ownerEmail: string;
    updatedAt: string | null;
    snapshot: WorkspaceSnapshot | null;
  };
}

export async function saveHostingerWorkspace(params: {
  dbToken: string;
  snapshot: WorkspaceSnapshot;
  summary?: string;
  eventType?: string;
}): Promise<{ ok: boolean; version: number; updatedAt: string }> {
  const res = await fetch('/api/db/workspace', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.dbToken}`,
    },
    body: JSON.stringify({
      snapshot: params.snapshot,
      summary: params.summary,
      eventType: params.eventType,
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Hostinger MySQL save failed (${res.status}).`);
  }
  return (await res.json()) as { ok: boolean; version: number; updatedAt: string };
}

export async function fetchHostingerSyncAudit(
  dbToken: string
): Promise<HostingerSyncAuditEntry[]> {
  const res = await fetch('/api/db/audit', {
    headers: {
      Authorization: `Bearer ${dbToken}`,
    },
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { entries?: HostingerSyncAuditEntry[] };
  return Array.isArray(data.entries) ? data.entries : [];
}
