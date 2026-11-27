import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  closeLocalSqlite,
  getActiveSqlitePath,
  initLocalSqlite,
  saveDemoStateToSqlite,
  saveLocalDbToSqlite,
  type LocalDatabase,
  type StoredQueueItem,
  type StoredStaff,
} from './server/localSqliteStore.ts';
import {
  computeAgeDisplay,
  createSeedDatabases,
  DEFAULT_SITE_ID,
  hashPassword,
  todayDateStr,
  verifyPassword,
} from './server/seedData.ts';
import type {
  AdminNotification,
  Appointment,
  AppointmentStatus,
  AuditLogEntry,
  ClinicalAmendment,
  ConflictDetails,
  ConflictSnapshot,
  CustomFieldCategory,
  CustomFieldDefinition,
  CustomFieldStage,
  CustomFieldType,
  DemographicChangeEntry,
  DemoState,
  HospitalSettings,
  HospitalSite,
  InvitationCode,
  Patient,
  PatientInput,
  PrescriptionItem,
  SexOption,
  StaffApprovalStatus,
  StaffRole,
  StaffUser,
  SyncQueueItem,
  Visit,
  VisitInput,
} from './src/types.ts';
import { inferCategoryFromStage } from './src/constants/customFieldCatalog.ts';

interface AuthenticatedRequest extends Request {
  currentUser?: StoredStaff;
  sessionToken?: string;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const LEGACY_LOCAL_JSON_PATH = path.join(DATA_DIR, 'local-hospital.json');
const LEGACY_DEMO_JSON_PATH = path.join(DATA_DIR, 'demo-state.json');

const SESSION_SECRET = process.env.EDGESYNC_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const CLOUD_SYNC_URL = (process.env.CLOUD_SYNC_URL || '').trim().replace(/\/+$/, '');
const CLOUD_SYNC_SECRET = (process.env.CLOUD_SYNC_SECRET || '').trim();
const VALID_ROLES: StaffRole[] = ['Doctor', 'Receptionist', 'Administrator'];

function createSignedToken(): string {
  const raw = crypto.randomBytes(24).toString('hex');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(raw).digest('hex');
  return `${raw}.${sig}`;
}

function getItemSiteId(item: { siteId?: string }): string {
  return item.siteId || DEFAULT_SITE_ID;
}

function getUserRoles(user: Pick<StaffUser, 'role' | 'roles'>): StaffRole[] {
  if (Array.isArray(user.roles) && user.roles.length > 0) {
    const deduped = Array.from(new Set(user.roles.filter((r): r is StaffRole => VALID_ROLES.includes(r))));
    if (deduped.length > 0) return deduped;
  }
  return [user.role];
}

function hasRole(user: Pick<StaffUser, 'role' | 'roles'>, target: StaffRole): boolean {
  return getUserRoles(user).includes(target);
}

function isClinicalDoctor(user: Pick<StaffUser, 'role' | 'roles'>): boolean {
  return hasRole(user, 'Doctor');
}

function canViewPatientForUser(patient: Patient, user: Pick<StaffUser, 'id' | 'role' | 'roles'>): boolean {
  if (hasRole(user, 'Receptionist') || hasRole(user, 'Administrator')) {
    return true;
  }
  if (!isClinicalDoctor(user)) return false;
  if (!Array.isArray(patient.authorizedDoctorIds) || patient.authorizedDoctorIds.length === 0) {
    return true;
  }
  return patient.authorizedDoctorIds.includes(user.id);
}

function canAccessClinicalNotesForPatient(
  patient: Patient,
  user: Pick<StaffUser, 'id' | 'role' | 'roles'>
): boolean {
  if (!isClinicalDoctor(user)) return false;
  if (!Array.isArray(patient.authorizedDoctorIds) || patient.authorizedDoctorIds.length === 0) {
    return true;
  }
  return patient.authorizedDoctorIds.includes(user.id);
}

function maskPatientForUser(patient: Patient, user: Pick<StaffUser, 'id' | 'role' | 'roles'>): Patient {
  if (canAccessClinicalNotesForPatient(patient, user)) {
    return patient;
  }
  return {
    ...patient,
    knownAllergies: '',
  };
}

function sanitizeVisitForUser(visit: Visit, canViewClinical: boolean): Visit {
  if (canViewClinical) return visit;
  return {
    ...visit,
    presentingComplaint: 'Restricted — Clinical notes accessible only to authorized Doctors.',
    vitals: {
      temperatureC: '—',
      bpSystolic: '—',
      bpDiastolic: '—',
      pulseBpm: '—',
      spo2Percent: '—',
      respiratoryRate: '—',
      weightKg: '—',
    },
    assessment: 'Restricted',
    treatmentNotes: 'Restricted',
    prescriptions: [],
    followUpDate: null,
    customValues: undefined,
    amendments: [],
    clinicalRestricted: true,
  };
}

function getSitePrefix(siteId: string): string {
  const head = siteId.split('-')[0] || 'HOSP';
  return head.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6) || 'HOSP';
}

function generateSiteCodeFromName(
  hospitalName: string,
  preferredCode: string,
  existing: HospitalSite[]
): string {
  const cleanedPreferred = preferredCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  if (cleanedPreferred && cleanedPreferred.length >= 3) {
    if (!existing.some((h) => h.siteId.toUpperCase() === cleanedPreferred)) {
      return cleanedPreferred;
    }
  }
  const words = hospitalName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const acronym =
    words.length >= 2
      ? words
          .slice(0, 4)
          .map((w) => w[0])
          .join('')
      : (words[0] || 'HSP').slice(0, 4);
  let seq = existing.length + 1;
  let candidate = `${acronym}-IN-${String(seq).padStart(2, '0')}`;
  while (existing.some((h) => h.siteId.toUpperCase() === candidate)) {
    seq += 1;
    candidate = `${acronym}-IN-${String(seq).padStart(2, '0')}`;
  }
  return candidate;
}

function generateUniqueInviteCode(
  prefix: string,
  role: 'Doctor' | 'Receptionist',
  existingInvites: InvitationCode[]
): string {
  const roleTag = role === 'Doctor' ? 'DOC' : 'REC';
  let code = '';
  do {
    const suffix = Math.floor(1000 + Math.random() * 9000);
    code = `${prefix}-${roleTag}-${suffix}`;
  } while (existingInvites.some((i) => i.code.toUpperCase() === code));
  return code;
}

function slugifyFieldKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36) || `field_${Date.now()}`;
}

function normalizePrescriptions(raw: unknown): PrescriptionItem[] {
  if (!Array.isArray(raw)) return [];
  const items: PrescriptionItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const medicine = String(obj.medicine ?? '').trim();
    if (!medicine) continue;
    items.push({
      id: String(obj.id || `rx-${Date.now()}-${items.length + 1}`),
      medicine,
      dosage: String(obj.dosage ?? '').trim(),
      frequency: String(obj.frequency ?? '').trim(),
      duration: String(obj.duration ?? '').trim(),
      instructions: String(obj.instructions ?? '').trim(),
    });
  }
  return items;
}

function sanitizeCustomValues(
  raw: unknown,
  siteId: string,
  stage: CustomFieldStage
): { values: Record<string, string>; validationError: string | null } {
  const inputObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const stageFields = localDb.customFields.filter((f) => f.siteId === siteId && f.stage === stage);
  const cleaned: Record<string, string> = {};

  for (const field of stageFields) {
    const rawVal = inputObj[field.id] ?? inputObj[field.key];
    const strVal = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : '';
    if (field.required && !strVal) {
      return { values: cleaned, validationError: `"${field.label}" is required by hospital policy.` };
    }
    if (strVal) {
      if (field.type === 'number' && Number.isNaN(Number(strVal))) {
        return { values: cleaned, validationError: `"${field.label}" must be a numeric value.` };
      }
      if (field.type === 'select' && field.options && field.options.length > 0 && !field.options.includes(strVal)) {
        return { values: cleaned, validationError: `Select a valid option for "${field.label}".` };
      }
      cleaned[field.id] = strVal;
    }
  }
  return { values: cleaned, validationError: null };
}

function formatPrescriptionsSummary(items: PrescriptionItem[]): string {
  if (!items || items.length === 0) return 'None';
  return items
    .map((p) =>
      [p.medicine, p.dosage, p.frequency, p.duration].filter(Boolean).join(' · ')
    )
    .join('; ');
}

function migrateLocalDatabase(local: LocalDatabase): LocalDatabase {
  if (!Array.isArray(local.hospitals) || local.hospitals.length === 0) {
    local.hospitals = [
      {
        siteId: local.settings?.siteId || DEFAULT_SITE_ID,
        hospitalName: local.settings?.hospitalName || 'Kaveri Taluk Hospital',
        districtState: local.settings?.districtState || 'Dharmapuri District, Tamil Nadu',
        hospitalType: 'Taluk Hospital',
        contactPhone: '04342260100',
        createdAt: '2026-01-01T08:00:00.000Z',
      },
    ];
  }

  for (const s of local.staff) {
    if (!Array.isArray(s.roles) || s.roles.length === 0) s.roles = [s.role];
    if (!s.approvalStatus) s.approvalStatus = 'approved';
  }

  for (const p of local.patients) {
    if (!Array.isArray(p.authorizedDoctorIds)) p.authorizedDoctorIds = ['usr-101'];
    if (!p.customValues) p.customValues = {};
    if (!Array.isArray(p.demographicHistory)) p.demographicHistory = [];
  }

  for (const v of local.visits) {
    if (!v.status) v.status = 'finalized';
    if (!Array.isArray(v.prescriptions)) v.prescriptions = [];
    if (!Array.isArray(v.amendments)) v.amendments = [];
    if (!v.customValues) v.customValues = {};
  }

  if (!Array.isArray(local.appointments)) local.appointments = [];
  if (!Array.isArray(local.customFields)) local.customFields = [];
  for (const cf of local.customFields) {
    if (!cf.category) {
      cf.category = inferCategoryFromStage(cf.stage);
    }
    if (cf.id === 'cf-rbs-mgdl' && !cf.unit) {
      cf.unit = 'mg/dL';
      if (cf.label === 'Random Blood Sugar (mg/dL)') {
        cf.label = 'Random Blood Sugar (RBS)';
      }
    }
  }

  if (!Array.isArray(local.notifications)) local.notifications = [];
  if (!Array.isArray(local.auditLogs)) local.auditLogs = [];
  if (!local.nextTokenSeqByDate || typeof local.nextTokenSeqByDate !== 'object') {
    local.nextTokenSeqByDate = {};
  }

  return local;
}

const sqliteInit = initLocalSqlite({
  legacyLocalJsonPath: LEGACY_LOCAL_JSON_PATH,
  legacyDemoJsonPath: LEGACY_DEMO_JSON_PATH,
  createSeed: () => {
    const seeded = createSeedDatabases();
    return { local: seeded.local, demo: seeded.demo };
  },
  migrateLocal: migrateLocalDatabase,
});

let localDb: LocalDatabase = sqliteInit.local;
let demoState: DemoState = sqliteInit.demo;

function commitLocalDb(): void {
  saveLocalDbToSqlite(localDb);
}

function commitDemoState(): void {
  saveDemoStateToSqlite(demoState);
}

function toPublicStaff(s: StoredStaff): StaffUser {
  const roles = getUserRoles(s);
  return {
    id: s.id,
    staffId: s.staffId,
    name: s.name,
    email: s.email,
    role: roles[0],
    roles,
    approvalStatus: s.approvalStatus || 'approved',
    hospitalName: s.hospitalName,
    siteId: s.siteId,
    active: s.active,
    createdAt: s.createdAt,
  };
}

function recordAuditLog(params: {
  siteId: string;
  actor: StoredStaff;
  action: string;
  targetType: AuditLogEntry['targetType'];
  targetId: string;
  summary: string;
}): void {
  const entry: AuditLogEntry = {
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    siteId: params.siteId,
    timestamp: new Date().toISOString(),
    actorId: params.actor.id,
    actorName: params.actor.name,
    actorRoles: getUserRoles(params.actor),
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    summary: params.summary,
  };
  localDb.auditLogs.unshift(entry);
  if (localDb.auditLogs.length > 500) {
    localDb.auditLogs = localDb.auditLogs.slice(0, 500);
  }
}

