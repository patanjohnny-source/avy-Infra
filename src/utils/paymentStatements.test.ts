import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEmployeePaymentStatement, buildPaymentStatementsCsv } from './paymentStatements.ts';
import type { AdvanceEntry, AttendanceRecord, Employee, SettlementEntry } from '../types/avy.ts';

const emp1: Employee = {
  id: 'emp_1',
  ownerId: 'o1',
  empCode: 'AVY-MSN-001',
  fullName: 'Ramesh Kumar',
  role: 'Mason',
  phone: '9876543210',
  joiningDate: '2026-01-01',
  dailyRate: 1000,
  overtimeRate: 125,
  foodAllowanceDaily: 150,
  aadharRef: '1234',
  emergencyContact: '9999999999',
  currentProjectId: 'p1',
  currentProjectName: 'Skyline',
  currentTowerId: 't1',
  currentTowerName: 'Tower A',
  status: 'active',
  notes: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const attendance: AttendanceRecord[] = [
  {
    id: 'att1',
    ownerId: 'o1',
    date: '2026-12-07',
    employeeId: 'emp_1',
    empCode: 'AVY-MSN-001',
    employeeName: 'Ramesh Kumar',
    employeeRole: 'Mason',
    projectId: 'p1',
    projectName: 'Skyline',
    status: 'present',
    overtimeHours: 2,
    dailyWageEarned: 1000,
    overtimePayEarned: 250,
    notes: '',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'att2',
    ownerId: 'o1',
    date: '2026-12-08',
    employeeId: 'emp_1',
    empCode: 'AVY-MSN-001',
    employeeName: 'Ramesh Kumar',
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
    id: 'adv1',
    ownerId: 'o1',
    date: '2026-12-07',
    employeeId: 'emp_1',
    empCode: 'AVY-MSN-001',
    employeeName: 'Ramesh Kumar',
    employeePhone: '9876543210',
    advanceType: 'daily_food',
    amount: 150,
    paymentMode: 'cash',
    notes: '',
    whatsappShared: false,
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'adv2',
    ownerId: 'o1',
    date: '2026-12-08',
    employeeId: 'emp_1',
    empCode: 'AVY-MSN-001',
    employeeName: 'Ramesh Kumar',
    employeePhone: '9876543210',
    advanceType: 'cash_advance',
    amount: 400,
    paymentMode: 'upi',
    notes: '',
    whatsappShared: false,
    createdAt: '',
    updatedAt: '',
  },
];

const settlements: SettlementEntry[] = [
  {
    id: 'stl1',
    ownerId: 'o1',
    employeeId: 'emp_1',
    empCode: 'AVY-MSN-001',
    employeeName: 'Ramesh Kumar',
    periodStart: '2026-12-07',
    periodEnd: '2026-12-08',
    daysWorked: 1.5,
    grossWages: 1500,
    overtimePay: 250,
    totalAdvances: 550,
    netPaid: 500,
    paymentMode: 'upi',
    settledDate: '2026-12-08',
    notes: '',
    createdAt: '',
    updatedAt: '',
  },
];

test('daily payment statement produces per-day rows with accurate net balance', () => {
  const res = buildEmployeePaymentStatement({
    employees: [emp1],
    attendance,
    advances,
    settlements,
    granularity: 'daily',
  });
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].periodKey, '2026-12-08');
  assert.equal(res.rows[0].totalEarned, 500);
  assert.equal(res.rows[0].totalAdvances, 400);
  assert.equal(res.rows[0].totalSettled, 500);
  assert.equal(res.rows[0].netPayable, -400);
  assert.equal(res.rows[1].periodKey, '2026-12-07');
  assert.equal(res.rows[1].totalEarned, 1250);
  assert.equal(res.rows[1].netPayable, 1100);
  assert.equal(res.totals.netPayable, 700);
});

test('weekly, monthly, and yearly statements group entries accurately and export CSV', () => {
  const weekly = buildEmployeePaymentStatement({
    employees: [emp1],
    attendance,
    advances,
    settlements,
    granularity: 'weekly',
  });
  assert.equal(weekly.rows.length, 1);
  assert.equal(weekly.rows[0].daysWorked, 1.5);
  assert.equal(weekly.rows[0].netPayable, 700);

  const monthly = buildEmployeePaymentStatement({
    employees: [emp1],
    attendance,
    advances,
    settlements,
    granularity: 'monthly',
  });
  assert.equal(monthly.rows[0].periodKey, '2026-12');
  assert.equal(monthly.rows[0].totalEarned, 1750);

  const yearly = buildEmployeePaymentStatement({
    employees: [emp1],
    attendance,
    advances,
    settlements,
    granularity: 'yearly',
  });
  assert.equal(yearly.rows[0].periodKey, '2026');
  const csv = buildPaymentStatementsCsv(yearly.rows);
  assert.match(csv, /AVY-MSN-001/);
  assert.match(csv, /Ramesh Kumar/);
});
