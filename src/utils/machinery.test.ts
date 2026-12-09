import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomToolOptions,
  buildMachineryStockReportCsv,
  buildMachineryStockSummary,
  buildMachineryUsageCsv,
  buildSiteWiseSupervisorMachineryCsv,
  buildSupervisorSiteMachineryList,
  buildTowerMachinerySummary,
  computeIssueConditionCounts,
  computeMachineryConsumableTotals,
  generateMachineCode,
  generateSupervisorIssueCode,
  resolveMachineryDisplayLabel,
  resolveWorkingCondition,
  validateEmployeeOnlyAllotment,
} from './machinery.ts';
import type {
  Employee,
  MachineryAllotment,
  MachineryStockItem,
  Project,
  SupervisorMachineryIssue,
  Tower,
} from '../types/avy.ts';

const activeEmp: Employee = {
  id: 'e1',
  ownerId: 'o1',
  empCode: 'AVY-MSN-001',
  fullName: 'Suresh Verma',
  role: 'Mason',
  phone: '9876543210',
  joiningDate: '2026-01-01',
  dailyRate: 900,
  overtimeRate: 112.5,
  foodAllowanceDaily: 150,
  aadharRef: '1111',
  emergencyContact: '9999999999',
  status: 'active',
  notes: '',
  createdAt: '',
  updatedAt: '',
};

const supervisorEmp: Employee = {
  ...activeEmp,
  id: 'sup1',
  empCode: 'AVY-SUP-005',
  fullName: 'Prakash Reddy',
  role: 'Supervisor',
  assignedTowerIds: ['t1'],
  currentProjectId: 'p1',
  currentTowerId: 't1',
};

const inactiveEmp: Employee = { ...activeEmp, id: 'e2', empCode: 'AVY-MSN-002', status: 'inactive' };

const project1: Project = {
  id: 'p1',
  ownerId: 'o1',
  name: 'Skyline Heights',
  location: 'Hyderabad',
  clientName: 'Skyline',
  status: 'active',
  createdAt: '',
  updatedAt: '',
};

const tower1: Tower = {
  id: 't1',
  ownerId: 'o1',
  projectId: 'p1',
  name: 'Tower A',
  totalFloors: 10,
  unitsPerFloor: 4,
  supervisorName: 'Prakash Reddy',
  supervisorPhone: '9876543210',
  createdAt: '',
  updatedAt: '',
};

test('enforces employee-only machinery allotment and active status', () => {
  assert.equal(validateEmployeeOnlyAllotment('', [activeEmp]).ok, false);
  assert.equal(validateEmployeeOnlyAllotment('missing', [activeEmp]).ok, false);
  assert.equal(validateEmployeeOnlyAllotment('e2', [activeEmp, inactiveEmp]).ok, false);
  const ok = validateEmployeeOnlyAllotment('e1', [activeEmp, inactiveEmp]);
  assert.equal(ok.ok, true);
});

test('generates machine code, aggregates consumables utilization, and exports CSV', () => {
  const sample: MachineryAllotment[] = [
    {
      id: 'm1',
      ownerId: 'o1',
      machineCode: 'AVY-SPT-001',
      machineType: 'Spatak Machine',
      machineName: 'Rubi Spatak 1200mm',
      spatakTileSizeMm: '1200',
      quantity: 1,
      employeeId: 'e1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Suresh Verma',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      towerId: 't1',
      towerName: 'Tower A',
      floorLabel: 'Floor 2',
      flatNumber: '201',
      allottedDate: '2026-12-05',
      status: 'allotted',
      workingCondition: 'working',
      spatakBladesUsed: 3,
      cutterBladesUsed: 0,
      mixerRodsUsed: 0,
      mixerCarbonsUsed: 0,
      cutterCarbonsUsed: 2,
      grinderCarbonsUsed: 0,
      grinderBladesUsed: 0,
      notes: '1200mm slab cutting',
      createdAt: '',
      updatedAt: '',
    },
  ];
  assert.equal(generateMachineCode('Spatak Machine', sample), 'AVY-SPT-002');
  const totals = computeMachineryConsumableTotals(sample);
  assert.equal(totals.activeAllottedCount, 1);
  assert.equal(totals.workingCount, 1);
  assert.equal(totals.notWorkingCount, 0);
  assert.equal(totals.spatakBladesUsed, 3);
  assert.equal(totals.cutterCarbonsUsed, 2);
  assert.equal(totals.totalConsumablesCount, 5);
  const csv = buildMachineryUsageCsv(sample);
  assert.match(csv, /AVY-SPT-001/);
  assert.match(csv, /1200 mm/);
  assert.match(csv, /Suresh Verma/);
  assert.match(csv, /WORKING/);
});

