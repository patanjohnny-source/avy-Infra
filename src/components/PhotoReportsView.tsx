import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Droplets,
  Eye,
  FileImage,
  Filter,
  ImagePlus,
  Layers,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getTodayIso } from '../data/seedData';
import type {
  PhotoInspectionReport,
  PhotoReportItem,
  PhotoReportPriority,
  PhotoReportStatus,
  PhotoReportType,
} from '../types/avy';
import {
  getScopedFlats,
  getScopedProjects,
  getScopedTowers,
  isAdminSession,
  isSupervisorSession,
} from '../utils/authAccess';
import {
  createEmptyAnnotationDoc,
  formatPhotoReportWhatsappMessage,
  parseAnnotationDoc,
  serializeAnnotationDoc,
  type PhotoOverlayMetadata,
} from '../utils/photoAnnotation';
import {
  compressOriginalSitePhotoDataUrl,
  dataUrlToJpgFile,
  renderAnnotatedPhotoJpg,
} from '../utils/photoCanvasRenderer';
import {
  PhotoMarkingEditorModal,
  type PhotoMarkingEditorSavePayload,
} from './PhotoMarkingEditorModal';

export interface PhotoReportLaunchContext {
  reportType?: PhotoReportType;
  projectId?: string;
  towerId?: string;
  floorLabel?: string;
  flatNumber?: string;
  areaName?: string;
  activityName?: string;
  nonce: number;
}

interface DraftPhotoItem {
  localKey: string;
  id?: string;
  caption: string;
  originalPhotoDataUrl: string;
  annotatedPhotoDataUrl: string;
  annotationsJson: string;
  markerCount: number;
}

interface PhotoReportsViewProps {
  initialLaunchContext?: PhotoReportLaunchContext;
}

const AREA_PRESETS = [
  'Master Bathroom',
  'Common Bathroom Flooring',
  'Kitchen Dado & Counter',
  'Living / Hall Flooring',
  'Bedroom Flooring',
  'Balcony / Utility',
  'Lift Lobby & Corridor',
];

const PRIORITY_BADGE_MAP: Record<PhotoReportPriority, string> = {
  low: 'bg-slate-100 text-slate-700 border-slate-300',
  medium: 'bg-amber-50 text-amber-800 border-amber-300',
  high: 'bg-red-50 text-red-800 border-red-300',
};

const STATUS_LABEL_MAP: Record<PhotoReportStatus, string> = {
  open: 'Open Issue',
  curing_in_progress: 'Curing in Progress',
  completed: 'Curing Completed',
  rectified: 'Rectified / Closed',
};

const STATUS_BADGE_MAP: Record<PhotoReportStatus, string> = {
  open: 'bg-red-50 text-red-800 border-red-200',
  curing_in_progress: 'bg-sky-50 text-sky-800 border-sky-200',
  completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  rectified: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

function formatDisplayDateTime(isoOrDate?: string): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function makeDraftKey(): string {
  return `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function triggerDataUrlDownload(dataUrl: string, fileName: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function extractMarkerSummaryLabels(items: PhotoReportItem[]): string[] {
  const labels: string[] = [];
  for (const item of items) {
    const doc = parseAnnotationDoc(item.annotationsJson);
    for (const ann of doc.items) {
      if (ann.kind === 'text' && ann.text.trim()) {
        labels.push(ann.text.trim());
      } else if (ann.kind === 'marker') {
        labels.push(`Point #${ann.number}`);
      }
    }
  }
  return Array.from(new Set(labels)).slice(0, 8);
}

