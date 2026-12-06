import type { PhotoReportType } from '../types/avy';

export type PhotoMarkingColor = '#ef4444' | '#eab308' | '#22c55e' | '#3b82f6' | '#ffffff';

export const PHOTO_MARKING_COLORS: {
  id: PhotoMarkingColor;
  label: string;
  swatchClass: string;
}[] = [
  { id: '#ef4444', label: 'Red', swatchClass: 'bg-red-500' },
  { id: '#eab308', label: 'Yellow', swatchClass: 'bg-yellow-400' },
  { id: '#22c55e', label: 'Green', swatchClass: 'bg-green-500' },
  { id: '#3b82f6', label: 'Blue', swatchClass: 'bg-blue-500' },
  { id: '#ffffff', label: 'White', swatchClass: 'bg-white border-slate-300' },
];

export type PhotoAnnotationTool =
  | 'select'
  | 'pen'
  | 'brush'
  | 'circle'
  | 'rect'
  | 'arrow'
  | 'line'
  | 'marker'
  | 'text'
  | 'eraser';

export interface PhotoPoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export interface PhotoCropRect {
  x: number; // normalized 0..1 in rotated image space
  y: number;
  width: number;
  height: number;
}

export type PhotoOverlayMode = 'footer_strip' | 'bottom_overlay';

export interface PhotoAnnotationBase {
  id: string;
  color: PhotoMarkingColor;
  thickness: number; // px in 1200px reference canvas
}

export interface PhotoStrokeAnnotation extends PhotoAnnotationBase {
  kind: 'pen' | 'brush';
  points: PhotoPoint[];
}

