import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authenticateWorkspaceUser,
  canAccessWorkspaceSection,
  getScopedTowers,
} from './authAccess.ts';
import type { CompanyProfile, Employee, Tower } from '../types/avy.ts';

const profile: CompanyProfile = {
  id: 'cp1',
  ownerId: 'o1',
  companyName: 'AVY INFRA',
  tagline: 'Tiling',
  address: 'Bengaluru',
  hrContact: '9999999999',
  hrEmail: 'hr@avy.in',
  gstNumber: '',
  pfEstCode: '',
  esiCode: '',
  signatoryName: 'Admin',
  adminUsername: 'admin',
  adminPassword: 'admin123',
  qcUsername: 'qc_site',
  qcPassword: 'qc999',
  tileZoneCatalog: [],
  createdAt: '',
  updatedAt: '',
};

const towers: Tower[] = [
  { id: 't1', ownerId: 'o1', projectId: 'p1', name: 'Tower A', totalFloors: 5, unitsPerFloor: 4, createdAt: '', updatedAt: '' },
  { id: 't2', ownerId: 'o1', projectId: 'p1', name: 'Tower B', totalFloors: 5, unitsPerFloor: 4, createdAt: '', updatedAt: '' },
];

const qcEmp: Employee = {
  id: 'eqc',
  ownerId: 'o1',
  empCode: 'AVY-QCC-007',
  fullName: 'Deepak Nair',
  role: 'QC Checker',
  phone: '9880011223',
  joiningDate: '2026-01-01',
  dailyRate: 1100,
  overtimeRate: 137.5,
  foodAllowanceDaily: 150,
  aadharRef: '1234',
  emergencyContact: '9999999999',
  loginPin: '1234',
  status: 'active',
  notes: '',
  createdAt: '',
  updatedAt: '',
};

test('authenticates QC Checker employee and configured QC username with correct section access', () => {
  const empRes = authenticateWorkspaceUser({
    role: 'qc',
    identifier: 'AVY-QCC-007',
    secret: '1234',
    companyProfile: profile,
    employees: [qcEmp],
    towers,
  });
  assert.equal(empRes.ok, true);
  if (empRes.ok) {
    assert.equal(empRes.session.role, 'qc');
    assert.equal(canAccessWorkspaceSection(empRes.session, 'qc_checking'), true);
    assert.equal(canAccessWorkspaceSection(empRes.session, 'projects'), true);
    assert.equal(canAccessWorkspaceSection(empRes.session, 'photo_reports'), true);
    assert.equal(canAccessWorkspaceSection(empRes.session, 'payroll'), false);
    assert.equal(getScopedTowers(empRes.session, towers).length, 2);
  }

  const portalRes = authenticateWorkspaceUser({
    role: 'qc',
    identifier: 'qc_site',
    secret: 'qc999',
    companyProfile: profile,
    employees: [qcEmp],
    towers,
  });
  assert.equal(portalRes.ok, true);
});
