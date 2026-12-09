import type {
  AdvanceEntry,
  AttendanceRecord,
  Employee,
  SettlementEntry,
} from '../types/avy';
import { getCalendarWeekRange } from './payroll';

export type PaymentStatementGranularity = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface PaymentStatementRow {
  periodKey: string;
  periodLabel: string;
  start: string;
  end: string;
  employeeId: string;
  empCode: string;
  employeeName: string;
  employeeRole: string;
  projectName: string;
  towerName: string;
  daysWorked: number;
  overtimeHours: number;
  grossWages: number;
  overtimePay: number;
  totalEarned: number;
  dailyFoodAdvance: number;
  weeklyFoodAdvance: number;
  cashAndCustomAdvance: number;
  totalAdvances: number;
  totalSettled: number;
  totalDisbursed: number;
  netPayable: number;
}

export interface PaymentStatementResult {
  granularity: PaymentStatementGranularity;
  rows: PaymentStatementRow[];
  totals: {
    rowCount: number;
    daysWorked: number;
    overtimeHours: number;
    grossWages: number;
    overtimePay: number;
    totalEarned: number;
    dailyFoodAdvance: number;
    weeklyFoodAdvance: number;
    cashAndCustomAdvance: number;
    totalAdvances: number;
    totalSettled: number;
    totalDisbursed: number;
    netPayable: number;
  };
}

