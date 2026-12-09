import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';

export interface MySqlResolvedConfig {
  configured: boolean;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  uriProvided: boolean;
}

export interface DbTokenPayload {
  sub: string;
  role: 'admin' | 'supervisor' | 'employee' | 'qc';
  displayName: string;
  email?: string;
  empCode?: string;
  employeeId?: string;
  assignedTowerIds?: string[];
  workspaceKey: string;
  exp: number;
}

export interface MySqlStatusSnapshot {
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

export interface SyncAuditEntry {
  id: number;
  workspaceKey: string;
  actorEmail: string;
  actorRole: string;
  eventType: string;
  summary: string;
  createdAt: string;
}

export const DEFAULT_WORKSPACE_KEY = 'default';

export const HOSTINGER_MYSQL_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS avy_workspaces (
    workspace_key VARCHAR(128) NOT NULL PRIMARY KEY,
    owner_email VARCHAR(190) NOT NULL DEFAULT '',
    owner_name VARCHAR(120) NOT NULL DEFAULT '',
    auth_provider VARCHAR(32) NOT NULL DEFAULT 'local',
    version BIGINT NOT NULL DEFAULT 1,
    snapshot_json LONGTEXT NOT NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS avy_projects (
    workspace_key VARCHAR(128) NOT NULL,
    id VARCHAR(128) NOT NULL,
    name VARCHAR(160) NOT NULL,
    location VARCHAR(200) NOT NULL DEFAULT '',
    client_name VARCHAR(160) NOT NULL DEFAULT '',
    status VARCHAR(32) NOT NULL DEFAULT 'active',
    start_date VARCHAR(32) NOT NULL DEFAULT '',
    finish_date VARCHAR(32) NOT NULL DEFAULT '',
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (workspace_key, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS avy_employees (
    workspace_key VARCHAR(128) NOT NULL,
    id VARCHAR(128) NOT NULL,
    emp_code VARCHAR(48) NOT NULL,
    full_name VARCHAR(140) NOT NULL,
    role VARCHAR(64) NOT NULL,
    phone VARCHAR(32) NOT NULL DEFAULT '',
    daily_rate DECIMAL(12,2) NOT NULL DEFAULT 0,
    status VARCHAR(32) NOT NULL DEFAULT 'active',
    current_project_id VARCHAR(128) NOT NULL DEFAULT '',
    current_tower_id VARCHAR(128) NOT NULL DEFAULT '',
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (workspace_key, id),
    KEY idx_emp_code (workspace_key, emp_code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS avy_attendance (
    workspace_key VARCHAR(128) NOT NULL,
    id VARCHAR(128) NOT NULL,
    att_date VARCHAR(24) NOT NULL,
    employee_id VARCHAR(128) NOT NULL,
    emp_code VARCHAR(48) NOT NULL DEFAULT '',
    employee_name VARCHAR(140) NOT NULL DEFAULT '',
    project_id VARCHAR(128) NOT NULL DEFAULT '',
    tower_id VARCHAR(128) NOT NULL DEFAULT '',
    status VARCHAR(24) NOT NULL,
    in_time VARCHAR(16) NOT NULL DEFAULT '',
    out_time VARCHAR(16) NOT NULL DEFAULT '',
    overtime_hours DECIMAL(6,2) NOT NULL DEFAULT 0,
    daily_wage_earned DECIMAL(12,2) NOT NULL DEFAULT 0,
    overtime_pay_earned DECIMAL(12,2) NOT NULL DEFAULT 0,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (workspace_key, id),
    KEY idx_att_date (workspace_key, att_date),
    KEY idx_att_emp (workspace_key, employee_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS avy_advances (
    workspace_key VARCHAR(128) NOT NULL,
    id VARCHAR(128) NOT NULL,
    adv_date VARCHAR(24) NOT NULL,
    employee_id VARCHAR(128) NOT NULL,
    emp_code VARCHAR(48) NOT NULL DEFAULT '',
    employee_name VARCHAR(140) NOT NULL DEFAULT '',
    advance_type VARCHAR(48) NOT NULL,
    amount DECIMAL(12,2) NOT NULL DEFAULT 0,
    payment_mode VARCHAR(32) NOT NULL DEFAULT 'cash',
    approval_status VARCHAR(32) NOT NULL DEFAULT 'approved',
    notes VARCHAR(400) NOT NULL DEFAULT '',
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (workspace_key, id),
    KEY idx_adv_date (workspace_key, adv_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS avy_expenses (
    workspace_key VARCHAR(128) NOT NULL,
    id VARCHAR(128) NOT NULL,
    exp_date VARCHAR(24) NOT NULL,
    project_id VARCHAR(128) NOT NULL DEFAULT '',
    tower_id VARCHAR(128) NOT NULL DEFAULT '',
    category VARCHAR(64) NOT NULL,
    description VARCHAR(240) NOT NULL DEFAULT '',
    amount DECIMAL(12,2) NOT NULL DEFAULT 0,
    payment_mode VARCHAR(32) NOT NULL DEFAULT 'cash',
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (workspace_key, id),
    KEY idx_exp_date (workspace_key, exp_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS avy_settlements (
    workspace_key VARCHAR(128) NOT NULL,
    id VARCHAR(128) NOT NULL,
    employee_id VARCHAR(128) NOT NULL,
    emp_code VARCHAR(48) NOT NULL DEFAULT '',
    employee_name VARCHAR(140) NOT NULL DEFAULT '',
    period_start VARCHAR(24) NOT NULL DEFAULT '',
    period_end VARCHAR(24) NOT NULL DEFAULT '',
    net_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
    settled_date VARCHAR(24) NOT NULL DEFAULT '',
    payment_mode VARCHAR(32) NOT NULL DEFAULT 'upi',
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (workspace_key, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS avy_sync_audit (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    workspace_key VARCHAR(128) NOT NULL,
    actor_email VARCHAR(190) NOT NULL DEFAULT '',
    actor_role VARCHAR(32) NOT NULL DEFAULT 'admin',
    event_type VARCHAR(48) NOT NULL,
    summary VARCHAR(300) NOT NULL DEFAULT '',
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_audit_ws (workspace_key, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export function resolveMySqlConfig(
  env: Record<string, string | undefined> = process.env
): MySqlResolvedConfig {
  const rawUrl = (env.DATABASE_URL || env.MYSQL_URL || '').trim();
  if (rawUrl && rawUrl.startsWith('mysql')) {
    try {
      const parsed = new URL(rawUrl);
      const dbName = parsed.pathname.replace(/^\/+/, '');
      const sslParam = (parsed.searchParams.get('ssl') || parsed.searchParams.get('ssl-mode') || '').toLowerCase();
      const sslEnabled =
        sslParam === 'true' ||
        sslParam === '1' ||
        sslParam === 'required' ||
        (env.MYSQL_SSL || '').trim().toLowerCase() === 'true';
      if (parsed.hostname && dbName) {
        return {
          configured: true,
          host: parsed.hostname,
          port: Number(parsed.port) || 3306,
          database: decodeURIComponent(dbName),
          user: decodeURIComponent(parsed.username || ''),
          password: decodeURIComponent(parsed.password || ''),
          ssl: sslEnabled,
          uriProvided: true,
        };
      }
    } catch {
      // Fall back to individual MYSQL_* env variables
    }
  }

  const host = (env.MYSQL_HOST || env.DB_HOST || '').trim();
  const database = (env.MYSQL_DATABASE || env.DB_NAME || '').trim();
  const user = (env.MYSQL_USER || env.DB_USER || '').trim();
  const password = env.MYSQL_PASSWORD ?? env.DB_PASSWORD ?? '';
  const portRaw = Number((env.MYSQL_PORT || env.DB_PORT || '3306').trim());
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 3306;
  const sslRaw = (env.MYSQL_SSL || '').trim().toLowerCase();
  const ssl = sslRaw === 'true' || sslRaw === '1' || sslRaw === 'required';

  return {
    configured: Boolean(host && database && user),
    host,
    port,
    database,
    user,
    password,
    ssl,
    uriProvided: false,
  };
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

export function createDbToken(payload: Omit<DbTokenPayload, 'exp'>, secret: string, ttlSeconds = 86400): string {
  const fullPayload: DbTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', secret).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyDbToken(token: string, secret: string): DbTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = base64UrlEncode(crypto.createHmac('sha256', secret).update(body).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(body).toString('utf8')) as DbTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (
      parsed.role !== 'admin' &&
      parsed.role !== 'supervisor' &&
      parsed.role !== 'employee' &&
      parsed.role !== 'qc'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeWorkspaceSnapshotForStorage(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.companyProfile || typeof obj.companyProfile !== 'object') return null;

  const arrayKeys = [
    'projects',
    'towers',
    'flats',
    'employees',
    'employeeDocuments',
    'removedEmployees',
    'deployments',
    'assignments',
    'attendance',
    'advances',
    'expenses',
    'settlements',
    'dailySiteLogs',
    'billingDocuments',
    'companyDocuments',
    'teamMessages',
    'paymentDeletionLogs',
    'photoReports',
    'photoReportItems',
    'machineryAllotments',
    'machineryStock',
    'supervisorMachineryIssues',
    'flatMaterialPlans',
    'qcInspections',
  ];

  const out: Record<string, unknown> = {
    companyProfile: obj.companyProfile,
  };
  for (const key of arrayKeys) {
    out[key] = Array.isArray(obj[key]) ? obj[key] : [];
  }
  return out;
}

export function applyRoleWriteGuard(params: {
  role: 'admin' | 'supervisor' | 'employee' | 'qc';
  incoming: Record<string, unknown>;
  existing: Record<string, unknown> | null;
}): { allowed: boolean; snapshot?: Record<string, unknown>; error?: string } {
  if (params.role === 'employee') {
    return { allowed: false, error: 'Employee accounts have read-only access.' };
  }
  if (params.role === 'admin') {
    return { allowed: true, snapshot: params.incoming };
  }
  // Supervisor: cannot tamper with admin companyProfile credentials, billingDocuments, or paymentDeletionLogs
  if (!params.existing) {
    return { allowed: true, snapshot: params.incoming };
  }
  const protectedSnapshot: Record<string, unknown> = {
    ...params.incoming,
    companyProfile: params.existing.companyProfile,
    billingDocuments: Array.isArray(params.existing.billingDocuments)
      ? params.existing.billingDocuments
      : params.incoming.billingDocuments,
    settlements: Array.isArray(params.existing.settlements)
      ? params.existing.settlements
      : params.incoming.settlements,
    paymentDeletionLogs: Array.isArray(params.existing.paymentDeletionLogs)
      ? params.existing.paymentDeletionLogs
      : params.incoming.paymentDeletionLogs,
  };
  return { allowed: true, snapshot: protectedSnapshot };
}

function clampStr(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}

function numVal(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function extractRelationalRowsFromWorkspace(snapshot: Record<string, unknown>) {
  const projects = (Array.isArray(snapshot.projects) ? snapshot.projects : [])
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object' && typeof (p as Record<string, unknown>).id === 'string'))
    .map((p) => ({
      id: clampStr(p.id, 128),
      name: clampStr(p.name, 160) || 'Project',
      location: clampStr(p.location, 200),
      client_name: clampStr(p.clientName, 160),
      status: clampStr(p.status, 32) || 'active',
      start_date: clampStr(p.startDate, 32),
      finish_date: clampStr(p.finishDate, 32),
    }));

  const employees = (Array.isArray(snapshot.employees) ? snapshot.employees : [])
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object' && typeof (e as Record<string, unknown>).id === 'string'))
    .map((e) => ({
      id: clampStr(e.id, 128),
      emp_code: clampStr(e.empCode, 48) || 'EMP',
      full_name: clampStr(e.fullName, 140) || 'Worker',
      role: clampStr(e.role, 64) || 'Mason',
      phone: clampStr(e.phone, 32),
      daily_rate: numVal(e.dailyRate),
      status: clampStr(e.status, 32) || 'active',
      current_project_id: clampStr(e.currentProjectId, 128),
      current_tower_id: clampStr(e.currentTowerId, 128),
    }));

  const attendance = (Array.isArray(snapshot.attendance) ? snapshot.attendance : [])
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && typeof (a as Record<string, unknown>).id === 'string'))
    .map((a) => ({
      id: clampStr(a.id, 128),
      att_date: clampStr(a.date, 24),
      employee_id: clampStr(a.employeeId, 128),
      emp_code: clampStr(a.empCode, 48),
      employee_name: clampStr(a.employeeName, 140),
      project_id: clampStr(a.projectId, 128),
      tower_id: clampStr(a.towerId, 128),
      status: clampStr(a.status, 24) || 'present',
      in_time: clampStr(a.inTime, 16),
      out_time: clampStr(a.outTime, 16),
      overtime_hours: numVal(a.overtimeHours),
      daily_wage_earned: numVal(a.dailyWageEarned),
      overtime_pay_earned: numVal(a.overtimePayEarned),
    }));

  const advances = (Array.isArray(snapshot.advances) ? snapshot.advances : [])
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && typeof (a as Record<string, unknown>).id === 'string'))
    .map((a) => ({
      id: clampStr(a.id, 128),
      adv_date: clampStr(a.date, 24),
      employee_id: clampStr(a.employeeId, 128),
      emp_code: clampStr(a.empCode, 48),
      employee_name: clampStr(a.employeeName, 140),
      advance_type: clampStr(a.advanceType, 48) || 'cash_advance',
      amount: numVal(a.amount),
      payment_mode: clampStr(a.paymentMode, 32) || 'cash',
      approval_status: clampStr(a.approvalStatus, 32) || 'approved',
      notes: clampStr(a.notes, 400),
    }));

  const expenses = (Array.isArray(snapshot.expenses) ? snapshot.expenses : [])
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object' && typeof (e as Record<string, unknown>).id === 'string'))
    .map((e) => ({
      id: clampStr(e.id, 128),
      exp_date: clampStr(e.date, 24),
      project_id: clampStr(e.projectId, 128),
      tower_id: clampStr(e.towerId, 128),
      category: clampStr(e.category, 64) || 'other',
      description: clampStr(e.description, 240),
      amount: numVal(e.amount),
      payment_mode: clampStr(e.paymentMode, 32) || 'cash',
    }));

  const settlements = (Array.isArray(snapshot.settlements) ? snapshot.settlements : [])
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && typeof (s as Record<string, unknown>).id === 'string'))
    .map((s) => ({
      id: clampStr(s.id, 128),
      employee_id: clampStr(s.employeeId, 128),
      emp_code: clampStr(s.empCode, 48),
      employee_name: clampStr(s.employeeName, 140),
      period_start: clampStr(s.periodStart, 24),
      period_end: clampStr(s.periodEnd, 24),
      net_paid: numVal(s.netPaid),
      settled_date: clampStr(s.settledDate, 24),
      payment_mode: clampStr(s.paymentMode, 32) || 'upi',
    }));

  return { projects, employees, attendance, advances, expenses, settlements };
}

export class HostingerMySqlStore {
  private pool: Pool | null = null;
  private schemaReady = false;
  private lastError: string | null = null;

  getConfig(): MySqlResolvedConfig {
    return resolveMySqlConfig(process.env);
  }

  private getOrCreatePool(): Pool | null {
    const cfg = this.getConfig();
    if (!cfg.configured) return null;
    if (!this.pool) {
      this.pool = mysql.createPool({
        host: cfg.host,
        port: cfg.port,
        database: cfg.database,
        user: cfg.user,
        password: cfg.password,
        ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
        waitForConnections: true,
        connectionLimit: 5,
        queueLimit: 0,
        connectTimeout: 8000,
        enableKeepAlive: true,
      });
    }
    return this.pool;
  }

  async ensureConnectedAndSchema(): Promise<boolean> {
    const pool = this.getOrCreatePool();
    if (!pool) return false;
    try {
      await pool.execute('SELECT 1');
      if (!this.schemaReady) {
        for (const stmt of HOSTINGER_MYSQL_SCHEMA_STATEMENTS) {
          await pool.execute(stmt);
        }
        this.schemaReady = true;
      }
      this.lastError = null;
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return false;
    }
  }

  async getStatus(workspaceKey = DEFAULT_WORKSPACE_KEY): Promise<MySqlStatusSnapshot> {
    const cfg = this.getConfig();
    if (!cfg.configured) {
      return {
        mysqlConfigured: false,
        connected: false,
        host: '',
        port: 3306,
        database: '',
        hasWorkspaceData: false,
        version: 0,
        ownerEmail: '',
        lastUpdatedAt: null,
        lastError: null,
      };
    }

    const connected = await this.ensureConnectedAndSchema();
    if (!connected || !this.pool) {
      return {
        mysqlConfigured: true,
        connected: false,
        host: cfg.host,
        port: cfg.port,
        database: cfg.database,
        hasWorkspaceData: false,
        version: 0,
        ownerEmail: '',
        lastUpdatedAt: null,
        lastError: this.lastError,
      };
    }

    try {
      const [rows] = await this.pool.execute<RowDataPacket[]>(
        'SELECT version, owner_email, updated_at FROM avy_workspaces WHERE workspace_key = ? LIMIT 1',
        [workspaceKey]
      );
      const row = rows[0];
      return {
        mysqlConfigured: true,
        connected: true,
        host: cfg.host,
        port: cfg.port,
        database: cfg.database,
        hasWorkspaceData: Boolean(row),
        version: row ? Number(row.version) || 1 : 0,
        ownerEmail: row ? String(row.owner_email || '') : '',
        lastUpdatedAt: row && row.updated_at ? new Date(row.updated_at).toISOString() : null,
        lastError: null,
      };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return {
        mysqlConfigured: true,
        connected: false,
        host: cfg.host,
        port: cfg.port,
        database: cfg.database,
        hasWorkspaceData: false,
        version: 0,
        ownerEmail: '',
        lastUpdatedAt: null,
        lastError: this.lastError,
      };
    }
  }

  async loadWorkspace(workspaceKey = DEFAULT_WORKSPACE_KEY): Promise<{
    exists: boolean;
    version: number;
    ownerEmail: string;
    updatedAt: string | null;
    snapshot: Record<string, unknown> | null;
  }> {
    const ready = await this.ensureConnectedAndSchema();
    if (!ready || !this.pool) {
      throw new Error(this.lastError || 'Hostinger MySQL database is not connected.');
    }

    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT version, owner_email, snapshot_json, updated_at FROM avy_workspaces WHERE workspace_key = ? LIMIT 1',
      [workspaceKey]
    );
    const row = rows[0];
    if (!row) {
      return { exists: false, version: 0, ownerEmail: '', updatedAt: null, snapshot: null };
    }
    const parsed = JSON.parse(String(row.snapshot_json || '{}')) as Record<string, unknown>;
    return {
      exists: true,
      version: Number(row.version) || 1,
      ownerEmail: String(row.owner_email || ''),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      snapshot: parsed,
    };
  }

  async getBranding(workspaceKey = DEFAULT_WORKSPACE_KEY): Promise<{
    companyName: string;
    tagline: string;
    logoDataUrl: string;
  } | null> {
    const ready = await this.ensureConnectedAndSchema();
    if (!ready || !this.pool) return null;
    try {
      const ws = await this.loadWorkspace(workspaceKey);
      if (!ws.exists || !ws.snapshot) return null;
      const cp = ws.snapshot.companyProfile as Record<string, unknown> | undefined;
      if (!cp) return null;
      return {
        companyName: typeof cp.companyName === 'string' ? cp.companyName : 'AVY INFRA',
        tagline: typeof cp.tagline === 'string' ? cp.tagline : 'Tile Laying & Workforce Operations',
        logoDataUrl: typeof cp.logoDataUrl === 'string' ? cp.logoDataUrl : '',
      };
    } catch {
      return null;
    }
  }

  async saveWorkspace(params: {
    workspaceKey?: string;
    ownerEmail?: string;
    ownerName?: string;
    authProvider?: string;
    actorRole?: string;
    eventType?: string;
    summary?: string;
    snapshot: Record<string, unknown>;
  }): Promise<{ version: number; updatedAt: string }> {
    const workspaceKey = params.workspaceKey || DEFAULT_WORKSPACE_KEY;
    const ready = await this.ensureConnectedAndSchema();
    if (!ready || !this.pool) {
      throw new Error(this.lastError || 'Hostinger MySQL database is not connected.');
    }

    const cleanSnapshot = sanitizeWorkspaceSnapshotForStorage(params.snapshot);
    if (!cleanSnapshot) {
      throw new Error('Invalid workspace payload.');
    }

    const jsonText = JSON.stringify(cleanSnapshot);
    const relational = extractRelationalRowsFromWorkspace(cleanSnapshot);
    const conn: PoolConnection = await this.pool.getConnection();

    try {
      await conn.beginTransaction();

      await conn.execute(
        `INSERT INTO avy_workspaces (workspace_key, owner_email, owner_name, auth_provider, version, snapshot_json)
         VALUES (?, ?, ?, ?, 1, ?)
         ON DUPLICATE KEY UPDATE
           owner_email = IF(VALUES(owner_email) <> '', VALUES(owner_email), owner_email),
           owner_name = IF(VALUES(owner_name) <> '', VALUES(owner_name), owner_name),
           auth_provider = IF(VALUES(auth_provider) <> '', VALUES(auth_provider), auth_provider),
           version = version + 1,
           snapshot_json = VALUES(snapshot_json)`,
        [
          workspaceKey,
          clampStr(params.ownerEmail, 190),
          clampStr(params.ownerName, 120),
          clampStr(params.authProvider, 32) || 'workspace',
          jsonText,
        ]
      );

      await conn.execute('DELETE FROM avy_projects WHERE workspace_key = ?', [workspaceKey]);
      for (const p of relational.projects) {
        await conn.execute(
          `INSERT INTO avy_projects (workspace_key, id, name, location, client_name, status, start_date, finish_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [workspaceKey, p.id, p.name, p.location, p.client_name, p.status, p.start_date, p.finish_date]
        );
      }

      await conn.execute('DELETE FROM avy_employees WHERE workspace_key = ?', [workspaceKey]);
      for (const e of relational.employees) {
        await conn.execute(
          `INSERT INTO avy_employees (workspace_key, id, emp_code, full_name, role, phone, daily_rate, status, current_project_id, current_tower_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            workspaceKey,
            e.id,
            e.emp_code,
            e.full_name,
            e.role,
            e.phone,
            e.daily_rate,
            e.status,
            e.current_project_id,
            e.current_tower_id,
          ]
        );
      }

      await conn.execute('DELETE FROM avy_attendance WHERE workspace_key = ?', [workspaceKey]);
      for (const a of relational.attendance) {
        await conn.execute(
          `INSERT INTO avy_attendance (workspace_key, id, att_date, employee_id, emp_code, employee_name, project_id, tower_id, status, in_time, out_time, overtime_hours, daily_wage_earned, overtime_pay_earned)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            workspaceKey,
            a.id,
            a.att_date,
            a.employee_id,
            a.emp_code,
            a.employee_name,
            a.project_id,
            a.tower_id,
            a.status,
            a.in_time,
            a.out_time,
            a.overtime_hours,
            a.daily_wage_earned,
            a.overtime_pay_earned,
          ]
        );
      }

      await conn.execute('DELETE FROM avy_advances WHERE workspace_key = ?', [workspaceKey]);
      for (const adv of relational.advances) {
        await conn.execute(
          `INSERT INTO avy_advances (workspace_key, id, adv_date, employee_id, emp_code, employee_name, advance_type, amount, payment_mode, approval_status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            workspaceKey,
            adv.id,
            adv.adv_date,
            adv.employee_id,
            adv.emp_code,
            adv.employee_name,
            adv.advance_type,
            adv.amount,
            adv.payment_mode,
            adv.approval_status,
            adv.notes,
          ]
        );
      }

      await conn.execute('DELETE FROM avy_expenses WHERE workspace_key = ?', [workspaceKey]);
      for (const exp of relational.expenses) {
        await conn.execute(
          `INSERT INTO avy_expenses (workspace_key, id, exp_date, project_id, tower_id, category, description, amount, payment_mode)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            workspaceKey,
            exp.id,
            exp.exp_date,
            exp.project_id,
            exp.tower_id,
            exp.category,
            exp.description,
            exp.amount,
            exp.payment_mode,
          ]
        );
      }

      await conn.execute('DELETE FROM avy_settlements WHERE workspace_key = ?', [workspaceKey]);
      for (const s of relational.settlements) {
        await conn.execute(
          `INSERT INTO avy_settlements (workspace_key, id, employee_id, emp_code, employee_name, period_start, period_end, net_paid, settled_date, payment_mode)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            workspaceKey,
            s.id,
            s.employee_id,
            s.emp_code,
            s.employee_name,
            s.period_start,
            s.period_end,
            s.net_paid,
            s.settled_date,
            s.payment_mode,
          ]
        );
      }

      await conn.execute(
        `INSERT INTO avy_sync_audit (workspace_key, actor_email, actor_role, event_type, summary)
         VALUES (?, ?, ?, ?, ?)`,
        [
          workspaceKey,
          clampStr(params.ownerEmail, 190),
          clampStr(params.actorRole, 32) || 'admin',
          clampStr(params.eventType, 48) || 'workspace_save',
          clampStr(params.summary, 300) ||
            `Saved ${relational.projects.length} projects, ${relational.employees.length} crew, ${relational.attendance.length} attendance`,
        ]
      );

      const [verRows] = await conn.execute<RowDataPacket[]>(
        'SELECT version, updated_at FROM avy_workspaces WHERE workspace_key = ? LIMIT 1',
        [workspaceKey]
      );

      await conn.commit();
      return {
        version: Number(verRows[0]?.version) || 1,
        updatedAt: verRows[0]?.updated_at
          ? new Date(verRows[0].updated_at).toISOString()
          : new Date().toISOString(),
      };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async getRecentSyncAudit(workspaceKey = DEFAULT_WORKSPACE_KEY, limit = 20): Promise<SyncAuditEntry[]> {
    const ready = await this.ensureConnectedAndSchema();
    if (!ready || !this.pool) return [];
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT id, workspace_key, actor_email, actor_role, event_type, summary, created_at
       FROM avy_sync_audit
       WHERE workspace_key = ?
       ORDER BY id DESC
       LIMIT ${safeLimit}`,
      [workspaceKey]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      workspaceKey: String(r.workspace_key || workspaceKey),
      actorEmail: String(r.actor_email || ''),
      actorRole: String(r.actor_role || ''),
      eventType: String(r.event_type || ''),
      summary: String(r.summary || ''),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
    }));
  }
}
