import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  COLLECTION_READ_LIMITS,
  FIRESTORE_UPGRADE_URL,
  OperationType,
  auth,
  clampString,
  db,
  extractReadableSyncError,
  formatFirestoreQuotaNotice,
  googleProvider,
  handleFirestoreError,
  isFirestoreQuotaError,
  sanitizeId,
  stripUndefinedDeep,
  testFirestoreConnection,
  tsCreate,
  tsUpdate,
} from '../lib/firebase';
import {
  WorkspaceSnapshot,
  createDefaultCompanyProfile,
  createSeedWorkspace,
  getTodayIso,
} from '../data/seedData';
import type {
  AdvanceApprovalStatus,
  AdvanceEntry,
  AdvanceType,
  AssignmentStatus,
  AttendanceRecord,
  AttendanceStatus,
  BillingDocStatus,
  BillingDocType,
  BillingDocument,
  BillingTaxMode,
  CompanyDocument,
  CompanyDocumentApprovalStatus,
  CompanyDocumentCategory,
  CompanyDocumentFormat,
  CompanyDocumentSource,
  CompanyProfile,
  DailySiteLog,
  DeploymentRecord,
  Employee,
  EmployeeDocument,
  EmployeeRole,
  ExpenseCategory,
  FlatMaterialPlan,
  FlatTileRequirementItem,
  FlatUnit,
  MachineryAllotment,
  MachineryConsumableKey,
  MachineryStatus,
  MachineryStockItem,
  MachineryType,
  MachineryWorkingCondition,
  MaterialArrivalStatus,
  PaymentDeletionAuditLog,
  PaymentMode,
  PhotoInspectionReport,
  PhotoReportItem,
  PhotoReportPriority,
  PhotoReportStatus,
  PhotoReportType,
  Project,
  QcCheckStatus,
  QcInspectionRecord,
  RemovedEmployeeBackup,
  SettlementEntry,
  SiteExpense,
  SpatakSizeMm,
  SupervisorMachineryIssue,
  TeamMessage,
  TeamMessageActorRole,
  TeamMessageChannelType,
  TileZoneCategory,
  TileZoneDefinition,
  TileZoneKey,
  Tower,
  WorkAssignment,
  ZoneStatus,
} from '../types/avy';
import { createDefaultTileRequirementItems } from '../utils/flatMaterials';
import {
  DEFAULT_CUSTOM_TOOLS,
  computeIssueConditionCounts,
  generateMachineCode,
  generateSupervisorIssueCode,
  validateEmployeeOnlyAllotment,
} from '../utils/machinery';
import {
  buildRemovedEmployeeBackup,
  prepareEmployeeRestorePayload,
  trimEmployeeBackupDocumentsForCloud,
} from '../utils/employeeBackup';
import {
  buildPaymentDeletionAuditLog,
  computeDailyWage,
  computeEmployeePayroll,
  formatAdvanceWhatsappMessage,
  generateEmployeeCode,
  getAdvanceCategoryLabel,
} from '../utils/payroll';
import {
  SPECIAL_FLOOR_PRESETS,
  TILE_ZONES,
  ZONE_LABEL_MAP,
  type GeneratedFlatUnitSpec,
  type MixedBhkSpec,
  type WholeFloorCustomZoneItem,
  addCustomZoneToFlatsBatch,
  addCustomZonesToFlatsBatch,
  buildMixedBhkFloorUnits,
  buildOrderedSlotFloorUnits,
  createDefaultZones,
  formatFloorLabel,
  generateUnitNumbersForFloor,
  slugifyZoneKey,
  upsertFloorCommonUnitsBatch,
} from '../utils/tileZones';
import {
  DEFAULT_BILLING_TERMS,
  computeBillingTotals,
  generateNextBillingNumber,
} from '../utils/billing';
import {
  DEFAULT_WEEKLY_EXPENSE_BUDGET,
  findActiveUnfinishedAssignment,
  getCurrentHHMM,
  isSundayDate,
  normalizeHHMM,
  normalizeSkillTags,
} from '../utils/operations';
import {
  AuthRole,
  DEFAULT_ADMIN_EDIT_PIN,
  DEFAULT_ADMIN_PASSWORD,
  DEFAULT_ADMIN_USERNAME,
  DEFAULT_USER_PIN,
  WorkspaceSession,
  authenticateWorkspaceUser,
  canAccessTower,
  canSupervisorUpdateEmployee,
  canViewEmployeeFixedSalary,
  evaluateAttendanceMutation,
} from '../utils/authAccess';
import { buildNamespacedCloudSeedPayload } from '../utils/cloudSync';
import {
  buildEmployeeQrPassData,
  buildEmployeeQrScanUrl,
  generateQrPassToken,
} from '../utils/qrProfile';
import { ADMIN_ACTOR_ID } from '../utils/messenger';
import {
  type EffectiveDatabaseBackend,
  type HostingerDbStatus,
  type StorageModePreference,
  authenticateHostingerGoogle,
  authenticateHostingerLogin,
  fetchHostingerBranding,
  fetchHostingerDbStatus,
  loadHostingerWorkspace,
  resolveEffectiveDatabaseBackend,
  saveHostingerWorkspace,
} from '../utils/hostingerSync';

const LOCAL_STORAGE_KEY = 'avy_infra_workspace_v1';
const AUTH_SESSION_KEY = 'avy_infra_auth_session_v1';
const STORAGE_MODE_KEY = 'avy_infra_storage_mode_v1';