function parseIsoParts(dateStr: string): { y: number; m: number; d: number } | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return null;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function formatShortDate(dateStr: string): string {
  const parts = parseIsoParts(dateStr);
  if (!parts) return dateStr;
  const dt = new Date(Date.UTC(parts.y, parts.m - 1, parts.d));
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function getStatementBucket(
  dateStr: string,
  granularity: PaymentStatementGranularity
): { key: string; label: string; start: string; end: string } | null {
  const parts = parseIsoParts(dateStr);
  if (!parts) return null;
  const ymd = dateStr.slice(0, 10);

  if (granularity === 'daily') {
    return {
      key: ymd,
      label: formatShortDate(ymd),
      start: ymd,
      end: ymd,
    };
  }

  if (granularity === 'weekly') {
    const { start, end } = getCalendarWeekRange(ymd);
    return {
      key: start,
      label: `${formatShortDate(start)} – ${formatShortDate(end)}`,
      start,
      end,
    };
  }

  if (granularity === 'monthly') {
    const ym = ymd.slice(0, 7);
    const maxDay = daysInMonth(ym);
    return {
      key: ym,
      label: formatMonthLabel(ym),
      start: `${ym}-01`,
      end: `${ym}-${String(maxDay).padStart(2, '0')}`,
    };
  }

  const yr = ymd.slice(0, 4);
  return {
    key: yr,
    label: `Year ${yr}`,
    start: `${yr}-01-01`,
    end: `${yr}-12-31`,
  };
}

export function buildEmployeePaymentStatement(params: {
  employees: Employee[];
  attendance: AttendanceRecord[];
  advances: AdvanceEntry[];
  settlements: SettlementEntry[];
  granularity: PaymentStatementGranularity;
  employeeId?: string;
  projectId?: string;
  towerId?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
}): PaymentStatementResult {
  const {
    employees,
    attendance,
    advances,
    settlements,
    granularity,
    employeeId = 'all',
    projectId = 'all',
    towerId = 'all',
    startDate,
    endDate,
    search = '',
  } = params;

  const q = search.trim().toLowerCase();
  const scopedEmployees = employees.filter((emp) => {
    if (employeeId !== 'all' && emp.id !== employeeId) return false;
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
  const inDateRange = (d: string) => {
    const ymd = d.slice(0, 10);
    if (startDate && ymd < startDate) return false;
    if (endDate && ymd > endDate) return false;
    return true;
  };

  const rowMap = new Map<string, PaymentStatementRow>();
  const ensureRow = (dateStr: string, emp: Employee): PaymentStatementRow | null => {
    const bucket = getStatementBucket(dateStr, granularity);
    if (!bucket) return null;
    const key = `${bucket.key}__${emp.id}`;
    let row = rowMap.get(key);
    if (!row) {
      row = {
        periodKey: bucket.key,
        periodLabel: bucket.label,
        start: bucket.start,
        end: bucket.end,
        employeeId: emp.id,
        empCode: emp.empCode,
        employeeName: emp.fullName,
        employeeRole: emp.role,
        projectName: emp.currentProjectName || '',
        towerName: emp.currentTowerName || '',
        daysWorked: 0,
        overtimeHours: 0,
        grossWages: 0,
        overtimePay: 0,
        totalEarned: 0,
        dailyFoodAdvance: 0,
        weeklyFoodAdvance: 0,
        cashAndCustomAdvance: 0,
        totalAdvances: 0,
        totalSettled: 0,
        totalDisbursed: 0,
        netPayable: 0,
      };
      rowMap.set(key, row);
    }
    return row;
  };

  for (const rec of attendance) {
    const emp = empMap.get(rec.employeeId);
    if (!emp || !inDateRange(rec.date)) continue;
    const row = ensureRow(rec.date, emp);
    if (!row) continue;
    const dayVal = rec.status === 'present' ? 1 : rec.status === 'half_day' ? 0.5 : 0;
    row.daysWorked += dayVal;
    row.overtimeHours += rec.overtimeHours || 0;
    row.grossWages += rec.dailyWageEarned || 0;
    row.overtimePay += rec.overtimePayEarned || 0;
    row.totalEarned += (rec.dailyWageEarned || 0) + (rec.overtimePayEarned || 0);
  }

  for (const adv of advances) {
    const emp = empMap.get(adv.employeeId);
    if (!emp || !inDateRange(adv.date)) continue;
    const row = ensureRow(adv.date, emp);
    if (!row) continue;
    if (adv.advanceType === 'daily_food') row.dailyFoodAdvance += adv.amount;
    else if (adv.advanceType === 'weekly_food') row.weeklyFoodAdvance += adv.amount;
    else row.cashAndCustomAdvance += adv.amount;
    row.totalAdvances += adv.amount;
  }

  for (const stl of settlements) {
    const emp = empMap.get(stl.employeeId);
    if (!emp || !inDateRange(stl.settledDate)) continue;
    const row = ensureRow(stl.settledDate, emp);
    if (!row) continue;
    row.totalSettled += stl.netPaid;
  }

  const rows = Array.from(rowMap.values())
    .map((r) => ({
      ...r,
      totalDisbursed: r.totalAdvances + r.totalSettled,
      netPayable: r.totalEarned - r.totalAdvances - r.totalSettled,
    }))
    .sort(
      (a, b) =>
        b.periodKey.localeCompare(a.periodKey) ||
        a.employeeName.localeCompare(b.employeeName)
    );

  const totals = rows.reduce(
    (acc, r) => {
      acc.rowCount += 1;
      acc.daysWorked += r.daysWorked;
      acc.overtimeHours += r.overtimeHours;
      acc.grossWages += r.grossWages;
      acc.overtimePay += r.overtimePay;
      acc.totalEarned += r.totalEarned;
      acc.dailyFoodAdvance += r.dailyFoodAdvance;
      acc.weeklyFoodAdvance += r.weeklyFoodAdvance;
      acc.cashAndCustomAdvance += r.cashAndCustomAdvance;
      acc.totalAdvances += r.totalAdvances;
      acc.totalSettled += r.totalSettled;
      acc.totalDisbursed += r.totalDisbursed;
      acc.netPayable += r.netPayable;
      return acc;
    },
    {
      rowCount: 0,
      daysWorked: 0,
      overtimeHours: 0,
      grossWages: 0,
      overtimePay: 0,
      totalEarned: 0,
      dailyFoodAdvance: 0,
      weeklyFoodAdvance: 0,
      cashAndCustomAdvance: 0,
      totalAdvances: 0,
      totalSettled: 0,
      totalDisbursed: 0,
      netPayable: 0,
    }
  );

  return { granularity, rows, totals };
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildPaymentStatementsCsv(rows: PaymentStatementRow[]): string {
  const headers = [
    'Period',
    'Start Date',
    'End Date',
    'Emp Code',
    'Employee Name',
    'Role',
    'Project',
    'Tower',
    'Days Worked',
    'OT Hours',
    'Gross Wages (INR)',
    'OT Pay (INR)',
    'Total Earned (INR)',
    'Daily Food (INR)',
    'Weekly Food (INR)',
    'Cash & Custom Adv (INR)',
    'Total Advances (INR)',
    'Settled Paid (INR)',
    'Net Payable Balance (INR)',
  ];
  const lines = rows.map((r) => [
    r.periodLabel,
    r.start,
    r.end,
    r.empCode,
    r.employeeName,
    r.employeeRole,
    r.projectName,
    r.towerName,
    r.daysWorked,
    r.overtimeHours,
    r.grossWages,
    r.overtimePay,
    r.totalEarned,
    r.dailyFoodAdvance,
    r.weeklyFoodAdvance,
    r.cashAndCustomAdvance,
    r.totalAdvances,
    r.totalSettled,
    r.netPayable,
  ]);
  return [headers, ...lines].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
