import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  CloudOff,
  Lock,
  Search,
  Server,
  SlidersHorizontal,
  Stethoscope,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  dataService,
  formatTimestamp,
  isClinicalDoctor,
  ServiceError,
  userHasRole,
} from '../services/dataService.ts';
import type {
  Appointment,
  AppointmentStatus,
  CustomFieldDefinition,
  OverviewSummary,
  Patient,
  StaffUser,
  SystemStatus,
} from '../types.ts';
import { SyncStatusLabel } from './StatusIndicator.tsx';

interface OverviewScreenProps {
  currentUser: StaffUser;
  systemStatus: SystemStatus;
  onNavigatePatients: (initialQuery?: string, openRegister?: boolean) => void;
  onOpenPatientRecord: (
    patientId: string,
    options?: { openVisit?: boolean; appointmentId?: string | null }
  ) => void;
  onOpenSyncCentre: () => void;
  onOpenSettings: () => void;
  onStatusRefresh: () => Promise<void>;
}

const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  booked: 'Booked',
  checked_in: 'Waiting (Checked in)',
  in_consultation: 'In consultation',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

function AppointmentStatusText({ status }: { status: AppointmentStatus }) {
  const color =
    status === 'checked_in'
      ? 'text-amber-800'
      : status === 'in_consultation'
        ? 'text-teal-800'
        : status === 'completed'
          ? 'text-green-700'
          : status === 'cancelled'
            ? 'text-slate-500'
            : 'text-slate-700';
  return (
    <span className={`text-xs font-semibold ${color}`}>
      {APPOINTMENT_STATUS_LABELS[status]}
    </span>
  );
}

