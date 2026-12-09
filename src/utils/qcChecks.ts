import type { QcInspectionRecord } from '../types/avy';

export interface QcSummaryStats {
  totalChecks: number;
  passedCount: number;
  openIssuesCount: number;
  rectifiedCount: number;
  passRatePct: number;
}

export function computeQcSummaryStats(records: QcInspectionRecord[]): QcSummaryStats {
  const totalChecks = records.length;
  let passedCount = 0;
  let openIssuesCount = 0;
  let rectifiedCount = 0;

  for (const r of records) {
    if (r.status === 'pass') passedCount += 1;
    else if (r.status === 'issue_raised') openIssuesCount += 1;
    else if (r.status === 'rectified') rectifiedCount += 1;
  }

  const resolvedCount = passedCount + rectifiedCount;
  const passRatePct = totalChecks > 0 ? Math.round((resolvedCount / totalChecks) * 100) : 0;

  return {
    totalChecks,
    passedCount,
    openIssuesCount,
    rectifiedCount,
    passRatePct,
  };
}

export function buildFlatQcLatestMap(
  records: QcInspectionRecord[]
): Map<string, QcInspectionRecord[]> {
  const map = new Map<string, QcInspectionRecord[]>();
  const sorted = [...records].sort((a, b) =>
    (b.inspectedAt || b.createdAt).localeCompare(a.inspectedAt || a.createdAt)
  );
  for (const rec of sorted) {
    const arr = map.get(rec.flatId) || [];
    arr.push(rec);
    map.set(rec.flatId, arr);
  }
  return map;
}
