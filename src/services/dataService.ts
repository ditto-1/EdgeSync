import type {
  AdminNotification,
  Appointment,
  AppointmentStatus,
  AuditLogEntry,
  ClinicalAmendment,
  ConflictSnapshot,
  CustomFieldCategory,
  CustomFieldDefinition,
  CustomFieldStage,
  CustomFieldType,
  DemoState,
  HospitalSettings,
  HospitalSite,
  InvitationCode,
  OverviewSummary,
  Patient,
  PatientInput,
  PrescriptionItem,
  RegisterHospitalInput,
  RegisterHospitalResponse,
  ReplayDeduplicationResult,
  StaffRole,
  StaffUser,
  SyncQueueItem,
  SystemStatus,
  Visit,
  VisitInput,
} from '../types.ts';

const TOKEN_STORAGE_KEY = 'edgesync_session_token';

export function getUserRoles(user: Pick<StaffUser, 'role' | 'roles'> | null | undefined): StaffRole[] {
  if (!user) return [];
  if (Array.isArray(user.roles) && user.roles.length > 0) return user.roles;
  return [user.role];
}

export function userHasRole(
  user: Pick<StaffUser, 'role' | 'roles'> | null | undefined,
  role: StaffRole
): boolean {
  return getUserRoles(user).includes(role);
}

export function isClinicalDoctor(user: Pick<StaffUser, 'role' | 'roles'> | null | undefined): boolean {
  return userHasRole(user, 'Doctor');
}

export function formatUserRoles(user: Pick<StaffUser, 'role' | 'roles'> | null | undefined): string {
  return getUserRoles(user).join(' + ');
}

export class ServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 500, code = 'SERVICE_ERROR') {
    super(message);
    this.name = 'ServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface AuthSessionResponse {
  user: StaffUser;
  hospital: {
    hospitalName: string;
    siteId: string;
  };
}

