import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, PackagePlus, Plus, Trash2, Wrench, X } from 'lucide-react';
import { getTodayIso } from '../data/seedData';
import type {
  Employee,
  MachineryAllotment,
  MachineryConsumableKey,
  MachineryStockItem,
  MachineryType,
  MachineryWorkingCondition,
  Project,
  SpatakSizeMm,
  SupervisorMachineryIssue,
  Tower,
} from '../types/avy';
import {
  CONSUMABLE_DEFINITIONS,
  MACHINERY_TYPES,
  SPATAK_TILE_SIZES_MM,
  resolveMachineryDisplayLabel,
} from '../utils/machinery';

interface StockItemModalProps {
  open: boolean;
  initialItem?: MachineryStockItem | null;
  presetCategory?: 'machine' | 'consumable' | 'custom_tool';
  customToolOptions: string[];
  onClose: () => void;
  onSave: (input: {
    stockId?: string;
    itemCategory: 'machine' | 'consumable' | 'custom_tool';
    machineType?: MachineryType;
    customToolName?: string;
    spatakTileSizeMm?: SpatakSizeMm;
    consumableKey?: MachineryConsumableKey;
    itemName: string;
    unitLabel: string;
    totalQuantity: number;
    workingQuantity: number;
    notWorkingQuantity: number;
    notes?: string;
  }) => Promise<void>;
}

