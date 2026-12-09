import type {
  CompanyProfile,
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

export const MACHINERY_TYPES: MachineryType[] = [
  'Tile Cutter Machine',
  'Grinder',
  'Spatak Machine',
  'Chemical Mixer Machine',
  'Other',
];

export const SPATAK_TILE_SIZES_MM: Exclude<SpatakSizeMm, ''>[] = ['600', '800', '1200', '1600'];

export const DEFAULT_CUSTOM_TOOLS: string[] = [
  'Laser Level',
  'Suction Cup Lifter',
  'Tile Vibrator Machine',
];

export const CONSUMABLE_DEFINITIONS: Array<{
  key: Exclude<MachineryConsumableKey, 'custom'>;
  label: string;
  unitLabel: string;
  issueField: keyof SupervisorMachineryIssue;
  usedField: keyof MachineryAllotment;
}> = [
  {
    key: 'spatak_blade',
    label: 'Spatak Machine Blade',
    unitLabel: 'Pcs',
    issueField: 'spatakBladesIssued',
    usedField: 'spatakBladesUsed',
  },
  {
    key: 'cutter_blade',
    label: 'Tile Cutter Blade',
    unitLabel: 'Pcs',
    issueField: 'cutterBladesIssued',
    usedField: 'cutterBladesUsed',
  },
  {
    key: 'cutter_carbon',
    label: 'Tile Cutter Carbon',
    unitLabel: 'Sets',
    issueField: 'cutterCarbonsIssued',
    usedField: 'cutterCarbonsUsed',
  },
  {
    key: 'mixer_rod',
    label: 'Chemical Mixer Rod',
    unitLabel: 'Nos',
    issueField: 'mixerRodsIssued',
    usedField: 'mixerRodsUsed',
  },
  {
    key: 'mixer_carbon',
    label: 'Chemical Mixer Carbon',
    unitLabel: 'Sets',
    issueField: 'mixerCarbonsIssued',
    usedField: 'mixerCarbonsUsed',
  },
  {
    key: 'grinder_blade',
    label: 'Grinder Blade',
    unitLabel: 'Pcs',
    issueField: 'grinderBladesIssued',
    usedField: 'grinderBladesUsed',
  },
  {
    key: 'grinder_carbon',
    label: 'Grinder Carbon',
    unitLabel: 'Sets',
    issueField: 'grinderCarbonsIssued',
    usedField: 'grinderCarbonsUsed',
  },
];

export const MACHINERY_CODE_PREFIX: Record<MachineryType, string> = {
  'Tile Cutter Machine': 'CUT',
  Grinder: 'GRD',
  'Spatak Machine': 'SPT',
  'Chemical Mixer Machine': 'MIX',
  Other: 'CTM',
};

export function generateMachineCode(
  machineType: MachineryType,
  existing: MachineryAllotment[]
): string {
  const prefix = `AVY-${MACHINERY_CODE_PREFIX[machineType] || 'MCH'}-`;
  let maxSeq = 0;
  for (const item of existing) {
    const match = item.machineCode.match(/(\d+)$/);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function generateSupervisorIssueCode(existing: SupervisorMachineryIssue[]): string {
  const prefix = 'AVY-SUP-ISS-';
  let maxSeq = 0;
  for (const item of existing) {
    const match = (item.issueCode || '').match(/(\d+)$/);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function resolveWorkingCondition(
  record: Pick<MachineryAllotment, 'workingCondition' | 'status'>
): MachineryWorkingCondition {
  if (record.workingCondition === 'not_working') return 'not_working';
  if (record.workingCondition === 'working') {
    return record.status === 'maintenance' ? 'not_working' : 'working';
  }
  return record.status === 'maintenance' ? 'not_working' : 'working';
}

export function resolveMachineryDisplayLabel(input: {
  machineType?: MachineryType;
  customToolName?: string;
  spatakTileSizeMm?: SpatakSizeMm;
  itemName?: string;
  machineName?: string;
}): string {
  const custom = (input.customToolName || '').trim();
  const base =
    input.machineType === 'Other' && custom
      ? custom
      : input.itemName?.trim() || input.machineType || input.machineName?.trim() || 'Machinery';
  if (input.machineType === 'Spatak Machine' && input.spatakTileSizeMm) {
    return base.includes(`${input.spatakTileSizeMm}`)
      ? base
      : `${base} (${input.spatakTileSizeMm} mm)`;
  }
  return base;
}

export function buildCustomToolOptions(params: {
  companyProfile?: Pick<CompanyProfile, 'customToolCatalog'> | null;
  stockItems?: MachineryStockItem[];
  supervisorIssues?: SupervisorMachineryIssue[];
  allotments?: MachineryAllotment[];
}): string[] {
  const seen = new Map<string, string>();
  const addName = (raw?: string) => {
    const clean = (raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  };
  for (const t of params.companyProfile?.customToolCatalog || []) addName(t);
  for (const s of params.stockItems || []) addName(s.customToolName);
  for (const iss of params.supervisorIssues || []) addName(iss.customToolName);
  for (const a of params.allotments || []) addName(a.customToolName);
  if (seen.size === 0) {
    for (const t of DEFAULT_CUSTOM_TOOLS) addName(t);
  }
  return Array.from(seen.values());
}

export function validateEmployeeOnlyAllotment(
  employeeId: string | undefined,
  employees: Employee[]
): { ok: true; employee: Employee } | { ok: false; error: string } {
  const cleanId = (employeeId || '').trim();
  if (!cleanId) {
    return { ok: false, error: 'Machinery must be allotted to a valid Employee.' };
  }
  const employee = employees.find((e) => e.id === cleanId);
  if (!employee) {
    return { ok: false, error: 'Selected employee was not found in Workforce.' };
  }
  if (employee.status !== 'active') {
    return {
      ok: false,
      error: `${employee.fullName} (${employee.empCode}) is inactive and cannot be allotted machinery.`,
    };
  }
  return { ok: true, employee };
}

export interface MachineryConsumableTotals {
  totalAllotments: number;
  activeAllottedCount: number;
  returnedCount: number;
  maintenanceCount: number;
  workingCount: number;
  notWorkingCount: number;
  spatakBladesUsed: number;
  cutterBladesUsed: number;
  mixerRodsUsed: number;
  mixerCarbonsUsed: number;
  cutterCarbonsUsed: number;
  grinderCarbonsUsed: number;
  grinderBladesUsed: number;
  totalConsumablesCount: number;
}

export function computeMachineryConsumableTotals(
  records: MachineryAllotment[]
): MachineryConsumableTotals {
  return records.reduce<MachineryConsumableTotals>(
    (acc, r) => {
      const qty = Math.max(1, Math.round(Number(r.quantity) || 1));
      acc.totalAllotments += 1;
      if (r.status === 'allotted') acc.activeAllottedCount += qty;
      else if (r.status === 'returned') acc.returnedCount += qty;
      else if (r.status === 'maintenance') acc.maintenanceCount += qty;

      if (r.status !== 'returned') {
        if (resolveWorkingCondition(r) === 'not_working') {
          acc.notWorkingCount += qty;
        } else {
          acc.workingCount += qty;
        }
      }

      const spatakB = Math.max(0, Number(r.spatakBladesUsed) || 0);
      const cutterB = Math.max(0, Number(r.cutterBladesUsed) || 0);
      const mixerR = Math.max(0, Number(r.mixerRodsUsed) || 0);
      const mixerC = Math.max(0, Number(r.mixerCarbonsUsed) || 0);
      const cutterC = Math.max(0, Number(r.cutterCarbonsUsed) || 0);
      const grinderC = Math.max(0, Number(r.grinderCarbonsUsed) || 0);
      const grinderB = Math.max(0, Number(r.grinderBladesUsed) || 0);

      acc.spatakBladesUsed += spatakB;
      acc.cutterBladesUsed += cutterB;
      acc.mixerRodsUsed += mixerR;
      acc.mixerCarbonsUsed += mixerC;
      acc.cutterCarbonsUsed += cutterC;
      acc.grinderCarbonsUsed += grinderC;
      acc.grinderBladesUsed += grinderB;
      acc.totalConsumablesCount +=
        spatakB + cutterB + mixerR + mixerC + cutterC + grinderC + grinderB;
      return acc;
    },
    {
      totalAllotments: 0,
      activeAllottedCount: 0,
      returnedCount: 0,
      maintenanceCount: 0,
      workingCount: 0,
      notWorkingCount: 0,
      spatakBladesUsed: 0,
      cutterBladesUsed: 0,
      mixerRodsUsed: 0,
      mixerCarbonsUsed: 0,
      cutterCarbonsUsed: 0,
      grinderCarbonsUsed: 0,
      grinderBladesUsed: 0,
      totalConsumablesCount: 0,
    }
  );
}

export interface IssueConditionSnapshot {
  quantityIssued: number;
  crewAllottedQty: number;
  crewWorkingQty: number;
  crewNotWorkingQty: number;
  effectiveNotWorkingQty: number;
  effectiveWorkingQty: number;
  availableInHandQty: number;
}

export function computeIssueConditionCounts(
  issue: SupervisorMachineryIssue,
  allotments: MachineryAllotment[]
): IssueConditionSnapshot {
  const issued = Math.max(0, Math.round(Number(issue.quantityIssued) || 0));
  if (issue.status === 'returned') {
    return {
      quantityIssued: issued,
      crewAllottedQty: 0,
      crewWorkingQty: 0,
      crewNotWorkingQty: 0,
      effectiveNotWorkingQty: 0,
      effectiveWorkingQty: 0,
      availableInHandQty: 0,
    };
  }
  const linked = allotments.filter(
    (a) => a.bulkIssueId === issue.id && a.status !== 'returned'
  );
  let crewAllottedQty = 0;
  let crewWorkingQty = 0;
  let crewNotWorkingQty = 0;
  for (const a of linked) {
    const qty = Math.max(1, Math.round(Number(a.quantity) || 1));
    crewAllottedQty += qty;
    if (resolveWorkingCondition(a) === 'not_working') {
      crewNotWorkingQty += qty;
    } else {
      crewWorkingQty += qty;
    }
  }
  const reportedPoolNotWorking = Math.max(0, Math.round(Number(issue.notWorkingQuantity) || 0));
  const effectiveNotWorkingQty = Math.min(
    issued,
    Math.max(reportedPoolNotWorking, crewNotWorkingQty)
  );
  const effectiveWorkingQty = Math.max(0, issued - effectiveNotWorkingQty);
  const unlinkedPoolNotWorking = Math.max(0, effectiveNotWorkingQty - crewNotWorkingQty);
  const availableInHandQty = Math.max(0, issued - crewAllottedQty - unlinkedPoolNotWorking);
  return {
    quantityIssued: issued,
    crewAllottedQty,
    crewWorkingQty,
    crewNotWorkingQty,
    effectiveNotWorkingQty,
    effectiveWorkingQty,
    availableInHandQty,
  };
}

function buildMachineBucketKey(input: {
  machineType: MachineryType;
  customToolName?: string;
  spatakTileSizeMm?: SpatakSizeMm;
}): string {
  const custom = input.machineType === 'Other' ? (input.customToolName || '').trim().toLowerCase() : '';
  const sz = input.machineType === 'Spatak Machine' ? (input.spatakTileSizeMm || '').trim() : '';
  return `m::${input.machineType}::${custom}::${sz}`;
}

export interface MachineryStockReportRow {
  key: string;
  stockId?: string;
  itemCategory: 'machine' | 'consumable' | 'custom_tool';
  itemName: string;
  specLabel: string;
  unitLabel: string;
  totalStockQty: number;
  issuedToTowersQty: number;
  allottedToWorkersQty: number;
  workingQty: number;
  notWorkingQty: number;
  availableInStoreQty: number;
  utilizedQty: number;
  isCustomTool: boolean;
}

export interface MachineryStockSummaryResult {
  machineRows: MachineryStockReportRow[];
  consumableRows: MachineryStockReportRow[];
  totalMachinesInStock: number;
  totalMachinesInTowers: number;
  totalMachinesWorking: number;
  totalMachinesNotWorking: number;
  totalMachinesAvailableInStore: number;
  totalConsumablesInStock: number;
  totalConsumablesIssued: number;
  totalConsumablesUsed: number;
}

export function buildMachineryStockSummary(params: {
  stockItems: MachineryStockItem[];
  supervisorIssues: SupervisorMachineryIssue[];
  allotments: MachineryAllotment[];
}): MachineryStockSummaryResult {
  const { stockItems, supervisorIssues, allotments } = params;

  const machineMap = new Map<string, MachineryStockReportRow>();
  const ensureMachineRow = (input: {
    machineType: MachineryType;
    customToolName?: string;
    spatakTileSizeMm?: SpatakSizeMm;
    fallbackName?: string;
    stockId?: string;
    unitLabel?: string;
  }): MachineryStockReportRow => {
    const key = buildMachineBucketKey(input);
    const existing = machineMap.get(key);
    if (existing) {
      if (input.stockId && !existing.stockId) existing.stockId = input.stockId;
      return existing;
    }
    const isCustom = input.machineType === 'Other' && Boolean((input.customToolName || '').trim());
    const itemName =
      input.fallbackName?.trim() ||
      resolveMachineryDisplayLabel({
        machineType: input.machineType,
        customToolName: input.customToolName,
        spatakTileSizeMm: input.spatakTileSizeMm,
      });
    const specLabel = isCustom
      ? 'Custom Tool'
      : input.machineType === 'Spatak Machine' && input.spatakTileSizeMm
        ? `${input.spatakTileSizeMm} mm Spatak`
        : input.machineType;
    const row: MachineryStockReportRow = {
      key,
      stockId: input.stockId,
      itemCategory: isCustom ? 'custom_tool' : 'machine',
      itemName,
      specLabel,
      unitLabel: input.unitLabel || 'Nos',
      totalStockQty: 0,
      issuedToTowersQty: 0,
      allottedToWorkersQty: 0,
      workingQty: 0,
      notWorkingQty: 0,
      availableInStoreQty: 0,
      utilizedQty: 0,
      isCustomTool: isCustom,
    };
    machineMap.set(key, row);
    return row;
  };

  // Seed store stock items
  const storeNonWorkingMap = new Map<string, number>();
  for (const s of stockItems) {
    if (s.itemCategory === 'consumable') continue;
    const mType: MachineryType =
      s.machineType || (s.itemCategory === 'custom_tool' ? 'Other' : 'Tile Cutter Machine');
    const row = ensureMachineRow({
      machineType: mType,
      customToolName: s.customToolName,
      spatakTileSizeMm: s.spatakTileSizeMm,
      fallbackName: s.itemName,
      stockId: s.id,
      unitLabel: s.unitLabel || 'Nos',
    });
    row.totalStockQty += Math.max(0, Math.round(Number(s.totalQuantity) || 0));
    const storeFaults = Math.max(0, Math.round(Number(s.notWorkingQuantity) || 0));
    storeNonWorkingMap.set(row.key, (storeNonWorkingMap.get(row.key) || 0) + storeFaults);
  }

  // Add Supervisor bulk issues (tower-issued quantities)
  for (const issue of supervisorIssues) {
    if (issue.status !== 'active') continue;
    const row = ensureMachineRow({
      machineType: issue.machineType,
      customToolName: issue.customToolName,
      spatakTileSizeMm: issue.spatakTileSizeMm,
      fallbackName: issue.machineType === 'Other' ? issue.customToolName || issue.machineName : issue.machineType,
    });
    const counts = computeIssueConditionCounts(issue, allotments);
    row.issuedToTowersQty += counts.quantityIssued;
    row.allottedToWorkersQty += counts.crewAllottedQty;
    row.workingQty += counts.effectiveWorkingQty;
    row.notWorkingQty += counts.effectiveNotWorkingQty;
  }

  // Add direct worker allotments NOT linked to a supervisor bulkIssueId
  for (const a of allotments) {
    if (a.status === 'returned') continue;
    const row = ensureMachineRow({
      machineType: a.machineType,
      customToolName: a.customToolName,
      spatakTileSizeMm: a.spatakTileSizeMm,
      fallbackName: a.machineType === 'Other' ? a.customToolName || a.machineName : a.machineType,
    });
    if (a.bulkIssueId && supervisorIssues.some((iss) => iss.id === a.bulkIssueId && iss.status === 'active')) {
      continue;
    }
    const qty = Math.max(1, Math.round(Number(a.quantity) || 1));
    row.issuedToTowersQty += qty;
    row.allottedToWorkersQty += qty;
    if (resolveWorkingCondition(a) === 'not_working') {
      row.notWorkingQty += qty;
    } else {
      row.workingQty += qty;
    }
  }

  // Reconcile store-level working/not-working/available balance
  const machineRows = Array.from(machineMap.values()).map((row) => {
    const storeNotWorking = storeNonWorkingMap.get(row.key) || 0;
    const effectiveTotal = Math.max(row.totalStockQty, row.issuedToTowersQty + storeNotWorking);
    const remainingInStore = Math.max(0, row.totalStockQty - row.issuedToTowersQty);
    const storeWorking = Math.max(0, remainingInStore - storeNotWorking);
    return {
      ...row,
      totalStockQty: effectiveTotal,
      workingQty: row.workingQty + storeWorking,
      notWorkingQty: row.notWorkingQty + storeNotWorking,
      availableInStoreQty: Math.max(0, row.totalStockQty - row.issuedToTowersQty - storeNotWorking),
    };
  });

  // Consumable Stock Rows
  const consumableRows: MachineryStockReportRow[] = CONSUMABLE_DEFINITIONS.map((def) => {
    const matchingStock = stockItems.filter(
      (s) => s.itemCategory === 'consumable' && s.consumableKey === def.key
    );
    const totalStockQty = matchingStock.reduce(
      (sum, s) => sum + Math.max(0, Math.round(Number(s.totalQuantity) || 0)),
      0
    );
    const issuedToTowersQty = supervisorIssues
      .filter((iss) => iss.status === 'active')
      .reduce((sum, iss) => sum + Math.max(0, Math.round(Number(iss[def.issueField]) || 0)), 0);
    const utilizedQty = allotments.reduce(
      (sum, a) => sum + Math.max(0, Math.round(Number(a[def.usedField]) || 0)),
      0
    );
    const effectiveTotal = Math.max(totalStockQty, issuedToTowersQty, utilizedQty);
    const committedQty = Math.max(issuedToTowersQty, utilizedQty);
    return {
      key: `c::${def.key}`,
      stockId: matchingStock[0]?.id,
      itemCategory: 'consumable',
      itemName: def.label,
      specLabel: 'Consumable / Spare',
      unitLabel: matchingStock[0]?.unitLabel || def.unitLabel,
      totalStockQty: effectiveTotal,
      issuedToTowersQty,
      allottedToWorkersQty: utilizedQty,
      workingQty: Math.max(0, effectiveTotal - utilizedQty),
      notWorkingQty: 0,
      availableInStoreQty: Math.max(0, totalStockQty - committedQty),
      utilizedQty,
      isCustomTool: false,
    };
  });

  // Also include any custom consumables in stockItems
  const customConsumables = stockItems.filter(
    (s) => s.itemCategory === 'consumable' && s.consumableKey === 'custom'
  );
  for (const cs of customConsumables) {
    const qty = Math.max(0, Math.round(Number(cs.totalQuantity) || 0));
    const issued = supervisorIssues
      .filter(
        (iss) =>
          iss.status === 'active' &&
          (iss.customConsumableName || '').trim().toLowerCase() === cs.itemName.trim().toLowerCase()
      )
      .reduce((sum, iss) => sum + Math.max(0, Number(iss.customConsumableIssued) || 0), 0);
    consumableRows.push({
      key: `c::custom::${cs.id}`,
      stockId: cs.id,
      itemCategory: 'consumable',
      itemName: cs.itemName,
      specLabel: 'Custom Consumable',
      unitLabel: cs.unitLabel || 'Pcs',
      totalStockQty: Math.max(qty, issued),
      issuedToTowersQty: issued,
      allottedToWorkersQty: 0,
      workingQty: Math.max(0, qty - issued),
      notWorkingQty: 0,
      availableInStoreQty: Math.max(0, qty - issued),
      utilizedQty: 0,
      isCustomTool: true,
    });
  }

  return {
    machineRows,
    consumableRows,
    totalMachinesInStock: machineRows.reduce((s, r) => s + r.totalStockQty, 0),
    totalMachinesInTowers: machineRows.reduce((s, r) => s + r.issuedToTowersQty, 0),
    totalMachinesWorking: machineRows.reduce((s, r) => s + r.workingQty, 0),
    totalMachinesNotWorking: machineRows.reduce((s, r) => s + r.notWorkingQty, 0),
    totalMachinesAvailableInStore: machineRows.reduce((s, r) => s + r.availableInStoreQty, 0),
    totalConsumablesInStock: consumableRows.reduce((s, r) => s + r.totalStockQty, 0),
    totalConsumablesIssued: consumableRows.reduce((s, r) => s + r.issuedToTowersQty, 0),
    totalConsumablesUsed: consumableRows.reduce((s, r) => s + r.utilizedQty, 0),
  };
}

export interface TowerMachinerySummaryRow {
  towerId: string;
  towerName: string;
  projectId: string;
  projectName: string;
  totalAllottedToTower: number;
  workingCount: number;
  notWorkingCount: number;
  allottedToWorkersCount: number;
  inSupervisorHandCount: number;
  returnedCount: number;
  totalBladesCarbonsIssued: number;
  totalBladesCarbonsUsed: number;
  supervisorNames: string[];
  machineBreakdown: Array<{
    label: string;
    total: number;
    working: number;
    notWorking: number;
  }>;
}

export function buildTowerMachinerySummary(params: {
  projects: Project[];
  towers: Tower[];
  supervisorIssues: SupervisorMachineryIssue[];
  allotments: MachineryAllotment[];
}): TowerMachinerySummaryRow[] {
  const { projects, towers, supervisorIssues, allotments } = params;
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const towerMap = new Map(towers.map((t) => [t.id, t]));
  const resultMap = new Map<string, TowerMachinerySummaryRow>();

  const ensureTowerRow = (projectId: string, projectName: string, towerId: string, towerName: string) => {
    const key = `${projectId}::${towerId || 'general'}`;
    const existing = resultMap.get(key);
    if (existing) return existing;
    const row: TowerMachinerySummaryRow = {
      towerId: towerId || 'general',
      towerName: towerName || 'General Site Store',
      projectId,
      projectName,
      totalAllottedToTower: 0,
      workingCount: 0,
      notWorkingCount: 0,
      allottedToWorkersCount: 0,
      inSupervisorHandCount: 0,
      returnedCount: 0,
      totalBladesCarbonsIssued: 0,
      totalBladesCarbonsUsed: 0,
      supervisorNames: [],
      machineBreakdown: [],
    };
    resultMap.set(key, row);
    return row;
  };

  for (const t of towers) {
    const proj = projectMap.get(t.projectId);
    ensureTowerRow(t.projectId, proj?.name || 'Project', t.id, t.name);
  }

  const addBreakdown = (
    row: TowerMachinerySummaryRow,
    label: string,
    total: number,
    working: number,
    notWorking: number
  ) => {
    const found = row.machineBreakdown.find((b) => b.label === label);
    if (found) {
      found.total += total;
      found.working += working;
      found.notWorking += notWorking;
    } else {
      row.machineBreakdown.push({ label, total, working, notWorking });
    }
  };

  for (const iss of supervisorIssues) {
    const projName = projectMap.get(iss.projectId)?.name || iss.projectName || 'Project';
    const twrName = towerMap.get(iss.towerId)?.name || iss.towerName || 'General Site';
    const row = ensureTowerRow(iss.projectId, projName, iss.towerId, twrName);
    if (iss.supervisorName && !row.supervisorNames.includes(iss.supervisorName)) {
      row.supervisorNames.push(iss.supervisorName);
    }
    const partsIssued =
      (iss.spatakBladesIssued || 0) +
      (iss.cutterBladesIssued || 0) +
      (iss.mixerRodsIssued || 0) +
      (iss.mixerCarbonsIssued || 0) +
      (iss.cutterCarbonsIssued || 0) +
      (iss.grinderCarbonsIssued || 0) +
      (iss.grinderBladesIssued || 0);
    row.totalBladesCarbonsIssued += partsIssued;

    if (iss.status === 'returned') {
      row.returnedCount += Math.max(0, Number(iss.quantityIssued) || 0);
      continue;
    }
    const counts = computeIssueConditionCounts(iss, allotments);
    row.totalAllottedToTower += counts.quantityIssued;
    row.workingCount += counts.effectiveWorkingQty;
    row.notWorkingCount += counts.effectiveNotWorkingQty;
    row.allottedToWorkersCount += counts.crewAllottedQty;
    row.inSupervisorHandCount += counts.availableInHandQty;

    const label = resolveMachineryDisplayLabel({
      machineType: iss.machineType,
      customToolName: iss.customToolName,
      spatakTileSizeMm: iss.spatakTileSizeMm,
      machineName: iss.machineName,
    });
    addBreakdown(row, label, counts.quantityIssued, counts.effectiveWorkingQty, counts.effectiveNotWorkingQty);
  }

  for (const a of allotments) {
    const projName = projectMap.get(a.projectId)?.name || a.projectName || 'Project';
    const twrName = (a.towerId && towerMap.get(a.towerId)?.name) || a.towerName || 'General Site Store';
    const row = ensureTowerRow(a.projectId, projName, a.towerId || 'general', twrName);
    if (a.supervisorName && !row.supervisorNames.includes(a.supervisorName)) {
      row.supervisorNames.push(a.supervisorName);
    }
    const partsUsed =
      (a.spatakBladesUsed || 0) +
      (a.cutterBladesUsed || 0) +
      (a.mixerRodsUsed || 0) +
      (a.mixerCarbonsUsed || 0) +
      (a.cutterCarbonsUsed || 0) +
      (a.grinderCarbonsUsed || 0) +
      (a.grinderBladesUsed || 0);
    row.totalBladesCarbonsUsed += partsUsed;

    const isLinkedToActiveIssue = Boolean(
      a.bulkIssueId &&
        supervisorIssues.some((iss) => iss.id === a.bulkIssueId && iss.status === 'active')
    );
    if (isLinkedToActiveIssue) {
      continue;
    }

    const qty = Math.max(1, Math.round(Number(a.quantity) || 1));
    if (a.status === 'returned') {
      row.returnedCount += qty;
      continue;
    }
    const cond = resolveWorkingCondition(a);
    row.totalAllottedToTower += qty;
    row.allottedToWorkersCount += qty;
    if (cond === 'not_working') row.notWorkingCount += qty;
    else row.workingCount += qty;

    const label = resolveMachineryDisplayLabel({
      machineType: a.machineType,
      customToolName: a.customToolName,
      spatakTileSizeMm: a.spatakTileSizeMm,
      machineName: a.machineName,
    });
    addBreakdown(row, label, qty, cond === 'working' ? qty : 0, cond === 'not_working' ? qty : 0);
  }

  return Array.from(resultMap.values()).sort(
    (a, b) =>
      b.totalAllottedToTower - a.totalAllottedToTower ||
      a.projectName.localeCompare(b.projectName) ||
      a.towerName.localeCompare(b.towerName)
  );
}

export interface SupervisorSiteMachineryGroup {
  key: string;
  projectId: string;
  projectName: string;
  towerId: string;
  towerName: string;
  supervisorId: string;
  supervisorEmpCode: string;
  supervisorName: string;
  supervisorPhone: string;
  totalMachinesHeld: number;
  workingMachines: number;
  notWorkingMachines: number;
  allottedToWorkersCount: number;
  availableToAllotCount: number;
  consumablesIssued: {
    spatakBlades: number;
    cutterBlades: number;
    mixerRods: number;
    mixerCarbons: number;
    cutterCarbons: number;
    grinderCarbons: number;
    grinderBlades: number;
  };
  consumablesUsed: {
    spatakBlades: number;
    cutterBlades: number;
    mixerRods: number;
    mixerCarbons: number;
    cutterCarbons: number;
    grinderCarbons: number;
    grinderBlades: number;
  };
  issues: Array<SupervisorMachineryIssue & { counts: IssueConditionSnapshot }>;
  allotments: MachineryAllotment[];
}

export function buildSupervisorSiteMachineryList(params: {
  projects: Project[];
  towers: Tower[];
  employees: Employee[];
  supervisorIssues: SupervisorMachineryIssue[];
  allotments: MachineryAllotment[];
}): SupervisorSiteMachineryGroup[] {
  const { projects, towers, employees, supervisorIssues, allotments } = params;
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const towerMap = new Map(towers.map((t) => [t.id, t]));
  const empMap = new Map(employees.map((e) => [e.id, e]));

  const groups = new Map<string, SupervisorSiteMachineryGroup>();

  const getOrCreateGroup = (opts: {
    projectId: string;
    projectName: string;
    towerId: string;
    towerName: string;
    supervisorId: string;
    supervisorEmpCode?: string;
    supervisorName?: string;
  }): SupervisorSiteMachineryGroup => {
    const supEmp = empMap.get(opts.supervisorId);
    const twr = towerMap.get(opts.towerId);
    const proj = projectMap.get(opts.projectId);
    const supId = opts.supervisorId || 'direct_site';
    const key = `${opts.projectId}::${opts.towerId || 'general'}::${supId}`;
    const existing = groups.get(key);
    if (existing) return existing;

    const group: SupervisorSiteMachineryGroup = {
      key,
      projectId: opts.projectId,
      projectName: proj?.name || opts.projectName || 'Project',
      towerId: opts.towerId || 'general',
      towerName: twr?.name || opts.towerName || 'General Site',
      supervisorId: supId,
      supervisorEmpCode: supEmp?.empCode || opts.supervisorEmpCode || (supId === 'direct_site' ? 'SITE' : 'SUP'),
      supervisorName:
        supEmp?.fullName ||
        opts.supervisorName ||
        twr?.supervisorName ||
        'Site Supervisor / Store',
      supervisorPhone: supEmp?.phone || twr?.supervisorPhone || '',
      totalMachinesHeld: 0,
      workingMachines: 0,
      notWorkingMachines: 0,
      allottedToWorkersCount: 0,
      availableToAllotCount: 0,
      consumablesIssued: {
        spatakBlades: 0,
        cutterBlades: 0,
        mixerRods: 0,
        mixerCarbons: 0,
        cutterCarbons: 0,
        grinderCarbons: 0,
        grinderBlades: 0,
      },
      consumablesUsed: {
        spatakBlades: 0,
        cutterBlades: 0,
        mixerRods: 0,
        mixerCarbons: 0,
        cutterCarbons: 0,
        grinderCarbons: 0,
        grinderBlades: 0,
      },
      issues: [],
      allotments: [],
    };
    groups.set(key, group);
    return group;
  };

  for (const iss of supervisorIssues) {
    const g = getOrCreateGroup({
      projectId: iss.projectId,
      projectName: iss.projectName,
      towerId: iss.towerId,
      towerName: iss.towerName,
      supervisorId: iss.supervisorId,
      supervisorEmpCode: iss.supervisorEmpCode,
      supervisorName: iss.supervisorName,
    });
    const counts = computeIssueConditionCounts(iss, allotments);
    g.issues.push({ ...iss, counts });
    if (iss.status === 'active') {
      g.totalMachinesHeld += counts.quantityIssued;
      g.workingMachines += counts.effectiveWorkingQty;
      g.notWorkingMachines += counts.effectiveNotWorkingQty;
      g.allottedToWorkersCount += counts.crewAllottedQty;
      g.availableToAllotCount += counts.availableInHandQty;
      g.consumablesIssued.spatakBlades += Math.max(0, Number(iss.spatakBladesIssued) || 0);
      g.consumablesIssued.cutterBlades += Math.max(0, Number(iss.cutterBladesIssued) || 0);
      g.consumablesIssued.mixerRods += Math.max(0, Number(iss.mixerRodsIssued) || 0);
      g.consumablesIssued.mixerCarbons += Math.max(0, Number(iss.mixerCarbonsIssued) || 0);
      g.consumablesIssued.cutterCarbons += Math.max(0, Number(iss.cutterCarbonsIssued) || 0);
      g.consumablesIssued.grinderCarbons += Math.max(0, Number(iss.grinderCarbonsIssued) || 0);
      g.consumablesIssued.grinderBlades += Math.max(0, Number(iss.grinderBladesIssued) || 0);
    }
  }

  for (const a of allotments) {
    const linkedIssue = a.bulkIssueId
      ? supervisorIssues.find((iss) => iss.id === a.bulkIssueId)
      : undefined;
    const towerSupervisorMatch = employees.find(
      (e) =>
        e.role === 'Supervisor' &&
        a.towerId &&
        (e.assignedTowerIds?.includes(a.towerId) || e.currentTowerId === a.towerId)
    );
    const supId =
      linkedIssue?.supervisorId || a.supervisorId || towerSupervisorMatch?.id || 'direct_site';
    const supName =
      linkedIssue?.supervisorName || a.supervisorName || towerSupervisorMatch?.fullName;
    const g = getOrCreateGroup({
      projectId: a.projectId,
      projectName: a.projectName,
      towerId: a.towerId || 'general',
      towerName: a.towerName || 'General Site',
      supervisorId: supId,
      supervisorEmpCode: linkedIssue?.supervisorEmpCode || towerSupervisorMatch?.empCode,
      supervisorName: supName,
    });
    g.allotments.push(a);

    g.consumablesUsed.spatakBlades += Math.max(0, Number(a.spatakBladesUsed) || 0);
    g.consumablesUsed.cutterBlades += Math.max(0, Number(a.cutterBladesUsed) || 0);
    g.consumablesUsed.mixerRods += Math.max(0, Number(a.mixerRodsUsed) || 0);
    g.consumablesUsed.mixerCarbons += Math.max(0, Number(a.mixerCarbonsUsed) || 0);
    g.consumablesUsed.cutterCarbons += Math.max(0, Number(a.cutterCarbonsUsed) || 0);
    g.consumablesUsed.grinderCarbons += Math.max(0, Number(a.grinderCarbonsUsed) || 0);
    g.consumablesUsed.grinderBlades += Math.max(0, Number(a.grinderBladesUsed) || 0);

    if (!linkedIssue || linkedIssue.status !== 'active') {
      if (a.status !== 'returned') {
        const qty = Math.max(1, Math.round(Number(a.quantity) || 1));
        g.totalMachinesHeld += qty;
        g.allottedToWorkersCount += qty;
        if (resolveWorkingCondition(a) === 'not_working') {
          g.notWorkingMachines += qty;
        } else {
          g.workingMachines += qty;
        }
      }
    }
  }

  return Array.from(groups.values()).sort(
    (a, b) =>
      a.projectName.localeCompare(b.projectName) ||
      a.towerName.localeCompare(b.towerName) ||
      a.supervisorName.localeCompare(b.supervisorName)
  );
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildMachineryUsageCsv(records: MachineryAllotment[]): string {
  const headers = [
    'Machine Code',
    'Machine Type',
    'Custom Tool Name',
    'Machine Name / Model',
    'Spatak Tile Size (mm)',
    'Qty',
    'Working Condition',
    'Fault Reason',
    'Status',
    'Emp Code',
    'Employee Name',
    'Employee Role',
    'Supervisor',
    'Project',
    'Tower',
    'Floor / Flat Location',
    'Allotted Date',
    'Returned Date',
    'Spatak Machine Blades Used',
    'Cutter Machine Blades Used',
    'Mixer Machine Mixer Rods Used',
    'Mixer Machine Carbons Used',
    'Cutter Machine Carbons Used',
    'Grinder Carbons Used',
    'Grinder Blades Used',
    'Total Consumables Used',
    'Notes',
  ];

  const rows = records.map((r) => {
    const totalUsed =
      (r.spatakBladesUsed || 0) +
      (r.cutterBladesUsed || 0) +
      (r.mixerRodsUsed || 0) +
      (r.mixerCarbonsUsed || 0) +
      (r.cutterCarbonsUsed || 0) +
      (r.grinderCarbonsUsed || 0) +
      (r.grinderBladesUsed || 0);
    const location = [r.floorLabel, r.flatNumber ? `Flat ${r.flatNumber}` : '']
      .filter(Boolean)
      .join(' · ');
    return [
      r.machineCode,
      r.machineType,
      r.customToolName || '',
      r.machineName,
      r.spatakTileSizeMm ? `${r.spatakTileSizeMm} mm` : '',
      r.quantity || 1,
      resolveWorkingCondition(r) === 'not_working' ? 'NOT WORKING' : 'WORKING',
      r.faultReason || '',
      r.status.toUpperCase(),
      r.empCode,
      r.employeeName,
      r.employeeRole,
      r.supervisorName || '',
      r.projectName,
      r.towerName || '',
      location,
      r.allottedDate,
      r.returnedDate || '',
      r.spatakBladesUsed || 0,
      r.cutterBladesUsed || 0,
      r.mixerRodsUsed || 0,
      r.mixerCarbonsUsed || 0,
      r.cutterCarbonsUsed || 0,
      r.grinderCarbonsUsed || 0,
      r.grinderBladesUsed || 0,
      totalUsed,
      r.notes || '',
    ];
  });

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function buildMachineryStockReportCsv(summary: MachineryStockSummaryResult): string {
  const headers = [
    'Category',
    'Item / Machine Name',
    'Spec / Type',
    'Unit',
    'Total Stock Qty',
    'Issued to Towers / Supervisors',
    'Allotted to Workers',
    'Working Qty',
    'Not Working Qty',
    'Available in Store / Utilized',
  ];

  const rows = [...summary.machineRows, ...summary.consumableRows].map((r) => [
    r.itemCategory === 'consumable'
      ? 'Consumable'
      : r.isCustomTool
        ? 'Custom Tool'
        : 'Machinery',
    r.itemName,
    r.specLabel,
    r.unitLabel,
    r.totalStockQty,
    r.issuedToTowersQty,
    r.allottedToWorkersQty,
    r.workingQty,
    r.notWorkingQty,
    r.itemCategory === 'consumable'
      ? `${r.availableInStoreQty} avail / ${r.utilizedQty} used`
      : r.availableInStoreQty,
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function buildSiteWiseSupervisorMachineryCsv(
  groups: SupervisorSiteMachineryGroup[]
): string {
  const headers = [
    'Project',
    'Tower',
    'Supervisor Code',
    'Supervisor Name',
    'Machines Held',
    'Working',
    'Not Working',
    'Allotted to Crew',
    'Available in Supervisor Hand',
    'Spatak Blades (Issued / Used / Bal)',
    'Cutter Blades (Issued / Used / Bal)',
    'Mixer Rods (Issued / Used / Bal)',
    'Mixer Carbons (Issued / Used / Bal)',
    'Cutter Carbons (Issued / Used / Bal)',
    'Grinder Carbons (Issued / Used / Bal)',
    'Grinder Blades (Issued / Used / Bal)',
    'Crew Allotments & Locations',
  ];

  const fmtPart = (iss: number, used: number) => `${iss} / ${used} / ${Math.max(0, iss - used)}`;

  const rows = groups.map((g) => {
    const crewLocations = g.allotments
      .map((a) => {
        const cond = resolveWorkingCondition(a) === 'not_working' ? 'NOT WORKING' : 'WORKING';
        const loc = [a.floorLabel, a.flatNumber ? `Flat ${a.flatNumber}` : ''].filter(Boolean).join(' ');
        return `${a.machineCode} (${resolveMachineryDisplayLabel(a)}) -> ${a.employeeName}${loc ? ` @ ${loc}` : ''} [${a.status.toUpperCase()} / ${cond}]`;
      })
      .join(' | ');
    return [
      g.projectName,
      g.towerName,
      g.supervisorEmpCode,
      g.supervisorName,
      g.totalMachinesHeld,
      g.workingMachines,
      g.notWorkingMachines,
      g.allottedToWorkersCount,
      g.availableToAllotCount,
      fmtPart(g.consumablesIssued.spatakBlades, g.consumablesUsed.spatakBlades),
      fmtPart(g.consumablesIssued.cutterBlades, g.consumablesUsed.cutterBlades),
      fmtPart(g.consumablesIssued.mixerRods, g.consumablesUsed.mixerRods),
      fmtPart(g.consumablesIssued.mixerCarbons, g.consumablesUsed.mixerCarbons),
      fmtPart(g.consumablesIssued.cutterCarbons, g.consumablesUsed.cutterCarbons),
      fmtPart(g.consumablesIssued.grinderCarbons, g.consumablesUsed.grinderCarbons),
      fmtPart(g.consumablesIssued.grinderBlades, g.consumablesUsed.grinderBlades),
      crewLocations,
    ];
  });

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
