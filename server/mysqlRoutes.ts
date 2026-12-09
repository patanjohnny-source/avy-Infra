import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  DEFAULT_WORKSPACE_KEY,
  HOSTINGER_MYSQL_SCHEMA_STATEMENTS,
  HostingerMySqlStore,
  applyRoleWriteGuard,
  createDbToken,
  sanitizeWorkspaceSnapshotForStorage,
  verifyDbToken,
  type DbTokenPayload,
} from './mysqlDb.ts';

const DEFAULT_ADMIN_USERNAME = 'admin';
const DEFAULT_ADMIN_PASSWORD = 'admin123';
const DEFAULT_USER_PIN = '1234';

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function readFirebaseProjectId(rootDir: string): string {
  try {
    const raw = fs.readFileSync(path.join(rootDir, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    return '';
  }
}

async function fetchGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google public certificates (${resp.status}).`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = { certs, expiresAt: now + maxAgeMs };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const padded =
      segment.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((segment.length + 3) % 4);
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdToken(
  idToken: string,
  expectedProjectId: string
): Promise<{ uid: string; email: string; name: string } | null> {
  if (!idToken || !expectedProjectId) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadB64);

  if (!header || !payload || header.alg !== 'RS256' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== expectedProjectId ||
    payload.iss !== `https://securetoken.google.com/${expectedProjectId}` ||
    typeof payload.sub !== 'string' ||
    !payload.sub.trim() ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    payload.email_verified !== true ||
    typeof payload.email !== 'string' ||
    !payload.email.trim()
  ) {
    return null;
  }

  const certs = await fetchGoogleSecureTokenCerts();
  const pem = certs[header.kid];
  if (!pem) return null;

  const sigBuf = Buffer.from(
    sigB64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((sigB64.length + 3) % 4),
    'base64'
  );
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(pem, sigBuf)) {
    return null;
  }

  return {
    uid: payload.sub.trim(),
    email: payload.email.trim(),
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : payload.email.trim(),
  };
}

function normalizePhone(phone?: unknown): string {
  return typeof phone === 'string' ? phone.replace(/\D/g, '').slice(-10) : '';
}

