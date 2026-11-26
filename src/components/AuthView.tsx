import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  CloudOff,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Server,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import hospitalBackdrop from '../assets/images/rural_hospital_backdrop_1795340107889.jpg';
import { dataService, ServiceError } from '../services/dataService.ts';
import type {
  HospitalSite,
  RegisterHospitalResponse,
  StaffUser,
  SystemStatus,
} from '../types.ts';

interface AuthViewProps {
  systemStatus: SystemStatus;
  onRefreshStatus: () => Promise<void>;
  onLoginSuccess: (payload: {
    user: StaffUser;
    hospital: { hospitalName: string; siteId: string };
  }) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Doctor',
    name: 'Dr. Ananya Deshmukh',
    identifier: 'dr.ananya@kaveritaluk.org',
    staffId: 'STF-101',
    note: 'Full clinical access, patient registration & visit notes',
  },
  {
    label: 'Receptionist',
    name: 'Ramesh Kulkarni',
    identifier: 'ramesh.desk@kaveritaluk.org',
    staffId: 'STF-102',
    note: 'Registration & demographics only · Clinical notes restricted',
  },
  {
    label: 'Administrator',
    name: 'Meera Sundaram',
    identifier: 'admin.meera@kaveritaluk.org',
    staffId: 'STF-103',
    note: 'Staff invitations, hospital settings & Sync Centre',
  },
];

const FACILITY_TYPES = [
  'Primary Health Centre (PHC)',
  'Community Health Centre (CHC)',
  'Taluk Hospital',
  'District Hospital',
  'Rural Clinic',
];

const WORKSTATION_SITE_KEY = 'edgesync_workstation_site';

interface WorkstationSite {
  siteId: string;
  hospitalName: string;
  districtState?: string;
}