function pushAdminNotification(params: {
  siteId: string;
  type: AdminNotification['type'];
  title: string;
  message: string;
  relatedId: string;
}): void {
  const notif: AdminNotification = {
    id: `ntf-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    siteId: params.siteId,
    type: params.type,
    title: params.title,
    message: params.message,
    relatedId: params.relatedId,
    createdAt: new Date().toISOString(),
    read: false,
  };
  localDb.notifications.unshift(notif);
}

interface CloudSyncResultItem {
  queueId: string;
  operationId: string;
  status: 'applied' | 'deduplicated' | 'conflict' | 'failed';
  errorMessage?: string;
  conflictData?: ConflictDetails;
}

let lastCloudHealth = {
  reachable: false,
  checkedAt: 0,
};
let syncInFlight = false;

async function callCloudApi<T>(
  endpointPath: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; timeoutMs?: number } = {}
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  if (!CLOUD_SYNC_URL || !CLOUD_SYNC_SECRET) {
    return {
      ok: false,
      status: 503,
      error: 'Cloud sync target (CLOUD_SYNC_URL / CLOUD_SYNC_SECRET) is not configured.',
    };
  }
  try {
    const method = options.method ?? 'POST';
    const headers: Record<string, string> = {
      'x-cloud-sync-secret': CLOUD_SYNC_SECRET,
    };
    let bodyStr: string | undefined;
    if (options.body !== undefined && method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(options.body);
    }

    const res = await fetch(`${CLOUD_SYNC_URL}${endpointPath}`, {
      method,
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });

    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: String(parsed.error || `Cloud service returned HTTP ${res.status}`),
      };
    }
    return { ok: true, data: parsed as T };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error: err instanceof Error ? err.message : 'Unable to reach cloud sync service.',
    };
  }
}

async function probeCloudHealth(force = false): Promise<boolean> {
  if (demoState.simulateCloudOffline || !CLOUD_SYNC_URL || !CLOUD_SYNC_SECRET) {
    lastCloudHealth = { reachable: false, checkedAt: Date.now() };
    return false;
  }
  if (!force && Date.now() - lastCloudHealth.checkedAt < 3000) {
    return lastCloudHealth.reachable;
  }
  const res = await callCloudApi<{ ok: boolean }>('/api/cloud/health', {
    method: 'GET',
    timeoutMs: 2500,
  });
  const reachable = res.ok && Boolean(res.data?.ok);
  lastCloudHealth = { reachable, checkedAt: Date.now() };
  return reachable;
}

function buildSystemStatus(siteId?: string, cloudReachableOverride?: boolean) {
  const queue = siteId
    ? localDb.syncQueue.filter((q) => getItemSiteId(q) === siteId)
    : localDb.syncQueue;
  const pendingCount = queue.filter((q) => q.status === 'pending').length;
  const syncedCount = queue.filter((q) => q.status === 'synced').length;
  const failedCount = queue.filter((q) => q.status === 'failed').length;
  const conflictCount = queue.filter((q) => q.status === 'conflict').length;
  const pendingApprovalCount = siteId
    ? localDb.staff.filter((s) => s.siteId === siteId && s.approvalStatus === 'pending').length
    : 0;

  const cloudReachable =
    cloudReachableOverride !== undefined
      ? cloudReachableOverride
      : !demoState.simulateCloudOffline && lastCloudHealth.reachable;

  return {
    localServerReachable: !demoState.simulateLocalOffline,
    cloudReachable,
    browserOnline: true,
    lastSuccessfulSync: localDb.lastSuccessfulSync,
    pendingCount,
    syncedCount,
    failedCount,
    conflictCount,
    pendingApprovalCount,
    demoState: { ...demoState },
    storageEngines: {
      local: 'SQLite (local-hospital.db)',
      cloud: cloudReachable
        ? 'Cloud Express + Neon PostgreSQL'
        : 'Cloud Express (Offline / Unreachable)',
    },
  };
}

function updateEntitySyncStatus(entityType: 'patient' | 'visit', entityId: string, status: SyncQueueItem['status']): void {
  if (entityType === 'patient') {
    const p = localDb.patients.find((item) => item.id === entityId);
    if (p) {
      const hasUnresolved = localDb.syncQueue.some(
        (q) => q.patientId === entityId && q.status !== 'synced'
      );
      p.syncStatus = hasUnresolved && status === 'synced' ? 'pending' : status;
    }
  } else {
    const v = localDb.visits.find((item) => item.id === entityId);
    if (v) v.syncStatus = status;
  }
}

function refreshPatientRollupSyncStatus(patientId: string): void {
  const p = localDb.patients.find((item) => item.id === patientId);
  if (!p) return;
  const related = localDb.syncQueue.filter((q) => q.patientId === patientId);
  if (related.some((q) => q.status === 'conflict')) {
    p.syncStatus = 'conflict';
  } else if (related.some((q) => q.status === 'failed')) {
    p.syncStatus = 'failed';
  } else if (related.some((q) => q.status === 'pending')) {
    p.syncStatus = 'pending';
  } else {
    p.syncStatus = 'synced';
  }
}

async function runSyncBatch(targetQueueIds?: string[], siteId?: string): Promise<{
  attempted: number;
  synced: number;
  failed: number;
  conflicts: number;
  error?: string;
}> {
  if (demoState.simulateLocalOffline) {
    return { attempted: 0, synced: 0, failed: 0, conflicts: 0, error: 'Hospital local server unavailable.' };
  }
  if (demoState.simulateCloudOffline) {
    return { attempted: 0, synced: 0, failed: 0, conflicts: 0, error: 'Cloud service unavailable.' };
  }
  if (syncInFlight) {
    return { attempted: 0, synced: 0, failed: 0, conflicts: 0 };
  }

  const candidates = localDb.syncQueue.filter((item) => {
    if (siteId && getItemSiteId(item) !== siteId) {
      return false;
    }
    if (targetQueueIds && targetQueueIds.length > 0) {
      return targetQueueIds.includes(item.id) && item.status !== 'conflict';
    }
    return item.status === 'pending' || item.status === 'failed';
  });

  if (candidates.length === 0) {
    return { attempted: 0, synced: 0, failed: 0, conflicts: 0 };
  }

  syncInFlight = true;
  try {
    const nowIso = new Date().toISOString();

    if (demoState.failNextSync) {
      for (const item of candidates) {
        item.lastAttemptAt = nowIso;
        item.status = 'failed';
        item.retryCount += 1;
        const backoffSec = Math.min(300, 10 * Math.pow(2, Math.min(item.retryCount - 1, 4)));
        item.nextRetryAt = new Date(Date.now() + backoffSec * 1000).toISOString();
        item.errorMessage = 'Transient cloud gateway timeout (simulated 502 error). Scheduled for retry.';
        updateEntitySyncStatus(item.entityType, item.entityId, 'failed');
        refreshPatientRollupSyncStatus(item.patientId);
      }
      demoState.failNextSync = false;
      commitDemoState();
      commitLocalDb();
      return { attempted: candidates.length, synced: 0, failed: candidates.length, conflicts: 0 };
    }

    const cloudRes = await callCloudApi<{ results: CloudSyncResultItem[] }>('/api/cloud/sync', {
      method: 'POST',
      body: { items: candidates },
      timeoutMs: 12000,
    });

    if (!cloudRes.ok) {
      lastCloudHealth = { reachable: false, checkedAt: Date.now() };
      for (const item of candidates) {
        item.lastAttemptAt = nowIso;
        item.status = 'failed';
        item.retryCount += 1;
        const backoffSec = Math.min(300, 10 * Math.pow(2, Math.min(item.retryCount - 1, 4)));
        item.nextRetryAt = new Date(Date.now() + backoffSec * 1000).toISOString();
        item.errorMessage = cloudRes.error;
        updateEntitySyncStatus(item.entityType, item.entityId, 'failed');
        refreshPatientRollupSyncStatus(item.patientId);
      }
      commitLocalDb();
      return {
        attempted: candidates.length,
        synced: 0,
        failed: candidates.length,
        conflicts: 0,
        error: cloudRes.error,
      };
    }

    lastCloudHealth = { reachable: true, checkedAt: Date.now() };
    const resultMap = new Map<string, CloudSyncResultItem>();
    for (const r of cloudRes.data.results ?? []) {
      resultMap.set(r.queueId, r);
    }

    let synced = 0;
    let failed = 0;
    let conflicts = 0;

    for (const item of candidates) {
      const res = resultMap.get(item.id);
      item.lastAttemptAt = nowIso;

      if (res && (res.status === 'applied' || res.status === 'deduplicated')) {
        item.status = 'synced';
        item.syncedAt = nowIso;
        item.errorMessage = null;
        item.nextRetryAt = null;
        item.conflictData = null;
        updateEntitySyncStatus(item.entityType, item.entityId, 'synced');
        refreshPatientRollupSyncStatus(item.patientId);
        synced += 1;
      } else if (res && res.status === 'conflict') {
        item.status = 'conflict';
        item.errorMessage = res.errorMessage ?? 'Conflict detected';
        item.conflictData = res.conflictData ?? null;
        updateEntitySyncStatus(item.entityType, item.entityId, 'conflict');
        refreshPatientRollupSyncStatus(item.patientId);
        pushAdminNotification({
          siteId: getItemSiteId(item),
          type: 'sync_conflict',
          title: `Sync conflict on ${item.patientId}`,
          message: `${item.patientName} has conflicting local and cloud updates requiring review.`,
          relatedId: item.id,
        });
        conflicts += 1;
      } else {
        item.status = 'failed';
        item.retryCount += 1;
        const backoffSec = Math.min(300, 10 * Math.pow(2, Math.min(item.retryCount - 1, 4)));
        item.nextRetryAt = new Date(Date.now() + backoffSec * 1000).toISOString();
        item.errorMessage = res?.errorMessage ?? 'Cloud confirmation missing; retained for retry.';
        updateEntitySyncStatus(item.entityType, item.entityId, 'failed');
        refreshPatientRollupSyncStatus(item.patientId);
        failed += 1;
      }
    }

    if (synced > 0) {
      localDb.lastSuccessfulSync = nowIso;
    }

    commitLocalDb();
    return { attempted: candidates.length, synced, failed, conflicts };
  } finally {
    syncInFlight = false;
  }
}

async function tryImmediateCloudSync(queueItemId: string, siteId: string): Promise<void> {
  if (demoState.simulateLocalOffline || demoState.simulateCloudOffline || demoState.failNextSync) {
    return;
  }
  const reachable = await probeCloudHealth();
  if (!reachable) {
    return;
  }
  await runSyncBatch([queueItemId], siteId);
}

function getBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim();
}

function getOptionalSessionSiteId(req: Request): string | undefined {
  const token = getBearerToken(req);
  if (!token) return undefined;
  const session = localDb.sessions.find((s) => s.token === token);
  if (!session || new Date(session.expiresAt).getTime() < Date.now()) return undefined;
  const user = localDb.staff.find((u) => u.id === session.userId && u.active && u.approvalStatus === 'approved');
  return user?.siteId;
}

function requireLocalAvailable(_req: Request, res: Response, next: NextFunction): void {
  if (demoState.simulateLocalOffline) {
    res.status(503).json({
      error: 'Hospital server unavailable. This change has not been saved.',
      code: 'LOCAL_SERVER_UNAVAILABLE',
    });
    return;
  }
  next();
}

const IDLE_LOCK_MS = 15 * 60 * 1000;

const sessionActivity = new Map<string, number>();

function sessionIsLocked(session: {
  token: string;
  createdAt: string;
}): boolean {
  const lastActivity =
    sessionActivity.get(session.token) ??
    new Date(session.createdAt).getTime();

  return Date.now() - lastActivity >= IDLE_LOCK_MS;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const session = localDb.sessions.find((s) => s.token === token);
  if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
    if (session) {
      localDb.sessions = localDb.sessions.filter((s) => s.token !== token);
      commitLocalDb();
    }
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }
  const user = localDb.staff.find((u) => u.id === session.userId && u.active && u.approvalStatus === 'approved');
  if (!user) {
    res.status(401).json({ error: 'Staff account unavailable or awaiting approval.' });
    return;
  }
  
  const isUnlockRequest =
  req.path === '/api/local/auth/unlock';

  if (!isUnlockRequest && sessionIsLocked(session)) {
    res.status(423).json({
      error: 'Session locked. Enter your password to continue.',
      code: 'SESSION_LOCKED',
    });
    return;
  }

  req.currentUser = user;
  req.sessionToken = token;
  next();
}

function requireRole(allowedRoles: StaffRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.currentUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const userRoles = getUserRoles(req.currentUser);
    const hasMatch = allowedRoles.some((r) => userRoles.includes(r));
    if (!hasMatch) {
      res.status(403).json({
        error: `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}

function issueDailyToken(siteId: string, dateStr: string): string {
  const key = `${siteId}:${dateStr}`;
  const seq = localDb.nextTokenSeqByDate[key] ?? 1;
  localDb.nextTokenSeqByDate[key] = seq + 1;
  return `T-${String(seq).padStart(2, '0')}`;
}

async function startServer(): Promise<void> {
  console.log(`Hospital local SQLite database ready at ${getActiveSqlitePath()}`);
  const initialCloudReachable = await probeCloudHealth(true);
  if (initialCloudReachable) {
    console.log(`Connected to Cloud Express service at ${CLOUD_SYNC_URL}`);
  } else {
    console.log('Running in offline-first local mode (Cloud Express service unreachable or unconfigured).');
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // =========================================================================
  // CLOUD HEALTH PROXY (/api/cloud/health -> separate Cloud Express service)
  // =========================================================================
  app.get('/api/cloud/health', async (_req, res) => {
    if (demoState.simulateCloudOffline) {
      res.status(503).json({
        ok: false,
        service: 'edgesync-cloud',
        error: 'Cloud server unreachable (simulated outage)',
      });
      return;
    }
    const reachable = await probeCloudHealth(true);
    if (!reachable) {
      res.status(503).json({
        ok: false,
        service: 'edgesync-cloud',
        error: CLOUD_SYNC_URL ? 'Cloud Express service unreachable.' : 'CLOUD_SYNC_URL not configured.',
      });
      return;
    }
    res.json({
      ok: true,
      service: 'edgesync-cloud',
      timestamp: new Date().toISOString(),
    });
  });

  // =========================================================================
  // DEMO CONTROL ENDPOINTS (/api/demo/*)
  // =========================================================================
  app.get('/api/demo/state', async (req, res) => {
    const cloudReachable = await probeCloudHealth();
    res.json(buildSystemStatus(getOptionalSessionSiteId(req), cloudReachable));
  });

  app.post('/api/demo/state', async (req, res) => {
    const body = req.body as Partial<DemoState>;
    const wasCloudOffline = demoState.simulateCloudOffline;
    if (typeof body.simulateCloudOffline === 'boolean') {
      demoState.simulateCloudOffline = body.simulateCloudOffline;
    }
    if (typeof body.simulateLocalOffline === 'boolean') {
      demoState.simulateLocalOffline = body.simulateLocalOffline;
    }
    if (typeof body.failNextSync === 'boolean') {
      demoState.failNextSync = body.failNextSync;
    }
    commitDemoState();

    const cloudReachable = await probeCloudHealth(true);
    let autoSyncResult = null;
    if (wasCloudOffline && !demoState.simulateCloudOffline && !demoState.simulateLocalOffline && cloudReachable) {
      autoSyncResult = await runSyncBatch();
    }

    res.json({
      status: buildSystemStatus(getOptionalSessionSiteId(req), cloudReachable),
      autoSyncResult,
    });
  });

  app.post('/api/demo/simulate-conflict', requireAuth, requireRole(['Doctor', 'Administrator']), async (req: AuthenticatedRequest, res) => {
    if (demoState.simulateLocalOffline) {
      res.status(503).json({ error: 'Restore local server availability first.' });
      return;
    }
    const cloudOnline = await probeCloudHealth(true);
    if (!cloudOnline) {
      res.status(503).json({ error: 'Cloud Express service must be online to simulate a cloud-vs-local conflict.' });
      return;
    }
    const siteId = req.currentUser!.siteId;
    const targetPatient =
      localDb.patients.find((p) => p.id === 'KTH-2026-00101' && getItemSiteId(p) === siteId) ??
      localDb.patients.find((p) => getItemSiteId(p) === siteId);
    if (!targetPatient) {
      res.status(404).json({ error: 'Register at least one patient at this hospital before simulating a conflict.' });
      return;
    }

    const simRes = await callCloudApi<{ ok: boolean }>('/api/cloud/demo/simulate-conflict', {
      method: 'POST',
      body: { patientId: targetPatient.id },
    });
    if (!simRes.ok) {
      res.status(simRes.status).json({ error: simRes.error });
      return;
    }

    const now = new Date();
    const baseVersion = targetPatient.version;
    const localTime = now.toISOString();
    targetPatient.knownAllergies = targetPatient.knownAllergies
      ? `${targetPatient.knownAllergies}; Sulfonamides (reported at OPD triage)`
      : 'Sulfonamides (reported at OPD triage)';
    targetPatient.version = baseVersion + 1;
    targetPatient.updatedAt = localTime;
    targetPatient.updatedByName = req.currentUser!.name;
    targetPatient.updatedByRole = req.currentUser!.role;
    targetPatient.syncStatus = 'pending';

    const queueItem: StoredQueueItem = {
      id: `SQ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      operationId: crypto.randomUUID(),
      entityType: 'patient',
      entityId: targetPatient.id,
      patientId: targetPatient.id,
      patientName: targetPatient.name,
      operation: 'UPDATE_PATIENT',
      summary: `Updated allergy & demographic record for ${targetPatient.name}`,
      baseVersion,
      payload: structuredClone(targetPatient) as unknown as Record<string, unknown>,
      recordedAt: localTime,
      recordedByName: req.currentUser!.name,
      recordedByRole: req.currentUser!.role,
      status: 'pending',
      retryCount: 0,
      lastAttemptAt: null,
      nextRetryAt: null,
      syncedAt: null,
      errorMessage: null,
      conflictData: null,
      siteId: getItemSiteId(targetPatient),
    };

    localDb.syncQueue.unshift(queueItem);
    recordAuditLog({
      siteId,
      actor: req.currentUser!,
      action: 'CONFLICT_SIMULATED',
      targetType: 'sync',
      targetId: queueItem.id,
      summary: `Simulated sync conflict on patient ${targetPatient.id}`,
    });
    commitLocalDb();

    if (!demoState.simulateCloudOffline) {
      await runSyncBatch([queueItem.id], siteId);
    }

    res.json({
      message: `Simulated version conflict on ${targetPatient.id} (${targetPatient.name}).`,
      status: buildSystemStatus(siteId, true),
    });
  });

  app.post('/api/demo/reset', async (_req, res) => {
    const seeded = createSeedDatabases();
    localDb = seeded.local;
    demoState = seeded.demo;
    commitLocalDb();
    commitDemoState();
    const cloudOnline = await probeCloudHealth(true);
    if (cloudOnline) {
      await callCloudApi('/api/cloud/reset', { method: 'POST', body: {} });
    }
    res.json({ ok: true, status: buildSystemStatus(undefined, cloudOnline) });
  });

  // =========================================================================
  // LOCAL HOSPITAL SERVER ENDPOINTS (/api/local/*)
  // =========================================================================
  app.get('/api/local/health', async (req, res) => {
    if (demoState.simulateLocalOffline) {
      res.status(503).json({
        ok: false,
        service: 'hospital-local-server',
        error: 'Hospital local server unavailable',
      });
      return;
    }
    const cloudReachable = await probeCloudHealth();
    const siteId = getOptionalSessionSiteId(req);
    const site = siteId ? localDb.hospitals.find((h) => h.siteId === siteId) : undefined;
    res.json({
      ok: true,
      service: 'hospital-local-server',
      hospitalName: site?.hospitalName ?? localDb.settings.hospitalName,
      siteId: site?.siteId ?? localDb.settings.siteId,
      status: buildSystemStatus(siteId, cloudReachable),
    });
  });

  app.get('/api/local/hospitals', requireLocalAvailable, (_req, res) => {
    res.json({ hospitals: localDb.hospitals });
  });

  app.get('/api/local/hospitals/lookup', requireLocalAvailable, (req, res) => {
    const siteCode = String(req.query?.siteId ?? '').trim().toUpperCase();
    if (!siteCode) {
      res.status(400).json({ error: 'Enter a hospital site code to look up.' });
      return;
    }

    const hospital = localDb.hospitals.find((h) => h.siteId.toUpperCase() === siteCode);
    if (!hospital) {
      res.status(404).json({
        error: `No registered hospital found for site code "${siteCode}". Check the code with your administrator.`,
      });
      return;
    }

    res.json({ hospital });
  });

  app.post('/api/local/hospitals/register', requireLocalAvailable, async (req, res) => {
    const cloudOnline = await probeCloudHealth(true);
    if (!cloudOnline) {
      res.status(503).json({
        error:
          'Cloud connection required. Registering a new hospital site and issuing staff invitation codes requires internet connectivity in version 1.',
        code: 'CLOUD_REQUIRED_FOR_HOSPITAL_SIGNUP',
      });
      return;
    }

    const hospitalName = String(req.body?.hospitalName ?? '').trim();
    const hospitalType = String(req.body?.hospitalType ?? 'Primary Health Centre (PHC)').trim();
    const districtState = String(req.body?.districtState ?? '').trim();
    const preferredSiteCode = String(req.body?.preferredSiteCode ?? '').trim();
    const contactPhone = String(req.body?.contactPhone ?? '').replace(/\s+/g, '').trim();
    const adminName = String(req.body?.adminName ?? '').trim();
    const adminEmail = String(req.body?.adminEmail ?? '').trim().toLowerCase();
    const adminPassword = String(req.body?.adminPassword ?? '');

    if (hospitalName.length < 3) {
      res.status(400).json({ error: 'Enter the hospital or health centre name (at least 3 characters).' });
      return;
    }
    if (districtState.length < 3) {
      res.status(400).json({ error: 'Enter the district and state for this hospital.' });
      return;
    }
    if (contactPhone && !/^\d{10,11}$/.test(contactPhone)) {
      res.status(400).json({ error: 'Contact phone must be a valid 10 or 11-digit number.' });
      return;
    }
    if (adminName.length < 2) {
      res.status(400).json({ error: 'Enter the primary administrator full name.' });
      return;
    }
    if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }
    if (adminPassword.length < 8) {
      res.status(400).json({ error: 'Administrator password must be at least 8 characters long.' });
      return;
    }

    const duplicateEmail = localDb.staff.find((s) => s.email.toLowerCase() === adminEmail);
    if (duplicateEmail) {
      res.status(409).json({
        error: 'This email address is already registered with a hospital on EdgeSync India.',
      });
      return;
    }

    const duplicateHospital = localDb.hospitals.find(
      (h) => h.hospitalName.toLowerCase() === hospitalName.toLowerCase()
    );
    if (duplicateHospital) {
      res.status(409).json({
        error: `A hospital named "${duplicateHospital.hospitalName}" (${duplicateHospital.siteId}) is already registered.`,
      });
      return;
    }

    const siteId = generateSiteCodeFromName(hospitalName, preferredSiteCode, localDb.hospitals);
    const nowIso = new Date().toISOString();

    const newHospital: HospitalSite = {
      siteId,
      hospitalName,
      districtState,
      hospitalType,
      contactPhone,
      createdAt: nowIso,
    };

    const nextStaffNum = 101 + localDb.staff.length;
    const adminStaff: StoredStaff = {
      id: `usr-${Date.now()}`,
      staffId: `STF-${nextStaffNum}`,
      name: adminName,
      email: adminEmail,
      role: 'Administrator',
      roles: ['Administrator'],
      approvalStatus: 'approved',
      hospitalName,
      siteId,
      active: true,
      createdAt: nowIso,
      passwordHash: hashPassword(adminPassword),
    };

    const prefix = getSitePrefix(siteId);
    const docInvite: InvitationCode = {
      code: generateUniqueInviteCode(prefix, 'Doctor', localDb.invitations),
      role: 'Doctor',
      hospitalName,
      siteId,
      createdBy: adminName,
      createdAt: nowIso,
      usedByEmail: null,
      usedAt: null,
    };
    const recInvite: InvitationCode = {
      code: generateUniqueInviteCode(prefix, 'Receptionist', [...localDb.invitations, docInvite]),
      role: 'Receptionist',
      hospitalName,
      siteId,
      createdBy: adminName,
      createdAt: nowIso,
      usedByEmail: null,
      usedAt: null,
    };

    const cloudRes = await callCloudApi('/api/cloud/hospitals/register', {
      method: 'POST',
      body: {
        hospital: newHospital,
        adminStaff,
        invitations: [docInvite, recInvite],
      },
    });
    if (!cloudRes.ok) {
      res.status(cloudRes.status).json({ error: cloudRes.error });
      return;
    }

    localDb.hospitals.push(newHospital);
    localDb.staff.push(adminStaff);
    localDb.invitations.unshift(recInvite, docInvite);

    recordAuditLog({
      siteId,
      actor: adminStaff,
      action: 'HOSPITAL_REGISTERED',
      targetType: 'settings',
      targetId: siteId,
      summary: `Enrolled hospital ${hospitalName} (${siteId})`,
    });

    commitLocalDb();

    res.status(201).json({
      hospital: newHospital,
      admin: toPublicStaff(adminStaff),
      invitations: [docInvite, recInvite],
      message: `${hospitalName} (${siteId}) is now registered. Share the invitation codes below so doctors and receptionists can join your hospital.`,
    });
  });

  app.post('/api/local/auth/login', requireLocalAvailable, (req, res) => {
    const identifier = String(req.body?.identifier ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const selectedSiteId = req.body?.siteId ? String(req.body.siteId).trim().toUpperCase() : '';

    if (!identifier || !password) {
      res.status(400).json({ error: 'Enter your staff email or staff ID and password.' });
      return;
    }

    const matchingAnyStatus = localDb.staff.find(
      (s) =>
        (s.email.toLowerCase() === identifier || s.staffId.toLowerCase() === identifier) &&
        (!selectedSiteId || s.siteId.toUpperCase() === selectedSiteId)
    );

    if (!matchingAnyStatus) {
      const otherSiteUser = selectedSiteId
        ? localDb.staff.find(
            (s) => s.email.toLowerCase() === identifier || s.staffId.toLowerCase() === identifier
          )
        : undefined;
      if (otherSiteUser && verifyPassword(password, otherSiteUser.passwordHash)) {
        res.status(401).json({
          error: `This account belongs to ${otherSiteUser.hospitalName} (${otherSiteUser.siteId}). Switch the site code above or leave it blank to auto-detect.`,
        });
        return;
      }
      res.status(401).json({ error: 'Invalid staff credentials. Check your email/staff ID and password.' });
      return;
    }

    if (!verifyPassword(password, matchingAnyStatus.passwordHash)) {
      res.status(401).json({ error: 'Invalid staff credentials. Check your email/staff ID and password.' });
      return;
    }

    const approvalStatus: StaffApprovalStatus = matchingAnyStatus.approvalStatus || 'approved';
    if (approvalStatus === 'pending') {
      res.status(403).json({
        error: `Your account (${matchingAnyStatus.staffId}) is awaiting administrator approval at ${matchingAnyStatus.hospitalName}. Ask your hospital admin to approve your join request.`,
        code: 'PENDING_APPROVAL',
      });
      return;
    }
    if (approvalStatus === 'rejected') {
      res.status(403).json({
        error: `Your join request for ${matchingAnyStatus.hospitalName} was declined by an administrator.`,
        code: 'APPROVAL_REJECTED',
      });
      return;
    }
    if (!matchingAnyStatus.active) {
      res.status(403).json({
        error: 'Your staff account has been deactivated. Contact your hospital administrator.',
        code: 'ACCOUNT_DEACTIVATED',
      });
      return;
    }

    const token = createSignedToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

    localDb.sessions.push({
      token,
      userId: matchingAnyStatus.id,
      createdAt: now.toISOString(),
      expiresAt,
    });
    commitLocalDb();

    res.json({
      token,
      expiresAt,
      user: toPublicStaff(matchingAnyStatus),
      hospital: {
        hospitalName: matchingAnyStatus.hospitalName,
        siteId: matchingAnyStatus.siteId,
      },
    });
  });

  app.post(
  '/api/local/auth/activity',
  requireLocalAvailable,
  requireAuth,
  (req: AuthenticatedRequest, res) => {
    sessionActivity.set(req.sessionToken!, Date.now());
    res.json({ ok: true });
  }
);

app.post(
  '/api/local/auth/unlock',
  requireLocalAvailable,
  requireAuth,
  (req: AuthenticatedRequest, res) => {
    const password = String(req.body?.password ?? '');

    if (!verifyPassword(password, req.currentUser!.passwordHash)) {
      res.status(401).json({
        error: 'Incorrect password.',
      });
      return;
    }

    sessionActivity.set(req.sessionToken!, Date.now());
    res.json({ ok: true });
  }
);

  app.get('/api/local/auth/session', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      user: toPublicStaff(req.currentUser!),
      hospital: {
        hospitalName: req.currentUser!.hospitalName,
        siteId: req.currentUser!.siteId,
      },
    });
  });

  app.post('/api/local/auth/logout', requireLocalAvailable, (req, res) => {
    const token = getBearerToken(req);
    if (token) {
      localDb.sessions = localDb.sessions.filter((s) => s.token !== token);
      commitLocalDb();
    }
    res.json({ ok: true });
  });

  app.post('/api/local/auth/signup', requireLocalAvailable, async (req, res) => {
    const cloudOnline = await probeCloudHealth(true);
    if (!cloudOnline) {
      res.status(503).json({
        error: 'Cloud connection required. Creating staff accounts and accepting hospital invitations requires internet connectivity in version 1.',
        code: 'CLOUD_REQUIRED_FOR_SIGNUP',
      });
      return;
    }

    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const invitationCode = String(req.body?.invitationCode ?? '').trim().toUpperCase();

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid work email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (!invitationCode) {
      res.status(400).json({ error: 'A valid hospital invitation code is required.' });
      return;
    }

    const existingEmail = localDb.staff.find((s) => s.email.toLowerCase() === email);
    if (existingEmail) {
      res.status(409).json({ error: 'An account with this email already exists at this hospital.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const nextStaffNum = 101 + localDb.staff.length;
    const draftStaff: StoredStaff = {
      id: `usr-${Date.now()}`,
      staffId: `STF-${nextStaffNum}`,
      name,
      email,
      role: 'Receptionist',
      roles: ['Receptionist'],
      approvalStatus: 'pending',
      hospitalName: localDb.settings.hospitalName,
      siteId: localDb.settings.siteId,
      active: false,
      createdAt: nowIso,
      passwordHash: hashPassword(password),
    };

    const cloudRes = await callCloudApi<{ invitation: InvitationCode }>('/api/cloud/staff/signup', {
      method: 'POST',
      body: { invitationCode, email, staff: draftStaff },
    });
    if (!cloudRes.ok) {
      res.status(cloudRes.status).json({ error: cloudRes.error });
      return;
    }

    const invite = cloudRes.data.invitation;
    const newStaff: StoredStaff = {
      ...draftStaff,
      role: invite.role,
      roles: [invite.role],
      hospitalName: invite.hospitalName,
      siteId: invite.siteId,
    };

    const localInvite = localDb.invitations.find((inv) => inv.code === invite.code);
    if (localInvite) {
      localInvite.usedByEmail = email;
      localInvite.usedAt = invite.usedAt ?? nowIso;
    }

    localDb.staff.push(newStaff);

    pushAdminNotification({
      siteId: invite.siteId,
      type: 'staff_join_request',
      title: `Staff join request: ${name}`,
      message: `${name} (${email}) signed up with ${invite.role} invite ${invite.code} and awaits administrator approval.`,
      relatedId: newStaff.id,
    });

    recordAuditLog({
      siteId: invite.siteId,
      actor: newStaff,
      action: 'STAFF_JOIN_REQUESTED',
      targetType: 'staff',
      targetId: newStaff.id,
      summary: `${name} requested access as ${invite.role} using invite ${invite.code} (Pending approval)`,
    });

    commitLocalDb();

    res.status(201).json({
      message: `Join request submitted for ${invite.hospitalName} (${invite.role}). Your hospital administrator has been notified and must approve your account before you can sign in.`,
      user: toPublicStaff(newStaff),
    });
  });

  app.post('/api/local/auth/password-reset/request', requireLocalAvailable, async (req, res) => {
    const cloudOnline = await probeCloudHealth(true);
    if (!cloudOnline) {
      res.status(503).json({
        error: 'Cloud connection required. Resetting staff passwords requires internet connectivity in version 1.',
      });
      return;
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const user = localDb.staff.find(
      (s) => s.email.toLowerCase() === email && s.active && s.approvalStatus === 'approved'
    );
    if (!user) {
      res.status(404).json({ error: 'No active approved staff account found for that email address.' });
      return;
    }

    const code = `RST-${Math.floor(100000 + Math.random() * 900000)}`;
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const cloudRes = await callCloudApi('/api/cloud/password-reset/request', {
      method: 'POST',
      body: { email, code, expiresAt },
    });
    if (!cloudRes.ok) {
      res.status(cloudRes.status).json({ error: cloudRes.error });
      return;
    }

    res.json({
      message: 'Password reset code generated.',
      prototypeResetCode: code,
      expiresAt,
    });
  });

  app.post('/api/local/auth/password-reset/confirm', requireLocalAvailable, async (req, res) => {
    const cloudOnline = await probeCloudHealth(true);
    if (!cloudOnline) {
      res.status(503).json({
        error: 'Cloud connection required. Confirming a password reset requires internet connectivity in version 1.',
      });
      return;
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const resetCode = String(req.body?.resetCode ?? '').trim().toUpperCase();
    const newPassword = String(req.body?.newPassword ?? '');

    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    const localUser = localDb.staff.find((s) => s.email.toLowerCase() === email);
    if (!localUser) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }

    const nextHash = hashPassword(newPassword);
    const cloudRes = await callCloudApi('/api/cloud/password-reset/confirm', {
      method: 'POST',
      body: { email, resetCode, newPasswordHash: nextHash },
    });
    if (!cloudRes.ok) {
      res.status(cloudRes.status).json({ error: cloudRes.error });
      return;
    }

    localUser.passwordHash = nextHash;
    localDb.sessions = localDb.sessions.filter((s) => s.userId !== localUser.id);
    commitLocalDb();

    res.json({ message: 'Password updated. Sign in with your new password.' });
  });

  // =========================================================================
  // OVERVIEW WORKSPACE (ROLE-AWARE)
  // =========================================================================
  app.get('/api/local/overview', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const today = todayDateStr();
    const siteId = user.siteId;
    const isAdmin = hasRole(user, 'Administrator');
    const isDoc = isClinicalDoctor(user);
    const isRec = hasRole(user, 'Receptionist');

    const sitePatients = localDb.patients.filter((p) => getItemSiteId(p) === siteId);
    const visiblePatients =
      !isAdmin && !isRec && isDoc
        ? sitePatients.filter((p) => canViewPatientForUser(p, user))
        : sitePatients;

    const siteVisits = localDb.visits.filter((v) => getItemSiteId(v) === siteId);
    const siteQueue = localDb.syncQueue.filter((q) => getItemSiteId(q) === siteId);

    const visitsToday = siteVisits.filter((v) => v.visitDate === today && v.status === 'finalized').length;
    const awaitingSync = siteQueue.filter(
      (q) => q.status === 'pending' || q.status === 'failed' || q.status === 'conflict'
    ).length;

    const siteDoctors = localDb.staff
      .filter(
        (s) =>
          s.siteId === siteId &&
          s.active &&
          s.approvalStatus === 'approved' &&
          hasRole(s, 'Doctor')
      )
      .map((s) => ({
        id: s.id,
        staffId: s.staffId,
        name: s.name,
        roles: getUserRoles(s),
      }));

    const siteAppointmentsToday = localDb.appointments
      .filter((a) => a.siteId === siteId && a.appointmentDate === today)
      .filter((a) => {
        if (isRec || isAdmin) return true;
        if (isDoc) return a.doctorId === user.id;
        return false;
      })
      .sort((a, b) => a.tokenNumber.localeCompare(b.tokenNumber));

    const activityItems: Array<{
      id: string;
      patientId: string;
      patientName: string;
      activityType: string;
      detail: string;
      recordedByName: string;
      recordedByRole: StaffRole;
      timestamp: string;
      syncStatus: Patient['syncStatus'];
    }> = [];

    for (const v of siteVisits) {
      const patient = sitePatients.find((p) => p.id === v.patientId);
      const canViewClinical = patient ? canAccessClinicalNotesForPatient(patient, user) : false;
      activityItems.push({
        id: `act-${v.id}`,
        patientId: v.patientId,
        patientName: patient?.name ?? v.patientId,
        activityType: v.status === 'draft' ? 'Consultation draft' : 'Consultation finalized',
        detail: canViewClinical
          ? v.presentingComplaint
          : 'Clinical consultation metadata only (clinical notes restricted to authorized Doctor)',
        recordedByName: v.recordedByName,
        recordedByRole: v.recordedByRole,
        timestamp: v.recordedAt,
        syncStatus: v.syncStatus,
      });
    }

    for (const p of visiblePatients) {
      activityItems.push({
        id: `act-pat-${p.id}`,
        patientId: p.id,
        patientName: p.name,
        activityType: p.version > 1 ? 'Demographics updated' : 'Patient registered',
        detail: `${p.village} · ${p.ageDisplay}`,
        recordedByName: p.updatedByName,
        recordedByRole: p.updatedByRole,
        timestamp: p.updatedAt,
        syncStatus: p.syncStatus,
      });
    }

    activityItems.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const pendingApprovalsCount = localDb.staff.filter(
      (s) => s.siteId === siteId && s.approvalStatus === 'pending'
    ).length;

    const notifications = isAdmin
      ? localDb.notifications.filter((n) => n.siteId === siteId).slice(0, 20)
      : [];

    const auditLogs = localDb.auditLogs
      .filter((a) => a.siteId === siteId)
      .filter((a) => isAdmin || a.actorId === user.id)
      .slice(0, 25);

    const customFields = localDb.customFields.filter((f) => f.siteId === siteId);

    res.json({
      registeredPatients: visiblePatients.length,
      visitsRecordedToday: visitsToday,
      changesAwaitingSync: awaitingSync,
      pendingApprovalsCount,
      notifications,
      todaysQueue: siteAppointmentsToday,
      doctors: siteDoctors,
      customFields,
      recentActivity: activityItems.slice(0, 8),
      auditLogs,
      status: buildSystemStatus(siteId),
    });
  });

  // =========================================================================
  // APPOINTMENTS & WAITING QUEUE ENDPOINTS
  // =========================================================================
  app.get('/api/local/appointments', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const siteId = user.siteId;
    const isRecOrAdmin = hasRole(user, 'Receptionist') || hasRole(user, 'Administrator');
    const isDoc = isClinicalDoctor(user);
    const dateFilter = String(req.query.date ?? todayDateStr()).trim();

    const list = localDb.appointments
      .filter((a) => a.siteId === siteId && (!dateFilter || a.appointmentDate === dateFilter))
      .filter((a) => (isRecOrAdmin ? true : isDoc ? a.doctorId === user.id : false))
      .sort((a, b) => a.tokenNumber.localeCompare(b.tokenNumber));

    res.json({ appointments: list });
  });

  app.post(
    '/api/local/appointments',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Receptionist', 'Administrator']),
    (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const patientId = String(req.body?.patientId ?? '').trim();
      const doctorId = String(req.body?.doctorId ?? '').trim();
      const appointmentDate = String(req.body?.appointmentDate ?? todayDateStr()).trim();
      const slotTime = String(req.body?.slotTime ?? 'Walk-in OPD').trim();
      const reason = String(req.body?.reason ?? 'OPD consultation').trim();
      const checkInNow = Boolean(req.body?.checkInNow);

      const patient = localDb.patients.find((p) => p.id === patientId && getItemSiteId(p) === siteId);
      if (!patient) {
        res.status(404).json({ error: 'Selected patient not found at this hospital.' });
        return;
      }

      const doctor = localDb.staff.find(
        (s) =>
          s.id === doctorId &&
          s.siteId === siteId &&
          s.active &&
          s.approvalStatus === 'approved' &&
          hasRole(s, 'Doctor')
      );
      if (!doctor) {
        res.status(400).json({ error: 'Select an active approved Doctor at this hospital.' });
        return;
      }

      const customResult = sanitizeCustomValues(req.body?.customValues, siteId, 'appointment_checkin');
      if (customResult.validationError) {
        res.status(400).json({ error: customResult.validationError });
        return;
      }

      const nowIso = new Date().toISOString();
      const tokenNumber = checkInNow ? issueDailyToken(siteId, appointmentDate) : '—';
      const status: AppointmentStatus = checkInNow ? 'checked_in' : 'booked';

      const appointment: Appointment = {
        id: `APT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        siteId,
        tokenNumber,
        patientId: patient.id,
        patientName: patient.name,
        patientAgeDisplay: patient.ageDisplay,
        patientSex: patient.sex,
        doctorId: doctor.id,
        doctorName: doctor.name,
        appointmentDate,
        slotTime: slotTime || 'Walk-in OPD',
        reason: reason || 'OPD consultation',
        status,
        customValues: customResult.values,
        bookedByName: user.name,
        checkedInAt: checkInNow ? nowIso : null,
        consultationStartedAt: null,
        completedAt: null,
        visitId: null,
        syncStatus: 'synced',
      };

      // Authorize assigned doctor to treat this patient
      if (!Array.isArray(patient.authorizedDoctorIds)) {
        patient.authorizedDoctorIds = [];
      }
      if (!patient.authorizedDoctorIds.includes(doctor.id)) {
        patient.authorizedDoctorIds.push(doctor.id);
      }

      localDb.appointments.unshift(appointment);

      recordAuditLog({
        siteId,
        actor: user,
        action: checkInNow ? 'APPOINTMENT_CHECKED_IN' : 'APPOINTMENT_BOOKED',
        targetType: 'appointment',
        targetId: appointment.id,
        summary: checkInNow
          ? `Checked in ${patient.name} (${patient.id}) · Token ${tokenNumber} assigned to ${doctor.name}`
          : `Booked appointment for ${patient.name} (${patient.id}) with ${doctor.name} at ${slotTime}`,
      });

      commitLocalDb();
      if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
        void callCloudApi('/api/cloud/appointments', { method: 'POST', body: { appointment } });
      }

      res.status(201).json({ appointment });
    }
  );

  app.patch(
    '/api/local/appointments/:id/status',
    requireLocalAvailable,
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const appointment = localDb.appointments.find(
        (a) => a.id === req.params.id && a.siteId === siteId
      );
      if (!appointment) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }

      const isRecOrAdmin = hasRole(user, 'Receptionist') || hasRole(user, 'Administrator');
      const isAssignedDoctor = isClinicalDoctor(user) && appointment.doctorId === user.id;

      if (!isRecOrAdmin && !isAssignedDoctor) {
        res.status(403).json({ error: 'Access denied to modify this appointment.' });
        return;
      }

      const nextStatus = req.body?.status as AppointmentStatus | undefined;
      const nextDoctorId = req.body?.doctorId ? String(req.body.doctorId).trim() : undefined;

      if (nextDoctorId && !isRecOrAdmin) {
        res.status(403).json({ error: 'Only Receptionists or Administrators can reassign a doctor.' });
        return;
      }

      if (nextDoctorId && nextDoctorId !== appointment.doctorId) {
        const doc = localDb.staff.find(
          (s) => s.id === nextDoctorId && s.siteId === siteId && s.active && hasRole(s, 'Doctor')
        );
        if (!doc) {
          res.status(400).json({ error: 'Selected doctor is unavailable.' });
          return;
        }
        appointment.doctorId = doc.id;
        appointment.doctorName = doc.name;
        const patient = localDb.patients.find((p) => p.id === appointment.patientId);
        if (patient) {
          if (!Array.isArray(patient.authorizedDoctorIds)) patient.authorizedDoctorIds = [];
          if (!patient.authorizedDoctorIds.includes(doc.id)) patient.authorizedDoctorIds.push(doc.id);
        }
      }

      const nowIso = new Date().toISOString();
      if (nextStatus) {
        const validStatuses: AppointmentStatus[] = [
          'booked',
          'checked_in',
          'in_consultation',
          'completed',
          'cancelled',
        ];
        if (!validStatuses.includes(nextStatus)) {
          res.status(400).json({ error: 'Invalid appointment status.' });
          return;
        }

        if ((nextStatus === 'in_consultation' || nextStatus === 'completed') && !isClinicalDoctor(user)) {
          res.status(403).json({ error: 'Only a Doctor can update consultation progress status.' });
          return;
        }

        if (nextStatus === 'checked_in' && (!appointment.tokenNumber || appointment.tokenNumber === '—')) {
          appointment.tokenNumber = issueDailyToken(siteId, appointment.appointmentDate);
          appointment.checkedInAt = nowIso;
        } else if (nextStatus === 'in_consultation') {
          if (!appointment.tokenNumber || appointment.tokenNumber === '—') {
            appointment.tokenNumber = issueDailyToken(siteId, appointment.appointmentDate);
          }
          if (!appointment.checkedInAt) appointment.checkedInAt = nowIso;
          appointment.consultationStartedAt = nowIso;
        } else if (nextStatus === 'completed') {
          appointment.completedAt = nowIso;
        }
        appointment.status = nextStatus;
      }

      if (req.body?.customValues && typeof req.body.customValues === 'object') {
        const customRes = sanitizeCustomValues(req.body.customValues, siteId, 'appointment_checkin');
        if (customRes.validationError) {
          res.status(400).json({ error: customRes.validationError });
          return;
        }
        appointment.customValues = { ...(appointment.customValues ?? {}), ...customRes.values };
      }

      recordAuditLog({
        siteId,
        actor: user,
        action: 'APPOINTMENT_UPDATED',
        targetType: 'appointment',
        targetId: appointment.id,
        summary: `Appointment ${appointment.id} (${appointment.patientName}) · Status: ${appointment.status} · Token: ${appointment.tokenNumber}`,
      });

      commitLocalDb();
      if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
        void callCloudApi('/api/cloud/appointments', { method: 'POST', body: { appointment } });
      }
      res.json({ appointment });
    }
  );

  // =========================================================================
  // PATIENT DIRECTORY & RECORD ENDPOINTS
  // =========================================================================
  app.get('/api/local/patients', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const query = String(req.query.q ?? '').trim().toLowerCase();
    const statusFilter = String(req.query.status ?? 'all').toLowerCase();
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize ?? '7'), 10) || 7));
    const siteId = user.siteId;

    let filtered = localDb.patients
      .filter((p) => getItemSiteId(p) === siteId)
      .filter((p) => canViewPatientForUser(p, user));

    if (query) {
      filtered = filtered.filter(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          p.id.toLowerCase().includes(query) ||
          p.phone.replace(/\s+/g, '').includes(query.replace(/\s+/g, '')) ||
          p.village.toLowerCase().includes(query)
      );
    }

    if (statusFilter === 'synced') {
      filtered = filtered.filter((p) => p.syncStatus === 'synced');
    } else if (statusFilter === 'pending') {
      filtered = filtered.filter((p) => p.syncStatus === 'pending');
    } else if (statusFilter === 'attention') {
      filtered = filtered.filter((p) => p.syncStatus === 'failed' || p.syncStatus === 'conflict');
    }

    filtered.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize).map((p) => maskPatientForUser(p, user));

    res.json({
      items,
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  });

  app.post(
    '/api/local/patients',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Doctor', 'Receptionist', 'Administrator']),
    async (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const body = req.body as Partial<PatientInput>;
      const name = String(body.name ?? '').trim();
      const dateOfBirth = body.dateOfBirth ? String(body.dateOfBirth).trim() : null;
      const estimatedAge =
        body.estimatedAge !== null && body.estimatedAge !== undefined && body.estimatedAge !== ('' as unknown as number)
          ? Number(body.estimatedAge)
          : null;
      const sex = body.sex as SexOption;
      const phone = String(body.phone ?? '').replace(/\s+/g, '').trim();
      const village = String(body.village ?? '').trim();
      const emergencyContact = String(body.emergencyContact ?? '').trim();
      const knownAllergies = isClinicalDoctor(user) ? String(body.knownAllergies ?? '').trim() : '';

      if (!name || name.length < 2) {
        res.status(400).json({ error: 'Patient full name is required (at least 2 characters).' });
        return;
      }
      if (!dateOfBirth && (estimatedAge === null || Number.isNaN(estimatedAge) || estimatedAge < 0 || estimatedAge > 125)) {
        res.status(400).json({ error: 'Provide a valid date of birth or an estimated age (0–125 years).' });
        return;
      }
      if (!['Female', 'Male', 'Other'].includes(sex)) {
        res.status(400).json({ error: 'Please select sex (Female, Male, or Other).' });
        return;
      }
      if (!/^\d{10}$/.test(phone)) {
        res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile/phone number.' });
        return;
      }
      if (!village) {
        res.status(400).json({ error: 'Village or residential address is required.' });
        return;
      }

      const siteId = user.siteId;
      const customResult = sanitizeCustomValues(body.customValues, siteId, 'patient_registration');
      if (customResult.validationError) {
        res.status(400).json({ error: customResult.validationError });
        return;
      }

      const nowIso = new Date().toISOString();
      const prefix = getSitePrefix(siteId);
      const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
      const patientId = `${prefix}-2026-${String(localDb.nextPatientSeq).padStart(5, '0')}-${suffix}`;
      localDb.nextPatientSeq += 1;

      const authorizedDoctorIds = isClinicalDoctor(user) ? [user.id] : [];

      const newPatient: Patient = {
        id: patientId,
        name,
        dateOfBirth: dateOfBirth || null,
        estimatedAge: dateOfBirth ? null : estimatedAge,
        ageDisplay: computeAgeDisplay(dateOfBirth || null, dateOfBirth ? null : estimatedAge),
        sex,
        phone,
        village,
        emergencyContact,
        knownAllergies,
        version: 1,
        syncStatus: 'pending',
        lastVisitDate: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedByName: user.name,
        updatedByRole: getUserRoles(user)[0],
        siteId,
        authorizedDoctorIds,
        customValues: customResult.values,
        demographicHistory: [],
      };

      const queueItem: StoredQueueItem = {
        id: `SQ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        operationId: crypto.randomUUID(),
        entityType: 'patient',
        entityId: newPatient.id,
        patientId: newPatient.id,
        patientName: newPatient.name,
        operation: 'REGISTER_PATIENT',
        summary: `Registered patient ${newPatient.name} (${newPatient.village})`,
        baseVersion: 0,
        payload: structuredClone(newPatient) as unknown as Record<string, unknown>,
        recordedAt: nowIso,
        recordedByName: user.name,
        recordedByRole: getUserRoles(user)[0],
        status: 'pending',
        retryCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        syncedAt: null,
        errorMessage: null,
        conflictData: null,
        siteId,
      };

      localDb.patients.unshift(newPatient);
      localDb.syncQueue.unshift(queueItem);

      recordAuditLog({
        siteId,
        actor: user,
        action: 'PATIENT_REGISTERED',
        targetType: 'patient',
        targetId: newPatient.id,
        summary: `Registered patient ${newPatient.name} (${newPatient.id})`,
      });

      commitLocalDb();
      await tryImmediateCloudSync(queueItem.id, siteId);

      res.status(201).json({
        patient: maskPatientForUser(newPatient, user),
        queueItem,
      });
    }
  );

  app.get('/api/local/patients/:id', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const siteId = user.siteId;
    const patient = localDb.patients.find((p) => p.id === req.params.id && getItemSiteId(p) === siteId);
    if (!patient) {
      res.status(404).json({ error: 'Patient record not found on hospital server.' });
      return;
    }

    if (!canViewPatientForUser(patient, user)) {
      res.status(403).json({
        error: 'Access restricted. You are not assigned to treat this patient yet.',
      });
      return;
    }

    const canViewClinical = canAccessClinicalNotesForPatient(patient, user);
    const patientVisits = localDb.visits
      .filter((v) => v.patientId === patient.id)
      .filter((v) => v.status !== 'draft' || v.recordedById === user.id)
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())
      .map((v) => sanitizeVisitForUser(v, canViewClinical));

    const customFields = localDb.customFields.filter((f) => f.siteId === siteId);

    res.json({
      patient: maskPatientForUser(patient, user),
      visits: patientVisits,
      canAccessClinical: canViewClinical,
      customFields,
    });
  });

  app.patch(
    '/api/local/patients/:id',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Doctor', 'Receptionist', 'Administrator']),
    async (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const patient = localDb.patients.find((p) => p.id === req.params.id && getItemSiteId(p) === siteId);
      if (!patient) {
        res.status(404).json({ error: 'Patient record not found.' });
        return;
      }

      if (!canViewPatientForUser(patient, user)) {
        res.status(403).json({ error: 'You are not authorized to modify this patient.' });
        return;
      }

      const body = req.body as Partial<PatientInput>;
      const name = String(body.name ?? patient.name).trim();
      const dateOfBirth = body.dateOfBirth !== undefined ? body.dateOfBirth : patient.dateOfBirth;
      const estimatedAge =
        body.estimatedAge !== undefined ? body.estimatedAge : patient.estimatedAge;
      const sex = (body.sex ?? patient.sex) as SexOption;
      const phone = String(body.phone ?? patient.phone).replace(/\s+/g, '').trim();
      const village = String(body.village ?? patient.village).trim();
      const emergencyContact = String(body.emergencyContact ?? patient.emergencyContact).trim();
      const canEditClinical = canAccessClinicalNotesForPatient(patient, user);
      const knownAllergies = canEditClinical
        ? String(body.knownAllergies ?? patient.knownAllergies).trim()
        : patient.knownAllergies;

      if (!name || name.length < 2) {
        res.status(400).json({ error: 'Patient name must be at least 2 characters.' });
        return;
      }
      if (!/^\d{10}$/.test(phone)) {
        res.status(400).json({ error: 'Enter a valid 10-digit phone number.' });
        return;
      }
      if (!village) {
        res.status(400).json({ error: 'Village or address is required.' });
        return;
      }

      let updatedCustomValues = patient.customValues ?? {};
      if (body.customValues !== undefined) {
        const customRes = sanitizeCustomValues(body.customValues, siteId, 'patient_registration');
        if (customRes.validationError) {
          res.status(400).json({ error: customRes.validationError });
          return;
        }
        updatedCustomValues = { ...updatedCustomValues, ...customRes.values };
      }

      const changes: Array<{ field: string; from: string; to: string }> = [];
      if (patient.name !== name) changes.push({ field: 'Name', from: patient.name, to: name });
      if (patient.sex !== sex) changes.push({ field: 'Sex', from: patient.sex, to: sex });
      if (patient.phone !== phone) changes.push({ field: 'Phone', from: patient.phone, to: phone });
      if (patient.village !== village) changes.push({ field: 'Village / Address', from: patient.village, to: village });
      if (patient.emergencyContact !== emergencyContact) {
        changes.push({
          field: 'Emergency contact',
          from: patient.emergencyContact || 'None',
          to: emergencyContact || 'None',
        });
      }
      if (canEditClinical && patient.knownAllergies !== knownAllergies) {
        changes.push({
          field: 'Known allergies',
          from: patient.knownAllergies || 'None',
          to: knownAllergies || 'None',
        });
      }

      const baseVersion = patient.version;
      const nowIso = new Date().toISOString();

      patient.name = name;
      patient.dateOfBirth = dateOfBirth || null;
      patient.estimatedAge = dateOfBirth ? null : estimatedAge;
      patient.ageDisplay = computeAgeDisplay(patient.dateOfBirth, patient.estimatedAge);
      patient.sex = sex;
      patient.phone = phone;
      patient.village = village;
      patient.emergencyContact = emergencyContact;
      patient.knownAllergies = knownAllergies;
      patient.customValues = updatedCustomValues;
      patient.version = baseVersion + 1;
      patient.syncStatus = 'pending';
      patient.updatedAt = nowIso;
      patient.updatedByName = user.name;
      patient.updatedByRole = getUserRoles(user)[0];

      if (changes.length > 0) {
        if (!Array.isArray(patient.demographicHistory)) {
          patient.demographicHistory = [];
        }
        const histEntry: DemographicChangeEntry = {
          id: `chg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          changedAt: nowIso,
          changedById: user.id,
          changedByName: user.name,
          changedByRole: getUserRoles(user)[0],
          changes,
        };
        patient.demographicHistory.unshift(histEntry);
      }

      const queueItem: StoredQueueItem = {
        id: `SQ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        operationId: crypto.randomUUID(),
        entityType: 'patient',
        entityId: patient.id,
        patientId: patient.id,
        patientName: patient.name,
        operation: 'UPDATE_PATIENT',
        summary: `Updated patient demographics for ${patient.name}`,
        baseVersion,
        payload: structuredClone(patient) as unknown as Record<string, unknown>,
        recordedAt: nowIso,
        recordedByName: user.name,
        recordedByRole: getUserRoles(user)[0],
        status: 'pending',
        retryCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        syncedAt: null,
        errorMessage: null,
        conflictData: null,
        siteId,
      };

      localDb.syncQueue.unshift(queueItem);

      recordAuditLog({
        siteId,
        actor: user,
        action: 'PATIENT_DEMOGRAPHICS_UPDATED',
        targetType: 'patient',
        targetId: patient.id,
        summary: `Updated ${changes.map((c) => c.field).join(', ') || 'demographics'} for ${patient.id}`,
      });

      commitLocalDb();
      await tryImmediateCloudSync(queueItem.id, siteId);
      res.json({ patient: maskPatientForUser(patient, user), queueItem });
    }
  );

  // =========================================================================
  // CLINICAL CONSULTATIONS (DOCTOR ROLE ONLY: DRAFT -> FINALIZED -> AMENDMENT)
  // =========================================================================
  app.post(
    '/api/local/patients/:id/visits',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Doctor']),
    async (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const patient = localDb.patients.find((p) => p.id === req.params.id && getItemSiteId(p) === siteId);
      if (!patient) {
        res.status(404).json({ error: 'Patient record not found.' });
        return;
      }

      // Authorize doctor if patient currently has no restricted doctors or doctor is starting a booked consultation
      if (!Array.isArray(patient.authorizedDoctorIds)) {
        patient.authorizedDoctorIds = [];
      }
      if (patient.authorizedDoctorIds.length > 0 && !patient.authorizedDoctorIds.includes(user.id)) {
        res.status(403).json({
          error: 'You are not assigned to treat this patient. Ask reception to assign your consultation first.',
        });
        return;
      }
      if (!patient.authorizedDoctorIds.includes(user.id)) {
        patient.authorizedDoctorIds.push(user.id);
      }

      const body = req.body as Partial<VisitInput>;
      const status = body.status === 'draft' ? 'draft' : 'finalized';
      const visitDate = String(body.visitDate ?? todayDateStr()).trim();
      const presentingComplaint = String(body.presentingComplaint ?? '').trim();
      const assessment = String(body.assessment ?? '').trim();
      const treatmentNotes = String(body.treatmentNotes ?? '').trim();
      const prescriptions = normalizePrescriptions(body.prescriptions);
      const followUpDate = body.followUpDate ? String(body.followUpDate).trim() : null;
      const appointmentId = body.appointmentId ? String(body.appointmentId).trim() : null;
      const vitals = body.vitals ?? {
        temperatureC: '',
        bpSystolic: '',
        bpDiastolic: '',
        pulseBpm: '',
        spo2Percent: '',
        respiratoryRate: '',
        weightKg: '',
      };

      if (status === 'draft') {
        if (!presentingComplaint && !assessment && !treatmentNotes && prescriptions.length === 0) {
          res.status(400).json({ error: 'Enter at least a presenting complaint or clinical note to save a draft.' });
          return;
        }
      } else {
        if (!presentingComplaint) {
          res.status(400).json({ error: 'Presenting complaint is required to finalize a consultation.' });
          return;
        }
        if (!assessment) {
          res.status(400).json({ error: 'Clinician assessment is required to finalize a consultation.' });
          return;
        }
        if (!treatmentNotes && prescriptions.length === 0) {
          res.status(400).json({ error: 'Enter treatment notes or add at least one prescription.' });
          return;
        }
      }

      const customResult = sanitizeCustomValues(body.customValues, siteId, 'consultation');
      if (status === 'finalized' && customResult.validationError) {
        res.status(400).json({ error: customResult.validationError });
        return;
      }

      const nowIso = new Date().toISOString();
      const visitSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
      const visitId = `VIS-2026-${String(localDb.nextVisitSeq).padStart(4, '0')}-${visitSuffix}`;
      localDb.nextVisitSeq += 1;

      const newVisit: Visit = {
        id: visitId,
        patientId: patient.id,
        visitDate,
        presentingComplaint,
        vitals: {
          temperatureC: String(vitals.temperatureC ?? '').trim(),
          bpSystolic: String(vitals.bpSystolic ?? '').trim(),
          bpDiastolic: String(vitals.bpDiastolic ?? '').trim(),
          pulseBpm: String(vitals.pulseBpm ?? '').trim(),
          spo2Percent: String(vitals.spo2Percent ?? '').trim(),
          respiratoryRate: String(vitals.respiratoryRate ?? '').trim(),
          weightKg: String(vitals.weightKg ?? '').trim(),
        },
        assessment,
        treatmentNotes,
        prescriptions,
        followUpDate,
        status,
        finalizedAt: status === 'finalized' ? nowIso : null,
        recordedById: user.id,
        recordedByName: user.name,
        recordedByRole: 'Doctor',
        recordedAt: nowIso,
        version: 1,
        syncStatus: status === 'finalized' ? 'pending' : 'synced',
        siteId,
        appointmentId,
        customValues: customResult.values,
        amendments: [],
      };

      localDb.visits.unshift(newVisit);

      if (appointmentId) {
        const apt = localDb.appointments.find((a) => a.id === appointmentId && a.siteId === siteId);
        if (apt) {
          apt.visitId = newVisit.id;
          if (!apt.checkedInAt) apt.checkedInAt = nowIso;
          if (!apt.consultationStartedAt) apt.consultationStartedAt = nowIso;
          if (status === 'finalized') {
            apt.status = 'completed';
            apt.completedAt = nowIso;
          } else {
            apt.status = 'in_consultation';
          }
          if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
            void callCloudApi('/api/cloud/appointments', { method: 'POST', body: { appointment: apt } });
          }
        }
      }

      let queueItem: StoredQueueItem | null = null;
      if (status === 'finalized') {
        if (!patient.lastVisitDate || visitDate >= patient.lastVisitDate) {
          patient.lastVisitDate = visitDate;
        }
        patient.updatedAt = nowIso;

        queueItem = {
          id: `SQ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          operationId: crypto.randomUUID(),
          entityType: 'visit',
          entityId: newVisit.id,
          patientId: patient.id,
          patientName: patient.name,
          operation: 'RECORD_VISIT',
          summary: `Finalized consultation: ${presentingComplaint.slice(0, 64)}`,
          baseVersion: 0,
          payload: structuredClone(newVisit) as unknown as Record<string, unknown>,
          recordedAt: nowIso,
          recordedByName: user.name,
          recordedByRole: 'Doctor',
          status: 'pending',
          retryCount: 0,
          lastAttemptAt: null,
          nextRetryAt: null,
          syncedAt: null,
          errorMessage: null,
          conflictData: null,
          siteId,
        };
        localDb.syncQueue.unshift(queueItem);
        refreshPatientRollupSyncStatus(patient.id);
      }

      recordAuditLog({
        siteId,
        actor: user,
        action: status === 'draft' ? 'VISIT_DRAFT_SAVED' : 'VISIT_FINALIZED',
        targetType: 'visit',
        targetId: newVisit.id,
        summary: `${status === 'draft' ? 'Saved draft' : 'Finalized consultation'} ${newVisit.id} for ${patient.id}`,
      });

      commitLocalDb();
      if (queueItem) {
        await tryImmediateCloudSync(queueItem.id, siteId);
      }

      res.status(201).json({
        visit: newVisit,
        queueItem,
      });
    }
  );

  app.patch(
    '/api/local/visits/:visitId',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Doctor']),
    async (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const visit = localDb.visits.find((v) => v.id === req.params.visitId && getItemSiteId(v) === siteId);
      if (!visit) {
        res.status(404).json({ error: 'Visit record not found.' });
        return;
      }
      if (visit.status === 'finalized') {
        res.status(400).json({
          error: 'Finalized clinical records cannot be overwritten. Use Add Amendment to record a dated correction while preserving the original entry.',
        });
        return;
      }
      if (visit.recordedById !== user.id) {
        res.status(403).json({
          error: 'Only the authoring doctor can edit their consultation draft.',
        });
        return;
      }

      const body = req.body as Partial<VisitInput>;
      const nextStatus = body.status === 'finalized' ? 'finalized' : 'draft';
      const visitDate = String(body.visitDate ?? visit.visitDate).trim();
      const presentingComplaint = String(body.presentingComplaint ?? visit.presentingComplaint).trim();
      const assessment = String(body.assessment ?? visit.assessment).trim();
      const treatmentNotes = String(body.treatmentNotes ?? visit.treatmentNotes).trim();
      const prescriptions =
        body.prescriptions !== undefined ? normalizePrescriptions(body.prescriptions) : visit.prescriptions;
      const followUpDate =
        body.followUpDate !== undefined
          ? body.followUpDate
            ? String(body.followUpDate).trim()
            : null
          : visit.followUpDate;
      const vitals = body.vitals ?? visit.vitals;

      if (nextStatus === 'finalized') {
        if (!presentingComplaint || !assessment || (!treatmentNotes && prescriptions.length === 0)) {
          res.status(400).json({
            error: 'Complaint, assessment, and treatment notes or prescriptions are required to finalize.',
          });
          return;
        }
      }

      let nextCustomValues = visit.customValues ?? {};
      if (body.customValues !== undefined) {
        const customRes = sanitizeCustomValues(body.customValues, siteId, 'consultation');
        if (nextStatus === 'finalized' && customRes.validationError) {
          res.status(400).json({ error: customRes.validationError });
          return;
        }
        nextCustomValues = { ...nextCustomValues, ...customRes.values };
      }

      const nowIso = new Date().toISOString();
      visit.visitDate = visitDate;
      visit.presentingComplaint = presentingComplaint;
      visit.vitals = {
        temperatureC: String(vitals.temperatureC ?? '').trim(),
        bpSystolic: String(vitals.bpSystolic ?? '').trim(),
        bpDiastolic: String(vitals.bpDiastolic ?? '').trim(),
        pulseBpm: String(vitals.pulseBpm ?? '').trim(),
        spo2Percent: String(vitals.spo2Percent ?? '').trim(),
        respiratoryRate: String(vitals.respiratoryRate ?? '').trim(),
        weightKg: String(vitals.weightKg ?? '').trim(),
      };
      visit.assessment = assessment;
      visit.treatmentNotes = treatmentNotes;
      visit.prescriptions = prescriptions;
      visit.followUpDate = followUpDate;
      visit.customValues = nextCustomValues;
      visit.status = nextStatus;
      visit.recordedAt = nowIso;

      const patient = localDb.patients.find((p) => p.id === visit.patientId);
      let queueItem: StoredQueueItem | null = null;

      if (nextStatus === 'finalized') {
        visit.finalizedAt = nowIso;
        visit.syncStatus = 'pending';

        if (patient) {
          if (!patient.lastVisitDate || visitDate >= patient.lastVisitDate) {
            patient.lastVisitDate = visitDate;
          }
          patient.updatedAt = nowIso;
        }

        if (visit.appointmentId) {
          const apt = localDb.appointments.find((a) => a.id === visit.appointmentId && a.siteId === siteId);
          if (apt) {
            apt.status = 'completed';
            apt.completedAt = nowIso;
            apt.visitId = visit.id;
            if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
              void callCloudApi('/api/cloud/appointments', { method: 'POST', body: { appointment: apt } });
            }
          }
        }

        queueItem = {
          id: `SQ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          operationId: crypto.randomUUID(),
          entityType: 'visit',
          entityId: visit.id,
          patientId: visit.patientId,
          patientName: patient?.name ?? visit.patientId,
          operation: 'RECORD_VISIT',
          summary: `Finalized consultation: ${presentingComplaint.slice(0, 64)}`,
          baseVersion: 0,
          payload: structuredClone(visit) as unknown as Record<string, unknown>,
          recordedAt: nowIso,
          recordedByName: user.name,
          recordedByRole: 'Doctor',
          status: 'pending',
          retryCount: 0,
          lastAttemptAt: null,
          nextRetryAt: null,
          syncedAt: null,
          errorMessage: null,
          conflictData: null,
          siteId,
        };
        localDb.syncQueue.unshift(queueItem);
        if (patient) refreshPatientRollupSyncStatus(patient.id);
      }

      recordAuditLog({
        siteId,
        actor: user,
        action: nextStatus === 'finalized' ? 'VISIT_FINALIZED' : 'VISIT_DRAFT_UPDATED',
        targetType: 'visit',
        targetId: visit.id,
        summary: `${nextStatus === 'finalized' ? 'Finalized' : 'Updated draft'} consultation ${visit.id}`,
      });

      commitLocalDb();
      if (queueItem) {
        await tryImmediateCloudSync(queueItem.id, siteId);
      }
      res.json({ visit, queueItem });
    }
  );

  app.post(
    '/api/local/visits/:visitId/amend',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Doctor']),
    async (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const visit = localDb.visits.find((v) => v.id === req.params.visitId && getItemSiteId(v) === siteId);
      if (!visit) {
        res.status(404).json({ error: 'Visit record not found.' });
        return;
      }
      if (visit.status !== 'finalized') {
        res.status(400).json({ error: 'Edit draft directly before finalizing; amendments apply to finalized visits.' });
        return;
      }

      const patient = localDb.patients.find((p) => p.id === visit.patientId && getItemSiteId(p) === siteId);
      if (!patient || !canAccessClinicalNotesForPatient(patient, user)) {
        res.status(403).json({ error: 'You are not authorized to amend this patient’s clinical record.' });
        return;
      }

      const reason = String(req.body?.reason ?? '').trim();
      const nextAssessment =
        req.body?.assessment !== undefined ? String(req.body.assessment).trim() : undefined;
      const nextTreatmentNotes =
        req.body?.treatmentNotes !== undefined ? String(req.body.treatmentNotes).trim() : undefined;
      const nextPrescriptions =
        req.body?.prescriptions !== undefined ? normalizePrescriptions(req.body.prescriptions) : undefined;

      if (!reason || reason.length < 3) {
        res.status(400).json({ error: 'Provide a clinical reason for this dated amendment.' });
        return;
      }
      if (!nextAssessment && !nextTreatmentNotes && (!nextPrescriptions || nextPrescriptions.length === 0)) {
        res.status(400).json({
          error: 'Specify at least one clinical correction (assessment, treatment notes, or prescription).',
        });
        return;
      }

      const changedLabels: string[] = [];
      const prevParts: string[] = [];
      const newParts: string[] = [];

      if (nextAssessment && nextAssessment !== visit.assessment) {
        changedLabels.push('Assessment');
        prevParts.push(`Assessment: ${visit.assessment}`);
        newParts.push(`Assessment: ${nextAssessment}`);
      }
      if (nextTreatmentNotes && nextTreatmentNotes !== visit.treatmentNotes) {
        changedLabels.push('Treatment notes');
        prevParts.push(`Treatment: ${visit.treatmentNotes}`);
        newParts.push(`Treatment: ${nextTreatmentNotes}`);
      }
      if (nextPrescriptions && nextPrescriptions.length > 0) {
        changedLabels.push('Prescriptions');
        prevParts.push(`Rx: ${formatPrescriptionsSummary(visit.prescriptions)}`);
        newParts.push(`Rx: ${formatPrescriptionsSummary(nextPrescriptions)}`);
      }

      if (changedLabels.length === 0) {
        changedLabels.push('Clinical addendum');
        prevParts.push('Original entry retained');
        newParts.push(nextAssessment || nextTreatmentNotes || 'Updated clinical guidance');
      }

      const nowIso = new Date().toISOString();
      const amendment: ClinicalAmendment = {
        id: `AMD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        amendedAt: nowIso,
        amendedById: user.id,
        amendedByName: user.name,
        amendedByRole: 'Doctor',
        reason,
        fieldChanged: changedLabels.join(', '),
        previousValue: prevParts.join(' | '),
        newValue: newParts.join(' | '),
        assessment: nextAssessment || undefined,
        treatmentNotes: nextTreatmentNotes || undefined,
        prescriptions: nextPrescriptions,
      };

      // Original entry fields remain intact on visit!
      if (!Array.isArray(visit.amendments)) visit.amendments = [];
      visit.amendments.push(amendment);
      visit.version += 1;
      visit.syncStatus = 'pending';

      const queueItem: StoredQueueItem = {
        id: `SQ-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        operationId: crypto.randomUUID(),
        entityType: 'visit',
        entityId: visit.id,
        patientId: visit.patientId,
        patientName: patient.name,
        operation: 'AMEND_VISIT',
        summary: `Added dated clinical amendment (${amendment.fieldChanged}) to ${visit.id}`,
        baseVersion: visit.version - 1,
        payload: structuredClone(visit) as unknown as Record<string, unknown>,
        recordedAt: nowIso,
        recordedByName: user.name,
        recordedByRole: 'Doctor',
        status: 'pending',
        retryCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        syncedAt: null,
        errorMessage: null,
        conflictData: null,
        siteId,
      };

      localDb.syncQueue.unshift(queueItem);
      refreshPatientRollupSyncStatus(patient.id);

      recordAuditLog({
        siteId,
        actor: user,
        action: 'VISIT_AMENDED',
        targetType: 'visit',
        targetId: visit.id,
        summary: `Added dated amendment to finalized visit ${visit.id} (${amendment.fieldChanged})`,
      });

      commitLocalDb();
      await tryImmediateCloudSync(queueItem.id, siteId);
      res.status(201).json({ visit, amendment, queueItem });
    }
  );

  // =========================================================================
  // SYNC CENTRE & CONFLICT ROUTING / RESOLUTION ENDPOINTS
  // =========================================================================
  app.get('/api/local/sync', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const siteId = user.siteId;
    const isAdmin = hasRole(user, 'Administrator');
    const isDoc = isClinicalDoctor(user);

    const queue = localDb.syncQueue
      .filter((item) => getItemSiteId(item) === siteId)
      .map((item) => {
        const patient = localDb.patients.find((p) => p.id === item.patientId);
        const canSeeClinical = patient ? canAccessClinicalNotesForPatient(patient, user) : false;

        let conflictData: ConflictDetails | null = item.conflictData;
        if (conflictData && !canSeeClinical) {
          conflictData = {
            ...conflictData,
            clinicalRestricted: true,
            localSnapshot: {
              name: conflictData.localSnapshot.name,
              phone: conflictData.localSnapshot.phone,
              village: conflictData.localSnapshot.village,
              emergencyContact: conflictData.localSnapshot.emergencyContact,
            },
            cloudSnapshot: {
              name: conflictData.cloudSnapshot.name,
              phone: conflictData.cloudSnapshot.phone,
              village: conflictData.cloudSnapshot.village,
              emergencyContact: conflictData.cloudSnapshot.emergencyContact,
            },
          };
        }

        const publicItem: SyncQueueItem = {
          id: item.id,
          operationId: item.operationId,
          entityType: item.entityType,
          entityId: item.entityId,
          patientId: item.patientId,
          patientName: item.patientName,
          operation: item.operation,
          summary:
            item.entityType === 'visit' && !canSeeClinical
              ? 'Clinical consultation activity (details restricted to authorized Doctor)'
              : item.summary,
          baseVersion: item.baseVersion,
          recordedAt: item.recordedAt,
          recordedByName: item.recordedByName,
          recordedByRole: item.recordedByRole,
          status: item.status,
          retryCount: item.retryCount,
          lastAttemptAt: item.lastAttemptAt,
          nextRetryAt: item.nextRetryAt,
          syncedAt: item.syncedAt,
          errorMessage: item.errorMessage,
          conflictData,
        };
        return publicItem;
      });

    const doctors =
      isAdmin || isDoc
        ? localDb.staff
            .filter(
              (s) =>
                s.siteId === siteId &&
                s.active &&
                s.approvalStatus === 'approved' &&
                hasRole(s, 'Doctor')
            )
            .map((s) => ({ id: s.id, staffId: s.staffId, name: s.name }))
        : [];

    res.json({
      status: buildSystemStatus(siteId),
      queue: isAdmin || isDoc ? queue : queue.slice(0, 15),
      doctors,
    });
  });

  app.post(
    '/api/local/sync/run',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    async (req: AuthenticatedRequest, res) => {
      const siteId = req.currentUser!.siteId;
      const result = await runSyncBatch(undefined, siteId);
      recordAuditLog({
        siteId,
        actor: req.currentUser!,
        action: 'SYNC_MANUAL_RUN',
        targetType: 'sync',
        targetId: siteId,
        summary: `Triggered manual sync (${result.synced} synced, ${result.failed} failed, ${result.conflicts} conflicts)`,
      });
      commitLocalDb();
      res.json({
        result,
        status: buildSystemStatus(siteId),
      });
    }
  );

  app.post(
    '/api/local/sync/retry/:queueId',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    async (req: AuthenticatedRequest, res) => {
      const siteId = req.currentUser!.siteId;
      const queueId = String(req.params.queueId);
      const item = localDb.syncQueue.find((q) => q.id === queueId && getItemSiteId(q) === siteId);
      if (!item) {
        res.status(404).json({ error: 'Queue entry not found.' });
        return;
      }
      const result = await runSyncBatch([queueId], siteId);
      recordAuditLog({
        siteId,
        actor: req.currentUser!,
        action: 'SYNC_ITEM_RETRIED',
        targetType: 'sync',
        targetId: queueId,
        summary: `Retried queued operation ${item.operationId}`,
      });
      commitLocalDb();
      res.json({
        result,
        status: buildSystemStatus(siteId),
      });
    }
  );

  app.post(
    '/api/local/sync/replay/:queueId',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    async (req: AuthenticatedRequest, res) => {
      const cloudOnline = await probeCloudHealth(true);
      if (!cloudOnline) {
        res.status(503).json({ error: 'Cloud service is offline. Restore connectivity to test deduplicated retry.' });
        return;
      }
      const siteId = req.currentUser!.siteId;
      const item = localDb.syncQueue.find((q) => q.id === req.params.queueId && getItemSiteId(q) === siteId);
      if (!item) {
        res.status(404).json({ error: 'Queue entry not found.' });
        return;
      }

      const replayRes = await callCloudApi<{
        operationId: string;
        status: 'deduplicated' | 'applied';
        patientCountBefore: number;
        patientCountAfter: number;
        visitCountBefore: number;
        visitCountAfter: number;
      }>('/api/cloud/replay', {
        method: 'POST',
        body: { item },
      });
      if (!replayRes.ok) {
        res.status(replayRes.status).json({ error: replayRes.error });
        return;
      }

      const outcome = replayRes.data;
      res.json({
        operationId: outcome.operationId,
        status: outcome.status,
        message:
          outcome.status === 'deduplicated'
            ? `Cloud server recognized operationId ${outcome.operationId} as already processed in PostgreSQL. Request acknowledged safely with 0 duplicate records created.`
            : 'Operation applied cleanly.',
        patientCountBefore: outcome.patientCountBefore,
        patientCountAfter: outcome.patientCountAfter,
        visitCountBefore: outcome.visitCountBefore,
        visitCountAfter: outcome.visitCountAfter,
      });
    }
  );

  // Admin flags or routes a conflict to an authorized Doctor
  app.post(
    '/api/local/sync/conflicts/:queueId/route',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const item = localDb.syncQueue.find((q) => q.id === req.params.queueId && getItemSiteId(q) === siteId);
      if (!item || item.status !== 'conflict' || !item.conflictData) {
        res.status(404).json({ error: 'Conflicted queue entry not found.' });
        return;
      }

      const doctorId = String(req.body?.doctorId ?? '').trim();
      const note = String(req.body?.note ?? '').trim();
      const doctor = localDb.staff.find(
        (s) =>
          s.id === doctorId &&
          s.siteId === siteId &&
          s.active &&
          s.approvalStatus === 'approved' &&
          hasRole(s, 'Doctor')
      );
      if (!doctor) {
        res.status(400).json({ error: 'Select an active authorized Doctor to route this conflict.' });
        return;
      }

      const nowIso = new Date().toISOString();
      item.conflictData.routedToDoctorId = doctor.id;
      item.conflictData.routedToDoctorName = doctor.name;
      item.conflictData.routedByName = user.name;
      item.conflictData.routedAt = nowIso;
      item.conflictData.routingNote = note || 'Routed by administrator for clinical decision.';

      const patient = localDb.patients.find((p) => p.id === item.patientId);
      if (patient) {
        if (!Array.isArray(patient.authorizedDoctorIds)) patient.authorizedDoctorIds = [];
        if (!patient.authorizedDoctorIds.includes(doctor.id)) patient.authorizedDoctorIds.push(doctor.id);
      }

      recordAuditLog({
        siteId,
        actor: user,
        action: 'CONFLICT_ROUTED_TO_DOCTOR',
        targetType: 'sync',
        targetId: item.id,
        summary: `Routed conflict on ${item.patientId} to ${doctor.name}`,
      });

      commitLocalDb();
      res.json({ ok: true, queueItem: item });
    }
  );

  // Authorized Doctor decides the clinical conflict resolution
  app.post(
    '/api/local/sync/conflicts/:queueId/resolve',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Doctor']),
    async (req: AuthenticatedRequest, res) => {
      const cloudOnline = await probeCloudHealth(true);
      if (!cloudOnline) {
        res.status(503).json({ error: 'Cloud connectivity is required to commit a conflict resolution.' });
        return;
      }
      const user = req.currentUser!;
      const siteId = user.siteId;
      const item = localDb.syncQueue.find((q) => q.id === req.params.queueId && getItemSiteId(q) === siteId);
      if (!item || item.status !== 'conflict' || !item.conflictData) {
        res.status(404).json({ error: 'Conflicted queue entry not found.' });
        return;
      }

      const resolution = String(req.body?.resolution ?? '') as 'keep_local' | 'keep_cloud' | 'merge';
      if (!['keep_local', 'keep_cloud', 'merge'].includes(resolution)) {
        res.status(400).json({ error: 'Choose keep_local, keep_cloud, or merge.' });
        return;
      }

      const localPat = localDb.patients.find((p) => p.id === item.patientId);
      if (!localPat) {
        res.status(404).json({ error: 'Patient record missing.' });
        return;
      }

      const cloudRes = await callCloudApi<{ patient: Patient }>('/api/cloud/conflicts/resolve', {
        method: 'POST',
        body: {
          patientId: localPat.id,
          operationId: item.operationId,
          resolution,
          localPatient: localPat,
          mergedFields: req.body?.mergedFields,
          actorName: user.name,
        },
      });
      if (!cloudRes.ok) {
        res.status(cloudRes.status).json({ error: cloudRes.error });
        return;
      }

      const resolvedPatient = cloudRes.data.patient;
      Object.assign(localPat, resolvedPatient);

      const nowIso = new Date().toISOString();
      item.status = 'synced';
      item.syncedAt = nowIso;
      item.errorMessage = null;
      item.conflictData = null;
      item.summary = `${item.summary} · Resolved by ${user.name} (${resolution.replace('_', ' ')})`;
      localDb.lastSuccessfulSync = nowIso;

      refreshPatientRollupSyncStatus(localPat.id);

      recordAuditLog({
        siteId,
        actor: user,
        action: 'CONFLICT_RESOLVED_BY_DOCTOR',
        targetType: 'sync',
        targetId: item.id,
        summary: `Doctor resolved conflict on ${localPat.id} (${resolution})`,
      });

      commitLocalDb();

      res.json({
        ok: true,
        patient: localPat,
        status: buildSystemStatus(siteId, true),
      });
    }
  );

  // =========================================================================
  // ADMIN SETTINGS, STAFF APPROVAL, ROLE ASSIGNMENT & CUSTOM FIELDS
  // =========================================================================
  app.get('/api/local/settings', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const isAdmin = hasRole(user, 'Administrator');
    const siteId = user.siteId;
    const site = localDb.hospitals.find((h) => h.siteId === siteId);
    const scopedSettings: HospitalSettings = {
      ...localDb.settings,
      hospitalName: site?.hospitalName ?? user.hospitalName,
      siteId,
      districtState: site?.districtState ?? localDb.settings.districtState,
    };

    res.json({
      settings: scopedSettings,
      staff: isAdmin
        ? localDb.staff.filter((s) => s.siteId === siteId).map(toPublicStaff)
        : [],
      invitations: isAdmin
        ? localDb.invitations.filter((inv) => inv.siteId === siteId)
        : [],
      customFields: localDb.customFields.filter((f) => f.siteId === siteId),
      notifications: isAdmin
        ? localDb.notifications.filter((n) => n.siteId === siteId).slice(0, 25)
        : [],
      auditLogs: isAdmin
        ? localDb.auditLogs.filter((a) => a.siteId === siteId).slice(0, 50)
        : localDb.auditLogs.filter((a) => a.siteId === siteId && a.actorId === user.id).slice(0, 25),
      status: buildSystemStatus(siteId),
    });
  });

  app.patch(
    '/api/local/settings',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const siteId = req.currentUser!.siteId;
      const body = req.body as Partial<HospitalSettings>;
      const site = localDb.hospitals.find((h) => h.siteId === siteId);
      if (body.hospitalName && body.hospitalName.trim()) {
        const nextName = body.hospitalName.trim();
        if (site) site.hospitalName = nextName;
        if (siteId === localDb.settings.siteId) {
          localDb.settings.hospitalName = nextName;
        }
        for (const s of localDb.staff) {
          if (s.siteId === siteId) s.hospitalName = nextName;
        }
      }
      if (body.districtState && body.districtState.trim()) {
        const nextDistrict = body.districtState.trim();
        if (site) site.districtState = nextDistrict;
        if (siteId === localDb.settings.siteId) {
          localDb.settings.districtState = nextDistrict;
        }
      }
      if (typeof body.autoSyncIntervalSec === 'number' && body.autoSyncIntervalSec >= 5 && body.autoSyncIntervalSec <= 300) {
        localDb.settings.autoSyncIntervalSec = body.autoSyncIntervalSec;
      }

      recordAuditLog({
        siteId,
        actor: req.currentUser!,
        action: 'SETTINGS_UPDATED',
        targetType: 'settings',
        targetId: siteId,
        summary: 'Updated hospital configuration settings',
      });

      commitLocalDb();
      res.json({
        settings: {
          ...localDb.settings,
          hospitalName: site?.hospitalName ?? req.currentUser!.hospitalName,
          siteId,
          districtState: site?.districtState ?? localDb.settings.districtState,
        },
      });
    }
  );

  app.post(
    '/api/local/staff/:userId/approve',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const targetId = String(req.params.userId);
      const siteId = user.siteId;
      const member = localDb.staff.find((s) => s.id === targetId && s.siteId === siteId);
      if (!member) {
        res.status(404).json({ error: 'Staff member not found for this hospital.' });
        return;
      }

      const approve = Boolean(req.body?.approve);
      if (approve) {
        const rawRoles = Array.isArray(req.body?.roles)
          ? (req.body.roles as unknown[]).filter((r): r is StaffRole => VALID_ROLES.includes(r as StaffRole))
          : [];
        const assignedRoles = rawRoles.length > 0 ? Array.from(new Set(rawRoles)) : getUserRoles(member);
        member.approvalStatus = 'approved';
        member.active = true;
        member.roles = assignedRoles;
        member.role = assignedRoles[0];
      } else {
        member.approvalStatus = 'rejected';
        member.active = false;
        localDb.sessions = localDb.sessions.filter((s) => s.userId !== member.id);
      }

      for (const n of localDb.notifications) {
        if (n.siteId === siteId && n.relatedId === member.id && n.type === 'staff_join_request') {
          n.read = true;
        }
      }

      recordAuditLog({
        siteId,
        actor: user,
        action: approve ? 'STAFF_JOIN_APPROVED' : 'STAFF_JOIN_REJECTED',
        targetType: 'staff',
        targetId: member.id,
        summary: approve
          ? `Approved ${member.name} (${member.staffId}) with role(s): ${member.roles.join(' + ')}`
          : `Declined join request for ${member.name} (${member.staffId})`,
      });

      commitLocalDb();
      if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
        void callCloudApi(`/api/cloud/staff/${encodeURIComponent(targetId)}`, {
          method: 'PATCH',
          body: {
            approvalStatus: member.approvalStatus,
            active: member.active,
            roles: member.roles,
            role: member.role,
          },
        });
      }
      res.json({ staff: toPublicStaff(member) });
    }
  );

  app.patch(
    '/api/local/staff/:userId/roles',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const targetId = String(req.params.userId);
      const siteId = user.siteId;
      const member = localDb.staff.find((s) => s.id === targetId && s.siteId === siteId);
      if (!member) {
        res.status(404).json({ error: 'Staff member not found for this hospital.' });
        return;
      }

      const rawRoles = Array.isArray(req.body?.roles)
        ? (req.body.roles as unknown[]).filter((r): r is StaffRole => VALID_ROLES.includes(r as StaffRole))
        : [];
      const nextRoles = Array.from(new Set(rawRoles));
      if (nextRoles.length === 0) {
        res.status(400).json({ error: 'Select at least one valid role (Doctor, Receptionist, or Administrator).' });
        return;
      }

      if (targetId === user.id && !nextRoles.includes('Administrator')) {
        res.status(400).json({ error: 'Administrators cannot remove their own Administrator permission.' });
        return;
      }

      member.roles = nextRoles;
      member.role = nextRoles[0];

      recordAuditLog({
        siteId,
        actor: user,
        action: 'STAFF_ROLES_UPDATED',
        targetType: 'staff',
        targetId: member.id,
        summary: `Assigned role(s) [${nextRoles.join(' + ')}] to ${member.name} (${member.staffId})`,
      });

      commitLocalDb();
      if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
        void callCloudApi(`/api/cloud/staff/${encodeURIComponent(targetId)}`, {
          method: 'PATCH',
          body: { roles: member.roles, role: member.role },
        });
      }
      res.json({ staff: toPublicStaff(member) });
    }
  );

  app.patch(
    '/api/local/staff/:userId/status',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const targetId = String(req.params.userId);
      const siteId = req.currentUser!.siteId;
      if (targetId === req.currentUser!.id) {
        res.status(400).json({ error: 'Administrators cannot deactivate their own active account.' });
        return;
      }
      const member = localDb.staff.find((s) => s.id === targetId && s.siteId === siteId);
      if (!member) {
        res.status(404).json({ error: 'Staff member not found for this hospital.' });
        return;
      }
      member.active = Boolean(req.body?.active);
      if (!member.active) {
        localDb.sessions = localDb.sessions.filter((s) => s.userId !== member.id);
      }

      recordAuditLog({
        siteId,
        actor: req.currentUser!,
        action: member.active ? 'STAFF_REACTIVATED' : 'STAFF_DEACTIVATED',
        targetType: 'staff',
        targetId: member.id,
        summary: `${member.active ? 'Reactivated' : 'Deactivated'} ${member.name} (${member.staffId})`,
      });

      commitLocalDb();
      if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
        void callCloudApi(`/api/cloud/staff/${encodeURIComponent(targetId)}`, {
          method: 'PATCH',
          body: { active: member.active },
        });
      }
      res.json({ staff: toPublicStaff(member) });
    }
  );

  app.post(
    '/api/local/notifications/:id/read',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const siteId = req.currentUser!.siteId;
      const notif = localDb.notifications.find((n) => n.id === req.params.id && n.siteId === siteId);
      if (notif) {
        notif.read = true;
        commitLocalDb();
      }
      res.json({ ok: true });
    }
  );

  app.get('/api/local/custom-fields', requireLocalAvailable, requireAuth, (req: AuthenticatedRequest, res) => {
    const siteId = req.currentUser!.siteId;
    res.json({
      customFields: localDb.customFields.filter((f) => f.siteId === siteId),
    });
  });

  app.post(
    '/api/local/custom-fields',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const label = String(req.body?.label ?? '').trim();
      const type = req.body?.type as CustomFieldType;
      const stage = req.body?.stage as CustomFieldStage;
      const rawCategory = String(req.body?.category ?? '').trim() as CustomFieldCategory;
      const validCategories: CustomFieldCategory[] = [
        'demographics_id',
        'community_program',
        'triage_intake',
        'vitals_measurements',
        'specialty_clinical',
      ];
      const rawUnit = String(req.body?.unit ?? '').trim().slice(0, 24);
      const required = Boolean(req.body?.required);
      const rawOptions = Array.isArray(req.body?.options)
        ? (req.body.options as unknown[]).map((o) => String(o).trim()).filter(Boolean)
        : String(req.body?.options ?? '')
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean);

      if (label.length < 2) {
        res.status(400).json({ error: 'Field label must be at least 2 characters.' });
        return;
      }
      if (!['text', 'number', 'date', 'select', 'boolean'].includes(type)) {
        res.status(400).json({ error: 'Select a valid field type (Words, Numeric, Date, Dropdown, Yes/No).' });
        return;
      }
      if (!['patient_registration', 'appointment_checkin', 'consultation'].includes(stage)) {
        res.status(400).json({ error: 'Select where this field is collected.' });
        return;
      }
      if (type === 'select' && rawOptions.length < 2) {
        res.status(400).json({ error: 'Dropdown fields require at least 2 comma-separated options.' });
        return;
      }

      const category = validCategories.includes(rawCategory)
        ? rawCategory
        : inferCategoryFromStage(stage);
      const unit = rawUnit ? rawUnit : undefined;

      const key = slugifyFieldKey(label);
      const field: CustomFieldDefinition = {
        id: `cf-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        siteId,
        key,
        label,
        category,
        type,
        ...(unit ? { unit } : {}),
        stage,
        required,
        options: type === 'select' ? rawOptions : undefined,
        createdAt: new Date().toISOString(),
        createdBy: user.name,
      };

      localDb.customFields.push(field);

      recordAuditLog({
        siteId,
        actor: user,
        action: 'CUSTOM_FIELD_CREATED',
        targetType: 'custom_field',
        targetId: field.id,
        summary: `Added hospital field "${field.label}" (${field.type}${unit ? `, unit: ${unit}` : ''}) at ${field.stage}`,
      });

      commitLocalDb();
      if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
        void callCloudApi('/api/cloud/custom-fields', { method: 'POST', body: { customField: field } });
      }
      res.status(201).json({ customField: field });
    }
  );

  app.delete(
    '/api/local/custom-fields/:fieldId',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    (req: AuthenticatedRequest, res) => {
      const user = req.currentUser!;
      const siteId = user.siteId;
      const existing = localDb.customFields.find(
        (f) => f.id === req.params.fieldId && f.siteId === siteId
      );
      if (!existing) {
        res.status(404).json({ error: 'Custom field not found.' });
        return;
      }

      localDb.customFields = localDb.customFields.filter((f) => f.id !== existing.id);

      recordAuditLog({
        siteId,
        actor: user,
        action: 'CUSTOM_FIELD_REMOVED',
        targetType: 'custom_field',
        targetId: existing.id,
        summary: `Removed custom field definition "${existing.label}"`,
      });

      commitLocalDb();
      if (!demoState.simulateCloudOffline && CLOUD_SYNC_URL && CLOUD_SYNC_SECRET) {
        void callCloudApi(`/api/cloud/custom-fields/${encodeURIComponent(existing.id)}`, { method: 'DELETE' });
      }
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/local/invitations',
    requireLocalAvailable,
    requireAuth,
    requireRole(['Administrator']),
    async (req: AuthenticatedRequest, res) => {
      const cloudOnline = await probeCloudHealth(true);
      if (!cloudOnline) {
        res.status(503).json({
          error: 'Generating staff invitations requires cloud connectivity in version 1.',
        });
        return;
      }
      const role = req.body?.role === 'Doctor' ? 'Doctor' : req.body?.role === 'Receptionist' ? 'Receptionist' : null;
      if (!role) {
        res.status(400).json({ error: 'Invitation role must be Doctor or Receptionist.' });
        return;
      }
      const siteId = req.currentUser!.siteId;
      const site = localDb.hospitals.find((h) => h.siteId === siteId);
      const hospitalName = site?.hospitalName ?? req.currentUser!.hospitalName;
      const prefix = getSitePrefix(siteId);
      const code = generateUniqueInviteCode(prefix, role, localDb.invitations);
      const invite: InvitationCode = {
        code,
        role,
        hospitalName,
        siteId,
        createdBy: req.currentUser!.name,
        createdAt: new Date().toISOString(),
        usedByEmail: null,
        usedAt: null,
      };

      const cloudRes = await callCloudApi('/api/cloud/invitations', {
        method: 'POST',
        body: { invitation: invite },
      });
      if (!cloudRes.ok) {
        res.status(cloudRes.status).json({ error: cloudRes.error });
        return;
      }

      localDb.invitations.unshift(invite);

      recordAuditLog({
        siteId,
        actor: req.currentUser!,
        action: 'INVITATION_CREATED',
        targetType: 'staff',
        targetId: invite.code,
        summary: `Generated ${role} invitation code ${invite.code}`,
      });

      commitLocalDb();
      res.status(201).json({ invitation: invite });
    }
  );

  // Background synchronization worker inside the hospital local server
  setInterval(() => {
    void (async () => {
      if (demoState.simulateLocalOffline || demoState.simulateCloudOffline) return;
      const reachable = await probeCloudHealth();
      if (!reachable) return;

      const now = Date.now();
      const dueIds = localDb.syncQueue
        .filter((q) => {
          if (q.status === 'pending') return true;
          if (q.status === 'failed' && q.nextRetryAt) {
            return new Date(q.nextRetryAt).getTime() <= now;
          }
          return false;
        })
        .map((q) => q.id);

      if (dueIds.length > 0) {
        await runSyncBatch(dueIds);
      }
    })();
  }, 8000);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    let viteMiddleware: express.RequestHandler | null = null;
    const viteReady = createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    }).then((vite) => {
      viteMiddleware = vite.middlewares;
      return vite;
    });

    viteReady.catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
      process.exit(1);
    });

    app.use((req, res, next) => {
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      viteReady
        .then((vite) => {
          vite.middlewares(req, res, next);
        })
        .catch(next);
    });
  } else {
    const distPath = process.env.EDGESYNC_DIST_PATH
      ? path.resolve(process.env.EDGESYNC_DIST_PATH)
      : path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`EdgeSync India Hospital Server running at http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    server.close();
    closeLocalSqlite();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start EdgeSync India server:', err);
  process.exit(1);
});
