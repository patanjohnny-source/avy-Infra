import {
  getAnnotationBounds,
  type PhotoAnnotationDocument,
  type PhotoAnnotationItem,
  type PhotoOverlayMetadata,
} from './photoAnnotation';

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode photo image.'));
    img.src = src;
  });
}

/**
 * Compresses an original captured/uploaded photo cleanly for separate unedited storage
 * while maintaining crisp high-resolution clarity (up to 1500px and bounded for Firestore).
 */
export async function compressOriginalSitePhotoDataUrl(
  file: File,
  options?: { maxDim?: number; maxChars?: number }
): Promise<string> {
  const maxDim = options?.maxDim ?? 1500;
  const maxChars = options?.maxChars ?? 360000;

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read photo file.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });

  const img = await loadImageElement(rawDataUrl);
  const attempts: Array<[number, number]> = [
    [maxDim, 0.9],
    [1360, 0.85],
    [1180, 0.8],
    [980, 0.72],
    [800, 0.65],
  ];

  let out = rawDataUrl;
  for (const [dim, quality] of attempts) {
    const scale = Math.min(1, dim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || 800) * scale));
    const h = Math.max(1, Math.round((img.height || 600) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable in this browser.');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    out = canvas.toDataURL('image/jpeg', quality);
    if (out.length <= maxChars) {
      return out;
    }
  }
  return out.slice(0, maxChars);
}

/**
 * Draws a single vector annotation item onto any 2D canvas context.
 */