export function StockItemModal({
  open,
  initialItem,
  presetCategory = 'machine',
  customToolOptions,
  onClose,
  onSave,
}: StockItemModalProps) {
  const [itemCategory, setItemCategory] = useState<'machine' | 'consumable' | 'custom_tool'>(
    presetCategory
  );
  const [machineType, setMachineType] = useState<MachineryType>('Tile Cutter Machine');
  const [spatakSize, setSpatakSize] = useState<Exclude<SpatakSizeMm, ''>>('1200');
  const [customToolName, setCustomToolName] = useState('');
  const [consumableKey, setConsumableKey] = useState<MachineryConsumableKey>('cutter_blade');
  const [itemName, setItemName] = useState('Tile Cutter Machine');
  const [unitLabel, setUnitLabel] = useState('Nos');
  const [totalQty, setTotalQty] = useState('10');
  const [notWorkingQty, setNotWorkingQty] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (initialItem) {
      setItemCategory(initialItem.itemCategory);
      setMachineType(initialItem.machineType || 'Tile Cutter Machine');
      setSpatakSize((initialItem.spatakTileSizeMm || '1200') as Exclude<SpatakSizeMm, ''>);
      setCustomToolName(initialItem.customToolName || '');
      setConsumableKey(initialItem.consumableKey || 'cutter_blade');
      setItemName(initialItem.itemName);
      setUnitLabel(initialItem.unitLabel || 'Nos');
      setTotalQty(String(initialItem.totalQuantity ?? 0));
      setNotWorkingQty(String(initialItem.notWorkingQuantity ?? 0));
      setNotes(initialItem.notes || '');
      return;
    }
    setItemCategory(presetCategory);
    if (presetCategory === 'custom_tool') {
      const firstTool = customToolOptions[0] || '';
      setMachineType('Other');
      setCustomToolName(firstTool);
      setItemName(firstTool);
      setUnitLabel('Nos');
      setTotalQty('4');
    } else if (presetCategory === 'consumable') {
      setConsumableKey('cutter_blade');
      setItemName('Tile Cutter Blade');
      setUnitLabel('Pcs');
      setTotalQty('50');
    } else {
      setMachineType('Tile Cutter Machine');
      setSpatakSize('1200');
      setCustomToolName('');
      setItemName('Tile Cutter Machine');
      setUnitLabel('Nos');
      setTotalQty('8');
    }
    setNotWorkingQty('0');
    setNotes('');
  }, [open, initialItem, presetCategory, customToolOptions]);

  if (!open) return null;

  const parsedTotal = Math.max(0, Math.round(Number(totalQty) || 0));
  const parsedNotWorking = Math.max(0, Math.min(parsedTotal, Math.round(Number(notWorkingQty) || 0)));
  const previewWorking = Math.max(0, parsedTotal - parsedNotWorking);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const effectiveName =
      itemCategory === 'custom_tool'
        ? (customToolName.trim() || itemName.trim())
        : itemName.trim();
    if (!effectiveName) {
      setError('Enter the item or tool name.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        stockId: initialItem?.id,
        itemCategory,
        machineType:
          itemCategory === 'consumable'
            ? undefined
            : itemCategory === 'custom_tool'
              ? 'Other'
              : machineType,
        customToolName:
          itemCategory === 'custom_tool' || machineType === 'Other'
            ? customToolName.trim() || effectiveName
            : undefined,
        spatakTileSizeMm:
          itemCategory === 'machine' && machineType === 'Spatak Machine' ? spatakSize : undefined,
        consumableKey: itemCategory === 'consumable' ? consumableKey : undefined,
        itemName: effectiveName,
        unitLabel: unitLabel.trim() || (itemCategory === 'consumable' ? 'Pcs' : 'Nos'),
        totalQuantity: parsedTotal,
        workingQuantity: previewWorking,
        notWorkingQuantity: parsedNotWorking,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save machinery stock.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stock-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2">
            <PackagePlus className="w-5 h-5 text-orange-700" aria-hidden="true" />
            <div>
              <h2 id="stock-modal-title" className="text-base font-semibold text-slate-900">
                {initialItem ? 'Update Central Store Stock' : 'Add Machinery / Consumable Stock'}
              </h2>
              <p className="text-xs text-slate-500">
                Set total inventory quantity and store-level working vs not-working counts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close stock modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="stk-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Stock Category
              </label>
              <select
                id="stk-cat"
                value={itemCategory}
                onChange={(e) => {
                  const cat = e.target.value as 'machine' | 'consumable' | 'custom_tool';
                  setItemCategory(cat);
                  if (cat === 'machine') {
                    setMachineType('Tile Cutter Machine');
                    setItemName('Tile Cutter Machine');
                    setUnitLabel('Nos');
                  } else if (cat === 'custom_tool') {
                    setMachineType('Other');
                    setItemName(customToolName || customToolOptions[0] || '');
                    setUnitLabel('Nos');
                  } else {
                    const def = CONSUMABLE_DEFINITIONS.find((d) => d.key === consumableKey);
                    setItemName(def?.label || 'Tile Cutter Blade');
                    setUnitLabel(def?.unitLabel || 'Pcs');
                  }
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              >
                <option value="machine">Standard Machinery</option>
                <option value="custom_tool">Custom Tool</option>
                <option value="consumable">Blades / Rods / Carbons</option>
              </select>
            </div>

            {itemCategory === 'machine' && (
              <div>
                <label htmlFor="stk-mtype" className="block text-xs font-medium text-slate-700 mb-1">
                  Machine Type
                </label>
                <select
                  id="stk-mtype"
                  value={machineType}
                  onChange={(e) => {
                    const nextType = e.target.value as MachineryType;
                    setMachineType(nextType);
                    if (nextType === 'Spatak Machine') {
                      setItemName(`Spatak Machine (${spatakSize} mm)`);
                    } else if (nextType !== 'Other') {
                      setItemName(nextType);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                >
                  {MACHINERY_TYPES.filter((t) => t !== 'Other').map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {itemCategory === 'custom_tool' && (
              <div>
                <label htmlFor="stk-ctool" className="block text-xs font-medium text-slate-700 mb-1">
                  Custom Tool Name
                </label>
                <input
                  id="stk-ctool"
                  type="text"
                  list="stk-custom-tools-list"
                  value={customToolName}
                  onChange={(e) => {
                    setCustomToolName(e.target.value);
                    setItemName(e.target.value);
                  }}
                  placeholder="e.g. Core Drill Machine"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                />
                <datalist id="stk-custom-tools-list">
                  {customToolOptions.map((tool) => (
                    <option key={tool} value={tool} />
                  ))}
                </datalist>
              </div>
            )}

            {itemCategory === 'consumable' && (
              <div>
                <label htmlFor="stk-ckey" className="block text-xs font-medium text-slate-700 mb-1">
                  Consumable / Spare Type
                </label>
                <select
                  id="stk-ckey"
                  value={consumableKey}
                  onChange={(e) => {
                    const key = e.target.value as MachineryConsumableKey;
                    setConsumableKey(key);
                    const def = CONSUMABLE_DEFINITIONS.find((d) => d.key === key);
                    if (def) {
                      setItemName(def.label);
                      setUnitLabel(def.unitLabel);
                    } else {
                      setItemName('');
                      setUnitLabel('Pcs');
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                >
                  {CONSUMABLE_DEFINITIONS.map((def) => (
                    <option key={def.key} value={def.key}>
                      {def.label}
                    </option>
                  ))}
                  <option value="custom">Custom Spare / Consumable</option>
                </select>
              </div>
            )}
          </div>

          {itemCategory === 'machine' && machineType === 'Spatak Machine' && (
            <div>
              <label htmlFor="stk-spatak" className="block text-xs font-medium text-slate-700 mb-1">
                Spatak Size (mm)
              </label>
              <select
                id="stk-spatak"
                value={spatakSize}
                onChange={(e) => {
                  const sz = e.target.value as Exclude<SpatakSizeMm, ''>;
                  setSpatakSize(sz);
                  setItemName(`Spatak Machine (${sz} mm)`);
                }}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
              >
                {SPATAK_TILE_SIZES_MM.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz} mm
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="stk-name" className="block text-xs font-medium text-slate-700 mb-1">
                Display Label in Stock Report
              </label>
              <input
                id="stk-name"
                type="text"
                required
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              />
            </div>
            <div>
              <label htmlFor="stk-unit" className="block text-xs font-medium text-slate-700 mb-1">
                Unit
              </label>
              <input
                id="stk-unit"
                type="text"
                required
                value={unitLabel}
                onChange={(e) => setUnitLabel(e.target.value)}
                placeholder="Nos / Pcs / Sets"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-md">
            <div>
              <label htmlFor="stk-total" className="block text-xs font-medium text-slate-700 mb-1">
                Total Stock Qty
              </label>
              <input
                id="stk-total"
                type="number"
                min="0"
                required
                value={totalQty}
                onChange={(e) => setTotalQty(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
              />
            </div>
            <div>
              <label htmlFor="stk-nw" className="block text-xs font-medium text-slate-700 mb-1">
                Store Fault / Not Working
              </label>
              <input
                id="stk-nw"
                type="number"
                min="0"
                max={parsedTotal}
                value={notWorkingQty}
                onChange={(e) => setNotWorkingQty(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
              />
            </div>
            <div className="flex flex-col justify-center">
              <span className="text-[11px] font-medium text-slate-500">Store Working Balance</span>
              <span className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700">
                {previewWorking} {unitLabel || 'Nos'}
              </span>
            </div>
          </div>

          <div>
            <label htmlFor="stk-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Store / Make Notes
            </label>
            <input
              id="stk-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Brand, store rack, service status..."
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[44px] text-sm font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="save-stock-item-btn"
              disabled={saving}
              className="px-4 py-2 min-h-[44px] text-sm font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Stock Quantity'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface CustomToolsModalProps {
  open: boolean;
  tools: string[];
  onClose: () => void;
  onAddTool: (toolName: string, initialStockQty?: number) => Promise<void>;
  onRemoveTool: (toolName: string) => Promise<void>;
}

export function CustomToolsModal({
  open,
  tools,
  onClose,
  onAddTool,
  onRemoveTool,
}: CustomToolsModalProps) {
  const [newToolName, setNewToolName] = useState('');
  const [initialQty, setInitialQty] = useState('2');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!newToolName.trim()) {
      setError('Enter the custom tool name.');
      return;
    }
    setBusy(true);
    try {
      const qtyNum = Math.max(0, Math.round(Number(initialQty) || 0));
      await onAddTool(newToolName.trim(), qtyNum > 0 ? qtyNum : undefined);
      setNewToolName('');
      setInitialQty('2');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add custom tool.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-tools-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2">
            <Wrench className="w-5 h-5 text-orange-700" aria-hidden="true" />
            <div>
              <h2 id="custom-tools-title" className="text-base font-semibold text-slate-900">
                Custom Tools Catalog
              </h2>
              <p className="text-xs text-slate-500">
                Add specialized site tools (e.g., Core Drill, Laser Level, Vibrator) with optional
                opening stock.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close custom tools modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end">
            <div className="sm:col-span-3">
              <label htmlFor="ct-new-name" className="block text-xs font-medium text-slate-700 mb-1">
                New Custom Tool Name
              </label>
              <input
                id="ct-new-name"
                type="text"
                value={newToolName}
                onChange={(e) => setNewToolName(e.target.value)}
                placeholder="e.g. Core Drill Machine"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[44px]"
              />
            </div>
            <div className="sm:col-span-1">
              <label htmlFor="ct-init-qty" className="block text-xs font-medium text-slate-700 mb-1">
                Stock Qty
              </label>
              <input
                id="ct-init-qty"
                type="number"
                min="0"
                value={initialQty}
                onChange={(e) => setInitialQty(e.target.value)}
                className="w-full px-2.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[44px]"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                data-testid="add-custom-tool-submit-btn"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Custom Tool</span>
              </button>
            </div>
          </form>

          <div className="border-t border-slate-200 pt-3">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Saved Custom Tools ({tools.length})
            </div>
            {tools.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No custom tools saved yet. Add one above.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                {tools.map((tool) => (
                  <div
                    key={tool}
                    className="flex items-center justify-between px-3 py-2.5 text-sm text-slate-900"
                  >
                    <span className="font-medium">{tool}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await onRemoveTool(tool);
                        } finally {
                          setBusy(false);
                        }
                      }}
                      aria-label={`Remove custom tool ${tool}`}
                      className="p-2 text-red-700 hover:bg-red-50 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface SupervisorBulkIssueModalProps {
  open: boolean;
  projects: Project[];
  towers: Tower[];
  supervisors: Employee[];
  customToolOptions: string[];
  onClose: () => void;
  onSubmit: (input: {
    projectId: string;
    towerId: string;
    supervisorId: string;
    machineType: MachineryType;
    customToolName?: string;
    spatakTileSizeMm?: SpatakSizeMm;
    machineName: string;
    quantityIssued: number;
    notWorkingQuantity?: number;
    spatakBladesIssued?: number;
    cutterBladesIssued?: number;
    mixerRodsIssued?: number;
    mixerCarbonsIssued?: number;
    cutterCarbonsIssued?: number;
    grinderCarbonsIssued?: number;
    grinderBladesIssued?: number;
    issuedDate: string;
    notes?: string;
  }) => Promise<void>;
}

export function SupervisorBulkIssueModal({
  open,
  projects,
  towers,
  supervisors,
  customToolOptions,
  onClose,
  onSubmit,
}: SupervisorBulkIssueModalProps) {
  const [projectId, setProjectId] = useState(projects[0]?.id || '');
  const [towerId, setTowerId] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [machineType, setMachineType] = useState<MachineryType>('Tile Cutter Machine');
  const [customToolName, setCustomToolName] = useState('');
  const [spatakSize, setSpatakSize] = useState<Exclude<SpatakSizeMm, ''>>('1200');
  const [machineName, setMachineName] = useState('Bosch GDC 140 Tile Cutter');
  const [quantityIssued, setQuantityIssued] = useState('2');
  const [issuedDate, setIssuedDate] = useState(getTodayIso());
  const [spatakBlades, setSpatakBlades] = useState('0');
  const [cutterBlades, setCutterBlades] = useState('10');
  const [cutterCarbons, setCutterCarbons] = useState('6');
  const [mixerRods, setMixerRods] = useState('0');
  const [mixerCarbons, setMixerCarbons] = useState('0');
  const [grinderBlades, setGrinderBlades] = useState('0');
  const [grinderCarbons, setGrinderCarbons] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    const firstProj = projects[0]?.id || '';
    const firstTwr = towers.find((t) => t.projectId === firstProj) || towers[0];
    const matchingSup =
      supervisors.find(
        (s) =>
          s.status === 'active' &&
          firstTwr &&
          (s.assignedTowerIds?.includes(firstTwr.id) || s.currentTowerId === firstTwr.id)
      ) || supervisors.find((s) => s.status === 'active');
    setProjectId(firstProj);
    setTowerId(firstTwr?.id || '');
    setSupervisorId(matchingSup?.id || '');
    setMachineType('Tile Cutter Machine');
    setCustomToolName(customToolOptions[0] || '');
    setSpatakSize('1200');
    setMachineName('Bosch GDC 140 Tile Cutter');
    setQuantityIssued('2');
    setIssuedDate(getTodayIso());
    setSpatakBlades('0');
    setCutterBlades('10');
    setCutterCarbons('6');
    setMixerRods('0');
    setMixerCarbons('0');
    setGrinderBlades('0');
    setGrinderCarbons('0');
    setNotes('');
  }, [open, projects, towers, supervisors, customToolOptions]);

  if (!open) return null;

  const projectTowers = towers.filter((t) => !projectId || t.projectId === projectId);
  const activeSupervisors = supervisors.filter((e) => e.status === 'active');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!projectId || !towerId) {
      setError('Select Project and Tower.');
      return;
    }
    if (!supervisorId) {
      setError('Select an active Supervisor.');
      return;
    }
    if (machineType === 'Other' && !customToolName.trim()) {
      setError('Enter the Custom Tool Name.');
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        projectId,
        towerId,
        supervisorId,
        machineType,
        customToolName: machineType === 'Other' ? customToolName.trim() : undefined,
        spatakTileSizeMm: machineType === 'Spatak Machine' ? spatakSize : undefined,
        machineName:
          machineName.trim() || (machineType === 'Other' ? customToolName.trim() : machineType),
        quantityIssued: Math.max(0, Math.round(Number(quantityIssued) || 0)),
        spatakBladesIssued: Math.max(0, Math.round(Number(spatakBlades) || 0)),
        cutterBladesIssued: Math.max(0, Math.round(Number(cutterBlades) || 0)),
        mixerRodsIssued: Math.max(0, Math.round(Number(mixerRods) || 0)),
        mixerCarbonsIssued: Math.max(0, Math.round(Number(mixerCarbons) || 0)),
        cutterCarbonsIssued: Math.max(0, Math.round(Number(cutterCarbons) || 0)),
        grinderCarbonsIssued: Math.max(0, Math.round(Number(grinderCarbons) || 0)),
        grinderBladesIssued: Math.max(0, Math.round(Number(grinderBlades) || 0)),
        issuedDate,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to issue bulk machinery stock.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-issue-title"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-orange-700" aria-hidden="true" />
            <div>
              <h2 id="bulk-issue-title" className="text-base font-semibold text-slate-900">
                Bulk Issue Machinery, Blades &amp; Carbons to Supervisor
              </h2>
              <p className="text-xs text-slate-500">
                Issue tower machinery &amp; consumables in bulk so the supervisor can allot to site crew.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bulk issue modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="bi-proj" className="block text-xs font-medium text-slate-700 mb-1">
                Project
              </label>
              <select
                id="bi-proj"
                value={projectId}
                onChange={(e) => {
                  const nextProj = e.target.value;
                  setProjectId(nextProj);
                  const twr = towers.find((t) => t.projectId === nextProj);
                  setTowerId(twr?.id || '');
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bi-twr" className="block text-xs font-medium text-slate-700 mb-1">
                Tower / Site
              </label>
              <select
                id="bi-twr"
                value={towerId}
                onChange={(e) => {
                  const nextTwr = e.target.value;
                  setTowerId(nextTwr);
                  const matchSup = activeSupervisors.find(
                    (s) => s.assignedTowerIds?.includes(nextTwr) || s.currentTowerId === nextTwr
                  );
                  if (matchSup) setSupervisorId(matchSup.id);
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              >
                <option value="">Select Tower...</option>
                {projectTowers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bi-sup" className="block text-xs font-medium text-slate-700 mb-1">
                Supervisor
              </label>
              <select
                id="bi-sup"
                value={supervisorId}
                onChange={(e) => setSupervisorId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              >
                <option value="">Select Supervisor...</option>
                {activeSupervisors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.empCode} · {s.fullName} ({s.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="bi-mtype" className="block text-xs font-medium text-slate-700 mb-1">
                Machinery / Tool Type
              </label>
              <select
                id="bi-mtype"
                value={machineType}
                onChange={(e) => {
                  const next = e.target.value as MachineryType;
                  setMachineType(next);
                  if (next === 'Other') {
                    setMachineName(customToolName || customToolOptions[0] || 'Custom Site Tool');
                  } else if (next === 'Spatak Machine') {
                    setMachineName(`Rubi Spatak ${spatakSize}mm`);
                  } else {
                    setMachineName(next);
                  }
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              >
                {MACHINERY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t === 'Other' ? 'Other / Custom Tool' : t}
                  </option>
                ))}
              </select>
            </div>

            {machineType === 'Other' && (
              <div>
                <label htmlFor="bi-ctool" className="block text-xs font-medium text-slate-700 mb-1">
                  Custom Tool Name
                </label>
                <input
                  id="bi-ctool"
                  type="text"
                  list="bi-custom-tools-list"
                  value={customToolName}
                  onChange={(e) => {
                    setCustomToolName(e.target.value);
                    setMachineName(e.target.value);
                  }}
                  placeholder="Select or type custom tool..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                />
                <datalist id="bi-custom-tools-list">
                  {customToolOptions.map((tool) => (
                    <option key={tool} value={tool} />
                  ))}
                </datalist>
              </div>
            )}

            {machineType === 'Spatak Machine' && (
              <div>
                <label htmlFor="bi-spatak" className="block text-xs font-medium text-slate-700 mb-1">
                  Spatak Size (mm)
                </label>
                <select
                  id="bi-spatak"
                  value={spatakSize}
                  onChange={(e) => setSpatakSize(e.target.value as Exclude<SpatakSizeMm, ''>)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
                >
                  {SPATAK_TILE_SIZES_MM.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} mm
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="bi-qty" className="block text-xs font-medium text-slate-700 mb-1">
                Machines Qty Issued
              </label>
              <input
                id="bi-qty"
                type="number"
                min="0"
                value={quantityIssued}
                onChange={(e) => setQuantityIssued(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="bi-mname" className="block text-xs font-medium text-slate-700 mb-1">
                Machine Model / Batch Description
              </label>
              <input
                id="bi-mname"
                type="text"
                required
                value={machineName}
                onChange={(e) => setMachineName(e.target.value)}
                placeholder="e.g. Bosch GDC 140 / Core Drill"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
              />
            </div>

            <div>
              <label htmlFor="bi-date" className="block text-xs font-medium text-slate-700 mb-1">
                Issued Date
              </label>
              <input
                id="bi-date"
                type="date"
                required
                value={issuedDate}
                onChange={(e) => setIssuedDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
              />
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
            <div className="text-xs font-semibold text-slate-800">
              Bulk Blades, Mixer Rods &amp; Carbons Issued with Batch
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label htmlFor="bi-sb" className="block text-[11px] text-slate-600 mb-1">
                  Spatak Blades
                </label>
                <input
                  id="bi-sb"
                  type="number"
                  min="0"
                  value={spatakBlades}
                  onChange={(e) => setSpatakBlades(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded min-h-[38px]"
                />
              </div>
              <div>
                <label htmlFor="bi-cb" className="block text-[11px] text-slate-600 mb-1">
                  Cutter Blades
                </label>
                <input
                  id="bi-cb"
                  type="number"
                  min="0"
                  value={cutterBlades}
                  onChange={(e) => setCutterBlades(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded min-h-[38px]"
                />
              </div>
              <div>
                <label htmlFor="bi-cc" className="block text-[11px] text-slate-600 mb-1">
                  Cutter Carbons
                </label>
                <input
                  id="bi-cc"
                  type="number"
                  min="0"
                  value={cutterCarbons}
                  onChange={(e) => setCutterCarbons(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded min-h-[38px]"
                />
              </div>
              <div>
                <label htmlFor="bi-mr" className="block text-[11px] text-slate-600 mb-1">
                  Mixer Rods
                </label>
                <input
                  id="bi-mr"
                  type="number"
                  min="0"
                  value={mixerRods}
                  onChange={(e) => setMixerRods(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded min-h-[38px]"
                />
              </div>
              <div>
                <label htmlFor="bi-mc" className="block text-[11px] text-slate-600 mb-1">
                  Mixer Carbons
                </label>
                <input
                  id="bi-mc"
                  type="number"
                  min="0"
                  value={mixerCarbons}
                  onChange={(e) => setMixerCarbons(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded min-h-[38px]"
                />
              </div>
              <div>
                <label htmlFor="bi-gb" className="block text-[11px] text-slate-600 mb-1">
                  Grinder Blades
                </label>
                <input
                  id="bi-gb"
                  type="number"
                  min="0"
                  value={grinderBlades}
                  onChange={(e) => setGrinderBlades(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded min-h-[38px]"
                />
              </div>
              <div>
                <label htmlFor="bi-gc" className="block text-[11px] text-slate-600 mb-1">
                  Grinder Carbons
                </label>
                <input
                  id="bi-gc"
                  type="number"
                  min="0"
                  value={grinderCarbons}
                  onChange={(e) => setGrinderCarbons(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded min-h-[38px]"
                />
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="bi-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Issue Challan / Dispatch Notes
            </label>
            <input
              id="bi-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Site store hand-over remarks..."
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[44px] text-sm font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="submit-bulk-issue-btn"
              disabled={saving}
              className="px-4 py-2 min-h-[44px] text-sm font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
            >
              {saving ? 'Issuing...' : 'Issue Bulk Stock to Supervisor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface WorkingStatusModalProps {
  record: MachineryAllotment | null;
  onClose: () => void;
  onSave: (input: {
    allotmentId: string;
    workingCondition: MachineryWorkingCondition;
    faultReason?: string;
  }) => Promise<void>;
}

export function WorkingStatusModal({ record, onClose, onSave }: WorkingStatusModalProps) {
  const [condition, setCondition] = useState<MachineryWorkingCondition>('not_working');
  const [faultReason, setFaultReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!record) return;
    setError('');
    const currentIsFault =
      record.workingCondition === 'not_working' || record.status === 'maintenance';
    setCondition(currentIsFault ? 'working' : 'not_working');
    setFaultReason(record.faultReason || '');
  }, [record]);

  if (!record) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (condition === 'not_working' && !faultReason.trim()) {
      setError('Enter the fault or repair reason when marking a machine Not Working.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        allotmentId: record.id,
        workingCondition: condition,
        faultReason: condition === 'not_working' ? faultReason.trim() : '',
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update working condition.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="working-status-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            {condition === 'not_working' ? (
              <AlertTriangle className="w-5 h-5 text-red-700" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-700" aria-hidden="true" />
            )}
            <div>
              <h2 id="working-status-title" className="text-base font-semibold text-slate-900">
                Machine Working Status · {record.machineCode}
              </h2>
              <p className="text-xs text-slate-500">
                {resolveMachineryDisplayLabel(record)} · {record.employeeName} ({record.towerName || 'Site'})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close working status modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setCondition('working')}
              className={`px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-md border flex items-center justify-center gap-1.5 ${
                condition === 'working'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Working</span>
            </button>
            <button
              type="button"
              onClick={() => setCondition('not_working')}
              className={`px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-md border flex items-center justify-center gap-1.5 ${
                condition === 'not_working'
                  ? 'bg-red-700 text-white border-red-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              <span>Not Working</span>
            </button>
          </div>

          {condition === 'not_working' && (
            <div>
              <label htmlFor="ws-fault-reason" className="block text-xs font-medium text-slate-700 mb-1">
                Fault / Repair Reason (Updates Tower &amp; Stock Report)
              </label>
              <textarea
                id="ws-fault-reason"
                rows={3}
                required
                value={faultReason}
                onChange={(e) => setFaultReason(e.target.value)}
                placeholder="e.g. Switch burnt / Motor overload / Bearing jam..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[44px] text-sm font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="save-working-status-btn"
              disabled={saving}
              className={`px-4 py-2 min-h-[44px] text-sm font-semibold text-white rounded-md disabled:opacity-50 ${
                condition === 'not_working'
                  ? 'bg-red-700 hover:bg-red-800'
                  : 'bg-emerald-700 hover:bg-emerald-800'
              }`}
            >
              {saving
                ? 'Updating...'
                : condition === 'not_working'
                  ? 'Confirm Not Working'
                  : 'Restore to Working'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface PoolConditionModalProps {
  issue: SupervisorMachineryIssue | null;
  onClose: () => void;
  onSave: (input: {
    issueId: string;
    notWorkingQuantity: number;
    faultNotes: string;
  }) => Promise<void>;
}

export function PoolConditionModal({ issue, onClose, onSave }: PoolConditionModalProps) {
  const [notWorkingQty, setNotWorkingQty] = useState('0');
  const [faultNotes, setFaultNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!issue) return;
    setError('');
    setNotWorkingQty(String(issue.notWorkingQuantity || 0));
    setFaultNotes(issue.faultNotes || '');
  }, [issue]);

  if (!issue) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const qty = Math.max(
      0,
      Math.min(issue.quantityIssued, Math.round(Number(notWorkingQty) || 0))
    );
    setSaving(true);
    try {
      await onSave({
        issueId: issue.id,
        notWorkingQuantity: qty,
        faultNotes: faultNotes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update batch condition.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pool-cond-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div>
            <h2 id="pool-cond-title" className="text-base font-semibold text-slate-900">
              Batch Fault Update · {issue.issueCode}
            </h2>
            <p className="text-xs text-slate-500">
              {resolveMachineryDisplayLabel(issue)} · Issued Qty: {issue.quantityIssued} (
              {issue.towerName})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch condition modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="pool-nw-qty" className="block text-xs font-medium text-slate-700 mb-1">
              Total Not Working Machines in Batch (Max {issue.quantityIssued})
            </label>
            <input
              id="pool-nw-qty"
              type="number"
              min="0"
              max={issue.quantityIssued}
              value={notWorkingQty}
              onChange={(e) => setNotWorkingQty(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="pool-fault-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Fault / Service Remarks
            </label>
            <textarea
              id="pool-fault-notes"
              rows={3}
              value={faultNotes}
              onChange={(e) => setFaultNotes(e.target.value)}
              placeholder="Describe which units need repair or spare replacement..."
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[44px] text-sm font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 min-h-[44px] text-sm font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Update Batch Status'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