function loadSavedWorkstationSite(): WorkstationSite | null {
  try {
    const raw = localStorage.getItem(WORKSTATION_SITE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkstationSite>;
    if (parsed && typeof parsed.siteId === 'string' && typeof parsed.hospitalName === 'string') {
      return {
        siteId: parsed.siteId,
        hospitalName: parsed.hospitalName,
        districtState: parsed.districtState,
      };
    }
  } catch {
    // Ignore storage read issues
  }
  return null;
}

function saveWorkstationSite(site: WorkstationSite | null): void {
  try {
    if (!site) {
      localStorage.removeItem(WORKSTATION_SITE_KEY);
    } else {
      localStorage.setItem(WORKSTATION_SITE_KEY, JSON.stringify(site));
    }
  } catch {
    // Ignore storage write issues
  }
}

export function AuthView({ systemStatus, onRefreshStatus, onLoginSuccess }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'signup' | 'reset' | 'register_hospital'>('login');
  const [backdropError, setBackdropError] = useState(false);
  const [activeSheet, setActiveSheet] = useState<'demo' | 'simulation' | null>(null);

  // Hospital terminal list + optional site code verification
  const [hospitals, setHospitals] = useState<HospitalSite[]>([]);
  const [workstationSite, setWorkstationSite] = useState<WorkstationSite | null>(() =>
    loadSavedWorkstationSite()
  );
  const [editingSiteCode, setEditingSiteCode] = useState(false);
  const [siteCodeInput, setSiteCodeInput] = useState(() => loadSavedWorkstationSite()?.siteId ?? '');
  const [siteLookupBusy, setSiteLookupBusy] = useState(false);
  const [siteLookupError, setSiteLookupError] = useState<string | null>(null);

  // Login state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [signupSuccessBanner, setSignupSuccessBanner] = useState<string | null>(null);

  // Staff signup state
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [invitationCode, setInvitationCode] = useState('');
  const [signupLoading, setSignupLoading] = useState(false);
  const [signupError, setSignupError] = useState<string | null>(null);

  // Hospital registration state
  const [hospitalName, setHospitalName] = useState('');
  const [hospitalType, setHospitalType] = useState(FACILITY_TYPES[0]);
  const [districtState, setDistrictState] = useState('');
  const [preferredSiteCode, setPreferredSiteCode] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [registerHospitalLoading, setRegisterHospitalLoading] = useState(false);
  const [registerHospitalError, setRegisterHospitalError] = useState<string | null>(null);
  const [onboardingResult, setOnboardingResult] = useState<RegisterHospitalResponse | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Password reset state
  const [resetEmail, setResetEmail] = useState('');
  const [resetCodeSent, setResetCodeSent] = useState<string | null>(null);
  const [resetCodeInput, setResetCodeInput] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const localAvailable = systemStatus.localServerReachable;
  const cloudAvailable = systemStatus.cloudReachable;

  useEffect(() => {
    let active = true;
    async function loadHospitals() {
      if (!localAvailable) return;
      try {
        const res = await dataService.listHospitals();
        if (!active) return;
        setHospitals(res.hospitals ?? []);
      } catch {
        // Ignore gracefully if server is offline
      }
    }
    void loadHospitals();
    return () => {
      active = false;
    };
  }, [localAvailable]);

  useEffect(() => {
    if (!activeSheet) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setActiveSheet(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSheet]);

  function rememberHospital(site: WorkstationSite | null) {
    setWorkstationSite(site);
    setSiteCodeInput(site?.siteId ?? '');
    setEditingSiteCode(false);
    setSiteLookupError(null);
    saveWorkstationSite(site);
  }

  async function handleLookupSiteCode() {
    const cleaned = siteCodeInput.trim().toUpperCase();
    setSiteLookupError(null);
    if (!cleaned) {
      rememberHospital(null);
      return;
    }

    setSiteLookupBusy(true);
    try {
      const res = await dataService.lookupHospital(cleaned);
      rememberHospital({
        siteId: res.hospital.siteId,
        hospitalName: res.hospital.hospitalName,
        districtState: res.hospital.districtState,
      });
      setLoginError(null);
    } catch (err) {
      setSiteLookupError(
        err instanceof ServiceError
          ? err.message
          : 'Could not verify hospital site code.'
      );
    } finally {
      setSiteLookupBusy(false);
    }
  }

  function switchPortalMode(nextMode: 'login' | 'signup' | 'reset' | 'register_hospital') {
    setLoginError(null);
    setSignupError(null);
    setRegisterHospitalError(null);
    setResetError(null);
    if (nextMode === 'register_hospital') {
      setOnboardingResult(null);
    }
    setMode(nextMode);
  }

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => {
        setCopiedCode((curr) => (curr === code ? null : curr));
      }, 2000);
    } catch {
      // Clipboard blocked in restricted iframe; code remains readable and selectable
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setSignupSuccessBanner(null);

    if (!identifier.trim()) {
      setLoginError('Enter your staff email address or staff ID.');
      return;
    }
    if (!password) {
      setLoginError('Enter your password.');
      return;
    }

    setLoginLoading(true);
    try {
      const siteIdToSend =
        workstationSite?.siteId || (siteCodeInput.trim() ? siteCodeInput.trim().toUpperCase() : undefined);
      const res = await dataService.login(identifier.trim(), password, siteIdToSend);
      rememberHospital({
        siteId: res.hospital.siteId,
        hospitalName: res.hospital.hospitalName,
      });
      onLoginSuccess({ user: res.user, hospital: res.hospital });
    } catch (err) {
      if (err instanceof ServiceError) {
        if (err.code === 'LOCAL_SERVER_UNAVAILABLE' || err.statusCode === 503) {
          setLoginError(
            'Cannot reach the hospital local server. Verify hospital LAN connectivity and try again.'
          );
        } else {
          setLoginError(err.message);
        }
      } else {
        setLoginError('Unable to reach the hospital local server.');
      }
      await onRefreshStatus();
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleSignupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSignupError(null);

    if (fullName.trim().length < 2) {
      setSignupError('Enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signupEmail.trim())) {
      setSignupError('Enter a valid work email address.');
      return;
    }
    if (signupPassword.length < 8) {
      setSignupError('Password must be at least 8 characters long.');
      return;
    }
    if (!invitationCode.trim()) {
      setSignupError('Enter the invitation code provided by your hospital administrator.');
      return;
    }

    setSignupLoading(true);
    try {
      const res = await dataService.signup({
        name: fullName.trim(),
        email: signupEmail.trim(),
        password: signupPassword,
        invitationCode: invitationCode.trim(),
      });
      setSignupSuccessBanner(res.message);
      rememberHospital({
        siteId: res.user.siteId,
        hospitalName: res.user.hospitalName,
      });
      setIdentifier(signupEmail.trim());
      setPassword('');
      setFullName('');
      setSignupEmail('');
      setSignupPassword('');
      setInvitationCode('');
      setMode('login');
    } catch (err) {
      if (err instanceof ServiceError) {
        setSignupError(err.message);
      } else {
        setSignupError('Unable to complete registration. Check server connection.');
      }
      await onRefreshStatus();
    } finally {
      setSignupLoading(false);
    }
  }

  async function handleRegisterHospitalSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRegisterHospitalError(null);

    const cleanedPhone = contactPhone.replace(/\s+/g, '').trim();

    if (hospitalName.trim().length < 3) {
      setRegisterHospitalError('Enter the hospital or health centre name (at least 3 characters).');
      return;
    }
    if (districtState.trim().length < 3) {
      setRegisterHospitalError('Enter the district and state for this hospital.');
      return;
    }
    if (cleanedPhone && !/^\d{10,11}$/.test(cleanedPhone)) {
      setRegisterHospitalError('Contact phone must be a valid 10 or 11-digit number.');
      return;
    }
    if (adminName.trim().length < 2) {
      setRegisterHospitalError('Enter the primary administrator full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) {
      setRegisterHospitalError('Enter a valid administrator email address.');
      return;
    }
    if (adminPassword.length < 8) {
      setRegisterHospitalError('Administrator password must be at least 8 characters long.');
      return;
    }

    setRegisterHospitalLoading(true);
    try {
      const res = await dataService.registerHospital({
        hospitalName: hospitalName.trim(),
        hospitalType,
        districtState: districtState.trim(),
        preferredSiteCode: preferredSiteCode.trim() || undefined,
        contactPhone: cleanedPhone || undefined,
        adminName: adminName.trim(),
        adminEmail: adminEmail.trim(),
        adminPassword,
      });
      setOnboardingResult(res);
      setHospitals((prev) =>
        prev.some((h) => h.siteId === res.hospital.siteId) ? prev : [...prev, res.hospital]
      );
      rememberHospital({
        siteId: res.hospital.siteId,
        hospitalName: res.hospital.hospitalName,
        districtState: res.hospital.districtState,
      });
      setHospitalName('');
      setDistrictState('');
      setPreferredSiteCode('');
      setContactPhone('');
      setAdminName('');
      setAdminEmail('');
      setAdminPassword('');
    } catch (err) {
      if (err instanceof ServiceError) {
        setRegisterHospitalError(err.message);
      } else {
        setRegisterHospitalError('Unable to register hospital. Check server connection.');
      }
      await onRefreshStatus();
    } finally {
      setRegisterHospitalLoading(false);
    }
  }

  async function handleRequestReset(e: React.FormEvent) {
    e.preventDefault();
    setResetError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resetEmail.trim())) {
      setResetError('Enter your registered work email address.');
      return;
    }
    setResetLoading(true);
    try {
      const res = await dataService.requestPasswordReset(resetEmail.trim());
      setResetCodeSent(res.prototypeResetCode ?? 'SENT');
    } catch (err) {
      setResetError(err instanceof ServiceError ? err.message : 'Unable to request password reset.');
      await onRefreshStatus();
    } finally {
      setResetLoading(false);
    }
  }

  async function handleConfirmReset(e: React.FormEvent) {
    e.preventDefault();
    setResetError(null);
    if (!resetCodeInput.trim()) {
      setResetError('Enter the reset code.');
      return;
    }
    if (resetNewPassword.length < 8) {
      setResetError('New password must be at least 8 characters long.');
      return;
    }
    setResetLoading(true);
    try {
      const res = await dataService.confirmPasswordReset({
        email: resetEmail.trim(),
        resetCode: resetCodeInput.trim(),
        newPassword: resetNewPassword,
      });
      setSignupSuccessBanner(res.message);
      setIdentifier(resetEmail.trim());
      setPassword('');
      setResetCodeSent(null);
      setResetCodeInput('');
      setResetNewPassword('');
      setMode('login');
    } catch (err) {
      setResetError(err instanceof ServiceError ? err.message : 'Unable to reset password.');
      await onRefreshStatus();
    } finally {
      setResetLoading(false);
    }
  }

  async function handleToggleDemoCloud() {
    await dataService.updateDemoState({
      simulateCloudOffline: !systemStatus.demoState.simulateCloudOffline,
    });
    await onRefreshStatus();
  }

  async function handleToggleDemoLocal() {
    await dataService.updateDemoState({
      simulateLocalOffline: !systemStatus.demoState.simulateLocalOffline,
    });
    await onRefreshStatus();
  }

  const activeTabMode: 'login' | 'signup' | 'register_hospital' =
    mode === 'reset' ? 'login' : mode;

  return (
    <div className="relative min-h-screen w-full flex flex-col items-center justify-center px-4 py-12 overflow-x-hidden bg-[#0F1E36]">
      {/* Full-Bleed Architectural Hospital Backdrop */}
      {!backdropError ? (
        <img
          src={hospitalBackdrop}
          alt="Rural community hospital campus at dawn"
          referrerPolicy="no-referrer"
          onError={() => setBackdropError(true)}
          className="fixed inset-0 w-full h-full object-cover object-center animate-backdrop-settle select-none pointer-events-none"
        />
      ) : (
        <div
          aria-hidden="true"
          className="fixed inset-0 bg-[#0F1E36]"
        />
      )}

      {/* Measured Scrim for Contrast Over Sky and Courtyard */}
      <div
        aria-hidden="true"
        className="fixed inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/25 to-slate-950/35 pointer-events-none"
      />

      {/* Quiet Top-Right Connectivity Status */}
      <div className="fixed top-4 right-5 z-10 flex items-center gap-4 text-xs font-medium text-white/95 drop-shadow-xs">
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <Server
            className={`w-3.5 h-3.5 ${localAvailable ? 'text-emerald-300' : 'text-red-300'}`}
            aria-hidden="true"
          />
          <span>Local: {localAvailable ? 'Connected' : 'Unavailable'}</span>
        </div>
        <span className="text-white/40" aria-hidden="true">
          ·
        </span>
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          {cloudAvailable ? (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
          ) : (
            <CloudOff className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
          )}
          <span>Cloud: {cloudAvailable ? 'Connected' : 'Offline'}</span>
        </div>
      </div>

      {/* Centered Rectangular Portal */}
      <main
        className={`relative z-10 w-full transition-[max-width] duration-200 ${
          mode === 'register_hospital' ? 'max-w-[520px]' : 'max-w-[460px]'
        }`}
      >
        <section
          aria-label="EdgeSync India portal"
          className="bg-[#F8FAFC] rounded-[24px] shadow-2xl border border-white/80 p-7 sm:p-9 animate-portal-card"
        >
          {/* Brand Mark + Portal Header */}
          <div className="mb-5">
            <div className="w-10 h-10 rounded-xl bg-[#0F1E36] text-white flex items-center justify-center font-bold text-sm tracking-tight mb-4">
              ES
            </div>
            <p className="text-[11px] font-semibold tracking-[0.1em] uppercase text-teal-800">
              Offline-First Patient Records
            </p>
            <h1 className="mt-1 text-2xl sm:text-[26px] font-bold text-slate-900 tracking-tight leading-snug">
              {mode === 'login'
                ? 'EdgeSync India'
                : mode === 'signup'
                  ? 'Join your hospital'
                  : mode === 'register_hospital'
                    ? onboardingResult
                      ? 'Hospital registered'
                      : 'Register hospital'
                    : 'Reset password'}
            </h1>
            <p className="mt-1 text-sm text-slate-600 leading-relaxed">
              {mode === 'login'
                ? 'Sign in through your hospital local server to continue.'
                : mode === 'signup'
                  ? 'Use your administrator invitation code to activate staff access.'
                  : mode === 'register_hospital'
                    ? onboardingResult
                      ? 'Share these generated invitation codes with your hospital staff.'
                      : 'Enroll a hospital or PHC to receive your site ID and invite codes.'
                    : 'Verify your work email with cloud connectivity to update your password.'}
            </p>
          </div>

          {/* Segmented Switcher: Sign In / Staff Sign Up / Register Hospital */}
          <div
            role="tablist"
            aria-label="Portal mode"
            className="grid grid-cols-3 gap-1 bg-slate-200/75 p-1 rounded-xl mb-5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTabMode === 'login'}
              onClick={() => switchPortalMode('login')}
              className={`px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                activeTabMode === 'login'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTabMode === 'signup'}
              onClick={() => switchPortalMode('signup')}
              className={`px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                activeTabMode === 'signup'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Staff sign up
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTabMode === 'register_hospital'}
              onClick={() => switchPortalMode('register_hospital')}
              className={`px-2.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                activeTabMode === 'register_hospital'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              New hospital
            </button>
          </div>

          {/* Animated Inner Form Panel */}
          <div key={mode + (onboardingResult ? '-done' : '')} className="animate-panel-switch">
            {!localAvailable && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900 flex items-start gap-2.5"
              >
                <WifiOff className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Hospital local server unreachable</p>
                  <p className="text-red-800 mt-0.5">
                    Restore local server connectivity via Offline simulation below to sign in.
                  </p>
                </div>
              </div>
            )}

            {mode === 'login' && !cloudAvailable && localAvailable && (
              <div
                role="status"
                className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2.5"
              >
                <CloudOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Internet unavailable · Local sign-in active</p>
                  <p className="text-amber-800 mt-0.5">
                    Staff can continue signing in and saving records to the hospital server.
                  </p>
                </div>
              </div>
            )}

            {signupSuccessBanner && mode === 'login' && (
              <div
                role="status"
                className={`mb-4 rounded-xl border p-3 text-xs flex items-start gap-2.5 ${
                  signupSuccessBanner.toLowerCase().includes('approve')
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-green-300 bg-green-50 text-green-900'
                }`}
              >
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    signupSuccessBanner.toLowerCase().includes('approve')
                      ? 'text-amber-700'
                      : 'text-green-700'
                  }`}
                  aria-hidden="true"
                />
                <span>{signupSuccessBanner}</span>
              </div>
            )}

            {mode === 'login' ? (
              <form onSubmit={handleLoginSubmit} noValidate className="space-y-3.5">
                {/* Hospital Terminal Selector List + Optional Site Code Lookup */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="hospital-terminal-select"
                      className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600"
                    >
                      Hospital terminal
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setSiteCodeInput(workstationSite?.siteId ?? '');
                        setSiteLookupError(null);
                        setEditingSiteCode((prev) => !prev);
                      }}
                      className="text-xs font-medium text-teal-800 hover:text-teal-900 underline underline-offset-2 cursor-pointer"
                    >
                      {editingSiteCode ? 'Use hospital list' : 'Enter site code'}
                    </button>
                  </div>

                  {!editingSiteCode ? (
                    <>
                      <select
                        id="hospital-terminal-select"
                        value={workstationSite?.siteId ?? ''}
                        onChange={(e) => {
                          const chosenId = e.target.value;
                          if (!chosenId) {
                            rememberHospital(null);
                            return;
                          }
                          const matched = hospitals.find((h) => h.siteId === chosenId);
                          if (matched) {
                            rememberHospital({
                              siteId: matched.siteId,
                              hospitalName: matched.hospitalName,
                              districtState: matched.districtState,
                            });
                            setLoginError(null);
                          }
                        }}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      >
                        <option value="">Auto-detect hospital from staff email or ID</option>
                        {workstationSite &&
                          !hospitals.some((h) => h.siteId === workstationSite.siteId) && (
                            <option value={workstationSite.siteId}>
                              {workstationSite.hospitalName}
                            </option>
                          )}
                        {hospitals.map((h) => (
                          <option key={h.siteId} value={h.siteId}>
                            {h.hospitalName}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-slate-500">
                        {workstationSite
                          ? `Terminal connected to ${workstationSite.hospitalName} (${workstationSite.siteId}).`
                          : 'Select your hospital from the list or leave on Auto-detect.'}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <input
                          id="hospital-site-code"
                          type="text"
                          value={siteCodeInput}
                          onChange={(e) => {
                            setSiteCodeInput(e.target.value.toUpperCase());
                            setSiteLookupError(null);
                          }}
                          placeholder="e.g. KTH-TN-04"
                          className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs sm:text-sm text-slate-900 uppercase placeholder:font-sans placeholder:normal-case placeholder:text-slate-400 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                        />
                        <button
                          type="button"
                          disabled={siteLookupBusy}
                          onClick={() => void handleLookupSiteCode()}
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {siteLookupBusy ? 'Checking…' : 'Verify'}
                        </button>
                      </div>
                      {siteLookupError && (
                        <p className="text-xs text-red-700">{siteLookupError}</p>
                      )}
                    </>
                  )}
                </div>

                <div>
                  <label htmlFor="login-identifier" className="block text-xs font-semibold text-slate-700 mb-1">
                    Staff email or staff ID
                  </label>
                  <input
                    id="login-identifier"
                    type="text"
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="e.g. dr.ananya@kaveritaluk.org"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetCodeSent(null);
                        switchPortalMode('reset');
                      }}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {loginError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{loginError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loginLoading}
                  className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 cursor-pointer"
                >
                  {loginLoading ? 'Signing in…' : 'Sign in to hospital'}
                </button>

                <p className="text-center text-xs text-slate-500 pt-0.5">
                  {workstationSite
                    ? `Scoped to ${workstationSite.hospitalName} (${workstationSite.siteId}).`
                    : 'Your hospital workspace is matched securely from your staff credentials.'}
                </p>
              </form>
            ) : mode === 'signup' ? (
              <form onSubmit={handleSignupSubmit} noValidate className="space-y-3.5">
                {!cloudAvailable && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2.5"
                  >
                    <CloudOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Cloud connectivity is required in version 1 to validate invitation codes and create new staff accounts.
                    </span>
                  </div>
                )}

                <div>
                  <label htmlFor="signup-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    Full name <span className="text-red-700">*</span>
                  </label>
                  <input
                    id="signup-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Dr. Karthik Subramanian"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                  />
                </div>

                <div>
                  <label htmlFor="signup-email" className="block text-xs font-semibold text-slate-700 mb-1">
                    Work email <span className="text-red-700">*</span>
                  </label>
                  <input
                    id="signup-email"
                    type="email"
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    placeholder="karthik@kaveritaluk.org"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                  />
                </div>

                <div>
                  <label htmlFor="signup-password" className="block text-xs font-semibold text-slate-700 mb-1">
                    Password <span className="text-red-700">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="signup-password"
                      type={showSignupPassword ? 'text' : 'password'}
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 pr-11 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignupPassword((prev) => !prev)}
                      aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showSignupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="signup-invite" className="block text-xs font-semibold text-slate-700 mb-1">
                    Hospital invitation code <span className="text-red-700">*</span>
                  </label>
                  <input
                    id="signup-invite"
                    type="text"
                    value={invitationCode}
                    onChange={(e) => setInvitationCode(e.target.value.toUpperCase())}
                    placeholder="e.g. KTH-DOC-2026"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 uppercase focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                  />
                </div>

                {signupError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{signupError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={signupLoading || !cloudAvailable || !localAvailable}
                  className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {signupLoading ? 'Validating invitation…' : 'Create staff account'}
                </button>

                <p className="text-center text-xs text-slate-500 pt-0.5">
                  Your invitation code links your hospital and notifies your administrator to approve access.
                </p>
              </form>
            ) : mode === 'register_hospital' ? (
              onboardingResult ? (
                <div className="space-y-4">
                  <div
                    role="status"
                    className="rounded-xl border border-green-300 bg-green-50 p-3.5 text-xs text-green-900 flex items-start gap-2.5"
                  >
                    <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-sm">{onboardingResult.hospital.hospitalName}</p>
                      <p className="text-green-800 mt-0.5">
                        Site ID <span className="font-mono font-bold">{onboardingResult.hospital.siteId}</span> · Admin{' '}
                        {onboardingResult.admin.staffId}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <KeyRound className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                      <h2 className="text-xs font-semibold text-slate-800">
                        Generated staff invitation codes
                      </h2>
                    </div>
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden">
                      {onboardingResult.invitations.map((inv) => {
                        const isCopied = copiedCode === inv.code;
                        return (
                          <div
                            key={inv.code}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                          >
                            <div>
                              <span className="text-[11px] font-semibold text-slate-600">
                                {inv.role} code
                              </span>
                              <p className="font-mono text-sm font-bold text-slate-900 tracking-wide">
                                {inv.code}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyCode(inv.code)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-green-700" aria-hidden="true" />
                                  <span className="text-green-700 font-semibold">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        rememberHospital({
                          siteId: onboardingResult.hospital.siteId,
                          hospitalName: onboardingResult.hospital.hospitalName,
                          districtState: onboardingResult.hospital.districtState,
                        });
                        setIdentifier(onboardingResult.admin.email);
                        setPassword('');
                        setSignupSuccessBanner(
                          `${onboardingResult.hospital.hospitalName} registered. Sign in with your administrator credentials.`
                        );
                        setLoginError(null);
                        setMode('login');
                      }}
                      className="flex-1 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-800 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Sign in as Administrator
                    </button>
                    {onboardingResult.invitations[0] && (
                      <button
                        type="button"
                        onClick={() => {
                          setInvitationCode(onboardingResult.invitations[0].code);
                          setSignupError(null);
                          setMode('signup');
                        }}
                        className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Test {onboardingResult.invitations[0].role} code
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleRegisterHospitalSubmit} noValidate className="space-y-3">
                  {!cloudAvailable && (
                    <div
                      role="alert"
                      className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2"
                    >
                      <CloudOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>Cloud connectivity is required to enroll a hospital and issue invite codes.</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="reg-hosp-name" className="block text-xs font-semibold text-slate-700 mb-1">
                        Hospital or centre name <span className="text-red-700">*</span>
                      </label>
                      <input
                        id="reg-hosp-name"
                        type="text"
                        value={hospitalName}
                        onChange={(e) => setHospitalName(e.target.value)}
                        placeholder="e.g. Sundarapuram Rural PHC"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="reg-hosp-type" className="block text-xs font-semibold text-slate-700 mb-1">
                        Facility type <span className="text-red-700">*</span>
                      </label>
                      <select
                        id="reg-hosp-type"
                        value={hospitalType}
                        onChange={(e) => setHospitalType(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      >
                        {FACILITY_TYPES.map((ft) => (
                          <option key={ft} value={ft}>
                            {ft}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="reg-hosp-district" className="block text-xs font-semibold text-slate-700 mb-1">
                        District &amp; State <span className="text-red-700">*</span>
                      </label>
                      <input
                        id="reg-hosp-district"
                        type="text"
                        value={districtState}
                        onChange={(e) => setDistrictState(e.target.value)}
                        placeholder="e.g. Madurai, Tamil Nadu"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="reg-site-code" className="block text-xs font-semibold text-slate-700 mb-1">
                        Site code <span className="font-normal text-slate-400">(Optional)</span>
                      </label>
                      <input
                        id="reg-site-code"
                        type="text"
                        value={preferredSiteCode}
                        onChange={(e) => setPreferredSiteCode(e.target.value.toUpperCase())}
                        placeholder="Auto-generated"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 uppercase focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="reg-hosp-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                        Desk phone <span className="font-normal text-slate-400">(Optional)</span>
                      </label>
                      <input
                        id="reg-hosp-phone"
                        type="tel"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        placeholder="10 or 11 digits"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="reg-admin-name" className="block text-xs font-semibold text-slate-700 mb-1">
                        Admin name <span className="text-red-700">*</span>
                      </label>
                      <input
                        id="reg-admin-name"
                        type="text"
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        placeholder="Dr. Lakshmi Narayanan"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="reg-admin-email" className="block text-xs font-semibold text-slate-700 mb-1">
                        Admin email <span className="text-red-700">*</span>
                      </label>
                      <input
                        id="reg-admin-email"
                        type="email"
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder="admin@hospital.org"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="reg-admin-pw" className="block text-xs font-semibold text-slate-700 mb-1">
                        Administrator password <span className="text-red-700">*</span>
                      </label>
                      <div className="relative">
                        <input
                          id="reg-admin-pw"
                          type={showAdminPassword ? 'text' : 'password'}
                          value={adminPassword}
                          onChange={(e) => setAdminPassword(e.target.value)}
                          placeholder="Minimum 8 characters"
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 pr-11 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAdminPassword((prev) => !prev)}
                          aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          {showAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {registerHospitalError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
                    >
                      <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{registerHospitalError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={registerHospitalLoading || !cloudAvailable || !localAvailable}
                    className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {registerHospitalLoading
                      ? 'Registering hospital…'
                      : 'Register & get invitation codes'}
                  </button>
                </form>
              )
            ) : (
              <div className="space-y-3.5">
                {!cloudAvailable && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2"
                  >
                    <CloudOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Cloud connectivity is required to reset staff passwords in version 1.</span>
                  </div>
                )}

                {!resetCodeSent ? (
                  <form onSubmit={handleRequestReset} noValidate className="space-y-3.5">
                    <div>
                      <label htmlFor="reset-email" className="block text-xs font-semibold text-slate-700 mb-1">
                        Registered staff email <span className="text-red-700">*</span>
                      </label>
                      <input
                        id="reset-email"
                        type="email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder="e.g. dr.ananya@kaveritaluk.org"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                      />
                    </div>

                    {resetError && (
                      <div
                        role="alert"
                        className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{resetError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={resetLoading || !cloudAvailable || !localAvailable}
                      className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                    >
                      {resetLoading ? 'Requesting code…' : 'Request reset code'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleConfirmReset} noValidate className="space-y-3.5">
                    <div
                      role="status"
                      className="rounded-xl border border-green-300 bg-green-50 p-3 text-xs text-green-900"
                    >
                      Prototype reset code for <span className="font-semibold">{resetEmail}</span>:{' '}
                      <code className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-green-300">
                        {resetCodeSent}
                      </code>
                    </div>

                    <div>
                      <label htmlFor="reset-code" className="block text-xs font-semibold text-slate-700 mb-1">
                        Reset code <span className="text-red-700">*</span>
                      </label>
                      <input
                        id="reset-code"
                        type="text"
                        value={resetCodeInput}
                        onChange={(e) => setResetCodeInput(e.target.value.toUpperCase())}
                        placeholder="RST-123456"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900"
                      />
                    </div>

                    <div>
                      <label htmlFor="reset-new-pw" className="block text-xs font-semibold text-slate-700 mb-1">
                        New password <span className="text-red-700">*</span>
                      </label>
                      <input
                        id="reset-new-pw"
                        type="password"
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        placeholder="Minimum 8 characters"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
                      />
                    </div>

                    {resetError && (
                      <div
                        role="alert"
                        className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 flex items-start gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{resetError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={resetLoading || !cloudAvailable || !localAvailable}
                      className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                    >
                      {resetLoading ? 'Updating password…' : 'Confirm new password'}
                    </button>
                  </form>
                )}

                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => switchPortalMode('login')}
                    className="text-xs font-semibold text-teal-800 hover:text-teal-900 underline underline-offset-2 cursor-pointer"
                  >
                    Back to sign in
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Divider + Utility Buttons (matching reference card footer row) */}
          <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setActiveSheet('demo')}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
            >
              Demo accounts
            </button>
            <button
              type="button"
              onClick={() => setActiveSheet('simulation')}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
            >
              Offline simulation
            </button>
          </div>
        </section>

        {/* Quiet Caption Beneath Card Over Courtyard */}
        <p className="mt-4 text-center text-xs font-medium text-white/90 drop-shadow-xs">
          EdgeSync India · Rural Hospital Patient-Record Network
        </p>
      </main>

      {/* Lightweight Sheet Modal for Demo Accounts / Offline Simulation */}
      {activeSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeSheet === 'demo' ? 'Prototype demo accounts' : 'Offline simulation controls'}
          onClick={() => setActiveSheet(null)}
          className="fixed inset-0 z-30 bg-slate-950/60 flex items-center justify-center p-4 animate-panel-switch"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {activeSheet === 'demo' ? 'Prototype demo accounts' : 'Demo outage simulation'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeSheet === 'demo'
                    ? 'Fictional Kaveri Taluk Hospital accounts (password: EdgeSync@2026)'
                    : 'Simulate cloud or hospital local-server outages before signing in.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                aria-label="Close dialog"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeSheet === 'demo' ? (
              <div className="space-y-4">
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                  {DEMO_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.staffId}
                      type="button"
                      onClick={() => {
                        setMode('login');
                        rememberHospital({
                          siteId: 'KTH-TN-04',
                          hospitalName: 'Kaveri Taluk Hospital',
                          districtState: 'Thanjavur District, Tamil Nadu',
                        });
                        setIdentifier(acc.identifier);
                        setPassword('EdgeSync@2026');
                        setLoginError(null);
                        setActiveSheet(null);
                      }}
                      className="w-full text-left px-3.5 py-3 hover:bg-teal-50/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm">
                          <Lock className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-hidden="true" />
                          <span className="font-semibold text-slate-900">{acc.name}</span>
                          <span className="text-xs font-semibold text-teal-800">{acc.label}</span>
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          <span className="font-mono text-slate-600">{acc.identifier}</span> · {acc.staffId}
                        </p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    </button>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-800 mb-2">
                    Demo invitation codes (Staff sign up)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setInvitationCode('KTH-DOC-2026');
                        switchPortalMode('signup');
                        setActiveSheet(null);
                      }}
                      className="rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 font-mono text-xs text-slate-800 cursor-pointer"
                    >
                      KTH-DOC-2026 · Doctor
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInvitationCode('KTH-REC-2026');
                        switchPortalMode('signup');
                        setActiveSheet(null);
                      }}
                      className="rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 font-mono text-xs text-slate-800 cursor-pointer"
                    >
                      KTH-REC-2026 · Receptionist
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleToggleDemoCloud}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-medium text-slate-800 hover:bg-slate-50 text-left flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span>Simulated cloud connection</span>
                  <span
                    className={`whitespace-nowrap font-semibold ${
                      cloudAvailable ? 'text-green-700' : 'text-amber-700'
                    }`}
                  >
                    {cloudAvailable ? 'Connected' : 'Disconnected'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleDemoLocal}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-medium text-slate-800 hover:bg-slate-50 text-left flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span>Simulated hospital local server</span>
                  <span
                    className={`whitespace-nowrap font-semibold ${
                      localAvailable ? 'text-green-700' : 'text-red-700'
                    }`}
                  >
                    {localAvailable ? 'Running' : 'Unavailable'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
