import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampCropRect,
  createEmptyAnnotationDoc,
  findTopmostHitAnnotation,
  formatPhotoReportWhatsappMessage,
  getNextMarkerNumber,
  hitTestAnnotationItem,
  moveAnnotationItem,
  parseAnnotationDoc,
  resizeAnnotationItem,
  rotateStepDegrees,
  serializeAnnotationDoc,
  type PhotoAnnotationItem,
} from './photoAnnotation';

test('getNextMarkerNumber increments from existing markers cleanly', () => {
  assert.equal(getNextMarkerNumber([]), 1);
  const items: PhotoAnnotationItem[] = [
    {
      id: 'm1',
      kind: 'marker',
      color: '#ef4444',
      thickness: 4,
      x: 0.2,
      y: 0.2,
      number: 1,
      radius: 0.028,
    },
    {
      id: 'm3',
      kind: 'marker',
      color: '#ef4444',
      thickness: 4,
      x: 0.5,
      y: 0.5,
      number: 3,
      radius: 0.028,
    },
  ];
  assert.equal(getNextMarkerNumber(items), 4);
});

test('serializeAnnotationDoc and parseAnnotationDoc round-trip shapes, rotation, and crop', () => {
  const doc = createEmptyAnnotationDoc();
  doc.rotation = 90;
  doc.crop = clampCropRect({ x: 0.1, y: 0.15, width: 0.7, height: 0.65 });
  doc.overlayMode = 'bottom_overlay';
  doc.items.push({
    id: 'c1',
    kind: 'circle',
    color: '#ef4444',
    thickness: 5,
    cx: 0.4,
    cy: 0.4,
    rx: 0.12,
    ry: 0.1,
  });

  const json = serializeAnnotationDoc(doc);
  const parsed = parseAnnotationDoc(json);
  assert.equal(parsed.rotation, 90);
  assert.equal(parsed.overlayMode, 'bottom_overlay');
  assert.equal(parsed.items.length, 1);
  assert.ok(parsed.crop && Math.abs(parsed.crop.width - 0.7) < 0.001);
});

test('hitTestAnnotationItem and findTopmostHitAnnotation select and erase accurately', () => {
  const arrow: PhotoAnnotationItem = {
    id: 'a1',
    kind: 'arrow',
    color: '#ef4444',
    thickness: 4,
    x1: 0.2,
    y1: 0.2,
    x2: 0.5,
    y2: 0.2,
  };
  const marker: PhotoAnnotationItem = {
    id: 'm1',
    kind: 'marker',
    color: '#eab308',
    thickness: 4,
    x: 0.5,
    y: 0.2,
    number: 1,
    radius: 0.03,
  };

  assert.equal(hitTestAnnotationItem(arrow, 0.35, 0.21), true);
  assert.equal(hitTestAnnotationItem(arrow, 0.35, 0.8), false);

  const topmost = findTopmostHitAnnotation([arrow, marker], 0.5, 0.2);
  assert.equal(topmost?.id, 'm1');
});

test('moveAnnotationItem and resizeAnnotationItem update geometry safely within bounds', () => {
  const rect: PhotoAnnotationItem = {
    id: 'r1',
    kind: 'rect',
    color: '#22c55e',
    thickness: 4,
    x: 0.2,
    y: 0.2,
    width: 0.3,
    height: 0.2,
  };

  const moved = moveAnnotationItem(rect, 0.1, 0.15);
  assert.equal(moved.kind, 'rect');
  if (moved.kind === 'rect') {
    assert.ok(Math.abs(moved.x - 0.3) < 0.001);
    assert.ok(Math.abs(moved.y - 0.35) < 0.001);
  }

  const resized = resizeAnnotationItem(rect, 'se', 0.75, 0.65);
  assert.equal(resized.kind, 'rect');
  if (resized.kind === 'rect') {
    assert.ok(Math.abs(resized.width - 0.55) < 0.001);
    assert.ok(Math.abs(resized.height - 0.45) < 0.001);
  }
});

test('rotateStepDegrees cycles cleanly through 0, 90, 180, 270', () => {
  assert.equal(rotateStepDegrees(0, 90), 90);
  assert.equal(rotateStepDegrees(270, 90), 0);
  assert.equal(rotateStepDegrees(0, -90), 270);
});

test('formatPhotoReportWhatsappMessage includes project, tower, floor, flat, area, activity, and summary', () => {
  const msg = formatPhotoReportWhatsappMessage({
    companyName: 'AVY INFRA',
    reportType: 'issue',
    projectName: 'Skyline Heights',
    towerName: 'Tower A',
    floorLabel: '5th Floor',
    flatNumber: '5001',
    areaName: 'Master Bathroom Flooring',
    activityName: 'Damaged Tile Check',
    dateTimeLabel: '2026-12-01 10:30 AM',
    reportedBy: 'Raju Supervisor',
    summaryNotes: 'ISSUE 01 – TILE DAMAGE near drain.',
    photoCount: 2,
    markerLabels: ['1: ISSUE 01 – TILE DAMAGE', '2: ISSUE 02 – LEVEL DIFFERENCE'],
  });

  assert.match(msg, /AVY INFRA — SITE ISSUE PHOTO REPORT/);
  assert.match(msg, /PROJECT: Skyline Heights/);
  assert.match(msg, /TOWER: Tower A/);
  assert.match(msg, /FLOOR: 5th Floor/);
  assert.match(msg, /FLAT: 5001/);
  assert.match(msg, /AREA: Master Bathroom Flooring/);
  assert.match(msg, /PHOTOS ATTACHED: 2/);
  assert.match(msg, /ISSUE 01 – TILE DAMAGE/);
});
