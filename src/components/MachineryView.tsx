import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Hammer,
  Layers,
  MapPin,
  PackageCheck,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getTodayIso } from '../data/seedData';
import type {
  MachineryAllotment,
  MachineryStatus,
  MachineryStockItem,
  MachineryType,
  MachineryWorkingCondition,
  SpatakSizeMm,
  SupervisorMachineryIssue,
} from '../types/avy';
import {
  getScopedEmployees,
  getScopedProjects,
  getScopedTowers,
  isAdminSession,
  isSupervisorSession,
} from '../utils/authAccess';
import {
  CONSUMABLE_DEFINITIONS,
  MACHINERY_TYPES,
  SPATAK_TILE_SIZES_MM,
  buildCustomToolOptions,
  buildMachineryStockReportCsv,
  buildMachineryStockSummary,
  buildMachineryUsageCsv,
  buildSiteWiseSupervisorMachineryCsv,
  buildSupervisorSiteMachineryList,
  buildTowerMachinerySummary,
  computeIssueConditionCounts,
  computeMachineryConsumableTotals,
  resolveMachineryDisplayLabel,
  resolveWorkingCondition,
  validateEmployeeOnlyAllotment,
} from '../utils/machinery';
import {
  CustomToolsModal,
  PoolConditionModal,
  StockItemModal,
  SupervisorBulkIssueModal,
  WorkingStatusModal,
} from './MachineryModals';

type MachineryTab = 'stock_tower' | 'supervisor_site' | 'crew_allotments';

const STATUS_BADGE: Record<MachineryStatus, string> = {
  allotted: 'bg-orange-50 text-orange-900 border-orange-200',
  returned: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  maintenance: 'bg-amber-50 text-amber-900 border-amber-200',
};

