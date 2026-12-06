import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmployeePayrollExpenseCsv,
  buildMailtoUrl,
  buildMonthlyAttendanceAndPayrollCsv,
  buildPaymentDeletionAuditCsv,
  buildPaymentDeletionAuditLog,
  buildWhatsappUrl,
  computeDailyWage,
  computeDefaultHourlyOtRate,
  computeEmployeePayroll,
  computeIndividualEmployeePaymentDetails,
  computeMonthlyAttendanceMatrix,
  computePayrollLedgerOverview,
  computePayrollPeriodBreakdown,
  computePayrollPeriodRange,
  formatAdvanceWhatsappMessage,
  formatMonthlyAttendanceWhatsappMessage,
  formatPaymentSummaryWhatsappMessage,
  generateEmployeeCode,
  getAdvanceCategoryLabel,
  getCalendarWeekRange,
  listAvailablePayrollYears,
  partitionEmployeeAdvancesByCadence,
  sanitizeWhatsappPhone,
  shiftPayrollPeriodAnchor,
} from './payroll';
import type { AdvanceEntry, AttendanceRecord, Employee, SettlementEntry } from '../types/avy';

const sampleEmployee: Employee = {
  id: 'emp-1',
  ownerId: 'owner-1',
  empCode: 'AVY-MSN-001',
  fullName: 'Raju Mistri',
  role: 'Mason',
  phone: '9876543210',
  email: 'raju@example.com',
  joiningDate: '2026-01-10',
  dailyRate: 1000,
  overtimeRate: 150,
  foodAllowanceDaily: 150,
  aadharRef: 'XXXX-4412',
  pfNumber: 'PF-HYD-1122',
  esiNumber: 'ESI-8899',
  bloodGroup: 'O+',
  emergencyContact: '9988776655',
  currentProjectId: 'p1',
  currentProjectName: 'Skyline',
  currentTowerId: 't1',
  currentTowerName: 'Tower A',
  status: 'active',
  notes: '',
  createdAt: '2026-01-10T00:00:00Z',
  updatedAt: '2026-01-10T00:00:00Z',
};

const secondEmployee: Employee = {
  ...sampleEmployee,
  id: 'emp-2',
  empCode: 'AVY-HLP-002',
  fullName: 'Suresh Kumar',
  role: 'Helper',
  dailyRate: 650,
  overtimeRate: 90,
  currentProjectId: 'p2',
  currentProjectName: 'Emerald Heights',
  currentTowerId: 't2',
  currentTowerName: 'Tower B',
};

test('generateEmployeeCode increments sequence by role prefix', () => {
  const code = generateEmployeeCode('Helper', [sampleEmployee]);
  assert.equal(code, 'AVY-HLP-002');
});

test('computeDailyWage handles present, half_day, absent, and overtime', () => {
  assert.deepEqual(computeDailyWage(1000, 150, 'present', 2), {
    dailyWageEarned: 1000,
    overtimePayEarned: 300,
    totalEarned: 1300,
  });
  assert.deepEqual(computeDailyWage(1000, 150, 'half_day', 1), {
    dailyWageEarned: 500,
    overtimePayEarned: 150,
    totalEarned: 650,
  });
  assert.deepEqual(computeDailyWage(1000, 150, 'absent', 3), {
    dailyWageEarned: 0,
    overtimePayEarned: 0,
    totalEarned: 0,
  });
});