function authenticateAgainstSnapshot(params: {
  role: 'admin' | 'supervisor' | 'employee' | 'qc';
  identifier: string;
  secret: string;
  snapshot: Record<string, unknown> | null;
}):
  | {
      ok: true;
      session: {
        role: 'admin' | 'supervisor' | 'employee' | 'qc';
        displayName: string;
        employeeId?: string;
        empCode?: string;
        assignedTowerIds: string[];
        loginAt: string;
      };
    }
  | { ok: false; error: string } {
  const cleanId = params.identifier.trim();
  const cleanSecret = params.secret.trim();
  const cp = (params.snapshot?.companyProfile as Record<string, unknown> | undefined) || {};
  const employees = Array.isArray(params.snapshot?.employees)
    ? (params.snapshot?.employees as Array<Record<string, unknown>>)
    : [];
  const towers = Array.isArray(params.snapshot?.towers)
    ? (params.snapshot?.towers as Array<Record<string, unknown>>)
    : [];

  if (!cleanId || !cleanSecret) {
    return { ok: false, error: 'Username/ID and password/PIN are required.' };
  }

  if (params.role === 'admin') {
    const expectedUser = (
      typeof cp.adminUsername === 'string' && cp.adminUsername.trim()
        ? cp.adminUsername
        : DEFAULT_ADMIN_USERNAME
    )
      .trim()
      .toLowerCase();
    const hrEmail = typeof cp.hrEmail === 'string' ? cp.hrEmail.trim().toLowerCase() : '';
    const expectedPass = (
      typeof cp.adminPassword === 'string' && cp.adminPassword.trim()
        ? cp.adminPassword
        : DEFAULT_ADMIN_PASSWORD
    ).trim();

    if (cleanId.toLowerCase() !== expectedUser && (!hrEmail || cleanId.toLowerCase() !== hrEmail)) {
      return { ok: false, error: 'Invalid Admin username or email.' };
    }
    if (cleanSecret !== expectedPass) {
      return { ok: false, error: 'Incorrect Admin password.' };
    }
    return {
      ok: true,
      session: {
        role: 'admin',
        displayName:
          typeof cp.signatoryName === 'string' && cp.signatoryName.trim()
            ? cp.signatoryName.trim()
            : 'AVY INFRA Admin',
        assignedTowerIds: [],
        loginAt: new Date().toISOString(),
      },
    };
  }

  if (
    params.role === 'qc' &&
    typeof cp.qcUsername === 'string' &&
    cp.qcUsername.trim() &&
    cleanId.toLowerCase() === cp.qcUsername.trim().toLowerCase()
  ) {
    const qcPass =
      typeof cp.qcPassword === 'string' && cp.qcPassword.trim()
        ? cp.qcPassword.trim()
        : DEFAULT_USER_PIN;
    if (cleanSecret !== qcPass) {
      return { ok: false, error: 'Incorrect QC Inspector password.' };
    }
    return {
      ok: true,
      session: {
        role: 'qc',
        displayName: 'QC Inspector',
        assignedTowerIds: [],
        loginAt: new Date().toISOString(),
      },
    };
  }

  const idLower = cleanId.toLowerCase();
  const idDigits = normalizePhone(cleanId);
  const matched = employees.find((emp) => {
    const code = typeof emp.empCode === 'string' ? emp.empCode.trim().toLowerCase() : '';
    const phoneDigits = normalizePhone(emp.phone);
    return code === idLower || Boolean(idDigits && phoneDigits === idDigits);
  });

  if (!matched) {
    return { ok: false, error: 'No employee found with that Employee ID or mobile number.' };
  }
  if (matched.status !== 'active') {
    return { ok: false, error: 'Employee account is marked inactive.' };
  }

  const expectedPin =
    typeof matched.loginPin === 'string' && matched.loginPin.trim()
      ? matched.loginPin.trim()
      : DEFAULT_USER_PIN;
  if (cleanSecret !== expectedPin) {
    return {
      ok: false,
      error: params.role === 'supervisor' ? 'Incorrect Supervisor PIN.' : 'Incorrect Employee PIN.',
    };
  }

  const empAssigned = Array.isArray(matched.assignedTowerIds)
    ? matched.assignedTowerIds.filter((x): x is string => typeof x === 'string')
    : [];

  if (params.role === 'supervisor') {
    const hasSupAccess = matched.role === 'Supervisor' || empAssigned.length > 0;
    if (!hasSupAccess) {
      return { ok: false, error: 'This employee does not have Supervisor access.' };
    }
    const validTowerIds = new Set(
      towers.map((t) => (typeof t.id === 'string' ? t.id : '')).filter(Boolean)
    );
    let assignedTowerIds = empAssigned.filter((id) => validTowerIds.size === 0 || validTowerIds.has(id));
    if (assignedTowerIds.length === 0 && typeof matched.currentTowerId === 'string' && matched.currentTowerId) {
      assignedTowerIds = [matched.currentTowerId];
    }
    if (assignedTowerIds.length === 0) {
      return { ok: false, error: 'No tower is currently assigned to this Supervisor.' };
    }
    return {
      ok: true,
      session: {
        role: 'supervisor',
        displayName: typeof matched.fullName === 'string' ? matched.fullName : 'Supervisor',
        employeeId: typeof matched.id === 'string' ? matched.id : undefined,
        empCode: typeof matched.empCode === 'string' ? matched.empCode : undefined,
        assignedTowerIds,
        loginAt: new Date().toISOString(),
      },
    };
  }

  if (params.role === 'qc') {
    const hasQcAccess =
      matched.role === 'QC Checker' ||
      matched.role === 'Engineer' ||
      matched.role === 'Supervisor';
    if (!hasQcAccess) {
      return { ok: false, error: 'This employee does not have QC Checking access.' };
    }
    const validTowerIds = new Set(
      towers.map((t) => (typeof t.id === 'string' ? t.id : '')).filter(Boolean)
    );
    const qcTowerIds = empAssigned.filter(
      (id) => validTowerIds.size === 0 || validTowerIds.has(id)
    );
    return {
      ok: true,
      session: {
        role: 'qc',
        displayName: typeof matched.fullName === 'string' ? matched.fullName : 'QC Inspector',
        employeeId: typeof matched.id === 'string' ? matched.id : undefined,
        empCode: typeof matched.empCode === 'string' ? matched.empCode : undefined,
        assignedTowerIds: qcTowerIds,
        loginAt: new Date().toISOString(),
      },
    };
  }

  return {
    ok: true,
    session: {
      role: 'employee',
      displayName: typeof matched.fullName === 'string' ? matched.fullName : 'Employee',
      employeeId: typeof matched.id === 'string' ? matched.id : undefined,
      empCode: typeof matched.empCode === 'string' ? matched.empCode : undefined,
      assignedTowerIds:
        typeof matched.currentTowerId === 'string' && matched.currentTowerId
          ? [matched.currentTowerId]
          : [],
      loginAt: new Date().toISOString(),
    },
  };
}

