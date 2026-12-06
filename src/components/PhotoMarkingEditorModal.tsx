import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Circle,
  Crop,
  Eraser,
  Highlighter,
  Layers,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  RotateCcw,
  RotateCw,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  PHOTO_MARKING_COLORS,
  QUICK_CURING_LABELS,
  QUICK_ISSUE_LABELS,
  clampCropRect,
  clampUnit,
  findTopmostHitAnnotation,
  getAnnotationBounds,
  getNextMarkerNumber,
  moveAnnotationItem,
  parseAnnotationDoc,
  resizeAnnotationItem,
  rotateStepDegrees,
  serializeAnnotationDoc,
  type PhotoAnnotationDocument,
  type PhotoAnnotationItem,
  type PhotoAnnotationTool,
  type PhotoCropRect,
  type PhotoMarkingColor,
  type PhotoOverlayMetadata,
  type ResizeHandleKind,
} from '../utils/photoAnnotation';
import {
  computeOverlayStripHeight,
  drawAnnotationItem,
  drawPhotoInfoOverlayStrip,
  getRotatedCropSourceCanvas,
  loadImageElement,
  renderAnnotatedPhotoJpg,
} from '../utils/photoCanvasRenderer';

export interface PhotoMarkingEditorSavePayload {
  originalPhotoDataUrl: string;
  annotatedPhotoDataUrl: string;
  annotationsJson: string;
  markerCount: number;
  caption: string;
}

interface PhotoMarkingEditorModalProps {
  isOpen: boolean;
  originalPhotoDataUrl: string;
  initialAnnotationsJson?: string;
  initialCaption?: string;
  overlayMetadata: PhotoOverlayMetadata;
  onCancel: () => void;
  onSave: (payload: PhotoMarkingEditorSavePayload) => void;
}

type DragInteraction =
  | { kind: 'draw_stroke'; itemId: string }
  | { kind: 'draw_circle'; itemId: string; startX: number; startY: number }
  | { kind: 'draw_rect'; itemId: string; startX: number; startY: number }
  | { kind: 'draw_line'; itemId: string; startX: number; startY: number }
  | { kind: 'move_item'; itemId: string; prevX: number; prevY: number; snapshot: PhotoAnnotationItem }
  | {
      kind: 'resize_item';
      itemId: string;
      handle: ResizeHandleKind;
      snapshot: PhotoAnnotationItem;
    }
  | { kind: 'erase'; erasedAny: boolean }
  | {
      kind: 'crop';
      mode: 'move' | 'nw' | 'ne' | 'sw' | 'se';
      startX: number;
      startY: number;
      startRect: PhotoCropRect;
    };

function makeAnnId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

const THICKNESS_OPTIONS = [
  { value: 3, label: 'Thin' },
  { value: 5, label: 'Med' },
  { value: 8, label: 'Bold' },
  { value: 12, label: 'Heavy' },
];

