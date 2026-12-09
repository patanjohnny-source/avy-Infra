import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Pencil,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getTodayIso } from '../data/seedData';
import type {
  PhotoReportPriority,
  QcCheckStatus,
  QcInspectionRecord,
} from '../types/avy';
import {
  getScopedFlats,
  getScopedProjects,
  getScopedTowers,
  isAdminSession,
} from '../utils/authAccess';
import type { PhotoOverlayMetadata } from '../utils/photoAnnotation';
import { compressOriginalSitePhotoDataUrl } from '../utils/photoCanvasRenderer';
import { buildFlatQcLatestMap, computeQcSummaryStats } from '../utils/qcChecks';
import {
  formatFloorLabel,
  getEffectiveZonesForFlat,
  getWorkStatusBadgeClass,
  getWorkStatusLabel,
} from '../utils/tileZones';
import {
  PhotoMarkingEditorModal,
  type PhotoMarkingEditorSavePayload,
} from './PhotoMarkingEditorModal';

interface DraftAnnotatedPhoto {
  originalPhotoDataUrl: string;
  annotatedPhotoDataUrl: string;
  annotationsJson: string;
  markerCount: number;
  caption: string;
}

export function QcInspectionView() {
  const {
    session,
    companyProfile,
    projects: rawProjects,
    towers: rawTowers,
    flats: rawFlats,
    qcInspections = [],
    saveQcInspection,
    updateQcInspectionStatus,
    deleteQcInspection,
    savePhotoInspectionReport,
  } = useStore();

  const isAdmin = isAdminSession(session);
  const companyName = companyProfile?.companyName || 'AVY INFRA';
  const zoneCatalog = companyProfile?.tileZoneCatalog;

  const projects = useMemo(
    () => getScopedProjects(session, rawProjects, rawTowers),
    [session, rawProjects, rawTowers]
  );
  const towers = useMemo(() => getScopedTowers(session, rawTowers), [session, rawTowers]);
  const flats = useMemo(() => getScopedFlats(session, rawFlats), [session, rawFlats]);

  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || 'all');
  const [selectedTowerId, setSelectedTowerId] = useState<string>(towers[0]?.id || 'all');
  const [selectedFloor, setSelectedFloor] = useState<string>('all');
  const [selectedFlatId, setSelectedFlatId] = useState<string>(flats[0]?.id || '');

  const projectTowers = useMemo(
    () =>
      selectedProjectId === 'all'
        ? towers
        : towers.filter((t) => t.projectId === selectedProjectId),
    [towers, selectedProjectId]
  );

  const towerFlats = useMemo(() => {
    return flats
      .filter((f) => {
        if (selectedProjectId !== 'all' && f.projectId !== selectedProjectId) return false;
        if (selectedTowerId !== 'all' && f.towerId !== selectedTowerId) return false;
        return true;
      })
      .sort((a, b) => a.floorNumber - b.floorNumber || a.unitNumber.localeCompare(b.unitNumber));
  }, [flats, selectedProjectId, selectedTowerId]);

  const floorOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of towerFlats) {
      if (!map.has(f.floorNumber)) {
        map.set(f.floorNumber, formatFloorLabel(f.floorNumber, f.floorLabel));
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [towerFlats]);

  const visibleFlats = useMemo(
    () =>
      selectedFloor === 'all'
        ? towerFlats
        : towerFlats.filter((f) => String(f.floorNumber) === selectedFloor),
    [towerFlats, selectedFloor]
  );

  useEffect(() => {
    if (visibleFlats.length > 0 && !visibleFlats.some((f) => f.id === selectedFlatId)) {
      setSelectedFlatId(visibleFlats[0].id);
    }
  }, [visibleFlats, selectedFlatId]);

  const activeFlat = useMemo(
    () => visibleFlats.find((f) => f.id === selectedFlatId) || visibleFlats[0] || null,
    [visibleFlats, selectedFlatId]
  );

  const effectiveZones = useMemo(
    () => getEffectiveZonesForFlat(activeFlat, zoneCatalog),
    [activeFlat, zoneCatalog]
  );

  const scopedInspections = useMemo(() => {
    const allowedFlatIds = new Set(flats.map((f) => f.id));
    return qcInspections
      .filter((q) => allowedFlatIds.has(q.flatId))
      .sort((a, b) => (b.inspectedAt || b.createdAt).localeCompare(a.inspectedAt || a.createdAt));
  }, [qcInspections, flats]);

  const stats = useMemo(() => computeQcSummaryStats(scopedInspections), [scopedInspections]);
  const flatQcMap = useMemo(() => buildFlatQcLatestMap(scopedInspections), [scopedInspections]);

  // Inspection Form State
  const [zoneKey, setZoneKey] = useState<string>('master_bathroom_flooring');
  const [inspectionDate, setInspectionDate] = useState(getTodayIso());
  const [qcStatus, setQcStatus] = useState<QcCheckStatus>('issue_raised');
  const [priority, setPriority] = useState<PhotoReportPriority>('high');
  const [issueTitle, setIssueTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [alsoLogPhotoReport, setAlsoLogPhotoReport] = useState(true);

  const [draftPhoto, setDraftPhoto] = useState<DraftAnnotatedPhoto | null>(null);
  const [editorSourceUrl, setEditorSourceUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | QcCheckStatus>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (effectiveZones.length > 0 && !effectiveZones.some((z) => z.key === zoneKey)) {
      setZoneKey(effectiveZones[0].key);
    }
  }, [effectiveZones, zoneKey]);

  const activeZoneDef = useMemo(
    () => effectiveZones.find((z) => z.key === zoneKey) || effectiveZones[0] || null,
    [effectiveZones, zoneKey]
  );

  const overlayMetadata = useMemo<PhotoOverlayMetadata>(() => {
    const proj = projects.find((p) => p.id === activeFlat?.projectId);
    const twr = towers.find((t) => t.id === activeFlat?.towerId);
    return {
      companyName,
      reportType: 'issue',
      projectName: proj?.name || 'AVY INFRA Site',
      towerName: twr?.name || 'Tower',
      floorLabel: activeFlat
        ? formatFloorLabel(activeFlat.floorNumber, activeFlat.floorLabel)
        : 'Floor',
      flatNumber: activeFlat?.unitNumber || 'Unit',
      areaName: activeZoneDef?.label || 'Room / Zone',
      activityName: qcStatus === 'issue_raised' ? 'QC Issue Check' : 'QC Quality Verification',
      dateTimeLabel: `${inspectionDate} ${new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })}`,
      reportedBy: session?.displayName || 'QC Inspector',
    };
  }, [
    activeFlat,
    activeZoneDef,
    companyName,
    inspectionDate,
    projects,
    qcStatus,
    session?.displayName,
    towers,
  ]);

  const handlePhotoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError('');
    try {
      const compressed = await compressOriginalSitePhotoDataUrl(file);
      setEditorSourceUrl(compressed);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to load photo file.');
    }
  };

  const handleEditorSave = (payload: PhotoMarkingEditorSavePayload) => {
    setDraftPhoto({
      originalPhotoDataUrl: payload.originalPhotoDataUrl,
      annotatedPhotoDataUrl: payload.annotatedPhotoDataUrl,
      annotationsJson: payload.annotationsJson,
      markerCount: payload.markerCount,
      caption: payload.caption,
    });
    setEditorSourceUrl(null);
  };

  const handleSubmitInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');
    if (!activeFlat || !activeZoneDef) {
      setFormError('Select a tower, floor, flat, and zone to inspect.');
      return;
    }
    if (qcStatus === 'issue_raised' && !issueTitle.trim() && !notes.trim()) {
      setFormError('Describe the QC issue or remark before raising an issue.');
      return;
    }
    setSubmitting(true);
    try {
      let linkedReportId: string | undefined;
      if (draftPhoto && alsoLogPhotoReport) {
        const res = await savePhotoInspectionReport({
          reportType: 'issue',
          projectId: activeFlat.projectId,
          towerId: activeFlat.towerId,
          floorLabel: formatFloorLabel(activeFlat.floorNumber, activeFlat.floorLabel),
          flatNumber: activeFlat.unitNumber,
          areaName: activeZoneDef.label,
          activityName:
            qcStatus === 'issue_raised'
              ? `QC Issue: ${issueTitle.trim() || activeZoneDef.label}`
              : 'QC Floor & Flat Inspection',
          reportDate: inspectionDate,
          summaryNotes: notes.trim() || issueTitle.trim() || 'QC inspected with annotated photo.',
          status: qcStatus === 'issue_raised' ? 'open' : 'rectified',
          priority,
          items: [
            {
              caption: draftPhoto.caption || issueTitle.trim() || activeZoneDef.label,
              originalPhotoDataUrl: draftPhoto.originalPhotoDataUrl,
              annotatedPhotoDataUrl: draftPhoto.annotatedPhotoDataUrl,
              annotationsJson: draftPhoto.annotationsJson,
              markerCount: draftPhoto.markerCount,
            },
          ],
        });
        linkedReportId = res.report.id;
      }

      await saveQcInspection({
        flatId: activeFlat.id,
        zoneKey: activeZoneDef.key,
        zoneLabel: activeZoneDef.label,
        inspectionDate,
        status: qcStatus,
        issueTitle: issueTitle.trim(),
        notes: notes.trim() || (qcStatus === 'pass' ? 'Verified tile levels & joints OK.' : ''),
        photoReportId: linkedReportId,
        annotatedPhotoDataUrl: draftPhoto?.annotatedPhotoDataUrl,
        priority,
      });

      setIssueTitle('');
      setNotes('');
      setDraftPhoto(null);
      setFormSuccess(
        `Saved QC ${
          qcStatus === 'issue_raised'
            ? 'issue'
            : qcStatus === 'rectified'
              ? 'rectification'
              : 'pass check'
        } for Unit ${activeFlat.unitNumber} · ${activeZoneDef.label}.`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save QC inspection.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return scopedInspections.filter((item) => {
      if (historyStatusFilter !== 'all' && item.status !== historyStatusFilter) return false;
      if (selectedProjectId !== 'all' && item.projectId !== selectedProjectId) return false;
      if (selectedTowerId !== 'all' && item.towerId !== selectedTowerId) return false;
      if (q) {
        const hay = `${item.unitNumber} ${item.floorLabel} ${item.zoneLabel} ${
          item.issueTitle || ''
        } ${item.notes} ${item.inspectorName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedInspections, historyStatusFilter, selectedProjectId, selectedTowerId, historySearch]);

  return (
    <div className="space-y-6" data-testid="qc-inspection-view">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            QC Floor &amp; Flat Quality Checking
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Inspect every floor, flat, and tile area, mark quality pass checks, capture &amp;
            annotate site photos, and raise flat issues directly to the work register.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md shrink-0">
          <ShieldCheck className="w-4 h-4 text-orange-400" aria-hidden="true" />
          <span>Inspector: {session?.displayName || 'QC Checker'}</span>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total QC Checks</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.totalChecks}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Passed</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {stats.passedCount}
          </div>
        </div>
        <div className="bg-white border border-red-200 rounded-lg p-4">
          <div className="text-xs text-red-700 font-medium">Open QC Issues</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-700">
            {stats.openIssuesCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Rectified</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-sky-700">
            {stats.rectifiedCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4 col-span-2 sm:col-span-1">
          <div className="text-xs text-slate-500">Resolved / Pass Rate</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.passRatePct}%
          </div>
        </div>
      </div>

      {/* Floor & Flat Selector + Inspection Form */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Floor & Flat Navigator */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="qc-proj" className="block text-[11px] font-medium text-slate-600 mb-1">
                Project
              </label>
              <select
                id="qc-proj"
                value={selectedProjectId}
                onChange={(e) => {
                  setSelectedProjectId(e.target.value);
                  setSelectedTowerId('all');
                  setSelectedFloor('all');
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All Projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="qc-tower" className="block text-[11px] font-medium text-slate-600 mb-1">
                Tower
              </label>
              <select
                id="qc-tower"
                value={selectedTowerId}
                onChange={(e) => {
                  setSelectedTowerId(e.target.value);
                  setSelectedFloor('all');
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All Towers</option>
                {projectTowers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="qc-floor" className="block text-[11px] font-medium text-slate-600 mb-1">
                Floor
              </label>
              <select
                id="qc-floor"
                value={selectedFloor}
                onChange={(e) => setSelectedFloor(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="all">All Floors</option>
                {floorOptions.map(([flNum, flLbl]) => (
                  <option key={flNum} value={String(flNum)}>
                    {flLbl}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Flat Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[260px] overflow-y-auto pr-1">
            {visibleFlats.map((fl) => {
              const isSelected = fl.id === activeFlat?.id;
              const checks = flatQcMap.get(fl.id) || [];
              const openCount = checks.filter((c) => c.status === 'issue_raised').length;
              return (
                <button
                  key={fl.id}
                  type="button"
                  onClick={() => setSelectedFlatId(fl.id)}
                  className={`text-left p-2.5 rounded-md border transition-colors ${
                    isSelected
                      ? 'border-orange-700 bg-orange-50 ring-1 ring-orange-700'
                      : openCount > 0
                        ? 'border-red-300 bg-red-50/40 hover:border-red-400'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-bold text-sm text-slate-900">
                      {fl.unitNumber}
                    </span>
                    {openCount > 0 ? (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-red-100 text-red-800 rounded">
                        {openCount} issue{openCount === 1 ? '' : 's'}
                      </span>
                    ) : checks.length > 0 ? (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 rounded">
                        OK
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                    {formatFloorLabel(fl.floorNumber, fl.floorLabel)} · {fl.unitType}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Zone List for Selected Flat */}
          {activeFlat && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                Unit {activeFlat.unitNumber} Areas (Click area to inspect)
              </div>
              <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                {effectiveZones.map((zDef) => {
                  const zState = activeFlat.zones?.[zDef.key];
                  const active = zDef.key === activeZoneDef?.key;
                  const latestZoneQc = (flatQcMap.get(activeFlat.id) || []).find(
                    (r) => r.zoneKey === zDef.key
                  );
                  return (
                    <button
                      key={zDef.key}
                      type="button"
                      onClick={() => setZoneKey(zDef.key)}
                      className={`w-full text-left px-3 py-2 rounded border text-xs flex items-center justify-between gap-2 ${
                        active
                          ? 'border-orange-700 bg-orange-50 font-semibold text-slate-900'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <span className="truncate">{zDef.label}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {latestZoneQc && (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                              latestZoneQc.status === 'issue_raised'
                                ? 'bg-red-100 text-red-800'
                                : latestZoneQc.status === 'rectified'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {latestZoneQc.status === 'issue_raised'
                              ? 'ISSUE'
                              : latestZoneQc.status === 'rectified'
                                ? 'RECTIFIED'
                                : 'PASS'}
                          </span>
                        )}
                        {zState && (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] rounded border ${getWorkStatusBadgeClass(
                              zState.status
                            )}`}
                          >
                            {getWorkStatusLabel(zState.status)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right: Inspect Flat & Raise Issue with Photo Marking */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-orange-700" aria-hidden="true" />
                <span>
                  {activeFlat
                    ? `Inspect Unit ${activeFlat.unitNumber} · ${activeZoneDef?.label || ''}`
                    : 'Select a Flat to Inspect'}
                </span>
              </h2>
              {activeFlat && (
                <p className="text-xs text-slate-500 mt-0.5">
                  {formatFloorLabel(activeFlat.floorNumber, activeFlat.floorLabel)} ·{' '}
                  {activeFlat.unitType}
                </p>
              )}
            </div>
          </div>

          <form onSubmit={handleSubmitInspection} className="space-y-4">
            {formError && (
              <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
                {formError}
              </div>
            )}
            {formSuccess && (
              <div className="p-3 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{formSuccess}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="qc-zone" className="block text-xs font-medium text-slate-700 mb-1">
                  Room / Tile Area
                </label>
                <select
                  id="qc-zone"
                  value={zoneKey}
                  onChange={(e) => setZoneKey(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {effectiveZones.map((z) => (
                    <option key={z.key} value={z.key}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="qc-status" className="block text-xs font-medium text-slate-700 mb-1">
                  QC Check Result
                </label>
                <select
                  id="qc-status"
                  data-testid="qc-status-select"
                  value={qcStatus}
                  onChange={(e) => setQcStatus(e.target.value as QcCheckStatus)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-md"
                >
                  <option value="issue_raised">Raise Quality Issue</option>
                  <option value="pass">Quality Pass (OK)</option>
                  <option value="rectified">Mark Issue Rectified</option>
                </select>
              </div>

              <div>
                <label htmlFor="qc-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Inspection Date
                </label>
                <input
                  id="qc-date"
                  type="date"
                  value={inspectionDate}
                  onChange={(e) => setInspectionDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="qc-title" className="block text-xs font-medium text-slate-700 mb-1">
                  Issue / Check Summary Title
                </label>
                <input
                  id="qc-title"
                  type="text"
                  value={issueTitle}
                  onChange={(e) => setIssueTitle(e.target.value)}
                  placeholder="e.g. Hollow tile sound / Joint spacer mismatch / Level OK"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="qc-priority" className="block text-xs font-medium text-slate-700 mb-1">
                  Severity / Priority
                </label>
                <select
                  id="qc-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PhotoReportPriority)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="high">High Priority</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="qc-notes" className="block text-xs font-medium text-slate-700 mb-1">
                QC Inspection Observations &amp; Instructions
              </label>
              <textarea
                id="qc-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Describe exact tile location, level variation, grouting check, or pass confirmation..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>

            {/* Photo Upload + PhotoMarkingEditorModal Integration */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-800">
                    Inspection Photo &amp; Marking Annotation
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Capture from site camera or upload to draw red circles, arrows, issue numbers &amp;
                    info strip.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoFileSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-orange-900 bg-orange-100 border border-orange-300 rounded-md hover:bg-orange-200"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>{draftPhoto ? 'Replace Photo' : 'Take / Upload & Mark Photo'}</span>
                </button>
              </div>

              {draftPhoto && (
                <div className="flex flex-col sm:flex-row items-start gap-3 bg-white p-3 border border-slate-200 rounded-md">
                  <img
                    src={draftPhoto.annotatedPhotoDataUrl}
                    alt="Annotated QC inspection preview"
                    className="w-full sm:w-44 h-32 object-cover rounded border border-slate-200 shrink-0"
                  />
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      Marked Photo Ready ({draftPhoto.markerCount} markings)
                    </div>
                    {draftPhoto.caption && (
                      <div className="text-xs text-slate-600">{draftPhoto.caption}</div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditorSourceUrl(draftPhoto.originalPhotoDataUrl)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                        <span>Edit Markings</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDraftPhoto(null)}
                        className="px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                      >
                        Remove Photo
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {draftPhoto && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alsoLogPhotoReport}
                    onChange={(e) => setAlsoLogPhotoReport(e.target.checked)}
                    className="rounded border-slate-300 text-orange-700"
                  />
                  <span>Also save into Curing &amp; Site Issue Photo Reports gallery</span>
                </label>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting || !activeFlat}
                data-testid="submit-qc-inspection-btn"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
              >
                {qcStatus === 'issue_raised' ? (
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {submitting
                    ? 'Saving...'
                    : qcStatus === 'issue_raised'
                      ? 'Raise QC Issue on Flat'
                      : qcStatus === 'rectified'
                        ? 'Save QC Rectified'
                        : 'Save QC Pass Check'}
                </span>
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Inspection History List */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              QC Floor &amp; Flat Inspection Log ({filteredHistory.length})
            </h2>
            <p className="text-xs text-slate-500">
              All raised quality issues automatically flag the flat area until marked rectified.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search flat, area, issue..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            />
            <select
              aria-label="Filter QC history by status"
              value={historyStatusFilter}
              onChange={(e) => setHistoryStatusFilter(e.target.value as 'all' | QcCheckStatus)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Results</option>
              <option value="issue_raised">Open Issues</option>
              <option value="pass">Passed</option>
              <option value="rectified">Rectified</option>
            </select>
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            No QC inspection records found for the current filters.
          </p>
        ) : (
          <div className="space-y-3">
            {filteredHistory.map((item: QcInspectionRecord) => {
              const busy = busyId === item.id;
              return (
                <article
                  key={item.id}
                  className={`p-4 rounded-md border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                    item.status === 'issue_raised'
                      ? 'bg-red-50/40 border-red-200'
                      : item.status === 'rectified'
                        ? 'bg-sky-50/40 border-sky-200'
                        : 'bg-slate-50/70 border-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {item.annotatedPhotoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setPreviewPhotoUrl(item.annotatedPhotoDataUrl || null)}
                        aria-label={`Preview QC photo for Unit ${item.unitNumber}`}
                        className="shrink-0 relative group"
                      >
                        <img
                          src={item.annotatedPhotoDataUrl}
                          alt={`QC inspection ${item.unitNumber}`}
                          className="w-20 h-16 object-cover rounded border border-slate-300"
                        />
                        <span className="absolute bottom-1 right-1 p-0.5 bg-slate-900/80 text-white rounded">
                          <Eye className="w-3 h-3" aria-hidden="true" />
                        </span>
                      </button>
                    )}
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-900">
                          Unit {item.unitNumber}
                        </span>
                        <span className="text-slate-600">{item.zoneLabel}</span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-mono font-bold uppercase rounded border ${
                            item.status === 'issue_raised'
                              ? 'bg-red-100 text-red-800 border-red-300'
                              : item.status === 'rectified'
                                ? 'bg-sky-100 text-sky-800 border-sky-300'
                                : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          }`}
                        >
                          {item.status === 'issue_raised'
                            ? 'ISSUE RAISED'
                            : item.status === 'rectified'
                              ? 'RECTIFIED'
                              : 'PASSED'}
                        </span>
                      </div>
                      {item.issueTitle && (
                        <div className="text-sm font-semibold text-slate-900">
                          {item.issueTitle}
                        </div>
                      )}
                      {item.notes && <p className="text-xs text-slate-700">{item.notes}</p>}
                      <div className="text-[11px] text-slate-500">
                        {item.projectName} · {item.towerName} · {item.floorLabel} · Checked{' '}
                        <span className="font-mono">{item.inspectionDate}</span> by{' '}
                        <strong>{item.inspectorName}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.status === 'issue_raised' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusyId(item.id);
                          try {
                            await updateQcInspectionStatus(
                              item.id,
                              'rectified',
                              'Verified rectified by QC'
                            );
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Mark Rectified</span>
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Delete QC check for Unit ${item.unitNumber}`}
                        onClick={async () => {
                          setBusyId(item.id);
                          try {
                            await deleteQcInspection(item.id);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="p-1.5 text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Photo Marking Editor Modal */}
      {editorSourceUrl && (
        <PhotoMarkingEditorModal
          isOpen={Boolean(editorSourceUrl)}
          originalPhotoDataUrl={editorSourceUrl}
          initialAnnotationsJson={draftPhoto?.annotationsJson}
          initialCaption={draftPhoto?.caption || issueTitle}
          overlayMetadata={overlayMetadata}
          onCancel={() => setEditorSourceUrl(null)}
          onSave={handleEditorSave}
        />
      )}

      {/* Annotated Photo Preview Lightbox */}
      {previewPhotoUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="QC Inspection Photo Preview"
        >
          <div className="relative max-w-4xl w-full bg-slate-900 rounded-lg overflow-hidden border border-slate-700">
            <button
              type="button"
              onClick={() => setPreviewPhotoUrl(null)}
              aria-label="Close photo preview"
              className="absolute top-3 right-3 p-2 bg-slate-950/80 text-white rounded-md hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={previewPhotoUrl}
              alt="QC Annotated Inspection Full View"
              className="w-full max-h-[85vh] object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
