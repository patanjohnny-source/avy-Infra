export const FIRESTORE_PRICING_URL =
  'https://firebase.google.com/pricing#cloud-firestore';

export const COLLECTION_READ_LIMITS: Record<string, number> = {
  company_profiles: 5,
  projects: 100,
  towers: 250,
  flats: 1500,
  employees: 400,
  employee_docs: 150,
  employee_backups: 100,
  deployments: 400,
  assignments: 600,
  attendance: 1200,
  advances: 800,
  expenses: 600,
  settlements: 400,
  site_logs: 200,
  billing_docs: 200,
  company_documents: 150,
  team_messages: 150,
  payment_deletion_logs: 200,
  photo_reports: 150,
  photo_report_items: 250,
  qr_passes: 400,
  machinery_allotments: 250,
  machinery_stock: 200,
  supervisor_machinery_issues: 250,
  flat_material_plans: 600,
  qc_inspections: 400,
};

export function buildFirestoreUpgradeUrl(
  projectId: string,
  firestoreDatabaseId: string
): string {
  const cleanProject = String(projectId || '').trim();
  const cleanDb = String(firestoreDatabaseId || '(default)').trim() || '(default)';
  return `https://console.firebase.google.com/project/${encodeURIComponent(
    cleanProject
  )}/firestore/databases/${encodeURIComponent(cleanDb)}/data?openUpgradeDialog=true`;
}

function collectErrorText(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error) {
    const maybeCode = (error as Error & { code?: unknown }).code;
    const codePart = typeof maybeCode === 'string' ? `${maybeCode} ` : '';
    return `${codePart}${error.message}`;
  }
  if (typeof error === 'object') {
    const obj = error as Record<string, unknown>;
    const codePart = typeof obj.code === 'string' ? `${obj.code} ` : '';
    const msgPart = typeof obj.message === 'string' ? obj.message : '';
    const errPart = typeof obj.error === 'string' ? obj.error : '';
    const combined = `${codePart}${msgPart} ${errPart}`.trim();
    if (combined) return combined;
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

export function isFirestoreQuotaError(error: unknown): boolean {
  const raw = collectErrorText(error).toLowerCase();
  if (!raw) return false;
  if (raw.includes('resource-exhausted') || raw.includes('resource_exhausted')) {
    return true;
  }
  if (raw.includes('quota limit exceeded') || raw.includes('quota exceeded')) {
    return true;
  }
  if (
    raw.includes('free daily read units') ||
    raw.includes('free daily write units') ||
    raw.includes('free tier database')
  ) {
    return true;
  }
  return false;
}

export function formatFirestoreQuotaNotice(): string {
  return 'Google Cloud daily free-tier read/write quota reached (resets daily at midnight Pacific). Your workspace has switched to Local / Hostinger storage so work continues uninterrupted.';
}

export function extractReadableSyncError(error: unknown): string {
  if (isFirestoreQuotaError(error)) {
    return formatFirestoreQuotaNotice();
  }
  const text = collectErrorText(error).trim();
  if (!text) return 'Cloud synchronization encountered an unexpected error.';

  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed?.error) {
        if (isFirestoreQuotaError(parsed.error)) {
          return formatFirestoreQuotaNotice();
        }
        return parsed.error;
      }
    } catch {
      // Fallback to raw text below
    }
  }
  return text;
}
