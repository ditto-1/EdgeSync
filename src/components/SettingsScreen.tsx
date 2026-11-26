import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import {
  dataService,
  formatTimestamp,
  formatUserRoles,
  getUserRoles,
  isClinicalDoctor,
  ServiceError,
  userHasRole,
} from '../services/dataService.ts';
import type {
  AdminNotification,
  AuditLogEntry,
  CustomFieldCategory,
  CustomFieldDefinition,
  CustomFieldStage,
  CustomFieldType,
  HospitalSettings,
  InvitationCode,
  StaffRole,
  StaffUser,
  SystemStatus,
} from '../types.ts';
import {
  CATEGORY_LABEL_MAP,
  COMMON_FIELD_UNITS,
  CUSTOM_FIELD_CATEGORIES,
  inferCategoryFromStage,
} from '../constants/customFieldCatalog.ts';

interface SettingsScreenProps {
  currentUser: StaffUser;
  systemStatus: SystemStatus;
  onStatusRefresh: () => Promise<void>;
}

const ALL_ROLES: StaffRole[] = ['Doctor', 'Receptionist', 'Administrator'];

const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: 'Words / Text',
  number: 'Numeric',
  date: 'Date',
  select: 'Dropdown list',
  boolean: 'Yes / No',
};

const FIELD_STAGE_LABELS: Record<CustomFieldStage, string> = {
  patient_registration: 'Patient registration',
  appointment_checkin: 'Appointment & check-in',
  consultation: 'Doctor consultation',
};

