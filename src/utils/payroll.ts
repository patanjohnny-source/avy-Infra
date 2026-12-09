import type {
  AdvanceEntry,
  AdvanceType,
  AttendanceRecord,
  AttendanceStatus,
  Employee,
  EmployeeRole,
  PaymentDeletionAuditLog,
  PaymentDeletionRecordType,
  SettlementEntry,
} from '../types/avy';

const ROLE_PREFIX: Record<EmployeeRole, string> = {
  Mason: 'MSN',
  Helper: 'HLP',
  'Material Shifting': 'MSH',
  Supervisor: 'SUP',
  Engineer: 'ENG',
  'QC Checker': 'QCC',
};

export const ADVANCE_TYPE_LABELS: Record<AdvanceType, string> = {
  daily_food: 'Daily Food Advance',
  weekly_food: 'Weekly Food Advance',
  cash_advance: 'Cash / Work Advance',
  custom: 'Custom Category',
};

export function getAdvanceCategoryLabel(
  adv: Pick<AdvanceEntry, 'advanceType' | 'customCategory'>
): string {
  if (adv.advanceType === 'custom' && adv.customCategory?.trim()) {
    return adv.customCategory.trim();
  }
  return ADVANCE_TYPE_LABELS[adv.advanceType] || 'Advance';
}

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: 'Present',
  half_day: 'Half Day',
  absent: 'Absent',
};

/**
 * Generates a unique AVY INFRA employee ID like AVY-MSN-001.
 */