export function PhotoReportsView({ initialLaunchContext }: PhotoReportsViewProps) {
  const {
    session,
    companyProfile,
    projects: rawProjects,
    towers: rawTowers,
    flats: rawFlats,
    photoReports = [],
    photoReportItems = [],
    savePhotoInspectionReport,
    updatePhotoReportStatus,
    deletePhotoInspectionReport,
  } = useStore();

  const isAdmin = isAdminSession(session);
  const isSupervisor = isSupervisorSession(session);
  const companyName = companyProfile?.companyName || 'AVY INFRA';

  const projects = useMemo(
    () => getScopedProjects(session, rawProjects, rawTowers),
    [session, rawProjects, rawTowers]
  );
  const towers = useMemo(() => getScopedTowers(session, rawTowers), [session, rawTowers]);
  const flats = useMemo(() => getScopedFlats(session, rawFlats), [session, rawFlats]);

  // Filter & Tab State
  const [activeTab, setActiveTab] = useState<'all' | PhotoReportType>('all');
  const [filterProjectId, setFilterProjectId] = useState<string>('all');
  const [filterTowerId, setFilterTowerId] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterDate, setFilterDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Composer Drawer/Card State
  const [composerOpen, setComposerOpen] = useState<boolean>(false);
  const [editingReportId, setEditingReportId] = useState<string | undefined>(undefined);
  const [reportType, setReportType] = useState<PhotoReportType>('issue');
  const [projectId, setProjectId] = useState<string>(projects[0]?.id || '');
  const [towerId, setTowerId] = useState<string>(towers[0]?.id || '');
  const [floorLabel, setFloorLabel] = useState<string>('3rd Floor');
  const [flatNumber, setFlatNumber] = useState<string>('302');
  const [areaName, setAreaName] = useState<string>('Master Bathroom');
  const [activityName, setActivityName] = useState<string>('Tile Inspection & Defect Marking');
  const [reportDate, setReportDate] = useState<string>(getTodayIso());
  const [reportedAtIso, setReportedAtIso] = useState<string>(() => new Date().toISOString());
  const [status, setStatus] = useState<PhotoReportStatus>('open');
  const [priority, setPriority] = useState<PhotoReportPriority>('high');
  const [summaryNotes, setSummaryNotes] = useState<string>('');
  const [draftPhotos, setDraftPhotos] = useState<DraftPhotoItem[]>([]);

  const [photoUploading, setPhotoUploading] = useState<boolean>(false);
  const [savingReport, setSavingReport] = useState<boolean>(false);
  const [composerError, setComposerError] = useState<string>('');
  const [feedbackBanner, setFeedbackBanner] = useState<string>('');

  // Active Photo Marking Editor Modal State
  const [markingTargetKey, setMarkingTargetKey] = useState<string | null>(null);

  // Preview & WhatsApp Share Modal State
  const [shareModalReportId, setShareModalReportId] = useState<string | null>(null);
  const [sharePhotoIndex, setSharePhotoIndex] = useState<number>(0);
  const [shareViewMode, setShareViewMode] = useState<'annotated' | 'original'>('annotated');
  const [whatsappPhone, setWhatsappPhone] = useState<string>('');
  const [whatsappMessage, setWhatsappMessage] = useState<string>('');
  const [shareStatusMsg, setShareStatusMsg] = useState<string>('');
  const [sharingBusy, setSharingBusy] = useState<boolean>(false);

  // Delete confirmation modal
  const [confirmDeleteReport, setConfirmDeleteReport] = useState<PhotoInspectionReport | null>(null);
  const [deletingReport, setDeletingReport] = useState<boolean>(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const resolvedProjectId = useMemo(() => {
    if (projectId && projects.some((p) => p.id === projectId)) return projectId;
    return projects[0]?.id || '';
  }, [projectId, projects]);

  const projectTowers = useMemo(
    () => towers.filter((t) => !resolvedProjectId || t.projectId === resolvedProjectId),
    [towers, resolvedProjectId]
  );

  const resolvedTowerId = useMemo(() => {
    if (towerId && projectTowers.some((t) => t.id === towerId)) return towerId;
    return projectTowers[0]?.id || '';
  }, [towerId, projectTowers]);

  const towerFlats = useMemo(
    () =>
      flats
        .filter((f) => f.towerId === resolvedTowerId)
        .sort((a, b) => a.floorNumber - b.floorNumber || a.unitNumber.localeCompare(b.unitNumber)),
    [flats, resolvedTowerId]
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === resolvedProjectId),
    [projects, resolvedProjectId]
  );
  const selectedTower = useMemo(
    () => towers.find((t) => t.id === resolvedTowerId),
    [towers, resolvedTowerId]
  );

  const currentOverlayMetadata: PhotoOverlayMetadata = useMemo(
    () => ({
      companyName,
      reportType,
      projectName: selectedProject?.name || 'AVY INFRA Site',
      towerName: selectedTower?.name || 'Tower',
      floorLabel: floorLabel.trim() || 'Ground Floor',
      flatNumber: flatNumber.trim() || 'Common',
      areaName: areaName.trim() || 'Bathroom Flooring',
      activityName:
        activityName.trim() ||
        (reportType === 'curing' ? 'Flooring Curing & Ponding' : 'Tile Defect Inspection'),
      dateTimeLabel: formatDisplayDateTime(reportedAtIso),
      reportedBy: session?.displayName || 'AVY INFRA Admin',
    }),
    [
      companyName,
      reportType,
      selectedProject?.name,
      selectedTower?.name,
      floorLabel,
      flatNumber,
      areaName,
      activityName,
      reportedAtIso,
      session?.displayName,
    ]
  );

  const openNewComposer = (
    type: PhotoReportType,
    preset?: Partial<PhotoReportLaunchContext>
  ) => {
    const nextProjId =
      preset?.projectId && projects.some((p) => p.id === preset.projectId)
        ? preset.projectId
        : projects[0]?.id || '';
    const candidateTowers = towers.filter((t) => !nextProjId || t.projectId === nextProjId);
    const nextTowerId =
      preset?.towerId && candidateTowers.some((t) => t.id === preset.towerId)
        ? preset.towerId
        : candidateTowers[0]?.id || '';
    const defaultFlat = flats.find((f) => f.towerId === nextTowerId);

    setEditingReportId(undefined);
    setReportType(type);
    setProjectId(nextProjId);
    setTowerId(nextTowerId);
    setFloorLabel(
      preset?.floorLabel || defaultFlat?.floorLabel || '3rd Floor'
    );
    setFlatNumber(preset?.flatNumber || defaultFlat?.unitNumber || '302');
    setAreaName(
      preset?.areaName ||
        (type === 'curing' ? 'Bathroom Flooring' : 'Master Bathroom')
    );
    setActivityName(
      preset?.activityName ||
        (type === 'curing'
          ? 'Bathroom Flooring Curing Completed'
          : 'Tile Damage & Level Inspection')
    );
    setReportDate(getTodayIso());
    setReportedAtIso(new Date().toISOString());
    setStatus(type === 'curing' ? 'curing_in_progress' : 'open');
    setPriority(type === 'curing' ? 'medium' : 'high');
    setSummaryNotes('');
    setDraftPhotos([]);
    setComposerError('');
    setComposerOpen(true);
  };

  useEffect(() => {
    if (!initialLaunchContext) return;
    openNewComposer(initialLaunchContext.reportType || 'issue', initialLaunchContext);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLaunchContext?.nonce]);

  const handleOpenEditReport = (report: PhotoInspectionReport) => {
    const items = photoReportItems
      .filter((i) => i.reportId === report.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    setEditingReportId(report.id);
    setReportType(report.reportType);
    setProjectId(report.projectId);
    setTowerId(report.towerId);
    setFloorLabel(report.floorLabel);
    setFlatNumber(report.flatNumber);
    setAreaName(report.areaName);
    setActivityName(report.activityName);
    setReportDate(report.reportDate);
    setReportedAtIso(report.reportedAt || new Date().toISOString());
    setStatus(report.status);
    setPriority(report.priority);
    setSummaryNotes(report.summaryNotes);
    setDraftPhotos(
      items.map((it) => ({
        localKey: it.id,
        id: it.id,
        caption: it.caption || '',
        originalPhotoDataUrl: it.originalPhotoDataUrl,
        annotatedPhotoDataUrl: it.annotatedPhotoDataUrl,
        annotationsJson: it.annotationsJson,
        markerCount: it.markerCount,
      }))
    );
    setComposerError('');
    setComposerOpen(true);
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setPhotoUploading(true);
    setComposerError('');
    try {
      const files = Array.from(fileList).slice(0, 10);
      const newlyAdded: DraftPhotoItem[] = [];
      for (const file of files) {
        const originalDataUrl = await compressOriginalSitePhotoDataUrl(file);
        const emptyDoc = createEmptyAnnotationDoc();
        const initialAnnotated = await renderAnnotatedPhotoJpg(
          originalDataUrl,
          emptyDoc,
          currentOverlayMetadata
        );
        newlyAdded.push({
          localKey: makeDraftKey(),
          caption: '',
          originalPhotoDataUrl: originalDataUrl,
          annotatedPhotoDataUrl: initialAnnotated,
          annotationsJson: serializeAnnotationDoc(emptyDoc),
          markerCount: 0,
        });
      }
      setDraftPhotos((prev) => [...prev, ...newlyAdded]);
      if (newlyAdded.length > 0) {
        setMarkingTargetKey(newlyAdded[0].localKey);
      }
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Unable to read selected photo.');
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleSaveEditorPhoto = (payload: PhotoMarkingEditorSavePayload) => {
    if (!markingTargetKey) return;
    setDraftPhotos((prev) =>
      prev.map((item) =>
        item.localKey === markingTargetKey
          ? {
              ...item,
              originalPhotoDataUrl: payload.originalPhotoDataUrl,
              annotatedPhotoDataUrl: payload.annotatedPhotoDataUrl,
              annotationsJson: payload.annotationsJson,
              markerCount: payload.markerCount,
              caption: payload.caption,
            }
          : item
      )
    );
    setMarkingTargetKey(null);
  };

  const handleMoveDraftPhoto = (idx: number, delta: -1 | 1) => {
    setDraftPhotos((prev) => {
      const targetIdx = idx + delta;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const handleRemoveDraftPhoto = (localKey: string) => {
    setDraftPhotos((prev) => prev.filter((p) => p.localKey !== localKey));
  };

  const handleSaveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setComposerError('');
    if (!resolvedProjectId || !resolvedTowerId) {
      setComposerError('Select a valid Project and Tower first.');
      return;
    }
    if (draftPhotos.length === 0) {
      setComposerError('Capture or upload at least one photo and save markings before saving the report.');
      return;
    }

    setSavingReport(true);
    try {
      // Re-render final annotated JPG for every photo so the AVY INFRA overlay reflects exact saved metadata
      const finalizedItems = await Promise.all(
        draftPhotos.map(async (item) => {
          const parsedDoc = parseAnnotationDoc(item.annotationsJson);
          const freshAnnotatedJpg = await renderAnnotatedPhotoJpg(
            item.originalPhotoDataUrl,
            parsedDoc,
            currentOverlayMetadata
          );
          return {
            id: item.id,
            caption: item.caption,
            originalPhotoDataUrl: item.originalPhotoDataUrl,
            annotatedPhotoDataUrl: freshAnnotatedJpg,
            annotationsJson: item.annotationsJson,
            markerCount: item.markerCount,
          };
        })
      );

      const saved = await savePhotoInspectionReport({
        reportId: editingReportId,
        reportType,
        projectId: resolvedProjectId,
        towerId: resolvedTowerId,
        floorLabel: floorLabel.trim() || 'Ground Floor',
        flatNumber: flatNumber.trim() || 'Common',
        areaName: areaName.trim() || 'Bathroom Flooring',
        activityName:
          activityName.trim() ||
          (reportType === 'curing' ? 'Flooring Curing' : 'Tile Defect Inspection'),
        reportDate,
        reportedAt: reportedAtIso,
        summaryNotes: summaryNotes.trim(),
        status,
        priority,
        items: finalizedItems,
      });

      setComposerOpen(false);
      setEditingReportId(undefined);
      setFeedbackBanner(
        `Saved ${saved.report.reportType === 'curing' ? 'Curing Photo Report' : 'Site Issue Photo Report'} for ${saved.report.projectName} · Flat ${saved.report.flatNumber} (${saved.items.length} photo${saved.items.length === 1 ? '' : 's'}).`
      );
      // Immediately open Preview & Share modal so engineer can inspect & share right away
      openPreviewShareModal(saved.report, saved.items);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Failed to save photo report.');
    } finally {
      setSavingReport(false);
    }
  };

  const itemsByReportId = useMemo(() => {
    const map = new Map<string, PhotoReportItem[]>();
    for (const it of photoReportItems) {
      const list = map.get(it.reportId) || [];
      list.push(it);
      map.set(it.reportId, list);
    }
    for (const [k, list] of map.entries()) {
      map.set(
        k,
        [...list].sort((a, b) => a.sortOrder - b.sortOrder)
      );
    }
    return map;
  }, [photoReportItems]);

  const scopedReports = useMemo(() => {
    const allowedTowerIds = new Set(towers.map((t) => t.id));
    const q = searchQuery.trim().toLowerCase();
    return photoReports
      .filter((r) => {
        if (isSupervisor && !allowedTowerIds.has(r.towerId)) return false;
        if (activeTab !== 'all' && r.reportType !== activeTab) return false;
        if (filterProjectId !== 'all' && r.projectId !== filterProjectId) return false;
        if (filterTowerId !== 'all' && r.towerId !== filterTowerId) return false;
        if (filterStatus !== 'all' && r.status !== filterStatus) return false;
        if (filterDate && r.reportDate !== filterDate) return false;
        if (q) {
          const hay = [
            r.projectName,
            r.towerName,
            r.floorLabel,
            r.flatNumber,
            r.areaName,
            r.activityName,
            r.reportedByName,
            r.summaryNotes,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          b.reportDate.localeCompare(a.reportDate) || b.reportedAt.localeCompare(a.reportedAt)
      );
  }, [
    photoReports,
    towers,
    isSupervisor,
    activeTab,
    filterProjectId,
    filterTowerId,
    filterStatus,
    filterDate,
    searchQuery,
  ]);

  const counts = useMemo(() => {
    const allowedTowerIds = new Set(towers.map((t) => t.id));
    const visible = isSupervisor
      ? photoReports.filter((r) => allowedTowerIds.has(r.towerId))
      : photoReports;
    return {
      all: visible.length,
      issue: visible.filter((r) => r.reportType === 'issue').length,
      curing: visible.filter((r) => r.reportType === 'curing').length,
    };
  }, [photoReports, towers, isSupervisor]);

  const openPreviewShareModal = (
    report: PhotoInspectionReport,
    overrideItems?: PhotoReportItem[],
    initialIndex = 0
  ) => {
    const items = overrideItems || itemsByReportId.get(report.id) || [];
    const proj = rawProjects.find((p) => p.id === report.projectId);
    const twr = rawTowers.find((t) => t.id === report.towerId);
    const defaultPhone =
      twr?.supervisorPhone || proj?.engineerPhone || proj?.managerPhone || '';

    const markerLabels = extractMarkerSummaryLabels(items);
    const msg = formatPhotoReportWhatsappMessage({
      companyName,
      reportType: report.reportType,
      projectName: report.projectName,
      towerName: report.towerName,
      floorLabel: report.floorLabel,
      flatNumber: report.flatNumber,
      areaName: report.areaName,
      activityName: report.activityName,
      dateTimeLabel: formatDisplayDateTime(report.reportedAt || report.reportDate),
      reportedBy: report.reportedByName,
      summaryNotes: report.summaryNotes,
      photoCount: items.length,
      markerLabels,
    });

    setShareModalReportId(report.id);
    setSharePhotoIndex(Math.max(0, Math.min(items.length - 1, initialIndex)));
    setShareViewMode('annotated');
    setWhatsappPhone(defaultPhone);
    setWhatsappMessage(msg);
    setShareStatusMsg('');
  };

  const activeShareReport = useMemo(
    () => photoReports.find((r) => r.id === shareModalReportId) || null,
    [photoReports, shareModalReportId]
  );

  const activeShareItems = useMemo(
    () => (activeShareReport ? itemsByReportId.get(activeShareReport.id) || [] : []),
    [activeShareReport, itemsByReportId]
  );

  const activeSharePhoto = activeShareItems[sharePhotoIndex] || activeShareItems[0] || null;

  const whatsappDirectUrl = useMemo(() => {
    const cleanDigits = whatsappPhone.replace(/\D/g, '');
    const withCountry =
      cleanDigits.length === 10
        ? `91${cleanDigits}`
        : cleanDigits.length >= 11
          ? cleanDigits
          : '';
    const encoded = encodeURIComponent(whatsappMessage);
    return withCountry
      ? `https://wa.me/${withCountry}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;
  }, [whatsappPhone, whatsappMessage]);

  const handleNativeShareAnnotatedJpg = async () => {
    if (!activeShareReport || activeShareItems.length === 0) return;
    setSharingBusy(true);
    setShareStatusMsg('');
    try {
      const files = await Promise.all(
        activeShareItems.map((it, idx) =>
          dataUrlToJpgFile(
            it.annotatedPhotoDataUrl || it.originalPhotoDataUrl,
            `AVY_${activeShareReport.reportType}_Flat_${activeShareReport.flatNumber}_Photo_${idx + 1}.jpg`
          )
        )
      );

      const navShare = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
        share?: (data?: ShareData) => Promise<void>;
      };

      if (
        typeof navShare.share === 'function' &&
        (typeof navShare.canShare !== 'function' || navShare.canShare({ files }))
      ) {
        await navShare.share({
          title: `${companyName} — ${activeShareReport.projectName} Flat ${activeShareReport.flatNumber}`,
          text: whatsappMessage,
          files,
        });
        setShareStatusMsg('Shared annotated JPG photo(s) and report details.');
      } else {
        // Download all annotated JPGs cleanly and copy WhatsApp text so desktop users can attach immediately
        activeShareItems.forEach((it, idx) => {
          triggerDataUrlDownload(
            it.annotatedPhotoDataUrl || it.originalPhotoDataUrl,
            `AVY_${activeShareReport.reportType}_Flat_${activeShareReport.flatNumber}_Photo_${idx + 1}.jpg`
          );
        });
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(whatsappMessage).catch(() => {});
        }
        setShareStatusMsg(
          'Annotated JPG downloaded and report text copied. Click "Open WhatsApp" below and attach the downloaded JPG.'
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setShareStatusMsg('Share cancelled.');
      } else {
        setShareStatusMsg(
          err instanceof Error
            ? err.message
            : 'Use Download JPG + Open WhatsApp button below to share.'
        );
      }
    } finally {
      setSharingBusy(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(whatsappMessage);
      setShareStatusMsg('Report details copied to clipboard.');
    } catch {
      setShareStatusMsg('Copy the text manually from the message box.');
    }
  };

  const markingTargetPhoto = useMemo(
    () => draftPhotos.find((p) => p.localKey === markingTargetKey) || null,
    [draftPhotos, markingTargetKey]
  );

  return (
    <div className="space-y-6" data-testid="photo-reports-view">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5 text-orange-700" aria-hidden="true" />
            <h1 className="text-lg font-display font-bold text-slate-900">
              AVY INFRA — Curing &amp; Site Issue Photo Marking Reports
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Capture or upload site photos, mark issues or curing zones with arrows, circles, numbered tags, labels &amp; AVY INFRA site stamps, preserve original photos separately, and share high-quality JPGs on WhatsApp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="new-issue-photo-report-btn"
            onClick={() => openNewComposer('issue')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 whitespace-nowrap"
          >
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Site Issue Photo Report</span>
          </button>
          <button
            type="button"
            data-testid="new-curing-photo-report-btn"
            onClick={() => openNewComposer('curing')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 whitespace-nowrap"
          >
            <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Curing Photo Report</span>
          </button>
        </div>
      </div>

      {feedbackBanner && (
        <div
          role="status"
          className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between gap-3 text-xs font-medium text-emerald-900"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>{feedbackBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner('')}
            aria-label="Dismiss notification"
            className="p-1 text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Report Composer Form */}
      {composerOpen && (
        <section
          data-testid="photo-report-composer"
          className="bg-white border-2 border-orange-200 rounded-lg p-5 space-y-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2.5">
              <span
                className={`px-2.5 py-1 text-[11px] font-mono font-bold uppercase rounded ${
                  reportType === 'curing'
                    ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                    : 'bg-red-100 text-red-900 border border-red-300'
                }`}
              >
                {reportType === 'curing' ? 'Curing Photo Report' : 'Site Issue Photo Report'}
              </span>
              <h2 className="text-base font-display font-bold text-slate-900">
                {editingReportId ? 'Edit & Re-Mark Photo Report' : 'Create Annotated Photo Report'}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => {
                setComposerOpen(false);
                setEditingReportId(undefined);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 rounded hover:bg-slate-200"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Close</span>
            </button>
          </div>

          <form onSubmit={handleSaveReport} className="space-y-5">
            {composerError && (
              <div
                role="alert"
                className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {composerError}
              </div>
            )}

            {/* Report Type + Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Report Category
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setReportType('issue');
                      if (status === 'curing_in_progress' || status === 'completed') {
                        setStatus('open');
                      }
                      if (activityName === 'Bathroom Flooring Curing Completed') {
                        setActivityName('Tile Damage & Level Inspection');
                      }
                    }}
                    className={`px-2.5 py-2 text-xs font-semibold rounded border text-center ${
                      reportType === 'issue'
                        ? 'bg-red-700 text-white border-red-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Site Issue
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReportType('curing');
                      if (status === 'open') {
                        setStatus('curing_in_progress');
                      }
                      if (activityName === 'Tile Damage & Level Inspection') {
                        setActivityName('Bathroom Flooring Curing Completed');
                      }
                    }}
                    className={`px-2.5 py-2 text-xs font-semibold rounded border text-center ${
                      reportType === 'curing'
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Curing Photo
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="pr-project" className="block text-xs font-semibold text-slate-700 mb-1">
                  Project
                </label>
                <select
                  id="pr-project"
                  value={resolvedProjectId}
                  onChange={(e) => {
                    const nextP = e.target.value;
                    setProjectId(nextP);
                    const firstTwr = towers.find((t) => t.projectId === nextP);
                    if (firstTwr) setTowerId(firstTwr.id);
                  }}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pr-tower" className="block text-xs font-semibold text-slate-700 mb-1">
                  Tower / Wing
                </label>
                <select
                  id="pr-tower"
                  value={resolvedTowerId}
                  onChange={(e) => setTowerId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {projectTowers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pr-date" className="block text-xs font-semibold text-slate-700 mb-1">
                  Report Date
                </label>
                <input
                  id="pr-date"
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label htmlFor="pr-flat" className="block text-xs font-semibold text-slate-700 mb-1">
                  Flat / Unit Number
                </label>
                <input
                  id="pr-flat"
                  type="text"
                  list="pr-flat-suggestions"
                  value={flatNumber}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFlatNumber(val);
                    const matchedFlat = towerFlats.find(
                      (f) => f.unitNumber.toLowerCase() === val.trim().toLowerCase()
                    );
                    if (matchedFlat?.floorLabel) {
                      setFloorLabel(matchedFlat.floorLabel);
                    }
                  }}
                  placeholder="e.g. 302"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                />
                <datalist id="pr-flat-suggestions">
                  {towerFlats.map((f) => (
                    <option key={f.id} value={f.unitNumber}>
                      {f.floorLabel || `Floor ${f.floorNumber}`} · {f.unitType}
                    </option>
                  ))}
                </datalist>
              </div>

              <div>
                <label htmlFor="pr-floor" className="block text-xs font-semibold text-slate-700 mb-1">
                  Floor
                </label>
                <input
                  id="pr-floor"
                  type="text"
                  value={floorLabel}
                  onChange={(e) => setFloorLabel(e.target.value)}
                  placeholder="e.g. 3rd Floor"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label htmlFor="pr-area" className="block text-xs font-semibold text-slate-700 mb-1">
                  Area / Location
                </label>
                <input
                  id="pr-area"
                  type="text"
                  list="pr-area-suggestions"
                  value={areaName}
                  onChange={(e) => setAreaName(e.target.value)}
                  placeholder="e.g. Master Bathroom"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                />
                <datalist id="pr-area-suggestions">
                  {AREA_PRESETS.map((a) => (
                    <option key={a} value={a} />
                  ))}
                </datalist>
              </div>

              <div>
                <label htmlFor="pr-activity" className="block text-xs font-semibold text-slate-700 mb-1">
                  Activity
                </label>
                <input
                  id="pr-activity"
                  type="text"
                  value={activityName}
                  onChange={(e) => setActivityName(e.target.value)}
                  placeholder="e.g. Bathroom Flooring Curing"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label htmlFor="pr-status" className="block text-xs font-semibold text-slate-700 mb-1">
                  Status
                </label>
                <select
                  id="pr-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as PhotoReportStatus)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="open">Open Issue</option>
                  <option value="curing_in_progress">Curing in Progress</option>
                  <option value="completed">Curing Completed</option>
                  <option value="rectified">Rectified / Closed</option>
                </select>
              </div>

              <div>
                <label htmlFor="pr-priority" className="block text-xs font-semibold text-slate-700 mb-1">
                  Severity / Priority
                </label>
                <select
                  id="pr-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PhotoReportPriority)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="high">High Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="low">Low / Routine</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="pr-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Inspection / Curing Summary Notes
                </label>
                <input
                  id="pr-notes"
                  type="text"
                  value={summaryNotes}
                  onChange={(e) => setSummaryNotes(e.target.value)}
                  placeholder="e.g., 3 tile issues marked in Master Bathroom; rectification needed before grouting"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            {/* Auto Information Stamp Preview Strip */}
            <div className="bg-slate-900 text-slate-100 rounded-md px-4 py-2.5 text-[11px] font-mono flex flex-wrap items-center gap-x-4 gap-y-1 border-t-2 border-orange-600">
              <span className="font-bold text-orange-400">{companyName} AUTO STAMP:</span>
              <span>PROJECT: {currentOverlayMetadata.projectName}</span>
              <span>TOWER: {currentOverlayMetadata.towerName}</span>
              <span>FLOOR: {currentOverlayMetadata.floorLabel}</span>
              <span>FLAT: {currentOverlayMetadata.flatNumber}</span>
              <span>AREA: {currentOverlayMetadata.areaName}</span>
              <span>ACTIVITY: {currentOverlayMetadata.activityName}</span>
              <span>DATE &amp; TIME: {currentOverlayMetadata.dateTimeLabel}</span>
              <span>REPORTED BY: {currentOverlayMetadata.reportedBy}</span>
            </div>

            {/* Multi-Photo Upload / Camera Capture & Annotated Photo Gallery */}
            <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-orange-700" aria-hidden="true" />
                    <span>Report Photos ({draftPhotos.length})</span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Each photo preserves its unedited original copy, editable marking data, and final stamped high-quality JPG.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <input
                    ref={uploadInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    data-testid="photo-report-upload-input"
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={photoUploading}
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5 text-orange-700" aria-hidden="true" />
                    <span>Capture Camera Photo</span>
                  </button>
                  <button
                    type="button"
                    disabled={photoUploading}
                    data-testid="photo-report-upload-btn"
                    onClick={() => uploadInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{photoUploading ? 'Processing Photo...' : 'Upload & Mark Photo(s)'}</span>
                  </button>
                </div>
              </div>

              {draftPhotos.length === 0 ? (
                <div className="py-10 px-4 border-2 border-dashed border-slate-300 rounded-lg text-center space-y-2 bg-white">
                  <ImagePlus className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
                  <p className="text-xs font-medium text-slate-700">
                    No photos added yet. Capture or upload one or more site photos to launch the Photo Marking Editor.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {draftPhotos.map((item, idx) => (
                    <div
                      key={item.localKey}
                      data-testid={`draft-photo-card-${idx}`}
                      className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs flex flex-col"
                    >
                      <div className="relative bg-slate-900 aspect-video overflow-hidden">
                        <img
                          src={item.annotatedPhotoDataUrl || item.originalPhotoDataUrl}
                          alt={item.caption || `Annotated Photo ${idx + 1}`}
                          className="w-full h-full object-contain"
                        />
                        <span className="absolute top-2 left-2 px-2 py-0.5 text-[10px] font-mono font-bold bg-slate-950/85 text-white rounded">
                          Photo #{idx + 1} · {item.markerCount} markings
                        </span>
                      </div>

                      <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
                        <input
                          type="text"
                          value={item.caption}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftPhotos((prev) =>
                              prev.map((p) =>
                                p.localKey === item.localKey ? { ...p, caption: val } : p
                              )
                            );
                          }}
                          placeholder={`Caption for Photo #${idx + 1}...`}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded"
                        />

                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <button
                            type="button"
                            onClick={() => setMarkingTargetKey(item.localKey)}
                            data-testid={`draft-photo-mark-btn-${idx}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-orange-700 rounded hover:bg-orange-800"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                            <span>Mark / Edit</span>
                          </button>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveDraftPhoto(idx, -1)}
                              aria-label="Move photo earlier"
                              className="p-1.5 text-slate-600 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-30"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === draftPhotos.length - 1}
                              onClick={() => handleMoveDraftPhoto(idx, 1)}
                              aria-label="Move photo later"
                              className="p-1.5 text-slate-600 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-30"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveDraftPhoto(item.localKey)}
                              aria-label={`Remove photo ${idx + 1}`}
                              className="p-1.5 text-red-600 border border-red-200 rounded hover:bg-red-50"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setComposerOpen(false);
                  setEditingReportId(undefined);
                }}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingReport || draftPhotos.length === 0}
                data-testid="save-photo-report-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {savingReport
                    ? 'Generating JPGs & Saving...'
                    : editingReportId
                      ? 'Update Photo Report'
                      : 'Save Photo Report & Preview'}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filter & Report Type Tabs */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${
                activeTab === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              All Reports ({counts.all})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('issue')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${
                activeTab === 'issue'
                  ? 'bg-red-700 text-white border-red-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Site Issue Reports ({counts.issue})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('curing')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${
                activeTab === 'curing'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Curing Photo Reports ({counts.curing})
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Filter className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{scopedReports.length} matching report(s)</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search flat, area, activity, engineer, or notes..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            />
          </div>

          <select
            aria-label="Filter by project"
            value={filterProjectId}
            onChange={(e) => {
              setFilterProjectId(e.target.value);
              setFilterTowerId('all');
            }}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="all">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by tower"
            value={filterTowerId}
            onChange={(e) => setFilterTowerId(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="all">All Towers</option>
            {towers
              .filter((t) => filterProjectId === 'all' || t.projectId === filterProjectId)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>

          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Filter by status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Status</option>
              <option value="open">Open Issue</option>
              <option value="curing_in_progress">Curing In Progress</option>
              <option value="completed">Completed</option>
              <option value="rectified">Rectified</option>
            </select>
            <input
              type="date"
              aria-label="Filter by date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
        </div>
      </section>

      {/* Saved Reports List */}
      {scopedReports.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
          <FileImage className="w-10 h-10 text-slate-300 mx-auto" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-800">
              No Annotated Photo Reports Found
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Create a Site Issue Photo Report or Curing Photo Report to annotate site photos with arrows, circles, numbered markers, labels, and automatic AVY INFRA project/flat details.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => openNewComposer('issue')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create Site Issue Report</span>
            </button>
            <button
              type="button"
              onClick={() => openNewComposer('curing')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create Curing Photo Report</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {scopedReports.map((report) => {
            const items = itemsByReportId.get(report.id) || [];
            const totalMarkers = items.reduce((sum, it) => sum + (it.markerCount || 0), 0);

            return (
              <article
                key={report.id}
                data-testid={`photo-report-card-${report.id}`}
                className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5 flex flex-col justify-between shadow-2xs"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-mono font-bold uppercase rounded border ${
                            report.reportType === 'curing'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-red-50 text-red-800 border-red-200'
                          }`}
                        >
                          {report.reportType === 'curing' ? 'CURING PHOTO' : 'SITE ISSUE'}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                            PRIORITY_BADGE_MAP[report.priority]
                          }`}
                        >
                          {report.priority}
                        </span>
                        <span className="px-2 py-0.5 text-[10px] font-mono bg-slate-100 text-slate-700 rounded">
                          {items.length || report.photoCount} photo
                          {(items.length || report.photoCount) === 1 ? '' : 's'}
                        </span>
                        {totalMarkers > 0 && (
                          <span className="px-2 py-0.5 text-[10px] font-mono bg-orange-50 text-orange-800 border border-orange-200 rounded">
                            {totalMarkers} markings
                          </span>
                        )}
                      </div>

                      <h2 className="text-sm font-bold text-slate-900">
                        {report.projectName} · {report.towerName} · Flat{' '}
                        <span className="font-mono">{report.flatNumber}</span>
                      </h2>
                      <p className="text-xs text-slate-600">
                        {report.floorLabel} · {report.areaName} ·{' '}
                        <span className="font-medium text-slate-800">{report.activityName}</span>
                      </p>
                    </div>

                    <select
                      aria-label={`Update status for Flat ${report.flatNumber} report`}
                      value={report.status}
                      onChange={(e) =>
                        updatePhotoReportStatus(report.id, {
                          status: e.target.value as PhotoReportStatus,
                        })
                      }
                      className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                        STATUS_BADGE_MAP[report.status]
                      }`}
                    >
                      {Object.entries(STATUS_LABEL_MAP).map(([val, lbl]) => (
                        <option key={val} value={val}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </div>

                  {report.summaryNotes && (
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                      {report.summaryNotes}
                    </p>
                  )}

                  {/* Annotated Photo Thumbnails */}
                  {items.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {items.map((item, idx) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => openPreviewShareModal(report, items, idx)}
                          className="group relative bg-slate-900 rounded-md overflow-hidden border border-slate-200 aspect-video text-left focus:outline-none focus:ring-2 focus:ring-orange-600"
                        >
                          <img
                            src={item.annotatedPhotoDataUrl || item.originalPhotoDataUrl}
                            alt={item.caption || `Report photo ${idx + 1}`}
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                          />
                          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-950/85 text-white rounded inline-flex items-center gap-1">
                            <Eye className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>#{idx + 1}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer Metadata & Actions */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <div className="font-mono">
                    {formatDisplayDateTime(report.reportedAt || report.reportDate)} · By{' '}
                    <span className="font-semibold text-slate-700">{report.reportedByName}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`report-preview-share-btn-${report.id}`}
                      onClick={() => openPreviewShareModal(report, items, 0)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded hover:bg-emerald-800"
                    >
                      <Share2 className="w-3 h-3" aria-hidden="true" />
                      <span>Preview &amp; WhatsApp</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`report-edit-btn-${report.id}`}
                      onClick={() => handleOpenEditReport(report)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      <span>Re-Mark / Edit</span>
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        data-testid={`report-delete-btn-${report.id}`}
                        onClick={() => setConfirmDeleteReport(report)}
                        aria-label="Delete photo report"
                        className="p-1.5 text-red-700 border border-red-200 rounded hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Interactive Touch- & Mouse-Friendly Photo Marking Editor Modal */}
      {markingTargetPhoto && (
        <PhotoMarkingEditorModal
          isOpen={Boolean(markingTargetPhoto)}
          originalPhotoDataUrl={markingTargetPhoto.originalPhotoDataUrl}
          initialAnnotationsJson={markingTargetPhoto.annotationsJson}
          initialCaption={markingTargetPhoto.caption}
          overlayMetadata={currentOverlayMetadata}
          onCancel={() => setMarkingTargetKey(null)}
          onSave={handleSaveEditorPhoto}
        />
      )}

      {/* Multi-Photo Preview & WhatsApp Share Modal */}
      {activeShareReport && activeSharePhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Preview Annotated Photo Report and Share via WhatsApp"
          data-testid="photo-preview-share-modal"
        >
          <div className="w-full max-w-5xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden max-h-[94vh] flex flex-col">
            <header className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50 shrink-0">
              <div>
                <h2 className="text-sm sm:text-base font-display font-bold text-slate-900">
                  {companyName} — Preview &amp; WhatsApp Share (Flat {activeShareReport.flatNumber} ·{' '}
                  {activeShareReport.areaName})
                </h2>
                <p className="text-[11px] text-slate-500">
                  {activeShareReport.projectName} · {activeShareReport.towerName} ·{' '}
                  {activeShareReport.floorLabel} · {activeShareItems.length} photo
                  {activeShareItems.length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShareModalReportId(null)}
                aria-label="Close preview modal"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left: Photo Preview & Original/Annotated Switcher */}
              <div className="lg:col-span-7 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-md border border-slate-300 bg-slate-100 p-0.5">
                    <button
                      type="button"
                      data-testid="preview-toggle-annotated"
                      onClick={() => setShareViewMode('annotated')}
                      className={`px-3 py-1 text-xs font-semibold rounded ${
                        shareViewMode === 'annotated'
                          ? 'bg-orange-700 text-white'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      Annotated JPG
                    </button>
                    <button
                      type="button"
                      data-testid="preview-toggle-original"
                      onClick={() => setShareViewMode('original')}
                      className={`px-3 py-1 text-xs font-semibold rounded ${
                        shareViewMode === 'original'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      Original Unedited
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="download-annotated-jpg-btn"
                      onClick={() =>
                        triggerDataUrlDownload(
                          activeSharePhoto.annotatedPhotoDataUrl ||
                            activeSharePhoto.originalPhotoDataUrl,
                          `AVY_${activeShareReport.reportType}_Flat_${activeShareReport.flatNumber}_Photo_${sharePhotoIndex + 1}_Annotated.jpg`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download Annotated JPG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerDataUrlDownload(
                          activeSharePhoto.originalPhotoDataUrl,
                          `AVY_${activeShareReport.reportType}_Flat_${activeShareReport.flatNumber}_Photo_${sharePhotoIndex + 1}_Original.jpg`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Original</span>
                    </button>
                  </div>
                </div>

                <div className="relative bg-slate-950 rounded-lg overflow-hidden border border-slate-200 flex items-center justify-center min-h-[280px] max-h-[58vh]">
                  <img
                    src={
                      shareViewMode === 'original'
                        ? activeSharePhoto.originalPhotoDataUrl
                        : activeSharePhoto.annotatedPhotoDataUrl ||
                          activeSharePhoto.originalPhotoDataUrl
                    }
                    alt={
                      activeSharePhoto.caption ||
                      `${shareViewMode} site photo ${sharePhotoIndex + 1}`
                    }
                    data-testid="preview-modal-image"
                    className="max-w-full max-h-[56vh] object-contain"
                  />
                  {activeShareItems.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setSharePhotoIndex((i) =>
                            (i - 1 + activeShareItems.length) % activeShareItems.length
                          )
                        }
                        aria-label="Previous photo"
                        className="absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-slate-900/80 text-white hover:bg-slate-800"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSharePhotoIndex((i) => (i + 1) % activeShareItems.length)
                        }
                        aria-label="Next photo"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-slate-900/80 text-white hover:bg-slate-800"
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>

                {activeShareItems.length > 1 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {activeShareItems.map((it, idx) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => setSharePhotoIndex(idx)}
                        className={`w-20 h-14 rounded overflow-hidden border-2 shrink-0 ${
                          idx === sharePhotoIndex
                            ? 'border-orange-600 ring-2 ring-orange-200'
                            : 'border-slate-300 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={it.annotatedPhotoDataUrl || it.originalPhotoDataUrl}
                          alt={`Thumb ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Right: WhatsApp Message & JPG Share Controls */}
              <div className="lg:col-span-5 flex flex-col justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <MessageSquare className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    <span>WhatsApp Photo Report Share</span>
                  </div>

                  <div>
                    <label
                      htmlFor="wa-phone-input"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Recipient WhatsApp Phone (Optional)
                    </label>
                    <input
                      id="wa-phone-input"
                      type="tel"
                      value={whatsappPhone}
                      onChange={(e) => setWhatsappPhone(e.target.value)}
                      placeholder="10-digit mobile or with country code"
                      className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="wa-msg-box"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Report Details Message (Includes Project &amp; Flat)
                    </label>
                    <textarea
                      id="wa-msg-box"
                      rows={10}
                      value={whatsappMessage}
                      onChange={(e) => setWhatsappMessage(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md leading-relaxed"
                    />
                  </div>

                  {shareStatusMsg && (
                    <div
                      role="status"
                      className="p-2.5 text-xs font-medium bg-emerald-50 text-emerald-900 border border-emerald-200 rounded"
                    >
                      {shareStatusMsg}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={sharingBusy}
                    data-testid="share-annotated-jpg-whatsapp-btn"
                    onClick={() => void handleNativeShareAnnotatedJpg()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <Share2 className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {sharingBusy
                        ? 'Preparing Annotated JPG...'
                        : `Share Annotated JPG${activeShareItems.length > 1 ? 's' : ''} via WhatsApp / Share Sheet`}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={whatsappDirectUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="open-wa-me-link"
                      onClick={() => {
                        activeShareItems.forEach((it, idx) => {
                          triggerDataUrlDownload(
                            it.annotatedPhotoDataUrl || it.originalPhotoDataUrl,
                            `AVY_${activeShareReport.reportType}_Flat_${activeShareReport.flatNumber}_Photo_${idx + 1}.jpg`
                          );
                        });
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-900 bg-emerald-100 border border-emerald-300 rounded-md hover:bg-emerald-200 text-center"
                    >
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Open WhatsApp Chat</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyMessage()}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                    >
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copy Details</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Delete Confirmation Modal (no window.confirm) */}
      {confirmDeleteReport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Delete Photo Report"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Delete Photo Inspection Report?</h3>
            <p className="text-xs text-slate-600">
              This will permanently remove the{' '}
              <strong>
                {confirmDeleteReport.reportType === 'curing'
                  ? 'Curing Photo Report'
                  : 'Site Issue Photo Report'}
              </strong>{' '}
              for{' '}
              <strong>
                {confirmDeleteReport.projectName} · Flat {confirmDeleteReport.flatNumber} (
                {confirmDeleteReport.areaName})
              </strong>{' '}
              along with its saved original and annotated photos.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingReport}
                onClick={() => setConfirmDeleteReport(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingReport}
                data-testid="confirm-delete-photo-report-btn"
                onClick={async () => {
                  setDeletingReport(true);
                  try {
                    await deletePhotoInspectionReport(confirmDeleteReport.id);
                    setConfirmDeleteReport(null);
                  } finally {
                    setDeletingReport(false);
                  }
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 disabled:opacity-50"
              >
                {deletingReport ? 'Deleting...' : 'Delete Report'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