export function PhotoMarkingEditorModal({
  isOpen,
  originalPhotoDataUrl,
  initialAnnotationsJson,
  initialCaption = '',
  overlayMetadata,
  onCancel,
  onSave,
}: PhotoMarkingEditorModalProps) {
  const [docState, setDocState] = useState<PhotoAnnotationDocument>(() =>
    parseAnnotationDoc(initialAnnotationsJson)
  );
  const [undoStack, setUndoStack] = useState<PhotoAnnotationDocument[]>([]);
  const [redoStack, setRedoStack] = useState<PhotoAnnotationDocument[]>([]);

  const [activeTool, setActiveTool] = useState<PhotoAnnotationTool>('circle');
  const [activeColor, setActiveColor] = useState<PhotoMarkingColor>('#ef4444');
  const [activeThickness, setActiveThickness] = useState<number>(5);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const [textDraft, setTextDraft] = useState<string>(
    overlayMetadata.reportType === 'curing'
      ? QUICK_CURING_LABELS[0]
      : QUICK_ISSUE_LABELS[0]
  );
  const [textPillBg, setTextPillBg] = useState<boolean>(true);
  const [caption, setCaption] = useState<string>(initialCaption);

  const [zoom, setZoom] = useState<number>(1);
  const [cropMode, setCropMode] = useState<boolean>(false);
  const [draftCrop, setDraftCrop] = useState<PhotoCropRect>({
    x: 0.08,
    y: 0.08,
    width: 0.84,
    height: 0.84,
  });

  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [editorError, setEditorError] = useState<string>('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const interactionRef = useRef<DragInteraction | null>(null);
  const preDragDocRef = useRef<PhotoAnnotationDocument | null>(null);
  const docStateRef = useRef<PhotoAnnotationDocument>(docState);
  docStateRef.current = docState;

  useEffect(() => {
    if (!isOpen) return;
    const parsed = parseAnnotationDoc(initialAnnotationsJson);
    setDocState(parsed);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedItemId(null);
    setZoom(1);
    setCropMode(false);
    setCaption(initialCaption);
    setEditorError('');
    setTextDraft(
      overlayMetadata.reportType === 'curing'
        ? QUICK_CURING_LABELS[0]
        : QUICK_ISSUE_LABELS[0]
    );
  }, [isOpen, initialAnnotationsJson, initialCaption, overlayMetadata.reportType]);

  useEffect(() => {
    if (!isOpen || !originalPhotoDataUrl) return;
    let cancelled = false;
    loadImageElement(originalPhotoDataUrl)
      .then((img) => {
        if (!cancelled) setLoadedImage(img);
      })
      .catch((err) => {
        if (!cancelled) {
          setEditorError(err instanceof Error ? err.message : 'Unable to load image.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, originalPhotoDataUrl]);

  const commitDocChange = useCallback(
    (updater: (prev: PhotoAnnotationDocument) => PhotoAnnotationDocument) => {
      setDocState((prev) => {
        const next = updater(prev);
        setUndoStack((u) => [...u.slice(-39), prev]);
        setRedoStack([]);
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const previous = u[u.length - 1];
      setRedoStack((r) => [...r, docStateRef.current]);
      setDocState(previous);
      setSelectedItemId(null);
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setUndoStack((u) => [...u, docStateRef.current]);
      setDocState(next);
      setSelectedItemId(null);
      return r.slice(0, -1);
    });
  }, []);

  const handleClearAll = () => {
    if (docState.items.length === 0) return;
    commitDocChange((prev) => ({ ...prev, items: [] }));
    setSelectedItemId(null);
  };

  const handleRotate = (delta: 90 | -90) => {
    setCropMode(false);
    commitDocChange((prev) => ({
      ...prev,
      rotation: rotateStepDegrees(prev.rotation, delta),
      crop: null,
    }));
  };

  const handleToggleCropMode = () => {
    if (cropMode) {
      setCropMode(false);
      return;
    }
    setSelectedItemId(null);
    setDraftCrop(
      docState.crop || {
        x: 0.08,
        y: 0.08,
        width: 0.84,
        height: 0.84,
      }
    );
    setCropMode(true);
  };

  const handleApplyCrop = () => {
    const clean = clampCropRect(draftCrop);
    commitDocChange((prev) => ({
      ...prev,
      crop: clean,
    }));
    setCropMode(false);
  };

  const handleResetCrop = () => {
    if (!docState.crop) {
      setCropMode(false);
      return;
    }
    commitDocChange((prev) => ({
      ...prev,
      crop: null,
    }));
    setCropMode(false);
  };

  const selectedItem = useMemo(
    () => docState.items.find((i) => i.id === selectedItemId) || null,
    [docState.items, selectedItemId]
  );

  // Sync color / thickness controls to selected item if user clicks swatch in Select mode
  const handleSelectColor = (color: PhotoMarkingColor) => {
    setActiveColor(color);
    if (selectedItemId) {
      commitDocChange((prev) => ({
        ...prev,
        items: prev.items.map((it) => (it.id === selectedItemId ? { ...it, color } : it)),
      }));
    }
  };

  const handleSelectThickness = (thickness: number) => {
    setActiveThickness(thickness);
    if (selectedItemId) {
      commitDocChange((prev) => ({
        ...prev,
        items: prev.items.map((it) => (it.id === selectedItemId ? { ...it, thickness } : it)),
      }));
    }
  };

  const handleUpdateSelectedText = (newText: string) => {
    setTextDraft(newText);
    if (selectedItemId) {
      commitDocChange((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.id === selectedItemId && it.kind === 'text' ? { ...it, text: newText } : it
        ),
      }));
    }
  };

  const handleDeleteSelected = () => {
    if (!selectedItemId) return;
    commitDocChange((prev) => ({
      ...prev,
      items: prev.items.filter((it) => it.id !== selectedItemId),
    }));
    setSelectedItemId(null);
  };

  // Compute display canvas dimensions
  const canvasDimensions = useMemo(() => {
    if (!loadedImage) {
      return { photoW: 960, photoH: 640, stripH: 108, totalH: 748 };
    }
    const base = getRotatedCropSourceCanvas(
      loadedImage,
      docState.rotation,
      cropMode ? null : docState.crop
    );
    const targetMax = 1120;
    const scale = Math.min(1, targetMax / Math.max(base.width, base.height));
    const photoW = Math.max(360, Math.round(base.width * scale));
    const photoH = Math.max(260, Math.round(base.height * scale));
    const stripH = computeOverlayStripHeight(photoW);
    const totalH =
      docState.overlayMode === 'bottom_overlay' || cropMode ? photoH : photoH + stripH;
    return { photoW, photoH, stripH, totalH };
  }, [loadedImage, docState.rotation, docState.crop, docState.overlayMode, cropMode]);

  // Repaint interactive canvas whenever docState, crop, selection, or loadedImage updates
  useEffect(() => {
    if (!isOpen || !loadedImage || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const { photoW, photoH, stripH, totalH } = canvasDimensions;
    canvas.width = photoW;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const source = getRotatedCropSourceCanvas(
      loadedImage,
      docState.rotation,
      cropMode ? null : docState.crop
    );

    ctx.clearRect(0, 0, photoW, totalH);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, photoW, totalH);
    ctx.drawImage(source, 0, 0, photoW, photoH);

    if (!cropMode) {
      for (const item of docState.items) {
        drawAnnotationItem(ctx, item, photoW, photoH, {
          isSelected: item.id === selectedItemId,
        });
      }

      const isFooter = docState.overlayMode !== 'bottom_overlay';
      drawPhotoInfoOverlayStrip(
        ctx,
        photoW,
        isFooter ? photoH : photoH - stripH,
        stripH,
        overlayMetadata,
        !isFooter
      );
    } else {
      // Draw crop mask and draggable corner handles
      const cx = draftCrop.x * photoW;
      const cy = draftCrop.y * photoH;
      const cw = draftCrop.width * photoW;
      const ch = draftCrop.height * photoH;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
      ctx.fillRect(0, 0, photoW, cy);
      ctx.fillRect(0, cy + ch, photoW, photoH - (cy + ch));
      ctx.fillRect(0, cy, cx, ch);
      ctx.fillRect(cx + cw, cy, photoW - (cx + cw), ch);

      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 3;
      ctx.strokeRect(cx, cy, cw, ch);

      // Rule-of-thirds grid inside crop
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1;
      for (let g = 1; g <= 2; g += 1) {
        ctx.beginPath();
        ctx.moveTo(cx + (cw * g) / 3, cy);
        ctx.lineTo(cx + (cw * g) / 3, cy + ch);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(cx, cy + (ch * g) / 3);
        ctx.lineTo(cx + cw, cy + (ch * g) / 3);
        ctx.stroke();
      }

      const handles: Array<[number, number]> = [
        [cx, cy],
        [cx + cw, cy],
        [cx, cy + ch],
        [cx + cw, cy + ch],
      ];
      for (const [hx, hy] of handles) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(hx, hy, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }, [
    isOpen,
    loadedImage,
    canvasDimensions,
    docState,
    selectedItemId,
    overlayMetadata,
    cropMode,
    draftCrop,
  ]);

  const getNormalizedPointerPos = (
    e: React.PointerEvent<HTMLCanvasElement>
  ): { nx: number; ny: number } => {
    const canvas = canvasRef.current;
    if (!canvas) return { nx: 0.5, ny: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const px = (e.clientX - rect.left) * scaleX;
    const py = (e.clientY - rect.top) * scaleY;
    return {
      nx: clampUnit(px / canvasDimensions.photoW),
      ny: clampUnit(py / canvasDimensions.photoH),
    };
  };

  const hitTestSelectedHandle = (
    item: PhotoAnnotationItem,
    nx: number,
    ny: number
  ): ResizeHandleKind | null => {
    const tol = 0.036;
    if (item.kind === 'line' || item.kind === 'arrow') {
      if (Math.hypot(nx - item.x1, ny - item.y1) <= tol) return 'start';
      if (Math.hypot(nx - item.x2, ny - item.y2) <= tol) return 'end';
      return null;
    }
    if (item.kind === 'marker') {
      if (Math.hypot(nx - (item.x + item.radius), ny - item.y) <= tol) return 'edge';
      return null;
    }
    const b = getAnnotationBounds(item);
    if (item.kind === 'text') {
      if (Math.hypot(nx - b.maxX, ny - b.maxY) <= tol + 0.01) return 'se';
      return null;
    }
    const corners: Array<[ResizeHandleKind, number, number]> = [
      ['nw', b.minX, b.minY],
      ['ne', b.maxX, b.minY],
      ['sw', b.minX, b.maxY],
      ['se', b.maxX, b.maxY],
    ];
    for (const [h, hx, hy] of corners) {
      if (Math.hypot(nx - hx, ny - hy) <= tol) return h;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    e.preventDefault();
    canvasRef.current.setPointerCapture(e.pointerId);

    const { nx, ny } = getNormalizedPointerPos(e);

    if (cropMode) {
      const tol = 0.045;
      const c = draftCrop;
      if (Math.hypot(nx - c.x, ny - c.y) <= tol) {
        interactionRef.current = { kind: 'crop', mode: 'nw', startX: nx, startY: ny, startRect: c };
      } else if (Math.hypot(nx - (c.x + c.width), ny - c.y) <= tol) {
        interactionRef.current = { kind: 'crop', mode: 'ne', startX: nx, startY: ny, startRect: c };
      } else if (Math.hypot(nx - c.x, ny - (c.y + c.height)) <= tol) {
        interactionRef.current = { kind: 'crop', mode: 'sw', startX: nx, startY: ny, startRect: c };
      } else if (Math.hypot(nx - (c.x + c.width), ny - (c.y + c.height)) <= tol) {
        interactionRef.current = { kind: 'crop', mode: 'se', startX: nx, startY: ny, startRect: c };
      } else if (nx >= c.x && nx <= c.x + c.width && ny >= c.y && ny <= c.y + c.height) {
        interactionRef.current = {
          kind: 'crop',
          mode: 'move',
          startX: nx,
          startY: ny,
          startRect: c,
        };
      }
      return;
    }

    if (activeTool === 'eraser') {
      const hit = findTopmostHitAnnotation(docState.items, nx, ny, 0.032);
      if (hit) {
        preDragDocRef.current = docState;
        setDocState((prev) => ({
          ...prev,
          items: prev.items.filter((i) => i.id !== hit.id),
        }));
        if (selectedItemId === hit.id) setSelectedItemId(null);
        interactionRef.current = { kind: 'erase', erasedAny: true };
      } else {
        preDragDocRef.current = docState;
        interactionRef.current = { kind: 'erase', erasedAny: false };
      }
      return;
    }

    if (activeTool === 'select') {
      if (selectedItem) {
        const handle = hitTestSelectedHandle(selectedItem, nx, ny);
        if (handle) {
          preDragDocRef.current = docState;
          interactionRef.current = {
            kind: 'resize_item',
            itemId: selectedItem.id,
            handle,
            snapshot: selectedItem,
          };
          return;
        }
      }
      const hit = findTopmostHitAnnotation(docState.items, nx, ny, 0.032);
      if (hit) {
        setSelectedItemId(hit.id);
        setActiveColor(hit.color);
        setActiveThickness(hit.thickness);
        if (hit.kind === 'text') {
          setTextDraft(hit.text);
        }
        preDragDocRef.current = docState;
        interactionRef.current = {
          kind: 'move_item',
          itemId: hit.id,
          prevX: nx,
          prevY: ny,
          snapshot: hit,
        };
      } else {
        setSelectedItemId(null);
      }
      return;
    }

    if (activeTool === 'marker') {
      const nextNum = getNextMarkerNumber(docState.items);
      const id = makeAnnId('mrk');
      const markerItem: PhotoAnnotationItem = {
        id,
        kind: 'marker',
        color: activeColor,
        thickness: activeThickness,
        x: nx,
        y: ny,
        number: nextNum,
        radius: 0.028,
      };
      commitDocChange((prev) => ({
        ...prev,
        items: [...prev.items, markerItem],
      }));
      setSelectedItemId(id);
      return;
    }

    if (activeTool === 'text') {
      const cleanLabel = textDraft.trim() || 'ISSUE';
      const id = makeAnnId('txt');
      const textItem: PhotoAnnotationItem = {
        id,
        kind: 'text',
        color: activeColor,
        thickness: activeThickness,
        x: Math.min(0.84, nx),
        y: Math.min(0.92, ny),
        text: cleanLabel,
        fontScale: 1,
        backgroundPill: textPillBg,
      };
      commitDocChange((prev) => ({
        ...prev,
        items: [...prev.items, textItem],
      }));
      setSelectedItemId(id);
      return;
    }

    preDragDocRef.current = docState;
    const newId = makeAnnId(activeTool);
    setSelectedItemId(null);

    if (activeTool === 'pen' || activeTool === 'brush') {
      const strokeItem: PhotoAnnotationItem = {
        id: newId,
        kind: activeTool,
        color: activeColor,
        thickness: activeThickness,
        points: [{ x: nx, y: ny }],
      };
      setDocState((prev) => ({ ...prev, items: [...prev.items, strokeItem] }));
      interactionRef.current = { kind: 'draw_stroke', itemId: newId };
    } else if (activeTool === 'circle') {
      const circleItem: PhotoAnnotationItem = {
        id: newId,
        kind: 'circle',
        color: activeColor,
        thickness: activeThickness,
        cx: nx,
        cy: ny,
        rx: 0.015,
        ry: 0.015,
      };
      setDocState((prev) => ({ ...prev, items: [...prev.items, circleItem] }));
      interactionRef.current = { kind: 'draw_circle', itemId: newId, startX: nx, startY: ny };
    } else if (activeTool === 'rect') {
      const rectItem: PhotoAnnotationItem = {
        id: newId,
        kind: 'rect',
        color: activeColor,
        thickness: activeThickness,
        x: nx,
        y: ny,
        width: 0.02,
        height: 0.02,
      };
      setDocState((prev) => ({ ...prev, items: [...prev.items, rectItem] }));
      interactionRef.current = { kind: 'draw_rect', itemId: newId, startX: nx, startY: ny };
    } else if (activeTool === 'line' || activeTool === 'arrow') {
      const lineItem: PhotoAnnotationItem = {
        id: newId,
        kind: activeTool,
        color: activeColor,
        thickness: activeThickness,
        x1: nx,
        y1: ny,
        x2: nx + 0.005,
        y2: ny + 0.005,
      };
      setDocState((prev) => ({ ...prev, items: [...prev.items, lineItem] }));
      interactionRef.current = { kind: 'draw_line', itemId: newId, startX: nx, startY: ny };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = interactionRef.current;
    if (!drag) return;
    e.preventDefault();
    const { nx, ny } = getNormalizedPointerPos(e);

    if (drag.kind === 'crop') {
      const dx = nx - drag.startX;
      const dy = ny - drag.startY;
      const r = drag.startRect;
      if (drag.mode === 'move') {
        const nextX = Math.max(0, Math.min(1 - r.width, r.x + dx));
        const nextY = Math.max(0, Math.min(1 - r.height, r.y + dy));
        setDraftCrop({ x: nextX, y: nextY, width: r.width, height: r.height });
      } else {
        let left = r.x;
        let top = r.y;
        let right = r.x + r.width;
        let bottom = r.y + r.height;
        if (drag.mode === 'nw') {
          left = Math.min(nx, right - 0.1);
          top = Math.min(ny, bottom - 0.1);
        } else if (drag.mode === 'ne') {
          right = Math.max(nx, left + 0.1);
          top = Math.min(ny, bottom - 0.1);
        } else if (drag.mode === 'sw') {
          left = Math.min(nx, right - 0.1);
          bottom = Math.max(ny, top + 0.1);
        } else {
          right = Math.max(nx, left + 0.1);
          bottom = Math.max(ny, top + 0.1);
        }
        setDraftCrop(clampCropRect({ x: left, y: top, width: right - left, height: bottom - top }));
      }
      return;
    }

    if (drag.kind === 'erase') {
      const hit = findTopmostHitAnnotation(docStateRef.current.items, nx, ny, 0.032);
      if (hit) {
        drag.erasedAny = true;
        setDocState((prev) => ({
          ...prev,
          items: prev.items.filter((i) => i.id !== hit.id),
        }));
      }
      return;
    }

    if (drag.kind === 'move_item') {
      const dx = nx - drag.prevX;
      const dy = ny - drag.prevY;
      drag.prevX = nx;
      drag.prevY = ny;
      setDocState((prev) => ({
        ...prev,
        items: prev.items.map((it) => (it.id === drag.itemId ? moveAnnotationItem(it, dx, dy) : it)),
      }));
      return;
    }

    if (drag.kind === 'resize_item') {
      setDocState((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.id === drag.itemId ? resizeAnnotationItem(it, drag.handle, nx, ny) : it
        ),
      }));
      return;
    }

    if (drag.kind === 'draw_stroke') {
      setDocState((prev) => ({
        ...prev,
        items: prev.items.map((it) => {
          if (it.id !== drag.itemId || (it.kind !== 'pen' && it.kind !== 'brush')) return it;
          const last = it.points[it.points.length - 1];
          if (last && Math.hypot(nx - last.x, ny - last.y) < 0.003) return it;
          return { ...it, points: [...it.points, { x: nx, y: ny }] };
        }),
      }));
      return;
    }

    if (drag.kind === 'draw_circle') {
      const cx = (drag.startX + nx) / 2;
      const cy = (drag.startY + ny) / 2;
      const rx = Math.max(0.018, Math.abs(nx - drag.startX) / 2);
      const ry = Math.max(0.018, Math.abs(ny - drag.startY) / 2);
      setDocState((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.id === drag.itemId && it.kind === 'circle' ? { ...it, cx, cy, rx, ry } : it
        ),
      }));
      return;
    }

    if (drag.kind === 'draw_rect') {
      const x = Math.min(drag.startX, nx);
      const y = Math.min(drag.startY, ny);
      const width = Math.max(0.02, Math.abs(nx - drag.startX));
      const height = Math.max(0.02, Math.abs(ny - drag.startY));
      setDocState((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.id === drag.itemId && it.kind === 'rect' ? { ...it, x, y, width, height } : it
        ),
      }));
      return;
    }

    if (drag.kind === 'draw_line') {
      setDocState((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.id === drag.itemId && (it.kind === 'line' || it.kind === 'arrow')
            ? { ...it, x2: nx, y2: ny }
            : it
        ),
      }));
    }
  };

  const finishInteraction = () => {
    const drag = interactionRef.current;
    interactionRef.current = null;
    if (!drag) return;

    if (drag.kind === 'crop') return;

    const prevSnapshot = preDragDocRef.current;
    preDragDocRef.current = null;
    if (!prevSnapshot) return;

    if (drag.kind === 'erase') {
      if (drag.erasedAny) {
        setUndoStack((u) => [...u.slice(-39), prevSnapshot]);
        setRedoStack([]);
      }
      return;
    }

    if (
      drag.kind === 'draw_circle' ||
      drag.kind === 'draw_rect' ||
      drag.kind === 'draw_line' ||
      drag.kind === 'draw_stroke'
    ) {
      setSelectedItemId(drag.itemId);
    }

    setUndoStack((u) => [...u.slice(-39), prevSnapshot]);
    setRedoStack([]);
  };

  const handleSaveAnnotatedPhoto = async () => {
    setSaving(true);
    setEditorError('');
    try {
      const annotatedJpg = await renderAnnotatedPhotoJpg(
        originalPhotoDataUrl,
        docState,
        overlayMetadata
      );
      const jsonStr = serializeAnnotationDoc(docState);
      const markerCount = docState.items.filter(
        (i) => i.kind === 'marker' || i.kind === 'circle' || i.kind === 'text'
      ).length;
      onSave({
        originalPhotoDataUrl,
        annotatedPhotoDataUrl: annotatedJpg,
        annotationsJson: jsonStr,
        markerCount,
        caption: caption.trim(),
      });
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Failed to render annotated JPG.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const toolButtons: Array<{
    id: PhotoAnnotationTool;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'select', label: 'Move/Resize', icon: <MousePointer2 className="w-4 h-4" /> },
    { id: 'pen', label: 'Pen', icon: <Pencil className="w-4 h-4" /> },
    { id: 'brush', label: 'Highlight', icon: <Highlighter className="w-4 h-4" /> },
    { id: 'circle', label: 'Circle', icon: <Circle className="w-4 h-4" /> },
    { id: 'rect', label: 'Box', icon: <Square className="w-4 h-4" /> },
    { id: 'arrow', label: 'Arrow', icon: <ArrowUpRight className="w-4 h-4" /> },
    { id: 'line', label: 'Line', icon: <Minus className="w-4 h-4" /> },
    {
      id: 'marker',
      label: `Marker (${getNextMarkerNumber(docState.items)})`,
      icon: (
        <span className="w-4 h-4 rounded-full bg-orange-600 text-white text-[10px] font-bold inline-flex items-center justify-center">
          #
        </span>
      ),
    },
    { id: 'text', label: 'Text', icon: <Type className="w-4 h-4" /> },
    { id: 'eraser', label: 'Eraser', icon: <Eraser className="w-4 h-4" /> },
  ];

  const quickPresets =
    overlayMetadata.reportType === 'curing' ? QUICK_CURING_LABELS : QUICK_ISSUE_LABELS;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="AVY INFRA Photo Marking Editor"
      data-testid="photo-marking-editor-modal"
    >
      {/* Top Studio Header Bar */}
      <header className="bg-slate-900 border-b border-slate-800 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wider bg-orange-700 text-white rounded">
              {overlayMetadata.reportType === 'curing' ? 'Curing Photo' : 'Site Issue Photo'}
            </span>
            <h2 className="text-sm sm:text-base font-display font-bold text-white truncate">
              AVY INFRA — Photo Marking Editor
            </h2>
          </div>
          <p className="text-[11px] text-slate-400 truncate">
            {overlayMetadata.projectName} · {overlayMetadata.towerName} · {overlayMetadata.floorLabel}{' '}
            · Flat {overlayMetadata.flatNumber} · {overlayMetadata.areaName}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cancel</span>
          </button>
          <button
            type="button"
            onClick={handleSaveAnnotatedPhoto}
            disabled={saving || !loadedImage}
            data-testid="photo-editor-save-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-600 disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{saving ? 'Rendering JPG...' : 'Save Annotated JPG'}</span>
          </button>
        </div>
      </header>

      {/* Primary Drawing & Transform Toolbar */}
      <div className="bg-slate-900/95 border-b border-slate-800 px-3 py-2 flex flex-wrap items-center gap-2 shrink-0 overflow-x-auto">
        {/* Drawing Tools */}
        <div className="flex flex-wrap items-center gap-1 bg-slate-800/80 p-1 rounded-md border border-slate-700">
          {toolButtons.map((t) => {
            const active = !cropMode && activeTool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setCropMode(false);
                  setActiveTool(t.id);
                }}
                data-testid={`editor-tool-${t.id}`}
                title={t.label}
                aria-pressed={active}
                className={`inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-orange-600 text-white shadow-sm'
                    : 'text-slate-200 hover:bg-slate-700'
                }`}
              >
                {t.icon}
                <span className="hidden md:inline">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Color Swatches */}
        <div
          className="flex items-center gap-1.5 bg-slate-800/80 px-2 py-1.5 rounded-md border border-slate-700"
          role="group"
          aria-label="Marking color"
        >
          {PHOTO_MARKING_COLORS.map((c) => {
            const selected = activeColor === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => handleSelectColor(c.id)}
                data-testid={`editor-color-${c.label.toLowerCase()}`}
                aria-label={`Color ${c.label}`}
                title={c.label}
                className={`w-5 h-5 rounded-full border-2 transition-transform ${c.swatchClass} ${
                  selected ? 'scale-110 ring-2 ring-orange-400 border-white' : 'border-slate-600'
                }`}
              />
            );
          })}
        </div>

        {/* Line Thickness */}
        <div className="flex items-center gap-1 bg-slate-800/80 p-1 rounded-md border border-slate-700">
          {THICKNESS_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => handleSelectThickness(opt.value)}
              data-testid={`editor-thickness-${opt.value}`}
              aria-pressed={activeThickness === opt.value}
              className={`px-2 py-1 text-[11px] font-semibold rounded ${
                activeThickness === opt.value
                  ? 'bg-slate-200 text-slate-900'
                  : 'text-slate-300 hover:bg-slate-700'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Undo / Redo / Clear / Delete Selected */}
        <div className="flex items-center gap-1 bg-slate-800/80 p-1 rounded-md border border-slate-700">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            data-testid="editor-undo-btn"
            title="Undo"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-200 rounded hover:bg-slate-700 disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Undo</span>
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            data-testid="editor-redo-btn"
            title="Redo"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-200 rounded hover:bg-slate-700 disabled:opacity-35"
          >
            <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Redo</span>
          </button>
          <button
            type="button"
            onClick={handleClearAll}
            disabled={docState.items.length === 0}
            data-testid="editor-clear-btn"
            title="Clear all markings"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-300 rounded hover:bg-red-900/40 disabled:opacity-35"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Clear</span>
          </button>
          {selectedItemId && (
            <button
              type="button"
              onClick={handleDeleteSelected}
              data-testid="editor-delete-selected-btn"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-300 bg-amber-900/40 rounded hover:bg-amber-900/70"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Remove Selected</span>
            </button>
          )}
        </div>

        {/* Zoom, Rotate, Crop, Overlay Mode */}
        <div className="flex items-center gap-1 bg-slate-800/80 p-1 rounded-md border border-slate-700">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
            title="Zoom Out"
            aria-label="Zoom Out"
            data-testid="editor-zoom-out"
            className="p-1.5 text-slate-200 rounded hover:bg-slate-700"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Reset Zoom"
            className="px-1.5 py-1 text-[11px] font-mono font-semibold text-slate-200 rounded hover:bg-slate-700"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
            title="Zoom In"
            aria-label="Zoom In"
            data-testid="editor-zoom-in"
            className="p-1.5 text-slate-200 rounded hover:bg-slate-700"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <span className="w-px h-4 bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={() => handleRotate(-90)}
            title="Rotate Left 90°"
            aria-label="Rotate Left 90 degrees"
            data-testid="editor-rotate-left"
            className="p-1.5 text-slate-200 rounded hover:bg-slate-700"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleRotate(90)}
            title="Rotate Right 90°"
            aria-label="Rotate Right 90 degrees"
            data-testid="editor-rotate-right"
            className="p-1.5 text-slate-200 rounded hover:bg-slate-700"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleToggleCropMode}
            data-testid="editor-crop-toggle"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded ${
              cropMode ? 'bg-amber-600 text-white' : 'text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Crop className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{cropMode ? 'Cropping...' : 'Crop'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              commitDocChange((prev) => ({
                ...prev,
                overlayMode:
                  prev.overlayMode === 'bottom_overlay' ? 'footer_strip' : 'bottom_overlay',
              }))
            }
            data-testid="editor-overlay-mode-btn"
            title="Toggle info strip placement"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-200 rounded hover:bg-slate-700"
          >
            <Layers className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
            <span className="hidden lg:inline">
              {docState.overlayMode === 'bottom_overlay' ? 'Overlay Bar' : 'Footer Strip'}
            </span>
          </button>
        </div>
      </div>

      {/* Contextual Text Annotation Bar OR Crop Action Bar */}
      {(activeTool === 'text' || selectedItem?.kind === 'text') && !cropMode && (
        <div className="bg-slate-800 border-b border-slate-700 px-3 py-2 flex flex-wrap items-center gap-2 shrink-0">
          <span className="text-[11px] font-semibold text-orange-300 uppercase tracking-wider">
            {selectedItem?.kind === 'text' ? 'Edit Label:' : 'Tap Photo to Place Label:'}
          </span>
          <input
            type="text"
            value={textDraft}
            onChange={(e) => handleUpdateSelectedText(e.target.value)}
            placeholder="e.g. ISSUE 01 – TILE DAMAGE"
            data-testid="editor-text-input"
            className="px-2.5 py-1 text-xs bg-slate-900 border border-slate-600 rounded text-white w-64 focus:outline-none focus:ring-2 focus:ring-orange-500"
          />
          <button
            type="button"
            onClick={() => setTextPillBg((v) => !v)}
            className="px-2 py-1 text-[11px] font-semibold bg-slate-700 text-slate-200 rounded hover:bg-slate-600"
          >
            {textPillBg ? 'Dark Badge: ON' : 'Dark Badge: OFF'}
          </button>
          <div className="flex flex-wrap items-center gap-1">
            {quickPresets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleUpdateSelectedText(preset)}
                className="px-2 py-0.5 text-[10.5px] font-medium bg-slate-900 text-slate-200 border border-slate-700 rounded hover:border-orange-500"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      )}

      {cropMode && (
        <div className="bg-amber-950/90 border-b border-amber-700 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <p className="text-xs text-amber-100">
            Drag the corner handles or move the box to crop the photo.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetCrop}
              className="px-2.5 py-1 text-xs font-semibold text-amber-200 bg-slate-900 border border-amber-700 rounded hover:bg-slate-800"
            >
              Reset Crop
            </button>
            <button
              type="button"
              onClick={handleApplyCrop}
              data-testid="editor-apply-crop-btn"
              className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-amber-600 rounded hover:bg-amber-500"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Apply Crop</span>
            </button>
          </div>
        </div>
      )}

      {editorError && (
        <div className="bg-red-900/90 text-red-100 text-xs px-4 py-2 border-b border-red-700 shrink-0">
          {editorError}
        </div>
      )}

      {/* Main Canvas Workspace */}
      <div className="flex-1 overflow-auto p-3 sm:p-6 flex items-center justify-center bg-slate-950">
        {!loadedImage ? (
          <div className="text-sm text-slate-400 py-16">Loading photo canvas...</div>
        ) : (
          <div
            className="relative inline-block shadow-2xl border border-slate-700 rounded overflow-hidden bg-slate-900"
            style={{
              width: `${Math.round(Math.min(860, canvasDimensions.photoW) * zoom)}px`,
              maxWidth: zoom <= 1 ? '100%' : 'none',
            }}
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishInteraction}
              onPointerCancel={finishInteraction}
              data-testid="photo-marking-canvas"
              className="block w-full h-auto touch-none select-none cursor-crosshair"
            />
          </div>
        )}
      </div>

      {/* Bottom Caption & Status Strip */}
      <footer className="bg-slate-900 border-t border-slate-800 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
          <label
            htmlFor="photo-caption-input"
            className="text-[11px] font-semibold text-slate-400 whitespace-nowrap"
          >
            Photo Caption:
          </label>
          <input
            id="photo-caption-input"
            type="text"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Optional photo caption (e.g., Master Bathroom Damaged Tiles)"
            className="flex-1 max-w-md px-2.5 py-1 text-xs bg-slate-800 border border-slate-700 rounded text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
          />
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
          <span>Markings: {docState.items.length}</span>
          <span>Rotation: {docState.rotation}°</span>
          {docState.crop && <span className="text-amber-300">Cropped</span>}
          <span className="hidden sm:inline">Touch &amp; Mouse Ready</span>
        </div>
      </footer>
    </div>
  );
}