export function drawAnnotationItem(
  ctx: CanvasRenderingContext2D,
  item: PhotoAnnotationItem,
  width: number,
  height: number,
  options?: { isSelected?: boolean }
) {
  const scaleFactor = width / 1200;
  const lineWidth = Math.max(2, item.thickness * scaleFactor);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (item.kind) {
    case 'pen': {
      if (item.points.length === 0) break;
      ctx.strokeStyle = item.color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(item.points[0].x * width, item.points[0].y * height);
      for (let i = 1; i < item.points.length; i += 1) {
        ctx.lineTo(item.points[i].x * width, item.points[i].y * height);
      }
      if (item.points.length === 1) {
        ctx.lineTo(item.points[0].x * width + 0.5, item.points[0].y * height + 0.5);
      }
      ctx.stroke();
      break;
    }
    case 'brush': {
      if (item.points.length === 0) break;
      ctx.save();
      ctx.globalAlpha = 0.42;
      ctx.strokeStyle = item.color;
      ctx.lineWidth = Math.max(12 * scaleFactor, lineWidth * 3.2);
      ctx.beginPath();
      ctx.moveTo(item.points[0].x * width, item.points[0].y * height);
      for (let i = 1; i < item.points.length; i += 1) {
        ctx.lineTo(item.points[i].x * width, item.points[i].y * height);
      }
      if (item.points.length === 1) {
        ctx.lineTo(item.points[0].x * width + 0.5, item.points[0].y * height + 0.5);
      }
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'circle': {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = lineWidth;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4 * scaleFactor;
      ctx.beginPath();
      ctx.ellipse(
        item.cx * width,
        item.cy * height,
        Math.max(4, Math.abs(item.rx) * width),
        Math.max(4, Math.abs(item.ry) * height),
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      break;
    }
    case 'rect': {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = lineWidth;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4 * scaleFactor;
      const x = Math.min(item.x, item.x + item.width) * width;
      const y = Math.min(item.y, item.y + item.height) * height;
      const w = Math.abs(item.width) * width;
      const h = Math.abs(item.height) * height;
      ctx.strokeRect(x, y, w, h);
      break;
    }
    case 'line': {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = lineWidth;
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = 3 * scaleFactor;
      ctx.beginPath();
      ctx.moveTo(item.x1 * width, item.y1 * height);
      ctx.lineTo(item.x2 * width, item.y2 * height);
      ctx.stroke();
      break;
    }
    case 'arrow': {
      const x1 = item.x1 * width;
      const y1 = item.y1 * height;
      const x2 = item.x2 * width;
      const y2 = item.y2 * height;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(14 * scaleFactor, lineWidth * 3.8);

      ctx.strokeStyle = item.color;
      ctx.fillStyle = item.color;
      ctx.lineWidth = lineWidth;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4 * scaleFactor;

      const shaftEndX = x2 - Math.cos(angle) * (headLen * 0.55);
      const shaftEndY = y2 - Math.sin(angle) * (headLen * 0.55);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'marker': {
      const cx = item.x * width;
      const cy = item.y * height;
      const r = Math.max(14, item.radius * Math.min(width, height));
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 6 * scaleFactor;
      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.lineWidth = Math.max(2, 2.5 * scaleFactor);
      ctx.strokeStyle = item.color === '#ffffff' ? '#0f172a' : '#ffffff';
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = item.color === '#ffffff' || item.color === '#eab308' ? '#0f172a' : '#ffffff';
      ctx.font = `700 ${Math.round(r * 1.1)}px "JetBrains Mono", "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(item.number), cx, cy + 1);
      break;
    }
    case 'text': {
      const px = item.x * width;
      const py = item.y * height;
      const fontSize = Math.max(14, Math.round(24 * item.fontScale * scaleFactor));
      ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const label = item.text || 'Label';
      const metrics = ctx.measureText(label);
      const padX = Math.round(10 * scaleFactor);
      const padY = Math.round(6 * scaleFactor);
      const boxW = metrics.width + padX * 2;
      const boxH = fontSize * 1.25 + padY * 2;

      if (item.backgroundPill) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
        ctx.beginPath();
        ctx.roundRect(px, py, boxW, boxH, Math.round(6 * scaleFactor));
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, 2 * scaleFactor);
        ctx.strokeStyle = item.color;
        ctx.stroke();
        ctx.fillStyle = item.color;
        ctx.fillText(label, px + padX, py + padY);
      } else {
        ctx.lineWidth = Math.max(3, 4 * scaleFactor);
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText(label, px + padX, py + padY);
        ctx.fillStyle = item.color;
        ctx.fillText(label, px + padX, py + padY);
      }
      break;
    }
  }

  // Draw crisp selection frame & handles in interactive editor mode
  if (options?.isSelected) {
    const b = getAnnotationBounds(item);
    const sx = b.minX * width;
    const sy = b.minY * height;
    const sw = Math.max(12, (b.maxX - b.minX) * width);
    const sh = Math.max(12, (b.maxY - b.minY) * height);

    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = Math.max(1.5, 2 * scaleFactor);
    ctx.setLineDash([6 * scaleFactor, 4 * scaleFactor]);
    ctx.strokeRect(sx - 4, sy - 4, sw + 8, sh + 8);
    ctx.setLineDash([]);

    const handleRadius = Math.max(5, 6 * scaleFactor);
    const handlePoints: Array<[number, number]> =
      item.kind === 'line' || item.kind === 'arrow'
        ? [
            [item.x1 * width, item.y1 * height],
            [item.x2 * width, item.y2 * height],
          ]
        : item.kind === 'marker'
          ? [[(item.x + item.radius) * width, item.y * height]]
          : item.kind === 'text'
            ? [[sx + sw + 4, sy + sh + 4]]
            : [
                [sx - 4, sy - 4],
                [sx + sw + 4, sy - 4],
                [sx - 4, sy + sh + 4],
                [sx + sw + 4, sy + sh + 4],
              ];

    for (const [hx, hy] of handlePoints) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#ea580c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, handleRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function getRotatedCropSourceCanvas(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270,
  crop: PhotoAnnotationDocument['crop']
): HTMLCanvasElement {
  const swap = rotation === 90 || rotation === 270;
  const rotW = swap ? img.height : img.width;
  const rotH = swap ? img.width : img.height;

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = Math.max(1, rotW);
  rotCanvas.height = Math.max(1, rotH);
  const rCtx = rotCanvas.getContext('2d')!;
  rCtx.translate(rotW / 2, rotH / 2);
  rCtx.rotate((rotation * Math.PI) / 180);
  rCtx.drawImage(img, -img.width / 2, -img.height / 2);

  if (!crop) return rotCanvas;

  const sx = Math.round(crop.x * rotW);
  const sy = Math.round(crop.y * rotH);
  const sw = Math.max(16, Math.round(crop.width * rotW));
  const sh = Math.max(16, Math.round(crop.height * rotH));
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cCtx = cropCanvas.getContext('2d')!;
  cCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return cropCanvas;
}

export function computeOverlayStripHeight(canvasWidth: number): number {
  return Math.max(108, Math.round(canvasWidth * 0.14));
}

function fitCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const clean = text || '—';
  if (maxWidth <= 12) return '';
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let trimmed = clean;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed.length < clean.length ? `${trimmed}…` : clean;
}

export function drawPhotoInfoOverlayStrip(
  ctx: CanvasRenderingContext2D,
  width: number,
  yStart: number,
  stripHeight: number,
  meta: PhotoOverlayMetadata,
  transparentScrim = false
) {
  ctx.save();
  if (transparentScrim) {
    const grad = ctx.createLinearGradient(0, yStart, 0, yStart + stripHeight);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.80)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0.95)');
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = '#0f172a';
  }
  ctx.fillRect(0, yStart, width, stripHeight);

  // Subtle top orange hairline accent
  ctx.fillStyle = '#ea580c';
  ctx.fillRect(0, yStart, width, Math.max(2, Math.round(stripHeight * 0.028)));

  const padX = Math.max(14, Math.round(width * 0.022));
  const topPad = Math.max(10, Math.round(stripHeight * 0.12));
  const headerFont = Math.max(11, Math.min(18, Math.round(stripHeight * 0.145)));
  const fieldFont = Math.max(9.5, Math.min(14, Math.round(stripHeight * 0.118)));

  ctx.textBaseline = 'top';

  // Header Row: Company + Report Type (Left) and DATE & TIME (Right) — guaranteed non-overlapping
  const reportLabel =
    meta.reportType === 'curing' ? 'CURING PHOTO REPORT' : 'SITE ISSUE PHOTO REPORT';
  const dateText = `DATE & TIME: ${meta.dateTimeLabel || '—'}`;

  ctx.font = `600 ${fieldFont}px "JetBrains Mono", monospace`;
  const dateTextWidth = ctx.measureText(dateText).width;
  const maxLeftWidth = Math.max(120, width - padX * 2 - dateTextWidth - 16);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#f97316';
  ctx.font = `700 ${headerFont}px "Outfit", "Plus Jakarta Sans", sans-serif`;
  const companyText = (meta.companyName || 'AVY INFRA').toUpperCase();
  ctx.fillText(companyText, padX, yStart + topPad);

  const compWidth = ctx.measureText(companyText).width;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 ${Math.max(10, Math.round(headerFont * 0.85))}px "JetBrains Mono", monospace`;
  const remLeftW = Math.max(40, maxLeftWidth - compWidth - 6);
  const badgeStr = fitCanvasText(ctx, ` · ${reportLabel}`, remLeftW);
  ctx.fillText(badgeStr, padX + compWidth + 4, yStart + topPad + 1);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `600 ${fieldFont}px "JetBrains Mono", monospace`;
  ctx.fillText(dateText, width - padX, yStart + topPad + 2);

  // Grid Rows: Row 1 (PROJECT, TOWER, FLOOR, FLAT) & Row 2 (AREA, ACTIVITY, REPORTED BY)
  ctx.textAlign = 'left';
  const row1Y = yStart + topPad + headerFont + Math.round(stripHeight * 0.12);
  const row2Y = row1Y + fieldFont + Math.round(stripHeight * 0.11);
  const innerW = width - padX * 2;

  const drawField = (x: number, colW: number, rowY: number, label: string, val: string) => {
    ctx.font = `600 ${fieldFont}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#94a3b8';
    const prefix = `${label}: `;
    ctx.fillText(prefix, x, rowY);
    const pw = ctx.measureText(prefix).width;
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${fieldFont}px "Plus Jakarta Sans", sans-serif`;
    const fitted = fitCanvasText(ctx, val || '—', colW - pw - 8);
    ctx.fillText(fitted, x + pw, rowY);
  };

  // Weighted columns for Row 1 so Project gets generous width while Floor/Flat stay compact
  const pW = innerW * 0.34;
  const tW = innerW * 0.24;
  const flW = innerW * 0.22;
  const ftW = innerW * 0.20;
  drawField(padX, pW, row1Y, 'PROJECT', meta.projectName);
  drawField(padX + pW, tW, row1Y, 'TOWER', meta.towerName);
  drawField(padX + pW + tW, flW, row1Y, 'FLOOR', meta.floorLabel);
  drawField(padX + pW + tW + flW, ftW, row1Y, 'FLAT', meta.flatNumber);

  // Weighted columns for Row 2
  const aW = innerW * 0.32;
  const actW = innerW * 0.40;
  const repW = innerW * 0.28;
  drawField(padX, aW, row2Y, 'AREA', meta.areaName);
  drawField(padX + aW, actW, row2Y, 'ACTIVITY', meta.activityName);
  drawField(padX + aW + actW, repW, row2Y, 'REPORTED BY', meta.reportedBy);

  ctx.restore();
}

/**
 * Renders the final high-quality annotated JPG with markings and AVY INFRA info overlay.
 */
export async function renderAnnotatedPhotoJpg(
  originalDataUrl: string,
  annotationDoc: PhotoAnnotationDocument,
  meta: PhotoOverlayMetadata,
  options?: { maxDim?: number; quality?: number; maxChars?: number }
): Promise<string> {
  const maxDim = options?.maxDim ?? 1440;
  const startQuality = options?.quality ?? 0.92;
  const maxChars = options?.maxChars ?? 410000;

  const img = await loadImageElement(originalDataUrl);
  const baseCanvas = getRotatedCropSourceCanvas(img, annotationDoc.rotation, annotationDoc.crop);

  const renderAtDim = (targetDim: number, quality: number): string => {
    const scale = Math.min(1, targetDim / Math.max(baseCanvas.width, baseCanvas.height));
    const photoW = Math.max(320, Math.round(baseCanvas.width * scale));
    const photoH = Math.max(240, Math.round(baseCanvas.height * scale));
    const stripH = computeOverlayStripHeight(photoW);

    const isFooter = annotationDoc.overlayMode !== 'bottom_overlay';
    const totalH = isFooter ? photoH + stripH : photoH;

    const out = document.createElement('canvas');
    out.width = photoW;
    out.height = totalH;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, photoW, totalH);
    ctx.drawImage(baseCanvas, 0, 0, photoW, photoH);

    for (const item of annotationDoc.items) {
      drawAnnotationItem(ctx, item, photoW, photoH, { isSelected: false });
    }

    drawPhotoInfoOverlayStrip(
      ctx,
      photoW,
      isFooter ? photoH : photoH - stripH,
      stripH,
      meta,
      !isFooter
    );

    return out.toDataURL('image/jpeg', quality);
  };

  let result = renderAtDim(maxDim, startQuality);
  if (!maxChars || result.length <= maxChars) return result;

  for (const [dim, q] of [
    [1280, 0.86],
    [1120, 0.82],
    [960, 0.76],
    [820, 0.7],
  ] as const) {
    result = renderAtDim(dim, q);
    if (result.length <= maxChars) return result;
  }
  return result.slice(0, maxChars);
}

export async function dataUrlToJpgFile(dataUrl: string, fileName: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], fileName.endsWith('.jpg') ? fileName : `${fileName}.jpg`, {
    type: 'image/jpeg',
  });
}
