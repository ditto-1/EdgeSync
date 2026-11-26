export type StaffRole = 'Doctor' | 'Receptionist' | 'Administrator';

export type StaffApprovalStatus = 'approved' | 'pending' | 'rejected';

export type SyncStatus = 'synced' | 'pending' | 'failed' | 'conflict';

export type SexOption = 'Female' | 'Male' | 'Other';

export type ConsultationStatus = 'draft' | 'finalized';

export type AppointmentStatus =
  | 'booked'
  | 'checked_in'
  | 'in_consultation'
  | 'completed'
  | 'cancelled';

export type CustomFieldType = 'text' | 'number' | 'date' | 'select' | 'boolean';

export type CustomFieldStage =
  | 'patient_registration'
  | 'appointment_checkin'
  | 'consultation';

export type CustomFieldCategory =
  | 'demographics_id'
  | 'community_program'
  | 'triage_intake'
  | 'vitals_measurements'
  | 'specialty_clinical';

export type SaveLifecycleState =
  | 'idle'
  | 'saving'
  | 'saved_local'
  | 'synced_cloud'
  | 'error_local_unavailable'
  | 'error_validation'
  | 'error_other';

export interface StaffUser {
  id: string;
  staffId: string;
  name: string;
  email: string;
  role: StaffRole;
  roles: StaffRole[];
  approvalStatus: StaffApprovalStatus;
  hospitalName: string;
  siteId: string;
  active: boolean;
  createdAt: string;
}

export interface InvitationCode {
  code: string;
  role: 'Doctor' | 'Receptionist';
  hospitalName: string;
  siteId: string;
  createdBy: string;
  createdAt: string;
  usedByEmail: string | null;
  usedAt: string | null;
}

export interface AdminNotification {
  id: string;
  siteId: string;
  type: 'staff_join_request' | 'sync_conflict' | 'sync_failure';
  title: string;
  message: string;
  relatedId: string;
  createdAt: string;
  read: boolean;
}

export interface CustomFieldDefinition {
  id: string;
  siteId: string;
  key: string;
  label: string;
  category?: CustomFieldCategory;
  type: CustomFieldType;
  unit?: string;
  stage: CustomFieldStage;
  required: boolean;
  options?: string[];
  createdAt: string;
  createdBy: string;
}

export interface Vitals {
  temperatureC: string;
  bpSystolic: string;
  bpDiastolic: string;
  pulseBpm: string;
  spo2Percent: string;
  respiratoryRate: string;
  weightKg: string;
}

export interface PrescriptionItem {
  id: string;
  medicine: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string;
}

export interface ClinicalAmendment {
  id: string;
  amendedAt: string;
  amendedById: string;
  amendedByName: string;
  amendedByRole: StaffRole;
  reason: string;
  fieldChanged: string;
  previousValue: string;
  newValue: string;
  assessment?: string;
  treatmentNotes?: string;
  prescriptions?: PrescriptionItem[];
}

export interface DemographicChangeEntry {
  id: string;
  changedAt: string;
  changedById: string;
  changedByName: string;
  changedByRole: StaffRole;
  changes: Array<{
    field: string;
    from: string;
    to: string;
  }>;
}

export interface Patient {
  id: string;
  name: string;
  dateOfBirth: string | null;
  estimatedAge: number | null;
  ageDisplay: string;
  sex: SexOption;
  phone: string;
  village: string;
  emergencyContact: string;
  knownAllergies: string;
  version: number;
  syncStatus: SyncStatus;
  lastVisitDate: string | null;
  createdAt: string;
  updatedAt: string;
  updatedByName: string;
  updatedByRole: StaffRole;
  siteId?: string;
  authorizedDoctorIds?: string[];
  customValues?: Record<string, string>;
  demographicHistory?: DemographicChangeEntry[];
}

export interface Visit {
  id: string;
  patientId: string;
  visitDate: string;
  presentingComplaint: string;
  vitals: Vitals;
  assessment: string;
  treatmentNotes: string;
  prescriptions: PrescriptionItem[];
  followUpDate: string | null;
  status: ConsultationStatus;
  finalizedAt?: string | null;
  recordedById: string;
  recordedByName: string;
  recordedByRole: StaffRole;
  recordedAt: string;
  version: number;
  syncStatus: SyncStatus;
  clinicalRestricted?: boolean;
  siteId?: string;
  appointmentId?: string | null;
  customValues?: Record<string, string>;
  amendments?: ClinicalAmendment[];
}

export interface Appointment {
  id: string;
  siteId: string;
  tokenNumber: string;
  patientId: string;
  patientName: string;
  patientAgeDisplay: string;
  patientSex: SexOption;
  doctorId: string;
  doctorName: string;
  appointmentDate: string;
  slotTime: string;
  reason: string;
  status: AppointmentStatus;
  customValues?: Record<string, string>;
  bookedByName: string;
  checkedInAt: string | null;
  consultationStartedAt: string | null;
  completedAt: string | null;
  visitId: string | null;
  syncStatus: SyncStatus;
}