function downloadCsvFile(csvContent: string, filename: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function MachineryView() {
  const {
    session,
    companyProfile,
    projects: rawProjects,
    towers: rawTowers,
    employees: rawEmployees,
    machineryAllotments = [],
    machineryStock = [],
    supervisorMachineryIssues = [],
    addCustomToolType,
    removeCustomToolType,
    upsertMachineryStockItem,
    deleteMachineryStockItem,
    issueBulkMachineryToSupervisor,
    updateSupervisorBulkIssue,
    deleteSupervisorBulkIssue,
    addMachineryAllotment,
    updateMachineryUsage,
    reportMachineryWorkingStatus,
    returnMachineryAllotment,
    deleteMachineryAllotment,
  } = useStore();

  const isAdmin = isAdminSession(session);
  const isSupervisor = isSupervisorSession(session);
  const companyName = companyProfile?.companyName || 'AVY INFRA';

  const [activeTab, setActiveTab] = useState<MachineryTab>(
    isSupervisor ? 'supervisor_site' : 'stock_tower'
  );

  const projects = useMemo(
    () => getScopedProjects(session, rawProjects, rawTowers),
    [session, rawProjects, rawTowers]
  );
  const towers = useMemo(() => getScopedTowers(session, rawTowers), [session, rawTowers]);
  const employees = useMemo(
    () => getScopedEmployees(session, rawEmployees),
    [session, rawEmployees]
  );
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active'),
    [employees]
  );

  const supervisorOptions = useMemo(() => {
    const active = rawEmployees.filter((e) => e.status === 'active');
    const sups = active.filter((e) => e.role === 'Supervisor' || e.role === 'Engineer');
    return sups.length > 0 ? sups : active;
  }, [rawEmployees]);

  const customToolOptions = useMemo(
    () =>
      buildCustomToolOptions({
        companyProfile,
        stockItems: machineryStock,
        supervisorIssues: supervisorMachineryIssues,
        allotments: machineryAllotments,
      }),
    [companyProfile, machineryStock, supervisorMachineryIssues, machineryAllotments]
  );

  const scopedIssues = useMemo(() => {
    const twrIds = new Set(towers.map((t) => t.id));
    const list = isSupervisor
      ? supervisorMachineryIssues.filter(
          (iss) =>
            (session?.employeeId && iss.supervisorId === session.employeeId) ||
            twrIds.has(iss.towerId)
        )
      : supervisorMachineryIssues;
    return [...list].sort(
      (a, b) =>
        b.issuedDate.localeCompare(a.issuedDate) || b.createdAt.localeCompare(a.createdAt)
    );
  }, [supervisorMachineryIssues, towers, isSupervisor, session?.employeeId]);

  const scopedMachinery = useMemo(() => {
    const empIds = new Set(employees.map((e) => e.id));
    const twrIds = new Set(towers.map((t) => t.id));
    const list = isSupervisor
      ? machineryAllotments.filter(
          (m) =>
            empIds.has(m.employeeId) ||
            (m.towerId ? twrIds.has(m.towerId) : false) ||
            (session?.employeeId ? m.supervisorId === session.employeeId : false)
        )
      : machineryAllotments;
    return [...list].sort(
      (a, b) =>
        b.allottedDate.localeCompare(a.allottedDate) ||
        b.createdAt.localeCompare(a.createdAt)
    );
  }, [machineryAllotments, employees, towers, isSupervisor, session?.employeeId]);

  // Computed Stock Summary, Tower Summary, Supervisor Site-Wise List
  const stockSummary = useMemo(
    () =>
      buildMachineryStockSummary({
        stockItems: machineryStock,
        supervisorIssues: machineryAllotments ? supervisorMachineryIssues : [],
        allotments: machineryAllotments,
      }),
    [machineryStock, supervisorMachineryIssues, machineryAllotments]
  );

  const towerSummary = useMemo(
    () =>
      buildTowerMachinerySummary({
        projects,
        towers,
        supervisorIssues: scopedIssues,
        allotments: scopedMachinery,
      }),
    [projects, towers, scopedIssues, scopedMachinery]
  );

  const supervisorSiteGroups = useMemo(
    () =>
      buildSupervisorSiteMachineryList({
        projects,
        towers,
        employees: isSupervisor ? employees : rawEmployees,
        supervisorIssues: scopedIssues,
        allotments: scopedMachinery,
      }),
    [projects, towers, employees, rawEmployees, isSupervisor, scopedIssues, scopedMachinery]
  );

  // Filters for Site-Wise List
  const [siteSearch, setSiteSearch] = useState('');
  const [siteProjectFilter, setSiteProjectFilter] = useState('all');
  const [siteSupervisorFilter, setSiteSupervisorFilter] = useState('all');

  const filteredSupervisorGroups = useMemo(() => {
    const q = siteSearch.trim().toLowerCase();
    return supervisorSiteGroups.filter((g) => {
      if (siteProjectFilter !== 'all' && g.projectId !== siteProjectFilter) return false;
      if (siteSupervisorFilter !== 'all' && g.supervisorId !== siteSupervisorFilter) return false;
      if (q) {
        const hay = `${g.projectName} ${g.towerName} ${g.supervisorName} ${g.supervisorEmpCode} ${g.issues
          .map((i) => `${i.issueCode} ${resolveMachineryDisplayLabel(i)}`)
          .join(' ')} ${g.allotments
          .map(
            (a) =>
              `${a.machineCode} ${a.employeeName} ${a.floorLabel || ''} ${a.flatNumber || ''}`
          )
          .join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [supervisorSiteGroups, siteSearch, siteProjectFilter, siteSupervisorFilter]);

  // Filters for Crew Allotments Tab
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | MachineryType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | MachineryStatus>('all');
  const [conditionFilter, setConditionFilter] = useState<'all' | MachineryWorkingCondition>('all');
  const [spatakFilter, setSpatakFilter] = useState<'all' | Exclude<SpatakSizeMm, ''>>('all');
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');

  const filteredMachinery = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedMachinery.filter((m) => {
      if (typeFilter !== 'all' && m.machineType !== typeFilter) return false;
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (conditionFilter !== 'all' && resolveWorkingCondition(m) !== conditionFilter) {
        return false;
      }
      if (spatakFilter !== 'all' && m.spatakTileSizeMm !== spatakFilter) return false;
      if (employeeFilter !== 'all' && m.employeeId !== employeeFilter) return false;
      if (q) {
        const hay = `${m.machineCode} ${m.machineType} ${m.customToolName || ''} ${m.machineName} ${m.empCode} ${m.employeeName} ${m.projectName} ${
          m.towerName || ''
        } ${m.floorLabel || ''} ${m.flatNumber || ''} ${m.supervisorName || ''} ${
          m.faultReason || ''
        } ${m.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    scopedMachinery,
    search,
    typeFilter,
    statusFilter,
    conditionFilter,
    spatakFilter,
    employeeFilter,
  ]);

  const totals = useMemo(
    () => computeMachineryConsumableTotals(filteredMachinery),
    [filteredMachinery]
  );

  // Available supervisor bulk batches for quick allotment
  const availableBulkBatches = useMemo(() => {
    return scopedIssues
      .filter((iss) => iss.status === 'active')
      .map((iss) => ({
        issue: iss,
        counts: computeIssueConditionCounts(iss, machineryAllotments),
      }))
      .filter((entry) => entry.counts.availableInHandQty > 0);
  }, [scopedIssues, machineryAllotments]);

  // Supervisor summary banner totals
  const supervisorHoldSummary = useMemo(() => {
    return supervisorSiteGroups.reduce(
      (acc, g) => {
        acc.totalHeld += g.totalMachinesHeld;
        acc.working += g.workingMachines;
        acc.notWorking += g.notWorkingMachines;
        acc.crewAllotted += g.allottedToWorkersCount;
        acc.availableInHand += g.availableToAllotCount;
        acc.bladesIssued +=
          g.consumablesIssued.spatakBlades +
          g.consumablesIssued.cutterBlades +
          g.consumablesIssued.grinderBlades;
        acc.bladesUsed +=
          g.consumablesUsed.spatakBlades +
          g.consumablesUsed.cutterBlades +
          g.consumablesUsed.grinderBlades;
        acc.carbonsRodsIssued +=
          g.consumablesIssued.mixerRods +
          g.consumablesIssued.mixerCarbons +
          g.consumablesIssued.cutterCarbons +
          g.consumablesIssued.grinderCarbons;
        acc.carbonsRodsUsed +=
          g.consumablesUsed.mixerRods +
          g.consumablesUsed.mixerCarbons +
          g.consumablesUsed.cutterCarbons +
          g.consumablesUsed.grinderCarbons;
        return acc;
      },
      {
        totalHeld: 0,
        working: 0,
        notWorking: 0,
        crewAllotted: 0,
        availableInHand: 0,
        bladesIssued: 0,
        bladesUsed: 0,
        carbonsRodsIssued: 0,
        carbonsRodsUsed: 0,
      }
    );
  }, [supervisorSiteGroups]);

  // Modals State
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [editingStockItem, setEditingStockItem] = useState<MachineryStockItem | null>(null);
  const [stockPresetCat, setStockPresetCat] = useState<'machine' | 'consumable' | 'custom_tool'>(
    'machine'
  );
  const [customToolsModalOpen, setCustomToolsModalOpen] = useState(false);
  const [bulkIssueModalOpen, setBulkIssueModalOpen] = useState(false);
  const [workingModalRecord, setWorkingModalRecord] = useState<MachineryAllotment | null>(null);
  const [poolModalIssue, setPoolModalIssue] = useState<SupervisorMachineryIssue | null>(null);

  // Allot Modal State
  const [showAllotModal, setShowAllotModal] = useState(false);
  const [allotBulkIssueId, setAllotBulkIssueId] = useState('');
  const [allotEmpId, setAllotEmpId] = useState('');
  const [allotMachineType, setAllotMachineType] = useState<MachineryType>('Tile Cutter Machine');
  const [allotCustomToolName, setAllotCustomToolName] = useState('');
  const [allotMachineName, setAllotMachineName] = useState('');
  const [allotSpatakSize, setAllotSpatakSize] = useState<Exclude<SpatakSizeMm, ''>>('1200');
  const [allotQuantity, setAllotQuantity] = useState('1');
  const [allotProjectId, setAllotProjectId] = useState(projects[0]?.id || '');
  const [allotTowerId, setAllotTowerId] = useState('');
  const [allotFloorLabel, setAllotFloorLabel] = useState('Floor 1');
  const [allotFlatNumber, setAllotFlatNumber] = useState('');
  const [allotSupervisorId, setAllotSupervisorId] = useState('');
  const [allotDate, setAllotDate] = useState(getTodayIso());
  const [allotSpatakBlades, setAllotSpatakBlades] = useState('0');
  const [allotCutterBlades, setAllotCutterBlades] = useState('1');
  const [allotMixerRods, setAllotMixerRods] = useState('0');
  const [allotMixerCarbons, setAllotMixerCarbons] = useState('0');
  const [allotCutterCarbons, setAllotCutterCarbons] = useState('0');
  const [allotGrinderCarbons, setAllotGrinderCarbons] = useState('0');
  const [allotGrinderBlades, setAllotGrinderBlades] = useState('0');
  const [allotNotes, setAllotNotes] = useState('');
  const [allotError, setAllotError] = useState('');
  const [allotSaving, setAllotSaving] = useState(false);

  // Edit Consumables / Status Modal State
  const [editingRecord, setEditingRecord] = useState<MachineryAllotment | null>(null);
  const [editStatus, setEditStatus] = useState<MachineryStatus>('allotted');
  const [editWorkingCondition, setEditWorkingCondition] =
    useState<MachineryWorkingCondition>('working');
  const [editFaultReason, setEditFaultReason] = useState('');
  const [editReturnedDate, setEditReturnedDate] = useState('');
  const [editFloorLabel, setEditFloorLabel] = useState('');
  const [editFlatNumber, setEditFlatNumber] = useState('');
  const [editSpatakSize, setEditSpatakSize] = useState<SpatakSizeMm>('');
  const [editSpatakBlades, setEditSpatakBlades] = useState('0');
  const [editCutterBlades, setEditCutterBlades] = useState('0');
  const [editMixerRods, setEditMixerRods] = useState('0');
  const [editMixerCarbons, setEditMixerCarbons] = useState('0');
  const [editCutterCarbons, setEditCutterCarbons] = useState('0');
  const [editGrinderCarbons, setEditGrinderCarbons] = useState('0');
  const [editGrinderBlades, setEditGrinderBlades] = useState('0');
  const [editNotes, setEditNotes] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');

  const [busyId, setBusyId] = useState<string | null>(null);

  const applyBulkBatchSelection = (batchId: string) => {
    setAllotBulkIssueId(batchId);
    if (!batchId) return;
    const match = scopedIssues.find((i) => i.id === batchId);
    if (!match) return;
    setAllotMachineType(match.machineType);
    setAllotCustomToolName(match.customToolName || '');
    setAllotMachineName(match.machineName);
    if (match.spatakTileSizeMm) {
      setAllotSpatakSize(match.spatakTileSizeMm as Exclude<SpatakSizeMm, ''>);
    }
    setAllotProjectId(match.projectId);
    setAllotTowerId(match.towerId);
    setAllotSupervisorId(match.supervisorId);
    setAllotQuantity('1');
  };

  const openAllotModal = (presetBatch?: SupervisorMachineryIssue) => {
    const defaultEmp = activeEmployees[0];
    setAllotEmpId(defaultEmp?.id || '');
    setAllotFloorLabel('Floor 1');
    setAllotFlatNumber('');
    setAllotDate(getTodayIso());
    setAllotSpatakBlades('0');
    setAllotCutterBlades('0');
    setAllotMixerRods('0');
    setAllotMixerCarbons('0');
    setAllotCutterCarbons('0');
    setAllotGrinderCarbons('0');
    setAllotGrinderBlades('0');
    setAllotNotes('');
    setAllotError('');

    if (presetBatch) {
      applyBulkBatchSelection(presetBatch.id);
      const batchTowerEmp = activeEmployees.find((e) => e.currentTowerId === presetBatch.towerId);
      if (batchTowerEmp) setAllotEmpId(batchTowerEmp.id);
    } else if (isSupervisor && availableBulkBatches.length > 0) {
      applyBulkBatchSelection(availableBulkBatches[0].issue.id);
      const towerEmp = activeEmployees.find(
        (e) => e.currentTowerId === availableBulkBatches[0].issue.towerId
      );
      if (towerEmp) setAllotEmpId(towerEmp.id);
    } else {
      setAllotBulkIssueId('');
      setAllotMachineType('Tile Cutter Machine');
      setAllotCustomToolName(customToolOptions[0] || '');
      setAllotMachineName('Bosch GDC 140 Tile Cutter');
      setAllotSpatakSize('1200');
      setAllotQuantity('1');
      setAllotProjectId(defaultEmp?.currentProjectId || projects[0]?.id || '');
      setAllotTowerId(defaultEmp?.currentTowerId || towers[0]?.id || '');
      setAllotSupervisorId(isSupervisor && session?.employeeId ? session.employeeId : '');
      setAllotCutterBlades('1');
    }
    setShowAllotModal(true);
  };

  const openEditModal = (rec: MachineryAllotment) => {
    setEditingRecord(rec);
    setEditStatus(rec.status);
    setEditWorkingCondition(resolveWorkingCondition(rec));
    setEditFaultReason(rec.faultReason || '');
    setEditReturnedDate(rec.returnedDate || '');
    setEditFloorLabel(rec.floorLabel || '');
    setEditFlatNumber(rec.flatNumber || '');
    setEditSpatakSize(rec.spatakTileSizeMm || '');
    setEditSpatakBlades(String(rec.spatakBladesUsed || 0));
    setEditCutterBlades(String(rec.cutterBladesUsed || 0));
    setEditMixerRods(String(rec.mixerRodsUsed || 0));
    setEditMixerCarbons(String(rec.mixerCarbonsUsed || 0));
    setEditCutterCarbons(String(rec.cutterCarbonsUsed || 0));
    setEditGrinderCarbons(String(rec.grinderCarbonsUsed || 0));
    setEditGrinderBlades(String(rec.grinderBladesUsed || 0));
    setEditNotes(rec.notes || '');
    setEditError('');
  };

  const handleEmployeeSelectForAllot = (empId: string) => {
    setAllotEmpId(empId);
    const emp = activeEmployees.find((e) => e.id === empId);
    if (!allotBulkIssueId) {
      if (emp?.currentProjectId) setAllotProjectId(emp.currentProjectId);
      if (emp?.currentTowerId) setAllotTowerId(emp.currentTowerId);
    }
  };

  const handleAllotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAllotError('');
    const check = validateEmployeeOnlyAllotment(allotEmpId, employees);
    if (!check.ok) {
      setAllotError(check.error);
      return;
    }
    if (allotMachineType === 'Other' && !allotCustomToolName.trim()) {
      setAllotError('Select or enter the Custom Tool name.');
      return;
    }
    const effectiveModelName =
      allotMachineName.trim() ||
      (allotMachineType === 'Other' ? allotCustomToolName.trim() : allotMachineType);
    if (!effectiveModelName) {
      setAllotError('Enter the machine name / model / serial label.');
      return;
    }
    setAllotSaving(true);
    try {
      const selectedSup = supervisorOptions.find((s) => s.id === allotSupervisorId);
      await addMachineryAllotment({
        machineType: allotMachineType,
        customToolName: allotMachineType === 'Other' ? allotCustomToolName.trim() : undefined,
        machineName: effectiveModelName,
        spatakTileSizeMm: allotMachineType === 'Spatak Machine' ? allotSpatakSize : '',
        quantity: Math.max(1, Math.round(Number(allotQuantity) || 1)),
        employeeId: check.employee.id,
        projectId: allotProjectId || check.employee.currentProjectId || projects[0]?.id || '',
        towerId: allotTowerId || check.employee.currentTowerId || '',
        floorLabel: allotFloorLabel.trim(),
        flatNumber: allotFlatNumber.trim(),
        supervisorId: allotSupervisorId || undefined,
        supervisorName: selectedSup?.fullName,
        bulkIssueId: allotBulkIssueId || undefined,
        allottedDate: allotDate,
        status: 'allotted',
        spatakBladesUsed: Number(allotSpatakBlades) || 0,
        cutterBladesUsed: Number(allotCutterBlades) || 0,
        mixerRodsUsed: Number(allotMixerRods) || 0,
        mixerCarbonsUsed: Number(allotMixerCarbons) || 0,
        cutterCarbonsUsed: Number(allotCutterCarbons) || 0,
        grinderCarbonsUsed: Number(allotGrinderCarbons) || 0,
        grinderBladesUsed: Number(allotGrinderBlades) || 0,
        notes: allotNotes.trim(),
      });
      setShowAllotModal(false);
    } catch (err) {
      setAllotError(err instanceof Error ? err.message : 'Failed to allot machinery.');
    } finally {
      setAllotSaving(false);
    }
  };

  const handleSaveUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setEditError('');
    setEditSaving(true);
    try {
      const resolvedCondition =
        editStatus === 'maintenance' ? 'not_working' : editWorkingCondition;
      await updateMachineryUsage(editingRecord.id, {
        status: resolvedCondition === 'not_working' && editStatus !== 'returned' ? 'maintenance' : editStatus,
        workingCondition: resolvedCondition,
        faultReason: resolvedCondition === 'not_working' ? editFaultReason.trim() : '',
        returnedDate:
          editStatus === 'returned' ? editReturnedDate || getTodayIso() : editReturnedDate,
        floorLabel: editFloorLabel.trim(),
        flatNumber: editFlatNumber.trim(),
        spatakTileSizeMm:
          editingRecord.machineType === 'Spatak Machine' ? editSpatakSize : '',
        spatakBladesUsed: Math.max(0, Number(editSpatakBlades) || 0),
        cutterBladesUsed: Math.max(0, Number(editCutterBlades) || 0),
        mixerRodsUsed: Math.max(0, Number(editMixerRods) || 0),
        mixerCarbonsUsed: Math.max(0, Number(editMixerCarbons) || 0),
        cutterCarbonsUsed: Math.max(0, Number(editCutterCarbons) || 0),
        grinderCarbonsUsed: Math.max(0, Number(editGrinderCarbons) || 0),
        grinderBladesUsed: Math.max(0, Number(editGrinderBlades) || 0),
        notes: editNotes.trim(),
      });
      setEditingRecord(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not update machinery usage.');
    } finally {
      setEditSaving(false);
    }
  };

  const allotProjectTowers = useMemo(
    () => towers.filter((t) => !allotProjectId || t.projectId === allotProjectId),
    [towers, allotProjectId]
  );

  return (
    <div className="space-y-6" data-testid="machinery-view">
      {/* Header Strip */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Machinery Stock, Tower Allocation &amp; Site Usage
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track central stock quantities, tower working/not-working condition, bulk blades &amp;
            carbons issued to supervisors, custom site tools, and worker allotment locations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeTab === 'stock_tower' && (
            <button
              type="button"
              data-testid="machinery-export-stock-csv-btn"
              onClick={() =>
                downloadCsvFile(
                  buildMachineryStockReportCsv(stockSummary),
                  `AVY_INFRA_Machinery_Stock_${getTodayIso()}.csv`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              <span>Export Stock CSV</span>
            </button>
          )}
          {activeTab === 'supervisor_site' && (
            <button
              type="button"
              data-testid="machinery-export-site-csv-btn"
              onClick={() =>
                downloadCsvFile(
                  buildSiteWiseSupervisorMachineryCsv(filteredSupervisorGroups),
                  `AVY_INFRA_SiteWise_Supervisor_Machinery_${getTodayIso()}.csv`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              <span>Export Site-Wise CSV</span>
            </button>
          )}
          {activeTab === 'crew_allotments' && (
            <button
              type="button"
              data-testid="machinery-export-csv-btn"
              onClick={() =>
                downloadCsvFile(
                  buildMachineryUsageCsv(filteredMachinery),
                  `AVY_INFRA_Machinery_Usage_${getTodayIso()}.csv`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              <span>Export Usage CSV</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
            <span>Print</span>
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                data-testid="open-custom-tools-btn"
                onClick={() => setCustomToolsModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <Wrench className="w-4 h-4 text-orange-700" aria-hidden="true" />
                <span>Custom Tools</span>
              </button>
              <button
                type="button"
                data-testid="open-update-stock-btn"
                onClick={() => {
                  setEditingStockItem(null);
                  setStockPresetCat('machine');
                  setStockModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <PackagePlus className="w-4 h-4 text-orange-700" aria-hidden="true" />
                <span>+ Update Stock</span>
              </button>
              <button
                type="button"
                data-testid="open-bulk-issue-btn"
                onClick={() => setBulkIssueModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
              >
                <Layers className="w-4 h-4" aria-hidden="true" />
                <span>Bulk Issue to Supervisor</span>
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="open-allot-machinery-btn"
            onClick={() => openAllotModal()}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{isSupervisor ? 'Allot Machine to Crew' : 'Allot to Worker'}</span>
          </button>
        </div>
      </div>

      {/* Supervisor Dedicated Hold & Site Overview Banner */}
      {isSupervisor && (
        <div
          data-testid="supervisor-hold-banner"
          className="bg-orange-50/80 border border-orange-200 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-orange-900">
              Supervisor Stock Held &amp; Site Allocation ({session?.displayName})
            </div>
            <p className="text-xs text-slate-700">
              View exact quantities issued to your tower store, machines allotted to crew with
              Floor/Flat locations, blades &amp; carbons balance, and report any Not Working fault.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0 font-mono tabular-nums">
            <div className="px-3 py-2 bg-white border border-orange-200 rounded-md">
              <div className="text-[10px] text-slate-500 uppercase">Machines Held</div>
              <div className="text-base font-bold text-slate-900">
                {supervisorHoldSummary.totalHeld}
              </div>
            </div>
            <div className="px-3 py-2 bg-white border border-orange-200 rounded-md">
              <div className="text-[10px] text-slate-500 uppercase">In My Hand</div>
              <div className="text-base font-bold text-orange-800">
                {supervisorHoldSummary.availableInHand}
              </div>
            </div>
            <div className="px-3 py-2 bg-white border border-orange-200 rounded-md">
              <div className="text-[10px] text-slate-500 uppercase">Not Working</div>
              <div
                className={`text-base font-bold ${
                  supervisorHoldSummary.notWorking > 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {supervisorHoldSummary.notWorking}
              </div>
            </div>
            <div className="px-3 py-2 bg-white border border-orange-200 rounded-md">
              <div className="text-[10px] text-slate-500 uppercase">Blades / Carbons Bal</div>
              <div className="text-xs font-bold text-slate-900 mt-0.5">
                {Math.max(0, supervisorHoldSummary.bladesIssued - supervisorHoldSummary.bladesUsed)}B
                {' · '}
                {Math.max(
                  0,
                  supervisorHoldSummary.carbonsRodsIssued - supervisorHoldSummary.carbonsRodsUsed
                )}
                C
              </div>
            </div>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{isSupervisor ? 'Tower Machines Held' : 'Total Store Stock'}</span>
            <PackageCheck className="w-4 h-4 text-orange-700" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {isSupervisor ? supervisorHoldSummary.totalHeld : stockSummary.totalMachinesInStock}
          </div>
          <div className="text-[11px] text-slate-500 font-mono">
            {isSupervisor
              ? `${supervisorHoldSummary.crewAllotted} with crew`
              : `${stockSummary.totalMachinesInTowers} in towers`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Working Machines</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          </div>
          <div
            data-testid="kpi-working-count"
            className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700"
          >
            {isSupervisor ? supervisorHoldSummary.working : stockSummary.totalMachinesWorking}
          </div>
          <div className="text-[11px] text-slate-500">Ready / operational</div>
        </div>

        <div
          className={`border rounded-lg p-4 ${
            (isSupervisor
              ? supervisorHoldSummary.notWorking
              : stockSummary.totalMachinesNotWorking) > 0
              ? 'bg-red-50/70 border-red-200'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>Not Working</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                (isSupervisor
                  ? supervisorHoldSummary.notWorking
                  : stockSummary.totalMachinesNotWorking) > 0
                  ? 'text-red-700'
                  : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
          </div>
          <div
            data-testid="kpi-not-working-count"
            className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
              (isSupervisor
                ? supervisorHoldSummary.notWorking
                : stockSummary.totalMachinesNotWorking) > 0
                ? 'text-red-700'
                : 'text-slate-900'
            }`}
          >
            {isSupervisor
              ? supervisorHoldSummary.notWorking
              : stockSummary.totalMachinesNotWorking}
          </div>
          <div className="text-[11px] text-slate-600">Supervisor / site faults</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {isSupervisor ? 'Available to Allot' : 'Store Balance'}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {isSupervisor
              ? supervisorHoldSummary.availableInHand
              : stockSummary.totalMachinesAvailableInStore}
          </div>
          <div className="text-[11px] text-slate-500">
            {isSupervisor ? 'Unallotted in your store' : 'Unissued in central store'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Blades &amp; Rods Used</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {totals.spatakBladesUsed +
              totals.cutterBladesUsed +
              totals.grinderBladesUsed +
              totals.mixerRodsUsed}
          </div>
          <div className="text-[11px] text-slate-500 font-mono">
            S:{totals.spatakBladesUsed} · C:{totals.cutterBladesUsed} · G:{totals.grinderBladesUsed}{' '}
            · R:{totals.mixerRodsUsed}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Carbons Used</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {totals.mixerCarbonsUsed + totals.cutterCarbonsUsed + totals.grinderCarbonsUsed}
          </div>
          <div className="text-[11px] text-slate-500 font-mono">
            M:{totals.mixerCarbonsUsed} · C:{totals.cutterCarbonsUsed} · G:{totals.grinderCarbonsUsed}
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Machinery management views"
        className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'stock_tower'}
          data-testid="tab-stock-tower"
          onClick={() => setActiveTab('stock_tower')}
          className={`px-4 py-2 min-h-[44px] text-xs font-semibold rounded-md border transition-colors ${
            activeTab === 'stock_tower'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
        >
          Stock &amp; Tower Report
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'supervisor_site'}
          data-testid="tab-supervisor-site"
          onClick={() => setActiveTab('supervisor_site')}
          className={`px-4 py-2 min-h-[44px] text-xs font-semibold rounded-md border transition-colors ${
            activeTab === 'supervisor_site'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
        >
          Supervisor Bulk Stock &amp; Site-Wise List ({supervisorSiteGroups.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'crew_allotments'}
          data-testid="tab-crew-allotments"
          onClick={() => setActiveTab('crew_allotments')}
          className={`px-4 py-2 min-h-[44px] text-xs font-semibold rounded-md border transition-colors ${
            activeTab === 'crew_allotments'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
        >
          Crew Allotments &amp; Fault Log ({scopedMachinery.length})
        </button>
      </div>

      {/* TAB 1: STOCK & TOWER REPORT */}
      {activeTab === 'stock_tower' && (
        <div className="space-y-6" data-testid="stock-tower-panel">
          {/* Machinery & Custom Tools Stock Table */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Machinery &amp; Custom Tools Stock Report
                </h2>
                <p className="text-xs text-slate-500">
                  Total inventory, quantities issued to towers/supervisors, active crew allotments,
                  and Working vs Not Working counts.
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingStockItem(null);
                    setStockPresetCat('custom_tool');
                    setStockModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-orange-800 bg-orange-50 border border-orange-200 rounded-md hover:bg-orange-100"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Custom Tool Stock</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Item / Machinery</th>
                    <th className="py-2.5 px-2.5 text-right">Total Stock</th>
                    <th className="py-2.5 px-2.5 text-right">Issued to Towers</th>
                    <th className="py-2.5 px-2.5 text-right">With Crew</th>
                    <th className="py-2.5 px-2.5 text-right">Working</th>
                    <th className="py-2.5 px-2.5 text-right">Not Working</th>
                    <th className="py-2.5 px-2.5 text-right">In Store</th>
                    {isAdmin && <th className="py-2.5 px-3 text-right">Manage</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockSummary.machineRows.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 8 : 7} className="py-8 text-center text-slate-500">
                        No machinery stock added yet. Click &ldquo;+ Update Stock&rdquo; to enter
                        opening stock quantities.
                      </td>
                    </tr>
                  ) : (
                    stockSummary.machineRows.map((row) => {
                      const stockObj = row.stockId
                        ? machineryStock.find((s) => s.id === row.stockId)
                        : undefined;
                      return (
                        <tr key={row.key} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{row.itemName}</span>
                              {row.isCustomTool && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded">
                                  Custom Tool
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">{row.specLabel}</div>
                          </td>
                          <td className="py-3 px-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                            {row.totalStockQty} {row.unitLabel}
                          </td>
                          <td className="py-3 px-2.5 text-right font-mono tabular-nums text-slate-700">
                            {row.issuedToTowersQty}
                          </td>
                          <td className="py-3 px-2.5 text-right font-mono tabular-nums text-slate-700">
                            {row.allottedToWorkersQty}
                          </td>
                          <td className="py-3 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {row.workingQty}
                          </td>
                          <td className="py-3 px-2.5 text-right font-mono tabular-nums font-semibold">
                            <span
                              className={
                                row.notWorkingQty > 0
                                  ? 'px-1.5 py-0.5 bg-red-50 text-red-700 border border-red-200 rounded'
                                  : 'text-slate-400'
                              }
                            >
                              {row.notWorkingQty}
                            </span>
                          </td>
                          <td className="py-3 px-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {row.availableInStoreQty}
                          </td>
                          {isAdmin && (
                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label={`Edit stock for ${row.itemName}`}
                                  onClick={() => {
                                    if (stockObj) {
                                      setEditingStockItem(stockObj);
                                    } else {
                                      setEditingStockItem(null);
                                      setStockPresetCat(row.isCustomTool ? 'custom_tool' : 'machine');
                                    }
                                    setStockModalOpen(true);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                                >
                                  <Pencil className="w-3 h-3" aria-hidden="true" />
                                  <span>Edit Qty</span>
                                </button>
                                {stockObj && (
                                  <button
                                    type="button"
                                    aria-label={`Delete stock row ${row.itemName}`}
                                    disabled={busyId === stockObj.id}
                                    onClick={async () => {
                                      setBusyId(stockObj.id);
                                      try {
                                        await deleteMachineryStockItem(stockObj.id);
                                      } finally {
                                        setBusyId(null);
                                      }
                                    }}
                                    className="p-1.5 text-red-700 border border-red-200 rounded hover:bg-red-50 disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Tower-Wise Machinery Working vs Not-Working Status */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50">
              <h2 className="text-sm font-semibold text-slate-900">
                Tower-Wise Machinery Allotment &amp; Working Status
              </h2>
              <p className="text-xs text-slate-500">
                Live breakdown of machines allotted to each tower, Working vs Not Working counts,
                and supervisor status updates.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Project &amp; Tower</th>
                    <th className="py-2.5 px-2.5">Supervisors</th>
                    <th className="py-2.5 px-2.5 text-right">Allotted to Tower</th>
                    <th className="py-2.5 px-2.5 text-right">Working</th>
                    <th className="py-2.5 px-2.5 text-right">Not Working</th>
                    <th className="py-2.5 px-2.5 text-right">With Crew / In Hand</th>
                    <th className="py-2.5 px-3">Machine Breakdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {towerSummary.map((twr) => (
                    <tr key={`${twr.projectId}_${twr.towerId}`} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          <Building2 className="w-3.5 h-3.5 text-orange-700 shrink-0" aria-hidden="true" />
                          <span>{twr.towerName}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">{twr.projectName}</div>
                      </td>
                      <td className="py-3 px-2.5 text-slate-700">
                        {twr.supervisorNames.length > 0 ? twr.supervisorNames.join(', ') : '—'}
                      </td>
                      <td className="py-3 px-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                        {twr.totalAllottedToTower}
                      </td>
                      <td className="py-3 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                        {twr.workingCount}
                      </td>
                      <td className="py-3 px-2.5 text-right font-mono tabular-nums font-semibold">
                        <span
                          className={
                            twr.notWorkingCount > 0
                              ? 'px-1.5 py-0.5 bg-red-50 text-red-700 border border-red-200 rounded'
                              : 'text-slate-400'
                          }
                        >
                          {twr.notWorkingCount}
                        </span>
                      </td>
                      <td className="py-3 px-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {twr.allottedToWorkersCount} crew · {twr.inSupervisorHandCount} store
                      </td>
                      <td className="py-3 px-3">
                        {twr.machineBreakdown.length === 0 ? (
                          <span className="text-slate-400">No machines allotted</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {twr.machineBreakdown.map((mb) => (
                              <span
                                key={mb.label}
                                className={`px-2 py-0.5 text-[11px] font-mono rounded border ${
                                  mb.notWorking > 0
                                    ? 'bg-red-50 text-red-900 border-red-200'
                                    : 'bg-slate-50 text-slate-800 border-slate-200'
                                }`}
                              >
                                {mb.label}: {mb.working}W
                                {mb.notWorking > 0 ? ` / ${mb.notWorking}NW` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Consumables Stock Report */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Bulk Blades, Mixer Rods &amp; Carbons Stock Report
                </h2>
                <p className="text-xs text-slate-500">
                  Central spare stock vs bulk quantities issued to supervisors vs logged crew usage.
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingStockItem(null);
                    setStockPresetCat('consumable');
                    setStockModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Consumable Stock</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Consumable Item</th>
                    <th className="py-2.5 px-2.5 text-right">Total Store Stock</th>
                    <th className="py-2.5 px-2.5 text-right">Issued to Supervisors</th>
                    <th className="py-2.5 px-2.5 text-right">Crew Utilized</th>
                    <th className="py-2.5 px-2.5 text-right">Available in Store</th>
                    {isAdmin && <th className="py-2.5 px-3 text-right">Manage</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockSummary.consumableRows.map((row) => {
                    const stockObj = row.stockId
                      ? machineryStock.find((s) => s.id === row.stockId)
                      : undefined;
                    return (
                      <tr key={row.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-medium text-slate-900">
                          {row.itemName}{' '}
                          <span className="text-[11px] text-slate-500">({row.unitLabel})</span>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                          {row.totalStockQty}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-700">
                          {row.issuedToTowersQty}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-orange-800 font-semibold">
                          {row.utilizedQty}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                          {row.availableInStoreQty}
                        </td>
                        {isAdmin && (
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              aria-label={`Edit stock for ${row.itemName}`}
                              onClick={() => {
                                if (stockObj) {
                                  setEditingStockItem(stockObj);
                                } else {
                                  setEditingStockItem(null);
                                  setStockPresetCat('consumable');
                                }
                                setStockModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: SUPERVISOR BULK STOCK & SITE-WISE MACHINERY LIST */}
      {activeTab === 'supervisor_site' && (
        <div className="space-y-4" data-testid="supervisor-site-panel">
          {/* Site-Wise Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="site-mch-search" className="block text-[11px] font-medium text-slate-600 mb-1">
                Search Site, Supervisor, Batch or Worker
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" aria-hidden="true" />
                <input
                  id="site-mch-search"
                  type="text"
                  value={siteSearch}
                  onChange={(e) => setSiteSearch(e.target.value)}
                  placeholder="Tower, supervisor, machine, flat..."
                  className="w-full pl-8 pr-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="site-proj-flt" className="block text-[11px] font-medium text-slate-600 mb-1">
                Project Filter
              </label>
              <select
                id="site-proj-flt"
                value={siteProjectFilter}
                onChange={(e) => setSiteProjectFilter(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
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
              <label htmlFor="site-sup-flt" className="block text-[11px] font-medium text-slate-600 mb-1">
                Supervisor Filter
              </label>
              <select
                id="site-sup-flt"
                value={siteSupervisorFilter}
                onChange={(e) => setSiteSupervisorFilter(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
              >
                <option value="all">All Supervisors</option>
                {supervisorOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.empCode} · {s.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredSupervisorGroups.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
              No supervisor bulk issues or site-wise machinery records found for these filters.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredSupervisorGroups.map((group) => (
                <article
                  key={group.key}
                  data-testid={`site-group-${group.towerId}`}
                  className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                >
                  {/* Site + Supervisor Header */}
                  <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {group.projectName}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="px-2 py-0.5 text-xs font-semibold bg-orange-50 text-orange-900 border border-orange-200 rounded">
                          {group.towerName}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-700">
                        Supervisor: <strong>{group.supervisorName}</strong>{' '}
                        <span className="font-mono text-slate-500">({group.supervisorEmpCode})</span>
                        {group.supervisorPhone ? ` · ${group.supervisorPhone}` : ''}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-center font-mono tabular-nums">
                      <div className="px-2.5 py-1.5 bg-white border border-slate-200 rounded">
                        <div className="text-[10px] text-slate-500">Held</div>
                        <div className="text-sm font-bold text-slate-900">
                          {group.totalMachinesHeld}
                        </div>
                      </div>
                      <div className="px-2.5 py-1.5 bg-white border border-slate-200 rounded">
                        <div className="text-[10px] text-slate-500">Working</div>
                        <div className="text-sm font-bold text-emerald-700">
                          {group.workingMachines}
                        </div>
                      </div>
                      <div className="px-2.5 py-1.5 bg-white border border-slate-200 rounded">
                        <div className="text-[10px] text-slate-500">Not Working</div>
                        <div
                          className={`text-sm font-bold ${
                            group.notWorkingMachines > 0 ? 'text-red-700' : 'text-slate-500'
                          }`}
                        >
                          {group.notWorkingMachines}
                        </div>
                      </div>
                      <div className="px-2.5 py-1.5 bg-white border border-slate-200 rounded">
                        <div className="text-[10px] text-slate-500">With Crew</div>
                        <div className="text-sm font-bold text-slate-900">
                          {group.allottedToWorkersCount}
                        </div>
                      </div>
                      <div className="px-2.5 py-1.5 bg-orange-50 border border-orange-200 rounded">
                        <div className="text-[10px] text-orange-800">In Hand</div>
                        <div className="text-sm font-bold text-orange-900">
                          {group.availableToAllotCount}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Consumables Issued vs Used vs Balance */}
                  <div className="px-4 py-3 border-b border-slate-100 bg-white">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                      Bulk Blades, Mixer Rods &amp; Carbons (Issued / Used / Remaining Balance)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 font-mono tabular-nums text-[11px]">
                      {[
                        {
                          label: 'Spatak Blades',
                          iss: group.consumablesIssued.spatakBlades,
                          used: group.consumablesUsed.spatakBlades,
                        },
                        {
                          label: 'Cutter Blades',
                          iss: group.consumablesIssued.cutterBlades,
                          used: group.consumablesUsed.cutterBlades,
                        },
                        {
                          label: 'Cutter Carbons',
                          iss: group.consumablesIssued.cutterCarbons,
                          used: group.consumablesUsed.cutterCarbons,
                        },
                        {
                          label: 'Mixer Rods',
                          iss: group.consumablesIssued.mixerRods,
                          used: group.consumablesUsed.mixerRods,
                        },
                        {
                          label: 'Mixer Carbons',
                          iss: group.consumablesIssued.mixerCarbons,
                          used: group.consumablesUsed.mixerCarbons,
                        },
                        {
                          label: 'Grinder Blades',
                          iss: group.consumablesIssued.grinderBlades,
                          used: group.consumablesUsed.grinderBlades,
                        },
                        {
                          label: 'Grinder Carbons',
                          iss: group.consumablesIssued.grinderCarbons,
                          used: group.consumablesUsed.grinderCarbons,
                        },
                      ].map((part) => {
                        const bal = Math.max(0, part.iss - part.used);
                        return (
                          <div
                            key={part.label}
                            className="p-2 bg-slate-50 border border-slate-200 rounded"
                          >
                            <div className="text-[10px] font-sans text-slate-600 truncate">
                              {part.label}
                            </div>
                            <div className="mt-0.5 font-semibold text-slate-900">
                              {part.iss} / {part.used} /{' '}
                              <span className="text-emerald-700">{bal}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Supervisor Bulk Machinery Batches */}
                  {group.issues.length > 0 && (
                    <div className="p-4 border-b border-slate-100 space-y-2.5">
                      <div className="text-xs font-semibold text-slate-800">
                        Bulk Machinery Batches Held by Supervisor ({group.issues.length})
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {group.issues.map((iss) => (
                          <div
                            key={iss.id}
                            className="p-3 bg-slate-50/80 border border-slate-200 rounded-md flex flex-col justify-between gap-2.5"
                          >
                            <div>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-xs font-bold text-orange-800">
                                    {iss.issueCode}
                                  </span>
                                  <span className="text-xs font-semibold text-slate-900">
                                    {resolveMachineryDisplayLabel(iss)}
                                  </span>
                                </div>
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                                    iss.status === 'active'
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : 'bg-slate-100 text-slate-700 border-slate-300'
                                  }`}
                                >
                                  {iss.status}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-600 mt-0.5">
                                {iss.machineName} · Issued {iss.issuedDate}
                              </div>
                              <div className="mt-1.5 flex flex-wrap gap-2 font-mono text-[11px] tabular-nums">
                                <span className="text-slate-800">
                                  Issued: <strong>{iss.counts.quantityIssued}</strong>
                                </span>
                                <span className="text-emerald-700">
                                  Working: <strong>{iss.counts.effectiveWorkingQty}</strong>
                                </span>
                                <span
                                  className={
                                    iss.counts.effectiveNotWorkingQty > 0
                                      ? 'text-red-700 font-semibold'
                                      : 'text-slate-500'
                                  }
                                >
                                  Not Working: {iss.counts.effectiveNotWorkingQty}
                                </span>
                                <span className="text-orange-800 font-semibold">
                                  Available: {iss.counts.availableInHandQty}
                                </span>
                              </div>
                              {iss.faultNotes && (
                                <div className="mt-1 text-[11px] text-red-700">
                                  Fault: {iss.faultNotes}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200">
                              {iss.status === 'active' && iss.counts.availableInHandQty > 0 && (
                                <button
                                  type="button"
                                  data-testid={`allot-from-batch-${iss.issueCode}`}
                                  onClick={() => openAllotModal(iss)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-white bg-orange-700 rounded hover:bg-orange-800"
                                >
                                  <Plus className="w-3 h-3" aria-hidden="true" />
                                  <span>Allot from Stock</span>
                                </button>
                              )}
                              {iss.status === 'active' && (
                                <button
                                  type="button"
                                  aria-label={`Update fault count for batch ${iss.issueCode}`}
                                  onClick={() => setPoolModalIssue(iss)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-100"
                                >
                                  <AlertTriangle className="w-3 h-3 text-amber-700" aria-hidden="true" />
                                  <span>Update Working / Faults</span>
                                </button>
                              )}
                              {isAdmin && (
                                <button
                                  type="button"
                                  aria-label={`Delete batch ${iss.issueCode}`}
                                  disabled={busyId === iss.id}
                                  onClick={async () => {
                                    setBusyId(iss.id);
                                    try {
                                      await deleteSupervisorBulkIssue(iss.id);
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
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Where Supervisor Allotted Machines (Crew & Location List) */}
                  <div className="p-4">
                    <div className="text-xs font-semibold text-slate-800 mb-2">
                      Allotted Crew &amp; Floor/Flat Locations ({group.allotments.length})
                    </div>
                    {group.allotments.length === 0 ? (
                      <div className="text-xs text-slate-500 py-2">
                        No machines allotted to workers on this site yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {group.allotments.map((a) => {
                          const cond = resolveWorkingCondition(a);
                          const loc = [a.floorLabel, a.flatNumber ? `Flat ${a.flatNumber}` : '']
                            .filter(Boolean)
                            .join(' · ');
                          return (
                            <div
                              key={a.id}
                              className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-bold text-orange-800">
                                    {a.machineCode}
                                  </span>
                                  <span className="font-semibold text-slate-900">
                                    {resolveMachineryDisplayLabel(a)}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                                      cond === 'not_working'
                                        ? 'bg-red-50 text-red-800 border-red-200'
                                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    }`}
                                  >
                                    {cond === 'not_working' ? 'Not Working' : 'Working'}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                                      STATUS_BADGE[a.status]
                                    }`}
                                  >
                                    {a.status}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-slate-600">
                                  <span>
                                    Worker: <strong>{a.employeeName}</strong> ({a.empCode})
                                  </span>
                                  {loc && (
                                    <span className="inline-flex items-center gap-1 text-slate-800 font-medium">
                                      <MapPin className="w-3 h-3 text-orange-700" aria-hidden="true" />
                                      {loc}
                                    </span>
                                  )}
                                  <span className="font-mono text-slate-500">Out: {a.allottedDate}</span>
                                </div>
                                {a.faultReason && (
                                  <div className="text-[11px] text-red-700 font-medium">
                                    Fault: {a.faultReason}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {a.status !== 'returned' && (
                                  <button
                                    type="button"
                                    aria-label={
                                      cond === 'not_working'
                                        ? `Mark working for ${a.machineCode}`
                                        : `Mark not working for ${a.machineCode}`
                                    }
                                    onClick={() => setWorkingModalRecord(a)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold rounded border ${
                                      cond === 'not_working'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                        : 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100'
                                    }`}
                                  >
                                    <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                    <span>
                                      {cond === 'not_working' ? 'Mark Working' : 'Mark Not Working'}
                                    </span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Update consumables for ${a.machineCode}`}
                                  onClick={() => openEditModal(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                                >
                                  <Pencil className="w-3 h-3" aria-hidden="true" />
                                  <span>Blades / Carbons</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CREW ALLOTMENTS & FAULT LOG */}
      {activeTab === 'crew_allotments' && (
        <div className="space-y-4" data-testid="crew-allotments-panel">
          {/* Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label htmlFor="mch-search" className="block text-[11px] font-medium text-slate-600 mb-1">
                Search Machine / Location
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-3" aria-hidden="true" />
                <input
                  id="mch-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Code, worker, flat, fault..."
                  className="w-full pl-8 pr-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="mch-type-flt" className="block text-[11px] font-medium text-slate-600 mb-1">
                Machine / Tool Type
              </label>
              <select
                id="mch-type-flt"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'all' | MachineryType)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
              >
                <option value="all">All Types</option>
                {MACHINERY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t === 'Other' ? 'Other / Custom Tool' : t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="mch-cond-flt" className="block text-[11px] font-medium text-slate-600 mb-1">
                Working Condition
              </label>
              <select
                id="mch-cond-flt"
                value={conditionFilter}
                onChange={(e) =>
                  setConditionFilter(e.target.value as 'all' | MachineryWorkingCondition)
                }
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
              >
                <option value="all">All Conditions</option>
                <option value="working">Working Only</option>
                <option value="not_working">Not Working Only</option>
              </select>
            </div>

            <div>
              <label htmlFor="mch-spatak-flt" className="block text-[11px] font-medium text-slate-600 mb-1">
                Spatak Size (mm)
              </label>
              <select
                id="mch-spatak-flt"
                value={spatakFilter}
                onChange={(e) =>
                  setSpatakFilter(e.target.value as 'all' | Exclude<SpatakSizeMm, ''>)
                }
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
              >
                <option value="all">All Sizes</option>
                {SPATAK_TILE_SIZES_MM.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz} mm
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="mch-emp-flt" className="block text-[11px] font-medium text-slate-600 mb-1">
                Employee
              </label>
              <select
                id="mch-emp-flt"
                value={employeeFilter}
                onChange={(e) => setEmployeeFilter(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
              >
                <option value="all">All Employees</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.empCode} · {e.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="mch-status-flt" className="block text-[11px] font-medium text-slate-600 mb-1">
                Status
              </label>
              <select
                id="mch-status-flt"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | MachineryStatus)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md min-h-[40px]"
              >
                <option value="all">All Statuses</option>
                <option value="allotted">Allotted (In Use)</option>
                <option value="maintenance">Maintenance</option>
                <option value="returned">Returned</option>
              </select>
            </div>
          </div>

          {/* Allotment Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Machine / Qty</th>
                    <th className="py-2.5 px-3">Allotted Employee</th>
                    <th className="py-2.5 px-2.5">Site / Floor / Flat</th>
                    <th className="py-2.5 px-2.5">Blades / Rods / Carbons</th>
                    <th className="py-2.5 px-2.5">Working &amp; Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMachinery.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-sm text-slate-500">
                        No machinery allotments match these filters. Click &ldquo;Allot to
                        Worker&rdquo; to assign equipment.
                      </td>
                    </tr>
                  ) : (
                    filteredMachinery.map((m) => {
                      const busy = busyId === m.id;
                      const cond = resolveWorkingCondition(m);
                      const loc = [m.floorLabel, m.flatNumber ? `Flat ${m.flatNumber}` : '']
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <tr key={m.id} className="hover:bg-slate-50/70 align-top">
                          <td className="py-3 px-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-orange-800">
                                {m.machineCode}
                              </span>
                              {(m.quantity || 1) > 1 && (
                                <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-900 text-white rounded">
                                  Qty {m.quantity}
                                </span>
                              )}
                              {m.spatakTileSizeMm && (
                                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-slate-100 border border-slate-300 rounded text-slate-800">
                                  {m.spatakTileSizeMm} mm
                                </span>
                              )}
                              {m.machineType === 'Other' && m.customToolName && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 border border-amber-200 rounded text-amber-900">
                                  Custom Tool
                                </span>
                              )}
                            </div>
                            <div className="font-semibold text-slate-900 mt-0.5">
                              {resolveMachineryDisplayLabel(m)}
                            </div>
                            <div className="text-[11px] text-slate-600">{m.machineName}</div>
                            {m.notes && (
                              <div className="text-[11px] text-slate-500 mt-1 max-w-xs">
                                {m.notes}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900 flex items-center gap-1">
                              <UserCheck
                                className="w-3.5 h-3.5 text-emerald-700 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{m.employeeName}</span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {m.empCode} · {m.employeeRole}
                            </div>
                            {m.supervisorName && (
                              <div className="text-[11px] text-slate-600 mt-0.5">
                                Sup: {m.supervisorName}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-2.5 whitespace-nowrap">
                            <div className="font-medium text-slate-800">{m.projectName || '—'}</div>
                            <div className="text-[11px] text-slate-500">
                              {m.towerName || 'All Towers'}
                            </div>
                            {loc && (
                              <div className="text-[11px] font-semibold text-orange-800 mt-0.5">
                                {loc}
                              </div>
                            )}
                            <div className="text-[11px] font-mono text-slate-600 mt-1">
                              Out: {m.allottedDate}
                            </div>
                            {m.returnedDate && (
                              <div className="text-[11px] font-mono text-emerald-700">
                                In: {m.returnedDate}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-2.5">
                            <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono tabular-nums text-[11px]">
                              {CONSUMABLE_DEFINITIONS.map((def) => {
                                const val = Number(m[def.usedField]) || 0;
                                if (val <= 0) return null;
                                return (
                                  <span key={def.key}>
                                    {def.label.replace(' Machine', '')}: {val}
                                  </span>
                                );
                              })}
                              {m.spatakBladesUsed === 0 &&
                                m.cutterBladesUsed === 0 &&
                                m.cutterCarbonsUsed === 0 &&
                                m.mixerRodsUsed === 0 &&
                                m.mixerCarbonsUsed === 0 &&
                                m.grinderBladesUsed === 0 &&
                                m.grinderCarbonsUsed === 0 && (
                                  <span className="text-slate-400 col-span-2">0 parts used</span>
                                )}
                            </div>
                          </td>
                          <td className="py-3 px-2.5">
                            <div className="flex flex-col items-start gap-1">
                              <span
                                className={`inline-block px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                                  cond === 'not_working'
                                    ? 'bg-red-50 text-red-800 border-red-200'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                {cond === 'not_working' ? 'Not Working' : 'Working'}
                              </span>
                              <span
                                className={`inline-block px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                                  STATUS_BADGE[m.status]
                                }`}
                              >
                                {m.status}
                              </span>
                              {m.faultReason && (
                                <div className="text-[11px] text-red-700 max-w-[180px] leading-snug">
                                  {m.faultReason}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {m.status !== 'returned' && (
                                <button
                                  type="button"
                                  aria-label={
                                    cond === 'not_working'
                                      ? `Mark working for ${m.machineCode}`
                                      : `Mark not working for ${m.machineCode}`
                                  }
                                  onClick={() => setWorkingModalRecord(m)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold rounded border ${
                                    cond === 'not_working'
                                      ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                                      : 'text-red-800 bg-red-50 border-red-200 hover:bg-red-100'
                                  }`}
                                >
                                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                  <span>
                                    {cond === 'not_working' ? 'Mark Working' : 'Mark Not Working'}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditModal(m)}
                                aria-label={`Update consumables for ${m.machineCode}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200"
                              >
                                <Pencil className="w-3 h-3" aria-hidden="true" />
                                <span>Blades / Carbons</span>
                              </button>
                              {m.status !== 'returned' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusyId(m.id);
                                    try {
                                      await returnMachineryAllotment(m.id, getTodayIso());
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                  <span>Return</span>
                                </button>
                              )}
                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  aria-label={`Delete machinery record ${m.machineCode}`}
                                  onClick={async () => {
                                    setBusyId(m.id);
                                    try {
                                      await deleteMachineryAllotment(m.id);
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
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Allot Machine Modal */}
      {showAllotModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="allot-machinery-title"
        >
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-2">
                <Hammer className="w-5 h-5 text-orange-700" aria-hidden="true" />
                <div>
                  <h2 id="allot-machinery-title" className="text-base font-semibold text-slate-900">
                    Allot Machinery / Custom Tool to Employee ({companyName})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Allot from a supervisor bulk batch or site store with Floor / Flat location.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAllotModal(false)}
                aria-label="Close allot machinery modal"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAllotSubmit} className="p-6 space-y-4 overflow-y-auto flex-1">
              {allotError && (
                <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
                  {allotError}
                </div>
              )}

              {availableBulkBatches.length > 0 && (
                <div className="p-3 bg-orange-50/70 border border-orange-200 rounded-md">
                  <label htmlFor="mch-bulk-src" className="block text-xs font-semibold text-orange-950 mb-1">
                    From Supervisor Bulk Stock Batch (Optional)
                  </label>
                  <select
                    id="mch-bulk-src"
                    value={allotBulkIssueId}
                    onChange={(e) => applyBulkBatchSelection(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-orange-300 rounded-md min-h-[40px]"
                  >
                    <option value="">Direct Central / Site Allotment (Not linked to batch)</option>
                    {availableBulkBatches.map(({ issue, counts }) => (
                      <option key={issue.id} value={issue.id}>
                        {issue.issueCode} · {resolveMachineryDisplayLabel(issue)} ({issue.towerName}
                        ) — {counts.availableInHandQty} avail
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mch-emp" className="block text-xs font-medium text-slate-700 mb-1">
                    Allot to Employee (Required)
                  </label>
                  <select
                    id="mch-emp"
                    required
                    value={allotEmpId}
                    onChange={(e) => handleEmployeeSelectForAllot(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                  >
                    <option value="">Select active employee...</option>
                    {activeEmployees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.empCode} — {emp.fullName} ({emp.role})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mch-type" className="block text-xs font-medium text-slate-700 mb-1">
                    Machine / Tool Type
                  </label>
                  <select
                    id="mch-type"
                    value={allotMachineType}
                    onChange={(e) => {
                      const next = e.target.value as MachineryType;
                      setAllotMachineType(next);
                      if (next === 'Other') {
                        const firstTool = allotCustomToolName || customToolOptions[0] || '';
                        setAllotCustomToolName(firstTool);
                        if (firstTool) setAllotMachineName(firstTool);
                      } else {
                        setAllotMachineName(next);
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
              </div>

              {allotMachineType === 'Other' && (
                <div>
                  <label htmlFor="mch-custom-tool" className="block text-xs font-medium text-slate-700 mb-1">
                    Custom Tool Name (Select or Type New Tool)
                  </label>
                  <input
                    id="mch-custom-tool"
                    type="text"
                    required
                    list="mch-allot-custom-tools"
                    value={allotCustomToolName}
                    onChange={(e) => {
                      setAllotCustomToolName(e.target.value);
                      setAllotMachineName(e.target.value);
                    }}
                    placeholder="e.g. Core Drill Machine / Laser Level"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                  />
                  <datalist id="mch-allot-custom-tools">
                    {customToolOptions.map((tool) => (
                      <option key={tool} value={tool} />
                    ))}
                  </datalist>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className={allotMachineType === 'Spatak Machine' ? '' : 'sm:col-span-2'}>
                  <label htmlFor="mch-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Machine Name / Model
                  </label>
                  <input
                    id="mch-name"
                    type="text"
                    required
                    value={allotMachineName}
                    onChange={(e) => setAllotMachineName(e.target.value)}
                    placeholder="e.g. Bosch GDC 140 / Rubi 1200 Spatak"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                  />
                </div>

                {allotMachineType === 'Spatak Machine' && (
                  <div>
                    <label
                      htmlFor="mch-spatak-sz"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Spatak Size (mm)
                    </label>
                    <select
                      id="mch-spatak-sz"
                      value={allotSpatakSize}
                      onChange={(e) =>
                        setAllotSpatakSize(e.target.value as Exclude<SpatakSizeMm, ''>)
                      }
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
                  <label htmlFor="mch-qty" className="block text-xs font-medium text-slate-700 mb-1">
                    Quantity Allotted
                  </label>
                  <input
                    id="mch-qty"
                    type="number"
                    min="1"
                    value={allotQuantity}
                    onChange={(e) => setAllotQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="mch-proj" className="block text-xs font-medium text-slate-700 mb-1">
                    Project
                  </label>
                  <select
                    id="mch-proj"
                    value={allotProjectId}
                    onChange={(e) => {
                      setAllotProjectId(e.target.value);
                      setAllotTowerId('');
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
                  <label htmlFor="mch-tower" className="block text-xs font-medium text-slate-700 mb-1">
                    Tower
                  </label>
                  <select
                    id="mch-tower"
                    value={allotTowerId}
                    onChange={(e) => setAllotTowerId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                  >
                    <option value="">All / General Site</option>
                    {allotProjectTowers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="mch-date" className="block text-xs font-medium text-slate-700 mb-1">
                    Allotted Date
                  </label>
                  <input
                    id="mch-date"
                    type="date"
                    required
                    value={allotDate}
                    onChange={(e) => setAllotDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="mch-floor" className="block text-xs font-medium text-slate-700 mb-1">
                    Floor / Work Area Location
                  </label>
                  <input
                    id="mch-floor"
                    type="text"
                    value={allotFloorLabel}
                    onChange={(e) => setAllotFloorLabel(e.target.value)}
                    placeholder="e.g. Floor 5 / Terrace"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                  />
                </div>
                <div>
                  <label htmlFor="mch-flat" className="block text-xs font-medium text-slate-700 mb-1">
                    Flat / Unit Number
                  </label>
                  <input
                    id="mch-flat"
                    type="text"
                    value={allotFlatNumber}
                    onChange={(e) => setAllotFlatNumber(e.target.value)}
                    placeholder="e.g. 5001"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[42px]"
                  />
                </div>
                <div>
                  <label htmlFor="mch-sup" className="block text-xs font-medium text-slate-700 mb-1">
                    Responsible Supervisor
                  </label>
                  <select
                    id="mch-sup"
                    value={allotSupervisorId}
                    onChange={(e) => setAllotSupervisorId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                  >
                    <option value="">Auto / Tower Supervisor</option>
                    {supervisorOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.empCode} · {s.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Consumables Issued / Utilized */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
                <div className="text-xs font-semibold text-slate-800">
                  Initial Blades, Mixer Rods &amp; Carbons Issued / Used
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label htmlFor="mch-sb" className="block text-[11px] text-slate-600 mb-1">
                      Spatak Blades
                    </label>
                    <input
                      id="mch-sb"
                      type="number"
                      min="0"
                      value={allotSpatakBlades}
                      onChange={(e) => setAllotSpatakBlades(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label htmlFor="mch-cb" className="block text-[11px] text-slate-600 mb-1">
                      Cutter Blades
                    </label>
                    <input
                      id="mch-cb"
                      type="number"
                      min="0"
                      value={allotCutterBlades}
                      onChange={(e) => setAllotCutterBlades(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label htmlFor="mch-cc" className="block text-[11px] text-slate-600 mb-1">
                      Cutter Carbons
                    </label>
                    <input
                      id="mch-cc"
                      type="number"
                      min="0"
                      value={allotCutterCarbons}
                      onChange={(e) => setAllotCutterCarbons(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label htmlFor="mch-mr" className="block text-[11px] text-slate-600 mb-1">
                      Mixer Rods
                    </label>
                    <input
                      id="mch-mr"
                      type="number"
                      min="0"
                      value={allotMixerRods}
                      onChange={(e) => setAllotMixerRods(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label htmlFor="mch-mc" className="block text-[11px] text-slate-600 mb-1">
                      Mixer Carbons
                    </label>
                    <input
                      id="mch-mc"
                      type="number"
                      min="0"
                      value={allotMixerCarbons}
                      onChange={(e) => setAllotMixerCarbons(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label htmlFor="mch-gb" className="block text-[11px] text-slate-600 mb-1">
                      Grinder Blades
                    </label>
                    <input
                      id="mch-gb"
                      type="number"
                      min="0"
                      value={allotGrinderBlades}
                      onChange={(e) => setAllotGrinderBlades(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label htmlFor="mch-gc" className="block text-[11px] text-slate-600 mb-1">
                      Grinder Carbons
                    </label>
                    <input
                      id="mch-gc"
                      type="number"
                      min="0"
                      value={allotGrinderCarbons}
                      onChange={(e) => setAllotGrinderCarbons(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="mch-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Allotment Notes
                </label>
                <input
                  id="mch-notes"
                  type="text"
                  value={allotNotes}
                  onChange={(e) => setAllotNotes(e.target.value)}
                  placeholder="Condition check, activity, hand-over remarks..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[42px]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAllotModal(false)}
                  className="px-4 py-2 min-h-[44px] text-sm font-medium text-slate-700 border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="submit-allot-machinery-btn"
                  disabled={allotSaving}
                  className="px-4 py-2 min-h-[44px] text-sm font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
                >
                  {allotSaving ? 'Allotting...' : 'Save Machine Allotment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Update Consumables & Location Modal */}
      {editingRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-machinery-title"
        >
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h2 id="edit-machinery-title" className="text-base font-semibold text-slate-900">
                  Update Consumables &amp; Status · {editingRecord.machineCode}
                </h2>
                <p className="text-xs text-slate-500">
                  {resolveMachineryDisplayLabel(editingRecord)} ({editingRecord.machineName}) ·{' '}
                  {editingRecord.employeeName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                aria-label="Close consumables modal"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-md min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUsage} className="p-6 space-y-4 overflow-y-auto flex-1">
              {editError && (
                <div role="alert" className="p-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="ed-status" className="block text-xs font-medium text-slate-700 mb-1">
                    Allotment Status
                  </label>
                  <select
                    id="ed-status"
                    value={editStatus}
                    onChange={(e) => {
                      const next = e.target.value as MachineryStatus;
                      setEditStatus(next);
                      if (next === 'maintenance') setEditWorkingCondition('not_working');
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[40px]"
                  >
                    <option value="allotted">Allotted</option>
                    <option value="maintenance">Maintenance</option>
                    <option value="returned">Returned</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ed-cond" className="block text-xs font-medium text-slate-700 mb-1">
                    Working Condition
                  </label>
                  <select
                    id="ed-cond"
                    value={editWorkingCondition}
                    onChange={(e) =>
                      setEditWorkingCondition(e.target.value as MachineryWorkingCondition)
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[40px]"
                  >
                    <option value="working">Working</option>
                    <option value="not_working">Not Working</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ed-ret-date" className="block text-xs font-medium text-slate-700 mb-1">
                    Return Date
                  </label>
                  <input
                    id="ed-ret-date"
                    type="date"
                    value={editReturnedDate}
                    onChange={(e) => setEditReturnedDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[40px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ed-floor" className="block text-xs font-medium text-slate-700 mb-1">
                    Floor / Area
                  </label>
                  <input
                    id="ed-floor"
                    type="text"
                    value={editFloorLabel}
                    onChange={(e) => setEditFloorLabel(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[40px]"
                  />
                </div>
                <div>
                  <label htmlFor="ed-flat" className="block text-xs font-medium text-slate-700 mb-1">
                    Flat Number
                  </label>
                  <input
                    id="ed-flat"
                    type="text"
                    value={editFlatNumber}
                    onChange={(e) => setEditFlatNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[40px]"
                  />
                </div>
              </div>

              {editWorkingCondition === 'not_working' && (
                <div>
                  <label htmlFor="ed-fault" className="block text-xs font-medium text-slate-700 mb-1">
                    Fault Reason
                  </label>
                  <input
                    id="ed-fault"
                    type="text"
                    value={editFaultReason}
                    onChange={(e) => setEditFaultReason(e.target.value)}
                    placeholder="Fault description..."
                    className="w-full px-3 py-2 text-sm bg-white border border-red-300 rounded-md min-h-[40px]"
                  />
                </div>
              )}

              {editingRecord.machineType === 'Spatak Machine' && (
                <div>
                  <label htmlFor="ed-spatak" className="block text-xs font-medium text-slate-700 mb-1">
                    Spatak Tile Size (mm)
                  </label>
                  <select
                    id="ed-spatak"
                    value={editSpatakSize}
                    onChange={(e) => setEditSpatakSize(e.target.value as SpatakSizeMm)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md min-h-[40px]"
                  >
                    <option value="">Select Size</option>
                    {SPATAK_TILE_SIZES_MM.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz} mm
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-md">
                <div>
                  <label htmlFor="ed-sb" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Spatak Blades Used
                  </label>
                  <input
                    id="ed-sb"
                    type="number"
                    min="0"
                    value={editSpatakBlades}
                    onChange={(e) => setEditSpatakBlades(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label htmlFor="ed-cb" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Cutter Blades Used
                  </label>
                  <input
                    id="ed-cb"
                    type="number"
                    min="0"
                    value={editCutterBlades}
                    onChange={(e) => setEditCutterBlades(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label htmlFor="ed-cc" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Cutter Carbons Used
                  </label>
                  <input
                    id="ed-cc"
                    type="number"
                    min="0"
                    value={editCutterCarbons}
                    onChange={(e) => setEditCutterCarbons(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label htmlFor="ed-mr" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Mixer Rods Used
                  </label>
                  <input
                    id="ed-mr"
                    type="number"
                    min="0"
                    value={editMixerRods}
                    onChange={(e) => setEditMixerRods(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label htmlFor="ed-mc" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Mixer Carbons Used
                  </label>
                  <input
                    id="ed-mc"
                    type="number"
                    min="0"
                    value={editMixerCarbons}
                    onChange={(e) => setEditMixerCarbons(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label htmlFor="ed-gb" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Grinder Blades Used
                  </label>
                  <input
                    id="ed-gb"
                    type="number"
                    min="0"
                    value={editGrinderBlades}
                    onChange={(e) => setEditGrinderBlades(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label htmlFor="ed-gc" className="block text-[11px] font-medium text-slate-700 mb-1">
                    Grinder Carbons Used
                  </label>
                  <input
                    id="ed-gc"
                    type="number"
                    min="0"
                    value={editGrinderCarbons}
                    onChange={(e) => setEditGrinderCarbons(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ed-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Usage Notes
                </label>
                <input
                  id="ed-notes"
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md min-h-[40px]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 min-h-[44px] text-sm font-medium text-slate-700 border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] text-sm font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>{editSaving ? 'Updating...' : 'Save Usage Update'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modular Modals */}
      <StockItemModal
        open={stockModalOpen}
        initialItem={editingStockItem}
        presetCategory={stockPresetCat}
        customToolOptions={customToolOptions}
        onClose={() => {
          setStockModalOpen(false);
          setEditingStockItem(null);
        }}
        onSave={async (input) => {
          await upsertMachineryStockItem(input);
        }}
      />

      <CustomToolsModal
        open={customToolsModalOpen}
        tools={customToolOptions}
        onClose={() => setCustomToolsModalOpen(false)}
        onAddTool={async (toolName, initialStockQty) => {
          await addCustomToolType(toolName);
          if (initialStockQty && initialStockQty > 0) {
            await upsertMachineryStockItem({
              itemCategory: 'custom_tool',
              machineType: 'Other',
              customToolName: toolName,
              itemName: toolName,
              unitLabel: 'Nos',
              totalQuantity: initialStockQty,
              workingQuantity: initialStockQty,
              notWorkingQuantity: 0,
              notes: 'Custom tool opening stock',
            });
          }
        }}
        onRemoveTool={async (toolName) => {
          await removeCustomToolType(toolName);
        }}
      />

      <SupervisorBulkIssueModal
        open={bulkIssueModalOpen}
        projects={projects}
        towers={towers}
        supervisors={supervisorOptions}
        customToolOptions={customToolOptions}
        onClose={() => setBulkIssueModalOpen(false)}
        onSubmit={async (input) => {
          await issueBulkMachineryToSupervisor(input);
        }}
      />

      <WorkingStatusModal
        record={workingModalRecord}
        onClose={() => setWorkingModalRecord(null)}
        onSave={async (input) => {
          await reportMachineryWorkingStatus(input);
        }}
      />

      <PoolConditionModal
        issue={poolModalIssue}
        onClose={() => setPoolModalIssue(null)}
        onSave={async ({ issueId, notWorkingQuantity, faultNotes }) => {
          await updateSupervisorBulkIssue(issueId, { notWorkingQuantity, faultNotes });
        }}
      />
    </div>
  );
}
