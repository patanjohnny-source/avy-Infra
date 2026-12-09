import React, { useEffect, useState } from 'react';
import {
  Building,
  Building2,
  CalendarCheck,
  Camera,
  ClipboardCheck,
  Cloud,
  FileSpreadsheet,
  FileText,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  ReceiptIndianRupee,
  ScrollText,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { StoreProvider, useStore } from './context/StoreContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { AppSection, DashboardView } from './components/DashboardView';
import { ProjectsFlatsView } from './components/ProjectsFlatsView';
import { WorkforceView } from './components/WorkforceView';
import { AttendancePayrollView } from './components/AttendancePayrollView';
import { ExpensesReportsView } from './components/ExpensesReportsView';
import { DailySiteLogView } from './components/DailySiteLogView';
import { BillingInvoicesView } from './components/BillingInvoicesView';
import { DocumentsOfficeView } from './components/DocumentsOfficeView';
import { GiveAdvanceModal } from './components/GiveAdvanceModal';
import { AssignWorkModal } from './components/AssignWorkModal';
import { WhatsappShareModal } from './components/WhatsappShareModal';
import { CompanySettingsModal } from './components/CompanySettingsModal';
import { LoginPage } from './components/LoginPage';
import { EmployeePortalView } from './components/EmployeePortalView';
import { AdminAccessModal } from './components/AdminAccessModal';
import { QrScannedProfileView } from './components/QrScannedProfileView';
import { GlobalHeaderSearch } from './components/GlobalHeaderSearch';
import { GoogleMapsProvider } from './components/GoogleMapsProvider';
import { ProjectLogsReportModal } from './components/ProjectLogsReportModal';
import { TeamMessengerView } from './components/TeamMessengerView';
import { PhotoReportsView, type PhotoReportLaunchContext } from './components/PhotoReportsView';
import { MachineryView } from './components/MachineryView';
import { QcInspectionView } from './components/QcInspectionView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { SecurityPortalRoot } from './components/security/SecurityPortalRoot';
import type { AdvanceType, TileZoneKey, WhatsappMessagePayload } from './types/avy';
import {
  canAccessWorkspaceSection,
  getScopedEmployees,
  getScopedFlats,
  getScopedProjects,
  getScopedTowers,
  isAdminSession,
  isEmployeeSession,
  isQcSession,
  isSupervisorSession,
} from './utils/authAccess';
import type { GlobalSearchResultItem } from './utils/globalSearch';
import { countUnreadMessengerMessages } from './utils/messenger';
import { parseQrScanParams } from './utils/qrProfile';
import {
  FIRESTORE_PRICING_URL,
  FIRESTORE_UPGRADE_URL,
  formatFirestoreQuotaNotice,
  isFirestoreQuotaError,
} from './lib/firebase';

interface WorkspaceErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

class WorkspaceErrorBoundary extends React.Component<
  { children: React.ReactNode },
  WorkspaceErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: unknown): WorkspaceErrorBoundaryState {
    return { hasError: true, error };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isQuota = isFirestoreQuotaError(this.state.error);
    return (
      <div
        role="alert"
        data-testid="workspace-error-boundary"
        className="min-h-screen flex items-center justify-center bg-slate-50 p-4 text-slate-900"
      >
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg shadow-sm p-6 space-y-4">
          <div className="space-y-1.5">
            <h1 className="font-display text-lg font-bold text-slate-900">
              {isQuota
                ? 'Firebase Daily Quota Limit Reached'
                : 'Workspace Interrupted'}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {isQuota
                ? formatFirestoreQuotaNotice()
                : 'Something unexpected interrupted the workspace view. Your local data remains preserved.'}
            </p>
            {isQuota && (
              <p className="text-xs text-slate-500 leading-relaxed">
                Free daily read quotas reset the next day at midnight Pacific Time. Review Spark plan limits under the Enterprise edition section or upgrade your database billing plan.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="px-4 py-2 text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800"
            >
              Resume Workspace
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
            >
              Reload Page
            </button>
            {isQuota && (
              <>
                <a
                  href={FIRESTORE_PRICING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200"
                >
                  Firestore Pricing &amp; Quota
                </a>
                <a
                  href={FIRESTORE_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 text-xs font-semibold text-amber-950 bg-amber-100 border border-amber-300 rounded-md hover:bg-amber-200"
                >
                  Upgrade Firebase Database
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
}

const SECTION_TITLES: Record<AppSection, string> = {
  overview: 'Site Operations Overview',
  projects: 'Projects, Towers & Flat Matrix',
  workforce: 'Workforce, IDs & Site Deployment',
  machinery: 'Machinery, Blades & Carbons Allotment',
  payroll: 'Attendance, Monthly Register & Payroll',
  expenses: 'Project & Tower Expenses, Food & Timelines',
  sitelogs: 'Daily Site Log & Tower Progress Journal',
  qc_checking: 'QC Floor & Flat Quality Checking',
  photo_reports: 'Curing & Site Issue Photo Marking Reports',
  messenger: 'Team & Site Communication Messenger',
  billing: 'Quotations, Invoices & Project Tax Organizer',
  documents: 'Documents Drive, Smart Generator & Office Suite',
};

function AppShell() {
  const {
    session,
    logoutSession,
    user,
    cloudConnected,
    cloudLoading,
    companyProfile,
    projects,
    towers,
    flats,
    employees,
    teamMessages,
    syncError,
    firestoreQuotaExceeded,
    firestoreUpgradeUrl,
    retryCloudSync,
    signInWithGoogle,
    signOutUser,
    seedCloudFromLocal,
    markAdvanceWhatsappShared,
    recordAdvanceFollowUpSent,
  } = useStore();
  const { isDark, toggleTheme } = useTheme();

  const companyName = companyProfile?.companyName || 'AVY INFRA';

  const [section, setSection] = useState<AppSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Global modal states
  const [advanceModalOpen, setAdvanceModalOpen] = useState(false);
  const [advanceEmpId, setAdvanceEmpId] = useState<string | undefined>(undefined);
  const [advanceDefaultType, setAdvanceDefaultType] = useState<AdvanceType | undefined>(undefined);

  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignFlatId, setAssignFlatId] = useState<string | undefined>(undefined);
  const [assignZoneKey, setAssignZoneKey] = useState<TileZoneKey | undefined>(undefined);
  const [assignEmpId, setAssignEmpId] = useState<string | undefined>(undefined);

  const [companySettingsOpen, setCompanySettingsOpen] = useState(false);
  const [adminAccessOpen, setAdminAccessOpen] = useState(false);
  const [projectLogsModalOpen, setProjectLogsModalOpen] = useState(false);
  const [projectLogsInitialId, setProjectLogsInitialId] = useState<string | undefined>(undefined);
  const [whatsappPayload, setWhatsappPayload] = useState<WhatsappMessagePayload | null>(null);
  const [preselectedAttCard, setPreselectedAttCard] = useState<
    { employeeId: string; nonce: number } | undefined
  >(undefined);
  const [preselectedProjectTarget, setPreselectedProjectTarget] = useState<
    { projectId?: string; towerId?: string; flatId?: string; nonce: number } | undefined
  >(undefined);
  const [preselectedWorkforceEmp, setPreselectedWorkforceEmp] = useState<
    { employeeId: string; nonce: number } | undefined
  >(undefined);
  const [preselectedPhotoReportDraft, setPreselectedPhotoReportDraft] = useState<
    PhotoReportLaunchContext | undefined
  >(undefined);

  const [locationSearch, setLocationSearch] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.search : ''
  );
  const [securityPortalOpen, setSecurityPortalOpen] = useState(false);

  useEffect(() => {
    const handlePop = () => {
      setLocationSearch(window.location.search);
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  useEffect(() => {
    if (session?.role === 'qc') {
      setSection('qc_checking');
    }
  }, [session?.role, session?.loginAt]);

  useEffect(() => {
    if (session && !isEmployeeSession(session) && !canAccessWorkspaceSection(session, section)) {
      setSection(isQcSession(session) ? 'qc_checking' : 'overview');
    }
  }, [session, section]);

  const openQrScanPreview = (scanUrl: string) => {
    try {
      const parsed = new URL(scanUrl, window.location.origin);
      const nextUrl = `${window.location.pathname}${parsed.search}`;
      window.history.pushState({}, '', nextUrl);
      setLocationSearch(parsed.search);
    } catch {
      const idx = scanUrl.indexOf('?');
      const q = idx >= 0 ? scanUrl.slice(idx) : '';
      window.history.pushState({}, '', `${window.location.pathname}${q}`);
      setLocationSearch(q);
    }
  };

  const exitQrScanView = () => {
    window.history.pushState({}, '', window.location.pathname);
    setLocationSearch('');
  };

  // 0. Public Read-Only Scanned QR Workforce Pass (bypasses login gate intentionally)
  if (parseQrScanParams(locationSearch).hasQrScanRoute) {
    return (
      <QrScannedProfileView
        search={locationSearch}
        onExitScanView={exitQrScanView}
      />
    );
  }

  // 0.5 Owner & Developer Source Code Security Portal
  if (securityPortalOpen) {
    return <SecurityPortalRoot onExitPortal={() => setSecurityPortalOpen(false)} />;
  }

  // 1. Show Login Page whenever no active workspace session exists
  if (!session) {
    return <LoginPage onOpenSecurityPortal={() => setSecurityPortalOpen(true)} />;
  }

  // 2. Employee Login -> Dedicated read-only personal Attendance, Payment & Advance Balance portal
  if (isEmployeeSession(session)) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-display font-bold text-slate-900 whitespace-nowrap">
              {companyName}
            </span>
            <span className="text-slate-300" aria-hidden="true">/</span>
            <span className="text-xs sm:text-sm text-slate-600 truncate">
              My Attendance, Payment &amp; Advance Balance
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              data-testid="employee-dark-mode-toggle"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              {isDark ? (
                <Sun className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-700" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{isDark ? 'Light' : 'Dark'}</span>
            </button>
            <span className="hidden sm:inline-flex items-center px-2.5 py-1 text-xs font-mono font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
              {session.empCode || 'EMPLOYEE'} · {session.displayName}
            </span>
            <button
              type="button"
              onClick={async () => {
                setSection('overview');
                await logoutSession();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Logout</span>
            </button>
          </div>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          <EmployeePortalView />
        </main>
      </div>
    );
  }

  const isAdmin = isAdminSession(session);
  const isSupervisor = isSupervisorSession(session);
  const isQc = isQcSession(session);
  const assignedTowers = getScopedTowers(session, towers);
  const assignedTowerLabel = assignedTowers.map((t) => t.name).join(', ') || 'Assigned Tower';
  const scopedSearchProjects = getScopedProjects(session, projects, towers);
  const scopedSearchFlats = getScopedFlats(session, flats);
  const scopedSearchEmployees = getScopedEmployees(session, employees);
  const unreadMessengerCount = countUnreadMessengerMessages({
    session,
    companyProfile,
    employees,
    messages: teamMessages,
  });

  const handleGlobalSearchSelect = (item: GlobalSearchResultItem) => {
    const nonce = Date.now();
    if (item.type === 'employee' && item.employeeId) {
      setPreselectedWorkforceEmp({ employeeId: item.employeeId, nonce });
      setSection('workforce');
      return;
    }
    if (item.type === 'flat' && item.flatId) {
      setPreselectedProjectTarget({
        projectId: item.projectId,
        towerId: item.towerId,
        flatId: item.flatId,
        nonce,
      });
      setSection('projects');
      return;
    }
    if (item.type === 'project' && item.projectId) {
      setPreselectedProjectTarget({
        projectId: item.projectId,
        nonce,
      });
      setSection('projects');
    }
  };

  const openProjectLogsReport = (projectId?: string) => {
    setProjectLogsInitialId(projectId);
    setProjectLogsModalOpen(true);
  };

  const navItems: { id: AppSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = (
    [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'projects', label: isSupervisor ? 'Tower & Flats' : 'Projects & Flats', icon: Building2 },
      { id: 'workforce', label: isSupervisor ? 'Tower Crew & IDs' : 'Workforce & IDs', icon: Users },
      { id: 'machinery', label: 'Machinery & Tools', icon: Wrench },
      { id: 'payroll', label: isSupervisor ? 'Attendance & Food' : 'Attendance & Payroll', icon: CalendarCheck },
      { id: 'expenses', label: 'Expenses & Timelines', icon: ReceiptIndianRupee },
      { id: 'billing', label: 'Invoices & Quotes', icon: FileSpreadsheet },
      { id: 'documents', label: 'Docs & Letters', icon: FileText },
      { id: 'sitelogs', label: 'Daily Site Log', icon: ScrollText },
      { id: 'qc_checking', label: 'QC Checking', icon: ClipboardCheck },
      { id: 'photo_reports', label: 'Photo Marking', icon: Camera },
      { id: 'messenger', label: 'Team Messenger', icon: MessageSquare },
    ] as const
  ).filter((item) => canAccessWorkspaceSection(session, item.id));

  const openGiveAdvance = (employeeId?: string, advanceType?: AdvanceType) => {
    setAdvanceEmpId(employeeId);
    setAdvanceDefaultType(advanceType);
    setAdvanceModalOpen(true);
  };

  const openAssignWork = (opts?: {
    flatId?: string;
    zoneKey?: TileZoneKey;
    employeeId?: string;
  }) => {
    setAssignFlatId(opts?.flatId);
    setAssignZoneKey(opts?.zoneKey);
    setAssignEmpId(opts?.employeeId);
    setAssignModalOpen(true);
  };

  const handleNavigate = (next: AppSection) => {
    setSection(next);
    setMobileMenuOpen(false);
  };

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    setSection('overview');
    await logoutSession();
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 bg-slate-900 text-slate-100 border-r border-slate-800">
        <div className="px-6 py-5 border-b border-slate-800 shrink-0">
          <div className="font-display text-lg font-bold tracking-tight text-white truncate">
            {companyName}
          </div>
          <div className="text-xs text-slate-400 mt-0.5 truncate">
            {isAdmin
              ? 'Admin Full Control'
              : isQc
                ? 'QC Floor & Flat Checking'
                : `Supervisor · ${assignedTowerLabel}`}
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Main Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-orange-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {item.id === 'messenger' && unreadMessengerCount > 0 && (
                  <span className="ml-auto px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-full bg-orange-500 text-white">
                    {unreadMessengerCount}
                  </span>
                )}
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-slate-800 space-y-1">
            <button
              type="button"
              data-testid="sidebar-settings-button"
              onClick={() => setCompanySettingsOpen(true)}
              className="w-full flex items-center gap-3 px-3 py-2 text-xs font-medium text-slate-300 rounded-md hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap"
            >
              {isAdmin ? (
                <Building className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{isAdmin ? 'Settings & Company' : 'Display & Settings'}</span>
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setAdminAccessOpen(true)}
                  className="w-full flex items-center gap-3 px-3 py-2 text-xs font-medium text-slate-300 rounded-md hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap"
                >
                  <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Role &amp; Login Access</span>
                </button>
                <button
                  type="button"
                  data-testid="sidebar-security-portal-btn"
                  onClick={() => setSecurityPortalOpen(true)}
                  className="w-full flex items-center gap-3 px-3 py-2 text-xs font-medium text-amber-300 rounded-md hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap"
                >
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Source &amp; Dev Security</span>
                </button>
              </>
            )}
            <PWAInstallButton variant="sidebar" />
          </div>
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-2.5">
          <div className="px-2.5 py-2 rounded bg-slate-800/80 border border-slate-700/80 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-orange-300">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isAdmin ? 'Admin' : isQc ? 'QC Inspector' : 'Supervisor'}</span>
              {session.empCode && <span className="font-mono text-slate-300">({session.empCode})</span>}
            </div>
            <div className="text-xs font-medium text-white truncate">{session.displayName}</div>
            {isSupervisor && (
              <div className="text-[11px] text-slate-400 truncate">{assignedTowerLabel}</div>
            )}
          </div>

          {isAdmin && (
            cloudConnected && user ? (
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-400 truncate" title={user.email || ''}>
                  Cloud: {user.email}
                </div>
                {projects.length === 0 && !cloudLoading && (
                  <button
                    type="button"
                    onClick={() => {
                      void seedCloudFromLocal().catch(() => {});
                    }}
                    className="w-full px-3 py-1.5 text-xs font-medium text-white bg-slate-800 border border-slate-700 rounded hover:bg-slate-700"
                  >
                    Import Starter Site Data
                  </button>
                )}
                <button
                  type="button"
                  onClick={signOutUser}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-700 rounded hover:bg-slate-800"
                >
                  <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Disconnect Cloud</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 transition-colors"
              >
                <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign In for Cloud Sync</span>
              </button>
            )
          )}

          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-800 border border-slate-700 rounded-md hover:bg-red-900/60 hover:border-red-700 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            data-testid="mobile-drawer"
            className="relative w-72 max-w-[85vw] h-full max-h-[100dvh] bg-slate-900 text-slate-100 flex flex-col z-50 overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 shrink-0">
              <div className="min-w-0">
                <div className="font-display text-lg font-bold text-white truncate">{companyName}</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {isAdmin ? 'Admin Access' : isQc ? 'QC Checking' : `Sup · ${assignedTowerLabel}`}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-300 hover:text-white rounded-md hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav
              className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 space-y-1"
              aria-label="Mobile Navigation"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md ${
                      active
                        ? 'bg-orange-700 text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {item.id === 'messenger' && unreadMessengerCount > 0 && (
                      <span className="ml-auto px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-full bg-orange-500 text-white">
                        {unreadMessengerCount}
                      </span>
                    )}
                  </button>
                );
              })}

              <div className="pt-2 mt-2 border-t border-slate-800 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setCompanySettingsOpen(true);
                  }}
                  className="w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-300 rounded-md hover:bg-slate-800 hover:text-white"
                >
                  {isAdmin ? (
                    <Building className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{isAdmin ? 'Settings & Company' : 'Display & Settings'}</span>
                </button>
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setAdminAccessOpen(true);
                      }}
                      className="w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-slate-300 rounded-md hover:bg-slate-800 hover:text-white"
                    >
                      <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Role &amp; Login Access</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setSecurityPortalOpen(true);
                      }}
                      className="w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-amber-300 rounded-md hover:bg-slate-800 hover:text-white"
                    >
                      <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Source &amp; Dev Security</span>
                    </button>
                  </>
                )}
                <div className="pt-1">
                  <PWAInstallButton
                    variant="sidebar"
                    onOpenCallback={() => setMobileMenuOpen(false)}
                  />
                </div>
              </div>
            </nav>
            <div className="shrink-0 p-4 border-t border-slate-800 space-y-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {isAdmin && (
                cloudConnected && user ? (
                  <button
                    type="button"
                    onClick={signOutUser}
                    className="w-full min-h-[40px] px-3 py-2 text-xs font-medium text-slate-200 border border-slate-700 rounded hover:bg-slate-800"
                  >
                    Disconnect Cloud ({user.email})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={signInWithGoogle}
                    className="w-full min-h-[40px] px-3 py-2 text-xs font-medium text-white bg-slate-800 border border-slate-700 rounded hover:bg-slate-700"
                  >
                    Sign In for Cloud Sync
                  </button>
                )
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-800 border border-slate-700 rounded hover:bg-red-900/60"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="truncate">Logout ({session.displayName})</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-3 sm:px-6 lg:px-8">
          <div className="h-14 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                data-testid="mobile-menu-trigger"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden min-h-[44px] min-w-[44px] -ml-2 inline-flex items-center justify-center text-slate-700 hover:text-slate-900 rounded-md shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="lg:hidden min-w-0">
                <div className="font-display font-bold text-sm text-slate-900 truncate">
                  {companyName}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {SECTION_TITLES[section]}
                </div>
              </div>
              <div className="hidden 2xl:flex items-center gap-2 text-sm truncate">
                <span className="font-semibold text-slate-900 whitespace-nowrap">{companyName}</span>
                <span className="text-slate-400" aria-hidden="true">/</span>
                <span className="text-slate-600 truncate max-w-[180px]">
                  {isSupervisor ? `${assignedTowerLabel} · ` : ''}
                  {SECTION_TITLES[section]}
                </span>
              </div>
            </div>

            <div className="hidden md:flex flex-1 justify-center md:justify-start 2xl:justify-center min-w-[220px] max-w-md">
              <GlobalHeaderSearch
                projects={scopedSearchProjects}
                towers={assignedTowers}
                flats={scopedSearchFlats}
                employees={scopedSearchEmployees}
                onSelectResult={handleGlobalSearchSelect}
              />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span
                className={`hidden 2xl:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap ${
                  isAdmin
                    ? 'bg-slate-100 text-slate-800 border-slate-300'
                    : isQc
                      ? 'bg-sky-50 text-sky-900 border-sky-300'
                      : 'bg-amber-50 text-amber-900 border-amber-300'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isAdmin
                    ? `Admin: ${session.displayName}`
                    : isQc
                      ? `QC: ${session.displayName}`
                      : `Supervisor: ${session.displayName}`}
                </span>
              </span>

              {!isQc && (
                <button
                  type="button"
                  data-testid="topbar-project-logs-report-btn"
                  onClick={() => openProjectLogsReport()}
                  aria-label="Open Project Logs Summary Report"
                  className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 whitespace-nowrap"
                >
                  <ScrollText className="w-3.5 h-3.5 text-orange-700" aria-hidden="true" />
                  <span>Logs Report</span>
                </button>
              )}

              <PWAInstallButton variant="topbar" />

              <button
                type="button"
                data-testid="topbar-settings-button"
                onClick={() => setCompanySettingsOpen(true)}
                aria-label="Open settings menu"
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 whitespace-nowrap"
              >
                <Settings className="w-4 h-4 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Settings</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAdminAccessOpen(true)}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Access &amp; PINs</span>
                </button>
              )}

              {!isQc && (
                <button
                  type="button"
                  onClick={() => openGiveAdvance()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 transition-colors whitespace-nowrap"
                >
                  <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Advance</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleLogout}
                aria-label="Logout of workspace"
                className="hidden sm:inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Logout</span>
              </button>
            </div>
          </div>

          <div className="md:hidden pb-2.5">
            <GlobalHeaderSearch
              projects={scopedSearchProjects}
              towers={assignedTowers}
              flats={scopedSearchFlats}
              employees={scopedSearchEmployees}
              onSelectResult={handleGlobalSearchSelect}
            />
          </div>
        </header>

        {/* Sync Banner if empty cloud workspace or error */}
        {syncError && isAdmin && (
          <div
            role="alert"
            data-testid="cloud-sync-alert-banner"
            className={`mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 text-xs rounded-md border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
              firestoreQuotaExceeded
                ? 'text-amber-950 bg-amber-50 border-amber-300'
                : 'text-red-800 bg-red-50 border-red-200'
            }`}
          >
            <div className="space-y-1">
              <div className="font-semibold">
                {firestoreQuotaExceeded
                  ? 'Firebase Daily Read Quota Reached — Running Safely on Local / MySQL Storage'
                  : 'Cloud Sync Notice'}
              </div>
              <p className="leading-relaxed">{syncError}</p>
            </div>
            {firestoreQuotaExceeded && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="retry-cloud-sync-btn"
                  onClick={retryCloudSync}
                  className="px-3 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-400 rounded hover:bg-amber-100 whitespace-nowrap"
                >
                  Retry Cloud Sync
                </button>
                <a
                  href={FIRESTORE_PRICING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 text-xs font-medium text-amber-950 bg-amber-100 border border-amber-300 rounded hover:bg-amber-200 whitespace-nowrap"
                >
                  Spark Plan &amp; Quota Info
                </a>
                <a
                  href={firestoreUpgradeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-orange-700 rounded hover:bg-orange-800 whitespace-nowrap"
                >
                  Upgrade Firebase Database
                </a>
              </div>
            )}
          </div>
        )}

        {isAdmin && cloudConnected && projects.length === 0 && !cloudLoading && (
          <div className="mx-4 sm:mx-6 lg:mx-8 mt-4 p-4 bg-white border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-slate-700">
              Your Firebase cloud workspace is empty. Load the AVY INFRA starter projects, flats, and workforce or start adding your own.
            </div>
            <button
              type="button"
              onClick={() => {
                void seedCloudFromLocal().catch(() => {});
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-orange-700 rounded-md hover:bg-orange-800 whitespace-nowrap"
            >
              Load Starter Site Data to Cloud
            </button>
          </div>
        )}

        {/* Active View Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-[1400px] w-full mx-auto">
          {section === 'overview' && (
            <DashboardView
              onNavigate={handleNavigate}
              onOpenGiveAdvance={(empId) => openGiveAdvance(empId)}
              onOpenAssignWork={() => openAssignWork()}
              onOpenCompanySettings={isAdmin ? () => setCompanySettingsOpen(true) : undefined}
              onTriggerWhatsapp={(p) => setWhatsappPayload(p)}
            />
          )}

          {section === 'projects' && (
            <ProjectsFlatsView
              preselectedTarget={preselectedProjectTarget}
              onOpenAssignWork={(flatId, zoneKey) => openAssignWork({ flatId, zoneKey })}
              onOpenProjectLogsReport={openProjectLogsReport}
              onOpenPhotoReport={(ctx) => {
                setPreselectedPhotoReportDraft({ ...ctx, nonce: Date.now() });
                setSection('photo_reports');
              }}
              onTriggerWhatsapp={(p) => setWhatsappPayload(p)}
              onPreviewQrProfile={openQrScanPreview}
            />
          )}

          {section === 'workforce' && (
            <WorkforceView
              preselectedEmployee={preselectedWorkforceEmp}
              onOpenGiveAdvance={(empId) => openGiveAdvance(empId)}
              onOpenAssignWork={(empId) => openAssignWork({ employeeId: empId })}
              onOpenEmployeeAttendanceCard={(empId) => {
                setPreselectedAttCard({ employeeId: empId, nonce: Date.now() });
                setSection('payroll');
              }}
              onOpenCompanySettings={() => setCompanySettingsOpen(true)}
              onTriggerWhatsapp={(p) => setWhatsappPayload(p)}
              onPreviewQrProfile={openQrScanPreview}
            />
          )}

          {section === 'machinery' && canAccessWorkspaceSection(session, 'machinery') && (
            <MachineryView />
          )}

          {section === 'qc_checking' && canAccessWorkspaceSection(session, 'qc_checking') && (
            <QcInspectionView />
          )}

          {section === 'payroll' && (
            <AttendancePayrollView
              preselectedEmployeeCard={preselectedAttCard}
              onOpenGiveAdvance={(empId, advType) => openGiveAdvance(empId, advType)}
              onTriggerWhatsapp={(p) => setWhatsappPayload(p)}
            />
          )}

          {section === 'expenses' && (
            <ExpensesReportsView
              onTriggerWhatsapp={(p) => setWhatsappPayload(p)}
              onOpenCompanySettings={() => setCompanySettingsOpen(true)}
            />
          )}

          {isAdmin && section === 'billing' && (
            <BillingInvoicesView onTriggerWhatsapp={(p) => setWhatsappPayload(p)} />
          )}

          {isAdmin && section === 'documents' && (
            <DocumentsOfficeView onTriggerWhatsapp={(p) => setWhatsappPayload(p)} />
          )}

          {section === 'sitelogs' && (
            <DailySiteLogView
              onOpenProjectLogsReport={openProjectLogsReport}
              onOpenPhotoReports={() => setSection('photo_reports')}
            />
          )}

          {section === 'photo_reports' && (
            <PhotoReportsView initialLaunchContext={preselectedPhotoReportDraft} />
          )}

          {section === 'messenger' && <TeamMessengerView />}
        </main>
      </div>

      {/* Mobile Android Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Quick Navigation"
        data-testid="mobile-bottom-nav"
        className={`lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid ${
          isQc ? 'grid-cols-4' : 'grid-cols-5'
        } min-h-[60px] pb-[env(safe-area-inset-bottom)] px-1`}
      >
        {(
          isQc
            ? ([
                { id: 'qc_checking' as AppSection, label: 'QC Check', icon: ClipboardCheck },
                { id: 'projects' as AppSection, label: 'Flats', icon: Building2 },
                { id: 'photo_reports' as AppSection, label: 'Photos', icon: Camera },
              ] as const)
            : ([
                { id: 'overview' as AppSection, label: 'Home', icon: LayoutDashboard },
                { id: 'projects' as AppSection, label: 'Flats', icon: Building2 },
                { id: 'payroll' as AppSection, label: 'Attendance', icon: CalendarCheck },
                { id: 'messenger' as AppSection, label: 'Chat', icon: MessageSquare },
              ] as const)
        )
          .filter((item) => canAccessWorkspaceSection(session, item.id))
          .map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'text-orange-700 dark:text-orange-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
                {item.id === 'messenger' && unreadMessengerCount > 0 && (
                  <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 flex items-center justify-center text-[9px] font-mono font-bold rounded-full bg-orange-600 text-white">
                    {unreadMessengerCount}
                  </span>
                )}
              </button>
            );
          })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open all modules menu"
          className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
        >
          <Menu className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Menu</span>
        </button>
      </nav>

      {/* Global Modals */}
      <GiveAdvanceModal
        isOpen={advanceModalOpen}
        preselectedEmployeeId={advanceEmpId}
        preselectedAdvanceType={advanceDefaultType}
        onClose={() => setAdvanceModalOpen(false)}
        onTriggerWhatsapp={(p) => setWhatsappPayload(p)}
      />

      <AssignWorkModal
        isOpen={assignModalOpen}
        preselectedFlatId={assignFlatId}
        preselectedZoneKey={assignZoneKey}
        preselectedEmployeeId={assignEmpId}
        onClose={() => setAssignModalOpen(false)}
      />

      <CompanySettingsModal
        isOpen={companySettingsOpen}
        onClose={() => setCompanySettingsOpen(false)}
        canEditCompany={isAdmin}
      />

      {isAdmin && (
        <AdminAccessModal
          isOpen={adminAccessOpen}
          onClose={() => setAdminAccessOpen(false)}
        />
      )}

      <WhatsappShareModal
        payload={whatsappPayload}
        onClose={() => setWhatsappPayload(null)}
        onShared={(advId, followUpAdvId) => {
          if (advId) {
            markAdvanceWhatsappShared(advId);
          }
          if (followUpAdvId) {
            recordAdvanceFollowUpSent(followUpAdvId);
          }
        }}
      />

      <ProjectLogsReportModal
        isOpen={projectLogsModalOpen}
        initialProjectId={projectLogsInitialId}
        onClose={() => setProjectLogsModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  return (
    <ThemeProvider>
      <GoogleMapsProvider>
        <StoreProvider>
          {gmpQuotaExceeded && (
            <div
              role="alert"
              data-testid="gmp-quota-exceeded-banner"
              className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm"
            >
              <span>
                Google Maps Platform quota reached. If you are the app owner, visit{' '}
                <a
                  href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-amber-950 hover:text-amber-800"
                >
                  maps developer site
                </a>{' '}
                for instructions to update your account.
              </span>
            </div>
          )}
          <WorkspaceErrorBoundary>
            <AppShell />
          </WorkspaceErrorBoundary>
          <OfflineIndicator />
        </StoreProvider>
      </GoogleMapsProvider>
    </ThemeProvider>
  );
}
