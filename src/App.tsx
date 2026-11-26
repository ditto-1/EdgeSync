import { useCallback, useEffect, useState } from 'react';
import { SessionLock } from './components/SessionLock.tsx'
import { AnimatePresence } from 'motion/react';
import { StartupSplash } from './components/StartupSplash.tsx';

import {
  Bell,
  CheckCircle2,
  CloudOff,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Server,
  Settings,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { AuthView } from './components/AuthView.tsx';
import { OverviewScreen } from './components/OverviewScreen.tsx';
import { PatientRecordScreen } from './components/PatientRecordScreen.tsx';
import { PatientsScreen } from './components/PatientsScreen.tsx';
import { SettingsScreen } from './components/SettingsScreen.tsx';
import { SyncCentreScreen } from './components/SyncCentreScreen.tsx';
import { dataService, formatUserRoles, userHasRole } from './services/dataService.ts';
import type { StaffUser, SystemStatus } from './types.ts';

type NavSection = 'overview' | 'patients' | 'sync' | 'settings';

const INITIAL_STATUS: SystemStatus = {
  localServerReachable: true,
  cloudReachable: true,
  browserOnline: true,
  lastSuccessfulSync: null,
  pendingCount: 0,
  syncedCount: 0,
  failedCount: 0,
  conflictCount: 0,
  pendingApprovalCount: 0,
  demoState: {
    simulateCloudOffline: false,
    simulateLocalOffline: false,
    failNextSync: false,
  },
};

export default function App() {
  const [showStartupSplash, setShowStartupSplash] = useState(true);
  const finishStartupSplash = useCallback(() => {
    setShowStartupSplash(false);
  }, []);
  const [initializing, setInitializing] = useState(true);
  const [currentUser, setCurrentUser] = useState<StaffUser | null>(null);
  const [hospitalInfo, setHospitalInfo] = useState({
    hospitalName: 'Kaveri Taluk Hospital',
    siteId: 'KTH-TN-04',
  });
  const [systemStatus, setSystemStatus] = useState<SystemStatus>(INITIAL_STATUS);

  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [initialAppointmentId, setInitialAppointmentId] = useState<string | null>(null);
  const [initialOpenVisit, setInitialOpenVisit] = useState(false);
  const [patientsInitialQuery, setPatientsInitialQuery] = useState('');
  const [patientsOpenRegister, setPatientsOpenRegister] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const refreshConnectivity = useCallback(async () => {
    const status = await dataService.checkConnectivity();
    setSystemStatus(status);
  }, []);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const [status, session] = await Promise.all([
          dataService.checkConnectivity(),
          dataService.restoreSession().catch(() => null),
        ]);
        if (!mounted) return;
        setSystemStatus(status);
        if (session) {
          setCurrentUser(session.user);
          setHospitalInfo(session.hospital);
        }
      } finally {
        if (mounted) setInitializing(false);
      }
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      void refreshConnectivity();
    }, 8000);
    return () => clearInterval(timer);
  }, [refreshConnectivity]);

  async function handleLogout() {
    await dataService.logout();
    setCurrentUser(null);
    setSelectedPatientId(null);
    setInitialAppointmentId(null);
    setInitialOpenVisit(false);
    setActiveNav('overview');
  }

  function handleNavigatePatients(initialQuery = '', openRegister = false) {
    setSelectedPatientId(null);
    setInitialAppointmentId(null);
    setInitialOpenVisit(false);
    setPatientsInitialQuery(initialQuery);
    setPatientsOpenRegister(openRegister);
    setActiveNav('patients');
    setMobileMenuOpen(false);
  }

  function handleOpenPatientRecord(
    patientId: string,
    options?: { openVisit?: boolean; appointmentId?: string | null }
  ) {
    setSelectedPatientId(patientId);
    setInitialOpenVisit(Boolean(options?.openVisit));
    setInitialAppointmentId(options?.appointmentId ?? null);
    setActiveNav('patients');
    setMobileMenuOpen(false);
  }

  if (showStartupSplash || initializing) {
    return (
      <AnimatePresence>
        {showStartupSplash ? (
          <StartupSplash
            key="startup"
            onComplete={finishStartupSplash}
          />
        ) : (
          <div
            key="connecting"
            role="status"
            className="fixed inset-0 flex items-center justify-center bg-[#0F1E36] text-sm text-slate-200"
          >
            Connecting to hospital local server…
          </div>
        )}
      </AnimatePresence>
    );
  }

  if (!currentUser) {
    return (
      <AuthView
        systemStatus={systemStatus}
        onRefreshStatus={refreshConnectivity}
        onLoginSuccess={({ user, hospital }) => {
          setCurrentUser(user);
          setHospitalInfo(hospital);
          setActiveNav('overview');
          setSelectedPatientId(null);
          void refreshConnectivity();
        }}
      />
    );
  }

  const isAdmin = userHasRole(currentUser, 'Administrator');
  const pendingApprovalCount = isAdmin ? (systemStatus.pendingApprovalCount ?? 0) : 0;
  const roleLabel = formatUserRoles(currentUser);

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'patients', label: 'Patients', icon: Users },
    {
      id: 'sync',
      label: 'Sync Centre',
      icon: RefreshCw,
      badge:
        systemStatus.pendingCount + systemStatus.failedCount + systemStatus.conflictCount,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      badge: pendingApprovalCount > 0 ? pendingApprovalCount : undefined,
    },
  ];

  const pageTitle = selectedPatientId
    ? `Patient Record · ${selectedPatientId}`
    : activeNav === 'overview'
      ? 'Overview'
      : activeNav === 'patients'
        ? 'Patients'
        : activeNav === 'sync'
          ? 'Sync Centre'
          : 'Settings';

  const showCloudOfflineBanner =
    systemStatus.localServerReachable && !systemStatus.cloudReachable;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <SessionLock/>
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-950/40 z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Compact Deep Navy Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-62 bg-[#0F1E36] text-slate-100 flex flex-col justify-between shrink-0 transition-transform duration-150 lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="px-5 py-5 border-b border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-teal-600 flex items-center justify-center font-bold text-sm text-white shrink-0">
                ES
              </div>
              <div>
                <div className="text-sm font-bold tracking-tight text-white">EdgeSync India</div>
                <div className="text-[11px] font-mono text-slate-300">{hospitalInfo.siteId}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="lg:hidden p-1 text-slate-300 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav aria-label="Primary navigation" className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveNav(item.id);
                    setSelectedPatientId(null);
                    setInitialOpenVisit(false);
                    setInitialAppointmentId(null);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="font-mono text-xs font-semibold text-amber-300 tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* User Footer + Logout */}
        <div className="p-4 border-t border-slate-800/80 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-white truncate">{currentUser.name}</div>
            <div className="text-slate-300 mt-0.5 truncate">
              {roleLabel} · <span className="font-mono">{currentUser.staffId}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 truncate">
                  {hospitalInfo.hospitalName} · {hospitalInfo.siteId}
                </div>
                <h1 className="text-lg font-bold text-slate-900 truncate">{pageTitle}</h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs">
              {pendingApprovalCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPatientId(null);
                    setActiveNav('settings');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                >
                  <Bell className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                  <span className="tabular-nums">
                    {pendingApprovalCount} staff join {pendingApprovalCount === 1 ? 'request' : 'requests'}
                  </span>
                </button>
              )}

              {/* Separate Local Server Indicator */}
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                {systemStatus.localServerReachable ? (
                  <>
                    <Server className="w-4 h-4 text-green-700 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-green-800">Local server: Connected</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
                    <span className="font-semibold text-red-700">Local server: Unavailable</span>
                  </>
                )}
              </div>

              {/* Separate Cloud Sync Indicator */}
              <button
                type="button"
                onClick={() => {
                  setSelectedPatientId(null);
                  setActiveNav('sync');
                }}
                className="flex items-center gap-1.5 whitespace-nowrap hover:underline cursor-pointer"
              >
                {!systemStatus.cloudReachable ? (
                  <>
                    <CloudOff className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-amber-800">
                      Cloud: Offline
                      {systemStatus.pendingCount > 0 ? ` · ${systemStatus.pendingCount} pending` : ''}
                    </span>
                  </>
                ) : systemStatus.conflictCount > 0 || systemStatus.failedCount > 0 ? (
                  <>
                    <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
                    <span className="font-semibold text-red-700">
                      Cloud sync: Attention required
                    </span>
                  </>
                ) : systemStatus.pendingCount > 0 ? (
                  <>
                    <RefreshCw className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-amber-800 tabular-nums">
                      Cloud sync: {systemStatus.pendingCount} pending
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-green-800">Cloud: Synced</span>
                  </>
                )}
              </button>

              {/* Current User */}
              <div className="hidden sm:block pl-4 border-l border-slate-200 text-right whitespace-nowrap">
                <span className="font-semibold text-slate-900">{currentUser.name}</span>
                <span className="text-slate-500"> · {roleLabel}</span>
              </div>
            </div>
          </div>
        </header>

        {/* Calm Banner when Cloud is Unreachable but Local Server Works */}
        {showCloudOfflineBanner && (
          <div
            role="status"
            className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2.5 text-sm text-amber-950"
          >
            <div className="max-w-7xl mx-auto flex items-center gap-2.5">
              <CloudOff className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>
                Internet unavailable. You can continue working. Changes saved here will sync when the connection returns.
              </span>
            </div>
          </div>
        )}

        {/* Local Server Outage Banner */}
        {!systemStatus.localServerReachable && (
          <div
            role="alert"
            className="bg-red-50 border-b border-red-200 px-4 sm:px-6 py-2.5 text-sm text-red-950"
          >
            <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
                <span className="font-medium">
                  Hospital server unavailable. Changes cannot be saved until the local server connection is restored.
                </span>
              </div>
              {systemStatus.demoState.simulateLocalOffline && (
                <button
                  type="button"
                  onClick={async () => {
                    await dataService.updateDemoState({ simulateLocalOffline: false });
                    await refreshConnectivity();
                  }}
                  className="rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer"
                >
                  Restore simulated local server
                </button>
              )}
            </div>
          </div>
        )}

        {/* Active Screen Viewport */}
        <main className="flex-1 px-4 sm:px-6 py-6">
          <div className="max-w-7xl mx-auto">
            {activeNav === 'overview' && (
              <OverviewScreen
                currentUser={currentUser}
                systemStatus={systemStatus}
                onNavigatePatients={handleNavigatePatients}
                onOpenPatientRecord={handleOpenPatientRecord}
                onOpenSyncCentre={() => {
                  setSelectedPatientId(null);
                  setActiveNav('sync');
                }}
                onOpenSettings={() => {
                  setSelectedPatientId(null);
                  setActiveNav('settings');
                }}
                onStatusRefresh={refreshConnectivity}
              />
            )}

            {activeNav === 'patients' && !selectedPatientId && (
              <PatientsScreen
                currentUser={currentUser}
                systemStatus={systemStatus}
                initialQuery={patientsInitialQuery}
                initialOpenRegister={patientsOpenRegister}
                onConsumeInitialFlags={() => {
                  setPatientsInitialQuery('');
                  setPatientsOpenRegister(false);
                }}
                onOpenPatientRecord={(id) => handleOpenPatientRecord(id)}
                onStatusRefresh={refreshConnectivity}
              />
            )}

            {activeNav === 'patients' && selectedPatientId && (
              <PatientRecordScreen
                patientId={selectedPatientId}
                currentUser={currentUser}
                systemStatus={systemStatus}
                initialOpenVisit={initialOpenVisit}
                initialAppointmentId={initialAppointmentId}
                onBack={() => {
                  setSelectedPatientId(null);
                  setInitialOpenVisit(false);
                  setInitialAppointmentId(null);
                }}
                onStatusRefresh={refreshConnectivity}
              />
            )}

            {activeNav === 'sync' && (
              <SyncCentreScreen
                currentUser={currentUser}
                systemStatus={systemStatus}
                onStatusRefresh={refreshConnectivity}
                onOpenPatientRecord={(id) => handleOpenPatientRecord(id)}
              />
            )}

            {activeNav === 'settings' && (
              <SettingsScreen
                currentUser={currentUser}
                systemStatus={systemStatus}
                onStatusRefresh={refreshConnectivity}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