export interface ConflictSnapshot {
  name?: string;
  phone?: string;
  village?: string;
  emergencyContact?: string;
  knownAllergies?: string;
  presentingComplaint?: string;
  assessment?: string;
  treatmentNotes?: string;
}

export interface ConflictDetails {
  entityType: 'patient' | 'visit';
  entityId: string;
  patientId: string;
  localVersion: number;
  localAuthor: string;
  localTimestamp: string;
  localSnapshot: ConflictSnapshot;
  cloudVersion: number;
  cloudAuthor: string;
  cloudTimestamp: string;
  cloudSnapshot: ConflictSnapshot;
  changedFields: string[];
  clinicalRestricted?: boolean;
  routedToDoctorId?: string | null;
  routedToDoctorName?: string | null;
  routedByName?: string | null;
  routedAt?: string | null;
  routingNote?: string | null;
}

export interface SyncQueueItem {
  id: string;
  operationId: string;
  entityType: 'patient' | 'visit';
  entityId: string;
  patientId: string;
  patientName: string;
  operation: 'REGISTER_PATIENT' | 'UPDATE_PATIENT' | 'RECORD_VISIT' | 'AMEND_VISIT';
  summary: string;
  baseVersion: number;
  recordedAt: string;
  recordedByName: string;
  recordedByRole: StaffRole;
  status: SyncStatus;
  retryCount: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  syncedAt: string | null;
  errorMessage: string | null;
  conflictData: ConflictDetails | null;
  siteId?: string;
}

export interface AuditLogEntry {
  id: string;
  siteId: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRoles: StaffRole[];
  action: string;
  targetType:
    | 'patient'
    | 'visit'
    | 'appointment'
    | 'staff'
    | 'sync'
    | 'settings'
    | 'custom_field';
  targetId: string;
  summary: string;
}

export interface HospitalSettings {
  hospitalName: string;
  siteId: string;
  districtState: string;
  localServerUrl: string;
  cloudEndpointUrl: string;
  autoSyncIntervalSec: number;
}

export interface DemoState {
  simulateCloudOffline: boolean;
  simulateLocalOffline: boolean;
  failNextSync: boolean;
}

export interface SystemStatus {
  localServerReachable: boolean;
  cloudReachable: boolean;
  browserOnline: boolean;
  lastSuccessfulSync: string | null;
  pendingCount: number;
  syncedCount: number;
  failedCount: number;
  conflictCount: number;
  pendingApprovalCount?: number;
  demoState: DemoState;
  storageEngines?: {
    local: string;
    cloud: string;
  };
}

export interface OverviewSummary {
  registeredPatients: number;
  visitsRecordedToday: number;
  changesAwaitingSync: number;
  pendingApprovalsCount: number;
  notifications: AdminNotification[];
  todaysQueue: Appointment[];
  doctors: Array<{ id: string; staffId: string; name: string; roles: StaffRole[] }>;
  customFields: CustomFieldDefinition[];
  recentActivity: Array<{
    id: string;
    patientId: string;
    patientName: string;
    activityType: string;
    detail: string;
    recordedByName: string;
    recordedByRole: StaffRole;
    timestamp: string;
    syncStatus: SyncStatus;
  }>;
  auditLogs: AuditLogEntry[];
  status: SystemStatus;
}

export interface PatientInput {
  name: string;
  dateOfBirth: string | null;
  estimatedAge: number | null;
  sex: SexOption;
  phone: string;
  village: string;
  emergencyContact: string;
  knownAllergies: string;
  customValues?: Record<string, string>;
}

export interface VisitInput {
  visitDate: string;
  presentingComplaint: string;
  vitals: Vitals;
  assessment: string;
  treatmentNotes: string;
  prescriptions: PrescriptionItem[];
  followUpDate: string | null;
  status: ConsultationStatus;
  appointmentId?: string | null;
  customValues?: Record<string, string>;
}

export interface HospitalSite {
  siteId: string;
  hospitalName: string;
  districtState: string;
  hospitalType: string;
  contactPhone: string;
  createdAt: string;
}

export interface RegisterHospitalInput {
  hospitalName: string;
  hospitalType: string;
  districtState: string;
  preferredSiteCode?: string;
  contactPhone?: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
}

export interface RegisterHospitalResponse {
  hospital: HospitalSite;
  admin: StaffUser;
  invitations: InvitationCode[];
  message: string;
}

export interface ReplayDeduplicationResult {
  operationId: string;
  status: 'deduplicated' | 'applied';
  message: string;
  patientCountBefore: number;
  patientCountAfter: number;
  visitCountBefore: number;
  visitCountAfter: number;
}
