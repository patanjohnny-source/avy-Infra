import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CopyCheck,
  PackageCheck,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getTodayIso } from '../data/seedData';
import type {
  FlatTileRequirementItem,
  FlatUnit,
  MaterialArrivalStatus,
} from '../types/avy';
import {
  COMMON_TILE_SIZE_PRESETS,
  DEFAULT_FLAT_TILE_AREAS,
  createDefaultTileRequirementItems,
  evaluateFlatPreWorkReadiness,
} from '../utils/flatMaterials';
import { formatFloorLabel } from '../utils/tileZones';

interface FlatMaterialsModalProps {
  isOpen: boolean;
  flat: FlatUnit | null;
  onClose: () => void;
}

const ARRIVAL_OPTIONS: Array<{ value: MaterialArrivalStatus; label: string }> = [
  { value: 'reached', label: 'Reached at Flat / Site' },
  { value: 'partial', label: 'Partially Reached' },
  { value: 'pending', label: 'Pending / Not Reached' },
];

export function FlatMaterialsModal({ isOpen, flat, onClose }: FlatMaterialsModalProps) {
  const {
    flats,
    projects,
    towers,
    flatMaterialPlans = [],
    upsertFlatMaterialPlan,
    applyFlatMaterialTemplateToFlats,
  } = useStore();

  const existingPlan = useMemo(
    () => (flat ? flatMaterialPlans.find((p) => p.flatId === flat.id) || null : null),
    [flat, flatMaterialPlans]
  );

  const [tileItems, setTileItems] = useState<FlatTileRequirementItem[]>([]);
  const [tilesStatus, setTilesStatus] = useState<MaterialArrivalStatus>('pending');
  const [cementStatus, setCementStatus] = useState<MaterialArrivalStatus>('pending');
  const [chemicalStatus, setChemicalStatus] = useState<MaterialArrivalStatus>('pending');
  const [cementBagsCount, setCementBagsCount] = useState('0');
  const [chemicalBagsCount, setChemicalBagsCount] = useState('0');
  const [checkedDate, setCheckedDate] = useState(getTodayIso());
  const [remarks, setRemarks] = useState('');

  const [copyScope, setCopyScope] = useState<'same_floor' | 'same_type_tower' | 'all_tower'>(
    'same_floor'
  );
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !flat) return;
    if (existingPlan) {
      setTileItems(existingPlan.tileItems.map((it) => ({ ...it })));
      setTilesStatus(existingPlan.tilesStatus);
      setCementStatus(existingPlan.cementStatus);
      setChemicalStatus(existingPlan.chemicalStatus);
      setCementBagsCount(String(existingPlan.cementBagsCount || 0));
      setChemicalBagsCount(String(existingPlan.chemicalBagsCount || 0));
      setCheckedDate(existingPlan.checkedDate || getTodayIso());
      setRemarks(existingPlan.remarks || '');
    } else {
      setTileItems(createDefaultTileRequirementItems(flat.unitType));
      setTilesStatus('pending');
      setCementStatus('pending');
      setChemicalStatus('pending');
      setCementBagsCount('0');
      setChemicalBagsCount('0');
      setCheckedDate(getTodayIso());
      setRemarks('');
    }
    setNotice('');
    setError('');
  }, [isOpen, flat, existingPlan]);

  const draftReadiness = useMemo(() => {
    if (!flat) return null;
    return evaluateFlatPreWorkReadiness({
      id: existingPlan?.id || 'draft',
      ownerId: '',
      projectId: flat.projectId,
      projectName: '',
      towerId: flat.towerId,
      towerName: '',
      flatId: flat.id,
      floorNumber: flat.floorNumber,
      unitNumber: flat.unitNumber,
      unitType: flat.unitType,
      tileItems,
      tilesStatus,
      cementStatus,
      chemicalStatus,
      cementBagsCount: Number(cementBagsCount) || 0,
      chemicalBagsCount: Number(chemicalBagsCount) || 0,
      createdAt: '',
      updatedAt: '',
    });
  }, [
    flat,
    existingPlan?.id,
    tileItems,
    tilesStatus,
    cementStatus,
    chemicalStatus,
    cementBagsCount,
    chemicalBagsCount,
  ]);

  const copyTargets = useMemo(() => {
    if (!flat) return [];
    return flats.filter((f) => {
      if (f.id === flat.id || f.towerId !== flat.towerId) return false;
      if (copyScope === 'same_floor') return f.floorNumber === flat.floorNumber;
      if (copyScope === 'same_type_tower') return f.unitType === flat.unitType;
      return true;
    });
  }, [flats, flat, copyScope]);

  if (!isOpen || !flat || !draftReadiness) return null;

  const project = projects.find((p) => p.id === flat.projectId);
  const tower = towers.find((t) => t.id === flat.towerId);

  const handleUpdateItem = (
    idx: number,
    patch: Partial<FlatTileRequirementItem>
  ) => {
    setTileItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const handleAddRow = () => {
    setTileItems((prev) => [
      ...prev,
      {
        id: `tile_custom_${Date.now()}_${prev.length}`,
        areaName: 'Custom',
        tileType: '',
        tileSize: '600 x 1200 mm',
        quantityPieces: 0,
        quantityBoxes: 0,
      },
    ]);
  };

  const handleRemoveRow = (idx: number) => {
    setTileItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await upsertFlatMaterialPlan({
        flatId: flat.id,
        tileItems,
        tilesStatus,
        cementStatus,
        chemicalStatus,
        cementBagsCount: Math.max(0, Number(cementBagsCount) || 0),
        chemicalBagsCount: Math.max(0, Number(chemicalBagsCount) || 0),
        checkedDate,
        remarks: remarks.trim(),
      });
      setNotice(
        `Saved tile schedule (${draftReadiness.totalTilePieces} pcs) & pre-work material readiness for Unit ${flat.unitNumber}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save material plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyScheduleToFlats = async () => {
    if (copyTargets.length === 0) {
      setError('No matching target flats found in this tower.');
      return;
    }
    setError('');
    setNotice('');
    setCopying(true);
    try {
      // Ensure current schedule is saved first
      await upsertFlatMaterialPlan({
        flatId: flat.id,
        tileItems,
        tilesStatus,
        cementStatus,
        chemicalStatus,
        cementBagsCount: Math.max(0, Number(cementBagsCount) || 0),
        chemicalBagsCount: Math.max(0, Number(chemicalBagsCount) || 0),
        checkedDate,
        remarks: remarks.trim(),
      });
      const res = await applyFlatMaterialTemplateToFlats({
        sourceFlatId: flat.id,
        targetFlatIds: copyTargets.map((f) => f.id),
      });
      setNotice(`Copied tile schedule template to ${res.updatedCount} flat(s) in ${tower?.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to copy tile template.');
    } finally {
      setCopying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="flat-materials-title"
      data-testid="flat-materials-modal"
    >
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <PackageCheck className="w-5 h-5 text-orange-700 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="flat-materials-title" className="text-base font-semibold text-slate-900 truncate">
                Tiles Schedule &amp; Pre-Work Material Check — Unit {flat.unitNumber} ({flat.unitType})
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {project?.name} · {tower?.name} ·{' '}
                {formatFloorLabel(flat.floorNumber, flat.floorLabel)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flat tiles and materials modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {/* Pre-Work Readiness Status Banner */}
          <div
            className={`p-3.5 rounded-md border flex flex-wrap items-center justify-between gap-2 text-xs ${
              draftReadiness.isAllReached
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-2">
              {draftReadiness.isAllReached ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              )}
              <span>
                <strong>Pre-Work Material Readiness:</strong> {draftReadiness.summaryLabel}
              </span>
            </div>
            <span className="font-mono font-semibold">
              {draftReadiness.totalTilePieces} pcs · {draftReadiness.totalTileBoxes} boxes
            </span>
          </div>

          {/* Pre-Work Material Check (Tiles + Cement + Chemical) */}
          <section className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3">
            <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
              1. Pre-Work Material Arrival Check (Before Starting Flat Work)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="mat-tiles-st" className="block text-xs font-medium text-slate-700 mb-1">
                  Tiles Reached Status
                </label>
                <select
                  id="mat-tiles-st"
                  value={tilesStatus}
                  onChange={(e) => setTilesStatus(e.target.value as MaterialArrivalStatus)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {ARRIVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="mat-cement-st" className="block text-xs font-medium text-slate-700 mb-1">
                  Cement Reached Status
                </label>
                <select
                  id="mat-cement-st"
                  value={cementStatus}
                  onChange={(e) => setCementStatus(e.target.value as MaterialArrivalStatus)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {ARRIVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="mat-chem-st" className="block text-xs font-medium text-slate-700 mb-1">
                  Tile Chemical Reached Status
                </label>
                <select
                  id="mat-chem-st"
                  value={chemicalStatus}
                  onChange={(e) => setChemicalStatus(e.target.value as MaterialArrivalStatus)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {ARRIVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="mat-cement-bags" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Cement Bags Reached
                </label>
                <input
                  id="mat-cement-bags"
                  type="number"
                  min="0"
                  value={cementBagsCount}
                  onChange={(e) => setCementBagsCount(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="mat-chem-bags" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Chemical Bags Reached
                </label>
                <input
                  id="mat-chem-bags"
                  type="number"
                  min="0"
                  value={chemicalBagsCount}
                  onChange={(e) => setChemicalBagsCount(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="mat-checked-date" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Checked Date
                </label>
                <input
                  id="mat-checked-date"
                  type="date"
                  value={checkedDate}
                  onChange={(e) => setCheckedDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="mat-remarks" className="block text-[11px] font-medium text-slate-600 mb-1">
                  Stock / Delivery Remarks
                </label>
                <input
                  id="mat-remarks"
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. Adhesive chemical pending"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>
          </section>

          {/* Area-Wise Tile Requirements */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  2. Area-Wise Tile Size &amp; Flat Quantity (Pieces &amp; Boxes)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Covers Flooring, Bathroom, Kitchen, Bathroom Dado, Utility Dado &amp; Corridor.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-orange-800 bg-orange-50 border border-orange-200 rounded-md hover:bg-orange-100"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Tile Area</span>
              </button>
            </div>

            <datalist id="common-tile-size-presets">
              {COMMON_TILE_SIZE_PRESETS.map((sz) => (
                <option key={sz} value={sz} />
              ))}
            </datalist>
            <datalist id="default-tile-area-names">
              {DEFAULT_FLAT_TILE_AREAS.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>

            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2 px-2.5">Area</th>
                    <th className="py-2 px-2.5">Tile Type / Finish</th>
                    <th className="py-2 px-2.5">Tile Size (mm)</th>
                    <th className="py-2 px-2 text-right">Pieces</th>
                    <th className="py-2 px-2 text-right">Boxes</th>
                    <th className="py-2 px-2 text-right">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tileItems.map((item, idx) => (
                    <tr key={item.id}>
                      <td className="py-2 px-2.5">
                        <input
                          type="text"
                          list="default-tile-area-names"
                          aria-label={`Area name row ${idx + 1}`}
                          value={item.areaName}
                          onChange={(e) => handleUpdateItem(idx, { areaName: e.target.value })}
                          className="w-32 sm:w-36 px-2 py-1 text-xs font-medium bg-white border border-slate-300 rounded"
                        />
                      </td>
                      <td className="py-2 px-2.5">
                        <input
                          type="text"
                          aria-label={`Tile type row ${idx + 1}`}
                          value={item.tileType}
                          onChange={(e) => handleUpdateItem(idx, { tileType: e.target.value })}
                          placeholder="e.g. GVT Vitrified / Dado"
                          className="w-40 sm:w-48 px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        />
                      </td>
                      <td className="py-2 px-2.5">
                        <input
                          type="text"
                          list="common-tile-size-presets"
                          aria-label={`Tile size row ${idx + 1}`}
                          value={item.tileSize}
                          onChange={(e) => handleUpdateItem(idx, { tileSize: e.target.value })}
                          placeholder="800 x 800 mm"
                          className="w-32 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                        />
                      </td>
                      <td className="py-2 px-2 text-right">
                        <input
                          type="number"
                          min="0"
                          aria-label={`Pieces row ${idx + 1}`}
                          value={item.quantityPieces}
                          onChange={(e) =>
                            handleUpdateItem(idx, {
                              quantityPieces: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-20 px-2 py-1 text-xs text-right font-mono bg-white border border-slate-300 rounded"
                        />
                      </td>
                      <td className="py-2 px-2 text-right">
                        <input
                          type="number"
                          min="0"
                          aria-label={`Boxes row ${idx + 1}`}
                          value={item.quantityBoxes}
                          onChange={(e) =>
                            handleUpdateItem(idx, {
                              quantityBoxes: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-16 px-2 py-1 text-xs text-right font-mono bg-white border border-slate-300 rounded"
                        />
                      </td>
                      <td className="py-2 px-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(idx)}
                          aria-label={`Remove ${item.areaName} row`}
                          className="p-1 text-red-600 hover:text-red-800 rounded hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Apply Template to Multiple Flats */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-700">Apply tile schedule to:</span>
              <select
                aria-label="Template copy scope"
                value={copyScope}
                onChange={(e) =>
                  setCopyScope(
                    e.target.value as 'same_floor' | 'same_type_tower' | 'all_tower'
                  )
                }
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="same_floor">Same Floor Flats</option>
                <option value="same_type_tower">
                  All {flat.unitType} Flats in {tower?.name}
                </option>
                <option value="all_tower">All Flats in {tower?.name}</option>
              </select>
              <span className="text-[11px] font-mono text-slate-500">
                ({copyTargets.length} flat{copyTargets.length === 1 ? '' : 's'})
              </span>
            </div>
            <button
              type="button"
              disabled={copying || copyTargets.length === 0}
              onClick={handleCopyScheduleToFlats}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              <CopyCheck className="w-3.5 h-3.5 text-orange-700" aria-hidden="true" />
              <span>{copying ? 'Copying...' : 'Copy Tile Schedule'}</span>
            </button>
          </div>

          </div>

          <div className="flex justify-end gap-2 px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="save-flat-materials-btn"
              className="px-4 py-2 text-sm font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Tiles & Material Check'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