export function OverviewScreen({
  currentUser,
  systemStatus,
  onNavigatePatients,
  onOpenPatientRecord,
  onOpenSyncCentre,
  onOpenSettings,
  onStatusRefresh,
}: OverviewScreenProps) {
  const isDoc = isClinicalDoctor(currentUser);
  const isRec = userHasRole(currentUser, 'Receptionist');
  const isAdmin = userHasRole(currentUser, 'Administrator');

  const [workspaceMode, setWorkspaceMode] = useState<'clinical' | 'reception' | 'admin'>(() => {
    if (isDoc) return 'clinical';
    if (isRec) return 'reception';
    return 'admin';
  });

  useEffect(() => {
    if (workspaceMode === 'clinical' && !isDoc) {
      setWorkspaceMode(isRec ? 'reception' : 'admin');
    } else if (workspaceMode === 'reception' && !isRec && !isAdmin) {
      setWorkspaceMode(isDoc ? 'clinical' : 'admin');
    } else if (workspaceMode === 'admin' && !isAdmin) {
      setWorkspaceMode(isDoc ? 'clinical' : 'reception');
    }
  }, [isDoc, isRec, isAdmin, workspaceMode]);

  const [searchQuery, setSearchQuery] = useState('');
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Receptionist Booking & Check-In State
  const [showBookModal, setShowBookModal] = useState(false);
  const [patientListForBooking, setPatientListForBooking] = useState<Patient[]>([]);
  const [aptPatientId, setAptPatientId] = useState('');
  const [aptDoctorId, setAptDoctorId] = useState('');
  const [aptDate, setAptDate] = useState(new Date().toISOString().slice(0, 10));
  const [aptSlotTime, setAptSlotTime] = useState('10:30 AM');
  const [aptReason, setAptReason] = useState('General OPD consultation');
  const [aptCheckInNow, setAptCheckInNow] = useState(true);
  const [aptCustomValues, setAptCustomValues] = useState<Record<string, string>>({});
  const [aptBusy, setAptBusy] = useState(false);
  const [aptFeedback, setAptFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Queue inline action state
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);

  async function loadOverview() {
    setLoading(true);
    setError(null);
    try {
      const data = await dataService.getOverview();
      setOverview(data);
      if (data.doctors.length > 0 && !aptDoctorId) {
        setAptDoctorId(data.doctors[0].id);
      }
    } catch (err) {
      if (err instanceof ServiceError) {
        setError(err.message);
      } else {
        setError('Could not load hospital overview from local server.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, [systemStatus.localServerReachable, systemStatus.cloudReachable, systemStatus.pendingCount]);

  async function openBookingForm() {
    setAptFeedback(null);
    setAptDate(new Date().toISOString().slice(0, 10));
    setAptCustomValues({});
    setShowBookModal(true);
    try {
      const res = await dataService.listPatients({
        query: '',
        status: 'all',
        page: 1,
        pageSize: 50,
      });
      setPatientListForBooking(res.items);
      if (res.items.length > 0 && !aptPatientId) {
        setAptPatientId(res.items[0].id);
      }
      if (overview?.doctors.length && !aptDoctorId) {
        setAptDoctorId(overview.doctors[0].id);
      }
    } catch {
      // Handled gracefully
    }
  }

  async function handleBookSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAptFeedback(null);
    if (!aptPatientId) {
      setAptFeedback({ type: 'err', text: 'Select a registered patient first.' });
      return;
    }
    if (!aptDoctorId) {
      setAptFeedback({ type: 'err', text: 'Assign a Doctor for this visit.' });
      return;
    }

    setAptBusy(true);
    try {
      const res = await dataService.bookAppointment({
        patientId: aptPatientId,
        doctorId: aptDoctorId,
        appointmentDate: aptDate,
        slotTime: aptSlotTime.trim() || 'Walk-in OPD',
        reason: aptReason.trim() || 'OPD consultation',
        checkInNow: aptCheckInNow,
        customValues: aptCustomValues,
      });
      setAptFeedback({
        type: 'ok',
        text:
          res.appointment.status === 'checked_in'
            ? `Checked in ${res.appointment.patientName} · Issued Token ${res.appointment.tokenNumber} (${res.appointment.doctorName}).`
            : `Appointment booked for ${res.appointment.patientName} with ${res.appointment.doctorName}.`,
      });
      setShowBookModal(false);
      await loadOverview();
    } catch (err) {
      setAptFeedback({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not book appointment.',
      });
    } finally {
      setAptBusy(false);
    }
  }

  async function handleQueueAction(
    apt: Appointment,
    patch: { status?: AppointmentStatus; doctorId?: string }
  ) {
    setQueueBusyId(apt.id);
    setAptFeedback(null);
    try {
      const res = await dataService.updateAppointmentStatus(apt.id, patch);
      if (patch.status === 'checked_in') {
        setAptFeedback({
          type: 'ok',
          text: `Checked in ${res.appointment.patientName} · Token ${res.appointment.tokenNumber} issued.`,
        });
      }
      await loadOverview();
    } catch (err) {
      setAptFeedback({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not update queue.',
      });
    } finally {
      setQueueBusyId(null);
    }
  }

  async function handleQuickApprove(staffId: string, notificationId: string, approve: boolean) {
    setApprovalBusyId(notificationId);
    try {
      await dataService.approveStaff(staffId, approve);
      await onStatusRefresh();
      await loadOverview();
    } catch (err) {
      setError(err instanceof ServiceError ? err.message : 'Could not process staff approval.');
    } finally {
      setApprovalBusyId(null);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    onNavigatePatients(searchQuery.trim(), false);
  }

  const checkinCustomFields: CustomFieldDefinition[] =
    overview?.customFields.filter((f) => f.stage === 'appointment_checkin') ?? [];

  const queueItems = overview?.todaysQueue ?? [];
  const waitingQueue = queueItems.filter(
    (q) => q.status === 'checked_in' || q.status === 'in_consultation'
  );
  const unreadNotifications = overview?.notifications.filter((n) => !n.read) ?? [];

  return (
    <div className="space-y-6">
      {/* Composite Role Switcher when a Doctor also holds Admin powers or Admin views */}
      {((isDoc && isAdmin) || (isRec && isAdmin)) && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="text-xs text-slate-600">
            Active workspace view for <span className="font-semibold text-slate-900">{currentUser.name}</span>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {isDoc && (
              <button
                type="button"
                onClick={() => setWorkspaceMode('clinical')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  workspaceMode === 'clinical'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Doctor Clinical Desk
              </button>
            )}
            {isRec && (
              <button
                type="button"
                onClick={() => setWorkspaceMode('reception')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  workspaceMode === 'reception'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Reception Queue Desk
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => setWorkspaceMode('admin')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  workspaceMode === 'admin'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Admin Console
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top Search & Role Primary Action Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <form onSubmit={handleSearchSubmit} className="flex-1 max-w-2xl">
            <label htmlFor="overview-find-patient" className="block text-sm font-semibold text-slate-900 mb-2">
              {workspaceMode === 'clinical'
                ? 'Find authorized patient'
                : 'Find a patient'}
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="overview-find-patient"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by patient name, patient ID (KTH-2026-...), or phone number"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                Search
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigatePatients('', false)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Users className="w-4 h-4 text-slate-600" aria-hidden="true" />
              <span>{workspaceMode === 'clinical' ? 'My patients' : 'Patient directory'}</span>
            </button>

            {(isRec || isAdmin) && (
              <button
                type="button"
                onClick={() => void openBookingForm()}
                className="inline-flex items-center gap-2 rounded-lg border border-teal-700 bg-teal-50 px-4 py-2.5 text-sm font-semibold text-teal-900 hover:bg-teal-100 whitespace-nowrap cursor-pointer"
              >
                <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                <span>Book / Check in</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigatePatients('', true)}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>Register patient</span>
            </button>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {aptFeedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
            aptFeedback.type === 'ok'
              ? 'border-green-300 bg-green-50 text-green-950'
              : 'border-red-300 bg-red-50 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {aptFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            )}
            <span>{aptFeedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setAptFeedback(null)}
            className="text-xs font-medium underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Admin Join Approval Notifications Inbox (shown to Admins when pending requests exist) */}
      {isAdmin && unreadNotifications.length > 0 && (
        <section
          aria-label="Administrator notifications"
          className="bg-amber-50 border border-amber-300 rounded-xl p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-amber-950">
              <Bell className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold">
                Pending hospital notifications ({unreadNotifications.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-xs font-semibold text-amber-900 underline underline-offset-2 cursor-pointer"
            >
              Manage all staff & roles in Settings
            </button>
          </div>
          <div className="space-y-2">
            {unreadNotifications.map((notif) => (
              <div
                key={notif.id}
                className="bg-white border border-amber-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900">{notif.title}</p>
                  <p className="text-slate-600 mt-0.5">{notif.message}</p>
                </div>
                {notif.type === 'staff_join_request' ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={approvalBusyId === notif.id}
                      onClick={() => void handleQuickApprove(notif.relatedId, notif.id, false)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      disabled={approvalBusyId === notif.id}
                      onClick={() => void handleQuickApprove(notif.relatedId, notif.id, true)}
                      className="rounded-md bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800 cursor-pointer"
                    >
                      Approve staff access
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenSyncCentre}
                    className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 font-semibold text-red-800 cursor-pointer"
                  >
                    Inspect in Sync Centre
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Book & Check-In Form Panel (Receptionist / Admin) */}
      {showBookModal && (isRec || isAdmin) && (
        <section
          aria-label="Book appointment and check in patient"
          className="bg-white border border-slate-300 rounded-xl p-5 sm:p-6 shadow-xs space-y-4"
        >
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Book appointment & check-in workflow
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Step 1: Select registered patient · Step 2: Assign Doctor · Step 3: Check in to issue OPD token
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBookModal(false)}
              className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              aria-label="Close appointment booking"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleBookSubmit} className="space-y-4 text-sm">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label htmlFor="apt-patient" className="block text-xs font-semibold text-slate-700 mb-1">
                  Patient <span className="text-red-700">*</span>
                </label>
                <select
                  id="apt-patient"
                  value={aptPatientId}
                  onChange={(e) => setAptPatientId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select registered patient…</option>
                  {patientListForBooking.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id}) · {p.village}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="apt-doctor" className="block text-xs font-semibold text-slate-700 mb-1">
                  Assign Doctor <span className="text-red-700">*</span>
                </label>
                <select
                  id="apt-doctor"
                  value={aptDoctorId}
                  onChange={(e) => setAptDoctorId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select hospital doctor…</option>
                  {(overview?.doctors ?? []).map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.name} ({doc.staffId})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="apt-date" className="block text-xs font-semibold text-slate-700 mb-1">
                  Appointment date
                </label>
                <input
                  id="apt-date"
                  type="date"
                  value={aptDate}
                  onChange={(e) => setAptDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="apt-slot" className="block text-xs font-semibold text-slate-700 mb-1">
                  Slot / arrival time
                </label>
                <input
                  id="apt-slot"
                  type="text"
                  value={aptSlotTime}
                  onChange={(e) => setAptSlotTime(e.target.value)}
                  placeholder="e.g. 10:30 AM or Walk-in"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="apt-reason" className="block text-xs font-semibold text-slate-700 mb-1">
                  Visit purpose (front-desk desk note)
                </label>
                <input
                  id="apt-reason"
                  type="text"
                  value={aptReason}
                  onChange={(e) => setAptReason(e.target.value)}
                  placeholder="e.g. OPD review, follow-up, antenatal check"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            {checkinCustomFields.length > 0 && (
              <div className="border-t border-slate-200 pt-4">
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-3">
                  Hospital check-in fields
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {checkinCustomFields.map((field) => (
                    <div key={field.id}>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {field.label}
                        {field.unit ? ` (${field.unit})` : ''}
                        {field.required && <span className="text-red-700"> *</span>}
                      </label>
                      {field.type === 'select' ? (
                        <select
                          value={aptCustomValues[field.id] ?? ''}
                          onChange={(e) =>
                            setAptCustomValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="">Select…</option>
                          {(field.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : field.type === 'boolean' ? (
                        <select
                          value={aptCustomValues[field.id] ?? ''}
                          onChange={(e) =>
                            setAptCustomValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="">Select…</option>
                          <option value="Yes">Yes</option>
                          <option value="No">No</option>
                        </select>
                      ) : (
                        <div className="relative flex items-center">
                          <input
                            type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                            step={field.type === 'number' ? 'any' : undefined}
                            value={aptCustomValues[field.id] ?? ''}
                            onChange={(e) =>
                              setAptCustomValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                            }
                            className={`w-full rounded-lg border border-slate-300 px-3 py-2 text-sm ${
                              field.unit && field.type !== 'date' ? 'pr-16' : ''
                            }`}
                          />
                          {field.unit && field.type !== 'date' && (
                            <span className="absolute right-3 text-xs font-mono text-slate-500 pointer-events-none">
                              {field.unit}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-200">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-teal-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aptCheckInNow}
                  onChange={(e) => setAptCheckInNow(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>Check patient in immediately and issue OPD token</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBookModal(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={aptBusy}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                >
                  {aptBusy ? 'Saving…' : aptCheckInNow ? 'Check in & issue token' : 'Book appointment'}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Main Two-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 space-y-6">
          {/* Summary Strip */}
          <section aria-label="Hospital summary">
            <div className="grid grid-cols-1 sm:grid-cols-3 bg-white border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
              <div className="p-5">
                <p className="text-xs font-medium text-slate-500">
                  {workspaceMode === 'clinical' ? 'Authorized patients' : 'Registered patients'}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                  {loading && !overview ? '—' : (overview?.registeredPatients ?? 0)}
                </p>
                <p className="mt-1 text-xs text-slate-500">Stored on hospital server</p>
              </div>
              <div className="p-5">
                <p className="text-xs font-medium text-slate-500">
                  {workspaceMode === 'clinical' ? 'Waiting in your queue' : "Today's OPD queue"}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                  {loading && !overview ? '—' : waitingQueue.length}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {overview?.visitsRecordedToday ?? 0} finalized visits today
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs font-medium text-slate-500">
                  {workspaceMode === 'admin' ? 'Pending approvals / sync' : 'Changes awaiting sync'}
                </p>
                <p
                  className={`mt-1.5 text-2xl font-bold tabular-nums ${
                    (overview?.changesAwaitingSync ?? systemStatus.pendingCount) > 0 ||
                    (overview?.pendingApprovalsCount ?? 0) > 0
                      ? 'text-amber-700'
                      : 'text-slate-900'
                  }`}
                >
                  {loading && !overview
                    ? '—'
                    : workspaceMode === 'admin'
                      ? `${overview?.pendingApprovalsCount ?? 0} / ${overview?.changesAwaitingSync ?? 0}`
                      : (overview?.changesAwaitingSync ?? 0)}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {(overview?.changesAwaitingSync ?? 0) === 0
                    ? 'All local changes synced'
                    : 'Queued in persistent outbox'}
                </p>
              </div>
            </div>
          </section>

          {/* Today's Queue (Tailored per Role) */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {workspaceMode === 'clinical'
                    ? "Today's waiting queue & consultations"
                    : "Today's OPD queue & token desk"}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {workspaceMode === 'clinical'
                    ? 'Patients checked in and assigned to you today. Click Start consultation to record vitals, assessment, and prescriptions.'
                    : 'Appointment and visit status only — clinical notes, vitals, and prescriptions remain confidential.'}
                </p>
              </div>
              {(isRec || isAdmin) && (
                <button
                  type="button"
                  onClick={() => void openBookingForm()}
                  className="text-xs font-semibold text-teal-800 hover:text-teal-900 underline underline-offset-2 cursor-pointer"
                >
                  + Book / Check in patient
                </button>
              )}
            </div>

            {loading && !overview ? (
              <div className="p-5 space-y-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
                ))}
              </div>
            ) : queueItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                No appointments scheduled for today yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-2.5 px-4">Token</th>
                      <th className="py-2.5 px-4">Patient</th>
                      <th className="py-2.5 px-4">Doctor & slot</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {queueItems.map((apt) => (
                      <tr key={apt.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {apt.tokenNumber}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{apt.patientName}</div>
                          <div className="text-xs text-slate-500">
                            <span className="font-mono">{apt.patientId}</span> · {apt.patientAgeDisplay}
                            {apt.reason ? ` · ${apt.reason}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          <div className="font-medium text-slate-900">{apt.doctorName}</div>
                          <div className="text-slate-500 tabular-nums">{apt.slotTime}</div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <AppointmentStatusText status={apt.status} />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            {workspaceMode === 'clinical' && isDoc && apt.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPatientRecord(apt.patientId, {
                                    openVisit: apt.status !== 'completed',
                                    appointmentId: apt.id,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                              >
                                <Stethoscope className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {apt.status === 'completed'
                                    ? 'View record'
                                    : apt.visitId
                                      ? 'Continue draft'
                                      : 'Start consultation'}
                                </span>
                              </button>
                            )}

                            {workspaceMode !== 'clinical' && (isRec || isAdmin) && apt.status === 'booked' && (
                              <button
                                type="button"
                                disabled={queueBusyId === apt.id}
                                onClick={() => void handleQueueAction(apt, { status: 'checked_in' })}
                                className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Check in & token</span>
                              </button>
                            )}

                            {workspaceMode !== 'clinical' &&
                              (isRec || isAdmin) &&
                              (apt.status === 'booked' || apt.status === 'checked_in') && (
                                <button
                                  type="button"
                                  disabled={queueBusyId === apt.id}
                                  onClick={() => void handleQueueAction(apt, { status: 'cancelled' })}
                                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              )}

                            <button
                              type="button"
                              onClick={() => onOpenPatientRecord(apt.patientId)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              Record
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Admin Console Audit Metadata vs Recent Patient Activity */}
          {workspaceMode === 'admin' && isAdmin ? (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Hospital audit activity metadata
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Role changes, staff approvals, appointments, and clinical events without exposing clinical notes to admin-only accounts
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:text-teal-900 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Custom fields & staff</span>
                </button>
              </div>
              {overview && overview.auditLogs.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                        <th className="py-2.5 px-4">Time</th>
                        <th className="py-2.5 px-4">Actor</th>
                        <th className="py-2.5 px-4">Action</th>
                        <th className="py-2.5 px-4">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {overview.auditLogs.slice(0, 10).map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                            {formatTimestamp(log.timestamp)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="font-semibold text-slate-900">{log.actorName}</span>
                            <div className="text-slate-500">{log.actorRoles.join(' + ')}</div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                            {log.action}
                          </td>
                          <td className="py-2.5 px-4 text-slate-800">{log.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-6 text-center text-sm text-slate-600">
                  No audit events recorded yet.
                </div>
              )}
            </section>
          ) : (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Recent patient activity</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Latest registrations, demographic updates, and visits on this hospital server
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigatePatients('', false)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:text-teal-900 whitespace-nowrap cursor-pointer"
                >
                  <span>All patients</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              {loading && !overview ? (
                <div className="p-5 space-y-3">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-9 bg-slate-100 rounded animate-pulse" />
                  ))}
                </div>
              ) : overview && overview.recentActivity.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                        <th className="py-2.5 px-4">Patient</th>
                        <th className="py-2.5 px-4">Activity</th>
                        <th className="py-2.5 px-4">Recorded by</th>
                        <th className="py-2.5 px-4">Sync status</th>
                        <th className="py-2.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {overview.recentActivity.map((act) => (
                        <tr key={act.id} className="hover:bg-slate-50/80">
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{act.patientName}</div>
                            <div className="text-xs font-mono text-slate-500 tabular-nums">
                              {act.patientId}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="text-slate-900 font-medium">{act.activityType}</div>
                            <div className="text-xs text-slate-500 max-w-xs truncate">{act.detail}</div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="text-slate-800 text-xs font-medium">{act.recordedByName}</div>
                            <div className="text-xs text-slate-500 tabular-nums">
                              {formatTimestamp(act.timestamp)}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <SyncStatusLabel status={act.syncStatus} />
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onOpenPatientRecord(act.patientId)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap cursor-pointer"
                            >
                              View record
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-8 text-center text-sm text-slate-600">
                  No patient activity recorded yet.
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right Side Panel: Connectivity & Role Access Notice */}
        <div className="space-y-4">
          <aside className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Hospital connectivity</h2>
              <button
                type="button"
                onClick={onOpenSyncCentre}
                className="text-xs font-semibold text-teal-800 hover:text-teal-900 underline underline-offset-2 cursor-pointer"
              >
                Sync Centre
              </button>
            </div>

            <dl className="divide-y divide-slate-200 text-sm">
              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-slate-600 flex items-center gap-2">
                  <Server className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span>Local server</span>
                </dt>
                <dd>
                  {systemStatus.localServerReachable ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-700">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Available
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      Unavailable
                    </span>
                  )}
                </dd>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-slate-600 flex items-center gap-2">
                  <CloudOff className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span>Cloud connection</span>
                </dt>
                <dd>
                  {systemStatus.cloudReachable ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-700">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Connected
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                      <CloudOff className="w-3.5 h-3.5" aria-hidden="true" />
                      Unreachable
                    </span>
                  )}
                </dd>
              </div>

              <div className="py-3 flex items-start justify-between gap-3">
                <dt className="text-slate-600">Last successful sync</dt>
                <dd className="text-right text-xs font-medium text-slate-900 tabular-nums">
                  {formatTimestamp(overview?.status.lastSuccessfulSync ?? systemStatus.lastSuccessfulSync)}
                </dd>
              </div>

              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-slate-600">Pending changes</dt>
                <dd className="text-sm font-semibold text-slate-900 tabular-nums">
                  {overview?.status.pendingCount ?? systemStatus.pendingCount}
                </dd>
              </div>
            </dl>

            <p className="text-xs text-slate-500 leading-relaxed pt-1">
              All normal lookups and saves run directly on the hospital local server so care continues without interruption.
            </p>
          </aside>

          {!isDoc && (
            <aside className="bg-slate-100 border border-slate-200 rounded-xl p-4 text-xs text-slate-700 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold text-slate-900">Clinical record isolation</p>
                <p className="mt-1 leading-relaxed">
                  {isAdmin
                    ? 'Administrator role manages staff, approvals, custom fields, and sync routing without exposing patient clinical notes unless you also hold the Doctor role.'
                    : 'Receptionist role manages patient registration, appointments, doctor assignment, and OPD tokens without access to diagnoses or prescriptions.'}
                </p>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