export function SettingsScreen({
  currentUser,
  systemStatus,
  onStatusRefresh,
}: SettingsScreenProps) {
  const [settings, setSettings] = useState<HospitalSettings | null>(null);
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [invitations, setInvitations] = useState<InvitationCode[]>([]);
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Admin editable connection settings
  const [hospitalName, setHospitalName] = useState('');
  const [districtState, setDistrictState] = useState('');
  const [autoSyncIntervalSec, setAutoSyncIntervalSec] = useState(12);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  // Invite generation & staff roles/approvals
  const [inviteRole, setInviteRole] = useState<'Doctor' | 'Receptionist'>('Doctor');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [staffNotice, setStaffNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, StaffRole[]>>({});
  const [savingRoleFor, setSavingRoleFor] = useState<string | null>(null);
  const [approvalBusyFor, setApprovalBusyFor] = useState<string | null>(null);

  // Custom field builder (cascading category -> label preset/custom -> data type + unit + stage)
  const initialCategory = CUSTOM_FIELD_CATEGORIES[0];
  const initialPreset = initialCategory.presets[0];
  const [newFieldCategory, setNewFieldCategory] = useState<CustomFieldCategory>(initialCategory.id);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [customFieldLabelText, setCustomFieldLabelText] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldType>(initialPreset.type);
  const [newFieldUnitChoice, setNewFieldUnitChoice] = useState<string>(initialPreset.unit ?? '');
  const [customUnitText, setCustomUnitText] = useState('');
  const [newFieldStage, setNewFieldStage] = useState<CustomFieldStage>(initialPreset.stage);
  const [newFieldRequired, setNewFieldRequired] = useState(false);
  const [newFieldOptions, setNewFieldOptions] = useState(
    initialPreset.options ? initialPreset.options.join(', ') : ''
  );
  const [fieldBusy, setFieldBusy] = useState(false);
  const [fieldNotice, setFieldNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Demo reset inline confirmation
  const [confirmReset, setConfirmReset] = useState(false);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);

  const isAdmin = userHasRole(currentUser, 'Administrator');
  const isDoc = isClinicalDoctor(currentUser);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await dataService.getSettings();
      setSettings(res.settings);
      setStaff(res.staff);
      setInvitations(res.invitations);
      setCustomFields(res.customFields ?? []);
      setNotifications(res.notifications ?? []);
      setAuditLogs(res.auditLogs ?? []);
      setHospitalName(res.settings.hospitalName);
      setDistrictState(res.settings.districtState);
      setAutoSyncIntervalSec(res.settings.autoSyncIntervalSec);

      const drafts: Record<string, StaffRole[]> = {};
      for (const member of res.staff) {
        drafts[member.id] = getUserRoles(member);
      }
      setRoleDrafts(drafts);
    } catch (err) {
      setError(
        err instanceof ServiceError ? err.message : 'Unable to load settings from local server.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings, systemStatus.localServerReachable]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      const res = await dataService.updateSettings({
        hospitalName,
        districtState,
        autoSyncIntervalSec,
      });
      setSettings(res.settings);
      setSettingsMsg('Hospital connection settings saved to local server.');
      await onStatusRefresh();
      await loadSettings();
    } catch (err) {
      setSettingsMsg(err instanceof ServiceError ? err.message : 'Could not update settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleGenerateInvite() {
    setInviteBusy(true);
    setStaffNotice(null);
    try {
      const res = await dataService.createInvitation(inviteRole);
      setStaffNotice({
        type: 'ok',
        text: `Generated ${inviteRole} invitation code ${res.invitation.code}.`,
      });
      await loadSettings();
    } catch (err) {
      setStaffNotice({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not generate invitation code.',
      });
    } finally {
      setInviteBusy(false);
    }
  }

  function toggleDraftRole(userId: string, role: StaffRole) {
    setRoleDrafts((prev) => {
      const current = prev[userId] ?? [];
      const exists = current.includes(role);
      const next = exists ? current.filter((r) => r !== role) : [...current, role];
      return { ...prev, [userId]: next };
    });
  }

  async function handleSaveRoles(member: StaffUser) {
    const draft = roleDrafts[member.id] ?? getUserRoles(member);
    if (draft.length === 0) {
      setStaffNotice({ type: 'err', text: 'Select at least one role for the staff member.' });
      return;
    }
    setSavingRoleFor(member.id);
    setStaffNotice(null);
    try {
      await dataService.updateStaffRoles(member.id, draft);
      setStaffNotice({
        type: 'ok',
        text: `Updated roles for ${member.name}: ${draft.join(' + ')}.`,
      });
      await loadSettings();
      await onStatusRefresh();
    } catch (err) {
      setStaffNotice({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not update staff roles.',
      });
    } finally {
      setSavingRoleFor(null);
    }
  }

  async function handleApproveMember(member: StaffUser, approve: boolean) {
    const assignedRoles = roleDrafts[member.id] ?? getUserRoles(member);
    if (approve && assignedRoles.length === 0) {
      setStaffNotice({ type: 'err', text: 'Select at least one role before approving.' });
      return;
    }
    setApprovalBusyFor(member.id);
    setStaffNotice(null);
    try {
      await dataService.approveStaff(member.id, approve, approve ? assignedRoles : undefined);
      setStaffNotice({
        type: 'ok',
        text: approve
          ? `Approved ${member.name} (${assignedRoles.join(' + ')}). Account is now active.`
          : `Declined join request from ${member.name}.`,
      });
      await loadSettings();
      await onStatusRefresh();
    } catch (err) {
      setStaffNotice({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not process approval.',
      });
    } finally {
      setApprovalBusyFor(null);
    }
  }

  async function handleMarkNotificationRead(id: string) {
    try {
      await dataService.markNotificationRead(id);
      await loadSettings();
    } catch {
      // ignore non-critical notification read error
    }
  }

  async function handleToggleStaffActive(member: StaffUser) {
    setStaffNotice(null);
    try {
      await dataService.setStaffActive(member.id, !member.active);
      setStaffNotice({
        type: 'ok',
        text: member.active ? `Deactivated ${member.name}.` : `Reactivated ${member.name}.`,
      });
      await loadSettings();
    } catch (err) {
      setStaffNotice({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not update staff status.',
      });
    }
  }

  const activeCategorySpec =
    CUSTOM_FIELD_CATEGORIES.find((c) => c.id === newFieldCategory) ?? CUSTOM_FIELD_CATEGORIES[0];

  function applyPresetValues(presetId: string, categoryId: CustomFieldCategory) {
    const cat =
      CUSTOM_FIELD_CATEGORIES.find((c) => c.id === categoryId) ?? CUSTOM_FIELD_CATEGORIES[0];
    if (presetId === '__custom__') {
      setSelectedPresetId('__custom__');
      setCustomFieldLabelText('');
      setNewFieldStage(cat.defaultStage);
      setNewFieldUnitChoice('');
      setCustomUnitText('');
      setNewFieldOptions('');
      return;
    }
    const preset = cat.presets.find((p) => p.id === presetId) ?? cat.presets[0];
    setSelectedPresetId(preset.id);
    setNewFieldType(preset.type);
    setNewFieldStage(preset.stage);
    const presetUnit = preset.unit ?? '';
    if (!presetUnit) {
      setNewFieldUnitChoice('');
      setCustomUnitText('');
    } else if (COMMON_FIELD_UNITS.includes(presetUnit)) {
      setNewFieldUnitChoice(presetUnit);
      setCustomUnitText('');
    } else {
      setNewFieldUnitChoice('__custom__');
      setCustomUnitText(presetUnit);
    }
    setNewFieldOptions(preset.options ? preset.options.join(', ') : '');
  }

  function handleCategoryChange(catId: CustomFieldCategory) {
    setNewFieldCategory(catId);
    const cat = CUSTOM_FIELD_CATEGORIES.find((c) => c.id === catId) ?? CUSTOM_FIELD_CATEGORIES[0];
    const first = cat.presets[0];
    if (first) {
      applyPresetValues(first.id, cat.id);
    } else {
      applyPresetValues('__custom__', cat.id);
    }
  }

  async function handleCreateCustomField(e: React.FormEvent) {
    e.preventDefault();
    setFieldNotice(null);

    const activePreset = activeCategorySpec.presets.find((p) => p.id === selectedPresetId);
    const resolvedLabel =
      selectedPresetId === '__custom__'
        ? customFieldLabelText.trim()
        : (activePreset?.label ?? '').trim();

    if (resolvedLabel.length < 2) {
      setFieldNotice({ type: 'err', text: 'Select a field label or enter a custom label.' });
      return;
    }

    const resolvedUnit =
      newFieldUnitChoice === '__custom__' ? customUnitText.trim() : newFieldUnitChoice.trim();

    const parsedOptions =
      newFieldType === 'select'
        ? newFieldOptions
            .split(',')
            .map((opt) => opt.trim())
            .filter(Boolean)
        : undefined;
    if (newFieldType === 'select' && (!parsedOptions || parsedOptions.length < 2)) {
      setFieldNotice({
        type: 'err',
        text: 'Enter at least 2 comma-separated options for a Dropdown list field.',
      });
      return;
    }

    setFieldBusy(true);
    try {
      await dataService.createCustomField({
        label: resolvedLabel,
        category: newFieldCategory,
        type: newFieldType,
        unit: resolvedUnit || undefined,
        stage: newFieldStage,
        required: newFieldRequired,
        options: parsedOptions,
      });
      setCustomFieldLabelText('');
      setNewFieldRequired(false);
      setFieldNotice({
        type: 'ok',
        text: `Added custom field "${resolvedLabel}" (${FIELD_TYPE_LABELS[newFieldType]}${
          resolvedUnit ? `, ${resolvedUnit}` : ''
        }) to ${FIELD_STAGE_LABELS[newFieldStage]}.`,
      });
      await loadSettings();
    } catch (err) {
      setFieldNotice({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not add custom field.',
      });
    } finally {
      setFieldBusy(false);
    }
  }

  async function handleDeleteCustomField(field: CustomFieldDefinition) {
    setFieldNotice(null);
    try {
      await dataService.deleteCustomField(field.id);
      setFieldNotice({ type: 'ok', text: `Removed custom field "${field.label}".` });
      await loadSettings();
    } catch (err) {
      setFieldNotice({
        type: 'err',
        text: err instanceof ServiceError ? err.message : 'Could not remove custom field.',
      });
    }
  }

  async function toggleSimulatedCloud() {
    setDemoNotice(null);
    await dataService.updateDemoState({
      simulateCloudOffline: !systemStatus.demoState.simulateCloudOffline,
    });
    await onStatusRefresh();
    setDemoNotice(
      !systemStatus.demoState.simulateCloudOffline
        ? 'Simulated cloud disconnected. Local hospital server remains active.'
        : 'Simulated cloud connectivity restored. Automatic sync triggered.'
    );
  }

  async function toggleSimulatedLocal() {
    setDemoNotice(null);
    await dataService.updateDemoState({
      simulateLocalOffline: !systemStatus.demoState.simulateLocalOffline,
    });
    await onStatusRefresh();
    setDemoNotice(
      !systemStatus.demoState.simulateLocalOffline
        ? 'Simulated hospital local server outage enabled. Save operations will fail safely.'
        : 'Simulated hospital local server restored.'
    );
  }

  async function handleFailNextSync() {
    setDemoNotice(null);
    await dataService.updateDemoState({
      failNextSync: !systemStatus.demoState.failNextSync,
    });
    await onStatusRefresh();
  }

  async function handleSimulateConflict() {
    setDemoNotice(null);
    try {
      const res = await dataService.simulateConflict();
      setDemoNotice(res.message);
      await onStatusRefresh();
    } catch (err) {
      setDemoNotice(err instanceof ServiceError ? err.message : 'Could not simulate conflict.');
    }
  }

  async function handleResetDemo() {
    await dataService.resetDemoData();
    setConfirmReset(false);
    setDemoNotice('Prototype dataset reset to initial fictional Indian hospital records.');
    await onStatusRefresh();
    await loadSettings();
  }

  const pendingStaff = staff.filter((s) => s.approvalStatus === 'pending');
  const managedStaff = staff.filter((s) => s.approvalStatus !== 'pending');
  const unreadNotifications = notifications.filter((n) => !n.read);

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 flex items-center justify-between"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadSettings()}
            className="rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-semibold text-red-800 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Hospital Identity + Signed-In User */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Hospital & site identity</h2>
          {loading && !settings ? (
            <div className="h-24 bg-slate-100 rounded animate-pulse" />
          ) : (
            <dl className="divide-y divide-slate-200 text-sm">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Hospital name</dt>
                <dd className="font-semibold text-slate-900 text-right">
                  {settings?.hospitalName ?? currentUser.hospitalName}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Site identifier</dt>
                <dd className="font-mono font-semibold text-slate-900">
                  {settings?.siteId ?? currentUser.siteId}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Location</dt>
                <dd className="text-slate-900 text-right">
                  {settings?.districtState ?? 'Dharmapuri District, Tamil Nadu'}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Signed-in user & role permissions</h2>
          <dl className="divide-y divide-slate-200 text-sm">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Staff name</dt>
              <dd className="font-semibold text-slate-900">{currentUser.name}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Staff ID / Email</dt>
              <dd className="font-mono text-xs text-slate-800 text-right">
                {currentUser.staffId} · {currentUser.email}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Assigned roles</dt>
              <dd className="font-semibold text-teal-800 text-right">
                {formatUserRoles(currentUser)}
              </dd>
            </div>
          </dl>
          {isAdmin && !isDoc && (
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              Administrative role only: clinical diagnoses, vitals, allergies, and prescriptions remain hidden unless a Doctor role is also assigned.
            </p>
          )}
        </section>
      </div>

      {/* Pending Staff Join Requests & Admin Notifications */}
      {isAdmin && (pendingStaff.length > 0 || unreadNotifications.length > 0) && (
        <section className="bg-white border border-amber-300 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 pb-4">
            <div className="flex items-center gap-2.5">
              <Bell className="w-4 h-4 text-amber-700" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Admin inbox · Staff join approvals & alerts
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Staff who register with an invitation code require administrator approval before signing in.
                </p>
              </div>
            </div>
            <span className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-semibold text-amber-900 tabular-nums">
              {pendingStaff.length} pending approval{pendingStaff.length === 1 ? '' : 's'}
            </span>
          </div>

          {pendingStaff.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Awaiting administrator approval
              </h3>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200">
                {pendingStaff.map((member) => {
                  const selectedRoles = roleDrafts[member.id] ?? getUserRoles(member);
                  const busy = approvalBusyFor === member.id;
                  return (
                    <div
                      key={member.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{member.name}</div>
                        <div className="text-xs font-mono text-slate-500 mt-0.5">
                          {member.staffId} · {member.email} · Requested {formatTimestamp(member.createdAt)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex flex-wrap items-center gap-2.5 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs">
                          <span className="text-slate-500 font-medium">Assign roles:</span>
                          {ALL_ROLES.map((r) => (
                            <label key={r} className="inline-flex items-center gap-1.5 text-slate-800 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={selectedRoles.includes(r)}
                                onChange={() => toggleDraftRole(member.id, r)}
                                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                              />
                              <span>{r}</span>
                            </label>
                          ))}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApproveMember(member, true)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                          >
                            <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{busy ? 'Saving…' : 'Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApproveMember(member, false)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                          >
                            <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Decline</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {unreadNotifications.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Recent notifications ({unreadNotifications.length})
              </h3>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs">
                {unreadNotifications.map((notif) => (
                  <div key={notif.id} className="p-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-semibold text-slate-900">{notif.title}</div>
                      <div className="text-slate-600 mt-0.5">{notif.message}</div>
                      <div className="text-slate-400 mt-0.5 tabular-nums">
                        {formatTimestamp(notif.createdAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleMarkNotificationRead(notif.id)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
                    >
                      Mark read
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Staff & Composite Role Matrix + Invitation Codes (Administrator Only) */}
      {isAdmin && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Staff role matrix & invitation codes
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Assign composite roles (e.g., grant Administrator powers to a Doctor) or generate invitation codes for {settings?.hospitalName ?? currentUser.hospitalName}.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                aria-label="Select invitation role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'Doctor' | 'Receptionist')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
              >
                <option value="Doctor">Doctor invite</option>
                <option value="Receptionist">Receptionist invite</option>
              </select>
              <button
                type="button"
                disabled={inviteBusy || !systemStatus.cloudReachable}
                onClick={() => void handleGenerateInvite()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Generate code</span>
              </button>
            </div>
          </div>

          {!systemStatus.cloudReachable && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Cloud connection is required to generate new hospital invitation codes in version 1.
            </p>
          )}

          {staffNotice && (
            <div
              role="status"
              className={`rounded-lg border px-3.5 py-2 text-xs font-medium ${
                staffNotice.type === 'ok'
                  ? 'border-green-200 bg-green-50 text-green-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {staffNotice.text}
            </div>
          )}

          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2">
                Hospital staff accounts ({managedStaff.length})
              </h3>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs">
                {managedStaff.map((member) => {
                  const currentRoles = getUserRoles(member);
                  const draftRoles = roleDrafts[member.id] ?? currentRoles;
                  const rolesChanged =
                    draftRoles.length !== currentRoles.length ||
                    draftRoles.some((r) => !currentRoles.includes(r));
                  const isSelf = member.id === currentUser.id;

                  return (
                    <div
                      key={member.id}
                      className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                          <span>{member.name}</span>
                          {isSelf && (
                            <span className="text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded px-1.5 py-0.5">
                              You
                            </span>
                          )}
                          {member.approvalStatus === 'rejected' && (
                            <span className="text-red-700 font-normal">(Declined)</span>
                          )}
                          {!member.active && member.approvalStatus !== 'rejected' && (
                            <span className="text-red-700 font-normal">(Deactivated)</span>
                          )}
                        </div>
                        <div className="font-mono text-slate-500 mt-0.5">
                          {member.staffId} · {member.email}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex flex-wrap items-center gap-2.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                          {ALL_ROLES.map((roleOpt) => {
                            const disableOwnAdmin = isSelf && roleOpt === 'Administrator';
                            return (
                              <label
                                key={roleOpt}
                                className={`inline-flex items-center gap-1.5 ${
                                  disableOwnAdmin
                                    ? 'text-slate-400 cursor-not-allowed'
                                    : 'text-slate-800 cursor-pointer'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={disableOwnAdmin}
                                  checked={draftRoles.includes(roleOpt)}
                                  onChange={() => toggleDraftRole(member.id, roleOpt)}
                                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                                />
                                <span>{roleOpt}</span>
                              </label>
                            );
                          })}
                        </div>

                        {rolesChanged && (
                          <button
                            type="button"
                            disabled={savingRoleFor === member.id}
                            onClick={() => void handleSaveRoles(member)}
                            className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800 cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{savingRoleFor === member.id ? 'Saving…' : 'Save roles'}</span>
                          </button>
                        )}

                        {!isSelf && member.approvalStatus === 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleToggleStaffActive(member)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            {member.active ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2">
                Invitation codes ({invitations.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {invitations.map((inv) => (
                  <div
                    key={inv.code}
                    className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-mono font-bold text-slate-900 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        {inv.code}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {inv.usedByEmail
                          ? `Claimed by ${inv.usedByEmail}`
                          : `Issued by ${inv.createdBy}`}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold text-slate-800">{inv.role}</div>
                      <div className={inv.usedByEmail ? 'text-slate-400' : 'text-green-700 font-medium'}>
                        {inv.usedByEmail ? 'Used' : 'Available'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Hospital Custom Intake & Clinical Fields */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-teal-700" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Hospital-specific data fields
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure custom numeric, word, date, dropdown, or yes/no fields collected during registration, appointment check-in, or consultation.
              </p>
            </div>
          </div>
          {!isAdmin && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Administrator access required to configure
            </span>
          )}
        </div>

        {isAdmin && (
          <form
            onSubmit={handleCreateCustomField}
            className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3.5 text-xs"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cf-category" className="block font-medium text-slate-700 mb-1">
                  1. Which area does this field relate to?
                </label>
                <select
                  id="cf-category"
                  value={newFieldCategory}
                  onChange={(e) => handleCategoryChange(e.target.value as CustomFieldCategory)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {CUSTOM_FIELD_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">{activeCategorySpec.description}</p>
              </div>

              <div>
                <label htmlFor="cf-preset" className="block font-medium text-slate-700 mb-1">
                  2. Field label (suggested list or custom)
                </label>
                <select
                  id="cf-preset"
                  value={selectedPresetId}
                  onChange={(e) => applyPresetValues(e.target.value, newFieldCategory)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {activeCategorySpec.presets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label} — {FIELD_TYPE_LABELS[preset.type]}
                      {preset.unit ? ` (${preset.unit})` : ''}
                    </option>
                  ))}
                  <option value="__custom__">Custom label (enter your own)…</option>
                </select>

                {selectedPresetId === '__custom__' && (
                  <input
                    id="cf-custom-label"
                    type="text"
                    aria-label="Custom field label"
                    placeholder="Type custom field label (e.g. Post-Prandial Blood Sugar)"
                    value={customFieldLabelText}
                    onChange={(e) => setCustomFieldLabelText(e.target.value)}
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label htmlFor="cf-type" className="block font-medium text-slate-700 mb-1">
                  3. Data type
                </label>
                <select
                  id="cf-type"
                  value={newFieldType}
                  onChange={(e) => {
                    const nextType = e.target.value as CustomFieldType;
                    setNewFieldType(nextType);
                    if (nextType !== 'number') {
                      setNewFieldUnitChoice('');
                      setCustomUnitText('');
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="text">Words / Text</option>
                  <option value="number">Numeric</option>
                  <option value="date">Date</option>
                  <option value="select">Dropdown list</option>
                  <option value="boolean">Yes / No</option>
                </select>
              </div>

              <div>
                <label htmlFor="cf-unit" className="block font-medium text-slate-700 mb-1">
                  4. Measurement unit
                </label>
                <select
                  id="cf-unit"
                  value={newFieldUnitChoice}
                  onChange={(e) => setNewFieldUnitChoice(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="">No unit (text / categorical)</option>
                  {COMMON_FIELD_UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                  <option value="__custom__">Custom unit…</option>
                </select>

                {newFieldUnitChoice === '__custom__' && (
                  <input
                    id="cf-custom-unit"
                    type="text"
                    aria-label="Custom unit"
                    placeholder="e.g., tablets, mIU/mL, score"
                    value={customUnitText}
                    onChange={(e) => setCustomUnitText(e.target.value)}
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                )}
              </div>

              <div>
                <label htmlFor="cf-stage" className="block font-medium text-slate-700 mb-1">
                  5. Collected during
                </label>
                <select
                  id="cf-stage"
                  value={newFieldStage}
                  onChange={(e) => setNewFieldStage(e.target.value as CustomFieldStage)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="patient_registration">Patient registration</option>
                  <option value="appointment_checkin">Appointment & check-in</option>
                  <option value="consultation">Doctor consultation</option>
                </select>
              </div>
            </div>

            {newFieldType === 'select' && (
              <div>
                <label htmlFor="cf-options" className="block font-medium text-slate-700 mb-1">
                  Dropdown options (comma-separated)
                </label>
                <input
                  id="cf-options"
                  type="text"
                  placeholder="e.g., BPL, APL, Antyodaya, Uninsured"
                  value={newFieldOptions}
                  onChange={(e) => setNewFieldOptions(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={newFieldRequired}
                  onChange={(e) => setNewFieldRequired(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Required field during workflow</span>
              </label>

              <button
                type="submit"
                disabled={fieldBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{fieldBusy ? 'Adding…' : 'Add hospital field'}</span>
              </button>
            </div>
          </form>
        )}

        {fieldNotice && (
          <div
            role="status"
            className={`rounded-lg border px-3.5 py-2 text-xs font-medium ${
              fieldNotice.type === 'ok'
                ? 'border-green-200 bg-green-50 text-green-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {fieldNotice.text}
          </div>
        )}

        {customFields.length === 0 ? (
          <p className="text-xs text-slate-500">
            No custom hospital fields configured yet.
          </p>
        ) : (
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs">
            {customFields.map((field) => {
              const catLabel =
                CATEGORY_LABEL_MAP[field.category ?? inferCategoryFromStage(field.stage)];
              return (
                <div key={field.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-2">
                      <span>{field.label}</span>
                      {field.unit && (
                        <span className="font-mono text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded px-1.5 py-0.5">
                          {field.unit}
                        </span>
                      )}
                      {field.required && (
                        <span className="text-red-700 font-medium">*Required</span>
                      )}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      Area: <span className="text-slate-700 font-medium">{catLabel}</span> · Stage:{' '}
                      <span className="text-slate-700 font-medium">{FIELD_STAGE_LABELS[field.stage]}</span> · Type:{' '}
                      <span className="text-slate-700 font-medium">{FIELD_TYPE_LABELS[field.type]}</span>
                      {field.unit && (
                        <>
                          {' '}
                          · Unit: <span className="text-slate-700 font-mono font-medium">{field.unit}</span>
                        </>
                      )}
                      {field.options && field.options.length > 0 && (
                        <span> · Options: {field.options.join(', ')}</span>
                      )}
                    </div>
                  </div>

                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteCustomField(field)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Connection Configuration (Admin Editable / Read-only for others) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Connection configuration</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              API credentials and cloud sync tokens remain server-side and are never sent to the browser.
            </p>
          </div>
          {!isAdmin && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Administrator access required to modify
            </span>
          )}
        </div>

        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <label htmlFor="set-hospital" className="block text-xs font-medium text-slate-700 mb-1">
              Hospital display name
            </label>
            <input
              id="set-hospital"
              type="text"
              disabled={!isAdmin}
              value={hospitalName}
              onChange={(e) => setHospitalName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>
          <div>
            <label htmlFor="set-district" className="block text-xs font-medium text-slate-700 mb-1">
              District / State
            </label>
            <input
              id="set-district"
              type="text"
              disabled={!isAdmin}
              value={districtState}
              onChange={(e) => setDistrictState(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Local hospital server endpoint
            </label>
            <input
              type="text"
              readOnly
              value={settings?.localServerUrl ?? '/api/local'}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 font-mono text-xs text-slate-700"
            />
          </div>
          <div>
            <label htmlFor="set-interval" className="block text-xs font-medium text-slate-700 mb-1">
              Background sync interval (seconds)
            </label>
            <input
              id="set-interval"
              type="number"
              min={5}
              max={300}
              disabled={!isAdmin}
              value={autoSyncIntervalSec}
              onChange={(e) => setAutoSyncIntervalSec(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 tabular-nums disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          {isAdmin && (
            <div className="md:col-span-2 flex items-center justify-between gap-4 pt-1">
              <div className="text-xs text-green-700 font-medium">{settingsMsg}</div>
              <button
                type="submit"
                disabled={savingSettings}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
              >
                {savingSettings ? 'Saving…' : 'Save configuration'}
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Audit Activity Log */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-slate-600" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {isAdmin ? 'Hospital-wide audit activity metadata' : 'Your recent audit activity'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAdmin
                  ? 'Tracks staff approvals, role changes, appointments, sync retries, and record updates without exposing clinical notes.'
                  : 'Displays actions recorded under your staff account.'}
              </p>
            </div>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{auditLogs.length} entries</span>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No audit entries recorded yet.</p>
        ) : (
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs max-h-72 overflow-y-auto">
            {auditLogs.slice(0, 30).map((entry) => (
              <div key={entry.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">{entry.summary}</div>
                  <div className="text-slate-500 mt-0.5">
                    {entry.actorName} ({entry.actorRoles.join(' + ')}) ·{' '}
                    <span className="font-mono">{entry.action}</span>
                  </div>
                </div>
                <div className="text-slate-500 tabular-nums whitespace-nowrap">
                  {formatTimestamp(entry.timestamp)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Clearly Separated Demo Mode Section */}
      <section className="bg-white border border-slate-300 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-base font-bold text-slate-900">
            Demo mode · Offline & fault simulation
          </h2>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            This prototype runs a local Express API (<span className="font-mono">/api/local</span>) backed by JSON files on disk and an in-process simulated cloud sync target (<span className="font-mono">/api/cloud</span>). Real browser network status (<span className="font-mono">{systemStatus.browserOnline ? 'navigator.onLine = true' : 'navigator.onLine = false'}</span>) is tracked separately from simulated outages below.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900">Simulated cloud service</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Disconnect cloud while hospital local server keeps running
              </p>
            </div>
            <button
              type="button"
              onClick={() => void toggleSimulatedCloud()}
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                systemStatus.demoState.simulateCloudOffline
                  ? 'border-amber-400 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {systemStatus.demoState.simulateCloudOffline ? 'Restore cloud' : 'Disconnect cloud'}
            </button>
          </div>

          <div className="border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900">Simulated local hospital server</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Test local server failure and form-preservation retry flow
              </p>
            </div>
            <button
              type="button"
              onClick={() => void toggleSimulatedLocal()}
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                systemStatus.demoState.simulateLocalOffline
                  ? 'border-red-400 bg-red-50 text-red-900'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {systemStatus.demoState.simulateLocalOffline
                ? 'Restore local server'
                : 'Simulate local outage'}
            </button>
          </div>

          <div className="border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900">Simulate transient sync failure</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Next sync attempt returns a 502 error and queues backoff retry
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleFailNextSync()}
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                systemStatus.demoState.failNextSync
                  ? 'border-red-400 bg-red-50 text-red-900'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {systemStatus.demoState.failNextSync ? 'Armed (Fail next sync)' : 'Arm sync failure'}
            </button>
          </div>

          <div className="border border-slate-200 rounded-lg p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900">Simulate record conflict</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Creates a version mismatch between local OPD and District Hub
              </p>
            </div>
            <button
              type="button"
              disabled={!isAdmin && !isDoc}
              onClick={() => void handleSimulateConflict()}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              Trigger conflict
            </button>
          </div>
        </div>

        {demoNotice && (
          <div
            role="status"
            className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-800 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
            <span>{demoNotice}</span>
          </div>
        )}

        <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-500 flex items-center gap-2">
            <Server className="w-4 h-4 text-slate-400" aria-hidden="true" />
            <span>
              Last cloud sync:{' '}
              <span className="tabular-nums">{formatTimestamp(systemStatus.lastSuccessfulSync)}</span>
            </span>
          </div>

          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset demo dataset</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-red-800 flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                Reset all patients, visits, and queue to initial seed?
              </span>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleResetDemo()}
                className="rounded-md bg-red-700 px-3 py-1 text-xs font-semibold text-white hover:bg-red-800 cursor-pointer"
              >
                Confirm reset
              </button>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <span className="font-semibold text-slate-800">Prototype boundary note:</span>{' '}
            Local storage uses atomic JSON files via Express (<span className="font-mono">.data/local-hospital.json</span>) and cloud sync targets an in-process simulated endpoint (<span className="font-mono">.data/cloud-central.json</span>). No external database or cloud environment variables are required for this prototype.
          </div>
        </div>
      </section>
    </div>
  );
}