test('computeEmployeePayroll deducts daily food, weekly food, cash advances, custom advances, and settlements and calculates total worker expenses', () => {
  const attendance: AttendanceRecord[] = [
    {
      id: 'att-1',
      ownerId: 'owner-1',
      date: '2026-11-14',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'present',
      overtimeHours: 2,
      dailyWageEarned: 1000,
      overtimePayEarned: 300,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'att-2',
      ownerId: 'owner-1',
      date: '2026-11-15',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'half_day',
      overtimeHours: 0,
      dailyWageEarned: 500,
      overtimePayEarned: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const advances: AdvanceEntry[] = [
    {
      id: 'adv-1',
      ownerId: 'owner-1',
      date: '2026-11-14',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'daily_food',
      amount: 150,
      paymentMode: 'cash',
      notes: 'Lunch',
      whatsappShared: true,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'adv-2',
      ownerId: 'owner-1',
      date: '2026-11-15',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'weekly_food',
      amount: 500,
      paymentMode: 'upi',
      paymentApp: 'GPay',
      transactionId: 'UTR12345678',
      upiId: 'raju@okicici',
      notes: 'Weekly mess',
      whatsappShared: true,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'adv-3',
      ownerId: 'owner-1',
      date: '2026-11-16',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'custom',
      customCategory: 'Medical Support',
      amount: 200,
      paymentMode: 'upi',
      paymentApp: 'PhonePe',
      transactionId: 'PP99887766',
      upiId: 'raju@ybl',
      proofImageDataUrl: 'data:image/jpeg;base64,abc',
      notes: 'Clinic medicine',
      whatsappShared: false,
      createdAt: '',
      updatedAt: '',
    },
  ];

  const settlements: SettlementEntry[] = [
    {
      id: 'stl-1',
      ownerId: 'owner-1',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      periodStart: '2026-11-14',
      periodEnd: '2026-11-16',
      daysWorked: 1.5,
      grossWages: 1500,
      overtimePay: 300,
      totalAdvances: 850,
      netPaid: 450,
      paymentMode: 'upi',
      settledDate: '2026-11-16',
      notes: 'Partial settlement',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const summary = computeEmployeePayroll(sampleEmployee, attendance, advances, settlements);
  assert.equal(summary.effectiveDaysWorked, 1.5);
  assert.equal(summary.grossWages, 1500);
  assert.equal(summary.overtimePay, 300);
  assert.equal(summary.totalEarned, 1800);
  assert.equal(summary.dailyFoodAdvance, 150);
  assert.equal(summary.weeklyFoodAdvance, 500);
  assert.equal(summary.foodAdvanceTotal, 650);
  assert.equal(summary.customAdvance, 200);
  assert.equal(summary.customAdvanceBreakdown[0]?.label, 'Medical Support');
  assert.equal(summary.advanceCount, 3);
  assert.equal(summary.settlementCount, 1);
  assert.equal(summary.totalAdvances, 850);
  assert.equal(summary.totalSettled, 450);
  assert.equal(summary.totalDisbursed, 1300);
  assert.equal(summary.totalEmployeeExpenses, 2650);
  assert.equal(summary.netPayable, 500);

  const details = computeIndividualEmployeePaymentDetails({
    employee: sampleEmployee,
    attendance,
    advances,
    settlements,
  });
  assert.equal(details.attendanceEntries.length, 2);
  assert.equal(details.advanceEntries.length, 3);
  assert.equal(details.advanceEntries[0].categoryLabel, 'Medical Support');
  assert.equal(details.digitalTxnCount, 3);
  assert.equal(details.proofsCount, 1);
  assert.equal(getAdvanceCategoryLabel(advances[2]), 'Medical Support');

  const waStatement = formatPaymentSummaryWhatsappMessage(summary, 'Nov 14–16');
  assert.ok(waStatement.includes('Total Advances Given: ₹850'));
  assert.ok(waStatement.includes('Total Worker Expenses (Wages + Adv): ₹2,650'));
});

test('computePayrollLedgerOverview aggregates employee-wise advances and total expenses with project/tower/search filters and builds CSV', () => {
  const attendance: AttendanceRecord[] = [
    {
      id: 'att-1',
      ownerId: 'owner-1',
      date: '2026-11-14',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'present',
      overtimeHours: 2,
      dailyWageEarned: 1000,
      overtimePayEarned: 300,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'att-2',
      ownerId: 'owner-1',
      date: '2026-11-14',
      employeeId: 'emp-2',
      empCode: 'AVY-HLP-002',
      employeeName: 'Suresh Kumar',
      employeeRole: 'Helper',
      projectId: 'p2',
      projectName: 'Emerald Heights',
      status: 'present',
      overtimeHours: 0,
      dailyWageEarned: 650,
      overtimePayEarned: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];
  const advances: AdvanceEntry[] = [
    {
      id: 'adv-1',
      ownerId: 'owner-1',
      date: '2026-11-14',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'cash_advance',
      amount: 500,
      paymentMode: 'cash',
      notes: 'Cash advance',
      whatsappShared: true,
      createdAt: '2026-11-14T10:00:00Z',
      updatedAt: '',
    },
    {
      id: 'adv-2',
      ownerId: 'owner-1',
      date: '2026-11-14',
      employeeId: 'emp-2',
      empCode: 'AVY-HLP-002',
      employeeName: 'Suresh Kumar',
      employeePhone: '9876543210',
      advanceType: 'daily_food',
      amount: 120,
      paymentMode: 'cash',
      notes: 'Lunch',
      whatsappShared: false,
      createdAt: '2026-11-14T11:00:00Z',
      updatedAt: '',
    },
  ];

  const allOverview = computePayrollLedgerOverview({
    employees: [sampleEmployee, secondEmployee],
    attendance,
    advances,
    settlements: [],
  });
  assert.equal(allOverview.rows.length, 2);
  assert.equal(allOverview.rows[0].summary.employee.id, 'emp-1'); // higher expenses (1800 vs 770)
  assert.equal(allOverview.totals.totalWagesEarned, 1950);
  assert.equal(allOverview.totals.totalAdvances, 620);
  assert.equal(allOverview.totals.totalEmployeeExpenses, 2570);
  assert.equal(allOverview.totals.totalNetPayable, 1330);

  const filteredOverview = computePayrollLedgerOverview({
    employees: [sampleEmployee, secondEmployee],
    attendance,
    advances,
    settlements: [],
    projectId: 'p2',
    towerId: 't2',
    search: 'suresh',
  });
  assert.equal(filteredOverview.rows.length, 1);
  assert.equal(filteredOverview.rows[0].advanceEntries.length, 1);
  assert.equal(filteredOverview.totals.totalEmployeeExpenses, 770);

  const csv = buildEmployeePayrollExpenseCsv(allOverview, 'All Days');
  assert.ok(csv.includes('Total Worker Expenses (Wages + Advances)'));
  assert.ok(csv.includes('AVY-MSN-001'));
  assert.ok(csv.includes('2570'));
});

test('computeMonthlyAttendanceMatrix aggregates monthly attendance and builds WhatsApp & Mailto links', () => {
  const attendance: AttendanceRecord[] = [
    {
      id: 'att-1',
      ownerId: 'owner-1',
      date: '2026-11-14',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'present',
      overtimeHours: 2,
      dailyWageEarned: 1000,
      overtimePayEarned: 300,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'att-2',
      ownerId: 'owner-1',
      date: '2026-11-15',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'half_day',
      overtimeHours: 0,
      dailyWageEarned: 500,
      overtimePayEarned: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const matrix = computeMonthlyAttendanceMatrix([sampleEmployee], attendance, '2026-11', 'p1');
  assert.equal(matrix.daysInMonth, 30);
  assert.equal(matrix.rows[0].presentDays, 1);
  assert.equal(matrix.rows[0].halfDays, 1);
  assert.equal(matrix.rows[0].effectiveDays, 1.5);
  assert.equal(matrix.rows[0].dayStatuses[14], 'present');
  assert.equal(matrix.rows[0].dayStatuses[15], 'half_day');
  assert.equal(matrix.rows[0].totalWagesEarned, 1800);

  const report = formatMonthlyAttendanceWhatsappMessage(matrix, 'Skyline', 'AVY INFRA', 'emp-1');
  assert.ok(report.includes('Monthly Attendance Report'));
  assert.ok(report.includes('14:P, 15:HD'));

  const mailUrl = buildMailtoUrl('raju@example.com', 'November Attendance', report);
  assert.ok(mailUrl.startsWith('mailto:raju%40example.com?subject='));
});

test('WhatsApp phone sanitization and advance message formatting include custom category and UPI Txn ID', () => {
  assert.equal(sanitizeWhatsappPhone('98765-43210'), '919876543210');
  const msg = formatAdvanceWhatsappMessage(
    {
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      advanceType: 'custom',
      customCategory: 'Travel Advance',
      amount: 200,
      date: '2026-11-16',
      paymentMode: 'upi',
      paymentApp: 'GPay',
      transactionId: 'UTR778899',
      upiId: 'raju@okaxis',
      notes: 'Bus ticket',
    },
    1150
  );
  assert.ok(msg.includes('AVY-MSN-001'));
  assert.ok(msg.includes('Travel Advance'));
  assert.ok(msg.includes('GPay'));
  assert.ok(msg.includes('UTR778899'));
  assert.ok(msg.includes('raju@okaxis'));
  assert.ok(msg.includes('₹200'));
  const url = buildWhatsappUrl('9876543210', msg);
  assert.ok(url.startsWith('https://wa.me/919876543210?text='));
});

test('computeDefaultHourlyOtRate converts daily wage to 8-hour OT rate cleanly', () => {
  assert.equal(computeDefaultHourlyOtRate(950), 118.75);
  assert.equal(computeDefaultHourlyOtRate(800), 100);
  assert.equal(computeDefaultHourlyOtRate(0), 0);
  assert.equal(computeDefaultHourlyOtRate(-500), 0);
});

test('buildMonthlyAttendanceAndPayrollCsv exports current month day statuses, payroll calculations, and respects hideSalary', () => {
  const attendance: AttendanceRecord[] = [
    {
      id: 'att-nov-1',
      ownerId: 'owner-1',
      date: '2026-11-10',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'present',
      overtimeHours: 2,
      dailyWageEarned: 1000,
      overtimePayEarned: 300,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'att-nov-2',
      ownerId: 'owner-1',
      date: '2026-11-11',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'half_day',
      overtimeHours: 0,
      dailyWageEarned: 500,
      overtimePayEarned: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'att-oct-ignored',
      ownerId: 'owner-1',
      date: '2026-10-20',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'present',
      overtimeHours: 4,
      dailyWageEarned: 1000,
      overtimePayEarned: 600,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];
  const advances: AdvanceEntry[] = [
    {
      id: 'adv-nov-1',
      ownerId: 'owner-1',
      date: '2026-11-10',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'daily_food',
      amount: 150,
      paymentMode: 'cash',
      notes: '',
      whatsappShared: true,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'adv-oct-ignored',
      ownerId: 'owner-1',
      date: '2026-10-20',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'cash_advance',
      amount: 999,
      paymentMode: 'cash',
      notes: '',
      whatsappShared: true,
      createdAt: '',
      updatedAt: '',
    },
  ];
  const settlements: SettlementEntry[] = [
    {
      id: 'stl-nov-1',
      ownerId: 'owner-1',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-15',
      daysWorked: 1.5,
      grossWages: 1500,
      overtimePay: 300,
      totalAdvances: 150,
      netPaid: 400,
      paymentMode: 'upi',
      settledDate: '2026-11-15',
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const adminExport = buildMonthlyAttendanceAndPayrollCsv({
    yearMonth: '2026-11',
    employees: [sampleEmployee, secondEmployee],
    attendance,
    advances,
    settlements,
    projectIdFilter: 'all',
    hideSalary: false,
  });

  assert.equal(adminExport.fileName, 'AVY_INFRA_Attendance_Payroll_2026-11.csv');
  assert.equal(adminExport.rowCount, 2);
  assert.ok(adminExport.csv.includes('Day 01'));
  assert.ok(adminExport.csv.includes('Day 30'));
  assert.ok(adminExport.csv.includes('Gross Wages (INR)'));
  assert.ok(adminExport.csv.includes('Net Payable (INR)'));

  const lines = adminExport.csv.replace(/^\uFEFF/, '').split('\n');
  assert.equal(lines.length, 4); // header + 2 employees + TOTAL
  assert.ok(lines[1].includes('AVY-MSN-001'));
  assert.ok(lines[1].includes(',P,HD,')); // Day 10 Present, Day 11 Half Day
  // Raju: 1500 gross + 300 OT = 1800 total earned; 150 adv; 400 settled; 1250 net payable
  assert.ok(lines[1].includes(',1500,300,1800,150,0,0,0,150,400,1250'));
  assert.ok(lines[3].startsWith(`${adminExport.monthLabel},TOTAL,2 Employees`));

  const supervisorExport = buildMonthlyAttendanceAndPayrollCsv({
    yearMonth: '2026-11',
    employees: [sampleEmployee],
    attendance,
    advances,
    settlements,
    hideSalary: true,
  });
  assert.equal(supervisorExport.csv.includes('Daily Rate (INR)'), false);
  assert.equal(supervisorExport.csv.includes('Net Payable (INR)'), false);
  assert.ok(supervisorExport.csv.includes('Effective Days Worked'));
});

test('partitionEmployeeAdvancesByCadence separates daily, weekly, and cash/custom advances with accurate totals', () => {
  const entries: AdvanceEntry[] = [
    {
      id: 'a-d1',
      ownerId: 'owner-1',
      date: '2026-11-30',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'daily_food',
      amount: 150,
      paymentMode: 'cash',
      notes: 'Daily lunch',
      whatsappShared: false,
      createdAt: '2026-11-30T10:00:00Z',
      updatedAt: '',
    },
    {
      id: 'a-w1',
      ownerId: 'owner-1',
      date: '2026-11-29',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'weekly_food',
      amount: 900,
      paymentMode: 'upi',
      notes: 'Sunday weekly ration',
      whatsappShared: true,
      createdAt: '2026-11-29T10:00:00Z',
      updatedAt: '',
    },
    {
      id: 'a-c1',
      ownerId: 'owner-1',
      date: '2026-11-28',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'cash_advance',
      amount: 500,
      paymentMode: 'cash',
      notes: 'Site travel',
      whatsappShared: false,
      createdAt: '2026-11-28T10:00:00Z',
      updatedAt: '',
    },
  ];

  const grouped = partitionEmployeeAdvancesByCadence(entries);
  assert.equal(grouped.dailyAdvances.length, 1);
  assert.equal(grouped.dailyTotal, 150);
  assert.equal(grouped.weeklyAdvances.length, 1);
  assert.equal(grouped.weeklyTotal, 900);
  assert.equal(grouped.otherAdvances.length, 1);
  assert.equal(grouped.otherTotal, 500);
});

test('getCalendarWeekRange, computePayrollPeriodRange, and shiftPayrollPeriodAnchor handle weekly, monthly, yearly, and custom windows', () => {
  assert.deepEqual(getCalendarWeekRange('2026-12-01'), {
    start: '2026-11-30',
    end: '2026-12-06',
  });
  assert.deepEqual(getCalendarWeekRange('2026-12-06'), {
    start: '2026-11-30',
    end: '2026-12-06',
  });

  const weekly = computePayrollPeriodRange({
    mode: 'weekly',
    anchorDate: '2026-12-01',
    yearMonth: '2026-12',
    year: '2026',
  });
  assert.equal(weekly.start, '2026-11-30');
  assert.equal(weekly.end, '2026-12-06');

  const monthlyFeb = computePayrollPeriodRange({
    mode: 'monthly',
    anchorDate: '2024-02-10',
    yearMonth: '2024-02',
    year: '2024',
  });
  assert.equal(monthlyFeb.start, '2024-02-01');
  assert.equal(monthlyFeb.end, '2024-02-29');

  const yearly = computePayrollPeriodRange({
    mode: 'yearly',
    anchorDate: '2026-12-01',
    yearMonth: '2026-12',
    year: '2026',
  });
  assert.equal(yearly.start, '2026-01-01');
  assert.equal(yearly.end, '2026-12-31');
  assert.equal(yearly.label, 'Year 2026');

  const prevMonth = shiftPayrollPeriodAnchor({
    mode: 'monthly',
    anchorDate: '2026-01-15',
    yearMonth: '2026-01',
    year: '2026',
    delta: -1,
  });
  assert.equal(prevMonth.yearMonth, '2025-12');
  assert.equal(prevMonth.year, '2025');

  const nextWeek = shiftPayrollPeriodAnchor({
    mode: 'weekly',
    anchorDate: '2026-11-30',
    yearMonth: '2026-11',
    year: '2026',
    delta: 1,
  });
  assert.equal(nextWeek.anchorDate, '2026-12-07');
  assert.equal(nextWeek.yearMonth, '2026-12');

  const prevYear = shiftPayrollPeriodAnchor({
    mode: 'yearly',
    anchorDate: '2026-06-01',
    yearMonth: '2026-06',
    year: '2026',
    delta: -1,
  });
  assert.equal(prevYear.year, '2025');
});

test('computePayrollPeriodBreakdown groups employee payments across weekly, monthly, and yearly buckets', () => {
  const attendance: AttendanceRecord[] = [
    {
      id: 'att-y1',
      ownerId: 'owner-1',
      date: '2025-12-20',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'present',
      overtimeHours: 0,
      dailyWageEarned: 1000,
      overtimePayEarned: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'att-m1',
      ownerId: 'owner-1',
      date: '2026-11-16',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeeRole: 'Mason',
      projectId: 'p1',
      projectName: 'Skyline',
      status: 'present',
      overtimeHours: 2,
      dailyWageEarned: 1000,
      overtimePayEarned: 300,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'att-m2',
      ownerId: 'owner-1',
      date: '2026-12-01',
      employeeId: 'emp-2',
      empCode: 'AVY-HLP-002',
      employeeName: 'Suresh Kumar',
      employeeRole: 'Helper',
      projectId: 'p2',
      projectName: 'Emerald Heights',
      status: 'present',
      overtimeHours: 0,
      dailyWageEarned: 650,
      overtimePayEarned: 0,
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];
  const advances: AdvanceEntry[] = [
    {
      id: 'adv-w1',
      ownerId: 'owner-1',
      date: '2026-11-18',
      employeeId: 'emp-1',
      empCode: 'AVY-MSN-001',
      employeeName: 'Raju Mistri',
      employeePhone: '9876543210',
      advanceType: 'weekly_food',
      amount: 400,
      paymentMode: 'cash',
      notes: 'Weekly food',
      whatsappShared: false,
      createdAt: '',
      updatedAt: '',
    },
  ];
  const settlements: SettlementEntry[] = [
    {
      id: 'stl-m2',
      ownerId: 'owner-1',
      employeeId: 'emp-2',
      empCode: 'AVY-HLP-002',
      employeeName: 'Suresh Kumar',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-01',
      daysWorked: 1,
      grossWages: 650,
      overtimePay: 0,
      totalAdvances: 0,
      netPaid: 650,
      paymentMode: 'upi',
      settledDate: '2026-12-01',
      notes: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const years = listAvailablePayrollYears({ attendance, advances, settlements, anchorYear: '2026' });
  assert.deepEqual(years, ['2026', '2025']);

  const yearly = computePayrollPeriodBreakdown({
    employees: [sampleEmployee, secondEmployee],
    attendance,
    advances,
    settlements,
    granularity: 'yearly',
  });
  assert.equal(yearly.buckets.length, 2);
  assert.equal(yearly.buckets[0].periodKey, '2026');
  assert.equal(yearly.buckets[0].wagesEarned, 1950);
  assert.equal(yearly.buckets[0].totalAdvances, 400);
  assert.equal(yearly.buckets[0].totalSettled, 650);
  assert.equal(yearly.buckets[0].netPayable, 900);
  assert.equal(yearly.buckets[1].periodKey, '2025');
  assert.equal(yearly.buckets[1].wagesEarned, 1000);

  const monthly = computePayrollPeriodBreakdown({
    employees: [sampleEmployee, secondEmployee],
    attendance,
    advances,
    settlements,
    granularity: 'monthly',
  });
  assert.equal(monthly.buckets.length, 3);
  assert.equal(monthly.buckets[0].periodKey, '2026-12');
  assert.equal(monthly.buckets[0].netPayable, 0);
  assert.equal(monthly.buckets[1].periodKey, '2026-11');
  assert.equal(monthly.buckets[1].workerPayments[0].employee.id, 'emp-1');

  const weekly = computePayrollPeriodBreakdown({
    employees: [sampleEmployee, secondEmployee],
    attendance,
    advances,
    settlements,
    granularity: 'weekly',
    projectId: 'p1',
  });
  assert.equal(weekly.buckets.length, 2);
  assert.equal(weekly.buckets[0].periodKey, '2026-11-16');
  assert.equal(weekly.buckets[0].totalAdvances, 400);
});

test('buildPaymentDeletionAuditLog captures deletion timestamp, admin identity, and builds clean CSV export', () => {
  const advLog = buildPaymentDeletionAuditLog({
    id: 'pdel_1',
    ownerId: 'owner-1',
    recordType: 'advance',
    recordId: 'adv-99',
    employeeId: 'emp-1',
    empCode: 'AVY-MSN-001',
    employeeName: 'Raju Mistri',
    entryDate: '2026-12-01',
    amount: 500,
    paymentMode: 'upi',
    categoryLabel: 'Cash Advance',
    entrySummary: 'Wrong duplicate UPI entry',
    deletedByName: 'AVY INFRA Admin',
    deletedByRole: 'admin',
    deletedByEmail: 'admin@avyinfra.com',
    nowIso: '2026-12-01T09:15:30.000Z',
  });

  assert.equal(advLog.deletedDate, '2026-12-01');
  assert.equal(advLog.deletedAt, '2026-12-01T09:15:30.000Z');
  assert.equal(advLog.deletedByName, 'AVY INFRA Admin');
  assert.equal(advLog.deletedByRole, 'admin');
  assert.equal(advLog.deletedByEmail, 'admin@avyinfra.com');
  assert.equal(advLog.recordType, 'advance');
  assert.equal(advLog.amount, 500);

  const stlLog = buildPaymentDeletionAuditLog({
    id: 'pdel_2',
    ownerId: 'owner-1',
    recordType: 'settlement',
    recordId: 'stl-12',
    employeeId: 'emp-2',
    empCode: 'AVY-HLP-002',
    employeeName: 'Suresh Kumar',
    entryDate: '2026-11-30',
    amount: 3200,
    paymentMode: 'bank_transfer',
    categoryLabel: 'Payroll Settlement',
    entrySummary: 'Period 2026-11-01 to 2026-11-30, re-issuing with updated OT',
    deletedByName: 'Authorized Signatory',
    deletedByRole: 'admin',
    deletedByEmail: 'director@avyinfra.com',
    nowIso: '2026-12-01T10:00:00.000Z',
  });

  const csv = buildPaymentDeletionAuditCsv([advLog, stlLog]);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes('Deletion Date,Deletion Timestamp,Deleted By,Role,Admin Email'));
  assert.ok(lines[1].includes('2026-12-01,2026-12-01T09:15:30.000Z,AVY INFRA Admin,ADMIN,admin@avyinfra.com,advance,AVY-MSN-001'));
  assert.ok(lines[2].includes('"Period 2026-11-01 to 2026-11-30, re-issuing with updated OT"'));
});


