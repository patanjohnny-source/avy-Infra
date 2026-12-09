import { getTodayIso } from '../data/seedData';
import type { WorkspaceSnapshot } from '../data/seedData';
import { clampString, sanitizeId, stripUndefinedDeep } from '../lib/firebase';
import type { FlatUnit, TileZoneState } from '../types/avy';
import { TILE_ZONES } from './tileZones';
import { DEFAULT_WEEKLY_EXPENSE_BUDGET } from './operations';
import { trimEmployeeBackupDocumentsForCloud } from './employeeBackup';

export function buildUidNamespacePrefix(uid: string): string {
  const cleanUid = sanitizeId(uid).slice(0, 10) || 'user';
  return `u_${cleanUid}`;
}

export function namespaceDocId(uid: string, rawId: string): string {
  const cleanRaw = sanitizeId(rawId);
  const prefix = buildUidNamespacePrefix(uid);
  if (cleanRaw.startsWith(`${prefix}_`)) {
    return cleanRaw.slice(0, 120);
  }
  return sanitizeId(`${prefix}_${cleanRaw}`).slice(0, 120);
}

function ensureMinString(val: string | undefined, minLen: number, maxLen: number, fallback: string): string {
  const clamped = clampString(val, maxLen);
  return clamped.length >= minLen ? clamped : fallback.slice(0, maxLen);
}

export interface CloudSeedPayload {
  companyProfile: {
    docId: string;
    ownerId: string;
    mutable: Record<string, unknown>;
  };
  projects: Array<{ id: string; data: Record<string, unknown> }>;
  employees: Array<{ id: string; data: Record<string, unknown> }>;
  towers: Array<{ id: string; data: Record<string, unknown> }>;
  flats: Array<{ id: string; data: Record<string, unknown> }>;
  employeeDocuments: Array<{ id: string; data: Record<string, unknown> }>;
  removedEmployees: Array<{ id: string; data: Record<string, unknown> }>;
  deployments: Array<{ id: string; data: Record<string, unknown> }>;
  assignments: Array<{ id: string; data: Record<string, unknown> }>;
  attendance: Array<{ id: string; data: Record<string, unknown> }>;
  advances: Array<{ id: string; data: Record<string, unknown> }>;
  expenses: Array<{ id: string; data: Record<string, unknown> }>;
  settlements: Array<{ id: string; data: Record<string, unknown> }>;
  dailySiteLogs: Array<{ id: string; data: Record<string, unknown> }>;
  billingDocuments: Array<{ id: string; data: Record<string, unknown> }>;
  companyDocuments: Array<{ id: string; data: Record<string, unknown> }>;
  teamMessages: Array<{ id: string; data: Record<string, unknown> }>;
  paymentDeletionLogs: Array<{ id: string; data: Record<string, unknown> }>;
  photoReports: Array<{ id: string; data: Record<string, unknown> }>;
  photoReportItems: Array<{ id: string; data: Record<string, unknown> }>;
  machineryAllotments: Array<{ id: string; data: Record<string, unknown> }>;
  flatMaterialPlans: Array<{ id: string; data: Record<string, unknown> }>;
  qcInspections: Array<{ id: string; data: Record<string, unknown> }>;
}