test('reconciles stock report, bulk supervisor issue, custom tools, tower working vs non-working counts, and site-wise CSV', () => {
  const stockItems: MachineryStockItem[] = [
    {
      id: 'stk_cut',
      ownerId: 'o1',
      itemCategory: 'machine',
      machineType: 'Tile Cutter Machine',
      itemName: 'Tile Cutter Machine',
      unitLabel: 'Nos',
      totalQuantity: 10,
      workingQuantity: 10,
      notWorkingQuantity: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'stk_laser',
      ownerId: 'o1',
      itemCategory: 'custom_tool',
      machineType: 'Other',
      customToolName: 'Laser Level',
      itemName: 'Laser Level',
      unitLabel: 'Nos',
      totalQuantity: 4,
      workingQuantity: 4,
      notWorkingQuantity: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'stk_cb',
      ownerId: 'o1',
      itemCategory: 'consumable',
      consumableKey: 'cutter_blade',
      itemName: 'Tile Cutter Blade',
      unitLabel: 'Pcs',
      totalQuantity: 50,
      workingQuantity: 50,
      notWorkingQuantity: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const issues: SupervisorMachineryIssue[] = [
    {
      id: 'iss_1',
      ownerId: 'o1',
      issueCode: 'AVY-SUP-ISS-001',
      projectId: 'p1',
      projectName: 'Skyline Heights',
      towerId: 't1',
      towerName: 'Tower A',
      supervisorId: 'sup1',
      supervisorEmpCode: 'AVY-SUP-005',
      supervisorName: 'Prakash Reddy',
      machineType: 'Tile Cutter Machine',
      machineName: 'Bosch GDC 140',
      quantityIssued: 4,
      notWorkingQuantity: 1,
      spatakBladesIssued: 0,
      cutterBladesIssued: 20,
      mixerRodsIssued: 0,
      mixerCarbonsIssued: 0,
      cutterCarbonsIssued: 10,
      grinderCarbonsIssued: 0,
      grinderBladesIssued: 0,
      issuedDate: '2026-12-06',
      status: 'active',
      notes: 'Bulk batch for Tower A',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'iss_2',
      ownerId: 'o1',
      issueCode: 'AVY-SUP-ISS-002',
      projectId: 'p1',
      projectName: 'Skyline Heights',
      towerId: 't1',
      towerName: 'Tower A',
      supervisorId: 'sup1',
      supervisorEmpCode: 'AVY-SUP-005',
      supervisorName: 'Prakash Reddy',
      machineType: 'Other',
      customToolName: 'Laser Level',
      machineName: 'Bosch GLL 3-80 Laser Level',
      quantityIssued: 2,
      notWorkingQuantity: 0,
      spatakBladesIssued: 0,
      cutterBladesIssued: 0,
      mixerRodsIssued: 0,
      mixerCarbonsIssued: 0,
      cutterCarbonsIssued: 0,
      grinderCarbonsIssued: 0,
      grinderBladesIssued: 0,
      issuedDate: '2026-12-06',
      status: 'active',
      notes: 'Custom level tool',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const allotments: MachineryAllotment[] = [
    {
      id: 'm_linked_1',
      ownerId: 'o1',
      machineCode: 'AVY-CUT-001',
      machineType: 'Tile Cutter Machine',
      machineName: 'Bosch GDC 140 #1',
      quantity: 1,
      employeeId: 'e1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Suresh Verma',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline Heights',
      towerId: 't1',
      towerName: 'Tower A',
      floorLabel: 'Floor 3',
      flatNumber: '302',
      supervisorId: 'sup1',
      supervisorName: 'Prakash Reddy',
      bulkIssueId: 'iss_1',
      allottedDate: '2026-12-07',
      status: 'maintenance',
      workingCondition: 'not_working',
      faultReason: 'Armature motor sparks',
      spatakBladesUsed: 0,
      cutterBladesUsed: 5,
      mixerRodsUsed: 0,
      mixerCarbonsUsed: 0,
      cutterCarbonsUsed: 2,
      grinderCarbonsUsed: 0,
      grinderBladesUsed: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'm_linked_2',
      ownerId: 'o1',
      machineCode: 'AVY-CTM-002',
      machineType: 'Other',
      customToolName: 'Laser Level',
      machineName: 'Bosch GLL 3-80 #1',
      quantity: 1,
      employeeId: 'e1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Suresh Verma',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline Heights',
      towerId: 't1',
      towerName: 'Tower A',
      floorLabel: 'Floor 3',
      flatNumber: '302',
      supervisorId: 'sup1',
      supervisorName: 'Prakash Reddy',
      bulkIssueId: 'iss_2',
      allottedDate: '2026-12-07',
      status: 'allotted',
      workingCondition: 'working',
      spatakBladesUsed: 0,
      cutterBladesUsed: 0,
      mixerRodsUsed: 0,
      mixerCarbonsUsed: 0,
      cutterCarbonsUsed: 0,
      grinderCarbonsUsed: 0,
      grinderBladesUsed: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  assert.equal(generateSupervisorIssueCode(issues), 'AVY-SUP-ISS-003');
  assert.equal(resolveWorkingCondition(allotments[0]), 'not_working');
  assert.equal(
    resolveMachineryDisplayLabel({ machineType: 'Other', customToolName: 'Laser Level' }),
    'Laser Level'
  );

  const customOpts = buildCustomToolOptions({
    companyProfile: { customToolCatalog: ['Core Drill'] },
    stockItems,
    supervisorIssues: issues,
    allotments,
  });
  assert.deepEqual(customOpts, ['Core Drill', 'Laser Level']);

  // Linked allotment condition counts
  const iss1Counts = computeIssueConditionCounts(issues[0], allotments);
  assert.equal(iss1Counts.quantityIssued, 4);
  assert.equal(iss1Counts.crewAllottedQty, 1);
  assert.equal(iss1Counts.effectiveNotWorkingQty, 1);
  assert.equal(iss1Counts.effectiveWorkingQty, 3);
  assert.equal(iss1Counts.availableInHandQty, 3);

  // Stock Summary (10 Tile Cutters: 4 in tower (3 working, 1 not working) + 6 in store => 9 working, 1 not working, 6 available)
  const stockSummary = buildMachineryStockSummary({
    stockItems,
    supervisorIssues: issues,
    allotments,
  });
  const cutterRow = stockSummary.machineRows.find((r) => r.itemName === 'Tile Cutter Machine');
  assert.ok(cutterRow);
  assert.equal(cutterRow.totalStockQty, 10);
  assert.equal(cutterRow.issuedToTowersQty, 4);
  assert.equal(cutterRow.allottedToWorkersQty, 1);
  assert.equal(cutterRow.workingQty, 9);
  assert.equal(cutterRow.notWorkingQty, 1);
  assert.equal(cutterRow.availableInStoreQty, 6);

  const laserRow = stockSummary.machineRows.find((r) => r.itemName === 'Laser Level');
  assert.ok(laserRow);
  assert.equal(laserRow.isCustomTool, true);
  assert.equal(laserRow.totalStockQty, 4);
  assert.equal(laserRow.issuedToTowersQty, 2);
  assert.equal(laserRow.availableInStoreQty, 2);

  const cbRow = stockSummary.consumableRows.find((r) => r.itemName === 'Tile Cutter Blade');
  assert.ok(cbRow);
  assert.equal(cbRow.totalStockQty, 50);
  assert.equal(cbRow.issuedToTowersQty, 20);
  assert.equal(cbRow.utilizedQty, 5);
  assert.equal(cbRow.availableInStoreQty, 30);

  // Tower summary
  const towerSummary = buildTowerMachinerySummary({
    projects: [project1],
    towers: [tower1],
    supervisorIssues: issues,
    allotments,
  });
  assert.equal(towerSummary.length, 1);
  assert.equal(towerSummary[0].totalAllottedToTower, 6);
  assert.equal(towerSummary[0].workingCount, 5);
  assert.equal(towerSummary[0].notWorkingCount, 1);
  assert.equal(towerSummary[0].allottedToWorkersCount, 2);

  // Supervisor Site-Wise list
  const siteGroups = buildSupervisorSiteMachineryList({
    projects: [project1],
    towers: [tower1],
    employees: [supervisorEmp, activeEmp],
    supervisorIssues: issues,
    allotments,
  });
  assert.equal(siteGroups.length, 1);
  assert.equal(siteGroups[0].supervisorName, 'Prakash Reddy');
  assert.equal(siteGroups[0].totalMachinesHeld, 6);
  assert.equal(siteGroups[0].workingMachines, 5);
  assert.equal(siteGroups[0].notWorkingMachines, 1);
  assert.equal(siteGroups[0].consumablesIssued.cutterBlades, 20);
  assert.equal(siteGroups[0].consumablesUsed.cutterBlades, 5);

  const stockCsv = buildMachineryStockReportCsv(stockSummary);
  assert.match(stockCsv, /Laser Level/);
  assert.match(stockCsv, /Tile Cutter Machine/);

  const siteCsv = buildSiteWiseSupervisorMachineryCsv(siteGroups);
  assert.match(siteCsv, /Prakash Reddy/);
  assert.match(siteCsv, /Floor 3 Flat 302/);
});