export interface PhotoCircleAnnotation extends PhotoAnnotationBase {
  kind: 'circle';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface PhotoRectAnnotation extends PhotoAnnotationBase {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PhotoLineAnnotation extends PhotoAnnotationBase {
  kind: 'line' | 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PhotoMarkerAnnotation extends PhotoAnnotationBase {
  kind: 'marker';
  x: number;
  y: number;
  number: number;
  radius: number; // normalized radius relative to min(w,h), default ~0.028
}

export interface PhotoTextAnnotation extends PhotoAnnotationBase {
  kind: 'text';
  x: number;
  y: number;
  text: string;
  fontScale: number; // 0.7..2.4 multiplier
  backgroundPill: boolean;
}

export type PhotoAnnotationItem =
  | PhotoStrokeAnnotation
  | PhotoCircleAnnotation
  | PhotoRectAnnotation
  | PhotoLineAnnotation
  | PhotoMarkerAnnotation
  | PhotoTextAnnotation;

export interface PhotoAnnotationDocument {
  version: 1;
  rotation: 0 | 90 | 180 | 270;
  crop: PhotoCropRect | null;
  overlayMode: PhotoOverlayMode;
  items: PhotoAnnotationItem[];
}

export interface PhotoOverlayMetadata {
  companyName: string;
  reportType: PhotoReportType;
  projectName: string;
  towerName: string;
  floorLabel: string;
  flatNumber: string;
  areaName: string;
  activityName: string;
  dateTimeLabel: string;
  reportedBy: string;
}

export type ResizeHandleKind = 'nw' | 'ne' | 'sw' | 'se' | 'start' | 'end' | 'edge';

export interface AnnotationBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const QUICK_ISSUE_LABELS: string[] = [
  'ISSUE 01 – TILE DAMAGE',
  'ISSUE 02 – LEVEL DIFFERENCE',
  'ISSUE 03 – HOLLOW / DEBONDING',
  'GROUT JOINT GAP / CHIPPING',
  'UNDULATED EDGE / LIPPAGE',
];

export const QUICK_CURING_LABELS: string[] = [
  'BATHROOM FLOORING CURING COMPLETED',
  'WALL TILE CURING IN PROGRESS',
  'WATER PONDING TEST OK',
  'SLOPE & DRAINAGE CHECKED',
  'SKIRTING CURING COMPLETED',
];

export function clampUnit(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export function createEmptyAnnotationDoc(): PhotoAnnotationDocument {
  return {
    version: 1,
    rotation: 0,
    crop: null,
    overlayMode: 'footer_strip',
    items: [],
  };
}

export function serializeAnnotationDoc(doc: PhotoAnnotationDocument): string {
  return JSON.stringify({
    version: 1,
    rotation: doc.rotation,
    crop: doc.crop,
    overlayMode: doc.overlayMode,
    items: doc.items,
  });
}

export function parseAnnotationDoc(jsonStr?: string): PhotoAnnotationDocument {
  if (!jsonStr || !jsonStr.trim()) {
    return createEmptyAnnotationDoc();
  }
  try {
    const parsed = JSON.parse(jsonStr) as Partial<PhotoAnnotationDocument>;
    const rotation =
      parsed.rotation === 90 || parsed.rotation === 180 || parsed.rotation === 270
        ? parsed.rotation
        : 0;
    const crop =
      parsed.crop &&
      typeof parsed.crop.x === 'number' &&
      typeof parsed.crop.y === 'number' &&
      typeof parsed.crop.width === 'number' &&
      typeof parsed.crop.height === 'number'
        ? clampCropRect(parsed.crop)
        : null;
    const overlayMode: PhotoOverlayMode =
      parsed.overlayMode === 'bottom_overlay' ? 'bottom_overlay' : 'footer_strip';
    const items = Array.isArray(parsed.items) ? (parsed.items as PhotoAnnotationItem[]) : [];
    return {
      version: 1,
      rotation,
      crop,
      overlayMode,
      items,
    };
  } catch {
    return createEmptyAnnotationDoc();
  }
}

export function clampCropRect(rect: PhotoCropRect): PhotoCropRect {
  const minSize = 0.08;
  const x = Math.max(0, Math.min(1 - minSize, rect.x));
  const y = Math.max(0, Math.min(1 - minSize, rect.y));
  const width = Math.max(minSize, Math.min(1 - x, rect.width));
  const height = Math.max(minSize, Math.min(1 - y, rect.height));
  return { x, y, width, height };
}

export function rotateStepDegrees(
  current: 0 | 90 | 180 | 270,
  delta: 90 | -90
): 0 | 90 | 180 | 270 {
  const next = (((current + delta) % 360) + 360) % 360;
  if (next === 90 || next === 180 || next === 270) return next;
  return 0;
}

export function getNextMarkerNumber(items: PhotoAnnotationItem[]): number {
  let maxNum = 0;
  for (const item of items) {
    if (item.kind === 'marker' && Number.isFinite(item.number)) {
      maxNum = Math.max(maxNum, Math.floor(item.number));
    }
  }
  return maxNum + 1;
}

export function getAnnotationBounds(item: PhotoAnnotationItem): AnnotationBounds {
  switch (item.kind) {
    case 'pen':
    case 'brush': {
      if (item.points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      let minX = 1;
      let minY = 1;
      let maxX = 0;
      let maxY = 0;
      for (const p of item.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      return { minX, minY, maxX, maxY };
    }
    case 'circle':
      return {
        minX: item.cx - Math.abs(item.rx),
        minY: item.cy - Math.abs(item.ry),
        maxX: item.cx + Math.abs(item.rx),
        maxY: item.cy + Math.abs(item.ry),
      };
    case 'rect': {
      const x1 = Math.min(item.x, item.x + item.width);
      const x2 = Math.max(item.x, item.x + item.width);
      const y1 = Math.min(item.y, item.y + item.height);
      const y2 = Math.max(item.y, item.y + item.height);
      return { minX: x1, minY: y1, maxX: x2, maxY: y2 };
    }
    case 'line':
    case 'arrow':
      return {
        minX: Math.min(item.x1, item.x2),
        minY: Math.min(item.y1, item.y2),
        maxX: Math.max(item.x1, item.x2),
        maxY: Math.max(item.y1, item.y2),
      };
    case 'marker': {
      const r = Math.max(0.018, item.radius);
      return {
        minX: item.x - r,
        minY: item.y - r,
        maxX: item.x + r,
        maxY: item.y + r,
      };
    }
    case 'text': {
      const estW = Math.min(0.75, Math.max(0.12, item.text.length * 0.0115 * item.fontScale + 0.03));
      const estH = Math.min(0.25, 0.045 * item.fontScale);
      return {
        minX: item.x,
        minY: item.y,
        maxX: Math.min(1, item.x + estW),
        maxY: Math.min(1, item.y + estH),
      };
    }
  }
}

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return Math.hypot(px - x1, py - y1);
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

export function hitTestAnnotationItem(
  item: PhotoAnnotationItem,
  nx: number,
  ny: number,
  tolerance = 0.025
): boolean {
  switch (item.kind) {
    case 'pen':
    case 'brush': {
      const tol = item.kind === 'brush' ? Math.max(tolerance, 0.035) : tolerance;
      if (item.points.length === 1) {
        return Math.hypot(nx - item.points[0].x, ny - item.points[0].y) <= tol;
      }
      for (let i = 1; i < item.points.length; i += 1) {
        const d = pointToSegmentDist(
          nx,
          ny,
          item.points[i - 1].x,
          item.points[i - 1].y,
          item.points[i].x,
          item.points[i].y
        );
        if (d <= tol) return true;
      }
      return false;
    }
    case 'circle': {
      const rx = Math.max(0.015, Math.abs(item.rx));
      const ry = Math.max(0.015, Math.abs(item.ry));
      const norm = ((nx - item.cx) / rx) ** 2 + ((ny - item.cy) / ry) ** 2;
      // Hit either near the ring or inside the ellipse
      return norm <= 1.35;
    }
    case 'rect': {
      const b = getAnnotationBounds(item);
      return (
        nx >= b.minX - tolerance &&
        nx <= b.maxX + tolerance &&
        ny >= b.minY - tolerance &&
        ny <= b.maxY + tolerance
      );
    }
    case 'line':
    case 'arrow':
      return pointToSegmentDist(nx, ny, item.x1, item.y1, item.x2, item.y2) <= tolerance;
    case 'marker':
      return Math.hypot(nx - item.x, ny - item.y) <= Math.max(tolerance, item.radius + 0.015);
    case 'text': {
      const b = getAnnotationBounds(item);
      return (
        nx >= b.minX - 0.01 &&
        nx <= b.maxX + 0.01 &&
        ny >= b.minY - 0.01 &&
        ny <= b.maxY + 0.01
      );
    }
  }
}

export function findTopmostHitAnnotation(
  items: PhotoAnnotationItem[],
  nx: number,
  ny: number,
  tolerance = 0.025
): PhotoAnnotationItem | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (hitTestAnnotationItem(items[i], nx, ny, tolerance)) {
      return items[i];
    }
  }
  return null;
}

export function moveAnnotationItem(
  item: PhotoAnnotationItem,
  dx: number,
  dy: number
): PhotoAnnotationItem {
  switch (item.kind) {
    case 'pen':
    case 'brush':
      return {
        ...item,
        points: item.points.map((p) => ({
          x: clampUnit(p.x + dx),
          y: clampUnit(p.y + dy),
        })),
      };
    case 'circle':
      return {
        ...item,
        cx: clampUnit(item.cx + dx),
        cy: clampUnit(item.cy + dy),
      };
    case 'rect':
      return {
        ...item,
        x: clampUnit(item.x + dx),
        y: clampUnit(item.y + dy),
      };
    case 'line':
    case 'arrow':
      return {
        ...item,
        x1: clampUnit(item.x1 + dx),
        y1: clampUnit(item.y1 + dy),
        x2: clampUnit(item.x2 + dx),
        y2: clampUnit(item.y2 + dy),
      };
    case 'marker':
      return {
        ...item,
        x: clampUnit(item.x + dx),
        y: clampUnit(item.y + dy),
      };
    case 'text':
      return {
        ...item,
        x: clampUnit(item.x + dx),
        y: clampUnit(item.y + dy),
      };
  }
}

export function resizeAnnotationItem(
  item: PhotoAnnotationItem,
  handle: ResizeHandleKind,
  nx: number,
  ny: number
): PhotoAnnotationItem {
  const x = clampUnit(nx);
  const y = clampUnit(ny);
  switch (item.kind) {
    case 'circle': {
      const rx = Math.max(0.015, Math.abs(x - item.cx));
      const ry = Math.max(0.015, Math.abs(y - item.cy));
      return { ...item, rx, ry };
    }
    case 'rect': {
      const b = getAnnotationBounds(item);
      let left = b.minX;
      let top = b.minY;
      let right = b.maxX;
      let bottom = b.maxY;
      if (handle === 'nw') {
        left = Math.min(x, right - 0.02);
        top = Math.min(y, bottom - 0.02);
      } else if (handle === 'ne') {
        right = Math.max(x, left + 0.02);
        top = Math.min(y, bottom - 0.02);
      } else if (handle === 'sw') {
        left = Math.min(x, right - 0.02);
        bottom = Math.max(y, top + 0.02);
      } else {
        right = Math.max(x, left + 0.02);
        bottom = Math.max(y, top + 0.02);
      }
      return {
        ...item,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      };
    }
    case 'line':
    case 'arrow':
      if (handle === 'start') {
        return { ...item, x1: x, y1: y };
      }
      return { ...item, x2: x, y2: y };
    case 'marker': {
      const dist = Math.hypot(x - item.x, y - item.y);
      return {
        ...item,
        radius: Math.max(0.016, Math.min(0.08, dist)),
      };
    }
    case 'text': {
      const dy = Math.max(0.025, y - item.y);
      const nextScale = Math.max(0.7, Math.min(2.4, dy / 0.045));
      return {
        ...item,
        fontScale: Number(nextScale.toFixed(2)),
      };
    }
    case 'pen':
    case 'brush': {
      const b = getAnnotationBounds(item);
      const curW = Math.max(0.01, b.maxX - b.minX);
      const curH = Math.max(0.01, b.maxY - b.minY);
      const newW = Math.max(0.02, Math.abs(x - b.minX));
      const newH = Math.max(0.02, Math.abs(y - b.minY));
      const sx = newW / curW;
      const sy = newH / curH;
      return {
        ...item,
        points: item.points.map((p) => ({
          x: clampUnit(b.minX + (p.x - b.minX) * sx),
          y: clampUnit(b.minY + (p.y - b.minY) * sy),
        })),
      };
    }
  }
}

export function formatPhotoReportWhatsappMessage(params: {
  companyName: string;
  reportType: PhotoReportType;
  projectName: string;
  towerName: string;
  floorLabel: string;
  flatNumber: string;
  areaName: string;
  activityName: string;
  dateTimeLabel: string;
  reportedBy: string;
  summaryNotes?: string;
  photoCount?: number;
  markerLabels?: string[];
}): string {
  const title =
    params.reportType === 'curing'
      ? 'CURING PHOTO REPORT'
      : 'SITE ISSUE PHOTO REPORT';

  const lines = [
    `*${params.companyName || 'AVY INFRA'} — ${title}*`,
    `PROJECT: ${params.projectName || '—'}`,
    `TOWER: ${params.towerName || '—'}`,
    `FLOOR: ${params.floorLabel || '—'}`,
    `FLAT: ${params.flatNumber || '—'}`,
    `AREA: ${params.areaName || '—'}`,
    `ACTIVITY: ${params.activityName || '—'}`,
    `DATE & TIME: ${params.dateTimeLabel || '—'}`,
    `REPORTED BY: ${params.reportedBy || '—'}`,
  ];

  if (params.photoCount && params.photoCount > 0) {
    lines.push(`PHOTOS ATTACHED: ${params.photoCount}`);
  }
  if (params.markerLabels && params.markerLabels.length > 0) {
    lines.push(`MARKINGS: ${params.markerLabels.join(' | ')}`);
  }
  if (params.summaryNotes && params.summaryNotes.trim()) {
    lines.push(`NOTES: ${params.summaryNotes.trim()}`);
  }
  return lines.join('\n');
}
