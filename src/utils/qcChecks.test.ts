import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFlatQcLatestMap, computeQcSummaryStats } from './qcChecks.ts';
import type { QcInspectionRecord } from '../types/avy.ts';

test('computes QC pass/open/rectified metrics and groups latest checks by flat', () => {
  const records: QcInspectionRecord[] = [
    {
      id: 'q1',
      ownerId: 'o1',
      projectId: 'p1',
      projectName: 'Skyline',
      towerId: 't1',
      towerName: 'Tower A',
      flatId: 'f1',
      floorNumber: 1,
      floorLabel: '1st Floor',
      unitNumber: 'A-101',
      zoneKey: 'hall_flooring',
      zoneLabel: 'Hall Flooring',
      inspectionDate: '2026-12-08',
      inspectedAt: '2026-12-08T09:00:00Z',
      inspectorName: 'Deepak Nair',
      inspectorRole: 'qc',
      status: 'pass',
      notes: 'Verified line & level',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'q2',
      ownerId: 'o1',
      projectId: 'p1',
      projectName: 'Skyline',
      towerId: 't1',
      towerName: 'Tower A',
      flatId: 'f1',
      floorNumber: 1,
      floorLabel: '1st Floor',
      unitNumber: 'A-101',
      zoneKey: 'dado',
      zoneLabel: 'Bathroom Dado',
      inspectionDate: '2026-12-08',
      inspectedAt: '2026-12-08T11:00:00Z',
      inspectorName: 'Deepak Nair',
      inspectorRole: 'qc',
      status: 'issue_raised',
      issueTitle: 'Hollow tile near corner',
      notes: 'Re-fix marked tile',
      createdAt: '',
      updatedAt: '',
    },
  ];
  const stats = computeQcSummaryStats(records);
  assert.equal(stats.totalChecks, 2);
  assert.equal(stats.passedCount, 1);
  assert.equal(stats.openIssuesCount, 1);
  assert.equal(stats.passRatePct, 50);

  const grouped = buildFlatQcLatestMap(records);
  assert.equal(grouped.get('f1')?.[0].id, 'q2');
});