function loadInitialSession(): WorkspaceSession | null {
  try {
    if (typeof window !== 'undefined' && window.location.search.includes('autostart=1')) {
      return {
        role: 'admin',
        displayName: 'AVY INFRA Admin',
        assignedTowerIds: [],
        loginAt: new Date().toISOString(),
      };
    }
    const raw = sessionStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkspaceSession;
    if (
      parsed &&
      (parsed.role === 'admin' ||
        parsed.role === 'supervisor' ||
        parsed.role === 'employee' ||
        parsed.role === 'qc')
    ) {
      return {
        ...parsed,
        assignedTowerIds: Array.isArray(parsed.assignedTowerIds) ? parsed.assignedTowerIds : [],
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function loadLocalWorkspace(): WorkspaceSnapshot {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      const seeded = createSeedWorkspace('local-avy-infra');
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceSnapshot>;
    if (!parsed.projects || !parsed.employees) {
      const seeded = createSeedWorkspace('local-avy-infra');
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const defaultProfile = createDefaultCompanyProfile('local-avy-infra');
    return {
      companyProfile: parsed.companyProfile
        ? {
            ...defaultProfile,
            ...parsed.companyProfile,
            adminUsername: parsed.companyProfile.adminUsername || DEFAULT_ADMIN_USERNAME,
            adminPassword: parsed.companyProfile.adminPassword || DEFAULT_ADMIN_PASSWORD,
            adminEditPin: parsed.companyProfile.adminEditPin || DEFAULT_ADMIN_EDIT_PIN,
            supervisorCanEditAttendance: Boolean(
              parsed.companyProfile.supervisorCanEditAttendance
            ),
            requireFinishBeforeNewWork:
              parsed.companyProfile.requireFinishBeforeNewWork !== false,
            customAdvanceCategories: Array.isArray(parsed.companyProfile.customAdvanceCategories)
              ? parsed.companyProfile.customAdvanceCategories
              : defaultProfile.customAdvanceCategories,
            customExpenseCategories: Array.isArray(parsed.companyProfile.customExpenseCategories)
              ? parsed.companyProfile.customExpenseCategories
              : defaultProfile.customExpenseCategories,
            weeklyExpenseBudget:
              typeof parsed.companyProfile.weeklyExpenseBudget === 'number' &&
              Number.isFinite(parsed.companyProfile.weeklyExpenseBudget)
                ? Math.max(0, Math.round(parsed.companyProfile.weeklyExpenseBudget))
                : DEFAULT_WEEKLY_EXPENSE_BUDGET,
            tileZoneCatalog:
              parsed.companyProfile.tileZoneCatalog &&
              parsed.companyProfile.tileZoneCatalog.length > 0
                ? parsed.companyProfile.tileZoneCatalog
                : defaultProfile.tileZoneCatalog,
            customToolCatalog: Array.isArray(parsed.companyProfile.customToolCatalog)
              ? parsed.companyProfile.customToolCatalog
              : defaultProfile.customToolCatalog,
          }
        : defaultProfile,
      projects: parsed.projects || [],
      towers: parsed.towers || [],
      flats: parsed.flats || [],
      employees: (parsed.employees || []).map((emp) => ({
        ...emp,
        loginPin: emp.loginPin || DEFAULT_USER_PIN,
        qrToken: emp.qrToken || generateQrPassToken(),
        assignedTowerIds:
          Array.isArray(emp.assignedTowerIds) && emp.assignedTowerIds.length > 0
            ? emp.assignedTowerIds
            : emp.role === 'Supervisor' && emp.currentTowerId
              ? [emp.currentTowerId]
              : emp.assignedTowerIds,
      })),
      employeeDocuments: parsed.employeeDocuments || [],
      removedEmployees: Array.isArray(parsed.removedEmployees) ? parsed.removedEmployees : [],
      deployments: parsed.deployments || [],
      assignments: parsed.assignments || [],
      attendance: parsed.attendance || [],
      advances: parsed.advances || [],
      expenses: parsed.expenses || [],
      settlements: parsed.settlements || [],
      dailySiteLogs: parsed.dailySiteLogs || [],
      billingDocuments: Array.isArray(parsed.billingDocuments)
        ? parsed.billingDocuments
        : createSeedWorkspace('local-avy-infra').billingDocuments,
      companyDocuments: Array.isArray(parsed.companyDocuments)
        ? parsed.companyDocuments
        : createSeedWorkspace('local-avy-infra').companyDocuments,
      teamMessages: Array.isArray(parsed.teamMessages)
        ? parsed.teamMessages
        : createSeedWorkspace('local-avy-infra').teamMessages,
      paymentDeletionLogs: Array.isArray(parsed.paymentDeletionLogs)
        ? parsed.paymentDeletionLogs
        : [],
      photoReports: Array.isArray(parsed.photoReports) ? parsed.photoReports : [],
      photoReportItems: Array.isArray(parsed.photoReportItems) ? parsed.photoReportItems : [],
      machineryAllotments: Array.isArray(parsed.machineryAllotments) ? parsed.machineryAllotments : [],
      machineryStock: Array.isArray(parsed.machineryStock)
        ? parsed.machineryStock
        : createSeedWorkspace('local-avy-infra').machineryStock,
      supervisorMachineryIssues: Array.isArray(parsed.supervisorMachineryIssues)
        ? parsed.supervisorMachineryIssues
        : [],
      flatMaterialPlans: Array.isArray(parsed.flatMaterialPlans) ? parsed.flatMaterialPlans : [],
      qcInspections: Array.isArray(parsed.qcInspections) ? parsed.qcInspections : [],
    };
  } catch {
    return createSeedWorkspace('local-avy-infra');
  }
}

interface StoreContextValue extends WorkspaceSnapshot {
  user: User | null;
  authReady: boolean;
  googleSignedIn: boolean;
  cloudConnected: boolean;
  cloudLoading: boolean;
  syncError: string | null;
  firestoreQuotaExceeded: boolean;
  firestoreUpgradeUrl: string;
  retryCloudSync: () => void;
  effectiveBackend: EffectiveDatabaseBackend;
  dbStatus: HostingerDbStatus | null;
  dbToken: string | null;
  mysqlSyncing: boolean;
  mysqlVersion: number;
  mysqlLastSavedAt: string | null;
  storagePreference: StorageModePreference;
  setStoragePreference: (pref: StorageModePreference) => void;
  refreshDbStatus: () => Promise<HostingerDbStatus | null>;
  refreshFromHostingerMySql: () => Promise<void>;
  syncHostingerToGoogleCloud: () => Promise<void>;
  importGoogleCloudToHostingerMySql: () => Promise<void>;
  session: WorkspaceSession | null;
  loginWithCredentials: (
    role: AuthRole,
    identifier: string,
    secret: string
  ) => { ok: boolean; error?: string };
  loginWithWorkspaceAuth: (
    role: AuthRole,
    identifier: string,
    secret: string
  ) => Promise<{ ok: boolean; error?: string }>;
  logoutSession: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  seedCloudFromLocal: () => Promise<void>;
  resetDemoData: () => void;

  // Company Profile & Customizable Tile Areas
  updateCompanyProfile: (patch: Partial<CompanyProfile>) => Promise<void>;
  updateTileZoneCatalog: (catalog: TileZoneDefinition[]) => Promise<void>;
  addCustomZoneToFlat: (input: {
    flatId: string;
    label: string;
    category: TileZoneCategory;
    sqft: number;
  }) => Promise<void>;
  addCustomZoneToWholeFloor: (input: {
    towerId: string;
    floorNumber: number;
    label: string;
    category: TileZoneCategory;
    sqft: number;
    status?: ZoneStatus;
  }) => Promise<{ updatedCount: number }>;
  addCustomZonesToWholeFloor: (input: {
    towerId: string;
    floorNumber: number;
    items: WholeFloorCustomZoneItem[];
  }) => Promise<{ updatedCount: number; skippedAtLimitCount: number }>;
  upsertFloorCommonAreas: (input: {
    projectId: string;
    towerId: string;
    floorNumbers: number[];
    items: WholeFloorCustomZoneItem[];
  }) => Promise<{
    createdUnitsCount: number;
    updatedUnitsCount: number;
    addedZonesCount: number;
    skippedExistingCount: number;
    skippedAtLimitCount: number;
    firstCommonUnitId?: string;
  }>;
  renameFlatZone: (input: {
    flatId: string;
    zoneKey: TileZoneKey;
    label: string;
    category: TileZoneCategory;
  }) => Promise<void>;
  removeFlatZone: (flatId: string, zoneKey: TileZoneKey) => Promise<void>;

  // Project / Tower / Flat actions
  addProject: (input: {
    name: string;
    location: string;
    placeId?: string;
    clientName: string;
    startDate?: string;
    finishDate?: string;
    managerName?: string;
    managerPhone?: string;
    engineerName?: string;
    engineerPhone?: string;
  }) => Promise<Project>;
  updateProject: (projectId: string, patch: Partial<Project>) => Promise<void>;
  addTowerWithUnits: (input: {
    projectId: string;
    name: string;
    startFloor: number;
    endFloor: number;
    unitsPerFloor: number;
    unitType: string;
    mixedSpecsPerFloor?: MixedBhkSpec[];
    orderedSlotTypes?: string[];
    commonAreaItems?: WholeFloorCustomZoneItem[];
    specialLevels?: ('basement_3' | 'basement_2' | 'basement_1' | 'ground' | 'podium')[];
    specialUnitsPerLevel?: number;
    startDate?: string;
    finishDate?: string;
    inchargeName?: string;
    inchargePhone?: string;
    supervisorName?: string;
    supervisorPhone?: string;
    engineerName?: string;
    engineerPhone?: string;
    managerName?: string;
    managerPhone?: string;
  }) => Promise<Tower>;
  updateTower: (towerId: string, patch: Partial<Tower>) => Promise<void>;
  addCustomFloorUnits: (input: {
    projectId: string;
    towerId: string;
    floorNumber: number;
    endFloorNumber?: number;
    floorLabel?: string;
    unitsCount: number;
    unitType: string;
    customUnitNumbers?: string[];
    mixedSpecs?: MixedBhkSpec[];
    orderedSlotTypes?: string[];
    unitSpecs?: GeneratedFlatUnitSpec[];
    commonAreaItems?: WholeFloorCustomZoneItem[];
  }) => Promise<FlatUnit[]>;
  removeTower: (towerId: string) => Promise<void>;
  removeFlat: (flatId: string) => Promise<void>;
  updateFlatZone: (input: {
    flatId: string;
    zoneKey: TileZoneKey;
    status: ZoneStatus;
    sqft: number;
    assignedEmployeeId?: string | null;
    notes?: string;
    voiceNoteDataUrl?: string;
    voiceNoteTranscript?: string;
    issueStatus?: 'open' | 'rectified';
    issueReportedBy?: string;
    issueReportedAt?: string;
    rectifiedAt?: string;
    createHistoryRecord?: boolean;
  }) => Promise<void>;
  rectifyFlatZoneIssue: (input: {
    flatId: string;
    zoneKey: TileZoneKey;
    resolvedNote?: string;
  }) => Promise<void>;

  // Employee, Documents & Site Deployment actions
  addEmployee: (input: {
    fullName: string;
    role: EmployeeRole;
    phone: string;
    alternatePhone?: string;
    email?: string;
    joiningDate: string;
    dailyRate: number;
    overtimeRate: number;
    foodAllowanceDaily: number;
    aadharRef?: string;
    pfNumber?: string;
    esiNumber?: string;
    bloodGroup?: string;
    emergencyContact?: string;
    photoDataUrl?: string;
    currentProjectId?: string;
    currentTowerId?: string;
    skillTags?: string[];
    notes?: string;
  }) => Promise<Employee>;
  updateEmployee: (employeeId: string, patch: Partial<Employee>) => Promise<void>;
  removeEmployeeWithBackup: (input: {
    employeeId: string;
    removalReason?: string;
  }) => Promise<RemovedEmployeeBackup>;
  restoreEmployeeBackup: (
    backupOrId: string | RemovedEmployeeBackup
  ) => Promise<{ employee: Employee; codeReassigned: boolean }>;
  deleteEmployeeBackupPermanently: (backupId: string) => Promise<void>;
  addEmployeeDocument: (input: {
    employeeId: string;
    docCategory: 'aadhar_pdf' | 'other';
    title: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    dataUrl: string;
  }) => Promise<EmployeeDocument>;
  deleteEmployeeDocument: (docId: string) => Promise<void>;
  deployEmployeeToSite: (input: {
    employeeId: string;
    projectId: string;
    towerId: string;
    assignedDate: string;
    notes?: string;
  }) => Promise<DeploymentRecord>;
  bulkAllocateEmployeesToTower: (input: {
    employeeIds: string[];
    projectId: string;
    towerId: string;
    assignedDate: string;
    notes?: string;
  }) => Promise<void>;
  ensureEmployeeQrPass: (employeeId: string) => Promise<{ qrToken: string; scanUrl: string }>;
  assignWorkToFlat: (input: {
    flatId: string;
    zoneKey: TileZoneKey;
    employeeId: string;
    assignedDate: string;
    targetSqft: number;
    status: AssignmentStatus;
    notes?: string;
    allowIncompleteOverride?: boolean;
  }) => Promise<WorkAssignment>;
  completeAssignment: (assignmentId: string, completedDate?: string) => Promise<void>;

  // Attendance, Advance, Site Expense & Settlement actions
  markAttendance: (input: {
    date: string;
    employeeId: string;
    projectId: string;
    towerId?: string;
    status: AttendanceStatus;
    inTime?: string;
    outTime?: string;
    overtimeHours: number;
    notes?: string;
  }) => Promise<void>;
  editLockedAttendance: (input: {
    date: string;
    employeeId: string;
    projectId: string;
    towerId?: string;
    status: AttendanceStatus;
    inTime?: string;
    outTime?: string;
    overtimeHours: number;
    notes?: string;
    editReason: string;
    adminPin?: string;
  }) => Promise<void>;
  punchAttendanceOut: (input: {
    attendanceId?: string;
    employeeId?: string;
    date: string;
    outTime?: string;
    overtimeHours?: number;
  }) => Promise<void>;
  bulkMarkAttendancePresent: (
    date: string,
    projectId: string,
    towerId?: string,
    inTime?: string
  ) => Promise<void>;
  deleteAttendanceRecord: (date: string, employeeId: string) => Promise<void>;
  addAdvance: (input: {
    date: string;
    employeeId: string;
    advanceType: AdvanceType;
    customCategory?: string;
    amount: number;
    paymentMode: PaymentMode;
    paymentApp?: string;
    transactionId?: string;
    upiId?: string;
    proofImageDataUrl?: string;
    projectId?: string;
    towerId?: string;
    isSundayRun?: boolean;
    notes?: string;
    approvalStatus?: AdvanceApprovalStatus;
    approvalBatchId?: string;
    submittedByName?: string;
    submittedByRole?: 'admin' | 'supervisor';
  }) => Promise<{ advance: AdvanceEntry; whatsappMessage: string; updatedNetBalance: number }>;
  bulkAddAdvances: (
    entries: Array<{
      date: string;
      employeeId: string;
      advanceType: AdvanceType;
      customCategory?: string;
      amount: number;
      paymentMode: PaymentMode;
      paymentApp?: string;
      transactionId?: string;
      upiId?: string;
      proofImageDataUrl?: string;
      projectId?: string;
      towerId?: string;
      notes?: string;
    }>
  ) => Promise<AdvanceEntry[]>;
  addSundayWeeklyFoodBatch: (input: {
    date: string;
    projectId?: string;
    towerId?: string;
    entries: { employeeId: string; amount: number }[];
    paymentMode: PaymentMode;
    notes?: string;
    approvalStatus?: AdvanceApprovalStatus;
    approvalBatchId?: string;
  }) => Promise<AdvanceEntry[]>;
  reviewWeeklyFoodApproval: (input: {
    advanceIds: string[];
    decision: 'approved' | 'rejected';
    note?: string;
  }) => Promise<void>;
  markAdvanceWhatsappShared: (advanceId: string) => Promise<void>;
  acknowledgeAdvance: (advanceId: string, acknowledgedBy?: string) => Promise<void>;
  recordAdvanceFollowUpSent: (advanceId: string) => Promise<void>;
  addExpense: (input: {
    date: string;
    projectId: string;
    towerId?: string;
    category: ExpenseCategory;
    customCategory?: string;
    description: string;
    vendorName?: string;
    amount: number;
    paymentMode: PaymentMode;
    paymentApp?: string;
    transactionId?: string;
    upiId?: string;
    proofImageDataUrl?: string;
    notes?: string;
    toolItemsSummary?: string;
    billReceiptNumber?: string;
  }) => Promise<SiteExpense>;
  reviewSupervisorExpense: (
    expenseId: string,
    status: 'approved' | 'reimbursed'
  ) => Promise<void>;
  deleteExpense: (expenseId: string) => Promise<void>;
  recordSettlement: (input: {
    employeeId: string;
    periodStart: string;
    periodEnd: string;
    paymentMode: PaymentMode;
    paymentApp?: string;
    transactionId?: string;
    upiId?: string;
    proofImageDataUrl?: string;
    notes?: string;
  }) => Promise<SettlementEntry>;
  deleteSettlement: (settlementId: string) => Promise<void>;
  updateAdvance: (
    advanceId: string,
    patch: Partial<{
      date: string;
      advanceType: AdvanceType;
      customCategory: string;
      amount: number;
      paymentMode: PaymentMode;
      paymentApp: string;
      transactionId: string;
      upiId: string;
      notes: string;
    }>
  ) => Promise<void>;
  deleteAdvance: (advanceId: string) => Promise<void>;
  addDailySiteLog: (input: {
    date: string;
    projectId: string;
    towerId: string;
    notes: string;
    photoDataUrl?: string;
  }) => Promise<DailySiteLog>;
  deleteDailySiteLog: (logId: string) => Promise<void>;

  // Quotations, Invoices & Tax Invoices
  addBillingDocument: (input: {
    docType: BillingDocType;
    docNumber?: string;
    issueDate: string;
    dueDate?: string;
    projectId?: string;
    towerId?: string;
    clientName: string;
    clientPhone?: string;
    clientEmail?: string;
    clientAddress?: string;
    clientGstin?: string;
    placeOfSupply?: string;
    taxMode: BillingTaxMode;
    items: Array<{
      id: string;
      description: string;
      hsnSac?: string;
      unit?: string;
      quantity: number;
      rate: number;
      gstRate: number;
    }>;
    amountPaid?: number;
    status?: BillingDocStatus;
    notes?: string;
    terms?: string;
    useCustomLetterhead?: boolean;
    hideDefaultHeader?: boolean;
    letterheadBgDataUrl?: string;
    letterheadBgOpacity?: number;
  }) => Promise<BillingDocument>;
  updateBillingDocument: (
    docId: string,
    patch: Partial<{
      docType: BillingDocType;
      docNumber: string;
      issueDate: string;
      dueDate: string;
      projectId: string;
      towerId: string;
      clientName: string;
      clientPhone: string;
      clientEmail: string;
      clientAddress: string;
      clientGstin: string;
      placeOfSupply: string;
      taxMode: BillingTaxMode;
      items: Array<{
        id: string;
        description: string;
        hsnSac?: string;
        unit?: string;
        quantity: number;
        rate: number;
        gstRate: number;
      }>;
      amountPaid: number;
      status: BillingDocStatus;
      notes: string;
      terms: string;
      whatsappShared: boolean;
      useCustomLetterhead: boolean;
      hideDefaultHeader: boolean;
      letterheadBgDataUrl: string;
      letterheadBgOpacity: number;
    }>
  ) => Promise<void>;
  convertBillingDocument: (
    sourceDocId: string,
    targetType: BillingDocType
  ) => Promise<BillingDocument>;
  deleteBillingDocument: (docId: string) => Promise<void>;

  // Documents Drive & Smart Document Generator Storage
  saveCompanyDocument: (input: {
    id?: string;
    source: CompanyDocumentSource;
    docCategory: CompanyDocumentCategory;
    fileFormat: CompanyDocumentFormat;
    title: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    approvalStatus?: CompanyDocumentApprovalStatus;
    approvedByName?: string;
    employeeId?: string;
    empCode?: string;
    employeeName?: string;
    refNumber?: string;
    issueDate: string;
    recipient?: string;
    subject?: string;
    bodyHtml?: string;
    plainTextSummary?: string;
    deckJson?: string;
    dataUrl?: string;
  }) => Promise<CompanyDocument>;
  approveCompanyDocument: (docId: string, approvedByName?: string) => Promise<void>;
  deleteCompanyDocument: (docId: string) => Promise<void>;

  // Admin, Supervisors & Employees Team Messenger
  sendTeamMessage: (input: {
    threadId: string;
    channelType: TeamMessageChannelType;
    body: string;
    projectId?: string;
    towerId?: string;
    towerName?: string;
    recipientId?: string;
    recipientName?: string;
    recipientRole?: TeamMessageActorRole;
    attachmentName?: string;
    attachmentMimeType?: string;
    attachmentDataUrl?: string;
  }) => Promise<TeamMessage>;
  markTeamThreadRead: (threadId: string) => Promise<void>;

  // Photo Marking & Inspection Reports (Curing & Site Issues)
  savePhotoInspectionReport: (input: {
    reportId?: string;
    reportType: PhotoReportType;
    projectId: string;
    towerId: string;
    floorLabel: string;
    flatNumber: string;
    areaName: string;
    activityName: string;
    reportDate: string;
    reportedAt?: string;
    summaryNotes: string;
    status: PhotoReportStatus;
    priority: PhotoReportPriority;
    items: Array<{
      id?: string;
      caption?: string;
      originalPhotoDataUrl: string;
      annotatedPhotoDataUrl: string;
      annotationsJson: string;
      markerCount: number;
    }>;
  }) => Promise<{ report: PhotoInspectionReport; items: PhotoReportItem[] }>;
  updatePhotoReportStatus: (
    reportId: string,
    patch: Partial<{
      status: PhotoReportStatus;
      priority: PhotoReportPriority;
      summaryNotes: string;
    }>
  ) => Promise<void>;
  deletePhotoInspectionReport: (reportId: string) => Promise<void>;
  deletePhotoReportItem: (reportId: string, itemId: string) => Promise<void>;

  // Machinery Stock, Custom Tools, Supervisor Bulk Issues & Crew Allotments
  addCustomToolType: (toolName: string) => Promise<string[]>;
  removeCustomToolType: (toolName: string) => Promise<string[]>;
  upsertMachineryStockItem: (input: {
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
  }) => Promise<MachineryStockItem>;
  deleteMachineryStockItem: (stockId: string) => Promise<void>;
  issueBulkMachineryToSupervisor: (input: {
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
    customConsumableName?: string;
    customConsumableIssued?: number;
    issuedDate: string;
    notes?: string;
  }) => Promise<SupervisorMachineryIssue>;
  updateSupervisorBulkIssue: (
    issueId: string,
    patch: Partial<{
      quantityIssued: number;
      notWorkingQuantity: number;
      spatakBladesIssued: number;
      cutterBladesIssued: number;
      mixerRodsIssued: number;
      mixerCarbonsIssued: number;
      cutterCarbonsIssued: number;
      grinderCarbonsIssued: number;
      grinderBladesIssued: number;
      customConsumableName: string;
      customConsumableIssued: number;
      status: 'active' | 'returned';
      notes: string;
      faultNotes: string;
    }>
  ) => Promise<void>;
  deleteSupervisorBulkIssue: (issueId: string) => Promise<void>;
  addMachineryAllotment: (input: {
    machineType: MachineryType;
    customToolName?: string;
    machineName: string;
    spatakTileSizeMm?: SpatakSizeMm;
    quantity?: number;
    employeeId: string;
    projectId: string;
    towerId?: string;
    floorLabel?: string;
    flatNumber?: string;
    supervisorId?: string;
    supervisorName?: string;
    bulkIssueId?: string;
    allottedDate: string;
    status?: MachineryStatus;
    workingCondition?: MachineryWorkingCondition;
    faultReason?: string;
    spatakBladesUsed?: number;
    cutterBladesUsed?: number;
    mixerRodsUsed?: number;
    mixerCarbonsUsed?: number;
    cutterCarbonsUsed?: number;
    grinderCarbonsUsed?: number;
    grinderBladesUsed?: number;
    notes?: string;
  }) => Promise<MachineryAllotment>;
  updateMachineryUsage: (
    allotmentId: string,
    patch: Partial<{
      machineType: MachineryType;
      customToolName: string;
      machineName: string;
      spatakTileSizeMm: SpatakSizeMm;
      quantity: number;
      employeeId: string;
      projectId: string;
      towerId: string;
      floorLabel: string;
      flatNumber: string;
      supervisorId: string;
      supervisorName: string;
      bulkIssueId: string;
      allottedDate: string;
      returnedDate: string;
      status: MachineryStatus;
      workingCondition: MachineryWorkingCondition;
      faultReason: string;
      spatakBladesUsed: number;
      cutterBladesUsed: number;
      mixerRodsUsed: number;
      mixerCarbonsUsed: number;
      cutterCarbonsUsed: number;
      grinderCarbonsUsed: number;
      grinderBladesUsed: number;
      notes: string;
    }>
  ) => Promise<void>;
  reportMachineryWorkingStatus: (input: {
    allotmentId: string;
    workingCondition: MachineryWorkingCondition;
    faultReason?: string;
  }) => Promise<void>;
  returnMachineryAllotment: (allotmentId: string, returnedDate?: string) => Promise<void>;
  deleteMachineryAllotment: (allotmentId: string) => Promise<void>;

  // Flat Tile & Material Readiness
  upsertFlatMaterialPlan: (input: {
    flatId: string;
    tileItems: FlatTileRequirementItem[];
    tilesStatus: MaterialArrivalStatus;
    cementStatus: MaterialArrivalStatus;
    chemicalStatus: MaterialArrivalStatus;
    cementBagsCount: number;
    chemicalBagsCount: number;
    checkedDate?: string;
    remarks?: string;
  }) => Promise<FlatMaterialPlan>;
  applyFlatMaterialTemplateToFlats: (input: {
    sourceFlatId: string;
    targetFlatIds: string[];
  }) => Promise<{ updatedCount: number }>;

  // QC Floor & Flat Inspections
  saveQcInspection: (input: {
    flatId: string;
    zoneKey: string;
    zoneLabel: string;
    inspectionDate: string;
    status: QcCheckStatus;
    issueTitle?: string;
    notes: string;
    photoReportId?: string;
    annotatedPhotoDataUrl?: string;
    priority?: PhotoReportPriority;
  }) => Promise<QcInspectionRecord>;
  updateQcInspectionStatus: (
    inspectionId: string,
    status: QcCheckStatus,
    resolvedNote?: string
  ) => Promise<void>;
  deleteQcInspection: (inspectionId: string) => Promise<void>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [firestoreQuotaExceeded, setFirestoreQuotaExceeded] = useState(false);
  const [cloudSyncNonce, setCloudSyncNonce] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => loadLocalWorkspace());
  const [session, setSession] = useState<WorkspaceSession | null>(() => loadInitialSession());
  const [dbStatus, setDbStatus] = useState<HostingerDbStatus | null>(null);
  const [dbToken, setDbToken] = useState<string | null>(null);
  const [mysqlSyncing, setMysqlSyncing] = useState(false);
  const [mysqlVersion, setMysqlVersion] = useState(0);
  const [mysqlLastSavedAt, setMysqlLastSavedAt] = useState<string | null>(null);
  const [storagePreference, setStoragePreferenceState] = useState<StorageModePreference>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_MODE_KEY);
      if (saved === 'hostinger_mysql' || saved === 'google_cloud' || saved === 'auto') {
        return saved;
      }
    } catch {
      // Ignore storage read errors
    }
    return 'auto';
  });

  const lastMySqlSyncedJsonRef = useRef<string>('');
  const mysqlSavingRef = useRef<boolean>(false);
  const effectiveBackendRef = useRef<EffectiveDatabaseBackend>('local');

  const setStoragePreference = useCallback((pref: StorageModePreference) => {
    setStoragePreferenceState(pref);
    try {
      localStorage.setItem(STORAGE_MODE_KEY, pref);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const googleSignedIn = Boolean(user && user.emailVerified);
  const mysqlConnected = Boolean(dbStatus?.connected);
  const effectiveBackend = resolveEffectiveDatabaseBackend({
    mysqlConnected,
    googleConnected: googleSignedIn,
    preference: storagePreference,
  });
  effectiveBackendRef.current = effectiveBackend;
  const cloudConnected = googleSignedIn && effectiveBackend === 'google_cloud' && !firestoreQuotaExceeded;

  const activateQuotaFallback = useCallback(() => {
    setFirestoreQuotaExceeded(true);
    setSyncError(formatFirestoreQuotaNotice());
    setCloudLoading(false);
  }, []);

  const handleCloudMutationError = useCallback(
    (err: unknown, operationType: OperationType, path: string | null): boolean => {
      if (isFirestoreQuotaError(err)) {
        activateQuotaFallback();
        return true;
      }
      setSyncError(extractReadableSyncError(err));
      handleFirestoreError(err, operationType, path);
    },
    [activateQuotaFallback]
  );

  const retryCloudSync = useCallback(() => {
    setFirestoreQuotaExceeded(false);
    setSyncError(null);
    setCloudSyncNonce((n) => n + 1);
  }, []);

  const refreshDbStatus = useCallback(async (): Promise<HostingerDbStatus | null> => {
    const next = await fetchHostingerDbStatus();
    if (next) {
      setDbStatus(next);
      if (next.version > 0) {
        setMysqlVersion((prev) => Math.max(prev, next.version));
      }
      if (next.lastUpdatedAt) {
        setMysqlLastSavedAt((prev) => prev || next.lastUpdatedAt);
      }
    }
    return next;
  }, []);

  const refreshFromHostingerMySql = useCallback(async () => {
    if (!dbToken) return;
    setMysqlSyncing(true);
    setSyncError(null);
    try {
      const loaded = await loadHostingerWorkspace(dbToken);
      if (loaded.exists && loaded.snapshot) {
        const serialized = JSON.stringify(loaded.snapshot);
        lastMySqlSyncedJsonRef.current = serialized;
        setWorkspace(loaded.snapshot);
        setMysqlVersion(loaded.version);
        setMysqlLastSavedAt(loaded.updatedAt);
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unable to refresh from Hostinger MySQL.');
    } finally {
      setMysqlSyncing(false);
    }
  }, [dbToken]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const status = await refreshDbStatus();
      if (!active) return;
      if (status?.connected && !session && typeof window !== 'undefined') {
        const brandingRes = await fetchHostingerBranding();
        if (active && brandingRes?.branding) {
          setWorkspace((prev) => ({
            ...prev,
            companyProfile: {
              ...prev.companyProfile,
              companyName: brandingRes.branding?.companyName || prev.companyProfile.companyName,
              tagline: brandingRes.branding?.tagline || prev.companyProfile.tagline,
              logoDataUrl: brandingRes.branding?.logoDataUrl || prev.companyProfile.logoDataUrl,
            },
          }));
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshDbStatus]);

  useEffect(() => {
    try {
      if (session) {
        sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
      } else {
        sessionStorage.removeItem(AUTH_SESSION_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [session]);

  useEffect(() => {
    if (effectiveBackend !== 'google_cloud') {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(workspace));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [workspace, effectiveBackend]);

  // Persist workspace mutations live to Hostinger MySQL when MySQL is the active live backend
  useEffect(() => {
    if (effectiveBackend !== 'hostinger_mysql' || !dbToken) return;
    const serialized = JSON.stringify(workspace);
    if (serialized === lastMySqlSyncedJsonRef.current) return;

    const timer = setTimeout(() => {
      void (async () => {
        if (mysqlSavingRef.current) return;
        mysqlSavingRef.current = true;
        setMysqlSyncing(true);
        try {
          const saved = await saveHostingerWorkspace({
            dbToken,
            snapshot: workspace,
          });
          lastMySqlSyncedJsonRef.current = serialized;
          setMysqlVersion(saved.version);
          setMysqlLastSavedAt(saved.updatedAt);
          setSyncError(null);
        } catch (err) {
          setSyncError(
            err instanceof Error ? err.message : 'Unable to save changes to Hostinger MySQL.'
          );
        } finally {
          mysqlSavingRef.current = false;
          setMysqlSyncing(false);
        }
      })();
    }, 450);

    return () => clearTimeout(timer);
  }, [workspace, effectiveBackend, dbToken]);

  // Background multi-device sync check & online recovery when Hostinger MySQL is live
  useEffect(() => {
    if (effectiveBackend !== 'hostinger_mysql' || !dbToken) return;
    const checkRemote = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (mysqlSavingRef.current) return;
      const latest = await fetchHostingerDbStatus();
      if (latest?.connected) {
        setDbStatus(latest);
        if (latest.version > mysqlVersion && latest.hasWorkspaceData) {
          await refreshFromHostingerMySql();
        }
      }
    };
    const interval = setInterval(() => {
      void checkRemote();
    }, 15000);
    const onOnline = () => {
      void checkRemote();
    };
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', onOnline);
    };
  }, [effectiveBackend, dbToken, mysqlVersion, refreshFromHostingerMySql]);

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setFirestoreQuotaExceeded(false);
        if (effectiveBackendRef.current !== 'hostinger_mysql') {
          setWorkspace(loadLocalWorkspace());
        }
        return;
      }
      if (nextUser.emailVerified) {
        void (async () => {
          try {
            const idToken = await nextUser.getIdToken();
            const res = await authenticateHostingerGoogle(idToken);
            if (res.ok && res.dbToken) {
              setDbToken(res.dbToken);
              if (res.mysqlConnected) {
                const loaded = await loadHostingerWorkspace(res.dbToken);
                if (loaded.exists && loaded.snapshot) {
                  lastMySqlSyncedJsonRef.current = JSON.stringify(loaded.snapshot);
                  setWorkspace(loaded.snapshot);
                  setMysqlVersion(loaded.version);
                  setMysqlLastSavedAt(loaded.updatedAt);
                }
              }
            }
          } catch {
            // Non-blocking: Firebase client auth remains active
          }
        })();
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const isAutostart =
      typeof window !== 'undefined' && window.location.search.includes('autostart=1');
    if (
      dbStatus?.connected &&
      authReady &&
      !user &&
      session &&
      !dbToken &&
      !isAutostart
    ) {
      setSession(null);
      try {
        sessionStorage.removeItem(AUTH_SESSION_KEY);
      } catch {
        // Ignore storage errors
      }
    }
  }, [dbStatus?.connected, authReady, user, session, dbToken]);

  const userUid = user?.uid || '';
  const userVerified = Boolean(user?.emailVerified);

  useEffect(() => {
    if (!authReady || !cloudConnected || !userUid || !userVerified) return;

    let active = true;
    let messageUnsub: (() => void) | null = null;
    setCloudLoading(true);
    setSyncError(null);
    const uid = userUid;

    const mapSnap = <T extends { id: string }>(
      docs: { id: string; data: () => Record<string, unknown> }[]
    ): T[] =>
      docs.map((d) => {
        const raw = d.data();
        return {
          ...raw,
          id: d.id,
          createdAt: toIsoString(raw.createdAt),
          updatedAt: toIsoString(raw.updatedAt),
        } as unknown as T;
      });

    const fetchBoundedCol = async <T extends { id: string }>(colName: string): Promise<T[]> => {
      const maxDocs = COLLECTION_READ_LIMITS[colName] ?? 200;
      try {
        const snap = await getDocs(
          query(collection(db, colName), where('ownerId', '==', uid), limit(maxDocs))
        );
        return mapSnap<T>(snap.docs);
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          throw err;
        }
        setSyncError(extractReadableSyncError(err));
        handleFirestoreError(err, OperationType.LIST, colName);
      }
    };

    const hydrateCloudWorkspace = async () => {
      try {
        // Stage 1: Core workspace identity & hierarchy (probing quota early before heavy media reads)
        const [profiles, projects, towers, employees] = await Promise.all([
          fetchBoundedCol<CompanyProfile>('company_profiles'),
          fetchBoundedCol<Project>('projects'),
          fetchBoundedCol<Tower>('towers'),
          fetchBoundedCol<Employee>('employees'),
        ]);
        if (!active) return;

        setWorkspace((prev) => ({
          ...prev,
          companyProfile: profiles[0]
            ? {
                ...createDefaultCompanyProfile(uid),
                ...profiles[0],
                requireFinishBeforeNewWork: profiles[0].requireFinishBeforeNewWork !== false,
                tileZoneCatalog:
                  profiles[0].tileZoneCatalog && profiles[0].tileZoneCatalog.length > 0
                    ? profiles[0].tileZoneCatalog
                    : TILE_ZONES.map((z) => ({ ...z })),
              }
            : createDefaultCompanyProfile(uid),
          projects,
          towers,
          employees,
        }));

        // Stage 2: Site grid & operational records
        const [flats, deployments, assignments, attendance] = await Promise.all([
          fetchBoundedCol<FlatUnit>('flats'),
          fetchBoundedCol<DeploymentRecord>('deployments'),
          fetchBoundedCol<WorkAssignment>('assignments'),
          fetchBoundedCol<AttendanceRecord>('attendance'),
        ]);
        if (!active) return;

        setWorkspace((prev) => ({
          ...prev,
          flats,
          deployments,
          assignments,
          attendance,
        }));

        // Stage 3: Payroll, advances, expenses, logs & audits
        const [advances, expenses, settlements, dailySiteLogs, paymentDeletionLogs] =
          await Promise.all([
            fetchBoundedCol<AdvanceEntry>('advances'),
            fetchBoundedCol<SiteExpense>('expenses'),
            fetchBoundedCol<SettlementEntry>('settlements'),
            fetchBoundedCol<DailySiteLog>('site_logs'),
            fetchBoundedCol<PaymentDeletionAuditLog>('payment_deletion_logs'),
          ]);
        if (!active) return;

        setWorkspace((prev) => ({
          ...prev,
          advances,
          expenses,
          settlements,
          dailySiteLogs,
          paymentDeletionLogs,
        }));

        // Stage 4: Larger document, media & inspection collections (bounded one-time reads, not permanent listeners)
        const [
          employeeDocuments,
          removedEmployees,
          billingDocuments,
          companyDocuments,
          photoReports,
          photoReportItems,
          machineryAllotments,
          machineryStock,
          supervisorMachineryIssues,
          flatMaterialPlans,
          qcInspections,
        ] = await Promise.all([
          fetchBoundedCol<EmployeeDocument>('employee_docs'),
          fetchBoundedCol<RemovedEmployeeBackup>('employee_backups'),
          fetchBoundedCol<BillingDocument>('billing_docs'),
          fetchBoundedCol<CompanyDocument>('company_documents'),
          fetchBoundedCol<PhotoInspectionReport>('photo_reports'),
          fetchBoundedCol<PhotoReportItem>('photo_report_items'),
          fetchBoundedCol<MachineryAllotment>('machinery_allotments'),
          fetchBoundedCol<MachineryStockItem>('machinery_stock'),
          fetchBoundedCol<SupervisorMachineryIssue>('supervisor_machinery_issues'),
          fetchBoundedCol<FlatMaterialPlan>('flat_material_plans'),
          fetchBoundedCol<QcInspectionRecord>('qc_inspections'),
        ]);
        if (!active) return;

        setWorkspace((prev) => ({
          ...prev,
          employeeDocuments,
          removedEmployees,
          billingDocuments,
          companyDocuments,
          photoReports,
          photoReportItems,
          machineryAllotments,
          machineryStock,
          supervisorMachineryIssues,
          flatMaterialPlans,
          qcInspections,
        }));

        // Stage 5: Single bounded live listener reserved for real-time team messenger updates
        const messagesQ = query(
          collection(db, 'team_messages'),
          where('ownerId', '==', uid),
          limit(COLLECTION_READ_LIMITS.team_messages)
        );
        messageUnsub = onSnapshot(
          messagesQ,
          (snapshot) => {
            if (!active) return;
            const items = mapSnap<TeamMessage>(snapshot.docs);
            setWorkspace((prev) => ({
              ...prev,
              teamMessages: items,
            }));
          },
          (err) => {
            if (!active) return;
            if (isFirestoreQuotaError(err)) {
              activateQuotaFallback();
              if (messageUnsub) {
                messageUnsub();
                messageUnsub = null;
              }
              return;
            }
            setSyncError(extractReadableSyncError(err));
            handleFirestoreError(err, OperationType.LIST, 'team_messages');
          }
        );
      } catch (err) {
        if (!active) return;
        if (isFirestoreQuotaError(err)) {
          activateQuotaFallback();
          return;
        }
        setSyncError(extractReadableSyncError(err));
      } finally {
        if (active) {
          setCloudLoading(false);
        }
      }
    };

    void hydrateCloudWorkspace();

    return () => {
      active = false;
      if (messageUnsub) {
        messageUnsub();
      }
    };
  }, [authReady, cloudConnected, userUid, userVerified, cloudSyncNonce, activateQuotaFallback]);

  const loginWithCredentials = useCallback(
    (role: AuthRole, identifier: string, secret: string) => {
      const res = authenticateWorkspaceUser({
        role,
        identifier,
        secret,
        companyProfile: workspace.companyProfile,
        employees: workspace.employees,
        towers: workspace.towers,
      });
      if (res.ok) {
        setSession(res.session);
        return { ok: true };
      }
      return { ok: false, error: res.error };
    },
    [workspace.companyProfile, workspace.employees, workspace.towers]
  );

  const logoutSession = useCallback(async () => {
    setSession(null);
    if (!googleSignedIn) {
      setDbToken(null);
    }
    try {
      sessionStorage.removeItem(AUTH_SESSION_KEY);
    } catch {
      // Ignore
    }
  }, [googleSignedIn]);

  const loginWithWorkspaceAuth = useCallback(
    async (role: AuthRole, identifier: string, secret: string): Promise<{ ok: boolean; error?: string }> => {
      const status = dbStatus || (await refreshDbStatus());
      if (status?.connected) {
        try {
          const res = await authenticateHostingerLogin({ role, identifier, secret });
          if (!res.ok || !res.dbToken || !res.session) {
            return { ok: false, error: res.error || 'Login failed.' };
          }
          setDbToken(res.dbToken);
          if (res.exists && res.snapshot) {
            lastMySqlSyncedJsonRef.current = JSON.stringify(res.snapshot);
            setWorkspace(res.snapshot);
            if (res.version) setMysqlVersion(res.version);
            if (res.updatedAt) setMysqlLastSavedAt(res.updatedAt);
          } else if (role === 'admin') {
            const initialSnapshot =
              workspace.projects.length > 0 ? workspace : createSeedWorkspace('hostinger-avy-infra');
            const saved = await saveHostingerWorkspace({
              dbToken: res.dbToken,
              snapshot: initialSnapshot,
              eventType: 'initial_seed',
              summary: 'Initial Hostinger MySQL workspace setup',
            });
            lastMySqlSyncedJsonRef.current = JSON.stringify(initialSnapshot);
            setWorkspace(initialSnapshot);
            setMysqlVersion(saved.version);
            setMysqlLastSavedAt(saved.updatedAt);
          }
          setSession(res.session);
          setSyncError(null);
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to reach Hostinger MySQL login.',
          };
        }
      }
      return loginWithCredentials(role, identifier, secret);
    },
    [dbStatus, refreshDbStatus, workspace, loginWithCredentials]
  );

  const signInWithGoogle = useCallback(async () => {
    setFirestoreQuotaExceeded(false);
    setSyncError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setSyncError(extractReadableSyncError(err));
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setFirestoreQuotaExceeded(false);
    setSyncError(null);
    setDbToken(null);
  }, []);

  const ownerUid = cloudConnected && user ? user.uid : 'local-avy-infra';

  const syncHostingerToGoogleCloud = useCallback(async () => {
    if (!user || !user.emailVerified) {
      throw new Error('Sign in with Google first to sync with Google Cloud.');
    }
    setCloudLoading(true);
    setSyncError(null);
    const uid = user.uid;
    const sourceWorkspace =
      workspace.projects && workspace.projects.length > 0
        ? workspace
        : createSeedWorkspace(uid);
    const payload = buildNamespacedCloudSeedPayload(uid, sourceWorkspace, {
      adminUsername: DEFAULT_ADMIN_USERNAME,
      adminPassword: DEFAULT_ADMIN_PASSWORD,
      adminEditPin: DEFAULT_ADMIN_EDIT_PIN,
      userPin: DEFAULT_USER_PIN,
    });

    const upsertCollection = async (
      colName: string,
      items: Array<{ id: string; data: Record<string, unknown> }>
    ) => {
      for (const item of items) {
        await setDoc(
          doc(db, colName, item.id),
          {
            ...item.data,
            ...tsUpdate(),
          },
          { merge: true }
        );
      }
    };

    try {
      const existingProfilesSnap = await getDocs(
        query(
          collection(db, 'company_profiles'),
          where('ownerId', '==', uid),
          limit(COLLECTION_READ_LIMITS.company_profiles)
        )
      );
      if (!existingProfilesSnap.empty) {
        await updateDoc(existingProfilesSnap.docs[0].ref, {
          ...payload.companyProfile.mutable,
          ...tsUpdate(),
        });
      } else {
        await setDoc(doc(db, 'company_profiles', payload.companyProfile.docId), {
          ownerId: uid,
          ...payload.companyProfile.mutable,
          ...tsCreate(),
        });
      }

      await upsertCollection('projects', payload.projects);
      await upsertCollection('employees', payload.employees);
      await upsertCollection('towers', payload.towers);
      await upsertCollection('flats', payload.flats);
      await upsertCollection('employee_docs', payload.employeeDocuments);
      await upsertCollection('employee_backups', payload.removedEmployees);
      await upsertCollection('deployments', payload.deployments);
      await upsertCollection('assignments', payload.assignments);
      await upsertCollection('attendance', payload.attendance);
      await upsertCollection('advances', payload.advances);
      await upsertCollection('expenses', payload.expenses);
      await upsertCollection('settlements', payload.settlements);
      await upsertCollection('site_logs', payload.dailySiteLogs);
      await upsertCollection('billing_docs', payload.billingDocuments);
      await upsertCollection('company_documents', payload.companyDocuments);
      await upsertCollection('team_messages', payload.teamMessages);
      await upsertCollection('payment_deletion_logs', payload.paymentDeletionLogs);
      await upsertCollection('photo_reports', payload.photoReports);
      await upsertCollection('photo_report_items', payload.photoReportItems);
      await upsertCollection('machinery_allotments', payload.machineryAllotments);
      await upsertCollection('machinery_stock', payload.machineryStock);
      await upsertCollection('supervisor_machinery_issues', payload.supervisorMachineryIssues);
      await upsertCollection('flat_material_plans', payload.flatMaterialPlans);
      await upsertCollection('qc_inspections', payload.qcInspections);
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        activateQuotaFallback();
        throw new Error(formatFirestoreQuotaNotice());
      }
      setSyncError(extractReadableSyncError(err));
      throw err;
    } finally {
      setCloudLoading(false);
    }
  }, [user, workspace, activateQuotaFallback]);

  const importGoogleCloudToHostingerMySql = useCallback(async () => {
    if (!user || !user.emailVerified) {
      throw new Error('Sign in with Google first to import from Google Cloud.');
    }
    setCloudLoading(true);
    setSyncError(null);
    const uid = user.uid;
    const fetchCol = async <T extends { id: string }>(colName: string): Promise<T[]> => {
      const maxDocs = COLLECTION_READ_LIMITS[colName] ?? 200;
      const snap = await getDocs(
        query(collection(db, colName), where('ownerId', '==', uid), limit(maxDocs))
      );
      return snap.docs.map((d) => {
        const raw = d.data();
        return {
          ...raw,
          id: d.id,
          createdAt: toIsoString(raw.createdAt),
          updatedAt: toIsoString(raw.updatedAt),
        } as unknown as T;
      });
    };

    try {
      const profiles = await fetchCol<CompanyProfile>('company_profiles');
      const [
        projects,
        towers,
        flats,
        employees,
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
        machineryStock,
        supervisorMachineryIssues,
        flatMaterialPlans,
        qcInspections,
      ] = await Promise.all([
        fetchCol<Project>('projects'),
        fetchCol<Tower>('towers'),
        fetchCol<FlatUnit>('flats'),
        fetchCol<Employee>('employees'),
        fetchCol<EmployeeDocument>('employee_docs'),
        fetchCol<RemovedEmployeeBackup>('employee_backups'),
        fetchCol<DeploymentRecord>('deployments'),
        fetchCol<WorkAssignment>('assignments'),
        fetchCol<AttendanceRecord>('attendance'),
        fetchCol<AdvanceEntry>('advances'),
        fetchCol<SiteExpense>('expenses'),
        fetchCol<SettlementEntry>('settlements'),
        fetchCol<DailySiteLog>('site_logs'),
        fetchCol<BillingDocument>('billing_docs'),
        fetchCol<CompanyDocument>('company_documents'),
        fetchCol<TeamMessage>('team_messages'),
        fetchCol<PaymentDeletionAuditLog>('payment_deletion_logs'),
        fetchCol<PhotoInspectionReport>('photo_reports'),
        fetchCol<PhotoReportItem>('photo_report_items'),
        fetchCol<MachineryAllotment>('machinery_allotments'),
        fetchCol<MachineryStockItem>('machinery_stock'),
        fetchCol<SupervisorMachineryIssue>('supervisor_machinery_issues'),
        fetchCol<FlatMaterialPlan>('flat_material_plans'),
        fetchCol<QcInspectionRecord>('qc_inspections'),
      ]);

      const nextSnapshot: WorkspaceSnapshot = {
        companyProfile: profiles[0]
          ? {
              ...createDefaultCompanyProfile(uid),
              ...profiles[0],
              requireFinishBeforeNewWork: profiles[0].requireFinishBeforeNewWork !== false,
              tileZoneCatalog:
                profiles[0].tileZoneCatalog && profiles[0].tileZoneCatalog.length > 0
                  ? profiles[0].tileZoneCatalog
                  : TILE_ZONES.map((z) => ({ ...z })),
              customToolCatalog: Array.isArray(profiles[0].customToolCatalog)
                ? profiles[0].customToolCatalog
                : DEFAULT_CUSTOM_TOOLS,
            }
          : workspace.companyProfile,
        projects,
        towers,
        flats,
        employees,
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
        machineryStock,
        supervisorMachineryIssues,
        flatMaterialPlans,
        qcInspections,
      };

      setWorkspace(nextSnapshot);
      if (effectiveBackend === 'hostinger_mysql' && dbToken) {
        const saved = await saveHostingerWorkspace({
          dbToken,
          snapshot: nextSnapshot,
          eventType: 'google_import',
          summary: `Imported ${projects.length} projects & ${employees.length} crew from Google Cloud`,
        });
        lastMySqlSyncedJsonRef.current = JSON.stringify(nextSnapshot);
        setMysqlVersion(saved.version);
        setMysqlLastSavedAt(saved.updatedAt);
      }
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        activateQuotaFallback();
        throw new Error(formatFirestoreQuotaNotice());
      }
      setSyncError(extractReadableSyncError(err));
      throw err;
    } finally {
      setCloudLoading(false);
    }
  }, [user, workspace.companyProfile, effectiveBackend, dbToken, activateQuotaFallback]);

  const seedCloudFromLocal = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    setCloudLoading(true);
    setSyncError(null);
    const uid = user.uid;
    const rawLocal = loadLocalWorkspace();
    const sourceWorkspace =
      rawLocal.projects && rawLocal.projects.length > 0
        ? rawLocal
        : createSeedWorkspace(uid);

    const payload = buildNamespacedCloudSeedPayload(uid, sourceWorkspace, {
      adminUsername: DEFAULT_ADMIN_USERNAME,
      adminPassword: DEFAULT_ADMIN_PASSWORD,
      adminEditPin: DEFAULT_ADMIN_EDIT_PIN,
      userPin: DEFAULT_USER_PIN,
    });

    const fetchExistingOwnerIds = async (colName: string): Promise<Set<string>> => {
      const maxDocs = COLLECTION_READ_LIMITS[colName] ?? 400;
      const snap = await getDocs(
        query(collection(db, colName), where('ownerId', '==', uid), limit(maxDocs))
      );
      return new Set(snap.docs.map((d) => d.id));
    };

    const seedCollection = async (
      colName: string,
      items: Array<{ id: string; data: Record<string, unknown> }>
    ) => {
      if (items.length === 0) return;
      const existingIds = await fetchExistingOwnerIds(colName);
      for (const item of items) {
        if (existingIds.has(item.id)) continue;
        await setDoc(doc(db, colName, item.id), {
          ...item.data,
          ...tsCreate(),
        });
      }
    };

    try {
      const existingProfilesSnap = await getDocs(
        query(
          collection(db, 'company_profiles'),
          where('ownerId', '==', uid),
          limit(COLLECTION_READ_LIMITS.company_profiles)
        )
      );
      if (!existingProfilesSnap.empty) {
        await updateDoc(existingProfilesSnap.docs[0].ref, {
          ...payload.companyProfile.mutable,
          ...tsUpdate(),
        });
      } else {
        const cpRef = doc(db, 'company_profiles', payload.companyProfile.docId);
        await setDoc(cpRef, {
          ownerId: uid,
          ...payload.companyProfile.mutable,
          ...tsCreate(),
        });
      }

      // Parent collections must be committed first because Firestore rules verify ownsDoc()
      await seedCollection('projects', payload.projects);
      await seedCollection('employees', payload.employees);
      await seedCollection('towers', payload.towers);
      await seedCollection('flats', payload.flats);

      // Dependent collections
      await seedCollection('employee_docs', payload.employeeDocuments);
      await seedCollection('employee_backups', payload.removedEmployees);
      await seedCollection('deployments', payload.deployments);
      await seedCollection('assignments', payload.assignments);
      await seedCollection('attendance', payload.attendance);
      await seedCollection('advances', payload.advances);
      await seedCollection('expenses', payload.expenses);
      await seedCollection('settlements', payload.settlements);
      await seedCollection('site_logs', payload.dailySiteLogs);
      await seedCollection('billing_docs', payload.billingDocuments);
      await seedCollection('company_documents', payload.companyDocuments);
      await seedCollection('team_messages', payload.teamMessages);
      await seedCollection('payment_deletion_logs', payload.paymentDeletionLogs);
      await seedCollection('photo_reports', payload.photoReports);
      await seedCollection('photo_report_items', payload.photoReportItems);
      await seedCollection('machinery_allotments', payload.machineryAllotments);
      await seedCollection('machinery_stock', payload.machineryStock);
      await seedCollection('supervisor_machinery_issues', payload.supervisorMachineryIssues);
      await seedCollection('flat_material_plans', payload.flatMaterialPlans);
      await seedCollection('qc_inspections', payload.qcInspections);
      setCloudSyncNonce((n) => n + 1);
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        activateQuotaFallback();
        return;
      }
      setSyncError(extractReadableSyncError(err));
      handleFirestoreError(err, OperationType.WRITE, 'seedCloudFromLocal');
    } finally {
      setCloudLoading(false);
    }
  }, [user, activateQuotaFallback]);

  const upsertCloudQrPass = useCallback(
    async (
      emp: Employee,
      token: string,
      overrides?: {
        deployments?: DeploymentRecord[];
        assignments?: WorkAssignment[];
        attendance?: AttendanceRecord[];
      }
    ) => {
      if (!cloudConnected || !token || token.length < 16) return;
      const passData = buildEmployeeQrPassData({
        employee: { ...emp, qrToken: token },
        companyName: workspace.companyProfile?.companyName || 'AVY INFRA',
        projects: workspace.projects,
        towers: workspace.towers,
        deployments: overrides?.deployments || workspace.deployments,
        assignments: overrides?.assignments || workspace.assignments,
        attendance: overrides?.attendance || workspace.attendance,
      });
      try {
        const passRef = doc(db, 'qr_passes', token);
        const existingSnap = await getDoc(passRef);
        if (existingSnap.exists()) {
          await updateDoc(passRef, {
            empCode: passData.empCode,
            fullName: passData.fullName,
            role: passData.role,
            status: passData.status,
            companyName: passData.companyName,
            joiningDate: passData.joiningDate,
            currentProjectName: passData.currentProjectName,
            currentTowerName: passData.currentTowerName,
            deployedSince: passData.deployedSince,
            todayAttendanceStatus: passData.todayAttendanceStatus,
            todayAttendanceDate: passData.todayAttendanceDate,
            completedZonesCount: passData.completedZonesCount,
            activeAssignments: passData.activeAssignments,
            recentDeployments: passData.recentDeployments,
            ...tsUpdate(),
          });
        } else {
          await setDoc(passRef, {
            ownerId: ownerUid,
            ...passData,
            ...tsCreate(),
          });
        }
      } catch {
        // Non-blocking: URL fallback still works if rules or offline limit hit
      }
    },
    [
      cloudConnected,
      ownerUid,
      workspace.companyProfile,
      workspace.projects,
      workspace.towers,
      workspace.deployments,
      workspace.assignments,
      workspace.attendance,
    ]
  );

  const ensureEmployeeQrPass = useCallback(
    async (employeeId: string): Promise<{ qrToken: string; scanUrl: string }> => {
      const emp = workspace.employees.find((e) => e.id === employeeId);
      if (!emp) {
        return { qrToken: '', scanUrl: typeof window !== 'undefined' ? window.location.origin : '' };
      }

      const token = emp.qrToken && emp.qrToken.length >= 16 ? emp.qrToken : generateQrPassToken();
      if (!emp.qrToken || emp.qrToken.length < 16) {
        if (cloudConnected) {
          try {
            await updateDoc(doc(db, 'employees', emp.id), {
              qrToken: token,
              ...tsUpdate(),
            });
          } catch {
            // Keep token for local URL generation even if offline
          }
        }
        const nowIso = new Date().toISOString();
        setWorkspace((prev) => ({
          ...prev,
          employees: prev.employees.map((item) =>
            item.id === emp.id ? { ...item, qrToken: token, updatedAt: nowIso } : item
          ),
        }));
      }

      const nextEmp: Employee = { ...emp, qrToken: token };
      if (cloudConnected) {
        await upsertCloudQrPass(nextEmp, token);
      }

      const passData = buildEmployeeQrPassData({
        employee: nextEmp,
        companyName: workspace.companyProfile?.companyName || 'AVY INFRA',
        projects: workspace.projects,
        towers: workspace.towers,
        deployments: workspace.deployments,
        assignments: workspace.assignments,
        attendance: workspace.attendance,
      });

      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      return {
        qrToken: token,
        scanUrl: buildEmployeeQrScanUrl({ origin, passData, qrToken: token }),
      };
    },
    [
      cloudConnected,
      upsertCloudQrPass,
      workspace.employees,
      workspace.companyProfile,
      workspace.projects,
      workspace.towers,
      workspace.deployments,
      workspace.assignments,
      workspace.attendance,
    ]
  );

  const resetDemoData = useCallback(() => {
    const fresh = createSeedWorkspace('local-avy-infra');
    setWorkspace(fresh);
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(fresh));
  }, []);

  // --- Company Profile & Custom Tile Areas ---
  const saveCompanyProfileToBackend = useCallback(
    async (nextProfile: CompanyProfile) => {
      const guaranteedCatalog =
        nextProfile.tileZoneCatalog && nextProfile.tileZoneCatalog.length > 0
          ? nextProfile.tileZoneCatalog
          : TILE_ZONES.map((z) => ({ ...z }));

      const cleanMutable = stripUndefinedDeep({
        companyName: clampString(nextProfile.companyName || 'AVY INFRA', 120) || 'AVY INFRA',
        tagline: clampString(nextProfile.tagline, 160),
        address: clampString(nextProfile.address, 300),
        hrContact: clampString(nextProfile.hrContact, 40),
        hrEmail: clampString(nextProfile.hrEmail, 120),
        gstNumber: clampString(nextProfile.gstNumber, 40),
        pfEstCode: clampString(nextProfile.pfEstCode, 60),
        esiCode: clampString(nextProfile.esiCode, 60),
        signatoryName: clampString(nextProfile.signatoryName, 100),
        logoDataUrl: (nextProfile.logoDataUrl || '').slice(0, 120000),
        requireFinishBeforeNewWork: nextProfile.requireFinishBeforeNewWork !== false,
        adminUsername: clampString(nextProfile.adminUsername || DEFAULT_ADMIN_USERNAME, 60),
        adminPassword: clampString(nextProfile.adminPassword || DEFAULT_ADMIN_PASSWORD, 80),
        adminEditPin: clampString(nextProfile.adminEditPin || DEFAULT_ADMIN_EDIT_PIN, 24),
        ...(nextProfile.qcUsername?.trim()
          ? { qcUsername: clampString(nextProfile.qcUsername.trim(), 60) }
          : {}),
        ...(nextProfile.qcPassword?.trim()
          ? { qcPassword: clampString(nextProfile.qcPassword.trim(), 80) }
          : {}),
        supervisorCanEditAttendance: Boolean(nextProfile.supervisorCanEditAttendance),
        customAdvanceCategories: Array.isArray(nextProfile.customAdvanceCategories)
          ? nextProfile.customAdvanceCategories
              .map((c) => clampString(c, 60))
              .filter(Boolean)
              .slice(0, 30)
          : [],
        customExpenseCategories: Array.isArray(nextProfile.customExpenseCategories)
          ? nextProfile.customExpenseCategories
              .map((c) => clampString(c, 60))
              .filter(Boolean)
              .slice(0, 30)
          : [],
        weeklyExpenseBudget:
          typeof nextProfile.weeklyExpenseBudget === 'number' &&
          Number.isFinite(nextProfile.weeklyExpenseBudget)
            ? Math.max(0, Math.min(100000000, Math.round(nextProfile.weeklyExpenseBudget)))
            : DEFAULT_WEEKLY_EXPENSE_BUDGET,
        idCardFrontBgDataUrl: (nextProfile.idCardFrontBgDataUrl || '').slice(0, 120000),
        idCardBackBgDataUrl: (nextProfile.idCardBackBgDataUrl || '').slice(0, 120000),
        idCardBgColor: clampString(nextProfile.idCardBgColor || '#ffffff', 24),
        idCardHeaderColor: clampString(nextProfile.idCardHeaderColor || '#0f172a', 24),
        idCardAccentColor: clampString(nextProfile.idCardAccentColor || '#c2410c', 24),
        idCardTextColor: clampString(nextProfile.idCardTextColor || '#0f172a', 24),
        idCardBgOpacity:
          typeof nextProfile.idCardBgOpacity === 'number' &&
          Number.isFinite(nextProfile.idCardBgOpacity)
            ? Math.max(0, Math.min(1, nextProfile.idCardBgOpacity))
            : 0.22,
        quotationLetterheadBgDataUrl: (nextProfile.quotationLetterheadBgDataUrl || '').slice(0, 240000),
        quotationLetterheadOpacity:
          typeof nextProfile.quotationLetterheadOpacity === 'number' &&
          Number.isFinite(nextProfile.quotationLetterheadOpacity)
            ? Math.max(0, Math.min(1, nextProfile.quotationLetterheadOpacity))
            : 0.14,
        tileZoneCatalog: stripUndefinedDeep(guaranteedCatalog).slice(0, 40),
        customToolCatalog: Array.isArray(nextProfile.customToolCatalog)
          ? nextProfile.customToolCatalog
              .map((t) => clampString(t, 80))
              .filter(Boolean)
              .slice(0, 40)
          : DEFAULT_CUSTOM_TOOLS,
      });

      const resolvedProfile: CompanyProfile = {
        ...nextProfile,
        ...cleanMutable,
        ownerId: ownerUid,
      };

      if (cloudConnected) {
        const docId = sanitizeId(
          nextProfile.id && nextProfile.id !== `company_local-avy-infra`
            ? nextProfile.id
            : `company_${ownerUid}`
        );
        const docRef = doc(db, 'company_profiles', docId);
        try {
          const existingSnap = await getDocs(
            query(
              collection(db, 'company_profiles'),
              where('ownerId', '==', ownerUid),
              limit(COLLECTION_READ_LIMITS.company_profiles)
            )
          );
          if (!existingSnap.empty) {
            const targetDoc = existingSnap.docs[0];
            await updateDoc(targetDoc.ref, {
              ...cleanMutable,
              ...tsUpdate(),
            });
            setWorkspace((prev) => ({
              ...prev,
              companyProfile: { ...resolvedProfile, id: targetDoc.id },
            }));
          } else {
            await setDoc(docRef, {
              ownerId: ownerUid,
              ...cleanMutable,
              ...tsCreate(),
            });
            setWorkspace((prev) => ({
              ...prev,
              companyProfile: { ...resolvedProfile, id: docId },
            }));
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.WRITE, `company_profiles/${docId}`);
          setWorkspace((prev) => ({
            ...prev,
            companyProfile: resolvedProfile,
          }));
        }
      } else {
        setWorkspace((prev) => ({
          ...prev,
          companyProfile: resolvedProfile,
        }));
      }
    },
    [cloudConnected, ownerUid, handleCloudMutationError]
  );

  const updateCompanyProfile = useCallback(
    async (patch: Partial<CompanyProfile>): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can modify company or access settings.');
      }
      const nowIso = new Date().toISOString();
      const nextProfile: CompanyProfile = {
        ...workspace.companyProfile,
        ...patch,
        ownerId: ownerUid,
        updatedAt: nowIso,
      };
      await saveCompanyProfileToBackend(nextProfile);
    },
    [workspace.companyProfile, ownerUid, saveCompanyProfileToBackend, session]
  );

  const updateTileZoneCatalog = useCallback(
    async (catalog: TileZoneDefinition[]): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can customize default tile areas.');
      }
      const nowIso = new Date().toISOString();
      const cleanCatalog = (catalog.length > 0 ? catalog : TILE_ZONES).slice(0, 40).map((item) => ({
        key: item.key,
        label: clampString(item.label, 80) || 'Tile Area',
        category: item.category,
        defaultSqft: Math.max(0, Number(item.defaultSqft) || 0),
        isDefault: Boolean(item.isDefault),
      }));
      const nextProfile: CompanyProfile = {
        ...workspace.companyProfile,
        tileZoneCatalog: cleanCatalog,
        ownerId: ownerUid,
        updatedAt: nowIso,
      };
      await saveCompanyProfileToBackend(nextProfile);
    },
    [workspace.companyProfile, ownerUid, saveCompanyProfileToBackend, session]
  );

  const addCustomZoneToFlat = useCallback(
    async (input: {
      flatId: string;
      label: string;
      category: TileZoneCategory;
      sqft: number;
    }): Promise<void> => {
      const flat = workspace.flats.find((f) => f.id === input.flatId);
      if (!flat) return;
      const baseKey = slugifyZoneKey(input.label);
      let zoneKey = baseKey;
      let n = 2;
      while (flat.zones[zoneKey]) {
        zoneKey = `${baseKey}_${n++}`;
      }
      const nowIso = new Date().toISOString();
      const updatedZones = stripUndefinedDeep({
        ...flat.zones,
        [zoneKey]: {
          status: 'not_started' as ZoneStatus,
          sqft: Math.max(0, Number(input.sqft) || 0),
          label: clampString(input.label, 80),
          category: input.category,
          updatedDate: getTodayIso(),
        },
      });

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'flats', flat.id), {
            zones: updatedZones,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `flats/${flat.id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: prev.flats.map((f) =>
          f.id === flat.id ? { ...f, zones: updatedZones, updatedAt: nowIso } : f
        ),
      }));
    },
    [cloudConnected, workspace.flats, handleCloudMutationError]
  );

  const addCustomZonesToWholeFloor = useCallback(
    async (input: {
      towerId: string;
      floorNumber: number;
      items: WholeFloorCustomZoneItem[];
    }): Promise<{ updatedCount: number; skippedAtLimitCount: number }> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can add custom tile areas across a whole floor.');
      }
      const nowIso = new Date().toISOString();
      const res = addCustomZonesToFlatsBatch({
        flats: workspace.flats,
        towerId: input.towerId,
        floorNumber: input.floorNumber,
        items: input.items.map((it) => ({
          label: clampString(it.label, 80),
          category: it.category,
          sqft: it.sqft,
          status: it.status,
        })),
        updatedDate: getTodayIso(),
        nowIso,
      });

      if (res.modifiedCount === 0) {
        return { updatedCount: 0, skippedAtLimitCount: res.skippedAtLimitCount };
      }

      if (cloudConnected) {
        const modifiedSet = new Set(res.modifiedFlatIds);
        const modifiedFlats = res.updatedFlats.filter((f) => modifiedSet.has(f.id));
        try {
          for (let i = 0; i < modifiedFlats.length; i += 400) {
            const batch = writeBatch(db);
            const slice = modifiedFlats.slice(i, i + 400);
            for (const fl of slice) {
              batch.update(doc(db, 'flats', fl.id), {
                zones: stripUndefinedDeep(fl.zones),
                ...tsUpdate(),
              });
            }
            await batch.commit();
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `flats/floor_${input.floorNumber}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: res.updatedFlats,
      }));

      return {
        updatedCount: res.modifiedCount,
        skippedAtLimitCount: res.skippedAtLimitCount,
      };
    },
    [cloudConnected, workspace.flats, session, handleCloudMutationError]
  );

  const addCustomZoneToWholeFloor = useCallback(
    async (input: {
      towerId: string;
      floorNumber: number;
      label: string;
      category: TileZoneCategory;
      sqft: number;
      status?: ZoneStatus;
    }): Promise<{ updatedCount: number }> => {
      const res = await addCustomZonesToWholeFloor({
        towerId: input.towerId,
        floorNumber: input.floorNumber,
        items: [
          {
            label: input.label,
            category: input.category,
            sqft: input.sqft,
            status: input.status,
          },
        ],
      });
      return { updatedCount: res.updatedCount };
    },
    [addCustomZonesToWholeFloor]
  );

  const upsertFloorCommonAreas = useCallback(
    async (input: {
      projectId: string;
      towerId: string;
      floorNumbers: number[];
      items: WholeFloorCustomZoneItem[];
    }): Promise<{
      createdUnitsCount: number;
      updatedUnitsCount: number;
      addedZonesCount: number;
      skippedExistingCount: number;
      skippedAtLimitCount: number;
      firstCommonUnitId?: string;
    }> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can configure whole-floor common areas.');
      }
      const nowIso = new Date().toISOString();
      const today = getTodayIso();
      const floorLabelsByNumber: Record<number, string> = {};
      for (const fl of workspace.flats) {
        if (fl.towerId === input.towerId && fl.floorLabel && !floorLabelsByNumber[fl.floorNumber]) {
          floorLabelsByNumber[fl.floorNumber] = fl.floorLabel;
        }
      }

      const res = upsertFloorCommonUnitsBatch({
        existingFlats: workspace.flats,
        ownerId: ownerUid,
        projectId: input.projectId,
        towerId: input.towerId,
        floorNumbers: input.floorNumbers,
        floorLabelsByNumber,
        items: input.items.map((it) => ({
          label: clampString(it.label, 80),
          category: it.category,
          sqft: it.sqft,
          status: it.status,
        })),
        updatedDate: today,
        nowIso,
        makeFlatId: (twrId, _flNum, unitNum) =>
          sanitizeId(`flat_${twrId}_${unitNum.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`),
      });

      if (res.createdUnits.length === 0 && res.updatedUnits.length === 0) {
        return {
          createdUnitsCount: 0,
          updatedUnitsCount: 0,
          addedZonesCount: 0,
          skippedExistingCount: res.skippedExistingCount,
          skippedAtLimitCount: res.skippedAtLimitCount,
        };
      }

      if (cloudConnected) {
        try {
          for (let i = 0; i < res.createdUnits.length; i += 400) {
            const batch = writeBatch(db);
            for (const flat of res.createdUnits.slice(i, i + 400)) {
              batch.set(doc(db, 'flats', flat.id), {
                ownerId: ownerUid,
                projectId: flat.projectId,
                towerId: flat.towerId,
                floorNumber: flat.floorNumber,
                floorLabel: flat.floorLabel || formatFloorLabel(flat.floorNumber),
                unitNumber: flat.unitNumber,
                unitType: flat.unitType,
                zones: stripUndefinedDeep(flat.zones),
                ...tsCreate(),
              });
            }
            await batch.commit();
          }
          for (let i = 0; i < res.updatedUnits.length; i += 400) {
            const batch = writeBatch(db);
            for (const flat of res.updatedUnits.slice(i, i + 400)) {
              batch.update(doc(db, 'flats', flat.id), {
                zones: stripUndefinedDeep(flat.zones),
                ...tsUpdate(),
              });
            }
            await batch.commit();
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `flats/common_${input.towerId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: res.nextFlats,
      }));

      return {
        createdUnitsCount: res.createdUnits.length,
        updatedUnitsCount: res.updatedUnits.length,
        addedZonesCount: res.addedZonesCount,
        skippedExistingCount: res.skippedExistingCount,
        skippedAtLimitCount: res.skippedAtLimitCount,
        firstCommonUnitId: res.createdUnits[0]?.id || res.updatedUnits[0]?.id,
      };
    },
    [cloudConnected, ownerUid, session, workspace.flats, handleCloudMutationError]
  );

  const renameFlatZone = useCallback(
    async (input: {
      flatId: string;
      zoneKey: TileZoneKey;
      label: string;
      category: TileZoneCategory;
    }): Promise<void> => {
      const flat = workspace.flats.find((f) => f.id === input.flatId);
      if (!flat) return;
      const nowIso = new Date().toISOString();
      const prevZone = flat.zones[input.zoneKey] || {
        status: 'not_started' as ZoneStatus,
        sqft: 100,
      };
      const updatedZones = stripUndefinedDeep({
        ...flat.zones,
        [input.zoneKey]: {
          ...prevZone,
          label: clampString(input.label, 80),
          category: input.category,
        },
      });

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'flats', flat.id), {
            zones: updatedZones,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `flats/${flat.id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: prev.flats.map((f) =>
          f.id === flat.id ? { ...f, zones: updatedZones, updatedAt: nowIso } : f
        ),
      }));
    },
    [cloudConnected, workspace.flats, handleCloudMutationError]
  );

  const removeFlatZone = useCallback(
    async (flatId: string, zoneKey: TileZoneKey): Promise<void> => {
      const flat = workspace.flats.find((f) => f.id === flatId);
      if (!flat) return;
      const nowIso = new Date().toISOString();
      const rest = { ...flat.zones };
      delete rest[zoneKey];
      const updatedZones = stripUndefinedDeep(rest);

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'flats', flat.id), {
            zones: updatedZones,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `flats/${flat.id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: prev.flats.map((f) =>
          f.id === flat.id ? { ...f, zones: updatedZones, updatedAt: nowIso } : f
        ),
      }));
    },
    [cloudConnected, workspace.flats, handleCloudMutationError]
  );

  // --- Projects / Towers / Flats ---
  const addProject = useCallback(
    async (input: {
      name: string;
      location: string;
      placeId?: string;
      clientName: string;
      startDate?: string;
      finishDate?: string;
      managerName?: string;
      managerPhone?: string;
      engineerName?: string;
      engineerPhone?: string;
    }): Promise<Project> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can add projects.');
      }
      const nowIso = new Date().toISOString();
      const id = sanitizeId(`proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const cleanPlaceId = input.placeId ? clampString(input.placeId, 160) : '';
      const project: Project = {
        id,
        ownerId: ownerUid,
        name: clampString(input.name, 120),
        location: clampString(input.location, 160),
        ...(cleanPlaceId ? { placeId: cleanPlaceId } : {}),
        clientName: clampString(input.clientName, 120),
        status: 'active',
        startDate: clampString(input.startDate || getTodayIso(), 24),
        finishDate: clampString(input.finishDate, 24),
        managerName: clampString(input.managerName, 100),
        managerPhone: clampString(input.managerPhone, 24),
        engineerName: clampString(input.engineerName, 100),
        engineerPhone: clampString(input.engineerPhone, 24),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'projects', id), {
            ownerId: ownerUid,
            name: project.name,
            location: project.location,
            ...(cleanPlaceId ? { placeId: cleanPlaceId } : {}),
            clientName: project.clientName,
            status: project.status,
            startDate: project.startDate,
            finishDate: project.finishDate,
            managerName: project.managerName,
            managerPhone: project.managerPhone,
            engineerName: project.engineerName,
            engineerPhone: project.engineerPhone,
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `projects/${id}`);
        }
      }
      setWorkspace((prev) => ({ ...prev, projects: [project, ...prev.projects] }));
      return project;
    },
    [ownerUid, cloudConnected, session, handleCloudMutationError]
  );

  const updateProject = useCallback(
    async (projectId: string, patch: Partial<Project>): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can edit projects.');
      }
      const existing = workspace.projects.find((p) => p.id === projectId);
      if (!existing) return;
      const nowIso = new Date().toISOString();
      const merged: Project = {
        ...existing,
        ...patch,
        name: clampString(patch.name ?? existing.name, 120) || existing.name,
        location: clampString(patch.location ?? existing.location, 160),
        clientName: clampString(patch.clientName ?? existing.clientName, 120),
        status: patch.status ?? existing.status,
        startDate: clampString(patch.startDate ?? existing.startDate, 24),
        finishDate: clampString(patch.finishDate ?? existing.finishDate, 24),
        managerName: clampString(patch.managerName ?? existing.managerName, 100),
        managerPhone: clampString(patch.managerPhone ?? existing.managerPhone, 24),
        engineerName: clampString(patch.engineerName ?? existing.engineerName, 100),
        engineerPhone: clampString(patch.engineerPhone ?? existing.engineerPhone, 24),
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'projects', projectId), {
            name: merged.name,
            location: merged.location,
            clientName: merged.clientName,
            status: merged.status,
            startDate: merged.startDate || '',
            finishDate: merged.finishDate || '',
            managerName: merged.managerName || '',
            managerPhone: merged.managerPhone || '',
            engineerName: merged.engineerName || '',
            engineerPhone: merged.engineerPhone || '',
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `projects/${projectId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === projectId ? merged : p)),
      }));
    },
    [cloudConnected, workspace.projects, session, handleCloudMutationError]
  );

  const addTowerWithUnits = useCallback(
    async (input: {
      projectId: string;
      name: string;
      startFloor: number;
      endFloor: number;
      unitsPerFloor: number;
      unitType: string;
      mixedSpecsPerFloor?: MixedBhkSpec[];
      orderedSlotTypes?: string[];
      commonAreaItems?: WholeFloorCustomZoneItem[];
      specialLevels?: ('basement_3' | 'basement_2' | 'basement_1' | 'ground' | 'podium')[];
      specialUnitsPerLevel?: number;
      startDate?: string;
      finishDate?: string;
      inchargeName?: string;
      inchargePhone?: string;
      supervisorName?: string;
      supervisorPhone?: string;
      engineerName?: string;
      engineerPhone?: string;
      managerName?: string;
      managerPhone?: string;
    }): Promise<Tower> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can add towers.');
      }
      const nowIso = new Date().toISOString();
      const towerId = sanitizeId(`twr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const startFloor = Math.max(0, Math.min(150, input.startFloor));
      const endFloor = Math.max(startFloor, Math.min(150, input.endFloor));
      const cleanSlotTypes = (input.orderedSlotTypes || [])
        .map((s) => (s || '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 50);
      const cleanMixedSpecs = (input.mixedSpecsPerFloor || []).filter(
        (s) => (s.unitType || '').trim() && (Number(s.count) || 0) > 0
      );
      const mixedTotal = cleanMixedSpecs.reduce(
        (sum, s) => sum + Math.max(0, Math.floor(Number(s.count) || 0)),
        0
      );
      const unitsPerFloor =
        cleanSlotTypes.length > 0
          ? Math.max(1, Math.min(50, cleanSlotTypes.length))
          : mixedTotal > 0
            ? Math.max(1, Math.min(50, mixedTotal))
            : Math.max(1, Math.min(20, input.unitsPerFloor));
      const specialCount = Math.max(1, Math.min(20, input.specialUnitsPerLevel || unitsPerFloor));
      const specialLevels = input.specialLevels || [];
      const totalFloors = Math.max(1, endFloor - startFloor + 1 + specialLevels.length);

      const catalog = workspace.companyProfile?.tileZoneCatalog || TILE_ZONES;

      const tower: Tower = {
        id: towerId,
        ownerId: ownerUid,
        projectId: input.projectId,
        name: clampString(input.name, 80),
        totalFloors,
        unitsPerFloor,
        startDate: clampString(input.startDate || getTodayIso(), 24),
        finishDate: clampString(input.finishDate, 24),
        inchargeName: clampString(input.inchargeName, 100),
        inchargePhone: clampString(input.inchargePhone, 24),
        supervisorName: clampString(input.supervisorName, 100),
        supervisorPhone: clampString(input.supervisorPhone, 24),
        engineerName: clampString(input.engineerName, 100),
        engineerPhone: clampString(input.engineerPhone, 24),
        managerName: clampString(input.managerName, 100),
        managerPhone: clampString(input.managerPhone, 24),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const newFlats: FlatUnit[] = [];

      for (const lvlId of specialLevels) {
        const preset = SPECIAL_FLOOR_PRESETS.find((p) => p.id === lvlId);
        if (!preset) continue;
        const unitNums = generateUnitNumbersForFloor(preset.floorNumber, specialCount, preset.unitPrefix);
        for (const unitNum of unitNums) {
          const flatId = sanitizeId(`flat_${towerId}_${unitNum.replace(/[^a-zA-Z0-9]/g, '_')}`);
          newFlats.push({
            id: flatId,
            ownerId: ownerUid,
            projectId: input.projectId,
            towerId,
            floorNumber: preset.floorNumber,
            floorLabel: preset.label,
            unitNumber: unitNum,
            unitType: clampString(preset.defaultUnitType, 40),
            zones: createDefaultZones(undefined, catalog),
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }

      for (let f = startFloor; f <= endFloor; f++) {
        if (f === 0 && specialLevels.includes('ground')) continue;
        const unitSpecs: GeneratedFlatUnitSpec[] =
          cleanSlotTypes.length > 0
            ? buildOrderedSlotFloorUnits({ floorNumber: f, slotUnitTypes: cleanSlotTypes })
            : cleanMixedSpecs.length > 0
              ? buildMixedBhkFloorUnits({ floorNumber: f, mixedSpecs: cleanMixedSpecs })
              : generateUnitNumbersForFloor(f, unitsPerFloor).map((unitNum) => ({
                  unitNumber: unitNum,
                  unitType: input.unitType || '3 BHK',
                }));

        for (const spec of unitSpecs) {
          const flatId = sanitizeId(`flat_${towerId}_${spec.unitNumber.replace(/[^a-zA-Z0-9]/g, '_')}`);
          newFlats.push({
            id: flatId,
            ownerId: ownerUid,
            projectId: input.projectId,
            towerId,
            floorNumber: f,
            floorLabel: formatFloorLabel(f),
            unitNumber: spec.unitNumber,
            unitType: clampString(spec.unitType || '3 BHK', 40),
            zones: createDefaultZones(undefined, catalog),
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }

      if (input.commonAreaItems && input.commonAreaItems.length > 0) {
        const floorNumsForCommon = Array.from(new Set(newFlats.map((f) => f.floorNumber))).sort(
          (a, b) => a - b
        );
        const floorLabelsMap: Record<number, string> = {};
        for (const f of newFlats) {
          if (f.floorLabel && !floorLabelsMap[f.floorNumber]) {
            floorLabelsMap[f.floorNumber] = f.floorLabel;
          }
        }
        const commonRes = upsertFloorCommonUnitsBatch({
          existingFlats: [],
          ownerId: ownerUid,
          projectId: input.projectId,
          towerId,
          floorNumbers: floorNumsForCommon,
          floorLabelsByNumber: floorLabelsMap,
          items: input.commonAreaItems.map((it) => ({
            label: clampString(it.label, 80),
            category: it.category,
            sqft: it.sqft,
            status: it.status,
          })),
          updatedDate: getTodayIso(),
          nowIso,
          makeFlatId: (twrId, _flNum, unitNum) =>
            sanitizeId(`flat_${twrId}_${unitNum.replace(/[^a-zA-Z0-9]/g, '_')}`),
        });
        newFlats.push(...commonRes.createdUnits);
      }

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'towers', towerId), {
            ownerId: ownerUid,
            projectId: input.projectId,
            name: tower.name,
            totalFloors: tower.totalFloors,
            unitsPerFloor: tower.unitsPerFloor,
            startDate: tower.startDate,
            finishDate: tower.finishDate,
            inchargeName: tower.inchargeName,
            inchargePhone: tower.inchargePhone,
            supervisorName: tower.supervisorName,
            supervisorPhone: tower.supervisorPhone,
            engineerName: tower.engineerName,
            engineerPhone: tower.engineerPhone,
            managerName: tower.managerName,
            managerPhone: tower.managerPhone,
            ...tsCreate(),
          });
          for (let i = 0; i < newFlats.length; i += 400) {
            const batch = writeBatch(db);
            for (const flat of newFlats.slice(i, i + 400)) {
              batch.set(doc(db, 'flats', flat.id), {
                ownerId: ownerUid,
                projectId: flat.projectId,
                towerId: flat.towerId,
                floorNumber: flat.floorNumber,
                floorLabel: flat.floorLabel || formatFloorLabel(flat.floorNumber),
                unitNumber: flat.unitNumber,
                unitType: flat.unitType,
                zones: stripUndefinedDeep(flat.zones),
                ...tsCreate(),
              });
            }
            await batch.commit();
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `towers/${towerId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        towers: [...prev.towers, tower],
        flats: [...prev.flats, ...newFlats],
      }));
      return tower;
    },
    [ownerUid, cloudConnected, workspace.companyProfile, session, handleCloudMutationError]
  );

  const updateTower = useCallback(
    async (towerId: string, patch: Partial<Tower>): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can edit tower settings.');
      }
      const existing = workspace.towers.find((t) => t.id === towerId);
      if (!existing) return;
      const nowIso = new Date().toISOString();
      const merged: Tower = {
        ...existing,
        ...patch,
        name: clampString(patch.name ?? existing.name, 80) || existing.name,
        totalFloors: Math.max(1, Number(patch.totalFloors ?? existing.totalFloors) || 1),
        unitsPerFloor: Math.max(1, Number(patch.unitsPerFloor ?? existing.unitsPerFloor) || 1),
        startDate: clampString(patch.startDate ?? existing.startDate, 24),
        finishDate: clampString(patch.finishDate ?? existing.finishDate, 24),
        inchargeName: clampString(patch.inchargeName ?? existing.inchargeName, 100),
        inchargePhone: clampString(patch.inchargePhone ?? existing.inchargePhone, 24),
        supervisorName: clampString(patch.supervisorName ?? existing.supervisorName, 100),
        supervisorPhone: clampString(patch.supervisorPhone ?? existing.supervisorPhone, 24),
        engineerName: clampString(patch.engineerName ?? existing.engineerName, 100),
        engineerPhone: clampString(patch.engineerPhone ?? existing.engineerPhone, 24),
        managerName: clampString(patch.managerName ?? existing.managerName, 100),
        managerPhone: clampString(patch.managerPhone ?? existing.managerPhone, 24),
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'towers', towerId), {
            name: merged.name,
            totalFloors: merged.totalFloors,
            unitsPerFloor: merged.unitsPerFloor,
            startDate: merged.startDate || '',
            finishDate: merged.finishDate || '',
            inchargeName: merged.inchargeName || '',
            inchargePhone: merged.inchargePhone || '',
            supervisorName: merged.supervisorName || '',
            supervisorPhone: merged.supervisorPhone || '',
            engineerName: merged.engineerName || '',
            engineerPhone: merged.engineerPhone || '',
            managerName: merged.managerName || '',
            managerPhone: merged.managerPhone || '',
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `towers/${towerId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        towers: prev.towers.map((t) => (t.id === towerId ? merged : t)),
      }));
    },
    [cloudConnected, workspace.towers, session, handleCloudMutationError]
  );

  const addCustomFloorUnits = useCallback(
    async (input: {
      projectId: string;
      towerId: string;
      floorNumber: number;
      endFloorNumber?: number;
      floorLabel?: string;
      unitsCount: number;
      unitType: string;
      customUnitNumbers?: string[];
      mixedSpecs?: MixedBhkSpec[];
      orderedSlotTypes?: string[];
      unitSpecs?: GeneratedFlatUnitSpec[];
      commonAreaItems?: WholeFloorCustomZoneItem[];
    }): Promise<FlatUnit[]> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can add floors or flat units.');
      }
      const nowIso = new Date().toISOString();
      const catalog = workspace.companyProfile?.tileZoneCatalog || TILE_ZONES;

      const startFl = input.floorNumber;
      const isIntegerFloorRange =
        Number.isInteger(startFl) &&
        typeof input.endFloorNumber === 'number' &&
        Number.isInteger(input.endFloorNumber) &&
        input.endFloorNumber > startFl &&
        (!input.customUnitNumbers || input.customUnitNumbers.length === 0) &&
        (!input.unitSpecs || input.unitSpecs.length === 0);

      const floorList: number[] = isIntegerFloorRange
        ? Array.from(
            { length: Math.min(150, input.endFloorNumber! - startFl + 1) },
            (_, idx) => startFl + idx
          )
        : [startFl];

      const cleanSlotTypes = (input.orderedSlotTypes || [])
        .map((s) => (s || '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 50);

      const existingNums = new Set(
        workspace.flats
          .filter((f) => f.towerId === input.towerId)
          .map((f) => f.unitNumber.toLowerCase())
      );

      const floorLabelsMap: Record<number, string> = {};
      const created: FlatUnit[] = [];

      for (const flNum of floorList) {
        let resolvedSpecs: GeneratedFlatUnitSpec[];
        if (input.unitSpecs && input.unitSpecs.length > 0 && floorList.length === 1) {
          resolvedSpecs = input.unitSpecs;
        } else if (cleanSlotTypes.length > 0) {
          resolvedSpecs = buildOrderedSlotFloorUnits({
            floorNumber: flNum,
            slotUnitTypes: cleanSlotTypes,
          });
        } else if (input.mixedSpecs && input.mixedSpecs.length > 0) {
          resolvedSpecs = buildMixedBhkFloorUnits({
            floorNumber: flNum,
            mixedSpecs: input.mixedSpecs,
          });
        } else {
          const unitNums =
            input.customUnitNumbers && input.customUnitNumbers.length > 0 && floorList.length === 1
              ? input.customUnitNumbers
              : generateUnitNumbersForFloor(flNum, input.unitsCount);
          resolvedSpecs = unitNums.map((unitNum) => ({
            unitNumber: unitNum,
            unitType: input.unitType || '3 BHK',
          }));
        }

        const resolvedLabel = clampString(
          floorList.length === 1 && input.floorLabel
            ? input.floorLabel
            : formatFloorLabel(flNum),
          60
        );
        floorLabelsMap[flNum] = resolvedLabel;

        for (const spec of resolvedSpecs) {
          const unitNum = clampString(spec.unitNumber, 24);
          if (!unitNum || existingNums.has(unitNum.toLowerCase())) continue;
          existingNums.add(unitNum.toLowerCase());
          const flatId = sanitizeId(
            `flat_${input.towerId}_${unitNum}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
          );
          created.push({
            id: flatId,
            ownerId: ownerUid,
            projectId: input.projectId,
            towerId: input.towerId,
            floorNumber: flNum,
            floorLabel: resolvedLabel,
            unitNumber: unitNum,
            unitType: clampString(spec.unitType || input.unitType || '3 BHK', 40),
            zones: createDefaultZones(undefined, catalog),
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }

      if (created.length === 0) {
        throw new Error('All specified unit/flat numbers already exist in this tower.');
      }

      if (input.commonAreaItems && input.commonAreaItems.length > 0) {
        const commonRes = upsertFloorCommonUnitsBatch({
          existingFlats: [...workspace.flats, ...created],
          ownerId: ownerUid,
          projectId: input.projectId,
          towerId: input.towerId,
          floorNumbers: floorList,
          floorLabelsByNumber: floorLabelsMap,
          items: input.commonAreaItems.map((it) => ({
            label: clampString(it.label, 80),
            category: it.category,
            sqft: it.sqft,
            status: it.status,
          })),
          updatedDate: getTodayIso(),
          nowIso,
          makeFlatId: (twrId, _flNum, unitNum) =>
            sanitizeId(
              `flat_${twrId}_${unitNum.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`
            ),
        });
        created.push(...commonRes.createdUnits);
      }

      if (cloudConnected) {
        try {
          for (let i = 0; i < created.length; i += 400) {
            const batch = writeBatch(db);
            for (const flat of created.slice(i, i + 400)) {
              batch.set(doc(db, 'flats', flat.id), {
                ownerId: ownerUid,
                projectId: flat.projectId,
                towerId: flat.towerId,
                floorNumber: flat.floorNumber,
                floorLabel: flat.floorLabel || formatFloorLabel(flat.floorNumber),
                unitNumber: flat.unitNumber,
                unitType: flat.unitType,
                zones: stripUndefinedDeep(flat.zones),
                ...tsCreate(),
              });
            }
            await batch.commit();
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, 'flats');
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: [...prev.flats, ...created],
      }));

      return created;
    },
    [ownerUid, cloudConnected, workspace.flats, workspace.companyProfile, session, handleCloudMutationError]
  );

  const removeTower = useCallback(
    async (towerId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can remove towers.');
      }
      const towerFlats = workspace.flats.filter((f) => f.towerId === towerId);
      if (cloudConnected) {
        try {
          for (let i = 0; i < towerFlats.length; i += 400) {
            const batch = writeBatch(db);
            for (const flat of towerFlats.slice(i, i + 400)) {
              batch.delete(doc(db, 'flats', flat.id));
            }
            await batch.commit();
          }
          await deleteDoc(doc(db, 'towers', towerId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `towers/${towerId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        towers: prev.towers.filter((t) => t.id !== towerId),
        flats: prev.flats.filter((f) => f.towerId !== towerId),
      }));
    },
    [cloudConnected, workspace.flats, session, handleCloudMutationError]
  );

  const removeFlat = useCallback(
    async (flatId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can remove flat units.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'flats', flatId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `flats/${flatId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: prev.flats.filter((f) => f.id !== flatId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const assignWorkToFlat = useCallback(
    async (input: {
      flatId: string;
      zoneKey: TileZoneKey;
      employeeId: string;
      assignedDate: string;
      targetSqft: number;
      status: AssignmentStatus;
      notes?: string;
      allowIncompleteOverride?: boolean;
    }): Promise<WorkAssignment> => {
      if (session?.role === 'employee' || session?.role === 'qc') {
        throw new Error('This login role cannot assign flat work.');
      }
      const flat = workspace.flats.find((f) => f.id === input.flatId);
      const employee = workspace.employees.find((e) => e.id === input.employeeId);
      const project = workspace.projects.find((p) => p.id === flat?.projectId);
      const tower = workspace.towers.find((t) => t.id === flat?.towerId);

      if (!flat || !employee || !project || !tower) {
        throw new Error('Selected flat or employee was not found.');
      }
      if (session?.role === 'supervisor') {
        if (!canAccessTower(session, tower.id)) {
          throw new Error('Supervisors can only allot work inside their assigned tower(s).');
        }
        if (!canSupervisorUpdateEmployee(session, employee)) {
          throw new Error('Supervisors can only allot work to crew assigned to their tower(s).');
        }
      }

      const enforceFinish = workspace.companyProfile?.requireFinishBeforeNewWork !== false;
      if (enforceFinish && !input.allowIncompleteOverride) {
        const unfinished = findActiveUnfinishedAssignment(
          employee.id,
          workspace.assignments,
          workspace.flats,
          workspace.projects,
          workspace.towers
        );
        if (unfinished) {
          throw new Error(
            `${employee.fullName} (${employee.empCode}) still has unfinished work on Flat ${unfinished.unitNumber} (${unfinished.zoneLabel} · ${unfinished.projectName} / ${unfinished.towerName}). Mark previous work completed first before assigning new work.`
          );
        }
      }

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`asgn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const catalogMatch = workspace.companyProfile?.tileZoneCatalog?.find(
        (z) => z.key === input.zoneKey
      );
      const zoneLabel =
        flat.zones?.[input.zoneKey]?.label ||
        catalogMatch?.label ||
        ZONE_LABEL_MAP[input.zoneKey] ||
        input.zoneKey;

      const completedDate =
        input.status === 'completed' ||
        input.status === 'cleaning_done' ||
        input.status === 'qc_approved'
          ? input.assignedDate
          : '';

      const assignment: WorkAssignment = {
        id,
        ownerId: ownerUid,
        projectId: project.id,
        projectName: project.name,
        towerId: tower.id,
        towerName: tower.name,
        flatId: flat.id,
        unitNumber: flat.unitNumber,
        zoneKey: input.zoneKey,
        zoneLabel,
        employeeId: employee.id,
        empCode: employee.empCode,
        employeeName: employee.fullName,
        employeeRole: employee.role,
        assignedDate: input.assignedDate,
        completedDate,
        targetSqft: Number(input.targetSqft) || 0,
        status: input.status,
        notes: clampString(input.notes, 400),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const zoneStatus: ZoneStatus =
        input.status === 'assigned' ? 'in_progress' : input.status;

      const prevZone = flat.zones[input.zoneKey];
      const updatedZones = stripUndefinedDeep({
        ...flat.zones,
        [input.zoneKey]: {
          ...(prevZone || { sqft: input.targetSqft }),
          status: zoneStatus,
          sqft: Number(input.targetSqft) || prevZone?.sqft || 0,
          label: prevZone?.label || zoneLabel,
          category: prevZone?.category || catalogMatch?.category || 'Flooring',
          assignedEmployeeId: employee.id,
          assignedEmpCode: employee.empCode,
          assignedEmployeeName: employee.fullName,
          updatedDate: input.assignedDate,
          notes: clampString(input.notes, 300),
        },
      });

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'assignments', id), {
            ownerId: ownerUid,
            projectId: assignment.projectId,
            projectName: assignment.projectName,
            towerId: assignment.towerId,
            towerName: assignment.towerName,
            flatId: assignment.flatId,
            unitNumber: assignment.unitNumber,
            zoneKey: assignment.zoneKey,
            zoneLabel: assignment.zoneLabel,
            employeeId: assignment.employeeId,
            empCode: assignment.empCode,
            employeeName: assignment.employeeName,
            employeeRole: assignment.employeeRole,
            assignedDate: assignment.assignedDate,
            completedDate: assignment.completedDate,
            targetSqft: assignment.targetSqft,
            status: assignment.status,
            notes: assignment.notes,
            ...tsCreate(),
          });
          await updateDoc(doc(db, 'flats', flat.id), {
            zones: updatedZones,
            ...tsUpdate(),
          });
          await updateDoc(doc(db, 'employees', employee.id), {
            currentProjectId: project.id,
            currentProjectName: project.name,
            currentTowerId: tower.id,
            currentTowerName: tower.name,
            ...tsUpdate(),
          });
          if (employee.qrToken && employee.qrToken.length >= 16) {
            await upsertCloudQrPass(
              {
                ...employee,
                currentProjectId: project.id,
                currentProjectName: project.name,
                currentTowerId: tower.id,
                currentTowerName: tower.name,
              },
              employee.qrToken,
              { assignments: [assignment, ...workspace.assignments] }
            );
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.WRITE, `assignments/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        assignments: [assignment, ...prev.assignments],
        flats: prev.flats.map((f) =>
          f.id === flat.id ? { ...f, zones: updatedZones, updatedAt: nowIso } : f
        ),
        employees: prev.employees.map((emp) =>
          emp.id === employee.id
            ? {
                ...emp,
                currentProjectId: project.id,
                currentProjectName: project.name,
                currentTowerId: tower.id,
                currentTowerName: tower.name,
                updatedAt: nowIso,
              }
            : emp
        ),
      }));

      return assignment;
    },
    [
      ownerUid,
      cloudConnected,
      workspace.flats,
      workspace.employees,
      workspace.projects,
      workspace.towers,
      workspace.assignments,
      workspace.companyProfile,
      session,
      upsertCloudQrPass,
      handleCloudMutationError,
    ]
  );

  const completeAssignment = useCallback(
    async (assignmentId: string, completedDate?: string): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const asgn = workspace.assignments.find((a) => a.id === assignmentId);
      if (!asgn) return;
      if (session?.role === 'supervisor' && !canAccessTower(session, asgn.towerId)) {
        throw new Error('Supervisors can only update assignments in their assigned tower.');
      }
      const doneDate = clampString(completedDate || getTodayIso(), 24);
      const nowIso = new Date().toISOString();
      const flat = workspace.flats.find((f) => f.id === asgn.flatId);
      const prevZone = flat?.zones?.[asgn.zoneKey];
      const updatedZones = flat
        ? stripUndefinedDeep({
            ...flat.zones,
            [asgn.zoneKey]: {
              ...(prevZone || { sqft: asgn.targetSqft }),
              status: 'completed' as ZoneStatus,
              updatedDate: doneDate,
            },
          })
        : null;

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'assignments', assignmentId), {
            status: 'completed',
            completedDate: doneDate,
            ...tsUpdate(),
          });
          if (flat && updatedZones) {
            await updateDoc(doc(db, 'flats', flat.id), {
              zones: updatedZones,
              ...tsUpdate(),
            });
          }
          const assignedEmp = workspace.employees.find((e) => e.id === asgn.employeeId);
          if (assignedEmp?.qrToken && assignedEmp.qrToken.length >= 16) {
            await upsertCloudQrPass(assignedEmp, assignedEmp.qrToken, {
              assignments: workspace.assignments.map((a) =>
                a.id === assignmentId ? { ...a, status: 'completed', completedDate: doneDate } : a
              ),
            });
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `assignments/${assignmentId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        assignments: prev.assignments.map((a) =>
          a.id === assignmentId
            ? { ...a, status: 'completed', completedDate: doneDate, updatedAt: nowIso }
            : a
        ),
        flats:
          flat && updatedZones
            ? prev.flats.map((f) =>
                f.id === flat.id ? { ...f, zones: updatedZones, updatedAt: nowIso } : f
              )
            : prev.flats,
      }));
    },
    [
      cloudConnected,
      workspace.assignments,
      workspace.flats,
      workspace.employees,
      upsertCloudQrPass,
      session,
      handleCloudMutationError,
    ]
  );

  const updateFlatZone = useCallback(
    async (input: {
      flatId: string;
      zoneKey: TileZoneKey;
      status: ZoneStatus;
      sqft: number;
      assignedEmployeeId?: string | null;
      notes?: string;
      voiceNoteDataUrl?: string;
      voiceNoteTranscript?: string;
      issueStatus?: 'open' | 'rectified';
      issueReportedBy?: string;
      issueReportedAt?: string;
      rectifiedAt?: string;
      createHistoryRecord?: boolean;
    }): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const flat = workspace.flats.find((f) => f.id === input.flatId);
      if (!flat) return;
      if (session?.role === 'supervisor' && !canAccessTower(session, flat.towerId)) {
        throw new Error('Supervisors can only update flat work status inside their assigned tower.');
      }

      const isExplicitUnassign = input.assignedEmployeeId === null || input.assignedEmployeeId === '';
      const employee =
        input.assignedEmployeeId && !isExplicitUnassign
          ? workspace.employees.find((e) => e.id === input.assignedEmployeeId)
          : undefined;
      if (session?.role === 'supervisor' && employee && !canSupervisorUpdateEmployee(session, employee)) {
        throw new Error('Supervisors can only allot under-employees from their assigned tower.');
      }

      const today = getTodayIso();
      const nowIso = new Date().toISOString();
      const prevZone = flat.zones[input.zoneKey];
      const catalogMatch = workspace.companyProfile?.tileZoneCatalog?.find(
        (z) => z.key === input.zoneKey
      );
      const zoneLabel =
        prevZone?.label || catalogMatch?.label || ZONE_LABEL_MAP[input.zoneKey] || input.zoneKey;

      const resolvedVoiceDataUrl =
        input.voiceNoteDataUrl !== undefined
          ? input.voiceNoteDataUrl.startsWith('data:audio/')
            ? input.voiceNoteDataUrl.slice(0, 65000)
            : ''
          : prevZone?.voiceNoteDataUrl || '';
      const resolvedVoiceTranscript =
        input.voiceNoteTranscript !== undefined
          ? clampString(input.voiceNoteTranscript, 400)
          : prevZone?.voiceNoteTranscript || '';
      const resolvedIssueStatus =
        input.issueStatus !== undefined ? input.issueStatus : prevZone?.issueStatus;
      const actorDisplay = clampString(
        input.issueReportedBy || session?.displayName || 'Site Supervisor',
        100
      );
      const resolvedIssueReportedBy =
        resolvedIssueStatus === 'open'
          ? prevZone?.issueStatus === 'open' && prevZone?.issueReportedBy
            ? prevZone.issueReportedBy
            : actorDisplay
          : prevZone?.issueReportedBy || '';
      const resolvedIssueReportedAt =
        resolvedIssueStatus === 'open'
          ? clampString(
              input.issueReportedAt || prevZone?.issueReportedAt || nowIso,
              40
            )
          : prevZone?.issueReportedAt || '';
      const resolvedRectifiedAt =
        resolvedIssueStatus === 'rectified'
          ? clampString(input.rectifiedAt || nowIso, 40)
          : resolvedIssueStatus === 'open'
            ? ''
            : prevZone?.rectifiedAt || '';

      const nextZoneState: FlatUnit['zones'][string] = {
        status: input.status,
        sqft: Number(input.sqft) || prevZone?.sqft || 0,
        assignedEmployeeId: isExplicitUnassign
          ? ''
          : employee
            ? employee.id
            : prevZone?.assignedEmployeeId || '',
        assignedEmpCode: isExplicitUnassign
          ? ''
          : employee
            ? employee.empCode
            : prevZone?.assignedEmpCode || '',
        assignedEmployeeName: isExplicitUnassign
          ? ''
          : employee
            ? employee.fullName
            : prevZone?.assignedEmployeeName || '',
        updatedDate: today,
        notes: input.notes !== undefined ? clampString(input.notes, 300) : prevZone?.notes || '',
        ...(resolvedVoiceDataUrl ? { voiceNoteDataUrl: resolvedVoiceDataUrl } : {}),
        ...(resolvedVoiceTranscript ? { voiceNoteTranscript: resolvedVoiceTranscript } : {}),
        ...(resolvedIssueStatus ? { issueStatus: resolvedIssueStatus } : {}),
        ...(resolvedIssueReportedBy ? { issueReportedBy: resolvedIssueReportedBy } : {}),
        ...(resolvedIssueReportedAt ? { issueReportedAt: resolvedIssueReportedAt } : {}),
        ...(resolvedRectifiedAt ? { rectifiedAt: resolvedRectifiedAt } : {}),
      };
      if (prevZone?.label) nextZoneState.label = prevZone.label;
      if (prevZone?.category) nextZoneState.category = prevZone.category;

      const updatedZones = stripUndefinedDeep({
        ...flat.zones,
        [input.zoneKey]: nextZoneState,
      });

      const project = workspace.projects.find((p) => p.id === flat.projectId);
      const tower = workspace.towers.find((t) => t.id === flat.towerId);

      // Keep any open assignment for this flat/zone synchronized when marked completed/cleaning_done/qc_approved
      const matchingOpenAsgn =
        input.status === 'completed' ||
        input.status === 'cleaning_done' ||
        input.status === 'qc_approved'
          ? workspace.assignments.find(
              (a) =>
                a.flatId === flat.id &&
                a.zoneKey === input.zoneKey &&
                (a.status === 'assigned' ||
                  a.status === 'prechecking' ||
                  a.status === 'in_progress' ||
                  a.status === 'cleaning_in_progress')
            )
          : undefined;

      const resolvedDoneStatus: AssignmentStatus =
        input.status === 'qc_approved'
          ? 'qc_approved'
          : input.status === 'cleaning_done'
            ? 'cleaning_done'
            : 'completed';

      let historyAssignment: WorkAssignment | null = null;
      if (input.createHistoryRecord && employee && project && tower && !matchingOpenAsgn) {
        const asgnStatus: AssignmentStatus =
          input.status === 'not_started' ? 'assigned' : input.status;
        historyAssignment = {
          id: sanitizeId(`asgn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
          ownerId: ownerUid,
          projectId: project.id,
          projectName: project.name,
          towerId: tower.id,
          towerName: tower.name,
          flatId: flat.id,
          unitNumber: flat.unitNumber,
          zoneKey: input.zoneKey,
          zoneLabel,
          employeeId: employee.id,
          empCode: employee.empCode,
          employeeName: employee.fullName,
          employeeRole: employee.role,
          assignedDate: today,
          completedDate:
            input.status === 'completed' ||
            input.status === 'cleaning_done' ||
            input.status === 'qc_approved'
              ? today
              : '',
          targetSqft: nextZoneState.sqft,
          status: asgnStatus,
          notes: nextZoneState.notes || '',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'flats', flat.id), {
            zones: updatedZones,
            ...tsUpdate(),
          });
          if (matchingOpenAsgn) {
            await updateDoc(doc(db, 'assignments', matchingOpenAsgn.id), {
              status: resolvedDoneStatus,
              completedDate: today,
              ...tsUpdate(),
            });
          }
          if (historyAssignment) {
            await setDoc(doc(db, 'assignments', historyAssignment.id), {
              ownerId: ownerUid,
              projectId: historyAssignment.projectId,
              projectName: historyAssignment.projectName,
              towerId: historyAssignment.towerId,
              towerName: historyAssignment.towerName,
              flatId: historyAssignment.flatId,
              unitNumber: historyAssignment.unitNumber,
              zoneKey: historyAssignment.zoneKey,
              zoneLabel: historyAssignment.zoneLabel,
              employeeId: historyAssignment.employeeId,
              empCode: historyAssignment.empCode,
              employeeName: historyAssignment.employeeName,
              employeeRole: historyAssignment.employeeRole,
              assignedDate: historyAssignment.assignedDate,
              completedDate: historyAssignment.completedDate,
              targetSqft: historyAssignment.targetSqft,
              status: historyAssignment.status,
              notes: historyAssignment.notes,
              ...tsCreate(),
            });
          }
          if (employee && project && tower) {
            await updateDoc(doc(db, 'employees', employee.id), {
              currentProjectId: project.id,
              currentProjectName: project.name,
              currentTowerId: tower.id,
              currentTowerName: tower.name,
              ...tsUpdate(),
            });
          }

          const nextAssignments = matchingOpenAsgn
            ? workspace.assignments.map((a) =>
                a.id === matchingOpenAsgn.id
                  ? {
                      ...a,
                      status: resolvedDoneStatus,
                      completedDate: today,
                    }
                  : a
              )
            : historyAssignment
              ? [historyAssignment, ...workspace.assignments]
              : workspace.assignments;

          if (employee?.qrToken && employee.qrToken.length >= 16) {
            const nextEmp: Employee =
              project && tower
                ? {
                    ...employee,
                    currentProjectId: project.id,
                    currentProjectName: project.name,
                    currentTowerId: tower.id,
                    currentTowerName: tower.name,
                  }
                : employee;
            await upsertCloudQrPass(nextEmp, employee.qrToken, { assignments: nextAssignments });
          }

          if (
            matchingOpenAsgn &&
            matchingOpenAsgn.employeeId !== employee?.id
          ) {
            const openEmp = workspace.employees.find((e) => e.id === matchingOpenAsgn.employeeId);
            if (openEmp?.qrToken && openEmp.qrToken.length >= 16) {
              await upsertCloudQrPass(openEmp, openEmp.qrToken, { assignments: nextAssignments });
            }
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `flats/${flat.id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: prev.flats.map((f) =>
          f.id === flat.id ? { ...f, zones: updatedZones, updatedAt: nowIso } : f
        ),
        assignments: matchingOpenAsgn
          ? prev.assignments.map((a) =>
              a.id === matchingOpenAsgn.id
                ? {
                    ...a,
                    status: resolvedDoneStatus,
                    completedDate: today,
                    updatedAt: nowIso,
                  }
                : a
            )
          : historyAssignment
            ? [historyAssignment, ...prev.assignments]
            : prev.assignments,
        employees:
          employee && project && tower
            ? prev.employees.map((emp) =>
                emp.id === employee.id
                  ? {
                      ...emp,
                      currentProjectId: project.id,
                      currentProjectName: project.name,
                      currentTowerId: tower.id,
                      currentTowerName: tower.name,
                      updatedAt: nowIso,
                    }
                  : emp
              )
            : prev.employees,
      }));
    },
    [
      ownerUid,
      cloudConnected,
      workspace.flats,
      workspace.employees,
      workspace.projects,
      workspace.towers,
      workspace.assignments,
      workspace.companyProfile,
      session,
      upsertCloudQrPass,
      handleCloudMutationError,
    ]
  );

  const rectifyFlatZoneIssue = useCallback(
    async (input: {
      flatId: string;
      zoneKey: TileZoneKey;
      resolvedNote?: string;
    }): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const flat = workspace.flats.find((f) => f.id === input.flatId);
      if (!flat) return;
      if (session?.role === 'supervisor' && !canAccessTower(session, flat.towerId)) {
        throw new Error('Supervisors can only rectify issues inside their assigned tower.');
      }
      const prevZone = flat.zones?.[input.zoneKey];
      if (!prevZone) return;
      const nowIso = new Date().toISOString();
      const today = getTodayIso();
      const nextZone: FlatUnit['zones'][string] = {
        ...prevZone,
        issueStatus: 'rectified',
        rectifiedAt: nowIso,
        updatedDate: today,
        notes:
          input.resolvedNote !== undefined
            ? clampString(input.resolvedNote, 300)
            : prevZone.notes || '',
      };
      const updatedZones = stripUndefinedDeep({
        ...flat.zones,
        [input.zoneKey]: nextZone,
      });

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'flats', flat.id), {
            zones: updatedZones,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `flats/${flat.id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        flats: prev.flats.map((f) =>
          f.id === flat.id ? { ...f, zones: updatedZones, updatedAt: nowIso } : f
        ),
      }));
    },
    [cloudConnected, session, workspace.flats, handleCloudMutationError]
  );

  // --- Employees, Documents & Site Deployments ---
  const addEmployee = useCallback(
    async (input: {
      fullName: string;
      role: EmployeeRole;
      phone: string;
      alternatePhone?: string;
      email?: string;
      joiningDate: string;
      dailyRate: number;
      overtimeRate: number;
      foodAllowanceDaily: number;
      aadharRef?: string;
      pfNumber?: string;
      esiNumber?: string;
      bloodGroup?: string;
      emergencyContact?: string;
      photoDataUrl?: string;
      currentProjectId?: string;
      currentTowerId?: string;
      skillTags?: string[];
      notes?: string;
    }): Promise<Employee> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can register new employees.');
      }
      const nowIso = new Date().toISOString();
      const empCode = generateEmployeeCode(input.role, workspace.employees);
      const id = sanitizeId(`emp_${empCode.toLowerCase()}_${Date.now().toString(36)}`);
      const proj = workspace.projects.find((p) => p.id === input.currentProjectId);
      const twr = workspace.towers.find((t) => t.id === input.currentTowerId);
      const cleanSkills = normalizeSkillTags(input.skillTags);

      const employee: Employee = {
        id,
        ownerId: ownerUid,
        empCode,
        fullName: clampString(input.fullName, 100),
        role: input.role,
        phone: clampString(input.phone, 24),
        alternatePhone: clampString(input.alternatePhone, 24),
        email: clampString(input.email, 120),
        joiningDate: clampString(input.joiningDate, 24),
        dailyRate: Number(input.dailyRate) || 0,
        overtimeRate: Number(input.overtimeRate) || 0,
        foodAllowanceDaily: Number(input.foodAllowanceDaily) || 0,
        aadharRef: clampString(input.aadharRef, 40),
        pfNumber: clampString(input.pfNumber, 60),
        esiNumber: clampString(input.esiNumber, 60),
        bloodGroup: clampString(input.bloodGroup, 12),
        emergencyContact: clampString(input.emergencyContact, 120),
        photoDataUrl: (input.photoDataUrl || '').slice(0, 120000),
        currentProjectId: proj?.id || '',
        currentProjectName: proj?.name || '',
        currentTowerId: twr?.id || '',
        currentTowerName: twr?.name || '',
        assignedTowerIds:
          input.role === 'Supervisor' && twr?.id ? [twr.id] : [],
        skillTags: cleanSkills,
        loginPin: DEFAULT_USER_PIN,
        qrToken: generateQrPassToken(),
        status: 'active',
        notes: clampString(input.notes, 400),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'employees', id), {
            ownerId: ownerUid,
            empCode: employee.empCode,
            fullName: employee.fullName,
            role: employee.role,
            phone: employee.phone,
            alternatePhone: employee.alternatePhone || '',
            email: employee.email || '',
            joiningDate: employee.joiningDate,
            dailyRate: employee.dailyRate,
            overtimeRate: employee.overtimeRate,
            foodAllowanceDaily: employee.foodAllowanceDaily,
            aadharRef: employee.aadharRef,
            pfNumber: employee.pfNumber || '',
            esiNumber: employee.esiNumber || '',
            bloodGroup: employee.bloodGroup || '',
            emergencyContact: employee.emergencyContact,
            photoDataUrl: employee.photoDataUrl || '',
            currentProjectId: employee.currentProjectId || '',
            currentProjectName: employee.currentProjectName || '',
            currentTowerId: employee.currentTowerId || '',
            currentTowerName: employee.currentTowerName || '',
            assignedTowerIds: employee.assignedTowerIds || [],
            skillTags: cleanSkills,
            loginPin: employee.loginPin || DEFAULT_USER_PIN,
            qrToken: employee.qrToken || '',
            status: employee.status,
            notes: employee.notes,
            ...tsCreate(),
          });
          if (employee.qrToken) {
            await upsertCloudQrPass(employee, employee.qrToken);
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `employees/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        employees: [...prev.employees, employee],
      }));

      return employee;
    },
    [
      ownerUid,
      cloudConnected,
      workspace.employees,
      workspace.projects,
      workspace.towers,
      session,
      upsertCloudQrPass,
      handleCloudMutationError,
    ]
  );

  const updateEmployee = useCallback(
    async (employeeId: string, patch: Partial<Employee>): Promise<void> => {
      const existing = workspace.employees.find((e) => e.id === employeeId);
      if (!existing) return;
      if (session && session.role === 'supervisor' && !canSupervisorUpdateEmployee(session, existing)) {
        throw new Error('Supervisors can only update employees assigned to their tower.');
      }
      if (session && session.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const nowIso = new Date().toISOString();

      const sanitizedPatch =
        session?.role === 'supervisor'
          ? {
              phone: patch.phone ?? existing.phone,
              alternatePhone: patch.alternatePhone ?? existing.alternatePhone,
              email: patch.email ?? existing.email,
              aadharRef: patch.aadharRef ?? existing.aadharRef,
              bloodGroup: patch.bloodGroup ?? existing.bloodGroup,
              emergencyContact: patch.emergencyContact ?? existing.emergencyContact,
              photoDataUrl: patch.photoDataUrl ?? existing.photoDataUrl,
              skillTags: patch.skillTags !== undefined ? normalizeSkillTags(patch.skillTags) : existing.skillTags,
              status: patch.status ?? existing.status,
              notes: patch.notes ?? existing.notes,
            }
          : {
              ...patch,
              ...(patch.skillTags !== undefined ? { skillTags: normalizeSkillTags(patch.skillTags) } : {}),
            };

      const updated: Employee = {
        ...existing,
        ...sanitizedPatch,
        skillTags: normalizeSkillTags(sanitizedPatch.skillTags ?? existing.skillTags),
        empCode: existing.empCode,
        ownerId: existing.ownerId,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'employees', employeeId), {
            fullName: clampString(updated.fullName, 100),
            role: updated.role,
            phone: clampString(updated.phone, 24),
            alternatePhone: clampString(updated.alternatePhone, 24),
            email: clampString(updated.email, 120),
            joiningDate: clampString(updated.joiningDate, 24),
            dailyRate: Number(updated.dailyRate) || 0,
            overtimeRate: Number(updated.overtimeRate) || 0,
            foodAllowanceDaily: Number(updated.foodAllowanceDaily) || 0,
            aadharRef: clampString(updated.aadharRef, 40),
            pfNumber: clampString(updated.pfNumber, 60),
            esiNumber: clampString(updated.esiNumber, 60),
            bloodGroup: clampString(updated.bloodGroup, 12),
            emergencyContact: clampString(updated.emergencyContact, 120),
            photoDataUrl: (updated.photoDataUrl || '').slice(0, 120000),
            currentProjectId: clampString(updated.currentProjectId, 128),
            currentProjectName: clampString(updated.currentProjectName, 120),
            currentTowerId: clampString(updated.currentTowerId, 128),
            currentTowerName: clampString(updated.currentTowerName, 80),
            assignedTowerIds: Array.isArray(updated.assignedTowerIds)
              ? updated.assignedTowerIds.slice(0, 30)
              : [],
            skillTags: updated.skillTags || [],
            loginPin: clampString(updated.loginPin || DEFAULT_USER_PIN, 24),
            qrToken: clampString(updated.qrToken, 48),
            status: updated.status,
            notes: clampString(updated.notes, 400),
            ...tsUpdate(),
          });
          if (updated.qrToken && updated.qrToken.length >= 16) {
            await upsertCloudQrPass(updated, updated.qrToken);
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `employees/${employeeId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        employees: prev.employees.map((e) => (e.id === employeeId ? updated : e)),
      }));
    },
    [cloudConnected, workspace.employees, session, upsertCloudQrPass, handleCloudMutationError]
  );

  const removeEmployeeWithBackup = useCallback(
    async (input: {
      employeeId: string;
      removalReason?: string;
    }): Promise<RemovedEmployeeBackup> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can remove employees from Workforce & IDs.');
      }
      const emp = workspace.employees.find((e) => e.id === input.employeeId);
      if (!emp) {
        throw new Error('Employee record was not found.');
      }

      const rawBackup = buildRemovedEmployeeBackup({
        employee: emp,
        ownerId: ownerUid,
        removedByName: session?.displayName || 'Admin',
        removalReason: input.removalReason,
        employeeDocuments: workspace.employeeDocuments,
        attendance: workspace.attendance,
        advances: workspace.advances,
        settlements: workspace.settlements,
        deployments: workspace.deployments,
        assignments: workspace.assignments,
      });

      let returnedBackup: RemovedEmployeeBackup = rawBackup;
      if (cloudConnected) {
        const { cloudDocuments, archivedDocIds } = trimEmployeeBackupDocumentsForCloud(
          rawBackup.documents
        );
        const cloudBackup: RemovedEmployeeBackup = {
          ...rawBackup,
          documents: cloudDocuments,
        };
        const safeJoiningDate = clampString(cloudBackup.joiningDate, 24);
        const safeRemovedAt = clampString(cloudBackup.removedAt, 40);
        const safeEmployeeId = sanitizeId(cloudBackup.employeeId);
        let quotaFallback = false;
        try {
          await setDoc(doc(db, 'employee_backups', cloudBackup.id), {
            ownerId: ownerUid,
            employeeId: safeEmployeeId,
            empCode: clampString(cloudBackup.empCode, 32) || 'EMP',
            fullName: clampString(cloudBackup.fullName, 100) || 'Worker',
            role: cloudBackup.role,
            phone: clampString(cloudBackup.phone, 24) || 'N/A',
            joiningDate: safeJoiningDate.length >= 8 ? safeJoiningDate : getTodayIso(),
            removedAt: safeRemovedAt.length >= 8 ? safeRemovedAt : new Date().toISOString(),
            removedByName: clampString(cloudBackup.removedByName, 100) || 'Admin',
            removalReason: clampString(cloudBackup.removalReason, 300),
            employeeSnapshot: stripUndefinedDeep(cloudBackup.employeeSnapshot),
            documents: stripUndefinedDeep(cloudDocuments),
            summary: stripUndefinedDeep(cloudBackup.summary),
            ...tsCreate(),
          });
        } catch (err) {
          quotaFallback = handleCloudMutationError(
            err,
            OperationType.CREATE,
            `employee_backups/${cloudBackup.id}`
          );
        }

        if (!quotaFallback) {
          try {
            await deleteDoc(doc(db, 'employees', emp.id));
          } catch (err) {
            quotaFallback = handleCloudMutationError(
              err,
              OperationType.DELETE,
              `employees/${emp.id}`
            );
          }
        }

        if (!quotaFallback) {
          if (emp.qrToken && emp.qrToken.length >= 16) {
            try {
              await deleteDoc(doc(db, 'qr_passes', emp.qrToken));
            } catch {
              // Non-blocking if QR pass doc was never created
            }
          }

          for (const docId of archivedDocIds) {
            try {
              await deleteDoc(doc(db, 'employee_docs', docId));
            } catch {
              // Non-blocking cleanup for archived docs
            }
          }
          returnedBackup = cloudBackup;
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        removedEmployees: [returnedBackup, ...(prev.removedEmployees || [])],
        employees: prev.employees.filter((e) => e.id !== emp.id),
        employeeDocuments: prev.employeeDocuments.filter((d) => d.employeeId !== emp.id),
      }));
      return returnedBackup;
    },
    [
      session,
      workspace.employees,
      workspace.employeeDocuments,
      workspace.attendance,
      workspace.advances,
      workspace.settlements,
      workspace.deployments,
      workspace.assignments,
      ownerUid,
      cloudConnected,
      handleCloudMutationError,
    ]
  );

  const restoreEmployeeBackup = useCallback(
    async (
      backupOrId: string | RemovedEmployeeBackup
    ): Promise<{ employee: Employee; codeReassigned: boolean }> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can restore backed-up employees.');
      }
      const backup =
        typeof backupOrId === 'string'
          ? (workspace.removedEmployees || []).find((b) => b.id === backupOrId)
          : backupOrId;
      if (!backup) {
        throw new Error('Backed-up worker record was not found.');
      }

      const { employee, documentsToRestore, codeReassigned } = prepareEmployeeRestorePayload({
        backup,
        existingEmployees: workspace.employees,
        existingDocuments: workspace.employeeDocuments,
        projects: workspace.projects,
        towers: workspace.towers,
        ownerId: ownerUid,
      });

      const isStoredBackup = (workspace.removedEmployees || []).some((b) => b.id === backup.id);

      if (cloudConnected) {
        const safeEmpCode = clampString(sanitizeId(employee.empCode), 32);
        const safePhone = clampString(employee.phone, 24);
        const safeJoining = clampString(employee.joiningDate, 24);
        let quotaFallback = false;
        try {
          await setDoc(doc(db, 'employees', employee.id), {
            ownerId: ownerUid,
            empCode: safeEmpCode.length >= 3 ? safeEmpCode : 'AVY-EMP',
            fullName: clampString(employee.fullName, 100) || 'Worker',
            role: employee.role,
            phone: safePhone.length >= 7 ? safePhone : '9000000000',
            alternatePhone: clampString(employee.alternatePhone, 24),
            email: clampString(employee.email, 120),
            joiningDate: safeJoining.length >= 8 ? safeJoining : getTodayIso(),
            dailyRate: Math.max(0, Math.min(100000, Number(employee.dailyRate) || 0)),
            overtimeRate: Math.max(0, Math.min(50000, Number(employee.overtimeRate) || 0)),
            foodAllowanceDaily: Math.max(
              0,
              Math.min(10000, Number(employee.foodAllowanceDaily) || 0)
            ),
            aadharRef: clampString(employee.aadharRef, 40),
            pfNumber: clampString(employee.pfNumber, 60),
            esiNumber: clampString(employee.esiNumber, 60),
            bloodGroup: clampString(employee.bloodGroup, 12),
            emergencyContact: clampString(employee.emergencyContact, 120),
            photoDataUrl: (employee.photoDataUrl || '').slice(0, 120000),
            currentProjectId: clampString(employee.currentProjectId, 128),
            currentProjectName: clampString(employee.currentProjectName, 120),
            currentTowerId: clampString(employee.currentTowerId, 128),
            currentTowerName: clampString(employee.currentTowerName, 80),
            assignedTowerIds: Array.isArray(employee.assignedTowerIds)
              ? employee.assignedTowerIds.slice(0, 30)
              : [],
            skillTags: normalizeSkillTags(employee.skillTags),
            loginPin: clampString(employee.loginPin || DEFAULT_USER_PIN, 24),
            qrToken: clampString(employee.qrToken, 48),
            status: 'active',
            notes: clampString(employee.notes, 400),
            ...tsCreate(),
          });

          if (employee.qrToken && employee.qrToken.length >= 16) {
            await upsertCloudQrPass(employee, employee.qrToken);
          }

          for (const d of documentsToRestore) {
            await setDoc(doc(db, 'employee_docs', d.id), {
              ownerId: ownerUid,
              employeeId: employee.id,
              docCategory: d.docCategory,
              title: clampString(d.title, 100) || 'Document',
              fileName: clampString(d.fileName, 160) || 'document.pdf',
              mimeType: clampString(d.mimeType, 80) || 'application/pdf',
              sizeBytes: Math.min(600000, Math.max(1, Number(d.sizeBytes) || 1)),
              dataUrl: d.dataUrl.slice(0, 850000),
              ...tsCreate(),
            });
          }
        } catch (err) {
          quotaFallback = handleCloudMutationError(
            err,
            OperationType.CREATE,
            `employees/${employee.id}`
          );
        }

        if (isStoredBackup && !quotaFallback) {
          try {
            await deleteDoc(doc(db, 'employee_backups', backup.id));
          } catch (err) {
            handleCloudMutationError(err, OperationType.DELETE, `employee_backups/${backup.id}`);
          }
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        employees: [...prev.employees, employee],
        employeeDocuments: [...documentsToRestore, ...prev.employeeDocuments],
        removedEmployees: isStoredBackup
          ? (prev.removedEmployees || []).filter((b) => b.id !== backup.id)
          : prev.removedEmployees || [],
      }));

      return { employee, codeReassigned };
    },
    [
      session,
      workspace.removedEmployees,
      workspace.employees,
      workspace.employeeDocuments,
      workspace.projects,
      workspace.towers,
      ownerUid,
      cloudConnected,
      upsertCloudQrPass,
      handleCloudMutationError,
    ]
  );

  const deleteEmployeeBackupPermanently = useCallback(
    async (backupId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can permanently delete worker backups.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'employee_backups', backupId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `employee_backups/${backupId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        removedEmployees: (prev.removedEmployees || []).filter((b) => b.id !== backupId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const addEmployeeDocument = useCallback(
    async (input: {
      employeeId: string;
      docCategory: 'aadhar_pdf' | 'other';
      title: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      dataUrl: string;
    }): Promise<EmployeeDocument> => {
      const nowIso = new Date().toISOString();
      const id = sanitizeId(`doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const docRecord: EmployeeDocument = {
        id,
        ownerId: ownerUid,
        employeeId: input.employeeId,
        docCategory: input.docCategory,
        title: clampString(input.title, 100),
        fileName: clampString(input.fileName, 160),
        mimeType: clampString(input.mimeType || 'application/pdf', 80),
        sizeBytes: Math.max(1, Number(input.sizeBytes) || 1),
        dataUrl: input.dataUrl,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'employee_docs', id), {
            ownerId: ownerUid,
            employeeId: docRecord.employeeId,
            docCategory: docRecord.docCategory,
            title: docRecord.title,
            fileName: docRecord.fileName,
            mimeType: docRecord.mimeType,
            sizeBytes: docRecord.sizeBytes,
            dataUrl: docRecord.dataUrl,
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `employee_docs/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        employeeDocuments: [docRecord, ...prev.employeeDocuments],
      }));
      return docRecord;
    },
    [ownerUid, cloudConnected, handleCloudMutationError]
  );

  const deleteEmployeeDocument = useCallback(
    async (docId: string): Promise<void> => {
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'employee_docs', docId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `employee_docs/${docId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        employeeDocuments: prev.employeeDocuments.filter((d) => d.id !== docId),
      }));
    },
    [cloudConnected, handleCloudMutationError]
  );

  const deployEmployeeToSite = useCallback(
    async (input: {
      employeeId: string;
      projectId: string;
      towerId: string;
      assignedDate: string;
      notes?: string;
    }): Promise<DeploymentRecord> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can transfer employees across towers or projects.');
      }
      const emp = workspace.employees.find((e) => e.id === input.employeeId);
      const proj = workspace.projects.find((p) => p.id === input.projectId);
      const twr = workspace.towers.find((t) => t.id === input.towerId);
      if (!emp || !proj || !twr) {
        throw new Error('Employee, project, or tower not found.');
      }

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`dep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const rec: DeploymentRecord = {
        id,
        ownerId: ownerUid,
        employeeId: emp.id,
        empCode: emp.empCode,
        employeeName: emp.fullName,
        employeeRole: emp.role,
        projectId: proj.id,
        projectName: proj.name,
        towerId: twr.id,
        towerName: twr.name,
        fromProjectName: emp.currentProjectName || '',
        fromTowerName: emp.currentTowerName || '',
        assignedDate: input.assignedDate || getTodayIso(),
        notes: clampString(input.notes, 300),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'deployments', id), {
            ownerId: ownerUid,
            employeeId: rec.employeeId,
            empCode: rec.empCode,
            employeeName: rec.employeeName,
            employeeRole: rec.employeeRole,
            projectId: rec.projectId,
            projectName: rec.projectName,
            towerId: rec.towerId,
            towerName: rec.towerName,
            fromProjectName: rec.fromProjectName || '',
            fromTowerName: rec.fromTowerName || '',
            assignedDate: rec.assignedDate,
            notes: rec.notes,
            ...tsCreate(),
          });
          await updateDoc(doc(db, 'employees', emp.id), {
            currentProjectId: proj.id,
            currentProjectName: proj.name,
            currentTowerId: twr.id,
            currentTowerName: twr.name,
            ...tsUpdate(),
          });
          if (emp.qrToken && emp.qrToken.length >= 16) {
            await upsertCloudQrPass(
              {
                ...emp,
                currentProjectId: proj.id,
                currentProjectName: proj.name,
                currentTowerId: twr.id,
                currentTowerName: twr.name,
              },
              emp.qrToken,
              { deployments: [rec, ...workspace.deployments] }
            );
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.WRITE, `deployments/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        deployments: [rec, ...prev.deployments],
        employees: prev.employees.map((e) =>
          e.id === emp.id
            ? {
                ...e,
                currentProjectId: proj.id,
                currentProjectName: proj.name,
                currentTowerId: twr.id,
                currentTowerName: twr.name,
                updatedAt: nowIso,
              }
            : e
        ),
      }));
      return rec;
    },
    [
      ownerUid,
      cloudConnected,
      workspace.employees,
      workspace.projects,
      workspace.towers,
      workspace.deployments,
      upsertCloudQrPass,
      session,
      handleCloudMutationError,
    ]
  );

  const bulkAllocateEmployeesToTower = useCallback(
    async (input: {
      employeeIds: string[];
      projectId: string;
      towerId: string;
      assignedDate: string;
      notes?: string;
    }): Promise<void> => {
      for (const empId of input.employeeIds) {
        await deployEmployeeToSite({
          employeeId: empId,
          projectId: input.projectId,
          towerId: input.towerId,
          assignedDate: input.assignedDate,
          notes: input.notes || 'Project & Tower crew allocation',
        });
      }
    },
    [deployEmployeeToSite]
  );

  // --- Attendance / Advances / Expenses / Settlements ---
  const saveAttendanceRecordInternal = useCallback(
    async (input: {
      date: string;
      employeeId: string;
      projectId: string;
      towerId?: string;
      status: AttendanceStatus;
      inTime?: string;
      outTime?: string;
      overtimeHours: number;
      notes?: string;
      isExplicitEdit?: boolean;
      editReason?: string;
      adminPin?: string;
    }): Promise<void> => {
      const employee = workspace.employees.find((e) => e.id === input.employeeId);
      if (!employee) return;

      if (session?.role === 'supervisor' && !canSupervisorUpdateEmployee(session, employee)) {
        throw new Error('Supervisors can only mark attendance for crew in their assigned tower(s).');
      }

      const existing = workspace.attendance.find(
        (a) => a.date === input.date && a.employeeId === input.employeeId
      );

      const evalRes = evaluateAttendanceMutation({
        session,
        existingRecord: existing,
        companyProfile: workspace.companyProfile,
        isExplicitEdit: input.isExplicitEdit,
        adminPinInput: input.adminPin,
        editReason: input.editReason,
      });

      if (!evalRes.allowed) {
        throw new Error(evalRes.reason || 'You do not have permission to change this attendance.');
      }

      const project =
        workspace.projects.find((p) => p.id === input.projectId) ||
        workspace.projects.find((p) => p.id === employee.currentProjectId);
      const resolvedTowerId =
        input.towerId && input.towerId !== 'all'
          ? input.towerId
          : employee.currentTowerId || '';
      const tower = workspace.towers.find((t) => t.id === resolvedTowerId);

      const { dailyWageEarned, overtimePayEarned } = computeDailyWage(
        employee.dailyRate,
        employee.overtimeRate,
        input.status,
        input.overtimeHours
      );

      const resolvedInTime =
        input.status === 'absent'
          ? ''
          : input.inTime !== undefined
            ? normalizeHHMM(input.inTime)
            : normalizeHHMM(existing?.inTime) || getCurrentHHMM();
      const resolvedOutTime =
        input.status === 'absent'
          ? ''
          : input.outTime !== undefined
            ? normalizeHHMM(input.outTime)
            : normalizeHHMM(existing?.outTime) || '';

      const nowIso = new Date().toISOString();
      const docId = existing
        ? existing.id
        : sanitizeId(`att_${input.date}_${input.employeeId}`);

      const actorRole: 'admin' | 'supervisor' =
        session?.role === 'supervisor' ? 'supervisor' : 'admin';
      const actorName = clampString(session?.displayName || 'Admin', 100);

      const record: AttendanceRecord = {
        id: docId,
        ownerId: ownerUid,
        date: input.date,
        employeeId: employee.id,
        empCode: employee.empCode,
        employeeName: employee.fullName,
        employeeRole: employee.role,
        projectId: project?.id || '',
        projectName: project?.name || '',
        towerId: tower?.id || '',
        towerName: tower?.name || '',
        status: input.status,
        ...(resolvedInTime ? { inTime: resolvedInTime } : {}),
        ...(resolvedOutTime ? { outTime: resolvedOutTime } : {}),
        overtimeHours: Number(input.overtimeHours) || 0,
        dailyWageEarned,
        overtimePayEarned,
        notes: clampString(input.notes, 300),
        markedByRole: existing?.markedByRole || actorRole,
        markedByName: existing?.markedByName || actorName,
        editedByName: existing ? actorName : undefined,
        editedAt: existing ? nowIso : undefined,
        editReason: existing
          ? clampString(input.editReason || 'Updated by Admin', 300)
          : undefined,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          if (existing) {
            await updateDoc(doc(db, 'attendance', docId), {
              status: record.status,
              inTime: resolvedInTime,
              outTime: resolvedOutTime,
              overtimeHours: record.overtimeHours,
              dailyWageEarned: record.dailyWageEarned,
              overtimePayEarned: record.overtimePayEarned,
              projectId: record.projectId,
              projectName: record.projectName,
              towerId: record.towerId || '',
              towerName: record.towerName || '',
              notes: record.notes,
              markedByRole: record.markedByRole,
              markedByName: record.markedByName,
              editedByName: record.editedByName || actorName,
              editedAt: record.editedAt || nowIso,
              editReason: record.editReason || '',
              ...tsUpdate(),
            });
          } else {
            await setDoc(doc(db, 'attendance', docId), {
              ownerId: ownerUid,
              date: record.date,
              employeeId: record.employeeId,
              empCode: record.empCode,
              employeeName: record.employeeName,
              employeeRole: record.employeeRole,
              projectId: record.projectId,
              projectName: record.projectName,
              towerId: record.towerId || '',
              towerName: record.towerName || '',
              status: record.status,
              ...(resolvedInTime ? { inTime: resolvedInTime } : {}),
              ...(resolvedOutTime ? { outTime: resolvedOutTime } : {}),
              overtimeHours: record.overtimeHours,
              dailyWageEarned: record.dailyWageEarned,
              overtimePayEarned: record.overtimePayEarned,
              notes: record.notes,
              markedByRole: record.markedByRole,
              markedByName: record.markedByName,
              ...tsCreate(),
            });
          }
          if (employee.qrToken && employee.qrToken.length >= 16) {
            const nextAttendance = existing
              ? workspace.attendance.map((a) => (a.id === docId ? record : a))
              : [record, ...workspace.attendance];
            await upsertCloudQrPass(employee, employee.qrToken, { attendance: nextAttendance });
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.WRITE, `attendance/${docId}`);
        }
      }
      setWorkspace((prev) => {
        const exists = prev.attendance.some((a) => a.id === docId);
        return {
          ...prev,
          attendance: exists
            ? prev.attendance.map((a) => (a.id === docId ? record : a))
            : [record, ...prev.attendance],
        };
      });
    },
    [
      ownerUid,
      cloudConnected,
      workspace.employees,
      workspace.projects,
      workspace.towers,
      workspace.attendance,
      workspace.companyProfile,
      session,
      upsertCloudQrPass,
      handleCloudMutationError,
    ]
  );

  const markAttendance = useCallback(
    async (input: {
      date: string;
      employeeId: string;
      projectId: string;
      towerId?: string;
      status: AttendanceStatus;
      inTime?: string;
      outTime?: string;
      overtimeHours: number;
      notes?: string;
    }): Promise<void> => {
      await saveAttendanceRecordInternal({
        ...input,
        isExplicitEdit: false,
      });
    },
    [saveAttendanceRecordInternal]
  );

  const editLockedAttendance = useCallback(
    async (input: {
      date: string;
      employeeId: string;
      projectId: string;
      towerId?: string;
      status: AttendanceStatus;
      inTime?: string;
      outTime?: string;
      overtimeHours: number;
      notes?: string;
      editReason: string;
      adminPin?: string;
    }): Promise<void> => {
      await saveAttendanceRecordInternal({
        ...input,
        isExplicitEdit: true,
      });
    },
    [saveAttendanceRecordInternal]
  );

  const punchAttendanceOut = useCallback(
    async (input: {
      attendanceId?: string;
      employeeId?: string;
      date: string;
      outTime?: string;
      overtimeHours?: number;
    }): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const existing = workspace.attendance.find(
        (a) =>
          (input.attendanceId && a.id === input.attendanceId) ||
          (input.employeeId && a.employeeId === input.employeeId && a.date === input.date)
      );
      if (!existing) {
        throw new Error(`No check-in attendance record found for ${input.date}. Please check in first.`);
      }
      if (existing.status === 'absent') {
        throw new Error(`${existing.employeeName} is marked Absent and cannot be checked out.`);
      }
      const employee = workspace.employees.find((e) => e.id === existing.employeeId);
      if (session?.role === 'supervisor' && employee && !canSupervisorUpdateEmployee(session, employee)) {
        throw new Error('Supervisors can only check out crew in their assigned tower(s).');
      }

      const resolvedOutTime = normalizeHHMM(input.outTime) || getCurrentHHMM();
      const nextOtHours =
        input.overtimeHours !== undefined
          ? Math.max(0, Math.min(24, Number(input.overtimeHours) || 0))
          : existing.overtimeHours;
      const wageUpdate = employee
        ? computeDailyWage(employee.dailyRate, employee.overtimeRate, existing.status, nextOtHours)
        : {
            dailyWageEarned: existing.dailyWageEarned,
            overtimePayEarned: existing.overtimePayEarned,
          };

      const nowIso = new Date().toISOString();
      const updatedRecord: AttendanceRecord = {
        ...existing,
        outTime: resolvedOutTime,
        overtimeHours: nextOtHours,
        overtimePayEarned: wageUpdate.overtimePayEarned,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'attendance', existing.id), {
            outTime: resolvedOutTime,
            overtimeHours: nextOtHours,
            overtimePayEarned: wageUpdate.overtimePayEarned,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `attendance/${existing.id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        attendance: prev.attendance.map((a) => (a.id === existing.id ? updatedRecord : a)),
      }));
    },
    [
      cloudConnected,
      session,
      workspace.attendance,
      workspace.employees,
      handleCloudMutationError,
    ]
  );

  const deleteAttendanceRecord = useCallback(
    async (date: string, employeeId: string): Promise<void> => {
      const employee = workspace.employees.find((e) => e.id === employeeId);
      if (session?.role === 'employee') {
        throw new Error('Workers cannot delete attendance records.');
      }
      if (session?.role === 'supervisor' && employee && !canSupervisorUpdateEmployee(session, employee)) {
        throw new Error('Supervisors can only undo attendance for crew in their assigned tower(s).');
      }

      const existing = workspace.attendance.find(
        (a) => a.date === date && a.employeeId === employeeId
      );
      const docId = existing ? existing.id : sanitizeId(`att_${date}_${employeeId}`);
      const nextAttendance = workspace.attendance.filter(
        (a) => a.id !== docId && !(a.date === date && a.employeeId === employeeId)
      );

      const nowIso = new Date().toISOString();
      const totalEarned = existing
        ? (existing.dailyWageEarned || 0) + (existing.overtimePayEarned || 0)
        : 0;
      const auditId = sanitizeId(`pdel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const actorName =
        session?.displayName || user?.displayName || user?.email || 'AVY INFRA Admin';
      const actorRole: 'admin' | 'supervisor' =
        session?.role === 'supervisor' ? 'supervisor' : 'admin';
      const auditLog = existing
        ? buildPaymentDeletionAuditLog({
            id: auditId,
            ownerId: ownerUid,
            recordType: 'attendance_wage',
            recordId: existing.id,
            employeeId: existing.employeeId,
            empCode: existing.empCode,
            employeeName: existing.employeeName,
            entryDate: existing.date,
            amount: totalEarned,
            paymentMode: 'daily_wage',
            categoryLabel: `Attendance (${existing.status})`,
            entrySummary: `${existing.projectName || 'Site'} · Wage ₹${existing.dailyWageEarned || 0} + OT ₹${existing.overtimePayEarned || 0} (${existing.overtimeHours || 0}h)`,
            deletedByName: actorName,
            deletedByRole: actorRole,
            deletedByEmail: user?.email || '',
            nowIso,
          })
        : null;

      if (cloudConnected) {
        try {
          if (auditLog) {
            const batch = writeBatch(db);
            batch.delete(doc(db, 'attendance', docId));
            batch.set(doc(db, 'payment_deletion_logs', auditLog.id), {
              ownerId: ownerUid,
              recordType: auditLog.recordType,
              recordId: auditLog.recordId,
              employeeId: auditLog.employeeId,
              empCode: auditLog.empCode,
              employeeName: auditLog.employeeName,
              entryDate: auditLog.entryDate,
              amount: auditLog.amount,
              paymentMode: auditLog.paymentMode || '',
              categoryLabel: auditLog.categoryLabel,
              entrySummary: auditLog.entrySummary,
              deletedAt: auditLog.deletedAt,
              deletedDate: auditLog.deletedDate,
              deletedByName: auditLog.deletedByName,
              deletedByRole: auditLog.deletedByRole,
              deletedByEmail: auditLog.deletedByEmail || '',
              ...tsCreate(),
            });
            await batch.commit();
          } else {
            await deleteDoc(doc(db, 'attendance', docId));
          }
          if (employee?.qrToken && employee.qrToken.length >= 16) {
            await upsertCloudQrPass(employee, employee.qrToken, { attendance: nextAttendance });
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `attendance/${docId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        attendance: prev.attendance.filter(
          (a) => a.id !== docId && !(a.date === date && a.employeeId === employeeId)
        ),
        paymentDeletionLogs: auditLog
          ? [auditLog, ...(prev.paymentDeletionLogs || [])]
          : prev.paymentDeletionLogs || [],
      }));
    },
    [
      cloudConnected,
      ownerUid,
      session,
      user,
      workspace.employees,
      workspace.attendance,
      upsertCloudQrPass,
      handleCloudMutationError,
    ]
  );

  const bulkMarkAttendancePresent = useCallback(
    async (
      date: string,
      projectId: string,
      towerId?: string,
      inTime?: string
    ): Promise<void> => {
      const scoped = workspace.employees.filter((e) => {
        if (e.status !== 'active') return false;
        if (session?.role === 'supervisor' && !canSupervisorUpdateEmployee(session, e)) {
          return false;
        }
        if (projectId && projectId !== 'all' && e.currentProjectId !== projectId) return false;
        if (towerId && towerId !== 'all' && e.currentTowerId !== towerId) return false;
        return true;
      });
      const resolvedIn = normalizeHHMM(inTime) || getCurrentHHMM();
      for (const emp of scoped) {
        const existing = workspace.attendance.find(
          (a) => a.date === date && a.employeeId === emp.id
        );
        if (!existing) {
          await markAttendance({
            date,
            employeeId: emp.id,
            projectId: projectId === 'all' ? emp.currentProjectId || '' : projectId,
            towerId: towerId && towerId !== 'all' ? towerId : emp.currentTowerId,
            status: 'present',
            inTime: resolvedIn,
            overtimeHours: 0,
            notes: '',
          });
        }
      }
    },
    [workspace.employees, workspace.attendance, markAttendance, session]
  );

  const addAdvance = useCallback(
    async (input: {
      date: string;
      employeeId: string;
      advanceType: AdvanceType;
      customCategory?: string;
      amount: number;
      paymentMode: PaymentMode;
      paymentApp?: string;
      transactionId?: string;
      upiId?: string;
      proofImageDataUrl?: string;
      projectId?: string;
      towerId?: string;
      isSundayRun?: boolean;
      notes?: string;
      approvalStatus?: AdvanceApprovalStatus;
      approvalBatchId?: string;
      submittedByName?: string;
      submittedByRole?: 'admin' | 'supervisor';
    }): Promise<{ advance: AdvanceEntry; whatsappMessage: string; updatedNetBalance: number }> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const employee = workspace.employees.find((e) => e.id === input.employeeId);
      if (!employee) throw new Error('Employee not found.');
      if (session?.role === 'supervisor' && !canSupervisorUpdateEmployee(session, employee)) {
        throw new Error('Supervisors can only record advances for their assigned tower crew.');
      }

      const resolvedProjectId = input.projectId || employee.currentProjectId || '';
      const resolvedTowerId = input.towerId || employee.currentTowerId || '';
      const proj = workspace.projects.find((p) => p.id === resolvedProjectId);
      const twr = workspace.towers.find((t) => t.id === resolvedTowerId);
      const sundayFlag =
        input.isSundayRun ?? (input.advanceType === 'weekly_food' && isSundayDate(input.date));

      const cleanCustomCategory =
        input.advanceType === 'custom' ? clampString(input.customCategory, 60) : '';
      const cleanPaymentApp = clampString(input.paymentApp, 40);
      const cleanTxnId = clampString(input.transactionId, 100);
      const cleanUpiId = clampString(input.upiId, 120);
      const cleanProofUrl =
        input.proofImageDataUrl && input.proofImageDataUrl.startsWith('data:image/')
          ? input.proofImageDataUrl.slice(0, 240000)
          : '';

      const cleanBatchId = clampString(input.approvalBatchId, 80);
      const cleanSubmittedByName = clampString(
        input.submittedByName || session?.displayName || 'Site Supervisor',
        100
      );
      const cleanSubmittedByRole: 'admin' | 'supervisor' =
        input.submittedByRole || (session?.role === 'supervisor' ? 'supervisor' : 'admin');
      const resolvedApprovalStatus: AdvanceApprovalStatus =
        input.approvalStatus ||
        (input.advanceType === 'weekly_food' && session?.role === 'supervisor'
          ? 'pending_admin'
          : 'approved');

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`adv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const advance: AdvanceEntry = {
        id,
        ownerId: ownerUid,
        date: input.date,
        employeeId: employee.id,
        empCode: employee.empCode,
        employeeName: employee.fullName,
        employeePhone: employee.phone,
        projectId: proj?.id || '',
        projectName: proj?.name || employee.currentProjectName || '',
        towerId: twr?.id || '',
        towerName: twr?.name || employee.currentTowerName || '',
        isSundayRun: sundayFlag,
        advanceType: input.advanceType,
        ...(cleanCustomCategory ? { customCategory: cleanCustomCategory } : {}),
        amount: Math.max(1, Number(input.amount) || 0),
        paymentMode: input.paymentMode,
        ...(cleanPaymentApp ? { paymentApp: cleanPaymentApp } : {}),
        ...(cleanTxnId ? { transactionId: cleanTxnId } : {}),
        ...(cleanUpiId ? { upiId: cleanUpiId } : {}),
        ...(cleanProofUrl ? { proofImageDataUrl: cleanProofUrl } : {}),
        notes: clampString(input.notes, 300),
        whatsappShared: false,
        acknowledged: false,
        followUpCount: 0,
        approvalStatus: resolvedApprovalStatus,
        ...(cleanBatchId ? { approvalBatchId: cleanBatchId } : {}),
        submittedByName: cleanSubmittedByName,
        submittedByRole: cleanSubmittedByRole,
        ...(resolvedApprovalStatus === 'approved' && session?.role === 'admin'
          ? {
              approvedByName: clampString(
                workspace.companyProfile?.signatoryName || session.displayName || 'Admin',
                100
              ),
              approvedAt: nowIso,
            }
          : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const nextAdvances = [advance, ...workspace.advances];
      const payrollAfter = computeEmployeePayroll(
        employee,
        workspace.attendance,
        nextAdvances,
        workspace.settlements
      );
      const whatsappMessage = formatAdvanceWhatsappMessage(
        advance,
        payrollAfter.netPayable,
        workspace.companyProfile?.companyName || 'AVY INFRA',
        { hideNetBalance: !canViewEmployeeFixedSalary(session) }
      );

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'advances', id), {
            ownerId: ownerUid,
            date: advance.date,
            employeeId: advance.employeeId,
            empCode: advance.empCode,
            employeeName: advance.employeeName,
            employeePhone: advance.employeePhone,
            projectId: advance.projectId || '',
            projectName: advance.projectName || '',
            towerId: advance.towerId || '',
            towerName: advance.towerName || '',
            isSundayRun: Boolean(advance.isSundayRun),
            advanceType: advance.advanceType,
            ...(cleanCustomCategory ? { customCategory: cleanCustomCategory } : {}),
            amount: advance.amount,
            paymentMode: advance.paymentMode,
            ...(cleanPaymentApp ? { paymentApp: cleanPaymentApp } : {}),
            ...(cleanTxnId ? { transactionId: cleanTxnId } : {}),
            ...(cleanUpiId ? { upiId: cleanUpiId } : {}),
            ...(cleanProofUrl ? { proofImageDataUrl: cleanProofUrl } : {}),
            notes: advance.notes,
            whatsappShared: false,
            acknowledged: false,
            followUpCount: 0,
            approvalStatus: resolvedApprovalStatus,
            ...(cleanBatchId ? { approvalBatchId: cleanBatchId } : {}),
            submittedByName: cleanSubmittedByName,
            submittedByRole: cleanSubmittedByRole,
            ...(advance.approvedByName ? { approvedByName: advance.approvedByName } : {}),
            ...(advance.approvedAt ? { approvedAt: advance.approvedAt } : {}),
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `advances/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        advances: [advance, ...prev.advances],
      }));

      return { advance, whatsappMessage, updatedNetBalance: payrollAfter.netPayable };
    },
    [
      ownerUid,
      cloudConnected,
      workspace.employees,
      workspace.projects,
      workspace.towers,
      workspace.advances,
      workspace.attendance,
      workspace.settlements,
      workspace.companyProfile,
      session,
      handleCloudMutationError,
    ]
  );

  const bulkAddAdvances = useCallback(
    async (
      entries: Array<{
        date: string;
        employeeId: string;
        advanceType: AdvanceType;
        customCategory?: string;
        amount: number;
        paymentMode: PaymentMode;
        paymentApp?: string;
        transactionId?: string;
        upiId?: string;
        proofImageDataUrl?: string;
        projectId?: string;
        towerId?: string;
        notes?: string;
      }>
    ): Promise<AdvanceEntry[]> => {
      const created: AdvanceEntry[] = [];
      for (const entry of entries) {
        if (!entry.employeeId || entry.amount <= 0) continue;
        const res = await addAdvance(entry);
        created.push(res.advance);
      }
      return created;
    },
    [addAdvance]
  );

  const addSundayWeeklyFoodBatch = useCallback(
    async (input: {
      date: string;
      projectId?: string;
      towerId?: string;
      entries: { employeeId: string; amount: number }[];
      paymentMode: PaymentMode;
      notes?: string;
      approvalStatus?: AdvanceApprovalStatus;
      approvalBatchId?: string;
    }): Promise<AdvanceEntry[]> => {
      const batchId =
        clampString(input.approvalBatchId, 80) ||
        sanitizeId(`wfood_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`);
      const statusToApply: AdvanceApprovalStatus = input.approvalStatus || 'pending_admin';
      const created: AdvanceEntry[] = [];
      for (const item of input.entries) {
        if (item.amount <= 0) continue;
        const res = await addAdvance({
          date: input.date,
          employeeId: item.employeeId,
          advanceType: 'weekly_food',
          amount: item.amount,
          paymentMode: input.paymentMode,
          projectId: input.projectId,
          towerId: input.towerId,
          isSundayRun: true,
          notes: input.notes || 'Sunday weekly food advance',
          approvalStatus: statusToApply,
          approvalBatchId: batchId,
        });
        created.push(res.advance);
      }
      return created;
    },
    [addAdvance]
  );

  const reviewWeeklyFoodApproval = useCallback(
    async (input: {
      advanceIds: string[];
      decision: 'approved' | 'rejected';
      note?: string;
    }): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can approve or reject weekly food runs.');
      }
      const idSet = new Set(input.advanceIds.filter(Boolean));
      if (idSet.size === 0) return;

      const nowIso = new Date().toISOString();
      const approverName = clampString(
        workspace.companyProfile?.signatoryName || session?.displayName || 'AVY INFRA Admin',
        100
      );
      const cleanNote = clampString(input.note, 300);

      if (cloudConnected) {
        try {
          const ids = Array.from(idSet);
          for (let i = 0; i < ids.length; i += 400) {
            const batch = writeBatch(db);
            for (const advId of ids.slice(i, i + 400)) {
              batch.update(doc(db, 'advances', advId), {
                approvalStatus: input.decision,
                approvedByName: approverName,
                approvedAt: nowIso,
                ...(cleanNote ? { approvalNote: cleanNote } : {}),
                ...tsUpdate(),
              });
            }
            await batch.commit();
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, 'advances');
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        advances: prev.advances.map((a) =>
          idSet.has(a.id)
            ? {
                ...a,
                approvalStatus: input.decision,
                approvedByName: approverName,
                approvedAt: nowIso,
                ...(cleanNote ? { approvalNote: cleanNote } : {}),
                updatedAt: nowIso,
              }
            : a
        ),
      }));
    },
    [cloudConnected, session, workspace.companyProfile, handleCloudMutationError]
  );

  const markAdvanceWhatsappShared = useCallback(
    async (advanceId: string): Promise<void> => {
      const nowIso = new Date().toISOString();
      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'advances', advanceId), {
            whatsappShared: true,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `advances/${advanceId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        advances: prev.advances.map((a) =>
          a.id === advanceId ? { ...a, whatsappShared: true, updatedAt: nowIso } : a
        ),
      }));
    },
    [cloudConnected, handleCloudMutationError]
  );

  const acknowledgeAdvance = useCallback(
    async (advanceId: string, acknowledgedBy?: string): Promise<void> => {
      const existing = workspace.advances.find((a) => a.id === advanceId);
      if (!existing) throw new Error('Advance entry not found.');

      if (session?.role === 'employee' && existing.employeeId !== session.employeeId) {
        throw new Error('You can only acknowledge your own advance entries.');
      }
      if (session?.role === 'supervisor') {
        const emp = workspace.employees.find((e) => e.id === existing.employeeId);
        const allowed = emp
          ? canSupervisorUpdateEmployee(session, emp)
          : Boolean(existing.towerId && session.assignedTowerIds.includes(existing.towerId));
        if (!allowed) {
          throw new Error('Supervisors can only acknowledge advances for their assigned tower crew.');
        }
      }

      const nowIso = new Date().toISOString();
      const actorLabel = clampString(
        acknowledgedBy ||
          (session?.role === 'employee'
            ? `${existing.employeeName} (Employee Portal)`
            : session?.displayName || 'Site Supervisor Verified'),
        100
      );

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'advances', advanceId), {
            acknowledged: true,
            acknowledgedAt: nowIso,
            acknowledgedBy: actorLabel,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `advances/${advanceId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        advances: prev.advances.map((a) =>
          a.id === advanceId
            ? {
                ...a,
                acknowledged: true,
                acknowledgedAt: nowIso,
                acknowledgedBy: actorLabel,
                updatedAt: nowIso,
              }
            : a
        ),
      }));
    },
    [cloudConnected, workspace.advances, workspace.employees, session, handleCloudMutationError]
  );

  const recordAdvanceFollowUpSent = useCallback(
    async (advanceId: string): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login cannot dispatch follow-up reminders.');
      }
      const existing = workspace.advances.find((a) => a.id === advanceId);
      if (!existing) return;

      if (session?.role === 'supervisor') {
        const emp = workspace.employees.find((e) => e.id === existing.employeeId);
        const allowed = emp
          ? canSupervisorUpdateEmployee(session, emp)
          : Boolean(existing.towerId && session.assignedTowerIds.includes(existing.towerId));
        if (!allowed) {
          throw new Error('Supervisors can only send follow-ups for their assigned tower crew.');
        }
      }

      const nowIso = new Date().toISOString();
      const nextCount = Math.min(1000, (existing.followUpCount ?? 0) + 1);

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'advances', advanceId), {
            whatsappShared: true,
            followUpSentAt: nowIso,
            followUpCount: nextCount,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `advances/${advanceId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        advances: prev.advances.map((a) =>
          a.id === advanceId
            ? {
                ...a,
                whatsappShared: true,
                followUpSentAt: nowIso,
                followUpCount: nextCount,
                updatedAt: nowIso,
              }
            : a
        ),
      }));
    },
    [cloudConnected, workspace.advances, workspace.employees, session, handleCloudMutationError]
  );

  const addExpense = useCallback(
    async (input: {
      date: string;
      projectId: string;
      towerId?: string;
      category: ExpenseCategory;
      customCategory?: string;
      description: string;
      vendorName?: string;
      amount: number;
      paymentMode: PaymentMode;
      paymentApp?: string;
      transactionId?: string;
      upiId?: string;
      proofImageDataUrl?: string;
      notes?: string;
      toolItemsSummary?: string;
      billReceiptNumber?: string;
    }): Promise<SiteExpense> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const proj = workspace.projects.find((p) => p.id === input.projectId);
      if (!proj) throw new Error('Please select a project for this expense.');
      const resolvedTowerId =
        input.towerId ||
        (session?.role === 'supervisor' ? session.assignedTowerIds[0] || '' : '');
      if (session?.role === 'supervisor' && !canAccessTower(session, resolvedTowerId)) {
        throw new Error('Supervisors can only log expenses for their assigned tower.');
      }
      const twr = resolvedTowerId
        ? workspace.towers.find((t) => t.id === resolvedTowerId)
        : undefined;

      const cleanCustomCategory =
        input.category === 'custom' ? clampString(input.customCategory, 60) : '';
      const cleanPaymentApp = clampString(input.paymentApp, 40);
      const cleanTxnId = clampString(input.transactionId, 100);
      const cleanUpiId = clampString(input.upiId, 120);
      const cleanProofUrl =
        input.proofImageDataUrl && input.proofImageDataUrl.startsWith('data:image/')
          ? input.proofImageDataUrl.slice(0, 240000)
          : '';
      const recordedByRole: 'admin' | 'supervisor' =
        session?.role === 'supervisor' ? 'supervisor' : 'admin';
      const recordedByName = clampString(session?.displayName || 'AVY INFRA Admin', 100);
      const recordedByEmployeeId = session?.employeeId || '';
      const toolItemsSummary = clampString(input.toolItemsSummary, 200);
      const billReceiptNumber = clampString(input.billReceiptNumber, 80);
      const reimbursementStatus: 'pending_admin' | 'approved' | 'reimbursed' =
        recordedByRole === 'supervisor' ? 'pending_admin' : 'approved';

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`exp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const expense: SiteExpense = {
        id,
        ownerId: ownerUid,
        date: clampString(input.date || getTodayIso(), 24),
        projectId: proj.id,
        projectName: clampString(proj.name, 120),
        towerId: twr?.id || '',
        towerName: twr?.name || '',
        category: input.category,
        ...(cleanCustomCategory ? { customCategory: cleanCustomCategory } : {}),
        description: clampString(input.description, 160),
        vendorName: clampString(input.vendorName, 100),
        amount: Math.max(1, Number(input.amount) || 1),
        paymentMode: input.paymentMode,
        ...(cleanPaymentApp ? { paymentApp: cleanPaymentApp } : {}),
        ...(cleanTxnId ? { transactionId: cleanTxnId } : {}),
        ...(cleanUpiId ? { upiId: cleanUpiId } : {}),
        ...(cleanProofUrl ? { proofImageDataUrl: cleanProofUrl } : {}),
        notes: clampString(input.notes, 300),
        recordedByRole,
        recordedByName,
        ...(recordedByEmployeeId ? { recordedByEmployeeId } : {}),
        ...(toolItemsSummary ? { toolItemsSummary } : {}),
        ...(billReceiptNumber ? { billReceiptNumber } : {}),
        reimbursementStatus,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'expenses', id), {
            ownerId: ownerUid,
            date: expense.date,
            projectId: expense.projectId,
            projectName: expense.projectName,
            towerId: expense.towerId || '',
            towerName: expense.towerName || '',
            category: expense.category,
            ...(cleanCustomCategory ? { customCategory: cleanCustomCategory } : {}),
            description: expense.description,
            vendorName: expense.vendorName || '',
            amount: expense.amount,
            paymentMode: expense.paymentMode,
            ...(cleanPaymentApp ? { paymentApp: cleanPaymentApp } : {}),
            ...(cleanTxnId ? { transactionId: cleanTxnId } : {}),
            ...(cleanUpiId ? { upiId: cleanUpiId } : {}),
            ...(cleanProofUrl ? { proofImageDataUrl: cleanProofUrl } : {}),
            notes: expense.notes,
            recordedByRole,
            recordedByName,
            ...(recordedByEmployeeId ? { recordedByEmployeeId } : {}),
            ...(toolItemsSummary ? { toolItemsSummary } : {}),
            ...(billReceiptNumber ? { billReceiptNumber } : {}),
            reimbursementStatus,
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `expenses/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        expenses: [expense, ...prev.expenses],
      }));

      return expense;
    },
    [
      ownerUid,
      cloudConnected,
      workspace.projects,
      workspace.towers,
      session,
      handleCloudMutationError,
    ]
  );

  const reviewSupervisorExpense = useCallback(
    async (expenseId: string, status: 'approved' | 'reimbursed'): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can approve or mark supervisor tool expenses as reimbursed.');
      }
      const nowIso = new Date().toISOString();
      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'expenses', expenseId), {
            reimbursementStatus: status,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `expenses/${expenseId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        expenses: prev.expenses.map((e) =>
          e.id === expenseId ? { ...e, reimbursementStatus: status, updatedAt: nowIso } : e
        ),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const deleteExpense = useCallback(
    async (expenseId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete logged expense bills.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'expenses', expenseId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `expenses/${expenseId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        expenses: prev.expenses.filter((e) => e.id !== expenseId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const recordSettlement = useCallback(
    async (input: {
      employeeId: string;
      periodStart: string;
      periodEnd: string;
      paymentMode: PaymentMode;
      paymentApp?: string;
      transactionId?: string;
      upiId?: string;
      proofImageDataUrl?: string;
      notes?: string;
    }): Promise<SettlementEntry> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can record payroll settlements.');
      }
      const employee = workspace.employees.find((e) => e.id === input.employeeId);
      if (!employee) throw new Error('Employee not found.');

      const payroll = computeEmployeePayroll(
        employee,
        workspace.attendance,
        workspace.advances,
        workspace.settlements,
        { start: input.periodStart, end: input.periodEnd }
      );

      const cleanPaymentApp = clampString(input.paymentApp, 40);
      const cleanTxnId = clampString(input.transactionId, 100);
      const cleanUpiId = clampString(input.upiId, 120);
      const cleanProofUrl =
        input.proofImageDataUrl && input.proofImageDataUrl.startsWith('data:image/')
          ? input.proofImageDataUrl.slice(0, 240000)
          : '';

      const nowIso = new Date().toISOString();
      const today = getTodayIso();
      const id = sanitizeId(`stl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const settlement: SettlementEntry = {
        id,
        ownerId: ownerUid,
        employeeId: employee.id,
        empCode: employee.empCode,
        employeeName: employee.fullName,
        periodStart: input.periodStart || today,
        periodEnd: input.periodEnd || today,
        daysWorked: payroll.effectiveDaysWorked,
        grossWages: payroll.grossWages,
        overtimePay: payroll.overtimePay,
        totalAdvances: payroll.totalAdvances,
        netPaid: Math.max(0, payroll.netPayable),
        paymentMode: input.paymentMode,
        ...(cleanPaymentApp ? { paymentApp: cleanPaymentApp } : {}),
        ...(cleanTxnId ? { transactionId: cleanTxnId } : {}),
        ...(cleanUpiId ? { upiId: cleanUpiId } : {}),
        ...(cleanProofUrl ? { proofImageDataUrl: cleanProofUrl } : {}),
        settledDate: today,
        notes: clampString(input.notes, 300),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'settlements', id), {
            ownerId: ownerUid,
            employeeId: settlement.employeeId,
            empCode: settlement.empCode,
            employeeName: settlement.employeeName,
            periodStart: settlement.periodStart,
            periodEnd: settlement.periodEnd,
            daysWorked: settlement.daysWorked,
            grossWages: settlement.grossWages,
            overtimePay: settlement.overtimePay,
            totalAdvances: settlement.totalAdvances,
            netPaid: settlement.netPaid,
            paymentMode: settlement.paymentMode,
            ...(cleanPaymentApp ? { paymentApp: cleanPaymentApp } : {}),
            ...(cleanTxnId ? { transactionId: cleanTxnId } : {}),
            ...(cleanUpiId ? { upiId: cleanUpiId } : {}),
            ...(cleanProofUrl ? { proofImageDataUrl: cleanProofUrl } : {}),
            settledDate: settlement.settledDate,
            notes: settlement.notes,
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `settlements/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        settlements: [settlement, ...prev.settlements],
      }));

      return settlement;
    },
    [
      ownerUid,
      cloudConnected,
      workspace.employees,
      workspace.attendance,
      workspace.advances,
      workspace.settlements,
      session,
      handleCloudMutationError,
    ]
  );

  const updateAdvance = useCallback(
    async (
      advanceId: string,
      patch: Partial<{
        date: string;
        advanceType: AdvanceType;
        customCategory: string;
        amount: number;
        paymentMode: PaymentMode;
        paymentApp: string;
        transactionId: string;
        upiId: string;
        notes: string;
      }>
    ): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can edit advance entries.');
      }
      const existing = workspace.advances.find((a) => a.id === advanceId);
      if (!existing) throw new Error('Advance entry not found.');

      const nextDate = clampString(patch.date ?? existing.date, 24) || existing.date;
      const nextType = patch.advanceType ?? existing.advanceType;
      const nextCustomCategory =
        nextType === 'custom'
          ? clampString(patch.customCategory ?? existing.customCategory, 60)
          : '';
      const nextAmount = Math.max(1, Number(patch.amount ?? existing.amount) || 1);
      const nextPaymentMode = patch.paymentMode ?? existing.paymentMode;
      const nextPaymentApp = clampString(patch.paymentApp ?? existing.paymentApp, 40);
      const nextTxnId = clampString(patch.transactionId ?? existing.transactionId, 100);
      const nextUpiId = clampString(patch.upiId ?? existing.upiId, 120);
      const nextNotes = clampString(patch.notes ?? existing.notes, 300);
      const nextSundayRun =
        nextType === 'weekly_food' && (existing.isSundayRun || isSundayDate(nextDate));
      const nowIso = new Date().toISOString();

      const updated: AdvanceEntry = {
        ...existing,
        date: nextDate,
        advanceType: nextType,
        customCategory: nextCustomCategory,
        amount: nextAmount,
        paymentMode: nextPaymentMode,
        paymentApp: nextPaymentApp,
        transactionId: nextTxnId,
        upiId: nextUpiId,
        notes: nextNotes,
        isSundayRun: nextSundayRun,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'advances', advanceId), {
            date: nextDate,
            advanceType: nextType,
            customCategory: nextCustomCategory,
            amount: nextAmount,
            paymentMode: nextPaymentMode,
            paymentApp: nextPaymentApp,
            transactionId: nextTxnId,
            upiId: nextUpiId,
            notes: nextNotes,
            isSundayRun: nextSundayRun,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `advances/${advanceId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        advances: prev.advances.map((a) => (a.id === advanceId ? updated : a)),
      }));
    },
    [cloudConnected, session, workspace.advances, handleCloudMutationError]
  );

  const deleteAdvance = useCallback(
    async (advanceId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete advance entries.');
      }
      const existing = workspace.advances.find((a) => a.id === advanceId);
      const nowIso = new Date().toISOString();
      const auditId = sanitizeId(`pdel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const actorName =
        session?.displayName || user?.displayName || user?.email || 'AVY INFRA Admin';
      const auditLog = existing
        ? buildPaymentDeletionAuditLog({
            id: auditId,
            ownerId: ownerUid,
            recordType: 'advance',
            recordId: existing.id,
            employeeId: existing.employeeId,
            empCode: existing.empCode,
            employeeName: existing.employeeName,
            entryDate: existing.date,
            amount: existing.amount,
            paymentMode: existing.paymentMode,
            categoryLabel: getAdvanceCategoryLabel(existing),
            entrySummary: [
              existing.projectName ? `${existing.projectName}${existing.towerName ? ` / ${existing.towerName}` : ''}` : '',
              existing.transactionId ? `Txn ${existing.transactionId}` : '',
              existing.notes || '',
            ]
              .filter(Boolean)
              .join(' · ') || 'Advance entry deleted by Admin',
            deletedByName: actorName,
            deletedByRole: 'admin',
            deletedByEmail: user?.email || '',
            nowIso,
          })
        : null;

      if (cloudConnected) {
        try {
          if (auditLog) {
            const batch = writeBatch(db);
            batch.delete(doc(db, 'advances', advanceId));
            batch.set(doc(db, 'payment_deletion_logs', auditLog.id), {
              ownerId: ownerUid,
              recordType: auditLog.recordType,
              recordId: auditLog.recordId,
              employeeId: auditLog.employeeId,
              empCode: auditLog.empCode,
              employeeName: auditLog.employeeName,
              entryDate: auditLog.entryDate,
              amount: auditLog.amount,
              paymentMode: auditLog.paymentMode || '',
              categoryLabel: auditLog.categoryLabel,
              entrySummary: auditLog.entrySummary,
              deletedAt: auditLog.deletedAt,
              deletedDate: auditLog.deletedDate,
              deletedByName: auditLog.deletedByName,
              deletedByRole: auditLog.deletedByRole,
              deletedByEmail: auditLog.deletedByEmail || '',
              ...tsCreate(),
            });
            await batch.commit();
          } else {
            await deleteDoc(doc(db, 'advances', advanceId));
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `advances/${advanceId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        advances: prev.advances.filter((a) => a.id !== advanceId),
        paymentDeletionLogs: auditLog
          ? [auditLog, ...(prev.paymentDeletionLogs || [])]
          : prev.paymentDeletionLogs || [],
      }));
    },
    [cloudConnected, ownerUid, session, user, workspace.advances, handleCloudMutationError]
  );

  const deleteSettlement = useCallback(
    async (settlementId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete salary settlements.');
      }
      const existing = workspace.settlements.find((s) => s.id === settlementId);
      const nowIso = new Date().toISOString();
      const auditId = sanitizeId(`pdel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const actorName =
        session?.displayName || user?.displayName || user?.email || 'AVY INFRA Admin';
      const auditLog = existing
        ? buildPaymentDeletionAuditLog({
            id: auditId,
            ownerId: ownerUid,
            recordType: 'settlement',
            recordId: existing.id,
            employeeId: existing.employeeId,
            empCode: existing.empCode,
            employeeName: existing.employeeName,
            entryDate: existing.settledDate,
            amount: existing.netPaid,
            paymentMode: existing.paymentMode,
            categoryLabel: 'Salary Settlement',
            entrySummary: [
              `Period ${existing.periodStart} to ${existing.periodEnd}`,
              `Gross ₹${existing.grossWages} + OT ₹${existing.overtimePay}`,
              existing.transactionId ? `Txn ${existing.transactionId}` : '',
              existing.notes || '',
            ]
              .filter(Boolean)
              .join(' · '),
            deletedByName: actorName,
            deletedByRole: 'admin',
            deletedByEmail: user?.email || '',
            nowIso,
          })
        : null;

      if (cloudConnected) {
        try {
          if (auditLog) {
            const batch = writeBatch(db);
            batch.delete(doc(db, 'settlements', settlementId));
            batch.set(doc(db, 'payment_deletion_logs', auditLog.id), {
              ownerId: ownerUid,
              recordType: auditLog.recordType,
              recordId: auditLog.recordId,
              employeeId: auditLog.employeeId,
              empCode: auditLog.empCode,
              employeeName: auditLog.employeeName,
              entryDate: auditLog.entryDate,
              amount: auditLog.amount,
              paymentMode: auditLog.paymentMode || '',
              categoryLabel: auditLog.categoryLabel,
              entrySummary: auditLog.entrySummary,
              deletedAt: auditLog.deletedAt,
              deletedDate: auditLog.deletedDate,
              deletedByName: auditLog.deletedByName,
              deletedByRole: auditLog.deletedByRole,
              deletedByEmail: auditLog.deletedByEmail || '',
              ...tsCreate(),
            });
            await batch.commit();
          } else {
            await deleteDoc(doc(db, 'settlements', settlementId));
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `settlements/${settlementId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        settlements: prev.settlements.filter((s) => s.id !== settlementId),
        paymentDeletionLogs: auditLog
          ? [auditLog, ...(prev.paymentDeletionLogs || [])]
          : prev.paymentDeletionLogs || [],
      }));
    },
    [cloudConnected, ownerUid, session, user, workspace.settlements, handleCloudMutationError]
  );

  const addDailySiteLog = useCallback(
    async (input: {
      date: string;
      projectId: string;
      towerId: string;
      notes: string;
      photoDataUrl?: string;
    }): Promise<DailySiteLog> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const proj = workspace.projects.find((p) => p.id === input.projectId);
      const twr = workspace.towers.find((t) => t.id === input.towerId);
      if (!proj || !twr) {
        throw new Error('Please select a valid project and tower for this daily site log.');
      }
      if (session?.role === 'supervisor' && !canAccessTower(session, twr.id)) {
        throw new Error('Supervisors can only post daily site logs for their assigned tower.');
      }
      const cleanNotes = clampString(input.notes, 600);
      if (!cleanNotes) {
        throw new Error('Please enter a short site progress note.');
      }
      const cleanPhoto =
        input.photoDataUrl && input.photoDataUrl.startsWith('data:image/')
          ? input.photoDataUrl.slice(0, 240000)
          : '';

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`slog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const logEntry: DailySiteLog = {
        id,
        ownerId: ownerUid,
        date: clampString(input.date || getTodayIso(), 24),
        projectId: proj.id,
        projectName: clampString(proj.name, 120),
        towerId: twr.id,
        towerName: clampString(twr.name, 80),
        notes: cleanNotes,
        ...(cleanPhoto ? { photoDataUrl: cleanPhoto } : {}),
        loggedByRole: session?.role === 'supervisor' ? 'supervisor' : 'admin',
        loggedByName: clampString(session?.displayName || 'AVY INFRA Admin', 100),
        ...(session?.employeeId ? { loggedByEmployeeId: session.employeeId } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'site_logs', id), {
            ownerId: ownerUid,
            date: logEntry.date,
            projectId: logEntry.projectId,
            projectName: logEntry.projectName,
            towerId: logEntry.towerId,
            towerName: logEntry.towerName,
            notes: logEntry.notes,
            ...(cleanPhoto ? { photoDataUrl: cleanPhoto } : {}),
            loggedByRole: logEntry.loggedByRole,
            loggedByName: logEntry.loggedByName,
            ...(logEntry.loggedByEmployeeId
              ? { loggedByEmployeeId: logEntry.loggedByEmployeeId }
              : {}),
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `site_logs/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        dailySiteLogs: [logEntry, ...(prev.dailySiteLogs || [])],
      }));

      return logEntry;
    },
    [ownerUid, cloudConnected, workspace.projects, workspace.towers, session, handleCloudMutationError]
  );

  const deleteDailySiteLog = useCallback(
    async (logId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete daily site logs.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'site_logs', logId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `site_logs/${logId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        dailySiteLogs: (prev.dailySiteLogs || []).filter((l) => l.id !== logId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  // --- Quotations, Invoices & GST Tax Invoices ---
  const addBillingDocument = useCallback(
    async (input: {
      docType: BillingDocType;
      docNumber?: string;
      issueDate: string;
      dueDate?: string;
      projectId?: string;
      towerId?: string;
      clientName: string;
      clientPhone?: string;
      clientEmail?: string;
      clientAddress?: string;
      clientGstin?: string;
      placeOfSupply?: string;
      taxMode: BillingTaxMode;
      items: Array<{
        id: string;
        description: string;
        hsnSac?: string;
        unit?: string;
        quantity: number;
        rate: number;
        gstRate: number;
      }>;
      amountPaid?: number;
      status?: BillingDocStatus;
      notes?: string;
      terms?: string;
      useCustomLetterhead?: boolean;
      hideDefaultHeader?: boolean;
      letterheadBgDataUrl?: string;
      letterheadBgOpacity?: number;
    }): Promise<BillingDocument> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const cleanClient = clampString(input.clientName, 140);
      if (!cleanClient) {
        throw new Error('Please enter Client / Builder name.');
      }
      const validRawItems = (input.items || []).filter((it) => (it.description || '').trim().length > 0);
      if (validRawItems.length === 0) {
        throw new Error('Please add at least one work line item.');
      }

      const proj = input.projectId ? workspace.projects.find((p) => p.id === input.projectId) : undefined;
      const twr = input.towerId ? workspace.towers.find((t) => t.id === input.towerId) : undefined;
      const issueDate = clampString(input.issueDate || getTodayIso(), 24);
      const docNumber =
        clampString(input.docNumber, 48) ||
        generateNextBillingNumber(input.docType, workspace.billingDocuments || [], issueDate);
      const totals = computeBillingTotals(validRawItems.slice(0, 50), input.taxMode);
      const status: BillingDocStatus = input.status || 'issued';
      const amountPaid =
        status === 'paid'
          ? totals.grandTotal
          : Math.max(0, Math.min(totals.grandTotal, Number(input.amountPaid) || 0));

      const useCustomLetterhead = Boolean(input.useCustomLetterhead);
      const hideDefaultHeader = Boolean(input.hideDefaultHeader);
      const cleanLetterheadBg = (input.letterheadBgDataUrl || '').slice(0, 240000);
      const cleanLetterheadOpacity =
        typeof input.letterheadBgOpacity === 'number' && Number.isFinite(input.letterheadBgOpacity)
          ? Math.max(0, Math.min(1, input.letterheadBgOpacity))
          : 0.14;

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`bill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const docRecord: BillingDocument = {
        id,
        ownerId: ownerUid,
        docType: input.docType,
        docNumber,
        issueDate,
        dueDate: clampString(input.dueDate, 24),
        projectId: proj?.id || '',
        projectName: proj ? clampString(proj.name, 120) : '',
        towerId: twr?.id || '',
        towerName: twr ? clampString(twr.name, 80) : '',
        clientName: cleanClient,
        clientPhone: clampString(input.clientPhone, 24),
        clientEmail: clampString(input.clientEmail, 120),
        clientAddress: clampString(input.clientAddress, 300),
        clientGstin: clampString(input.clientGstin, 32).toUpperCase(),
        placeOfSupply: clampString(input.placeOfSupply, 80),
        taxMode: input.taxMode,
        items: totals.items,
        subtotal: totals.subtotal,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        roundOff: totals.roundOff,
        grandTotal: totals.grandTotal,
        amountPaid,
        status,
        notes: clampString(input.notes, 500),
        terms: clampString(input.terms ?? DEFAULT_BILLING_TERMS, 800),
        whatsappShared: false,
        useCustomLetterhead,
        hideDefaultHeader,
        letterheadBgDataUrl: cleanLetterheadBg,
        letterheadBgOpacity: cleanLetterheadOpacity,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'billing_docs', id), {
            ownerId: ownerUid,
            docType: docRecord.docType,
            docNumber: docRecord.docNumber,
            issueDate: docRecord.issueDate,
            dueDate: docRecord.dueDate || '',
            projectId: docRecord.projectId || '',
            projectName: docRecord.projectName || '',
            towerId: docRecord.towerId || '',
            towerName: docRecord.towerName || '',
            clientName: docRecord.clientName,
            clientPhone: docRecord.clientPhone || '',
            clientEmail: docRecord.clientEmail || '',
            clientAddress: docRecord.clientAddress || '',
            clientGstin: docRecord.clientGstin || '',
            placeOfSupply: docRecord.placeOfSupply || '',
            taxMode: docRecord.taxMode,
            items: stripUndefinedDeep(docRecord.items),
            subtotal: docRecord.subtotal,
            cgstTotal: docRecord.cgstTotal,
            sgstTotal: docRecord.sgstTotal,
            igstTotal: docRecord.igstTotal,
            roundOff: docRecord.roundOff,
            grandTotal: docRecord.grandTotal,
            amountPaid: docRecord.amountPaid,
            status: docRecord.status,
            notes: docRecord.notes || '',
            terms: docRecord.terms || '',
            whatsappShared: docRecord.whatsappShared,
            useCustomLetterhead,
            hideDefaultHeader,
            letterheadBgDataUrl: cleanLetterheadBg,
            letterheadBgOpacity: cleanLetterheadOpacity,
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `billing_docs/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        billingDocuments: [docRecord, ...(prev.billingDocuments || [])],
      }));
      return docRecord;
    },
    [
      ownerUid,
      cloudConnected,
      workspace.projects,
      workspace.towers,
      workspace.billingDocuments,
      session,
      handleCloudMutationError,
    ]
  );

  const updateBillingDocument = useCallback(
    async (
      docId: string,
      patch: Partial<{
        docType: BillingDocType;
        docNumber: string;
        issueDate: string;
        dueDate: string;
        projectId: string;
        towerId: string;
        clientName: string;
        clientPhone: string;
        clientEmail: string;
        clientAddress: string;
        clientGstin: string;
        placeOfSupply: string;
        taxMode: BillingTaxMode;
        items: Array<{
          id: string;
          description: string;
          hsnSac?: string;
          unit?: string;
          quantity: number;
          rate: number;
          gstRate: number;
        }>;
        amountPaid: number;
        status: BillingDocStatus;
        notes: string;
        terms: string;
        whatsappShared: boolean;
        useCustomLetterhead: boolean;
        hideDefaultHeader: boolean;
        letterheadBgDataUrl: string;
        letterheadBgOpacity: number;
      }>
    ): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const existing = (workspace.billingDocuments || []).find((d) => d.id === docId);
      if (!existing) return;

      const nextDocType = patch.docType ?? existing.docType;
      const nextTaxMode = patch.taxMode ?? existing.taxMode;
      const nextItemsSource = patch.items ?? existing.items;
      const validRawItems = nextItemsSource.filter((it) => (it.description || '').trim().length > 0);
      const totals = computeBillingTotals(
        (validRawItems.length > 0 ? validRawItems : existing.items).slice(0, 50),
        nextTaxMode
      );

      const projId = patch.projectId !== undefined ? patch.projectId : existing.projectId || '';
      const proj = projId ? workspace.projects.find((p) => p.id === projId) : undefined;
      const twrId = patch.towerId !== undefined ? patch.towerId : existing.towerId || '';
      const twr = twrId ? workspace.towers.find((t) => t.id === twrId) : undefined;

      const nextStatus = patch.status ?? existing.status;
      const rawPaid = patch.amountPaid !== undefined ? patch.amountPaid : existing.amountPaid;
      const nextAmountPaid =
        nextStatus === 'paid'
          ? totals.grandTotal
          : Math.max(0, Math.min(totals.grandTotal, Number(rawPaid) || 0));

      const nextUseCustomLetterhead =
        patch.useCustomLetterhead !== undefined
          ? patch.useCustomLetterhead
          : Boolean(existing.useCustomLetterhead);
      const nextHideDefaultHeader =
        patch.hideDefaultHeader !== undefined
          ? patch.hideDefaultHeader
          : Boolean(existing.hideDefaultHeader);
      const nextLetterheadBg =
        patch.letterheadBgDataUrl !== undefined
          ? patch.letterheadBgDataUrl.slice(0, 240000)
          : (existing.letterheadBgDataUrl || '').slice(0, 240000);
      const rawOpacity =
        patch.letterheadBgOpacity !== undefined
          ? patch.letterheadBgOpacity
          : existing.letterheadBgOpacity;
      const nextLetterheadOpacity =
        typeof rawOpacity === 'number' && Number.isFinite(rawOpacity)
          ? Math.max(0, Math.min(1, rawOpacity))
          : 0.14;

      const nowIso = new Date().toISOString();
      const updatedDoc: BillingDocument = {
        ...existing,
        docType: nextDocType,
        docNumber: clampString(patch.docNumber ?? existing.docNumber, 48) || existing.docNumber,
        issueDate: clampString(patch.issueDate ?? existing.issueDate, 24) || existing.issueDate,
        dueDate: clampString(patch.dueDate ?? existing.dueDate, 24),
        projectId: proj?.id || '',
        projectName: proj ? clampString(proj.name, 120) : '',
        towerId: twr?.id || '',
        towerName: twr ? clampString(twr.name, 80) : '',
        clientName: clampString(patch.clientName ?? existing.clientName, 140) || existing.clientName,
        clientPhone: clampString(patch.clientPhone ?? existing.clientPhone, 24),
        clientEmail: clampString(patch.clientEmail ?? existing.clientEmail, 120),
        clientAddress: clampString(patch.clientAddress ?? existing.clientAddress, 300),
        clientGstin: clampString(patch.clientGstin ?? existing.clientGstin, 32).toUpperCase(),
        placeOfSupply: clampString(patch.placeOfSupply ?? existing.placeOfSupply, 80),
        taxMode: nextTaxMode,
        items: totals.items,
        subtotal: totals.subtotal,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        roundOff: totals.roundOff,
        grandTotal: totals.grandTotal,
        amountPaid: nextAmountPaid,
        status: nextStatus,
        notes: clampString(patch.notes ?? existing.notes, 500),
        terms: clampString(patch.terms ?? existing.terms, 800),
        whatsappShared: patch.whatsappShared ?? existing.whatsappShared,
        useCustomLetterhead: nextUseCustomLetterhead,
        hideDefaultHeader: nextHideDefaultHeader,
        letterheadBgDataUrl: nextLetterheadBg,
        letterheadBgOpacity: nextLetterheadOpacity,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'billing_docs', docId), {
            docType: updatedDoc.docType,
            docNumber: updatedDoc.docNumber,
            issueDate: updatedDoc.issueDate,
            dueDate: updatedDoc.dueDate || '',
            projectId: updatedDoc.projectId || '',
            projectName: updatedDoc.projectName || '',
            towerId: updatedDoc.towerId || '',
            towerName: updatedDoc.towerName || '',
            clientName: updatedDoc.clientName,
            clientPhone: updatedDoc.clientPhone || '',
            clientEmail: updatedDoc.clientEmail || '',
            clientAddress: updatedDoc.clientAddress || '',
            clientGstin: updatedDoc.clientGstin || '',
            placeOfSupply: updatedDoc.placeOfSupply || '',
            taxMode: updatedDoc.taxMode,
            items: stripUndefinedDeep(updatedDoc.items),
            subtotal: updatedDoc.subtotal,
            cgstTotal: updatedDoc.cgstTotal,
            sgstTotal: updatedDoc.sgstTotal,
            igstTotal: updatedDoc.igstTotal,
            roundOff: updatedDoc.roundOff,
            grandTotal: updatedDoc.grandTotal,
            amountPaid: updatedDoc.amountPaid,
            status: updatedDoc.status,
            notes: updatedDoc.notes || '',
            terms: updatedDoc.terms || '',
            whatsappShared: updatedDoc.whatsappShared,
            useCustomLetterhead: nextUseCustomLetterhead,
            hideDefaultHeader: nextHideDefaultHeader,
            letterheadBgDataUrl: nextLetterheadBg,
            letterheadBgOpacity: nextLetterheadOpacity,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `billing_docs/${docId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        billingDocuments: (prev.billingDocuments || []).map((d) =>
          d.id === docId ? updatedDoc : d
        ),
      }));
    },
    [
      cloudConnected,
      workspace.billingDocuments,
      workspace.projects,
      workspace.towers,
      session,
      handleCloudMutationError,
    ]
  );

  const convertBillingDocument = useCallback(
    async (sourceDocId: string, targetType: BillingDocType): Promise<BillingDocument> => {
      const source = (workspace.billingDocuments || []).find((d) => d.id === sourceDocId);
      if (!source) {
        throw new Error('Source billing document not found.');
      }
      const today = getTodayIso();
      return addBillingDocument({
        docType: targetType,
        docNumber: generateNextBillingNumber(targetType, workspace.billingDocuments || [], today),
        issueDate: today,
        dueDate: source.dueDate,
        projectId: source.projectId,
        towerId: source.towerId,
        clientName: source.clientName,
        clientPhone: source.clientPhone,
        clientEmail: source.clientEmail,
        clientAddress: source.clientAddress,
        clientGstin: source.clientGstin,
        placeOfSupply: source.placeOfSupply,
        taxMode: source.taxMode,
        items: source.items.map((it, idx) => ({
          id: `li_${Date.now()}_${idx}`,
          description: it.description,
          hsnSac: it.hsnSac,
          unit: it.unit,
          quantity: it.quantity,
          rate: it.rate,
          gstRate: it.gstRate,
        })),
        amountPaid: 0,
        status: 'issued',
        notes: `Converted from ${source.docNumber}. ${source.notes || ''}`.trim(),
        terms: source.terms,
        useCustomLetterhead: source.useCustomLetterhead,
        hideDefaultHeader: source.hideDefaultHeader,
        letterheadBgDataUrl: source.letterheadBgDataUrl,
        letterheadBgOpacity: source.letterheadBgOpacity,
      });
    },
    [workspace.billingDocuments, addBillingDocument]
  );

  const deleteBillingDocument = useCallback(
    async (docId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete quotations or invoices.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'billing_docs', docId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `billing_docs/${docId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        billingDocuments: (prev.billingDocuments || []).filter((d) => d.id !== docId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  // --- Documents Drive & Smart Document Storage ---
  const saveCompanyDocument = useCallback(
    async (input: {
      id?: string;
      source: CompanyDocumentSource;
      docCategory: CompanyDocumentCategory;
      fileFormat: CompanyDocumentFormat;
      title: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      approvalStatus?: CompanyDocumentApprovalStatus;
      approvedByName?: string;
      employeeId?: string;
      empCode?: string;
      employeeName?: string;
      refNumber?: string;
      issueDate: string;
      recipient?: string;
      subject?: string;
      bodyHtml?: string;
      plainTextSummary?: string;
      deckJson?: string;
      dataUrl?: string;
    }): Promise<CompanyDocument> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const nowIso = new Date().toISOString();
      const existing = input.id
        ? (workspace.companyDocuments || []).find((d) => d.id === input.id)
        : undefined;

      const emp = input.employeeId
        ? workspace.employees.find((e) => e.id === input.employeeId)
        : undefined;

      const approvalStatus: CompanyDocumentApprovalStatus =
        input.approvalStatus || existing?.approvalStatus || 'draft';

      const approverName =
        approvalStatus === 'approved'
          ? clampString(
              input.approvedByName ||
                existing?.approvedByName ||
                session?.displayName ||
                workspace.companyProfile?.signatoryName ||
                'Admin',
              100
            )
          : '';
      const approvedAt =
        approvalStatus === 'approved'
          ? clampString(existing?.approvedAt || nowIso, 40)
          : '';

      const id = existing
        ? existing.id
        : sanitizeId(`cdoc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

      const record: CompanyDocument = {
        id,
        ownerId: ownerUid,
        source: input.source,
        docCategory: input.docCategory,
        fileFormat: input.fileFormat,
        title: clampString(input.title, 160) || 'Company Document',
        fileName: clampString(input.fileName, 180) || 'document.doc',
        mimeType: clampString(input.mimeType, 120) || 'application/msword',
        sizeBytes: Math.max(1, Math.min(600000, Math.round(Number(input.sizeBytes) || 1024))),
        approvalStatus,
        approvedByName: approverName,
        approvedAt,
        employeeId: emp?.id || clampString(input.employeeId, 128),
        empCode: emp?.empCode || clampString(input.empCode, 32),
        employeeName: emp?.fullName || clampString(input.employeeName, 100),
        refNumber: clampString(input.refNumber, 80),
        issueDate: clampString(input.issueDate || getTodayIso(), 24) || getTodayIso(),
        recipient: clampString(input.recipient, 400),
        subject: clampString(input.subject, 240),
        bodyHtml: (input.bodyHtml || '').slice(0, 120000),
        plainTextSummary: (input.plainTextSummary || '').slice(0, 20000),
        deckJson: (input.deckJson || '').slice(0, 150000),
        dataUrl: (input.dataUrl || '').slice(0, 750000),
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      const firestorePayload = stripUndefinedDeep({
        source: record.source,
        docCategory: record.docCategory,
        fileFormat: record.fileFormat,
        title: record.title,
        fileName: record.fileName,
        mimeType: record.mimeType,
        sizeBytes: record.sizeBytes,
        approvalStatus: record.approvalStatus,
        approvedByName: record.approvedByName || '',
        approvedAt: record.approvedAt || '',
        employeeId: record.employeeId || '',
        empCode: record.empCode || '',
        employeeName: record.employeeName || '',
        refNumber: record.refNumber || '',
        issueDate: record.issueDate,
        recipient: record.recipient || '',
        subject: record.subject || '',
        bodyHtml: record.bodyHtml || '',
        plainTextSummary: record.plainTextSummary || '',
        deckJson: record.deckJson || '',
        dataUrl: record.dataUrl || '',
      });

      if (cloudConnected) {
        try {
          if (existing) {
            await updateDoc(doc(db, 'company_documents', id), {
              ...firestorePayload,
              ...tsUpdate(),
            });
          } else {
            await setDoc(doc(db, 'company_documents', id), {
              ownerId: ownerUid,
              ...firestorePayload,
              ...tsCreate(),
            });
          }
        } catch (err) {
          handleCloudMutationError(
            err,
            existing ? OperationType.UPDATE : OperationType.CREATE,
            `company_documents/${id}`
          );
        }
      }
      setWorkspace((prev) => {
        const current = prev.companyDocuments || [];
        const next = existing
          ? current.map((d) => (d.id === id ? record : d))
          : [record, ...current];
        return {
          ...prev,
          companyDocuments: next,
        };
      });

      return record;
    },
    [
      ownerUid,
      cloudConnected,
      session,
      workspace.companyDocuments,
      workspace.employees,
      workspace.companyProfile,
      handleCloudMutationError,
    ]
  );

  const approveCompanyDocument = useCallback(
    async (docId: string, approvedByName?: string): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      const existing = (workspace.companyDocuments || []).find((d) => d.id === docId);
      if (!existing) return;
      const nowIso = new Date().toISOString();
      const approver = clampString(
        approvedByName ||
          session?.displayName ||
          workspace.companyProfile?.signatoryName ||
          'Admin',
        100
      );

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'company_documents', docId), {
            approvalStatus: 'approved',
            approvedByName: approver,
            approvedAt: nowIso,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `company_documents/${docId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        companyDocuments: (prev.companyDocuments || []).map((d) =>
          d.id === docId
            ? {
                ...d,
                approvalStatus: 'approved',
                approvedByName: approver,
                approvedAt: nowIso,
                updatedAt: nowIso,
              }
            : d
        ),
      }));
    },
    [
      cloudConnected,
      session,
      workspace.companyDocuments,
      workspace.companyProfile,
      handleCloudMutationError,
    ]
  );

  const deleteCompanyDocument = useCallback(
    async (docId: string): Promise<void> => {
      if (session?.role === 'employee') {
        throw new Error('Employee login is read-only.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'company_documents', docId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `company_documents/${docId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        companyDocuments: (prev.companyDocuments || []).filter((d) => d.id !== docId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const sendTeamMessage = useCallback(
    async (input: {
      threadId: string;
      channelType: TeamMessageChannelType;
      body: string;
      projectId?: string;
      towerId?: string;
      towerName?: string;
      recipientId?: string;
      recipientName?: string;
      recipientRole?: TeamMessageActorRole;
      attachmentName?: string;
      attachmentMimeType?: string;
      attachmentDataUrl?: string;
    }): Promise<TeamMessage> => {
      if (!session) throw new Error('Login required to send messages.');
      const cleanAttName = clampString(input.attachmentName, 180);
      const cleanAttMime = clampString(input.attachmentMimeType, 120);
      const cleanAttData =
        input.attachmentDataUrl && input.attachmentDataUrl.startsWith('data:')
          ? input.attachmentDataUrl.slice(0, 340000)
          : '';
      const rawBody = clampString(input.body, 1200);
      const cleanBody =
        rawBody || (cleanAttData ? clampString(`Attachment: ${cleanAttName || 'File'}`, 1200) : '');
      if (!cleanBody) throw new Error('Message text or attachment is required.');

      const senderId =
        session.role === 'admin' ? ADMIN_ACTOR_ID : session.employeeId || ADMIN_ACTOR_ID;
      const senderName = clampString(
        session.role === 'admin'
          ? workspace.companyProfile?.signatoryName || session.displayName || 'AVY INFRA Admin'
          : session.displayName,
        100
      );
      const senderRole: TeamMessageActorRole = session.role;
      const nowIso = new Date().toISOString();
      const id = sanitizeId(`tmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

      const msg: TeamMessage = {
        id,
        ownerId: ownerUid,
        threadId: clampString(input.threadId, 160),
        channelType: input.channelType,
        ...(input.projectId ? { projectId: clampString(input.projectId, 128) } : {}),
        ...(input.towerId ? { towerId: clampString(input.towerId, 128) } : {}),
        ...(input.towerName ? { towerName: clampString(input.towerName, 80) } : {}),
        senderId,
        senderName,
        senderRole,
        ...(input.recipientId ? { recipientId: clampString(input.recipientId, 128) } : {}),
        ...(input.recipientName ? { recipientName: clampString(input.recipientName, 100) } : {}),
        ...(input.recipientRole ? { recipientRole: input.recipientRole } : {}),
        body: cleanBody,
        ...(cleanAttData
          ? {
              attachmentName: cleanAttName || 'attachment',
              attachmentMimeType: cleanAttMime || 'application/octet-stream',
              attachmentDataUrl: cleanAttData,
            }
          : {}),
        readByIds: [senderId],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'team_messages', id), {
            ownerId: ownerUid,
            threadId: msg.threadId,
            channelType: msg.channelType,
            ...(msg.projectId ? { projectId: msg.projectId } : {}),
            ...(msg.towerId ? { towerId: msg.towerId } : {}),
            ...(msg.towerName ? { towerName: msg.towerName } : {}),
            senderId: msg.senderId,
            senderName: msg.senderName,
            senderRole: msg.senderRole,
            ...(msg.recipientId ? { recipientId: msg.recipientId } : {}),
            ...(msg.recipientName ? { recipientName: msg.recipientName } : {}),
            ...(msg.recipientRole ? { recipientRole: msg.recipientRole } : {}),
            body: msg.body,
            ...(msg.attachmentDataUrl
              ? {
                  attachmentName: msg.attachmentName || 'attachment',
                  attachmentMimeType: msg.attachmentMimeType || 'application/octet-stream',
                  attachmentDataUrl: msg.attachmentDataUrl,
                }
              : {}),
            readByIds: msg.readByIds,
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `team_messages/${id}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        teamMessages: (prev.teamMessages || []).some((m) => m.id === msg.id)
          ? prev.teamMessages || []
          : [...(prev.teamMessages || []), msg],
      }));

      return msg;
    },
    [cloudConnected, ownerUid, session, workspace.companyProfile, handleCloudMutationError]
  );

  const markTeamThreadRead = useCallback(
    async (threadId: string): Promise<void> => {
      if (!session) return;
      const actorId =
        session.role === 'admin' ? ADMIN_ACTOR_ID : session.employeeId || ADMIN_ACTOR_ID;
      const unread = (workspace.teamMessages || []).filter(
        (m) =>
          m.threadId === threadId &&
          m.senderId !== actorId &&
          !(m.readByIds || []).includes(actorId)
      );
      if (unread.length === 0) return;

      const nowIso = new Date().toISOString();
      if (cloudConnected) {
        try {
          const batch = writeBatch(db);
          for (const msg of unread.slice(0, 200)) {
            const nextRead = Array.from(new Set([...(msg.readByIds || []), actorId])).slice(0, 200);
            batch.update(doc(db, 'team_messages', msg.id), {
              readByIds: nextRead,
              ...tsUpdate(),
            });
          }
          await batch.commit();
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, 'team_messages');
        }
      }
      const unreadIds = new Set(unread.map((m) => m.id));
      setWorkspace((prev) => ({
        ...prev,
        teamMessages: (prev.teamMessages || []).map((m) =>
          unreadIds.has(m.id)
            ? {
                ...m,
                readByIds: Array.from(new Set([...(m.readByIds || []), actorId])).slice(0, 200),
                updatedAt: nowIso,
              }
            : m
        ),
      }));
    },
    [cloudConnected, session, workspace.teamMessages, handleCloudMutationError]
  );

  const savePhotoInspectionReport = useCallback<StoreContextValue['savePhotoInspectionReport']>(
    async (input) => {
      if (session?.role === 'employee') {
        throw new Error('Employee login cannot create or edit inspection photo reports.');
      }
      const proj = workspace.projects.find((p) => p.id === input.projectId);
      const twr = workspace.towers.find((t) => t.id === input.towerId);
      if (!proj || !twr) {
        throw new Error('Please select a valid project and tower for this photo report.');
      }
      if (session?.role === 'supervisor' && !canAccessTower(session, twr.id)) {
        throw new Error('Supervisors can only submit photo reports for their assigned tower.');
      }
      if (!input.items || input.items.length === 0) {
        throw new Error('Add at least one annotated photo to save this report.');
      }

      const nowIso = new Date().toISOString();
      const existingReport = input.reportId
        ? (workspace.photoReports || []).find((r) => r.id === input.reportId)
        : undefined;
      const reportId =
        existingReport?.id ||
        sanitizeId(`phrep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

      const cleanReport: PhotoInspectionReport = {
        id: reportId,
        ownerId: ownerUid,
        reportType: input.reportType === 'curing' ? 'curing' : 'issue',
        projectId: proj.id,
        projectName: clampString(proj.name, 120) || 'Project',
        towerId: twr.id,
        towerName: clampString(twr.name, 80) || 'Tower',
        floorLabel: clampString(input.floorLabel.trim() || 'Ground Floor', 60),
        flatNumber: clampString(input.flatNumber.trim() || 'Common', 32),
        areaName: clampString(input.areaName.trim() || 'Bathroom Flooring', 80),
        activityName: clampString(
          input.activityName.trim() ||
            (input.reportType === 'curing' ? 'Flooring Curing' : 'Tile & Level Inspection'),
          100
        ),
        reportDate: clampString(input.reportDate || getTodayIso(), 24),
        reportedAt: clampString(input.reportedAt || nowIso, 40),
        reportedByName: clampString(
          session?.displayName || user?.displayName || 'AVY INFRA Admin',
          100
        ),
        reportedByRole:
          session?.role === 'supervisor' || session?.role === 'qc' ? session.role : 'admin',
        summaryNotes: clampString(input.summaryNotes || '', 600),
        status: input.status,
        priority: input.priority,
        photoCount: Math.min(50, input.items.length),
        createdAt: existingReport?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      const existingItems = (workspace.photoReportItems || []).filter(
        (i) => i.reportId === reportId
      );
      const existingItemMap = new Map<string, PhotoReportItem>(
        existingItems.map((item) => [item.id, item])
      );

      const nextItems: PhotoReportItem[] = input.items.slice(0, 50).map((it, idx) => {
        const matchedExisting = it.id ? existingItemMap.get(it.id) : undefined;
        const itemId =
          matchedExisting?.id ||
          sanitizeId(`phitm_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`);
        return {
          id: itemId,
          ownerId: ownerUid,
          reportId,
          sortOrder: idx,
          caption: clampString(it.caption || '', 200),
          originalPhotoDataUrl: (
            matchedExisting?.originalPhotoDataUrl ||
            it.originalPhotoDataUrl ||
            ''
          ).slice(0, 395000),
          annotatedPhotoDataUrl: (it.annotatedPhotoDataUrl || it.originalPhotoDataUrl || '').slice(
            0,
            435000
          ),
          annotationsJson: (it.annotationsJson || '{}').slice(0, 135000),
          markerCount: Math.max(0, Math.min(200, Math.round(Number(it.markerCount) || 0))),
          createdAt: matchedExisting?.createdAt || nowIso,
          updatedAt: nowIso,
        };
      });

      const nextIds = new Set(nextItems.map((i) => i.id));
      const removedItems = existingItems.filter((i) => !nextIds.has(i.id));

      if (cloudConnected) {
        try {
          if (existingReport) {
            await updateDoc(doc(db, 'photo_reports', reportId), {
              reportType: cleanReport.reportType,
              floorLabel: cleanReport.floorLabel,
              flatNumber: cleanReport.flatNumber,
              areaName: cleanReport.areaName,
              activityName: cleanReport.activityName,
              reportDate: cleanReport.reportDate,
              reportedAt: cleanReport.reportedAt,
              reportedByName: cleanReport.reportedByName,
              reportedByRole: cleanReport.reportedByRole,
              summaryNotes: cleanReport.summaryNotes,
              status: cleanReport.status,
              priority: cleanReport.priority,
              photoCount: cleanReport.photoCount,
              ...tsUpdate(),
            });
          } else {
            await setDoc(doc(db, 'photo_reports', reportId), {
              ownerId: ownerUid,
              reportType: cleanReport.reportType,
              projectId: cleanReport.projectId,
              projectName: cleanReport.projectName,
              towerId: cleanReport.towerId,
              towerName: cleanReport.towerName,
              floorLabel: cleanReport.floorLabel,
              flatNumber: cleanReport.flatNumber,
              areaName: cleanReport.areaName,
              activityName: cleanReport.activityName,
              reportDate: cleanReport.reportDate,
              reportedAt: cleanReport.reportedAt,
              reportedByName: cleanReport.reportedByName,
              reportedByRole: cleanReport.reportedByRole,
              summaryNotes: cleanReport.summaryNotes,
              status: cleanReport.status,
              priority: cleanReport.priority,
              photoCount: cleanReport.photoCount,
              ...tsCreate(),
            });
          }

          for (const rem of removedItems) {
            await deleteDoc(doc(db, 'photo_report_items', rem.id));
          }

          for (const item of nextItems) {
            if (existingItemMap.has(item.id)) {
              await updateDoc(doc(db, 'photo_report_items', item.id), {
                sortOrder: item.sortOrder,
                caption: item.caption || '',
                annotatedPhotoDataUrl: item.annotatedPhotoDataUrl,
                annotationsJson: item.annotationsJson,
                markerCount: item.markerCount,
                ...tsUpdate(),
              });
            } else {
              await setDoc(doc(db, 'photo_report_items', item.id), {
                ownerId: ownerUid,
                reportId,
                sortOrder: item.sortOrder,
                caption: item.caption || '',
                originalPhotoDataUrl: item.originalPhotoDataUrl,
                annotatedPhotoDataUrl: item.annotatedPhotoDataUrl,
                annotationsJson: item.annotationsJson,
                markerCount: item.markerCount,
                ...tsCreate(),
              });
            }
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.WRITE, `photo_reports/${reportId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        photoReports: existingReport
          ? (prev.photoReports || []).map((r) => (r.id === reportId ? cleanReport : r))
          : [cleanReport, ...(prev.photoReports || [])],
        photoReportItems: [
          ...(prev.photoReportItems || []).filter((i) => i.reportId !== reportId),
          ...nextItems,
        ],
      }));

      return { report: cleanReport, items: nextItems };
    },
    [
      cloudConnected,
      ownerUid,
      session,
      user,
      workspace.photoReportItems,
      workspace.photoReports,
      workspace.projects,
      workspace.towers,
      handleCloudMutationError,
    ]
  );

  const updatePhotoReportStatus = useCallback<StoreContextValue['updatePhotoReportStatus']>(
    async (reportId, patch) => {
      if (session?.role === 'employee') {
        throw new Error('Employee login cannot update inspection photo reports.');
      }
      const existing = (workspace.photoReports || []).find((r) => r.id === reportId);
      if (!existing) return;
      if (session?.role === 'supervisor' && !canAccessTower(session, existing.towerId)) {
        throw new Error('Supervisors can only update photo reports for their assigned tower.');
      }
      const nowIso = new Date().toISOString();
      const nextStatus = patch.status ?? existing.status;
      const nextPriority = patch.priority ?? existing.priority;
      const nextSummary =
        patch.summaryNotes !== undefined
          ? clampString(patch.summaryNotes, 600)
          : existing.summaryNotes;

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'photo_reports', reportId), {
            status: nextStatus,
            priority: nextPriority,
            summaryNotes: nextSummary,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `photo_reports/${reportId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        photoReports: (prev.photoReports || []).map((r) =>
          r.id === reportId
            ? {
                ...r,
                status: nextStatus,
                priority: nextPriority,
                summaryNotes: nextSummary,
                updatedAt: nowIso,
              }
            : r
        ),
      }));
    },
    [cloudConnected, session, workspace.photoReports, handleCloudMutationError]
  );

  const deletePhotoInspectionReport = useCallback(
    async (reportId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete photo inspection reports.');
      }
      const childItems = (workspace.photoReportItems || []).filter(
        (i) => i.reportId === reportId
      );
      if (cloudConnected) {
        try {
          const batch = writeBatch(db);
          for (const item of childItems) {
            batch.delete(doc(db, 'photo_report_items', item.id));
          }
          batch.delete(doc(db, 'photo_reports', reportId));
          await batch.commit();
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `photo_reports/${reportId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        photoReports: (prev.photoReports || []).filter((r) => r.id !== reportId),
        photoReportItems: (prev.photoReportItems || []).filter((i) => i.reportId !== reportId),
      }));
    },
    [cloudConnected, session, workspace.photoReportItems, handleCloudMutationError]
  );

  const deletePhotoReportItem = useCallback(
    async (reportId: string, itemId: string): Promise<void> => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete photos from saved reports.');
      }
      const existing = (workspace.photoReports || []).find((r) => r.id === reportId);
      const remainingCount = Math.max(
        0,
        (workspace.photoReportItems || []).filter(
          (i) => i.reportId === reportId && i.id !== itemId
        ).length
      );
      const nowIso = new Date().toISOString();

      if (cloudConnected) {
        try {
          const batch = writeBatch(db);
          batch.delete(doc(db, 'photo_report_items', itemId));
          if (existing) {
            batch.update(doc(db, 'photo_reports', reportId), {
              photoCount: remainingCount,
              ...tsUpdate(),
            });
          }
          await batch.commit();
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `photo_report_items/${itemId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        photoReportItems: (prev.photoReportItems || []).filter((i) => i.id !== itemId),
        photoReports: (prev.photoReports || []).map((r) =>
          r.id === reportId ? { ...r, photoCount: remainingCount, updatedAt: nowIso } : r
        ),
      }));
    },
    [
      cloudConnected,
      session,
      workspace.photoReportItems,
      workspace.photoReports,
      handleCloudMutationError,
    ]
  );

  // --- Machinery Stock, Custom Tools, Supervisor Bulk Issues & Crew Allotments ---
  const addCustomToolType = useCallback<StoreContextValue['addCustomToolType']>(
    async (toolName) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can add permanent tools to the Custom Tool Catalog.');
      }
      const clean = clampString(toolName, 80);
      if (!clean) throw new Error('Enter a valid custom tool name.');
      const current = Array.isArray(workspace.companyProfile?.customToolCatalog)
        ? workspace.companyProfile.customToolCatalog
        : DEFAULT_CUSTOM_TOOLS;
      const exists = current.some((t) => t.trim().toLowerCase() === clean.toLowerCase());
      const nextCatalog = exists ? current : [...current, clean].slice(0, 40);
      await updateCompanyProfile({ customToolCatalog: nextCatalog });
      return nextCatalog;
    },
    [session, workspace.companyProfile?.customToolCatalog, updateCompanyProfile]
  );

  const removeCustomToolType = useCallback<StoreContextValue['removeCustomToolType']>(
    async (toolName) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can modify the Custom Tool Catalog.');
      }
      const current = Array.isArray(workspace.companyProfile?.customToolCatalog)
        ? workspace.companyProfile.customToolCatalog
        : DEFAULT_CUSTOM_TOOLS;
      const nextCatalog = current.filter(
        (t) => t.trim().toLowerCase() !== toolName.trim().toLowerCase()
      );
      await updateCompanyProfile({ customToolCatalog: nextCatalog });
      return nextCatalog;
    },
    [session, workspace.companyProfile?.customToolCatalog, updateCompanyProfile]
  );

  const upsertMachineryStockItem = useCallback<StoreContextValue['upsertMachineryStockItem']>(
    async (input) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can update central machinery store stock quantities.');
      }
      const cleanName = clampString(input.itemName, 120);
      if (!cleanName) throw new Error('Enter a valid item / machinery name.');
      const totalQty = Math.max(0, Math.min(100000, Math.round(Number(input.totalQuantity) || 0)));
      const notWorkingQty = Math.max(
        0,
        Math.min(totalQty, Math.round(Number(input.notWorkingQuantity) || 0))
      );
      const workingQty = Math.max(0, totalQty - notWorkingQty);
      const nowIso = new Date().toISOString();

      const existing = input.stockId
        ? (workspace.machineryStock || []).find((s) => s.id === input.stockId)
        : (workspace.machineryStock || []).find((s) => {
            if (s.itemCategory !== input.itemCategory) return false;
            if (input.itemCategory === 'consumable') {
              return (
                s.consumableKey === input.consumableKey &&
                (input.consumableKey !== 'custom' ||
                  s.itemName.trim().toLowerCase() === cleanName.toLowerCase())
              );
            }
            if (input.itemCategory === 'custom_tool') {
              return (
                (s.customToolName || s.itemName).trim().toLowerCase() ===
                (input.customToolName || cleanName).trim().toLowerCase()
              );
            }
            return (
              s.machineType === input.machineType &&
              (s.spatakTileSizeMm || '') === (input.spatakTileSizeMm || '')
            );
          });

      const id =
        existing?.id || sanitizeId(`mstk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const cleanCustomToolName =
        input.itemCategory === 'custom_tool'
          ? clampString(input.customToolName || cleanName, 80)
          : clampString(input.customToolName, 80);

      const record: MachineryStockItem = {
        id,
        ownerId: ownerUid,
        itemCategory: input.itemCategory,
        ...(input.itemCategory !== 'consumable' && input.machineType
          ? { machineType: input.machineType }
          : input.itemCategory === 'custom_tool'
            ? { machineType: 'Other' as MachineryType }
            : {}),
        ...(cleanCustomToolName ? { customToolName: cleanCustomToolName } : {}),
        ...(input.spatakTileSizeMm ? { spatakTileSizeMm: input.spatakTileSizeMm } : {}),
        ...(input.itemCategory === 'consumable' && input.consumableKey
          ? { consumableKey: input.consumableKey }
          : {}),
        itemName: cleanName,
        unitLabel: clampString(input.unitLabel || 'Nos', 24) || 'Nos',
        totalQuantity: totalQty,
        workingQuantity: workingQty,
        notWorkingQuantity: notWorkingQty,
        notes: clampString(input.notes, 300),
        updatedByName: clampString(session?.displayName || 'AVY INFRA Admin', 100),
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        const { id: _omitId, createdAt: _omitC, updatedAt: _omitU, ...firestoreFields } = record;
        try {
          if (existing) {
            await updateDoc(doc(db, 'machinery_stock', id), {
              ...stripUndefinedDeep(firestoreFields),
              ...tsUpdate(),
            });
          } else {
            await setDoc(doc(db, 'machinery_stock', id), {
              ...stripUndefinedDeep(firestoreFields),
              ...tsCreate(),
            });
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.WRITE, `machinery_stock/${id}`);
        }
      }

      setWorkspace((prev) => ({
        ...prev,
        machineryStock: existing
          ? (prev.machineryStock || []).map((s) => (s.id === id ? record : s))
          : [record, ...(prev.machineryStock || [])],
      }));

      if (input.itemCategory === 'custom_tool' && cleanCustomToolName) {
        const catalog = workspace.companyProfile?.customToolCatalog || DEFAULT_CUSTOM_TOOLS;
        if (!catalog.some((t) => t.trim().toLowerCase() === cleanCustomToolName.toLowerCase())) {
          await addCustomToolType(cleanCustomToolName);
        }
      }

      return record;
    },
    [
      cloudConnected,
      ownerUid,
      session,
      workspace.machineryStock,
      workspace.companyProfile?.customToolCatalog,
      addCustomToolType,
      handleCloudMutationError,
    ]
  );

  const deleteMachineryStockItem = useCallback<StoreContextValue['deleteMachineryStockItem']>(
    async (stockId) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete stock rows.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'machinery_stock', stockId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `machinery_stock/${stockId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        machineryStock: (prev.machineryStock || []).filter((s) => s.id !== stockId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const issueBulkMachineryToSupervisor = useCallback<
    StoreContextValue['issueBulkMachineryToSupervisor']
  >(
    async (input) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can issue bulk machinery and blades/carbons to supervisors.');
      }
      const proj = workspace.projects.find((p) => p.id === input.projectId);
      const twr = workspace.towers.find((t) => t.id === input.towerId);
      if (!proj || !twr) {
        throw new Error('Select a valid Project and Tower for bulk issue.');
      }
      const sup = workspace.employees.find((e) => e.id === input.supervisorId);
      if (!sup || sup.status !== 'active') {
        throw new Error('Select an active Supervisor to issue machinery stock.');
      }
      const qty = Math.max(0, Math.min(5000, Math.round(Number(input.quantityIssued) || 0)));
      const notWorking = Math.max(
        0,
        Math.min(qty, Math.round(Number(input.notWorkingQuantity) || 0))
      );
      const partsSum =
        Math.max(0, Number(input.spatakBladesIssued) || 0) +
        Math.max(0, Number(input.cutterBladesIssued) || 0) +
        Math.max(0, Number(input.mixerRodsIssued) || 0) +
        Math.max(0, Number(input.mixerCarbonsIssued) || 0) +
        Math.max(0, Number(input.cutterCarbonsIssued) || 0) +
        Math.max(0, Number(input.grinderCarbonsIssued) || 0) +
        Math.max(0, Number(input.grinderBladesIssued) || 0) +
        Math.max(0, Number(input.customConsumableIssued) || 0);
      if (qty === 0 && partsSum === 0) {
        throw new Error('Enter at least 1 machine quantity or bulk blades/carbons quantity.');
      }

      const cleanCustomTool =
        input.machineType === 'Other' ? clampString(input.customToolName, 80) : '';
      if (input.machineType === 'Other' && !cleanCustomTool) {
        throw new Error('Enter the Custom Tool name for custom machinery issue.');
      }

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`supiss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const issueCode = generateSupervisorIssueCode(workspace.supervisorMachineryIssues || []);

      const record: SupervisorMachineryIssue = {
        id,
        ownerId: ownerUid,
        issueCode,
        projectId: proj.id,
        projectName: clampString(proj.name, 120) || 'Project',
        towerId: twr.id,
        towerName: clampString(twr.name, 80) || 'Tower',
        supervisorId: sup.id,
        supervisorEmpCode: sup.empCode,
        supervisorName: sup.fullName,
        machineType: input.machineType,
        ...(cleanCustomTool ? { customToolName: cleanCustomTool } : {}),
        spatakTileSizeMm:
          input.machineType === 'Spatak Machine' ? input.spatakTileSizeMm || '1200' : '',
        machineName:
          clampString(input.machineName || cleanCustomTool || input.machineType, 120) ||
          input.machineType,
        quantityIssued: qty,
        notWorkingQuantity: notWorking,
        spatakBladesIssued: Math.max(0, Math.round(Number(input.spatakBladesIssued) || 0)),
        cutterBladesIssued: Math.max(0, Math.round(Number(input.cutterBladesIssued) || 0)),
        mixerRodsIssued: Math.max(0, Math.round(Number(input.mixerRodsIssued) || 0)),
        mixerCarbonsIssued: Math.max(0, Math.round(Number(input.mixerCarbonsIssued) || 0)),
        cutterCarbonsIssued: Math.max(0, Math.round(Number(input.cutterCarbonsIssued) || 0)),
        grinderCarbonsIssued: Math.max(0, Math.round(Number(input.grinderCarbonsIssued) || 0)),
        grinderBladesIssued: Math.max(0, Math.round(Number(input.grinderBladesIssued) || 0)),
        ...(input.customConsumableName?.trim()
          ? { customConsumableName: clampString(input.customConsumableName, 80) }
          : {}),
        ...(input.customConsumableIssued !== undefined
          ? {
              customConsumableIssued: Math.max(
                0,
                Math.round(Number(input.customConsumableIssued) || 0)
              ),
            }
          : {}),
        issuedDate: clampString(input.issuedDate || getTodayIso(), 24),
        status: 'active',
        notes: clampString(input.notes, 400),
        issuedByName: clampString(session?.displayName || 'AVY INFRA Admin', 100),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        const { id: _omitId, createdAt: _omitC, updatedAt: _omitU, ...firestoreFields } = record;
        try {
          await setDoc(doc(db, 'supervisor_machinery_issues', id), {
            ...stripUndefinedDeep(firestoreFields),
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(
            err,
            OperationType.CREATE,
            `supervisor_machinery_issues/${id}`
          );
        }
      }

      setWorkspace((prev) => ({
        ...prev,
        supervisorMachineryIssues: [record, ...(prev.supervisorMachineryIssues || [])],
      }));

      if (cleanCustomTool) {
        const catalog = workspace.companyProfile?.customToolCatalog || DEFAULT_CUSTOM_TOOLS;
        if (!catalog.some((t) => t.trim().toLowerCase() === cleanCustomTool.toLowerCase())) {
          await addCustomToolType(cleanCustomTool);
        }
      }

      return record;
    },
    [
      cloudConnected,
      ownerUid,
      session,
      workspace.employees,
      workspace.projects,
      workspace.towers,
      workspace.supervisorMachineryIssues,
      workspace.companyProfile?.customToolCatalog,
      addCustomToolType,
      handleCloudMutationError,
    ]
  );

  const updateSupervisorBulkIssue = useCallback<StoreContextValue['updateSupervisorBulkIssue']>(
    async (issueId, patch) => {
      if (session?.role === 'employee' || session?.role === 'qc') {
        throw new Error('Only Admin or Supervisors can update issued machinery pools.');
      }
      const existing = (workspace.supervisorMachineryIssues || []).find((i) => i.id === issueId);
      if (!existing) return;
      if (session?.role === 'supervisor' && !canAccessTower(session, existing.towerId)) {
        throw new Error('Supervisors can only update machinery issued to their assigned tower(s).');
      }

      const nextQty =
        patch.quantityIssued !== undefined && session?.role !== 'supervisor'
          ? Math.max(0, Math.min(5000, Math.round(Number(patch.quantityIssued) || 0)))
          : existing.quantityIssued;
      const nextNotWorking =
        patch.notWorkingQuantity !== undefined
          ? Math.max(0, Math.min(nextQty, Math.round(Number(patch.notWorkingQuantity) || 0)))
          : Math.min(nextQty, existing.notWorkingQuantity);

      const nowIso = new Date().toISOString();
      const updated: SupervisorMachineryIssue = {
        ...existing,
        quantityIssued: nextQty,
        notWorkingQuantity: nextNotWorking,
        spatakBladesIssued:
          patch.spatakBladesIssued !== undefined && session?.role !== 'supervisor'
            ? Math.max(0, Math.round(Number(patch.spatakBladesIssued) || 0))
            : existing.spatakBladesIssued,
        cutterBladesIssued:
          patch.cutterBladesIssued !== undefined && session?.role !== 'supervisor'
            ? Math.max(0, Math.round(Number(patch.cutterBladesIssued) || 0))
            : existing.cutterBladesIssued,
        mixerRodsIssued:
          patch.mixerRodsIssued !== undefined && session?.role !== 'supervisor'
            ? Math.max(0, Math.round(Number(patch.mixerRodsIssued) || 0))
            : existing.mixerRodsIssued,
        mixerCarbonsIssued:
          patch.mixerCarbonsIssued !== undefined && session?.role !== 'supervisor'
            ? Math.max(0, Math.round(Number(patch.mixerCarbonsIssued) || 0))
            : existing.mixerCarbonsIssued,
        cutterCarbonsIssued:
          patch.cutterCarbonsIssued !== undefined && session?.role !== 'supervisor'
            ? Math.max(0, Math.round(Number(patch.cutterCarbonsIssued) || 0))
            : existing.cutterCarbonsIssued,
        grinderCarbonsIssued:
          patch.grinderCarbonsIssued !== undefined && session?.role !== 'supervisor'
            ? Math.max(0, Math.round(Number(patch.grinderCarbonsIssued) || 0))
            : existing.grinderCarbonsIssued,
        grinderBladesIssued:
          patch.grinderBladesIssued !== undefined && session?.role !== 'supervisor'
            ? Math.max(0, Math.round(Number(patch.grinderBladesIssued) || 0))
            : existing.grinderBladesIssued,
        status:
          patch.status !== undefined && session?.role !== 'supervisor'
            ? patch.status
            : existing.status,
        notes: patch.notes !== undefined ? clampString(patch.notes, 400) : existing.notes,
        faultNotes:
          patch.faultNotes !== undefined ? clampString(patch.faultNotes, 300) : existing.faultNotes,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'supervisor_machinery_issues', issueId), {
            quantityIssued: updated.quantityIssued,
            notWorkingQuantity: updated.notWorkingQuantity,
            spatakBladesIssued: updated.spatakBladesIssued,
            cutterBladesIssued: updated.cutterBladesIssued,
            mixerRodsIssued: updated.mixerRodsIssued,
            mixerCarbonsIssued: updated.mixerCarbonsIssued,
            cutterCarbonsIssued: updated.cutterCarbonsIssued,
            grinderCarbonsIssued: updated.grinderCarbonsIssued,
            grinderBladesIssued: updated.grinderBladesIssued,
            status: updated.status,
            notes: updated.notes,
            faultNotes: updated.faultNotes || '',
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(
            err,
            OperationType.UPDATE,
            `supervisor_machinery_issues/${issueId}`
          );
        }
      }

      setWorkspace((prev) => ({
        ...prev,
        supervisorMachineryIssues: (prev.supervisorMachineryIssues || []).map((i) =>
          i.id === issueId ? updated : i
        ),
      }));
    },
    [cloudConnected, session, workspace.supervisorMachineryIssues, handleCloudMutationError]
  );

  const deleteSupervisorBulkIssue = useCallback<StoreContextValue['deleteSupervisorBulkIssue']>(
    async (issueId) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete supervisor bulk issue batches.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'supervisor_machinery_issues', issueId));
        } catch (err) {
          handleCloudMutationError(
            err,
            OperationType.DELETE,
            `supervisor_machinery_issues/${issueId}`
          );
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        supervisorMachineryIssues: (prev.supervisorMachineryIssues || []).filter(
          (i) => i.id !== issueId
        ),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const addMachineryAllotment = useCallback<StoreContextValue['addMachineryAllotment']>(
    async (input) => {
      if (session?.role === 'employee' || session?.role === 'qc') {
        throw new Error('Only Admin or Site Supervisors can allot machinery to employees.');
      }
      const empCheck = validateEmployeeOnlyAllotment(input.employeeId, workspace.employees);
      if (!empCheck.ok) {
        throw new Error(empCheck.error);
      }
      const employee = empCheck.employee;
      const proj = workspace.projects.find((p) => p.id === input.projectId);
      if (!proj) throw new Error('Select a valid project for this machinery allotment.');
      const twr = input.towerId ? workspace.towers.find((t) => t.id === input.towerId) : undefined;
      if (session?.role === 'supervisor') {
        if (twr && !canAccessTower(session, twr.id)) {
          throw new Error('Supervisors can only allot machinery within their assigned tower(s).');
        }
        if (!canSupervisorUpdateEmployee(session, employee)) {
          throw new Error('Supervisors can only allot machinery to crew in their assigned tower(s).');
        }
      }

      const qty = Math.max(1, Math.min(500, Math.round(Number(input.quantity) || 1)));
      const linkedIssue = input.bulkIssueId
        ? (workspace.supervisorMachineryIssues || []).find((i) => i.id === input.bulkIssueId)
        : undefined;
      if (linkedIssue) {
        const counts = computeIssueConditionCounts(
          linkedIssue,
          workspace.machineryAllotments || []
        );
        if (qty > counts.availableInHandQty) {
          throw new Error(
            `Only ${counts.availableInHandQty} unit(s) available in batch ${linkedIssue.issueCode} to allot.`
          );
        }
      }

      const cleanCustomTool =
        input.machineType === 'Other' ? clampString(input.customToolName, 80) : '';
      const assignedSupervisor = input.supervisorId
        ? workspace.employees.find((e) => e.id === input.supervisorId)
        : linkedIssue
          ? workspace.employees.find((e) => e.id === linkedIssue.supervisorId)
          : session?.role === 'supervisor' && session.employeeId
            ? workspace.employees.find((e) => e.id === session.employeeId)
            : twr
              ? workspace.employees.find(
                  (e) =>
                    e.role === 'Supervisor' &&
                    (e.assignedTowerIds?.includes(twr.id) || e.currentTowerId === twr.id)
                )
              : undefined;

      const workingCondition: MachineryWorkingCondition =
        input.workingCondition === 'not_working' || input.status === 'maintenance'
          ? 'not_working'
          : 'working';
      const nextStatus: MachineryStatus =
        workingCondition === 'not_working' ? 'maintenance' : input.status || 'allotted';

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`mch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const machineCode = generateMachineCode(
        input.machineType,
        workspace.machineryAllotments || []
      );
      const record: MachineryAllotment = {
        id,
        ownerId: ownerUid,
        machineCode,
        machineType: input.machineType,
        ...(cleanCustomTool ? { customToolName: cleanCustomTool } : {}),
        machineName:
          clampString(input.machineName || cleanCustomTool || input.machineType, 120) ||
          input.machineType,
        spatakTileSizeMm:
          input.machineType === 'Spatak Machine' ? input.spatakTileSizeMm || '1200' : '',
        quantity: qty,
        employeeId: employee.id,
        empCode: employee.empCode,
        employeeName: employee.fullName,
        employeeRole: employee.role,
        projectId: proj.id,
        projectName: clampString(proj.name, 120) || 'Project',
        towerId: twr?.id || linkedIssue?.towerId || '',
        towerName: twr?.name || linkedIssue?.towerName || '',
        ...(input.floorLabel?.trim() ? { floorLabel: clampString(input.floorLabel, 60) } : {}),
        ...(input.flatNumber?.trim() ? { flatNumber: clampString(input.flatNumber, 32) } : {}),
        ...(assignedSupervisor?.id || input.supervisorId
          ? { supervisorId: assignedSupervisor?.id || input.supervisorId }
          : {}),
        ...(assignedSupervisor?.fullName ||
        input.supervisorName ||
        (session?.role === 'supervisor' ? session.displayName : '')
          ? {
              supervisorName: clampString(
                assignedSupervisor?.fullName ||
                  input.supervisorName ||
                  (session?.role === 'supervisor' ? session.displayName : ''),
                100
              ),
            }
          : {}),
        ...(linkedIssue ? { bulkIssueId: linkedIssue.id } : {}),
        allottedDate: clampString(input.allottedDate || getTodayIso(), 24),
        returnedDate: '',
        status: nextStatus,
        workingCondition,
        ...(workingCondition === 'not_working'
          ? {
              faultReason: clampString(
                input.faultReason || 'Reported not working during allotment',
                240
              ),
              faultReportedAt: nowIso,
              faultReportedByName: clampString(session?.displayName || 'Site Staff', 100),
              faultReportedByRole: session?.role || 'admin',
            }
          : {}),
        spatakBladesUsed: Math.max(0, Math.round(Number(input.spatakBladesUsed) || 0)),
        cutterBladesUsed: Math.max(0, Math.round(Number(input.cutterBladesUsed) || 0)),
        mixerRodsUsed: Math.max(0, Math.round(Number(input.mixerRodsUsed) || 0)),
        mixerCarbonsUsed: Math.max(0, Math.round(Number(input.mixerCarbonsUsed) || 0)),
        cutterCarbonsUsed: Math.max(0, Math.round(Number(input.cutterCarbonsUsed) || 0)),
        grinderCarbonsUsed: Math.max(0, Math.round(Number(input.grinderCarbonsUsed) || 0)),
        grinderBladesUsed: Math.max(0, Math.round(Number(input.grinderBladesUsed) || 0)),
        notes: clampString(input.notes, 400),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        const { id: _omitId, createdAt: _omitC, updatedAt: _omitU, ...firestoreFields } = record;
        try {
          await setDoc(doc(db, 'machinery_allotments', id), {
            ...stripUndefinedDeep(firestoreFields),
            ...tsCreate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.CREATE, `machinery_allotments/${id}`);
        }
      }

      setWorkspace((prev) => ({
        ...prev,
        machineryAllotments: [record, ...(prev.machineryAllotments || [])],
      }));
      return record;
    },
    [
      cloudConnected,
      ownerUid,
      session,
      workspace.employees,
      workspace.machineryAllotments,
      workspace.supervisorMachineryIssues,
      workspace.projects,
      workspace.towers,
      handleCloudMutationError,
    ]
  );

  const updateMachineryUsage = useCallback<StoreContextValue['updateMachineryUsage']>(
    async (allotmentId, patch) => {
      if (session?.role === 'employee' || session?.role === 'qc') {
        throw new Error('Only Admin or Supervisors can update machinery usage.');
      }
      const existing = (workspace.machineryAllotments || []).find((m) => m.id === allotmentId);
      if (!existing) return;
      if (session?.role === 'supervisor' && existing.towerId && !canAccessTower(session, existing.towerId)) {
        throw new Error('Supervisors can only update machinery in their assigned tower(s).');
      }

      let nextEmployee = workspace.employees.find((e) => e.id === existing.employeeId);
      if (patch.employeeId && patch.employeeId !== existing.employeeId) {
        const empCheck = validateEmployeeOnlyAllotment(patch.employeeId, workspace.employees);
        if (!empCheck.ok) throw new Error(empCheck.error);
        nextEmployee = empCheck.employee;
      }
      const nextProj = patch.projectId
        ? workspace.projects.find((p) => p.id === patch.projectId)
        : undefined;
      const nextTwr =
        patch.towerId !== undefined
          ? workspace.towers.find((t) => t.id === patch.towerId)
          : undefined;

      const nextWorkingCondition: MachineryWorkingCondition =
        patch.workingCondition !== undefined
          ? patch.workingCondition
          : patch.status === 'maintenance'
            ? 'not_working'
            : patch.status === 'allotted'
              ? 'working'
              : existing.workingCondition ||
                (existing.status === 'maintenance' ? 'not_working' : 'working');

      const nowIso = new Date().toISOString();
      const updated: MachineryAllotment = {
        ...existing,
        machineType: patch.machineType ?? existing.machineType,
        customToolName:
          patch.customToolName !== undefined
            ? clampString(patch.customToolName, 80)
            : existing.customToolName,
        machineName:
          patch.machineName !== undefined
            ? clampString(patch.machineName, 120) || existing.machineName
            : existing.machineName,
        spatakTileSizeMm:
          patch.spatakTileSizeMm !== undefined
            ? patch.spatakTileSizeMm
            : existing.spatakTileSizeMm,
        quantity:
          patch.quantity !== undefined
            ? Math.max(1, Math.min(500, Math.round(Number(patch.quantity) || 1)))
            : existing.quantity || 1,
        employeeId: nextEmployee?.id || existing.employeeId,
        empCode: nextEmployee?.empCode || existing.empCode,
        employeeName: nextEmployee?.fullName || existing.employeeName,
        employeeRole: nextEmployee?.role || existing.employeeRole,
        projectId: nextProj?.id || existing.projectId,
        projectName: nextProj ? clampString(nextProj.name, 120) : existing.projectName,
        towerId: patch.towerId !== undefined ? nextTwr?.id || '' : existing.towerId,
        towerName: patch.towerId !== undefined ? nextTwr?.name || '' : existing.towerName,
        floorLabel:
          patch.floorLabel !== undefined ? clampString(patch.floorLabel, 60) : existing.floorLabel,
        flatNumber:
          patch.flatNumber !== undefined ? clampString(patch.flatNumber, 32) : existing.flatNumber,
        supervisorId:
          patch.supervisorId !== undefined ? patch.supervisorId : existing.supervisorId,
        supervisorName:
          patch.supervisorName !== undefined
            ? clampString(patch.supervisorName, 100)
            : existing.supervisorName,
        bulkIssueId: patch.bulkIssueId !== undefined ? patch.bulkIssueId : existing.bulkIssueId,
        allottedDate:
          patch.allottedDate !== undefined
            ? clampString(patch.allottedDate, 24)
            : existing.allottedDate,
        returnedDate:
          patch.returnedDate !== undefined
            ? clampString(patch.returnedDate, 24)
            : existing.returnedDate,
        status:
          patch.status ??
          (nextWorkingCondition === 'not_working' && existing.status !== 'returned'
            ? 'maintenance'
            : existing.status),
        workingCondition: nextWorkingCondition,
        faultReason:
          patch.faultReason !== undefined
            ? clampString(patch.faultReason, 240)
            : nextWorkingCondition === 'working'
              ? ''
              : existing.faultReason,
        spatakBladesUsed:
          patch.spatakBladesUsed !== undefined
            ? Math.max(0, Math.round(Number(patch.spatakBladesUsed) || 0))
            : existing.spatakBladesUsed,
        cutterBladesUsed:
          patch.cutterBladesUsed !== undefined
            ? Math.max(0, Math.round(Number(patch.cutterBladesUsed) || 0))
            : existing.cutterBladesUsed,
        mixerRodsUsed:
          patch.mixerRodsUsed !== undefined
            ? Math.max(0, Math.round(Number(patch.mixerRodsUsed) || 0))
            : existing.mixerRodsUsed,
        mixerCarbonsUsed:
          patch.mixerCarbonsUsed !== undefined
            ? Math.max(0, Math.round(Number(patch.mixerCarbonsUsed) || 0))
            : existing.mixerCarbonsUsed,
        cutterCarbonsUsed:
          patch.cutterCarbonsUsed !== undefined
            ? Math.max(0, Math.round(Number(patch.cutterCarbonsUsed) || 0))
            : existing.cutterCarbonsUsed,
        grinderCarbonsUsed:
          patch.grinderCarbonsUsed !== undefined
            ? Math.max(0, Math.round(Number(patch.grinderCarbonsUsed) || 0))
            : existing.grinderCarbonsUsed,
        grinderBladesUsed:
          patch.grinderBladesUsed !== undefined
            ? Math.max(0, Math.round(Number(patch.grinderBladesUsed) || 0))
            : existing.grinderBladesUsed,
        notes: patch.notes !== undefined ? clampString(patch.notes, 400) : existing.notes,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'machinery_allotments', allotmentId), {
            machineType: updated.machineType,
            customToolName: updated.customToolName || '',
            machineName: updated.machineName,
            spatakTileSizeMm: updated.spatakTileSizeMm || '',
            quantity: updated.quantity || 1,
            employeeId: updated.employeeId,
            empCode: updated.empCode,
            employeeName: updated.employeeName,
            employeeRole: updated.employeeRole,
            projectId: updated.projectId,
            projectName: updated.projectName,
            towerId: updated.towerId || '',
            towerName: updated.towerName || '',
            floorLabel: updated.floorLabel || '',
            flatNumber: updated.flatNumber || '',
            supervisorId: updated.supervisorId || '',
            supervisorName: updated.supervisorName || '',
            bulkIssueId: updated.bulkIssueId || '',
            allottedDate: updated.allottedDate,
            returnedDate: updated.returnedDate || '',
            status: updated.status,
            workingCondition: updated.workingCondition || 'working',
            faultReason: updated.faultReason || '',
            spatakBladesUsed: updated.spatakBladesUsed,
            cutterBladesUsed: updated.cutterBladesUsed,
            mixerRodsUsed: updated.mixerRodsUsed,
            mixerCarbonsUsed: updated.mixerCarbonsUsed,
            cutterCarbonsUsed: updated.cutterCarbonsUsed,
            grinderCarbonsUsed: updated.grinderCarbonsUsed,
            grinderBladesUsed: updated.grinderBladesUsed,
            notes: updated.notes,
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(
            err,
            OperationType.UPDATE,
            `machinery_allotments/${allotmentId}`
          );
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        machineryAllotments: (prev.machineryAllotments || []).map((m) =>
          m.id === allotmentId ? updated : m
        ),
      }));
    },
    [
      cloudConnected,
      session,
      workspace.employees,
      workspace.machineryAllotments,
      workspace.projects,
      workspace.towers,
      handleCloudMutationError,
    ]
  );

  const reportMachineryWorkingStatus = useCallback<
    StoreContextValue['reportMachineryWorkingStatus']
  >(
    async ({ allotmentId, workingCondition, faultReason }) => {
      if (session?.role === 'employee' || session?.role === 'qc') {
        throw new Error('Only Admin or Site Supervisors can update machine working status.');
      }
      const existing = (workspace.machineryAllotments || []).find((m) => m.id === allotmentId);
      if (!existing) throw new Error('Machinery allotment record not found.');
      if (
        session?.role === 'supervisor' &&
        existing.towerId &&
        !canAccessTower(session, existing.towerId)
      ) {
        throw new Error('Supervisors can only update machine status in their assigned tower(s).');
      }

      const nowIso = new Date().toISOString();
      const actorName = clampString(session?.displayName || 'Site Staff', 100);
      const actorRole: 'admin' | 'supervisor' =
        session?.role === 'supervisor' ? 'supervisor' : 'admin';
      const nextStatus: MachineryStatus =
        workingCondition === 'not_working'
          ? 'maintenance'
          : existing.status === 'maintenance'
            ? 'allotted'
            : existing.status;
      const cleanFaultReason =
        workingCondition === 'not_working'
          ? clampString(faultReason?.trim() || 'Machine marked not working on site', 240)
          : '';

      const updatedAllotment: MachineryAllotment = {
        ...existing,
        workingCondition,
        status: nextStatus,
        faultReason: cleanFaultReason,
        faultReportedAt: workingCondition === 'not_working' ? nowIso : '',
        faultReportedByName: workingCondition === 'not_working' ? actorName : '',
        ...(workingCondition === 'not_working' ? { faultReportedByRole: actorRole } : {}),
        updatedAt: nowIso,
      };

      const nextAllotments = (workspace.machineryAllotments || []).map((m) =>
        m.id === allotmentId ? updatedAllotment : m
      );

      let updatedIssue: SupervisorMachineryIssue | null = null;
      if (existing.bulkIssueId) {
        const parentIssue = (workspace.supervisorMachineryIssues || []).find(
          (i) => i.id === existing.bulkIssueId
        );
        if (parentIssue) {
          const crewNotWorkingQty = nextAllotments
            .filter((a) => a.bulkIssueId === parentIssue.id && a.status !== 'returned')
            .reduce(
              (sum, a) =>
                sum +
                ((a.workingCondition === 'not_working' || a.status === 'maintenance')
                  ? Math.max(1, Math.round(Number(a.quantity) || 1))
                  : 0),
              0
            );
          const nextIssueFaultQty =
            workingCondition === 'not_working'
              ? Math.min(
                  parentIssue.quantityIssued,
                  Math.max(parentIssue.notWorkingQuantity || 0, crewNotWorkingQty)
                )
              : Math.min(parentIssue.quantityIssued, crewNotWorkingQty);
          updatedIssue = {
            ...parentIssue,
            notWorkingQuantity: nextIssueFaultQty,
            faultNotes:
              workingCondition === 'not_working'
                ? clampString(
                    `${updatedAllotment.machineCode}: ${cleanFaultReason}`,
                    300
                  )
                : nextIssueFaultQty === 0
                  ? ''
                  : parentIssue.faultNotes,
            updatedAt: nowIso,
          };
        }
      }

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'machinery_allotments', allotmentId), {
            workingCondition,
            status: nextStatus,
            faultReason: cleanFaultReason,
            faultReportedAt: updatedAllotment.faultReportedAt || '',
            faultReportedByName: updatedAllotment.faultReportedByName || '',
            ...(workingCondition === 'not_working' ? { faultReportedByRole: actorRole } : {}),
            ...tsUpdate(),
          });
          if (updatedIssue) {
            await updateDoc(doc(db, 'supervisor_machinery_issues', updatedIssue.id), {
              notWorkingQuantity: updatedIssue.notWorkingQuantity,
              faultNotes: updatedIssue.faultNotes || '',
              ...tsUpdate(),
            });
          }
        } catch (err) {
          handleCloudMutationError(
            err,
            OperationType.UPDATE,
            `machinery_allotments/${allotmentId}`
          );
        }
      }

      setWorkspace((prev) => ({
        ...prev,
        machineryAllotments: (prev.machineryAllotments || []).map((m) =>
          m.id === allotmentId ? updatedAllotment : m
        ),
        supervisorMachineryIssues: updatedIssue
          ? (prev.supervisorMachineryIssues || []).map((i) =>
              i.id === updatedIssue!.id ? updatedIssue! : i
            )
          : prev.supervisorMachineryIssues || [],
      }));
    },
    [
      cloudConnected,
      session,
      workspace.machineryAllotments,
      workspace.supervisorMachineryIssues,
      handleCloudMutationError,
    ]
  );

  const returnMachineryAllotment = useCallback<StoreContextValue['returnMachineryAllotment']>(
    async (allotmentId, returnedDate) => {
      await updateMachineryUsage(allotmentId, {
        status: 'returned',
        returnedDate: returnedDate || getTodayIso(),
      });
    },
    [updateMachineryUsage]
  );

  const deleteMachineryAllotment = useCallback<StoreContextValue['deleteMachineryAllotment']>(
    async (allotmentId) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete machinery allotment records.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'machinery_allotments', allotmentId));
        } catch (err) {
          handleCloudMutationError(
            err,
            OperationType.DELETE,
            `machinery_allotments/${allotmentId}`
          );
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        machineryAllotments: (prev.machineryAllotments || []).filter((m) => m.id !== allotmentId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  // --- Flat Tile Schedule & Pre-Work Material Readiness ---
  const upsertFlatMaterialPlan = useCallback<StoreContextValue['upsertFlatMaterialPlan']>(
    async (input) => {
      if (session?.role === 'employee') {
        throw new Error('Employee login cannot edit flat material plans.');
      }
      const flat = workspace.flats.find((f) => f.id === input.flatId);
      if (!flat) throw new Error('Flat not found.');
      const proj = workspace.projects.find((p) => p.id === flat.projectId);
      const twr = workspace.towers.find((t) => t.id === flat.towerId);
      if (!proj || !twr) throw new Error('Project or tower missing for this flat.');
      if (session?.role === 'supervisor' && !canAccessTower(session, twr.id)) {
        throw new Error('Supervisors can only update material readiness inside their assigned tower(s).');
      }

      const existing = (workspace.flatMaterialPlans || []).find((p) => p.flatId === flat.id);
      const planId = existing?.id || sanitizeId(`fmp_${flat.id}`);
      const nowIso = new Date().toISOString();
      const cleanItems: FlatTileRequirementItem[] = (
        input.tileItems && input.tileItems.length > 0
          ? input.tileItems
          : createDefaultTileRequirementItems(flat.unitType)
      )
        .slice(0, 30)
        .map((it, idx) => ({
          id: clampString(it.id || `tile_${idx + 1}`, 40),
          areaName: clampString(it.areaName || 'Area', 60) || 'Area',
          tileType: clampString(it.tileType || 'Vitrified Tile', 100) || 'Vitrified Tile',
          tileSize: clampString(it.tileSize || '600 x 600 mm', 40) || '600 x 600 mm',
          quantityPieces: Math.max(0, Math.round(Number(it.quantityPieces) || 0)),
          quantityBoxes: Math.max(0, Math.round(Number(it.quantityBoxes) || 0)),
          ...(it.notes ? { notes: clampString(it.notes, 160) } : {}),
        }));

      const nextPlan: FlatMaterialPlan = {
        id: planId,
        ownerId: ownerUid,
        projectId: proj.id,
        projectName: clampString(proj.name, 120) || 'Project',
        towerId: twr.id,
        towerName: clampString(twr.name, 80) || 'Tower',
        flatId: flat.id,
        floorNumber: flat.floorNumber,
        unitNumber: flat.unitNumber,
        unitType: flat.unitType,
        tileItems: cleanItems,
        tilesStatus: input.tilesStatus,
        cementStatus: input.cementStatus,
        chemicalStatus: input.chemicalStatus,
        cementBagsCount: Math.max(0, Math.round(Number(input.cementBagsCount) || 0)),
        chemicalBagsCount: Math.max(0, Math.round(Number(input.chemicalBagsCount) || 0)),
        checkedByName: clampString(session?.displayName || 'Site Staff', 100),
        checkedDate: clampString(input.checkedDate || getTodayIso(), 24),
        remarks: clampString(input.remarks, 400),
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      if (cloudConnected) {
        try {
          if (existing) {
            await updateDoc(doc(db, 'flat_material_plans', planId), {
              tileItems: stripUndefinedDeep(nextPlan.tileItems),
              tilesStatus: nextPlan.tilesStatus,
              cementStatus: nextPlan.cementStatus,
              chemicalStatus: nextPlan.chemicalStatus,
              cementBagsCount: nextPlan.cementBagsCount,
              chemicalBagsCount: nextPlan.chemicalBagsCount,
              checkedByName: nextPlan.checkedByName || '',
              checkedDate: nextPlan.checkedDate || '',
              remarks: nextPlan.remarks || '',
              ...tsUpdate(),
            });
          } else {
            await setDoc(doc(db, 'flat_material_plans', planId), {
              ...stripUndefinedDeep(nextPlan),
              ...tsCreate(),
            });
          }
        } catch (err) {
          handleCloudMutationError(
            err,
            OperationType.WRITE,
            `flat_material_plans/${planId}`
          );
        }
      }

      setWorkspace((prev) => ({
        ...prev,
        flatMaterialPlans: existing
          ? (prev.flatMaterialPlans || []).map((p) => (p.id === planId ? nextPlan : p))
          : [nextPlan, ...(prev.flatMaterialPlans || [])],
      }));

      return nextPlan;
    },
    [
      cloudConnected,
      ownerUid,
      session,
      workspace.flatMaterialPlans,
      workspace.flats,
      workspace.projects,
      workspace.towers,
      handleCloudMutationError,
    ]
  );

  const applyFlatMaterialTemplateToFlats = useCallback<
    StoreContextValue['applyFlatMaterialTemplateToFlats']
  >(
    async ({ sourceFlatId, targetFlatIds }) => {
      if (session?.role === 'employee') {
        throw new Error('Employee login cannot bulk-apply flat material templates.');
      }
      const sourcePlan = (workspace.flatMaterialPlans || []).find((p) => p.flatId === sourceFlatId);
      if (!sourcePlan) {
        throw new Error('Save the tile schedule on the current flat first before copying.');
      }
      const uniqueTargets = Array.from(new Set(targetFlatIds)).filter(
        (id) => id && id !== sourceFlatId
      );
      let updatedCount = 0;
      for (const targetFlatId of uniqueTargets) {
        const existingTarget = (workspace.flatMaterialPlans || []).find(
          (p) => p.flatId === targetFlatId
        );
        await upsertFlatMaterialPlan({
          flatId: targetFlatId,
          tileItems: sourcePlan.tileItems.map((it) => ({ ...it })),
          tilesStatus: existingTarget?.tilesStatus || 'pending',
          cementStatus: existingTarget?.cementStatus || 'pending',
          chemicalStatus: existingTarget?.chemicalStatus || 'pending',
          cementBagsCount: existingTarget?.cementBagsCount ?? sourcePlan.cementBagsCount,
          chemicalBagsCount: existingTarget?.chemicalBagsCount ?? sourcePlan.chemicalBagsCount,
          checkedDate: existingTarget?.checkedDate || getTodayIso(),
          remarks: existingTarget?.remarks || `Copied tile schedule from Flat ${sourcePlan.unitNumber}`,
        });
        updatedCount += 1;
      }
      return { updatedCount };
    },
    [session, workspace.flatMaterialPlans, upsertFlatMaterialPlan]
  );

  // --- QC Floor & Flat Quality Inspections ---
  const saveQcInspection = useCallback<StoreContextValue['saveQcInspection']>(
    async (input) => {
      if (session?.role === 'employee') {
        throw new Error('Employee login cannot log QC inspections.');
      }
      const flat = workspace.flats.find((f) => f.id === input.flatId);
      if (!flat) throw new Error('Selected flat was not found.');
      const proj = workspace.projects.find((p) => p.id === flat.projectId);
      const twr = workspace.towers.find((t) => t.id === flat.towerId);
      if (!proj || !twr) throw new Error('Project or tower not found for selected flat.');
      if (
        (session?.role === 'supervisor' || (session?.role === 'qc' && session.assignedTowerIds.length > 0)) &&
        !canAccessTower(session, twr.id)
      ) {
        throw new Error('You do not have access to inspect this tower.');
      }

      const nowIso = new Date().toISOString();
      const id = sanitizeId(`qci_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const inspectorRole: 'admin' | 'supervisor' | 'qc' =
        session?.role === 'qc'
          ? 'qc'
          : session?.role === 'supervisor'
            ? 'supervisor'
            : 'admin';
      const inspectorName = clampString(
        session?.displayName || user?.displayName || 'QC Inspector',
        100
      );

      const record: QcInspectionRecord = {
        id,
        ownerId: ownerUid,
        projectId: proj.id,
        projectName: clampString(proj.name, 120) || 'Project',
        towerId: twr.id,
        towerName: clampString(twr.name, 80) || 'Tower',
        flatId: flat.id,
        floorNumber: flat.floorNumber,
        floorLabel: clampString(flat.floorLabel || `Floor ${flat.floorNumber}`, 60),
        unitNumber: flat.unitNumber,
        zoneKey: clampString(input.zoneKey || 'general', 60) || 'general',
        zoneLabel: clampString(input.zoneLabel || 'General Area', 80) || 'General Area',
        inspectionDate: clampString(input.inspectionDate || getTodayIso(), 24),
        inspectedAt: nowIso,
        inspectorName,
        inspectorRole,
        status: input.status,
        issueTitle: clampString(input.issueTitle, 140),
        notes: clampString(input.notes, 600),
        photoReportId: input.photoReportId ? clampString(input.photoReportId, 128) : '',
        annotatedPhotoDataUrl: (input.annotatedPhotoDataUrl || '').slice(0, 435000),
        rectifiedAt: input.status === 'rectified' ? nowIso : '',
        rectifiedByName: input.status === 'rectified' ? inspectorName : '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const targetZone = flat.zones[input.zoneKey];
      const shouldUpdateFlatZone = Boolean(targetZone);
      const nextZones = shouldUpdateFlatZone
        ? {
            ...flat.zones,
            [input.zoneKey]: {
              ...targetZone,
              ...(input.status === 'issue_raised'
                ? {
                    issueStatus: 'open' as const,
                    issueReportedBy: inspectorName,
                    issueReportedAt: nowIso,
                    notes: clampString(
                      [input.issueTitle, input.notes].filter(Boolean).join(' — '),
                      300
                    ) || targetZone.notes,
                  }
                : input.status === 'rectified'
                  ? {
                      issueStatus: 'rectified' as const,
                      rectifiedAt: nowIso,
                    }
                  : {
                      issueStatus:
                        targetZone.issueStatus === 'open' ? ('rectified' as const) : targetZone.issueStatus,
                    }),
              updatedDate: record.inspectionDate,
            },
          }
        : flat.zones;

      if (cloudConnected) {
        try {
          await setDoc(doc(db, 'qc_inspections', id), {
            ...stripUndefinedDeep(record),
            ...tsCreate(),
          });
          if (shouldUpdateFlatZone) {
            await updateDoc(doc(db, 'flats', flat.id), {
              zones: stripUndefinedDeep(nextZones),
              ...tsUpdate(),
            });
          }
        } catch (err) {
          handleCloudMutationError(err, OperationType.WRITE, `qc_inspections/${id}`);
        }
      }

      setWorkspace((prev) => ({
        ...prev,
        qcInspections: [record, ...(prev.qcInspections || [])],
        flats: shouldUpdateFlatZone
          ? prev.flats.map((f) =>
              f.id === flat.id ? { ...f, zones: nextZones, updatedAt: nowIso } : f
            )
          : prev.flats,
      }));

      return record;
    },
    [
      cloudConnected,
      ownerUid,
      session,
      user,
      workspace.flats,
      workspace.projects,
      workspace.towers,
      handleCloudMutationError,
    ]
  );

  const updateQcInspectionStatus = useCallback<StoreContextValue['updateQcInspectionStatus']>(
    async (inspectionId, status, resolvedNote) => {
      if (session?.role === 'employee') {
        throw new Error('Employee login cannot update QC inspection status.');
      }
      const existing = (workspace.qcInspections || []).find((q) => q.id === inspectionId);
      if (!existing) return;
      const nowIso = new Date().toISOString();
      const actorName = clampString(session?.displayName || 'QC Inspector', 100);
      const nextNotes = resolvedNote?.trim()
        ? `${existing.notes ? `${existing.notes} | ` : ''}[${status.toUpperCase()}] ${resolvedNote.trim()}`.slice(0, 600)
        : existing.notes;

      if (cloudConnected) {
        try {
          await updateDoc(doc(db, 'qc_inspections', inspectionId), {
            status,
            notes: nextNotes,
            ...(status === 'rectified'
              ? { rectifiedAt: nowIso, rectifiedByName: actorName }
              : {}),
            ...tsUpdate(),
          });
        } catch (err) {
          handleCloudMutationError(err, OperationType.UPDATE, `qc_inspections/${inspectionId}`);
        }
      }

      const flat = workspace.flats.find((f) => f.id === existing.flatId);
      const zone = flat?.zones?.[existing.zoneKey];
      let updatedFlats = workspace.flats;
      if (flat && zone && (status === 'rectified' || status === 'pass')) {
        const nextZones = {
          ...flat.zones,
          [existing.zoneKey]: {
            ...zone,
            issueStatus: 'rectified' as const,
            rectifiedAt: nowIso,
          },
        };
        if (cloudConnected) {
          try {
            await updateDoc(doc(db, 'flats', flat.id), {
              zones: stripUndefinedDeep(nextZones),
              ...tsUpdate(),
            });
          } catch {
            // Non-blocking zone sync
          }
        }
        updatedFlats = workspace.flats.map((f) =>
          f.id === flat.id ? { ...f, zones: nextZones, updatedAt: nowIso } : f
        );
      }

      setWorkspace((prev) => ({
        ...prev,
        qcInspections: (prev.qcInspections || []).map((q) =>
          q.id === inspectionId
            ? {
                ...q,
                status,
                notes: nextNotes,
                ...(status === 'rectified'
                  ? { rectifiedAt: nowIso, rectifiedByName: actorName }
                  : {}),
                updatedAt: nowIso,
              }
            : q
        ),
        flats: updatedFlats,
      }));
    },
    [cloudConnected, session, workspace.flats, workspace.qcInspections, handleCloudMutationError]
  );

  const deleteQcInspection = useCallback<StoreContextValue['deleteQcInspection']>(
    async (inspectionId) => {
      if (session && session.role !== 'admin') {
        throw new Error('Only Admin can delete QC inspection logs.');
      }
      if (cloudConnected) {
        try {
          await deleteDoc(doc(db, 'qc_inspections', inspectionId));
        } catch (err) {
          handleCloudMutationError(err, OperationType.DELETE, `qc_inspections/${inspectionId}`);
        }
      }
      setWorkspace((prev) => ({
        ...prev,
        qcInspections: (prev.qcInspections || []).filter((q) => q.id !== inspectionId),
      }));
    },
    [cloudConnected, session, handleCloudMutationError]
  );

  const value = useMemo<StoreContextValue>(
    () => ({
      ...workspace,
      user,
      authReady,
      googleSignedIn,
      cloudConnected,
      cloudLoading,
      syncError,
      firestoreQuotaExceeded,
      firestoreUpgradeUrl: FIRESTORE_UPGRADE_URL,
      retryCloudSync,
      effectiveBackend,
      dbStatus,
      dbToken,
      mysqlSyncing,
      mysqlVersion,
      mysqlLastSavedAt,
      storagePreference,
      setStoragePreference,
      refreshDbStatus,
      refreshFromHostingerMySql,
      syncHostingerToGoogleCloud,
      importGoogleCloudToHostingerMySql,
      session,
      loginWithCredentials,
      loginWithWorkspaceAuth,
      logoutSession,
      signInWithGoogle,
      signOutUser,
      seedCloudFromLocal,
      resetDemoData,
      updateCompanyProfile,
      updateTileZoneCatalog,
      addCustomZoneToFlat,
      addCustomZoneToWholeFloor,
      addCustomZonesToWholeFloor,
      upsertFloorCommonAreas,
      renameFlatZone,
      removeFlatZone,
      addProject,
      updateProject,
      addTowerWithUnits,
      updateTower,
      addCustomFloorUnits,
      removeTower,
      removeFlat,
      updateFlatZone,
      rectifyFlatZoneIssue,
      addEmployee,
      updateEmployee,
      removeEmployeeWithBackup,
      restoreEmployeeBackup,
      deleteEmployeeBackupPermanently,
      addEmployeeDocument,
      deleteEmployeeDocument,
      deployEmployeeToSite,
      bulkAllocateEmployeesToTower,
      ensureEmployeeQrPass,
      assignWorkToFlat,
      completeAssignment,
      markAttendance,
      editLockedAttendance,
      punchAttendanceOut,
      bulkMarkAttendancePresent,
      deleteAttendanceRecord,
      addAdvance,
      bulkAddAdvances,
      addSundayWeeklyFoodBatch,
      reviewWeeklyFoodApproval,
      markAdvanceWhatsappShared,
      acknowledgeAdvance,
      recordAdvanceFollowUpSent,
      addExpense,
      reviewSupervisorExpense,
      deleteExpense,
      recordSettlement,
      deleteSettlement,
      updateAdvance,
      deleteAdvance,
      addDailySiteLog,
      deleteDailySiteLog,
      addBillingDocument,
      updateBillingDocument,
      convertBillingDocument,
      deleteBillingDocument,
      saveCompanyDocument,
      approveCompanyDocument,
      deleteCompanyDocument,
      sendTeamMessage,
      markTeamThreadRead,
      savePhotoInspectionReport,
      updatePhotoReportStatus,
      deletePhotoInspectionReport,
      deletePhotoReportItem,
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
      upsertFlatMaterialPlan,
      applyFlatMaterialTemplateToFlats,
      saveQcInspection,
      updateQcInspectionStatus,
      deleteQcInspection,
    }),
    [
      workspace,
      user,
      authReady,
      googleSignedIn,
      cloudConnected,
      cloudLoading,
      syncError,
      firestoreQuotaExceeded,
      retryCloudSync,
      effectiveBackend,
      dbStatus,
      dbToken,
      mysqlSyncing,
      mysqlVersion,
      mysqlLastSavedAt,
      storagePreference,
      setStoragePreference,
      refreshDbStatus,
      refreshFromHostingerMySql,
      syncHostingerToGoogleCloud,
      importGoogleCloudToHostingerMySql,
      session,
      loginWithCredentials,
      loginWithWorkspaceAuth,
      logoutSession,
      signInWithGoogle,
      signOutUser,
      seedCloudFromLocal,
      resetDemoData,
      updateCompanyProfile,
      updateTileZoneCatalog,
      addCustomZoneToFlat,
      addCustomZoneToWholeFloor,
      addCustomZonesToWholeFloor,
      upsertFloorCommonAreas,
      renameFlatZone,
      removeFlatZone,
      addProject,
      updateProject,
      addTowerWithUnits,
      updateTower,
      addCustomFloorUnits,
      removeTower,
      removeFlat,
      updateFlatZone,
      rectifyFlatZoneIssue,
      addEmployee,
      updateEmployee,
      removeEmployeeWithBackup,
      restoreEmployeeBackup,
      deleteEmployeeBackupPermanently,
      addEmployeeDocument,
      deleteEmployeeDocument,
      deployEmployeeToSite,
      bulkAllocateEmployeesToTower,
      ensureEmployeeQrPass,
      assignWorkToFlat,
      completeAssignment,
      markAttendance,
      editLockedAttendance,
      punchAttendanceOut,
      bulkMarkAttendancePresent,
      deleteAttendanceRecord,
      addAdvance,
      bulkAddAdvances,
      addSundayWeeklyFoodBatch,
      reviewWeeklyFoodApproval,
      markAdvanceWhatsappShared,
      acknowledgeAdvance,
      recordAdvanceFollowUpSent,
      addExpense,
      reviewSupervisorExpense,
      deleteExpense,
      recordSettlement,
      deleteSettlement,
      updateAdvance,
      deleteAdvance,
      addDailySiteLog,
      deleteDailySiteLog,
      addBillingDocument,
      updateBillingDocument,
      convertBillingDocument,
      deleteBillingDocument,
      saveCompanyDocument,
      approveCompanyDocument,
      deleteCompanyDocument,
      sendTeamMessage,
      markTeamThreadRead,
      savePhotoInspectionReport,
      updatePhotoReportStatus,
      deletePhotoInspectionReport,
      deletePhotoReportItem,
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
      upsertFlatMaterialPlan,
      applyFlatMaterialTemplateToFlats,
      saveQcInspection,
      updateQcInspectionStatus,
      deleteQcInspection,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