export function buildNamespacedCloudSeedPayload(
  uid: string,
  source: WorkspaceSnapshot,
  defaults: {
    adminUsername: string;
    adminPassword: string;
    adminEditPin: string;
    userPin: string;
  }
): CloudSeedPayload {
  const today = getTodayIso();
  const mapId = (raw: string) => namespaceDocId(uid, raw);

  const validProjectIds = new Set(source.projects.map((p) => p.id));
  const validTowerIds = new Set(
    source.towers.filter((t) => validProjectIds.has(t.projectId)).map((t) => t.id)
  );
  const validFlatIds = new Set(
    source.flats
      .filter((f) => validProjectIds.has(f.projectId) && validTowerIds.has(f.towerId))
      .map((f) => f.id)
  );
  const validEmployeeIds = new Set(source.employees.map((e) => e.id));

  const cp = source.companyProfile;
  const catalog =
    cp?.tileZoneCatalog && cp.tileZoneCatalog.length > 0 ? cp.tileZoneCatalog : TILE_ZONES;

  const companyProfile = {
    docId: sanitizeId(`company_${uid}`),
    ownerId: uid,
    mutable: stripUndefinedDeep({
      companyName: ensureMinString(cp?.companyName, 1, 120, 'AVY INFRA'),
      tagline: clampString(cp?.tagline, 160),
      address: clampString(cp?.address, 300),
      hrContact: clampString(cp?.hrContact, 40),
      hrEmail: clampString(cp?.hrEmail, 120),
      gstNumber: clampString(cp?.gstNumber, 40),
      pfEstCode: clampString(cp?.pfEstCode, 60),
      esiCode: clampString(cp?.esiCode, 60),
      signatoryName: clampString(cp?.signatoryName, 100),
      logoDataUrl: (cp?.logoDataUrl || '').slice(0, 120000),
      requireFinishBeforeNewWork: cp?.requireFinishBeforeNewWork !== false,
      adminUsername: clampString(cp?.adminUsername || defaults.adminUsername, 60),
      adminPassword: clampString(cp?.adminPassword || defaults.adminPassword, 80),
      adminEditPin: clampString(cp?.adminEditPin || defaults.adminEditPin, 24),
      ...(cp?.qcUsername ? { qcUsername: clampString(cp.qcUsername, 60) } : {}),
      ...(cp?.qcPassword ? { qcPassword: clampString(cp.qcPassword, 80) } : {}),
      supervisorCanEditAttendance: Boolean(cp?.supervisorCanEditAttendance),
      customAdvanceCategories: Array.isArray(cp?.customAdvanceCategories)
        ? cp.customAdvanceCategories.map((c) => clampString(c, 60)).filter(Boolean).slice(0, 30)
        : [],
      customExpenseCategories: Array.isArray(cp?.customExpenseCategories)
        ? cp.customExpenseCategories.map((c) => clampString(c, 60)).filter(Boolean).slice(0, 30)
        : [],
      weeklyExpenseBudget:
        typeof cp?.weeklyExpenseBudget === 'number' && Number.isFinite(cp.weeklyExpenseBudget)
          ? Math.max(0, Math.min(100000000, Math.round(cp.weeklyExpenseBudget)))
          : DEFAULT_WEEKLY_EXPENSE_BUDGET,
      idCardFrontBgDataUrl: (cp?.idCardFrontBgDataUrl || '').slice(0, 120000),
      idCardBackBgDataUrl: (cp?.idCardBackBgDataUrl || '').slice(0, 120000),
      idCardBgColor: clampString(cp?.idCardBgColor || '#ffffff', 24),
      idCardHeaderColor: clampString(cp?.idCardHeaderColor || '#0f172a', 24),
      idCardAccentColor: clampString(cp?.idCardAccentColor || '#c2410c', 24),
      idCardTextColor: clampString(cp?.idCardTextColor || '#0f172a', 24),
      idCardBgOpacity:
        typeof cp?.idCardBgOpacity === 'number' && Number.isFinite(cp.idCardBgOpacity)
          ? Math.max(0, Math.min(1, cp.idCardBgOpacity))
          : 0.22,
      ...(cp?.quotationLetterheadBgDataUrl
        ? { quotationLetterheadBgDataUrl: cp.quotationLetterheadBgDataUrl.slice(0, 240000) }
        : {}),
      ...(typeof cp?.quotationLetterheadOpacity === 'number' && Number.isFinite(cp.quotationLetterheadOpacity)
        ? { quotationLetterheadOpacity: Math.max(0, Math.min(1, cp.quotationLetterheadOpacity)) }
        : {}),
      tileZoneCatalog: stripUndefinedDeep(catalog).slice(0, 40),
    }),
  };

  const projects = source.projects.map((p) => ({
    id: mapId(p.id),
    data: stripUndefinedDeep({
      ownerId: uid,
      name: ensureMinString(p.name, 1, 120, 'Site Project'),
      location: clampString(p.location, 160),
      placeId: clampString(p.placeId, 160),
      clientName: clampString(p.clientName, 120),
      status: p.status,
      startDate: clampString(p.startDate, 24),
      finishDate: clampString(p.finishDate, 24),
      managerName: clampString(p.managerName, 100),
      managerPhone: clampString(p.managerPhone, 24),
      engineerName: clampString(p.engineerName, 100),
      engineerPhone: clampString(p.engineerPhone, 24),
    }),
  }));

  const employees = source.employees.map((e) => {
    const mappedProjId =
      e.currentProjectId && validProjectIds.has(e.currentProjectId)
        ? mapId(e.currentProjectId)
        : '';
    const mappedTowerId =
      e.currentTowerId && validTowerIds.has(e.currentTowerId)
        ? mapId(e.currentTowerId)
        : '';
    const mappedAssignedTowers = Array.isArray(e.assignedTowerIds)
      ? e.assignedTowerIds
          .filter((tid) => validTowerIds.has(tid))
          .map((tid) => mapId(tid))
          .slice(0, 30)
      : [];

    return {
      id: mapId(e.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        empCode: ensureMinString(sanitizeId(e.empCode), 3, 32, 'AVY-EMP'),
        fullName: ensureMinString(e.fullName, 1, 100, 'Site Worker'),
        role: e.role,
        phone: ensureMinString(e.phone, 7, 24, '9000000000'),
        alternatePhone: clampString(e.alternatePhone, 24),
        email: clampString(e.email, 120),
        joiningDate: ensureMinString(e.joiningDate, 8, 24, today),
        dailyRate: Math.max(0, Math.min(100000, Number(e.dailyRate) || 0)),
        overtimeRate: Math.max(0, Math.min(50000, Number(e.overtimeRate) || 0)),
        foodAllowanceDaily: Math.max(0, Math.min(10000, Number(e.foodAllowanceDaily) || 0)),
        aadharRef: clampString(e.aadharRef, 40),
        pfNumber: clampString(e.pfNumber, 60),
        esiNumber: clampString(e.esiNumber, 60),
        bloodGroup: clampString(e.bloodGroup, 12),
        emergencyContact: clampString(e.emergencyContact, 120),
        photoDataUrl: (e.photoDataUrl || '').slice(0, 120000),
        currentProjectId: mappedProjId,
        currentProjectName: mappedProjId ? clampString(e.currentProjectName, 120) : '',
        currentTowerId: mappedTowerId,
        currentTowerName: mappedTowerId ? clampString(e.currentTowerName, 80) : '',
        assignedTowerIds: mappedAssignedTowers,
        skillTags: Array.isArray(e.skillTags)
          ? e.skillTags.map((t) => clampString(t, 40)).filter(Boolean).slice(0, 20)
          : [],
        loginPin: clampString(e.loginPin || defaults.userPin, 24),
        qrToken: clampString(e.qrToken, 48),
        status: e.status,
        notes: clampString(e.notes, 400),
      }),
    };
  });

  const towers = source.towers
    .filter((t) => validProjectIds.has(t.projectId))
    .map((t) => ({
      id: mapId(t.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        projectId: mapId(t.projectId),
        name: ensureMinString(t.name, 1, 80, 'Tower'),
        totalFloors: Math.min(180, Math.max(1, Number(t.totalFloors) || 1)),
        unitsPerFloor: Math.min(50, Math.max(1, Number(t.unitsPerFloor) || 1)),
        startDate: clampString(t.startDate, 24),
        finishDate: clampString(t.finishDate, 24),
        inchargeName: clampString(t.inchargeName, 100),
        inchargePhone: clampString(t.inchargePhone, 24),
        supervisorName: clampString(t.supervisorName, 100),
        supervisorPhone: clampString(t.supervisorPhone, 24),
        engineerName: clampString(t.engineerName, 100),
        engineerPhone: clampString(t.engineerPhone, 24),
        managerName: clampString(t.managerName, 100),
        managerPhone: clampString(t.managerPhone, 24),
      }),
    }));

  const flats = source.flats
    .filter((f) => validProjectIds.has(f.projectId) && validTowerIds.has(f.towerId))
    .map((f) => {
      const remappedZones: FlatUnit['zones'] = {};
      const entries = Object.entries(f.zones || {}).slice(0, 40);
      for (const [zKey, zVal] of entries) {
        if (!zVal) continue;
        const nextZone: TileZoneState = { ...zVal };
        if (nextZone.assignedEmployeeId && validEmployeeIds.has(nextZone.assignedEmployeeId)) {
          nextZone.assignedEmployeeId = mapId(nextZone.assignedEmployeeId);
        }
        remappedZones[zKey] = nextZone;
      }

      return {
        id: mapId(f.id),
        data: stripUndefinedDeep({
          ownerId: uid,
          projectId: mapId(f.projectId),
          towerId: mapId(f.towerId),
          floorNumber: Math.min(150, Math.max(-10, Number(f.floorNumber) || 0)),
          floorLabel: clampString(f.floorLabel || `Floor ${f.floorNumber}`, 60),
          unitNumber: ensureMinString(f.unitNumber, 1, 24, 'Unit'),
          unitType: ensureMinString(f.unitType, 1, 40, '3 BHK'),
          zones: stripUndefinedDeep(remappedZones),
        }),
      };
    });

  const employeeDocuments = (source.employeeDocuments || [])
    .filter(
      (d) =>
        validEmployeeIds.has(d.employeeId) &&
        d.sizeBytes >= 1 &&
        d.sizeBytes <= 600000 &&
        Boolean(d.dataUrl) &&
        d.dataUrl.length <= 850000
    )
    .map((d) => ({
      id: mapId(d.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        employeeId: mapId(d.employeeId),
        docCategory: d.docCategory,
        title: ensureMinString(d.title, 1, 100, 'Document'),
        fileName: ensureMinString(d.fileName, 1, 160, 'document.pdf'),
        mimeType: ensureMinString(d.mimeType, 1, 80, 'application/pdf'),
        sizeBytes: d.sizeBytes,
        dataUrl: d.dataUrl,
      }),
    }));

  const deployments = source.deployments
    .filter(
      (d) =>
        validEmployeeIds.has(d.employeeId) &&
        validProjectIds.has(d.projectId) &&
        validTowerIds.has(d.towerId)
    )
    .map((d) => ({
      id: mapId(d.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        employeeId: mapId(d.employeeId),
        empCode: ensureMinString(d.empCode, 1, 32, 'EMP'),
        employeeName: ensureMinString(d.employeeName, 1, 100, 'Worker'),
        employeeRole: ensureMinString(d.employeeRole, 1, 40, 'Mason'),
        projectId: mapId(d.projectId),
        projectName: ensureMinString(d.projectName, 1, 120, 'Project'),
        towerId: mapId(d.towerId),
        towerName: ensureMinString(d.towerName, 1, 80, 'Tower'),
        fromProjectName: clampString(d.fromProjectName, 120),
        fromTowerName: clampString(d.fromTowerName, 80),
        assignedDate: ensureMinString(d.assignedDate, 8, 24, today),
        notes: clampString(d.notes, 300),
      }),
    }));

  const assignments = source.assignments
    .filter(
      (a) =>
        validProjectIds.has(a.projectId) &&
        validTowerIds.has(a.towerId) &&
        validFlatIds.has(a.flatId) &&
        validEmployeeIds.has(a.employeeId)
    )
    .map((a) => ({
      id: mapId(a.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        projectId: mapId(a.projectId),
        projectName: ensureMinString(a.projectName, 1, 120, 'Project'),
        towerId: mapId(a.towerId),
        towerName: ensureMinString(a.towerName, 1, 80, 'Tower'),
        flatId: mapId(a.flatId),
        unitNumber: ensureMinString(a.unitNumber, 1, 24, 'Unit'),
        zoneKey: ensureMinString(a.zoneKey, 1, 64, 'hall_flooring'),
        zoneLabel: ensureMinString(a.zoneLabel, 1, 80, 'Hall Flooring'),
        employeeId: mapId(a.employeeId),
        empCode: ensureMinString(a.empCode, 1, 32, 'EMP'),
        employeeName: ensureMinString(a.employeeName, 1, 100, 'Worker'),
        employeeRole: ensureMinString(a.employeeRole, 1, 40, 'Mason'),
        assignedDate: ensureMinString(a.assignedDate, 8, 24, today),
        completedDate: clampString(a.completedDate, 24),
        targetSqft: Math.max(0, Math.min(100000, Number(a.targetSqft) || 0)),
        status: a.status,
        notes: clampString(a.notes, 400),
      }),
    }));

  const attendance = source.attendance
    .filter((att) => validEmployeeIds.has(att.employeeId))
    .map((att) => ({
      id: mapId(att.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        date: ensureMinString(att.date, 8, 24, today),
        employeeId: mapId(att.employeeId),
        empCode: ensureMinString(att.empCode, 1, 32, 'EMP'),
        employeeName: ensureMinString(att.employeeName, 1, 100, 'Worker'),
        employeeRole: ensureMinString(att.employeeRole, 1, 40, 'Mason'),
        projectId: att.projectId && validProjectIds.has(att.projectId) ? mapId(att.projectId) : '',
        projectName: clampString(att.projectName, 120),
        towerId: att.towerId && validTowerIds.has(att.towerId) ? mapId(att.towerId) : '',
        towerName: clampString(att.towerName, 80),
        status: att.status,
        ...(att.inTime ? { inTime: clampString(att.inTime, 12) } : {}),
        ...(att.outTime ? { outTime: clampString(att.outTime, 12) } : {}),
        overtimeHours: Math.max(0, Math.min(24, Number(att.overtimeHours) || 0)),
        dailyWageEarned: Math.max(0, Math.min(100000, Number(att.dailyWageEarned) || 0)),
        overtimePayEarned: Math.max(0, Math.min(100000, Number(att.overtimePayEarned) || 0)),
        notes: clampString(att.notes, 300),
        ...(att.markedByRole === 'admin' || att.markedByRole === 'supervisor'
          ? { markedByRole: att.markedByRole }
          : {}),
        ...(att.markedByName !== undefined ? { markedByName: clampString(att.markedByName, 100) } : {}),
        ...(att.editedByName !== undefined ? { editedByName: clampString(att.editedByName, 100) } : {}),
        ...(att.editedAt !== undefined ? { editedAt: clampString(att.editedAt, 40) } : {}),
        ...(att.editReason !== undefined ? { editReason: clampString(att.editReason, 300) } : {}),
      }),
    }));

  const advances = source.advances
    .filter((adv) => validEmployeeIds.has(adv.employeeId))
    .map((adv) => ({
      id: mapId(adv.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        date: ensureMinString(adv.date, 8, 24, today),
        employeeId: mapId(adv.employeeId),
        empCode: ensureMinString(adv.empCode, 1, 32, 'EMP'),
        employeeName: ensureMinString(adv.employeeName, 1, 100, 'Worker'),
        employeePhone: clampString(adv.employeePhone, 24),
        projectId: adv.projectId && validProjectIds.has(adv.projectId) ? mapId(adv.projectId) : '',
        projectName: clampString(adv.projectName, 120),
        towerId: adv.towerId && validTowerIds.has(adv.towerId) ? mapId(adv.towerId) : '',
        towerName: clampString(adv.towerName, 80),
        isSundayRun: Boolean(adv.isSundayRun),
        advanceType: adv.advanceType,
        ...(adv.customCategory ? { customCategory: clampString(adv.customCategory, 60) } : {}),
        amount: Math.min(1000000, Math.max(1, Number(adv.amount) || 1)),
        paymentMode: adv.paymentMode,
        ...(adv.paymentApp ? { paymentApp: clampString(adv.paymentApp, 40) } : {}),
        ...(adv.transactionId ? { transactionId: clampString(adv.transactionId, 100) } : {}),
        ...(adv.upiId ? { upiId: clampString(adv.upiId, 120) } : {}),
        ...(adv.proofImageDataUrl ? { proofImageDataUrl: adv.proofImageDataUrl.slice(0, 240000) } : {}),
        notes: clampString(adv.notes, 300),
        whatsappShared: Boolean(adv.whatsappShared),
        ...(adv.approvalStatus ? { approvalStatus: adv.approvalStatus } : {}),
        ...(adv.approvalBatchId ? { approvalBatchId: clampString(adv.approvalBatchId, 80) } : {}),
        ...(adv.submittedByName ? { submittedByName: clampString(adv.submittedByName, 100) } : {}),
        ...(adv.submittedByRole ? { submittedByRole: adv.submittedByRole } : {}),
        ...(adv.approvedByName ? { approvedByName: clampString(adv.approvedByName, 100) } : {}),
        ...(adv.approvedAt ? { approvedAt: clampString(adv.approvedAt, 40) } : {}),
        ...(adv.approvalNote ? { approvalNote: clampString(adv.approvalNote, 300) } : {}),
      }),
    }));

  const expenses = (source.expenses || [])
    .filter((exp) => validProjectIds.has(exp.projectId))
    .map((exp) => ({
      id: mapId(exp.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        date: ensureMinString(exp.date, 8, 24, today),
        projectId: mapId(exp.projectId),
        projectName: ensureMinString(exp.projectName, 1, 120, 'Project'),
        towerId: exp.towerId && validTowerIds.has(exp.towerId) ? mapId(exp.towerId) : '',
        towerName: clampString(exp.towerName, 80),
        category: exp.category,
        ...(exp.customCategory ? { customCategory: clampString(exp.customCategory, 60) } : {}),
        description: ensureMinString(exp.description, 1, 160, 'Site Expense'),
        vendorName: clampString(exp.vendorName, 100),
        amount: Math.min(100000000, Math.max(1, Number(exp.amount) || 1)),
        paymentMode: exp.paymentMode,
        ...(exp.paymentApp ? { paymentApp: clampString(exp.paymentApp, 40) } : {}),
        ...(exp.transactionId ? { transactionId: clampString(exp.transactionId, 100) } : {}),
        ...(exp.upiId ? { upiId: clampString(exp.upiId, 120) } : {}),
        ...(exp.proofImageDataUrl ? { proofImageDataUrl: exp.proofImageDataUrl.slice(0, 240000) } : {}),
        notes: clampString(exp.notes, 300),
        ...(exp.recordedByRole ? { recordedByRole: exp.recordedByRole } : {}),
        ...(exp.recordedByName ? { recordedByName: clampString(exp.recordedByName, 100) } : {}),
        ...(exp.recordedByEmployeeId && validEmployeeIds.has(exp.recordedByEmployeeId)
          ? { recordedByEmployeeId: mapId(exp.recordedByEmployeeId) }
          : {}),
        ...(exp.toolItemsSummary ? { toolItemsSummary: clampString(exp.toolItemsSummary, 200) } : {}),
        ...(exp.billReceiptNumber ? { billReceiptNumber: clampString(exp.billReceiptNumber, 80) } : {}),
        ...(exp.reimbursementStatus ? { reimbursementStatus: exp.reimbursementStatus } : {}),
      }),
    }));

  const settlements = (source.settlements || [])
    .filter((s) => validEmployeeIds.has(s.employeeId))
    .map((s) => ({
      id: mapId(s.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        employeeId: mapId(s.employeeId),
        empCode: ensureMinString(s.empCode, 1, 32, 'EMP'),
        employeeName: ensureMinString(s.employeeName, 1, 100, 'Worker'),
        periodStart: ensureMinString(s.periodStart, 8, 24, today),
        periodEnd: ensureMinString(s.periodEnd, 8, 24, today),
        daysWorked: Math.max(0, Math.min(366, Number(s.daysWorked) || 0)),
        grossWages: Math.max(0, Math.min(10000000, Number(s.grossWages) || 0)),
        overtimePay: Math.max(0, Math.min(10000000, Number(s.overtimePay) || 0)),
        totalAdvances: Math.max(0, Math.min(10000000, Number(s.totalAdvances) || 0)),
        netPaid: Math.max(-10000000, Math.min(10000000, Number(s.netPaid) || 0)),
        paymentMode: s.paymentMode,
        ...(s.paymentApp ? { paymentApp: clampString(s.paymentApp, 40) } : {}),
        ...(s.transactionId ? { transactionId: clampString(s.transactionId, 100) } : {}),
        ...(s.upiId ? { upiId: clampString(s.upiId, 120) } : {}),
        ...(s.proofImageDataUrl ? { proofImageDataUrl: s.proofImageDataUrl.slice(0, 240000) } : {}),
        settledDate: ensureMinString(s.settledDate, 8, 24, today),
        notes: clampString(s.notes, 300),
      }),
    }));

  const dailySiteLogs = (source.dailySiteLogs || [])
    .filter((l) => validProjectIds.has(l.projectId) && validTowerIds.has(l.towerId))
    .map((l) => ({
      id: mapId(l.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        date: ensureMinString(l.date, 8, 24, today),
        projectId: mapId(l.projectId),
        projectName: ensureMinString(l.projectName, 1, 120, 'Project'),
        towerId: mapId(l.towerId),
        towerName: ensureMinString(l.towerName, 1, 80, 'Tower'),
        notes: ensureMinString(l.notes, 1, 600, 'Site progress log'),
        ...(l.photoDataUrl ? { photoDataUrl: l.photoDataUrl.slice(0, 240000) } : {}),
        loggedByRole: l.loggedByRole === 'supervisor' ? 'supervisor' : 'admin',
        loggedByName: ensureMinString(l.loggedByName, 1, 100, 'Site Staff'),
        ...(l.loggedByEmployeeId && validEmployeeIds.has(l.loggedByEmployeeId)
          ? { loggedByEmployeeId: mapId(l.loggedByEmployeeId) }
          : {}),
      }),
    }));

  const billingDocuments = (source.billingDocuments || [])
    .filter((b) => Array.isArray(b.items) && b.items.length >= 1)
    .map((b) => ({
      id: mapId(b.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        docType: b.docType,
        docNumber: ensureMinString(b.docNumber, 1, 48, 'DOC-0001'),
        issueDate: ensureMinString(b.issueDate, 8, 24, today),
        dueDate: clampString(b.dueDate, 24),
        projectId: b.projectId && validProjectIds.has(b.projectId) ? mapId(b.projectId) : '',
        projectName: clampString(b.projectName, 120),
        towerId: b.towerId && validTowerIds.has(b.towerId) ? mapId(b.towerId) : '',
        towerName: clampString(b.towerName, 80),
        clientName: ensureMinString(b.clientName, 1, 140, 'Client'),
        clientPhone: clampString(b.clientPhone, 24),
        clientEmail: clampString(b.clientEmail, 120),
        clientAddress: clampString(b.clientAddress, 300),
        clientGstin: clampString(b.clientGstin, 32),
        placeOfSupply: clampString(b.placeOfSupply, 80),
        taxMode: b.taxMode,
        items: stripUndefinedDeep(b.items).slice(0, 50),
        subtotal: Math.max(0, Number(b.subtotal) || 0),
        cgstTotal: Math.max(0, Number(b.cgstTotal) || 0),
        sgstTotal: Math.max(0, Number(b.sgstTotal) || 0),
        igstTotal: Math.max(0, Number(b.igstTotal) || 0),
        roundOff: Number(b.roundOff) || 0,
        grandTotal: Math.max(0, Number(b.grandTotal) || 0),
        amountPaid: Math.max(0, Number(b.amountPaid) || 0),
        status: b.status,
        notes: clampString(b.notes, 500),
        terms: clampString(b.terms, 800),
        whatsappShared: Boolean(b.whatsappShared),
        ...(b.useCustomLetterhead !== undefined ? { useCustomLetterhead: Boolean(b.useCustomLetterhead) } : {}),
        ...(b.hideDefaultHeader !== undefined ? { hideDefaultHeader: Boolean(b.hideDefaultHeader) } : {}),
        ...(b.letterheadBgDataUrl ? { letterheadBgDataUrl: b.letterheadBgDataUrl.slice(0, 240000) } : {}),
        ...(typeof b.letterheadBgOpacity === 'number' && Number.isFinite(b.letterheadBgOpacity)
          ? { letterheadBgOpacity: Math.max(0, Math.min(1, b.letterheadBgOpacity)) }
          : {}),
      }),
    }));

  const companyDocuments = (source.companyDocuments || []).map((d) => ({
    id: mapId(d.id),
    data: stripUndefinedDeep({
      ownerId: uid,
      source: d.source,
      docCategory: d.docCategory,
      fileFormat: d.fileFormat,
      title: ensureMinString(d.title, 1, 160, 'Company Document'),
      fileName: ensureMinString(d.fileName, 1, 180, 'document.doc'),
      mimeType: ensureMinString(d.mimeType, 1, 120, 'application/msword'),
      sizeBytes: Math.max(1, Math.min(600000, Number(d.sizeBytes) || 1024)),
      approvalStatus: d.approvalStatus === 'approved' ? 'approved' : 'draft',
      approvedByName: clampString(d.approvedByName, 100),
      approvedAt: clampString(d.approvedAt, 40),
      employeeId:
        d.employeeId && validEmployeeIds.has(d.employeeId) ? mapId(d.employeeId) : '',
      empCode: clampString(d.empCode, 32),
      employeeName: clampString(d.employeeName, 100),
      refNumber: clampString(d.refNumber, 80),
      issueDate: ensureMinString(d.issueDate, 8, 24, today),
      recipient: clampString(d.recipient, 400),
      subject: clampString(d.subject, 240),
      bodyHtml: (d.bodyHtml || '').slice(0, 120000),
      plainTextSummary: (d.plainTextSummary || '').slice(0, 20000),
      deckJson: (d.deckJson || '').slice(0, 150000),
      dataUrl: (d.dataUrl || '').slice(0, 750000),
    }),
  }));

  const teamMessages = (source.teamMessages || []).map((m) => {
    const mappedSender =
      m.senderId && validEmployeeIds.has(m.senderId) ? mapId(m.senderId) : clampString(m.senderId, 128);
    const mappedRecipient =
      m.recipientId && validEmployeeIds.has(m.recipientId)
        ? mapId(m.recipientId)
        : clampString(m.recipientId, 128);
    const mappedThreadId =
      m.channelType === 'tower' && m.towerId && validTowerIds.has(m.towerId)
        ? `channel:tower:${mapId(m.towerId)}`
        : m.channelType === 'direct' && mappedSender && mappedRecipient
          ? `dm:${[mappedSender, mappedRecipient].sort((a, b) => a.localeCompare(b)).join('__')}`
          : clampString(m.threadId, 160);

    return {
      id: mapId(m.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        threadId: mappedThreadId || 'channel:all',
        channelType: m.channelType,
        ...(m.projectId && validProjectIds.has(m.projectId) ? { projectId: mapId(m.projectId) } : {}),
        ...(m.towerId && validTowerIds.has(m.towerId) ? { towerId: mapId(m.towerId) } : {}),
        ...(m.towerName ? { towerName: clampString(m.towerName, 80) } : {}),
        senderId: ensureMinString(mappedSender, 1, 128, 'admin_hq'),
        senderName: ensureMinString(m.senderName, 1, 100, 'Staff'),
        senderRole: m.senderRole,
        ...(mappedRecipient ? { recipientId: mappedRecipient } : {}),
        ...(m.recipientName ? { recipientName: clampString(m.recipientName, 100) } : {}),
        ...(m.recipientRole ? { recipientRole: m.recipientRole } : {}),
        body: ensureMinString(m.body, 1, 1200, 'Message'),
        ...(m.attachmentName ? { attachmentName: clampString(m.attachmentName, 180) } : {}),
        ...(m.attachmentMimeType ? { attachmentMimeType: clampString(m.attachmentMimeType, 120) } : {}),
        ...(m.attachmentDataUrl ? { attachmentDataUrl: m.attachmentDataUrl.slice(0, 340000) } : {}),
        readByIds: Array.isArray(m.readByIds)
          ? m.readByIds
              .map((rid) => (validEmployeeIds.has(rid) ? mapId(rid) : clampString(rid, 128)))
              .filter(Boolean)
              .slice(0, 200)
          : [],
      }),
    };
  });

  const removedEmployees = (source.removedEmployees || []).map((b) => {
    const mappedEmpId = mapId(b.employeeId || b.employeeSnapshot?.id || b.empCode || b.id);
    const snap = b.employeeSnapshot;
    const mappedProjId =
      snap?.currentProjectId && validProjectIds.has(snap.currentProjectId)
        ? mapId(snap.currentProjectId)
        : '';
    const mappedTowerId =
      snap?.currentTowerId && validTowerIds.has(snap.currentTowerId)
        ? mapId(snap.currentTowerId)
        : '';
    const { cloudDocuments } = trimEmployeeBackupDocumentsForCloud(
      (b.documents || []).map((d) => ({
        ...d,
        id: mapId(d.id),
        ownerId: uid,
        employeeId: mappedEmpId,
      }))
    );

    return {
      id: mapId(b.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        employeeId: mappedEmpId,
        empCode: ensureMinString(b.empCode, 1, 32, 'EMP'),
        fullName: ensureMinString(b.fullName, 1, 100, 'Worker'),
        role: b.role,
        phone: ensureMinString(b.phone, 1, 24, 'N/A'),
        joiningDate: ensureMinString(b.joiningDate, 8, 24, today),
        removedAt: ensureMinString(b.removedAt, 8, 40, new Date().toISOString()),
        removedByName: ensureMinString(b.removedByName, 1, 100, 'Admin'),
        removalReason: clampString(b.removalReason, 300),
        employeeSnapshot: stripUndefinedDeep({
          ...(snap || {}),
          id: mappedEmpId,
          ownerId: uid,
          empCode: ensureMinString(snap?.empCode || b.empCode, 1, 32, 'EMP'),
          fullName: ensureMinString(snap?.fullName || b.fullName, 1, 100, 'Worker'),
          role: snap?.role || b.role,
          phone: ensureMinString(snap?.phone || b.phone, 1, 24, 'N/A'),
          photoDataUrl: (snap?.photoDataUrl || '').slice(0, 120000),
          currentProjectId: mappedProjId,
          currentProjectName: mappedProjId ? clampString(snap?.currentProjectName, 120) : '',
          currentTowerId: mappedTowerId,
          currentTowerName: mappedTowerId ? clampString(snap?.currentTowerName, 80) : '',
          assignedTowerIds: Array.isArray(snap?.assignedTowerIds)
            ? snap.assignedTowerIds
                .filter((tid) => validTowerIds.has(tid))
                .map((tid) => mapId(tid))
                .slice(0, 30)
            : [],
          skillTags: Array.isArray(snap?.skillTags)
            ? snap.skillTags.map((t) => clampString(t, 40)).filter(Boolean).slice(0, 20)
            : [],
        }),
        documents: stripUndefinedDeep(cloudDocuments),
        summary: stripUndefinedDeep({
          attendanceCount: Math.max(0, Number(b.summary?.attendanceCount) || 0),
          presentDays: Math.max(0, Number(b.summary?.presentDays) || 0),
          halfDays: Math.max(0, Number(b.summary?.halfDays) || 0),
          absentDays: Math.max(0, Number(b.summary?.absentDays) || 0),
          totalWagesEarned: Math.max(0, Number(b.summary?.totalWagesEarned) || 0),
          totalAdvances: Math.max(0, Number(b.summary?.totalAdvances) || 0),
          totalSettled: Math.max(0, Number(b.summary?.totalSettled) || 0),
          netPayable: Number(b.summary?.netPayable) || 0,
          deploymentsCount: Math.max(0, Number(b.summary?.deploymentsCount) || 0),
          assignmentsCount: Math.max(0, Number(b.summary?.assignmentsCount) || 0),
          documentsCount: Math.max(0, Number(b.summary?.documentsCount) || 0),
        }),
      }),
    };
  });

  const paymentDeletionLogs = (source.paymentDeletionLogs || []).map((l) => ({
    id: mapId(l.id),
    data: stripUndefinedDeep({
      ownerId: uid,
      recordType: l.recordType,
      recordId: ensureMinString(l.recordId, 1, 128, 'rec'),
      employeeId: ensureMinString(l.employeeId, 1, 128, 'emp'),
      empCode: ensureMinString(l.empCode, 1, 32, 'EMP'),
      employeeName: ensureMinString(l.employeeName, 1, 100, 'Worker'),
      entryDate: ensureMinString(l.entryDate, 8, 24, today),
      amount: Number.isFinite(Number(l.amount)) ? Math.max(-10000000, Math.min(10000000, Number(l.amount))) : 0,
      paymentMode: clampString(l.paymentMode, 32),
      categoryLabel: ensureMinString(l.categoryLabel, 1, 80, 'Payment Entry'),
      entrySummary: clampString(l.entrySummary, 300),
      deletedAt: ensureMinString(l.deletedAt, 8, 40, new Date().toISOString()),
      deletedDate: ensureMinString(l.deletedDate, 8, 24, today),
      deletedByName: ensureMinString(l.deletedByName, 1, 100, 'Admin'),
      deletedByRole: l.deletedByRole === 'supervisor' ? 'supervisor' : 'admin',
      deletedByEmail: clampString(l.deletedByEmail, 120),
    }),
  }));

  const validReportIds = new Set<string>();
  const photoReports = (source.photoReports || [])
    .filter((r) => validProjectIds.has(r.projectId) && validTowerIds.has(r.towerId))
    .map((r) => {
      validReportIds.add(r.id);
      return {
        id: mapId(r.id),
        data: stripUndefinedDeep({
          ownerId: uid,
          reportType: r.reportType === 'curing' ? 'curing' : 'issue',
          projectId: mapId(r.projectId),
          projectName: ensureMinString(r.projectName, 1, 120, 'Project'),
          towerId: mapId(r.towerId),
          towerName: ensureMinString(r.towerName, 1, 80, 'Tower'),
          floorLabel: ensureMinString(r.floorLabel, 1, 60, 'Floor'),
          flatNumber: ensureMinString(r.flatNumber, 1, 32, 'Flat'),
          areaName: ensureMinString(r.areaName, 1, 80, 'Area'),
          activityName: ensureMinString(r.activityName, 1, 100, 'Activity'),
          reportDate: ensureMinString(r.reportDate, 8, 24, today),
          reportedAt: ensureMinString(r.reportedAt, 8, 40, new Date().toISOString()),
          reportedByName: ensureMinString(r.reportedByName, 1, 100, 'Staff'),
          reportedByRole:
            r.reportedByRole === 'supervisor' || r.reportedByRole === 'qc'
              ? r.reportedByRole
              : 'admin',
          summaryNotes: clampString(r.summaryNotes, 600),
          status: r.status,
          priority: r.priority,
          photoCount: Math.max(0, Math.min(50, Number(r.photoCount) || 0)),
        }),
      };
    });

  const photoReportItems = (source.photoReportItems || [])
    .filter(
      (item) =>
        validReportIds.has(item.reportId) &&
        Boolean(item.originalPhotoDataUrl) &&
        Boolean(item.annotatedPhotoDataUrl)
    )
    .map((item) => ({
      id: mapId(item.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        reportId: mapId(item.reportId),
        sortOrder: Math.max(0, Math.min(100, Number(item.sortOrder) || 0)),
        caption: clampString(item.caption, 200),
        originalPhotoDataUrl: item.originalPhotoDataUrl.slice(0, 395000),
        annotatedPhotoDataUrl: item.annotatedPhotoDataUrl.slice(0, 435000),
        annotationsJson: ensureMinString(item.annotationsJson, 2, 135000, '{}'),
        markerCount: Math.max(0, Math.min(200, Number(item.markerCount) || 0)),
      }),
    }));

  const machineryAllotments = (source.machineryAllotments || [])
    .filter((m) => validEmployeeIds.has(m.employeeId) && validProjectIds.has(m.projectId))
    .map((m) => {
      const mappedTowerId = m.towerId && validTowerIds.has(m.towerId) ? mapId(m.towerId) : '';
      return {
        id: mapId(m.id),
        data: stripUndefinedDeep({
          ownerId: uid,
          machineCode: ensureMinString(m.machineCode, 1, 40, 'AVY-MCH-001'),
          machineType: m.machineType,
          machineName: ensureMinString(m.machineName, 1, 120, 'Site Machine'),
          spatakTileSizeMm: clampString(m.spatakTileSizeMm, 16),
          employeeId: mapId(m.employeeId),
          empCode: ensureMinString(m.empCode, 1, 32, 'EMP'),
          employeeName: ensureMinString(m.employeeName, 1, 100, 'Worker'),
          employeeRole: m.employeeRole,
          projectId: mapId(m.projectId),
          projectName: ensureMinString(m.projectName, 1, 120, 'Project'),
          towerId: mappedTowerId,
          towerName: mappedTowerId ? clampString(m.towerName, 80) : '',
          allottedDate: ensureMinString(m.allottedDate, 8, 24, today),
          returnedDate: clampString(m.returnedDate, 24),
          status: m.status,
          spatakBladesUsed: Math.max(0, Math.min(5000, Math.round(Number(m.spatakBladesUsed) || 0))),
          cutterBladesUsed: Math.max(0, Math.min(5000, Math.round(Number(m.cutterBladesUsed) || 0))),
          mixerRodsUsed: Math.max(0, Math.min(5000, Math.round(Number(m.mixerRodsUsed) || 0))),
          mixerCarbonsUsed: Math.max(0, Math.min(5000, Math.round(Number(m.mixerCarbonsUsed) || 0))),
          cutterCarbonsUsed: Math.max(0, Math.min(5000, Math.round(Number(m.cutterCarbonsUsed) || 0))),
          grinderCarbonsUsed: Math.max(0, Math.min(5000, Math.round(Number(m.grinderCarbonsUsed) || 0))),
          grinderBladesUsed: Math.max(0, Math.min(5000, Math.round(Number(m.grinderBladesUsed) || 0))),
          notes: clampString(m.notes, 400),
        }),
      };
    });

  const flatMaterialPlans = (source.flatMaterialPlans || [])
    .filter((p) => validProjectIds.has(p.projectId) && validTowerIds.has(p.towerId) && validFlatIds.has(p.flatId))
    .map((p) => ({
      id: mapId(p.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        projectId: mapId(p.projectId),
        projectName: ensureMinString(p.projectName, 1, 120, 'Project'),
        towerId: mapId(p.towerId),
        towerName: ensureMinString(p.towerName, 1, 80, 'Tower'),
        flatId: mapId(p.flatId),
        floorNumber: Math.min(150, Math.max(-10, Number(p.floorNumber) || 0)),
        unitNumber: ensureMinString(p.unitNumber, 1, 24, 'Unit'),
        unitType: ensureMinString(p.unitType, 1, 40, '3 BHK'),
        tileItems: stripUndefinedDeep(Array.isArray(p.tileItems) ? p.tileItems.slice(0, 30) : []),
        tilesStatus: p.tilesStatus,
        cementStatus: p.cementStatus,
        chemicalStatus: p.chemicalStatus,
        cementBagsCount: Math.max(0, Math.min(10000, Math.round(Number(p.cementBagsCount) || 0))),
        chemicalBagsCount: Math.max(0, Math.min(10000, Math.round(Number(p.chemicalBagsCount) || 0))),
        checkedByName: clampString(p.checkedByName, 100),
        checkedDate: clampString(p.checkedDate, 24),
        remarks: clampString(p.remarks, 400),
      }),
    }));

  const qcInspections = (source.qcInspections || [])
    .filter((q) => validProjectIds.has(q.projectId) && validTowerIds.has(q.towerId) && validFlatIds.has(q.flatId))
    .map((q) => ({
      id: mapId(q.id),
      data: stripUndefinedDeep({
        ownerId: uid,
        projectId: mapId(q.projectId),
        projectName: ensureMinString(q.projectName, 1, 120, 'Project'),
        towerId: mapId(q.towerId),
        towerName: ensureMinString(q.towerName, 1, 80, 'Tower'),
        flatId: mapId(q.flatId),
        floorNumber: Math.min(150, Math.max(-10, Number(q.floorNumber) || 0)),
        floorLabel: ensureMinString(q.floorLabel, 1, 60, 'Floor'),
        unitNumber: ensureMinString(q.unitNumber, 1, 24, 'Unit'),
        zoneKey: ensureMinString(q.zoneKey, 1, 60, 'zone'),
        zoneLabel: ensureMinString(q.zoneLabel, 1, 80, 'Zone'),
        inspectionDate: ensureMinString(q.inspectionDate, 8, 24, today),
        inspectedAt: ensureMinString(q.inspectedAt, 8, 40, new Date().toISOString()),
        inspectorName: ensureMinString(q.inspectorName, 1, 100, 'QC Inspector'),
        inspectorRole:
          q.inspectorRole === 'supervisor' || q.inspectorRole === 'qc' ? q.inspectorRole : 'admin',
        status: q.status,
        issueTitle: clampString(q.issueTitle, 140),
        notes: clampString(q.notes, 600),
        photoReportId: q.photoReportId && validReportIds.has(q.photoReportId) ? mapId(q.photoReportId) : '',
        annotatedPhotoDataUrl: (q.annotatedPhotoDataUrl || '').slice(0, 435000),
        rectifiedAt: clampString(q.rectifiedAt, 40),
        rectifiedByName: clampString(q.rectifiedByName, 100),
      }),
    }));

  return {
    companyProfile,
    projects,
    employees,
    towers,
    flats,
    employeeDocuments,
    removedEmployees,
    deployments,
    assignments,
    attendance,
    advances,
    expenses,
    settlements,
    dailySiteLogs,
    billingDocuments,
    companyDocuments,
    teamMessages,
    paymentDeletionLogs,
    photoReports,
    photoReportItems,
    machineryAllotments,
    flatMaterialPlans,
    qcInspections,
  };
}