export function generateEmployeeCode(role: EmployeeRole, existingEmployees: Employee[]): string {
  const prefix = `AVY-${ROLE_PREFIX[role]}-`;
  let maxSeq = 0;
  for (const emp of existingEmployees) {
    const match = emp.empCode.match(/(\d+)$/);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  const nextSeq = String(maxSeq + 1).padStart(3, '0');
  return `${prefix}${nextSeq}`;
}

/**
 * Converts a worker's daily wage rate into the default 1-hour OT rate (Daily Rate ÷ 8 hours).
 */
export function computeDefaultHourlyOtRate(dailyRate: number): number {
  const safeDaily = Math.max(0, Number(dailyRate) || 0);
  if (safeDaily <= 0) return 0;
  return Number((safeDaily / 8).toFixed(2));
}

/**
 * Computes daily wage + overtime earned for an attendance entry.
 */
export function computeDailyWage(
  dailyRate: number,
  overtimeRate: number,
  status: AttendanceStatus,
  overtimeHours: number
): { dailyWageEarned: number; overtimePayEarned: number; totalEarned: number } {
  const safeDailyRate = Math.max(0, Number(dailyRate) || 0);
  const safeOtRate = Math.max(0, Number(overtimeRate) || 0);
  const safeOtHours = Math.max(0, Number(overtimeHours) || 0);

  let multiplier = 0;
  if (status === 'present') multiplier = 1;
  else if (status === 'half_day') multiplier = 0.5;

  const dailyWageEarned = Math.round(safeDailyRate * multiplier);
  const overtimePayEarned = status === 'absent' ? 0 : Math.round(safeOtRate * safeOtHours);

  return {
    dailyWageEarned,
    overtimePayEarned,
    totalEarned: dailyWageEarned + overtimePayEarned,
  };
}

export interface EmployeePayrollSummary {
  employee: Employee;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  effectiveDaysWorked: number;
  grossWages: number;
  overtimeHours: number;
  overtimePay: number;
  totalEarned: number;
  dailyFoodAdvance: number;
  weeklyFoodAdvance: number;
  foodAdvanceTotal: number;
  cashAdvance: number;
  customAdvance: number;
  customAdvanceBreakdown: Array<{ label: string; amount: number }>;
  advanceCount: number;
  settlementCount: number;
  totalAdvances: number;
  totalSettled: number;
  totalDisbursed: number;
  totalEmployeeExpenses: number;
  netPayable: number;
}

export function computeEmployeePayroll(
  employee: Employee,
  attendanceRecords: AttendanceRecord[],
  advances: AdvanceEntry[],
  settlements: SettlementEntry[],
  dateRange?: { start?: string; end?: string }
): EmployeePayrollSummary {
  const inRange = (dateStr: string) => {
    if (dateRange?.start && dateStr < dateRange.start) return false;
    if (dateRange?.end && dateStr > dateRange.end) return false;
    return true;
  };

  let presentDays = 0;
  let halfDays = 0;
  let absentDays = 0;
  let grossWages = 0;
  let overtimeHours = 0;
  let overtimePay = 0;

  for (const rec of attendanceRecords) {
    if (rec.employeeId !== employee.id || !inRange(rec.date)) continue;
    if (rec.status === 'present') presentDays += 1;
    else if (rec.status === 'half_day') halfDays += 1;
    else absentDays += 1;

    grossWages += rec.dailyWageEarned;
    overtimeHours += rec.overtimeHours;
    overtimePay += rec.overtimePayEarned;
  }

  let dailyFoodAdvance = 0;
  let weeklyFoodAdvance = 0;
  let cashAdvance = 0;
  let customAdvance = 0;
  let advanceCount = 0;
  const customMap = new Map<string, number>();

  for (const adv of advances) {
    if (adv.employeeId !== employee.id || !inRange(adv.date)) continue;
    advanceCount += 1;
    if (adv.advanceType === 'daily_food') {
      dailyFoodAdvance += adv.amount;
    } else if (adv.advanceType === 'weekly_food') {
      weeklyFoodAdvance += adv.amount;
    } else if (adv.advanceType === 'custom') {
      customAdvance += adv.amount;
      const lbl = getAdvanceCategoryLabel(adv);
      customMap.set(lbl, (customMap.get(lbl) || 0) + adv.amount);
    } else {
      cashAdvance += adv.amount;
    }
  }

  let totalSettled = 0;
  let settlementCount = 0;
  for (const stl of settlements) {
    if (stl.employeeId !== employee.id) continue;
    if (dateRange?.start && stl.settledDate < dateRange.start) continue;
    if (dateRange?.end && stl.settledDate > dateRange.end) continue;
    settlementCount += 1;
    totalSettled += stl.netPaid;
  }

  const effectiveDaysWorked = presentDays + halfDays * 0.5;
  const totalEarned = grossWages + overtimePay;
  const foodAdvanceTotal = dailyFoodAdvance + weeklyFoodAdvance;
  const totalAdvances = foodAdvanceTotal + cashAdvance + customAdvance;
  const totalDisbursed = totalAdvances + totalSettled;
  const totalEmployeeExpenses = totalEarned + totalAdvances;
  const netPayable = totalEarned - totalAdvances - totalSettled;
  const customAdvanceBreakdown = Array.from(customMap.entries())
    .map(([label, amount]) => ({ label, amount }))
    .sort((a, b) => b.amount - a.amount);

  return {
    employee,
    presentDays,
    halfDays,
    absentDays,
    effectiveDaysWorked,
    grossWages,
    overtimeHours,
    overtimePay,
    totalEarned,
    dailyFoodAdvance,
    weeklyFoodAdvance,
    foodAdvanceTotal,
    cashAdvance,
    customAdvance,
    customAdvanceBreakdown,
    advanceCount,
    settlementCount,
    totalAdvances,
    totalSettled,
    totalDisbursed,
    totalEmployeeExpenses,
    netPayable,
  };
}

export type PayrollLedgerSortKey = 'expenses_desc' | 'advances_desc' | 'net_desc' | 'name_asc';

export interface PayrollLedgerRow {
  summary: EmployeePayrollSummary;
  advanceEntries: Array<AdvanceEntry & { categoryLabel: string }>;
  settlementEntries: SettlementEntry[];
}

export interface PayrollLedgerTotals {
  workerCount: number;
  activeActivityCount: number;
  totalDaysWorked: number;
  totalOvertimeHours: number;
  totalWagesEarned: number;
  totalDailyFood: number;
  totalWeeklyFood: number;
  totalFoodAdvance: number;
  totalCashAdvance: number;
  totalCustomAdvance: number;
  totalAdvances: number;
  totalAdvanceEntries: number;
  totalSettled: number;
  totalDisbursed: number;
  totalEmployeeExpenses: number;
  totalNetPayable: number;
}

export interface PayrollLedgerOverview {
  rows: PayrollLedgerRow[];
  totals: PayrollLedgerTotals;
}

export function computePayrollLedgerOverview(params: {
  employees: Employee[];
  attendance: AttendanceRecord[];
  advances: AdvanceEntry[];
  settlements: SettlementEntry[];
  dateRange?: { start?: string; end?: string };
  projectId?: string;
  towerId?: string;
  search?: string;
  onlyWithActivity?: boolean;
  sortBy?: PayrollLedgerSortKey;
}): PayrollLedgerOverview {
  const {
    employees,
    attendance,
    advances,
    settlements,
    dateRange,
    projectId = 'all',
    towerId = 'all',
    search = '',
    onlyWithActivity = false,
    sortBy = 'expenses_desc',
  } = params;

  const q = search.trim().toLowerCase();
  const inRange = (dateStr: string) => {
    if (dateRange?.start && dateStr < dateRange.start) return false;
    if (dateRange?.end && dateStr > dateRange.end) return false;
    return true;
  };

  const filteredEmployees = employees.filter((emp) => {
    if (projectId !== 'all' && emp.currentProjectId !== projectId) return false;
    if (towerId !== 'all' && emp.currentTowerId !== towerId) return false;
    if (q) {
      const hay = `${emp.fullName} ${emp.empCode} ${emp.role} ${emp.currentProjectName || ''} ${
        emp.currentTowerName || ''
      }`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const rowsRaw: PayrollLedgerRow[] = [];

  for (const emp of filteredEmployees) {
    const summary = computeEmployeePayroll(emp, attendance, advances, settlements, dateRange);
    const hasActivity =
      summary.effectiveDaysWorked > 0 ||
      summary.totalEarned > 0 ||
      summary.totalAdvances > 0 ||
      summary.totalSettled > 0;
    if (onlyWithActivity && !hasActivity) continue;

    const empAdvances = advances
      .filter((adv) => adv.employeeId === emp.id && inRange(adv.date))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      .map((adv) => ({
        ...adv,
        categoryLabel: getAdvanceCategoryLabel(adv),
      }));

    const empSettlements = settlements
      .filter((stl) => stl.employeeId === emp.id && inRange(stl.settledDate))
      .sort((a, b) => b.settledDate.localeCompare(a.settledDate) || b.createdAt.localeCompare(a.createdAt));

    rowsRaw.push({
      summary,
      advanceEntries: empAdvances,
      settlementEntries: empSettlements,
    });
  }

  const rows = [...rowsRaw].sort((a, b) => {
    if (sortBy === 'advances_desc') {
      return (
        b.summary.totalAdvances - a.summary.totalAdvances ||
        b.summary.totalEmployeeExpenses - a.summary.totalEmployeeExpenses ||
        a.summary.employee.fullName.localeCompare(b.summary.employee.fullName)
      );
    }
    if (sortBy === 'net_desc') {
      return (
        b.summary.netPayable - a.summary.netPayable ||
        b.summary.totalEmployeeExpenses - a.summary.totalEmployeeExpenses ||
        a.summary.employee.fullName.localeCompare(b.summary.employee.fullName)
      );
    }
    if (sortBy === 'name_asc') {
      return a.summary.employee.fullName.localeCompare(b.summary.employee.fullName);
    }
    // Default: expenses_desc
    return (
      b.summary.totalEmployeeExpenses - a.summary.totalEmployeeExpenses ||
      b.summary.totalAdvances - a.summary.totalAdvances ||
      a.summary.employee.fullName.localeCompare(b.summary.employee.fullName)
    );
  });

  const totals: PayrollLedgerTotals = {
    workerCount: rows.length,
    activeActivityCount: 0,
    totalDaysWorked: 0,
    totalOvertimeHours: 0,
    totalWagesEarned: 0,
    totalDailyFood: 0,
    totalWeeklyFood: 0,
    totalFoodAdvance: 0,
    totalCashAdvance: 0,
    totalCustomAdvance: 0,
    totalAdvances: 0,
    totalAdvanceEntries: 0,
    totalSettled: 0,
    totalDisbursed: 0,
    totalEmployeeExpenses: 0,
    totalNetPayable: 0,
  };

  for (const row of rows) {
    const s = row.summary;
    if (s.totalEmployeeExpenses > 0 || s.totalSettled > 0) {
      totals.activeActivityCount += 1;
    }
    totals.totalDaysWorked += s.effectiveDaysWorked;
    totals.totalOvertimeHours += s.overtimeHours;
    totals.totalWagesEarned += s.totalEarned;
    totals.totalDailyFood += s.dailyFoodAdvance;
    totals.totalWeeklyFood += s.weeklyFoodAdvance;
    totals.totalFoodAdvance += s.foodAdvanceTotal;
    totals.totalCashAdvance += s.cashAdvance;
    totals.totalCustomAdvance += s.customAdvance;
    totals.totalAdvances += s.totalAdvances;
    totals.totalAdvanceEntries += s.advanceCount;
    totals.totalSettled += s.totalSettled;
    totals.totalDisbursed += s.totalDisbursed;
    totals.totalEmployeeExpenses += s.totalEmployeeExpenses;
    totals.totalNetPayable += s.netPayable;
  }

  return { rows, totals };
}

function escapeCsvCell(val: string | number): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildEmployeePayrollExpenseCsv(
  overview: PayrollLedgerOverview,
  periodLabel: string
): string {
  const header = [
    'Period',
    'Emp Code',
    'Employee Name',
    'Role',
    'Project',
    'Tower',
    'Daily Rate (INR)',
    'Days Worked',
    'OT Hours',
    'Wages + OT (INR)',
    'Daily Food Adv (INR)',
    'Weekly Food Adv (INR)',
    'Total Food Adv (INR)',
    'Cash Adv (INR)',
    'Custom Adv (INR)',
    'Advance Count',
    'Total Advances (INR)',
    'Salary Settled (INR)',
    'Total Paid Outflow (Adv + Settled)',
    'Total Worker Expenses (Wages + Advances)',
    'Net Payable (INR)',
  ];

  const lines = [header.map(escapeCsvCell).join(',')];

  for (const { summary: s } of overview.rows) {
    lines.push(
      [
        periodLabel,
        s.employee.empCode,
        s.employee.fullName,
        s.employee.role,
        s.employee.currentProjectName || 'Unassigned',
        s.employee.currentTowerName || 'All Towers',
        s.employee.dailyRate,
        s.effectiveDaysWorked,
        s.overtimeHours,
        s.totalEarned,
        s.dailyFoodAdvance,
        s.weeklyFoodAdvance,
        s.foodAdvanceTotal,
        s.cashAdvance,
        s.customAdvance,
        s.advanceCount,
        s.totalAdvances,
        s.totalSettled,
        s.totalDisbursed,
        s.totalEmployeeExpenses,
        s.netPayable,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  const t = overview.totals;
  lines.push(
    [
      periodLabel,
      'TOTAL',
      `${t.workerCount} Workers`,
      '',
      '',
      '',
      '',
      t.totalDaysWorked,
      t.totalOvertimeHours,
      t.totalWagesEarned,
      t.totalDailyFood,
      t.totalWeeklyFood,
      t.totalFoodAdvance,
      t.totalCashAdvance,
      t.totalCustomAdvance,
      t.totalAdvanceEntries,
      t.totalAdvances,
      t.totalSettled,
      t.totalDisbursed,
      t.totalEmployeeExpenses,
      t.totalNetPayable,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return lines.join('\n');
}

export function buildMonthlyAttendanceAndPayrollCsv(params: {
  yearMonth: string;
  employees: Employee[];
  attendance: AttendanceRecord[];
  advances: AdvanceEntry[];
  settlements: SettlementEntry[];
  projectIdFilter?: string;
  hideSalary?: boolean;
}): { csv: string; fileName: string; rowCount: number; monthLabel: string } {
  const {
    yearMonth,
    employees,
    attendance,
    advances,
    settlements,
    projectIdFilter = 'all',
    hideSalary = false,
  } = params;

  const daysInMonth = getDaysInYearMonth(yearMonth);
  const monthLabel = formatYearMonthLabel(yearMonth);
  const monthStart = `${yearMonth}-01`;
  const monthEnd = `${yearMonth}-${String(daysInMonth).padStart(2, '0')}`;

  const scopedEmployees =
    projectIdFilter !== 'all'
      ? employees.filter((e) => e.currentProjectId === projectIdFilter)
      : employees;

  const filteredAttendance =
    projectIdFilter !== 'all'
      ? attendance.filter((a) => a.projectId === projectIdFilter)
      : attendance;

  const matrix = computeMonthlyAttendanceMatrix(
    scopedEmployees,
    filteredAttendance,
    yearMonth,
    projectIdFilter
  );

  const dayHeaders = Array.from({ length: daysInMonth }, (_, i) => `Day ${String(i + 1).padStart(2, '0')}`);

  const header: string[] = [
    'Month',
    'Emp Code',
    'Employee Name',
    'Role',
    'Project',
    'Tower',
    ...dayHeaders,
    'Present Days',
    'Half Days',
    'Absent Days',
    'Effective Days Worked',
    'OT Hours',
    ...(hideSalary
      ? []
      : [
          'Daily Rate (INR)',
          'OT Rate/Hr (INR)',
          'Gross Wages (INR)',
          'Overtime Pay (INR)',
          'Total Wages Earned (INR)',
        ]),
    'Daily Food Adv (INR)',
    'Weekly Food Adv (INR)',
    'Cash Adv (INR)',
    'Custom Adv (INR)',
    'Total Advances (INR)',
    ...(hideSalary ? [] : ['Salary Settled (INR)', 'Net Payable (INR)']),
  ];

  const lines = [header.map(escapeCsvCell).join(',')];

  let totalPresent = 0;
  let totalHalf = 0;
  let totalAbsent = 0;
  let totalEffective = 0;
  let totalOtHours = 0;
  let totalGrossWages = 0;
  let totalOvertimePay = 0;
  let totalEarned = 0;
  let totalDailyFood = 0;
  let totalWeeklyFood = 0;
  let totalCashAdv = 0;
  let totalCustomAdv = 0;
  let totalAdvances = 0;
  let totalSettled = 0;
  let totalNetPayable = 0;

  for (const row of matrix.rows) {
    const emp = row.employee;
    const pay = computeEmployeePayroll(
      emp,
      filteredAttendance,
      advances,
      settlements,
      { start: monthStart, end: monthEnd }
    );

    totalPresent += row.presentDays;
    totalHalf += row.halfDays;
    totalAbsent += row.absentDays;
    totalEffective += row.effectiveDays;
    totalOtHours += row.overtimeHours;
    totalGrossWages += pay.grossWages;
    totalOvertimePay += pay.overtimePay;
    totalEarned += pay.totalEarned;
    totalDailyFood += pay.dailyFoodAdvance;
    totalWeeklyFood += pay.weeklyFoodAdvance;
    totalCashAdv += pay.cashAdvance;
    totalCustomAdv += pay.customAdvance;
    totalAdvances += pay.totalAdvances;
    totalSettled += pay.totalSettled;
    totalNetPayable += pay.netPayable;

    const dayCells = Array.from({ length: daysInMonth }, (_, i) => {
      const st = row.dayStatuses[i + 1];
      if (st === 'present') return 'P';
      if (st === 'half_day') return 'HD';
      if (st === 'absent') return 'A';
      return '-';
    });

    const csvRow: Array<string | number> = [
      monthLabel,
      emp.empCode,
      emp.fullName,
      emp.role,
      emp.currentProjectName || 'Unassigned',
      emp.currentTowerName || 'All Towers',
      ...dayCells,
      row.presentDays,
      row.halfDays,
      row.absentDays,
      row.effectiveDays,
      row.overtimeHours,
      ...(hideSalary
        ? []
        : [
            emp.dailyRate,
            emp.overtimeRate,
            pay.grossWages,
            pay.overtimePay,
            pay.totalEarned,
          ]),
      pay.dailyFoodAdvance,
      pay.weeklyFoodAdvance,
      pay.cashAdvance,
      pay.customAdvance,
      pay.totalAdvances,
      ...(hideSalary ? [] : [pay.totalSettled, pay.netPayable]),
    ];

    lines.push(csvRow.map(escapeCsvCell).join(','));
  }

  const totalRow: Array<string | number> = [
    monthLabel,
    'TOTAL',
    `${matrix.rows.length} Employees`,
    '',
    '',
    '',
    ...Array.from({ length: daysInMonth }, () => ''),
    totalPresent,
    totalHalf,
    totalAbsent,
    totalEffective,
    totalOtHours,
    ...(hideSalary ? [] : ['', '', totalGrossWages, totalOvertimePay, totalEarned]),
    totalDailyFood,
    totalWeeklyFood,
    totalCashAdv,
    totalCustomAdv,
    totalAdvances,
    ...(hideSalary ? [] : [totalSettled, totalNetPayable]),
  ];

  lines.push(totalRow.map(escapeCsvCell).join(','));

  return {
    csv: `\uFEFF${lines.join('\n')}`,
    fileName: `AVY_INFRA_Attendance_Payroll_${yearMonth}.csv`,
    rowCount: matrix.rows.length,
    monthLabel,
  };
}

export interface IndividualPaymentDetails {
  summary: EmployeePayrollSummary;
  attendanceEntries: AttendanceRecord[];
  advanceEntries: Array<AdvanceEntry & { categoryLabel: string }>;
  settlementEntries: SettlementEntry[];
  categoryTotals: Array<{ key: string; label: string; amount: number; count: number }>;
  digitalTxnCount: number;
  proofsCount: number;
}

export function computeIndividualEmployeePaymentDetails(params: {
  employee: Employee;
  attendance: AttendanceRecord[];
  advances: AdvanceEntry[];
  settlements: SettlementEntry[];
  dateRange?: { start?: string; end?: string };
}): IndividualPaymentDetails {
  const { employee, attendance, advances, settlements, dateRange } = params;
  const inRange = (dateStr: string) => {
    if (dateRange?.start && dateStr < dateRange.start) return false;
    if (dateRange?.end && dateStr > dateRange.end) return false;
    return true;
  };

  const summary = computeEmployeePayroll(employee, attendance, advances, settlements, dateRange);

  const attendanceEntries = attendance
    .filter((rec) => rec.employeeId === employee.id && inRange(rec.date))
    .sort((a, b) => b.date.localeCompare(a.date));

  const advanceEntries = advances
    .filter((adv) => adv.employeeId === employee.id && inRange(adv.date))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    .map((adv) => ({
      ...adv,
      categoryLabel: getAdvanceCategoryLabel(adv),
    }));

  const settlementEntries = settlements
    .filter((stl) => stl.employeeId === employee.id && inRange(stl.settledDate))
    .sort((a, b) => b.settledDate.localeCompare(a.settledDate) || b.createdAt.localeCompare(a.createdAt));

  const catMap = new Map<string, { key: string; label: string; amount: number; count: number }>();
  for (const adv of advanceEntries) {
    const key = adv.advanceType === 'custom' ? `custom:${adv.categoryLabel.toLowerCase()}` : adv.advanceType;
    const prev = catMap.get(key) || { key, label: adv.categoryLabel, amount: 0, count: 0 };
    prev.amount += adv.amount;
    prev.count += 1;
    catMap.set(key, prev);
  }

  const categoryTotals = Array.from(catMap.values()).sort((a, b) => b.amount - a.amount);

  const digitalTxnCount =
    advanceEntries.filter((a) => a.paymentMode !== 'cash' || Boolean(a.transactionId?.trim())).length +
    settlementEntries.filter((s) => s.paymentMode !== 'cash' || Boolean(s.transactionId?.trim())).length;

  const proofsCount =
    advanceEntries.filter((a) => Boolean(a.proofImageDataUrl)).length +
    settlementEntries.filter((s) => Boolean(s.proofImageDataUrl)).length;

  return {
    summary,
    attendanceEntries,
    advanceEntries,
    settlementEntries,
    categoryTotals,
    digitalTxnCount,
    proofsCount,
  };
}

export interface MonthlyEmployeeAttendanceRow {
  employee: Employee;
  dayStatuses: Record<number, AttendanceStatus | undefined>;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  effectiveDays: number;
  overtimeHours: number;
  totalWagesEarned: number;
}

export interface MonthlyAttendanceMatrix {
  yearMonth: string;
  monthLabel: string;
  daysInMonth: number;
  rows: MonthlyEmployeeAttendanceRow[];
}

export function getDaysInYearMonth(yearMonth: string): number {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || 1;
  return new Date(y, m, 0).getDate();
}

export function formatYearMonthLabel(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return yearMonth;
  const dt = new Date(y, m - 1, 1);
  return dt.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function computeMonthlyAttendanceMatrix(
  employees: Employee[],
  attendanceRecords: AttendanceRecord[],
  yearMonth: string,
  projectIdFilter?: string
): MonthlyAttendanceMatrix {
  const daysInMonth = getDaysInYearMonth(yearMonth);
  const monthLabel = formatYearMonthLabel(yearMonth);

  const monthRecords = attendanceRecords.filter((rec) => {
    if (!rec.date.startsWith(yearMonth)) return false;
    if (projectIdFilter && projectIdFilter !== 'all' && rec.projectId !== projectIdFilter) {
      return false;
    }
    return true;
  });

  const rows: MonthlyEmployeeAttendanceRow[] = employees.map((emp) => {
    const dayStatuses: Record<number, AttendanceStatus | undefined> = {};
    let presentDays = 0;
    let halfDays = 0;
    let absentDays = 0;
    let overtimeHours = 0;
    let totalWagesEarned = 0;

    for (const rec of monthRecords) {
      if (rec.employeeId !== emp.id) continue;
      const dayNum = parseInt(rec.date.slice(8, 10), 10);
      if (dayNum >= 1 && dayNum <= daysInMonth) {
        dayStatuses[dayNum] = rec.status;
      }
      if (rec.status === 'present') presentDays += 1;
      else if (rec.status === 'half_day') halfDays += 1;
      else absentDays += 1;
      overtimeHours += rec.overtimeHours || 0;
      totalWagesEarned += (rec.dailyWageEarned || 0) + (rec.overtimePayEarned || 0);
    }

    return {
      employee: emp,
      dayStatuses,
      presentDays,
      halfDays,
      absentDays,
      effectiveDays: presentDays + halfDays * 0.5,
      overtimeHours,
      totalWagesEarned,
    };
  });

  return {
    yearMonth,
    monthLabel,
    daysInMonth,
    rows,
  };
}

export function formatINR(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(Math.round(amount));
  return `${sign}₹${abs.toLocaleString('en-IN')}`;
}

/**
 * Sanitizes phone numbers for WhatsApp deep links (defaults 10-digit Indian numbers to +91).
 */
export function sanitizeWhatsappPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsappUrl(phone: string, message: string): string {
  const cleanPhone = sanitizeWhatsappPhone(phone);
  const encoded = encodeURIComponent(message);
  return cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildMailtoUrl(email: string, subject: string, body: string): string {
  const cleanEmail = email.trim();
  const params = new URLSearchParams({
    subject: subject || 'AVY INFRA Operations Report',
    body,
  });
  return `mailto:${encodeURIComponent(cleanEmail)}?${params.toString().replace(/\+/g, '%20')}`;
}

export function formatAdvanceWhatsappMessage(
  advance: Pick<
    AdvanceEntry,
    | 'empCode'
    | 'employeeName'
    | 'advanceType'
    | 'customCategory'
    | 'amount'
    | 'date'
    | 'paymentMode'
    | 'paymentApp'
    | 'transactionId'
    | 'upiId'
    | 'notes'
  >,
  updatedNetBalance: number,
  companyName = 'AVY INFRA',
  options?: { hideNetBalance?: boolean }
): string {
  const modeLabel = advance.paymentApp?.trim()
    ? `${advance.paymentMode.toUpperCase()} · ${advance.paymentApp.trim()}`
    : advance.paymentMode.toUpperCase();
  const lines = [
    `*${companyName} — Advance Payment Receipt*`,
    `Employee: ${advance.employeeName} (${advance.empCode})`,
    `Date: ${advance.date}`,
    `Type: ${getAdvanceCategoryLabel(advance)}`,
    `Amount Given: ${formatINR(advance.amount)} (${modeLabel})`,
  ];
  if (advance.transactionId?.trim()) {
    lines.push(`Txn ID / UTR: ${advance.transactionId.trim()}`);
  }
  if (advance.upiId?.trim()) {
    lines.push(`UPI / Bank Ref: ${advance.upiId.trim()}`);
  }
  if (!options?.hideNetBalance) {
    lines.push(`Current Net Payable Balance: ${formatINR(updatedNetBalance)}`);
  }
  if (advance.notes?.trim()) {
    lines.push(`Note: ${advance.notes.trim()}`);
  }
  lines.push(`— ${companyName} Site Accounts`);
  return lines.join('\n');
}

export function formatPaymentSummaryWhatsappMessage(
  summary: EmployeePayrollSummary,
  periodLabel: string,
  companyName = 'AVY INFRA'
): string {
  const customTxt =
    summary.customAdvance > 0 ? ` | Custom Adv: ${formatINR(summary.customAdvance)}` : '';
  return [
    `*${companyName} — Payment Statement (${periodLabel})*`,
    `Employee: ${summary.employee.fullName} (${summary.employee.empCode})`,
    `Role: ${summary.employee.role} | Daily Rate: ${formatINR(summary.employee.dailyRate)}`,
    `Days Worked: ${summary.effectiveDaysWorked} days (P:${summary.presentDays} / HD:${summary.halfDays} / A:${summary.absentDays})`,
    `Gross Wages: ${formatINR(summary.grossWages)}`,
    `Overtime (${summary.overtimeHours} hrs): ${formatINR(summary.overtimePay)}`,
    `Total Earned: ${formatINR(summary.totalEarned)}`,
    `Advances (${summary.advanceCount}) — Daily Food: ${formatINR(summary.dailyFoodAdvance)} | Weekly Food: ${formatINR(summary.weeklyFoodAdvance)} | Cash Adv: ${formatINR(summary.cashAdvance)}${customTxt}`,
    `Total Advances Given: ${formatINR(summary.totalAdvances)}`,
    `Already Settled: ${formatINR(summary.totalSettled)}`,
    `Total Cash Paid Out (Adv + Settled): ${formatINR(summary.totalDisbursed)}`,
    `Total Worker Expenses (Wages + Adv): ${formatINR(summary.totalEmployeeExpenses)}`,
    `*Net Payable Balance: ${formatINR(summary.netPayable)}*`,
    `— ${companyName} Accounts`,
  ].join('\n');
}

export function formatAttendanceWhatsappMessage(
  date: string,
  projectName: string,
  records: AttendanceRecord[],
  companyName = 'AVY INFRA'
): string {
  const present = records.filter((r) => r.status === 'present').length;
  const halfDay = records.filter((r) => r.status === 'half_day').length;
  const absent = records.filter((r) => r.status === 'absent').length;

  const lines = [
    `*${companyName} — Daily Attendance Report*`,
    `Date: ${date} | Site: ${projectName || 'All Sites'}`,
    `Summary: Present ${present} | Half-Day ${halfDay} | Absent ${absent}`,
    `---`,
  ];

  for (const r of records) {
    const tag = r.status === 'present' ? 'P' : r.status === 'half_day' ? 'HD' : 'A';
    const ot = r.overtimeHours > 0 ? ` +${r.overtimeHours}h OT` : '';
    lines.push(`${r.empCode} ${r.employeeName} (${r.employeeRole}): ${tag}${ot}`);
  }

  lines.push(`— Sent via ${companyName} Operations`);
  return lines.join('\n');
}

export function formatMonthlyAttendanceWhatsappMessage(
  matrix: MonthlyAttendanceMatrix,
  siteLabel: string,
  companyName = 'AVY INFRA',
  singleEmployeeId?: string,
  options?: { hideWages?: boolean }
): string {
  const targetRows = singleEmployeeId
    ? matrix.rows.filter((r) => r.employee.id === singleEmployeeId)
    : matrix.rows;

  const lines = [
    `*${companyName} — Monthly Attendance Report (${matrix.monthLabel})*`,
    `Site: ${siteLabel || 'All Sites'}`,
    `---`,
  ];

  for (const row of targetRows) {
    const wageSuffix = options?.hideWages ? '' : ` | Earned ${formatINR(row.totalWagesEarned)}`;
    lines.push(
      `${row.employee.empCode} ${row.employee.fullName} (${row.employee.role}): ` +
        `Effective ${row.effectiveDays}d [P:${row.presentDays} HD:${row.halfDays} A:${row.absentDays}]` +
        `${row.overtimeHours > 0 ? ` +${row.overtimeHours}h OT` : ''}${wageSuffix}`
    );
  }

  if (singleEmployeeId && targetRows[0]) {
    const r = targetRows[0];
    const dayBreakdown: string[] = [];
    for (let d = 1; d <= matrix.daysInMonth; d++) {
      const st = r.dayStatuses[d];
      if (st) {
        const tag = st === 'present' ? 'P' : st === 'half_day' ? 'HD' : 'A';
        dayBreakdown.push(`${String(d).padStart(2, '0')}:${tag}`);
      }
    }
    if (dayBreakdown.length > 0) {
      lines.push(`Daily Log: ${dayBreakdown.join(', ')}`);
    }
  }

  lines.push(`— Sent via ${companyName} HR & Site Accounts`);
  return lines.join('\n');
}

export interface PartitionedEmployeeAdvances<T extends AdvanceEntry = AdvanceEntry> {
  dailyAdvances: T[];
  dailyTotal: number;
  weeklyAdvances: T[];
  weeklyTotal: number;
  otherAdvances: T[];
  otherTotal: number;
}

export function partitionEmployeeAdvancesByCadence<T extends AdvanceEntry>(
  entries: T[]
): PartitionedEmployeeAdvances<T> {
  const dailyAdvances: T[] = [];
  const weeklyAdvances: T[] = [];
  const otherAdvances: T[] = [];
  let dailyTotal = 0;
  let weeklyTotal = 0;
  let otherTotal = 0;

  for (const adv of entries) {
    if (adv.advanceType === 'daily_food') {
      dailyAdvances.push(adv);
      dailyTotal += adv.amount;
    } else if (adv.advanceType === 'weekly_food') {
      weeklyAdvances.push(adv);
      weeklyTotal += adv.amount;
    } else {
      otherAdvances.push(adv);
      otherTotal += adv.amount;
    }
  }

  return {
    dailyAdvances,
    dailyTotal,
    weeklyAdvances,
    weeklyTotal,
    otherAdvances,
    otherTotal,
  };
}

export type PayrollPeriodMode = 'all' | 'weekly' | 'monthly' | 'yearly' | 'custom';
export type PayrollPeriodGranularity = 'weekly' | 'monthly' | 'yearly';

export interface PayrollPeriodRangeResult {
  mode: PayrollPeriodMode;
  start?: string;
  end?: string;
  label: string;
  shortLabel: string;
}

function parseIsoYmdParts(dateStr: string): { y: number; m: number; d: number } | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return null;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

function formatUtcYmd(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortIsoDate(dateStr: string): string {
  const parts = parseIsoYmdParts(dateStr);
  if (!parts) return dateStr;
  const dt = new Date(Date.UTC(parts.y, parts.m - 1, parts.d));
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Returns Monday..Sunday calendar week bounds for any YYYY-MM-DD date string using UTC arithmetic.
 */
export function getCalendarWeekRange(dateStr: string): { start: string; end: string } {
  const parts = parseIsoYmdParts(dateStr);
  const base = parts
    ? new Date(Date.UTC(parts.y, parts.m - 1, parts.d))
    : new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()));
  const day = base.getUTCDay(); // 0=Sun, 1=Mon ... 6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const startDt = new Date(base.getTime() + diffToMon * 86400000);
  const endDt = new Date(startDt.getTime() + 6 * 86400000);
  return {
    start: formatUtcYmd(startDt),
    end: formatUtcYmd(endDt),
  };
}

export function computePayrollPeriodRange(params: {
  mode: PayrollPeriodMode;
  anchorDate: string;
  yearMonth: string;
  year: string;
  customStart?: string;
  customEnd?: string;
}): PayrollPeriodRangeResult {
  const { mode, anchorDate, yearMonth, year, customStart = '', customEnd = '' } = params;

  if (mode === 'weekly') {
    const { start, end } = getCalendarWeekRange(anchorDate);
    return {
      mode,
      start,
      end,
      label: `Week: ${formatShortIsoDate(start)} – ${formatShortIsoDate(end)}`,
      shortLabel: `${start} → ${end}`,
    };
  }

  if (mode === 'monthly') {
    const cleanYm = /^\d{4}-\d{2}$/.test(yearMonth)
      ? yearMonth
      : anchorDate.slice(0, 7);
    const days = getDaysInYearMonth(cleanYm);
    const start = `${cleanYm}-01`;
    const end = `${cleanYm}-${String(days).padStart(2, '0')}`;
    const label = formatYearMonthLabel(cleanYm);
    return {
      mode,
      start,
      end,
      label,
      shortLabel: label,
    };
  }

  if (mode === 'yearly') {
    const cleanYear = /^\d{4}$/.test(year) ? year : anchorDate.slice(0, 4);
    return {
      mode,
      start: `${cleanYear}-01-01`,
      end: `${cleanYear}-12-31`,
      label: `Year ${cleanYear}`,
      shortLabel: cleanYear,
    };
  }

  if (mode === 'custom') {
    const s = customStart.trim() || undefined;
    const e = customEnd.trim() || undefined;
    const label = s || e ? `${s || 'Start'} to ${e || 'Today'}` : 'All Recorded Days';
    return {
      mode,
      start: s,
      end: e,
      label,
      shortLabel: label,
    };
  }

  return {
    mode: 'all',
    start: undefined,
    end: undefined,
    label: 'All Recorded Days',
    shortLabel: 'All-Time',
  };
}

export function shiftPayrollPeriodAnchor(params: {
  mode: PayrollPeriodGranularity;
  anchorDate: string;
  yearMonth: string;
  year: string;
  delta: -1 | 1;
}): { anchorDate: string; yearMonth: string; year: string } {
  const { mode, anchorDate, yearMonth, year, delta } = params;

  if (mode === 'weekly') {
    const parts = parseIsoYmdParts(anchorDate) || { y: 2026, m: 12, d: 1 };
    const shifted = new Date(Date.UTC(parts.y, parts.m - 1, parts.d) + delta * 7 * 86400000);
    const nextDate = formatUtcYmd(shifted);
    return {
      anchorDate: nextDate,
      yearMonth: nextDate.slice(0, 7),
      year: nextDate.slice(0, 4),
    };
  }

  if (mode === 'monthly') {
    const [yStr, mStr] = (/^\d{4}-\d{2}$/.test(yearMonth) ? yearMonth : anchorDate.slice(0, 7)).split('-');
    const y = Number(yStr) || 2026;
    const m = Number(mStr) || 1;
    const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
    const nextYm = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    return {
      anchorDate: `${nextYm}-01`,
      yearMonth: nextYm,
      year: String(dt.getUTCFullYear()),
    };
  }

  const baseYear = /^\d{4}$/.test(year) ? Number(year) : Number(anchorDate.slice(0, 4)) || 2026;
  const nextYear = String(Math.max(2000, Math.min(2100, baseYear + delta)));
  const monthPart = (/^\d{4}-\d{2}$/.test(yearMonth) ? yearMonth : anchorDate.slice(0, 7)).slice(5, 7) || '01';
  return {
    anchorDate: `${nextYear}-${monthPart}-01`,
    yearMonth: `${nextYear}-${monthPart}`,
    year: nextYear,
  };
}

export function listAvailablePayrollYears(params: {
  attendance: AttendanceRecord[];
  advances: AdvanceEntry[];
  settlements: SettlementEntry[];
  anchorYear?: string;
}): string[] {
  const set = new Set<string>();
  if (params.anchorYear && /^\d{4}$/.test(params.anchorYear)) {
    set.add(params.anchorYear);
  } else {
    set.add(String(new Date().getFullYear()));
  }
  for (const a of params.attendance) {
    if (/^\d{4}/.test(a.date)) set.add(a.date.slice(0, 4));
  }
  for (const adv of params.advances) {
    if (/^\d{4}/.test(adv.date)) set.add(adv.date.slice(0, 4));
  }
  for (const s of params.settlements) {
    if (/^\d{4}/.test(s.settledDate)) set.add(s.settledDate.slice(0, 4));
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export interface PeriodWorkerPaymentItem {
  employee: Employee;
  effectiveDaysWorked: number;
  overtimeHours: number;
  totalEarned: number;
  totalAdvances: number;
  totalSettled: number;
  totalEmployeeExpenses: number;
  netPayable: number;
}

export interface PayrollPeriodBucket {
  periodKey: string;
  periodLabel: string;
  start: string;
  end: string;
  activeWorkerCount: number;
  daysWorked: number;
  overtimeHours: number;
  wagesEarned: number;
  dailyFoodAdvance: number;
  weeklyFoodAdvance: number;
  cashAndCustomAdvance: number;
  totalAdvances: number;
  totalSettled: number;
  totalDisbursed: number;
  totalEmployeeExpenses: number;
  netPayable: number;
  workerPayments: PeriodWorkerPaymentItem[];
}

export interface PayrollPeriodBreakdownResult {
  granularity: PayrollPeriodGranularity;
  buckets: PayrollPeriodBucket[];
  totals: {
    periodCount: number;
    daysWorked: number;
    overtimeHours: number;
    wagesEarned: number;
    totalAdvances: number;
    totalSettled: number;
    totalDisbursed: number;
    totalEmployeeExpenses: number;
    netPayable: number;
  };
}

function getBucketMeta(
  dateStr: string,
  granularity: PayrollPeriodGranularity
): { key: string; label: string; start: string; end: string } | null {
  const parts = parseIsoYmdParts(dateStr);
  if (!parts) return null;

  if (granularity === 'weekly') {
    const { start, end } = getCalendarWeekRange(dateStr);
    return {
      key: start,
      label: `${formatShortIsoDate(start)} – ${formatShortIsoDate(end)}`,
      start,
      end,
    };
  }

  if (granularity === 'monthly') {
    const ym = dateStr.slice(0, 7);
    const days = getDaysInYearMonth(ym);
    return {
      key: ym,
      label: formatYearMonthLabel(ym),
      start: `${ym}-01`,
      end: `${ym}-${String(days).padStart(2, '0')}`,
    };
  }

  const yr = dateStr.slice(0, 4);
  return {
    key: yr,
    label: `Year ${yr}`,
    start: `${yr}-01-01`,
    end: `${yr}-12-31`,
  };
}

export function computePayrollPeriodBreakdown(params: {
  employees: Employee[];
  attendance: AttendanceRecord[];
  advances: AdvanceEntry[];
  settlements: SettlementEntry[];
  granularity: PayrollPeriodGranularity;
  dateRange?: { start?: string; end?: string };
  projectId?: string;
  towerId?: string;
  search?: string;
}): PayrollPeriodBreakdownResult {
  const {
    employees,
    attendance,
    advances,
    settlements,
    granularity,
    dateRange,
    projectId = 'all',
    towerId = 'all',
    search = '',
  } = params;

  const q = search.trim().toLowerCase();
  const scopedEmployees = employees.filter((emp) => {
    if (projectId !== 'all' && emp.currentProjectId !== projectId) return false;
    if (towerId !== 'all' && emp.currentTowerId !== towerId) return false;
    if (q) {
      const hay = `${emp.fullName} ${emp.empCode} ${emp.role} ${emp.currentProjectName || ''} ${
        emp.currentTowerName || ''
      }`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const empMap = new Map<string, Employee>(scopedEmployees.map((e) => [e.id, e]));
  const inRange = (dateStr: string) => {
    if (dateRange?.start && dateStr < dateRange.start) return false;
    if (dateRange?.end && dateStr > dateRange.end) return false;
    return true;
  };

  interface MutableBucket {
    meta: { key: string; label: string; start: string; end: string };
    daysWorked: number;
    overtimeHours: number;
    wagesEarned: number;
    dailyFoodAdvance: number;
    weeklyFoodAdvance: number;
    cashAndCustomAdvance: number;
    totalAdvances: number;
    totalSettled: number;
    workerMap: Map<string, PeriodWorkerPaymentItem>;
  }

  const bucketMap = new Map<string, MutableBucket>();
  const ensureBucket = (dateStr: string): MutableBucket | null => {
    const meta = getBucketMeta(dateStr, granularity);
    if (!meta) return null;
    let b = bucketMap.get(meta.key);
    if (!b) {
      b = {
        meta,
        daysWorked: 0,
        overtimeHours: 0,
        wagesEarned: 0,
        dailyFoodAdvance: 0,
        weeklyFoodAdvance: 0,
        cashAndCustomAdvance: 0,
        totalAdvances: 0,
        totalSettled: 0,
        workerMap: new Map(),
      };
      bucketMap.set(meta.key, b);
    }
    return b;
  };

  const ensureWorker = (b: MutableBucket, emp: Employee): PeriodWorkerPaymentItem => {
    let w = b.workerMap.get(emp.id);
    if (!w) {
      w = {
        employee: emp,
        effectiveDaysWorked: 0,
        overtimeHours: 0,
        totalEarned: 0,
        totalAdvances: 0,
        totalSettled: 0,
        totalEmployeeExpenses: 0,
        netPayable: 0,
      };
      b.workerMap.set(emp.id, w);
    }
    return w;
  };

  for (const rec of attendance) {
    const emp = empMap.get(rec.employeeId);
    if (!emp || !inRange(rec.date)) continue;
    const b = ensureBucket(rec.date);
    if (!b) continue;
    const w = ensureWorker(b, emp);
    const dayVal = rec.status === 'present' ? 1 : rec.status === 'half_day' ? 0.5 : 0;
    const earned = (rec.dailyWageEarned || 0) + (rec.overtimePayEarned || 0);
    b.daysWorked += dayVal;
    b.overtimeHours += rec.overtimeHours || 0;
    b.wagesEarned += earned;
    w.effectiveDaysWorked += dayVal;
    w.overtimeHours += rec.overtimeHours || 0;
    w.totalEarned += earned;
  }

  for (const adv of advances) {
    const emp = empMap.get(adv.employeeId);
    if (!emp || !inRange(adv.date)) continue;
    const b = ensureBucket(adv.date);
    if (!b) continue;
    const w = ensureWorker(b, emp);
    if (adv.advanceType === 'daily_food') b.dailyFoodAdvance += adv.amount;
    else if (adv.advanceType === 'weekly_food') b.weeklyFoodAdvance += adv.amount;
    else b.cashAndCustomAdvance += adv.amount;
    b.totalAdvances += adv.amount;
    w.totalAdvances += adv.amount;
  }

  for (const stl of settlements) {
    const emp = empMap.get(stl.employeeId);
    if (!emp || !inRange(stl.settledDate)) continue;
    const b = ensureBucket(stl.settledDate);
    if (!b) continue;
    const w = ensureWorker(b, emp);
    b.totalSettled += stl.netPaid;
    w.totalSettled += stl.netPaid;
  }

  const buckets: PayrollPeriodBucket[] = Array.from(bucketMap.values())
    .sort((a, b) => b.meta.key.localeCompare(a.meta.key))
    .map((b) => {
      const workerPayments = Array.from(b.workerMap.values())
        .map((w) => ({
          ...w,
          totalEmployeeExpenses: w.totalEarned + w.totalAdvances,
          netPayable: w.totalEarned - w.totalAdvances - w.totalSettled,
        }))
        .sort(
          (a, bItem) =>
            bItem.totalEmployeeExpenses - a.totalEmployeeExpenses ||
            a.employee.fullName.localeCompare(bItem.employee.fullName)
        );

      return {
        periodKey: b.meta.key,
        periodLabel: b.meta.label,
        start: b.meta.start,
        end: b.meta.end,
        activeWorkerCount: workerPayments.length,
        daysWorked: b.daysWorked,
        overtimeHours: b.overtimeHours,
        wagesEarned: b.wagesEarned,
        dailyFoodAdvance: b.dailyFoodAdvance,
        weeklyFoodAdvance: b.weeklyFoodAdvance,
        cashAndCustomAdvance: b.cashAndCustomAdvance,
        totalAdvances: b.totalAdvances,
        totalSettled: b.totalSettled,
        totalDisbursed: b.totalAdvances + b.totalSettled,
        totalEmployeeExpenses: b.wagesEarned + b.totalAdvances,
        netPayable: b.wagesEarned - b.totalAdvances - b.totalSettled,
        workerPayments,
      };
    });

  const totals = {
    periodCount: buckets.length,
    daysWorked: 0,
    overtimeHours: 0,
    wagesEarned: 0,
    totalAdvances: 0,
    totalSettled: 0,
    totalDisbursed: 0,
    totalEmployeeExpenses: 0,
    netPayable: 0,
  };

  for (const b of buckets) {
    totals.daysWorked += b.daysWorked;
    totals.overtimeHours += b.overtimeHours;
    totals.wagesEarned += b.wagesEarned;
    totals.totalAdvances += b.totalAdvances;
    totals.totalSettled += b.totalSettled;
    totals.totalDisbursed += b.totalDisbursed;
    totals.totalEmployeeExpenses += b.totalEmployeeExpenses;
    totals.netPayable += b.netPayable;
  }

  return { granularity, buckets, totals };
}

export function buildPaymentDeletionAuditLog(params: {
  id: string;
  ownerId: string;
  recordType: PaymentDeletionRecordType;
  recordId: string;
  employeeId: string;
  empCode: string;
  employeeName: string;
  entryDate: string;
  amount: number;
  paymentMode?: string;
  categoryLabel: string;
  entrySummary: string;
  deletedByName: string;
  deletedByRole: 'admin' | 'supervisor';
  deletedByEmail?: string;
  nowIso?: string;
}): PaymentDeletionAuditLog {
  const nowIso = params.nowIso || new Date().toISOString();
  const deletedDate = /^\d{4}-\d{2}-\d{2}/.test(nowIso)
    ? nowIso.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  return {
    id: params.id,
    ownerId: params.ownerId,
    recordType: params.recordType,
    recordId: params.recordId,
    employeeId: params.employeeId,
    empCode: String(params.empCode || 'EMP').slice(0, 32),
    employeeName: String(params.employeeName || 'Worker').slice(0, 100),
    entryDate: String(params.entryDate || deletedDate).slice(0, 24),
    amount: Number.isFinite(params.amount) ? Math.round(params.amount) : 0,
    paymentMode: params.paymentMode ? String(params.paymentMode).slice(0, 32) : '',
    categoryLabel: String(params.categoryLabel || 'Payment Entry').slice(0, 80),
    entrySummary: String(params.entrySummary || '').slice(0, 300),
    deletedAt: nowIso.slice(0, 40),
    deletedDate,
    deletedByName: String(params.deletedByName || 'Admin').slice(0, 100),
    deletedByRole: params.deletedByRole,
    deletedByEmail: params.deletedByEmail ? String(params.deletedByEmail).slice(0, 120) : '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function buildPaymentDeletionAuditCsv(logs: PaymentDeletionAuditLog[]): string {
  const headers = [
    'Deletion Date',
    'Deletion Timestamp',
    'Deleted By',
    'Role',
    'Admin Email',
    'Record Type',
    'Emp Code',
    'Worker Name',
    'Original Entry Date',
    'Category',
    'Amount (INR)',
    'Payment Mode',
    'Summary',
    'Deleted Record ID',
  ];
  const rows = logs.map((l) => [
    l.deletedDate,
    l.deletedAt,
    l.deletedByName,
    l.deletedByRole.toUpperCase(),
    l.deletedByEmail || '',
    l.recordType,
    l.empCode,
    l.employeeName,
    l.entryDate,
    l.categoryLabel,
    l.amount,
    l.paymentMode || '',
    l.entrySummary,
    l.recordId,
  ]);
  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}