function sanitizeSnapshotForReadRole(
  snapshot: Record<string, unknown>,
  role: 'admin' | 'supervisor' | 'employee' | 'qc'
): Record<string, unknown> {
  if (role === 'admin') return snapshot;
  const cp = (snapshot.companyProfile as Record<string, unknown> | undefined) || {};
  const sanitizedProfile = {
    ...cp,
    adminPassword: '',
    adminEditPin: '',
    qcPassword: '',
  };
  const employees = Array.isArray(snapshot.employees)
    ? (snapshot.employees as Array<Record<string, unknown>>).map((emp) => ({
        ...emp,
        loginPin: '',
      }))
    : [];

  return {
    ...snapshot,
    companyProfile: sanitizedProfile,
    employees,
    ...(role === 'employee' || role === 'qc' ? { paymentDeletionLogs: [] } : {}),
  };
}

export function createMySqlRouter(mysqlStore: HostingerMySqlStore, rootDir: string) {
  const router = express.Router();
  const runtimeSecret = (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
  const firebaseProjectId = readFirebaseProjectId(rootDir);

  const readBearerToken = (req: express.Request): DbTokenPayload | null => {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const rawToken = authHeader.slice(7).trim();
    return verifyDbToken(rawToken, runtimeSecret);
  };

  router.get('/status', async (_req, res) => {
    try {
      const status = await mysqlStore.getStatus(DEFAULT_WORKSPACE_KEY);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        mysqlConfigured: mysqlStore.getConfig().configured,
        connected: false,
        lastError: err instanceof Error ? err.message : 'Unable to check MySQL status.',
      });
    }
  });

  router.get('/branding', async (_req, res) => {
    const status = await mysqlStore.getStatus(DEFAULT_WORKSPACE_KEY);
    if (!status.connected) {
      res.json({
        mysqlConfigured: status.mysqlConfigured,
        connected: false,
        branding: null,
      });
      return;
    }
    const branding = await mysqlStore.getBranding(DEFAULT_WORKSPACE_KEY);
    res.json({
      mysqlConfigured: status.mysqlConfigured,
      connected: true,
      hasWorkspaceData: status.hasWorkspaceData,
      branding,
    });
  });

  router.get('/schema.sql', (_req, res) => {
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="avy-infra-hostinger-mysql.sql"');
    res.send(`${HOSTINGER_MYSQL_SCHEMA_STATEMENTS.join(';\n\n')};\n`);
  });

  router.post('/auth/login', async (req, res) => {
    const { role, identifier, secret } = req.body as {
      role?: 'admin' | 'supervisor' | 'employee' | 'qc';
      identifier?: string;
      secret?: string;
    };

    if (role !== 'admin' && role !== 'supervisor' && role !== 'employee' && role !== 'qc') {
      res.status(400).json({ ok: false, error: 'Invalid login role.' });
      return;
    }

    try {
      const status = await mysqlStore.getStatus(DEFAULT_WORKSPACE_KEY);
      if (!status.connected) {
        res.status(503).json({
          ok: false,
          mysqlConnected: false,
          error: status.lastError || 'Hostinger MySQL is not configured on this server.',
        });
        return;
      }

      const loaded = await mysqlStore.loadWorkspace(DEFAULT_WORKSPACE_KEY);
      const authRes = authenticateAgainstSnapshot({
        role,
        identifier: identifier || '',
        secret: secret || '',
        snapshot: loaded.snapshot,
      });

      if (!authRes.ok) {
        res.status(401).json({ ok: false, error: authRes.error });
        return;
      }

      const dbToken = createDbToken(
        {
          sub: authRes.session.employeeId || authRes.session.role,
          role: authRes.session.role,
          displayName: authRes.session.displayName,
          empCode: authRes.session.empCode,
          employeeId: authRes.session.employeeId,
          assignedTowerIds: authRes.session.assignedTowerIds,
          workspaceKey: DEFAULT_WORKSPACE_KEY,
        },
        runtimeSecret
      );

      res.json({
        ok: true,
        dbToken,
        session: authRes.session,
        exists: loaded.exists,
        version: loaded.version,
        updatedAt: loaded.updatedAt,
        snapshot: loaded.snapshot
          ? sanitizeSnapshotForReadRole(loaded.snapshot, authRes.session.role)
          : null,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to authenticate against Hostinger MySQL.',
      });
    }
  });

  router.post('/auth/google', async (req, res) => {
    const { idToken } = req.body as { idToken?: string };
    if (!idToken || typeof idToken !== 'string') {
      res.status(400).json({ ok: false, error: 'Missing Google ID token.' });
      return;
    }
    if (!firebaseProjectId) {
      res.status(500).json({ ok: false, error: 'Firebase project configuration is missing on server.' });
      return;
    }

    try {
      const verified = await verifyFirebaseIdToken(idToken, firebaseProjectId);
      if (!verified) {
        res.status(401).json({ ok: false, error: 'Google token verification failed.' });
        return;
      }

      const dbToken = createDbToken(
        {
          sub: verified.uid,
          role: 'admin',
          displayName: verified.name,
          email: verified.email,
          workspaceKey: DEFAULT_WORKSPACE_KEY,
        },
        runtimeSecret
      );

      const status = await mysqlStore.getStatus(DEFAULT_WORKSPACE_KEY);
      res.json({
        ok: true,
        dbToken,
        email: verified.email,
        name: verified.name,
        uid: verified.uid,
        mysqlConnected: status.connected,
        hasWorkspaceData: status.hasWorkspaceData,
        version: status.version,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify Google login.',
      });
    }
  });

  router.get('/workspace', async (req, res) => {
    const token = readBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required to read Hostinger MySQL workspace.' });
      return;
    }

    try {
      const loaded = await mysqlStore.loadWorkspace(token.workspaceKey || DEFAULT_WORKSPACE_KEY);
      res.json({
        exists: loaded.exists,
        version: loaded.version,
        ownerEmail: loaded.ownerEmail,
        updatedAt: loaded.updatedAt,
        snapshot: loaded.snapshot ? sanitizeSnapshotForReadRole(loaded.snapshot, token.role) : null,
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to load workspace from Hostinger MySQL.',
      });
    }
  });

  router.put('/workspace', async (req, res) => {
    const token = readBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required to save to Hostinger MySQL.' });
      return;
    }

    const { snapshot, summary, eventType } = req.body as {
      snapshot?: unknown;
      summary?: string;
      eventType?: string;
    };

    const sanitized = sanitizeWorkspaceSnapshotForStorage(snapshot);
    if (!sanitized) {
      res.status(400).json({ error: 'Invalid workspace snapshot payload.' });
      return;
    }

    try {
      const existingLoaded = await mysqlStore.loadWorkspace(token.workspaceKey || DEFAULT_WORKSPACE_KEY);
      const guard = applyRoleWriteGuard({
        role: token.role,
        incoming: sanitized,
        existing: existingLoaded.snapshot,
      });

      if (!guard.allowed || !guard.snapshot) {
        res.status(403).json({ error: guard.error || 'Permission denied.' });
        return;
      }

      const saved = await mysqlStore.saveWorkspace({
        workspaceKey: token.workspaceKey || DEFAULT_WORKSPACE_KEY,
        ownerEmail: token.email || '',
        ownerName: token.displayName,
        authProvider: token.email ? 'google+hostinger' : 'hostinger',
        actorRole: token.role,
        eventType: typeof eventType === 'string' ? eventType : 'workspace_save',
        summary: typeof summary === 'string' ? summary : undefined,
        snapshot: guard.snapshot,
      });

      res.json({
        ok: true,
        version: saved.version,
        updatedAt: saved.updatedAt,
      });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to save workspace to Hostinger MySQL.',
      });
    }
  });

  router.get('/audit', async (req, res) => {
    const token = readBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (token.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required to inspect sync audit logs.' });
      return;
    }
    try {
      const entries = await mysqlStore.getRecentSyncAudit(token.workspaceKey || DEFAULT_WORKSPACE_KEY, 25);
      res.json({ entries });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to fetch sync audit logs.',
      });
    }
  });

  return router;
}
