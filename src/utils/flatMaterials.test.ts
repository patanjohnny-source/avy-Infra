import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultTileRequirementItems, evaluateFlatPreWorkReadiness } from './flatMaterials.ts';
import type { FlatMaterialPlan } from '../types/avy.ts';

test('creates default tile areas covering Flooring, Bathroom, Kitchen, Bathroom Dado, Utility Dado, Corridor', () => {
  const items = createDefaultTileRequirementItems('2 BHK');
  const areas = items.map((i) => i.areaName);
  assert.deepEqual(areas, [
    'Flooring',
    'Bathroom',
    'Kitchen',
    'Bathroom Dado',
    'Utility Dado',
    'Corridor',
  ]);
  assert.ok(items.every((i) => i.quantityPieces > 0 && i.tileSize));
});

test('evaluates pre-work readiness for tiles, cement, and chemical arrival', () => {
  const missingPlan = evaluateFlatPreWorkReadiness(null);
  assert.equal(missingPlan.hasPlan, false);
  assert.equal(missingPlan.isAllReached, false);
  assert.deepEqual(missingPlan.missingItems, ['Tiles', 'Cement', 'Chemical']);

  const partialPlan: FlatMaterialPlan = {
    id: 'mp1',
    ownerId: 'o1',
    projectId: 'p1',
    projectName: 'Skyline',
    towerId: 't1',
    towerName: 'Tower A',
    flatId: 'f1',
    floorNumber: 1,
    unitNumber: 'A-101',
    unitType: '2 BHK',
    tileItems: createDefaultTileRequirementItems('2 BHK'),
    tilesStatus: 'reached',
    cementStatus: 'reached',
    chemicalStatus: 'pending',
    cementBagsCount: 18,
    chemicalBagsCount: 0,
    createdAt: '',
    updatedAt: '',
  };
  const partialRes = evaluateFlatPreWorkReadiness(partialPlan);
  assert.equal(partialRes.isAllReached, false);
  assert.deepEqual(partialRes.missingItems, ['Chemical']);
  assert.ok(partialRes.totalTilePieces > 0);

  const readyRes = evaluateFlatPreWorkReadiness({ ...partialPlan, chemicalStatus: 'reached' });
  assert.equal(readyRes.isAllReached, true);
  assert.equal(readyRes.hasAnyIssueOrMissing, false);
});