export interface PatientListResponse {
  items: Patient[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface PatientRecordResponse {
  patient: Patient;
  visits: Visit[];
  canAccessClinical: boolean;
  customFields: CustomFieldDefinition[];
}

export interface SyncCentreResponse {
  status: SystemStatus;
  queue: SyncQueueItem[];
  doctors: Array<{ id: string; staffId: string; name: string }>;
}

export interface SettingsResponse {
  settings: HospitalSettings;
  staff: StaffUser[];
  invitations: InvitationCode[];
  customFields: CustomFieldDefinition[];
  notifications: AdminNotification[];
  auditLogs: AuditLogEntry[];
  status: SystemStatus;
}

export interface BookAppointmentInput {
  patientId: string;
  doctorId: string;
  appointmentDate?: string;
  slotTime?: string;
  reason?: string;
  checkInNow?: boolean;
  customValues?: Record<string, string>;
}

export interface CreateCustomFieldInput {
  label: string;
  category?: CustomFieldCategory;
  type: CustomFieldType;
  unit?: string;
  stage: CustomFieldStage;
  required: boolean;
  options?: string[];
}

export interface EdgeSyncDataService {
  getStoredToken(): string | null;
  clearStoredToken(): void;
  checkConnectivity(): Promise<SystemStatus>;
  listHospitals(): Promise<{ hospitals: HospitalSite[] }>;
  lookupHospital(siteId: string): Promise<{ hospital: HospitalSite }>;
  registerHospital(input: RegisterHospitalInput): Promise<RegisterHospitalResponse>;
  login(
    identifier: string,
    password: string,
    siteId?: string
  ): Promise<AuthSessionResponse & { token: string }>;
  signup(params: {
    name: string;
    email: string;
    password: string;
    invitationCode: string;
  }): Promise<{ message: string; user: StaffUser }>;
  requestPasswordReset(email: string): Promise<{
    message: string;
    prototypeResetCode?: string;
    expiresAt: string;
  }>;
  confirmPasswordReset(params: {
    email: string;
    resetCode: string;
    newPassword: string;
  }): Promise<{ message: string }>;
  restoreSession(): Promise<AuthSessionResponse | null>;
  logout(): Promise<void>;
  getOverview(): Promise<OverviewSummary>;
  listAppointments(date?: string): Promise<{ appointments: Appointment[] }>;
  bookAppointment(input: BookAppointmentInput): Promise<{ appointment: Appointment }>;
  updateAppointmentStatus(
    appointmentId: string,
    patch: {
      status?: AppointmentStatus;
      doctorId?: string;
      customValues?: Record<string, string>;
    }
  ): Promise<{ appointment: Appointment }>;
  listPatients(params: {
    query: string;
    status: string;
    page: number;
    pageSize: number;
  }): Promise<PatientListResponse>;
  registerPatient(input: PatientInput): Promise<{ patient: Patient; queueItem: SyncQueueItem }>;
  getPatientRecord(patientId: string): Promise<PatientRecordResponse>;
  updatePatient(patientId: string, input: Partial<PatientInput>): Promise<{ patient: Patient; queueItem: SyncQueueItem }>;
  addVisit(patientId: string, input: VisitInput): Promise<{ visit: Visit; queueItem: SyncQueueItem | null }>;
  updateDraftVisit(visitId: string, input: Partial<VisitInput>): Promise<{ visit: Visit; queueItem: SyncQueueItem | null }>;
  amendVisit(
    visitId: string,
    payload: {
      reason: string;
      assessment?: string;
      treatmentNotes?: string;
      prescriptions?: PrescriptionItem[];
    }
  ): Promise<{ visit: Visit; amendment: ClinicalAmendment; queueItem: SyncQueueItem }>;
  getSyncCentre(): Promise<SyncCentreResponse>;
  runSyncNow(): Promise<{
    result: { attempted: number; synced: number; failed: number; conflicts: number; error?: string };
    status: SystemStatus;
  }>;
  retryQueueItem(queueId: string): Promise<{
    result: { attempted: number; synced: number; failed: number; conflicts: number; error?: string };
    status: SystemStatus;
  }>;
  replayOperation(queueId: string): Promise<ReplayDeduplicationResult>;
  routeConflict(
    queueId: string,
    doctorId: string,
    note?: string
  ): Promise<{ ok: boolean; queueItem: SyncQueueItem }>;
  resolveConflict(
    queueId: string,
    resolution: 'keep_local' | 'keep_cloud' | 'merge',
    mergedFields?: Partial<ConflictSnapshot>
  ): Promise<{ ok: boolean; patient: Patient; status: SystemStatus }>;
  getSettings(): Promise<SettingsResponse>;
  updateSettings(input: Partial<HospitalSettings>): Promise<{ settings: HospitalSettings }>;
  approveStaff(userId: string, approve: boolean, roles?: StaffRole[]): Promise<{ staff: StaffUser }>;
  updateStaffRoles(userId: string, roles: StaffRole[]): Promise<{ staff: StaffUser }>;
  setStaffActive(userId: string, active: boolean): Promise<{ staff: StaffUser }>;
  markNotificationRead(notificationId: string): Promise<{ ok: boolean }>;
  listCustomFields(): Promise<{ customFields: CustomFieldDefinition[] }>;
  createCustomField(input: CreateCustomFieldInput): Promise<{ customField: CustomFieldDefinition }>;
  deleteCustomField(fieldId: string): Promise<{ ok: boolean }>;
  createInvitation(role: 'Doctor' | 'Receptionist'): Promise<{ invitation: InvitationCode }>;
  getDemoState(): Promise<SystemStatus>;
  updateDemoState(patch: Partial<DemoState>): Promise<{ status: SystemStatus; autoSyncResult: unknown }>;
  simulateConflict(): Promise<{ message: string; status: SystemStatus }>;
  resetDemoData(): Promise<{ ok: boolean; status: SystemStatus }>;
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = sessionStorage.getItem(TOKEN_STORAGE_KEY);
  const headers = new Headers(options.headers ?? {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, { ...options, headers, credentials: 'include' });
  } catch {
    throw new ServiceError(
      'Hospital server unavailable. This change has not been saved.',
      503,
      'LOCAL_SERVER_UNAVAILABLE'
    );
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON response
  }

  if (!response.ok) {
    const message =
      typeof data.error === 'string'
        ? data.error
        : response.status === 503
          ? 'Hospital server unavailable. This change has not been saved.'
          : `Request failed (${response.status})`;
    const code =
      typeof data.code === 'string'
        ? data.code
        : response.status === 503
          ? 'LOCAL_SERVER_UNAVAILABLE'
          : response.status === 401
            ? 'UNAUTHORIZED'
            : response.status === 403
              ? 'FORBIDDEN'
              : 'REQUEST_FAILED';
    throw new ServiceError(message, response.status, code);
  }

  return data as T;
}

class HttpLocalEdgeSyncService implements EdgeSyncDataService {
  getStoredToken(): string | null {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY);
  }

  clearStoredToken(): void {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }

  async checkConnectivity(): Promise<SystemStatus> {
    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

    let localServerReachable = false;
    let demoStatus: SystemStatus | null = null;
    const token = this.getStoredToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    try {
      const localRes = await fetch('/api/local/health', { cache: 'no-store', headers });
      if (localRes.ok) {
        localServerReachable = true;
        const body = (await localRes.json()) as { status?: SystemStatus };
        if (body.status) demoStatus = body.status;
      }
    } catch {
      localServerReachable = false;
    }

    let cloudReachable = false;
    try {
      const cloudRes = await fetch('/api/cloud/health', { cache: 'no-store' });
      cloudReachable = cloudRes.ok;
    } catch {
      cloudReachable = false;
    }

    if (!demoStatus) {
      try {
        const fallback = await fetch('/api/demo/state', { cache: 'no-store', headers });
        if (fallback.ok) {
          demoStatus = (await fallback.json()) as SystemStatus;
        }
      } catch {
        // Ignore if server process itself is down
      }
    }

    return {
      localServerReachable,
      cloudReachable,
      browserOnline,
      lastSuccessfulSync: demoStatus?.lastSuccessfulSync ?? null,
      pendingCount: demoStatus?.pendingCount ?? 0,
      syncedCount: demoStatus?.syncedCount ?? 0,
      failedCount: demoStatus?.failedCount ?? 0,
      conflictCount: demoStatus?.conflictCount ?? 0,
      pendingApprovalCount: demoStatus?.pendingApprovalCount ?? 0,
      demoState: demoStatus?.demoState ?? {
        simulateCloudOffline: !cloudReachable,
        simulateLocalOffline: !localServerReachable,
        failNextSync: false,
      },
    };
  }

  async listHospitals(): Promise<{ hospitals: HospitalSite[] }> {
    return requestJson<{ hospitals: HospitalSite[] }>('/api/local/hospitals');
  }

  async lookupHospital(siteId: string): Promise<{ hospital: HospitalSite }> {
    const qs = new URLSearchParams({ siteId: siteId.trim() });
    return requestJson<{ hospital: HospitalSite }>(`/api/local/hospitals/lookup?${qs.toString()}`);
  }

  async registerHospital(input: RegisterHospitalInput): Promise<RegisterHospitalResponse> {
    return requestJson<RegisterHospitalResponse>('/api/local/hospitals/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async login(
    identifier: string,
    password: string,
    siteId?: string
  ): Promise<AuthSessionResponse & { token: string }> {
    const res = await requestJson<AuthSessionResponse & { token: string }>('/api/local/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password, siteId }),
    });
    sessionStorage.setItem(TOKEN_STORAGE_KEY, res.token);
    return res;
  }

  async signup(params: {
    name: string;
    email: string;
    password: string;
    invitationCode: string;
  }): Promise<{ message: string; user: StaffUser }> {
    return requestJson<{ message: string; user: StaffUser }>('/api/local/auth/signup', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }

  async requestPasswordReset(email: string): Promise<{
    message: string;
    prototypeResetCode?: string;
    expiresAt: string;
  }> {
    return requestJson('/api/local/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  }

  async confirmPasswordReset(params: {
    email: string;
    resetCode: string;
    newPassword: string;
  }): Promise<{ message: string }> {
    return requestJson('/api/local/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }

  async restoreSession(): Promise<AuthSessionResponse | null> {
    const token = this.getStoredToken();
    if (!token) return null;
    try {
      return await requestJson<AuthSessionResponse>('/api/local/auth/session');
    } catch (err) {
      if (err instanceof ServiceError && err.statusCode === 401) {
        this.clearStoredToken();
        return null;
      }
      throw err;
    }
  }

  async logout(): Promise<void> {
    try {
      await requestJson('/api/local/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session token regardless of server reachability
    } finally {
      this.clearStoredToken();
    }
  }

  async getOverview(): Promise<OverviewSummary> {
    return requestJson<OverviewSummary>('/api/local/overview');
  }

  async listAppointments(date?: string): Promise<{ appointments: Appointment[] }> {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return requestJson<{ appointments: Appointment[] }>(`/api/local/appointments${qs}`);
  }

  async bookAppointment(input: BookAppointmentInput): Promise<{ appointment: Appointment }> {
    return requestJson<{ appointment: Appointment }>('/api/local/appointments', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async updateAppointmentStatus(
    appointmentId: string,
    patch: {
      status?: AppointmentStatus;
      doctorId?: string;
      customValues?: Record<string, string>;
    }
  ): Promise<{ appointment: Appointment }> {
    return requestJson<{ appointment: Appointment }>(
      `/api/local/appointments/${encodeURIComponent(appointmentId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  }

  async listPatients(params: {
    query: string;
    status: string;
    page: number;
    pageSize: number;
  }): Promise<PatientListResponse> {
    const search = new URLSearchParams({
      q: params.query,
      status: params.status,
      page: String(params.page),
      pageSize: String(params.pageSize),
    });
    return requestJson<PatientListResponse>(`/api/local/patients?${search.toString()}`);
  }

  async registerPatient(input: PatientInput): Promise<{ patient: Patient; queueItem: SyncQueueItem }> {
    return requestJson<{ patient: Patient; queueItem: SyncQueueItem }>('/api/local/patients', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async getPatientRecord(patientId: string): Promise<PatientRecordResponse> {
    return requestJson<PatientRecordResponse>(`/api/local/patients/${encodeURIComponent(patientId)}`);
  }

  async updatePatient(
    patientId: string,
    input: Partial<PatientInput>
  ): Promise<{ patient: Patient; queueItem: SyncQueueItem }> {
    return requestJson<{ patient: Patient; queueItem: SyncQueueItem }>(
      `/api/local/patients/${encodeURIComponent(patientId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    );
  }

  async addVisit(patientId: string, input: VisitInput): Promise<{ visit: Visit; queueItem: SyncQueueItem | null }> {
    return requestJson<{ visit: Visit; queueItem: SyncQueueItem | null }>(
      `/api/local/patients/${encodeURIComponent(patientId)}/visits`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
  }

  async updateDraftVisit(
    visitId: string,
    input: Partial<VisitInput>
  ): Promise<{ visit: Visit; queueItem: SyncQueueItem | null }> {
    return requestJson<{ visit: Visit; queueItem: SyncQueueItem | null }>(
      `/api/local/visits/${encodeURIComponent(visitId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      }
    );
  }

  async amendVisit(
    visitId: string,
    payload: {
      reason: string;
      assessment?: string;
      treatmentNotes?: string;
      prescriptions?: PrescriptionItem[];
    }
  ): Promise<{ visit: Visit; amendment: ClinicalAmendment; queueItem: SyncQueueItem }> {
    return requestJson<{ visit: Visit; amendment: ClinicalAmendment; queueItem: SyncQueueItem }>(
      `/api/local/visits/${encodeURIComponent(visitId)}/amend`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  async getSyncCentre(): Promise<SyncCentreResponse> {
    return requestJson<SyncCentreResponse>('/api/local/sync');
  }

  async runSyncNow(): Promise<{
    result: { attempted: number; synced: number; failed: number; conflicts: number; error?: string };
    status: SystemStatus;
  }> {
    return requestJson('/api/local/sync/run', { method: 'POST' });
  }

  async retryQueueItem(queueId: string): Promise<{
    result: { attempted: number; synced: number; failed: number; conflicts: number; error?: string };
    status: SystemStatus;
  }> {
    return requestJson(`/api/local/sync/retry/${encodeURIComponent(queueId)}`, { method: 'POST' });
  }

  async replayOperation(queueId: string): Promise<ReplayDeduplicationResult> {
    return requestJson<ReplayDeduplicationResult>(
      `/api/local/sync/replay/${encodeURIComponent(queueId)}`,
      { method: 'POST' }
    );
  }

  async routeConflict(
    queueId: string,
    doctorId: string,
    note?: string
  ): Promise<{ ok: boolean; queueItem: SyncQueueItem }> {
    return requestJson(`/api/local/sync/conflicts/${encodeURIComponent(queueId)}/route`, {
      method: 'POST',
      body: JSON.stringify({ doctorId, note }),
    });
  }

  async resolveConflict(
    queueId: string,
    resolution: 'keep_local' | 'keep_cloud' | 'merge',
    mergedFields?: Partial<ConflictSnapshot>
  ): Promise<{ ok: boolean; patient: Patient; status: SystemStatus }> {
    return requestJson(`/api/local/sync/conflicts/${encodeURIComponent(queueId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution, mergedFields }),
    });
  }

  async getSettings(): Promise<SettingsResponse> {
    return requestJson<SettingsResponse>('/api/local/settings');
  }

  async updateSettings(input: Partial<HospitalSettings>): Promise<{ settings: HospitalSettings }> {
    return requestJson('/api/local/settings', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  async approveStaff(
    userId: string,
    approve: boolean,
    roles?: StaffRole[]
  ): Promise<{ staff: StaffUser }> {
    return requestJson(`/api/local/staff/${encodeURIComponent(userId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ approve, roles }),
    });
  }

  async updateStaffRoles(userId: string, roles: StaffRole[]): Promise<{ staff: StaffUser }> {
    return requestJson(`/api/local/staff/${encodeURIComponent(userId)}/roles`, {
      method: 'PATCH',
      body: JSON.stringify({ roles }),
    });
  }

  async setStaffActive(userId: string, active: boolean): Promise<{ staff: StaffUser }> {
    return requestJson(`/api/local/staff/${encodeURIComponent(userId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    });
  }

  async markNotificationRead(notificationId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/local/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: 'POST',
    });
  }

  async listCustomFields(): Promise<{ customFields: CustomFieldDefinition[] }> {
    return requestJson('/api/local/custom-fields');
  }

  async createCustomField(input: CreateCustomFieldInput): Promise<{ customField: CustomFieldDefinition }> {
    return requestJson('/api/local/custom-fields', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async deleteCustomField(fieldId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/local/custom-fields/${encodeURIComponent(fieldId)}`, {
      method: 'DELETE',
    });
  }

  async createInvitation(role: 'Doctor' | 'Receptionist'): Promise<{ invitation: InvitationCode }> {
    return requestJson('/api/local/invitations', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  }

  async getDemoState(): Promise<SystemStatus> {
    return requestJson<SystemStatus>('/api/demo/state');
  }

  async updateDemoState(patch: Partial<DemoState>): Promise<{ status: SystemStatus; autoSyncResult: unknown }> {
    return requestJson('/api/demo/state', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
  }

  async simulateConflict(): Promise<{ message: string; status: SystemStatus }> {
    return requestJson('/api/demo/simulate-conflict', { method: 'POST' });
  }

  async resetDemoData(): Promise<{ ok: boolean; status: SystemStatus }> {
    return requestJson('/api/demo/reset', { method: 'POST' });
  }
}

export const dataService: EdgeSyncDataService = new HttpLocalEdgeSyncService();

export function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatShortDate(dateStr: string | null): string {
  if (!dateStr) return 'No visits yet';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
