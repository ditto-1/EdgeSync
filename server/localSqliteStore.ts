import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AdminNotification,
  Appointment,
  AuditLogEntry,
  CustomFieldDefinition,
  DemoState,
  HospitalSettings,
  HospitalSite,
  InvitationCode,
  Patient,
  StaffUser,
  SyncQueueItem,
  Visit,
} from '../src/types.ts';

export interface StoredStaff extends StaffUser {
  passwordHash: string;
}

export interface StoredSession {
  token: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface StoredQueueItem extends SyncQueueItem {
  payload: Record<string, unknown>;
}

export interface LocalDatabase {
  settings: HospitalSettings;
  hospitals: HospitalSite[];
  staff: StoredStaff[];
  invitations: InvitationCode[];
  sessions: StoredSession[];
  patients: Patient[];
  visits: Visit[];
  appointments: Appointment[];
  customFields: CustomFieldDefinition[];
  notifications: AdminNotification[];
  auditLogs: AuditLogEntry[];
  syncQueue: StoredQueueItem[];
  lastSuccessfulSync: string | null;
  nextPatientSeq: number;
  nextVisitSeq: number;
  nextTokenSeqByDate: Record<string, number>;
}

const DEFAULT_SITE_ID = 'KTH-TN-04';

let sqliteDb: DatabaseSync | null = null;
let activeDbPath = '';

export function getLocalSqlitePath(): string {
  const configured = (process.env.LOCAL_SQLITE_PATH || '').trim();
  if (configured) {
    return path.resolve(process.cwd(), configured);
  }
  return path.resolve(process.cwd(), '.data', 'local-hospital.db');
}

function ensureParentDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function createSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS app_metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hospitals (
      site_id TEXT PRIMARY KEY,
      hospital_name TEXT NOT NULL,
      district_state TEXT NOT NULL,
      hospital_type TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff (
      id TEXT PRIMARY KEY,
      staff_id TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      roles TEXT NOT NULL,
      approval_status TEXT NOT NULL,
      hospital_name TEXT NOT NULL,
      site_id TEXT NOT NULL,
      active INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      password_hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invitations (
      code TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      hospital_name TEXT NOT NULL,
      site_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      used_by_email TEXT,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      name TEXT NOT NULL,
      date_of_birth TEXT,
      estimated_age INTEGER,
      age_display TEXT NOT NULL,
      sex TEXT NOT NULL,
      phone TEXT NOT NULL,
      village TEXT NOT NULL,
      emergency_contact TEXT NOT NULL,
      known_allergies TEXT NOT NULL,
      version INTEGER NOT NULL,
      sync_status TEXT NOT NULL,
      last_visit_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_name TEXT NOT NULL,
      updated_by_role TEXT NOT NULL,
      authorized_doctor_ids TEXT NOT NULL,
      custom_values TEXT NOT NULL,
      demographic_history TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      visit_date TEXT NOT NULL,
      presenting_complaint TEXT NOT NULL,
      vitals TEXT NOT NULL,
      assessment TEXT NOT NULL,
      treatment_notes TEXT NOT NULL,
      prescriptions TEXT NOT NULL,
      follow_up_date TEXT,
      status TEXT NOT NULL,
      finalized_at TEXT,
      recorded_by_id TEXT NOT NULL,
      recorded_by_name TEXT NOT NULL,
      recorded_by_role TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      version INTEGER NOT NULL,
      sync_status TEXT NOT NULL,
      appointment_id TEXT,
      custom_values TEXT NOT NULL,
      amendments TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      token_number TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      patient_age_display TEXT NOT NULL,
      patient_sex TEXT NOT NULL,
      doctor_id TEXT NOT NULL,
      doctor_name TEXT NOT NULL,
      appointment_date TEXT NOT NULL,
      slot_time TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      custom_values TEXT NOT NULL,
      booked_by_name TEXT NOT NULL,
      checked_in_at TEXT,
      consultation_started_at TEXT,
      completed_at TEXT,
      visit_id TEXT,
      sync_status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_fields (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      key TEXT NOT NULL,
      label TEXT NOT NULL,
      category TEXT,
      type TEXT NOT NULL,
      unit TEXT,
      stage TEXT NOT NULL,
      required INTEGER NOT NULL,
      options TEXT,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      related_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      read INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_roles TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      summary TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_queue (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      operation TEXT NOT NULL,
      summary TEXT NOT NULL,
      base_version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      recorded_by_name TEXT NOT NULL,
      recorded_by_role TEXT NOT NULL,
      status TEXT NOT NULL,
      retry_count INTEGER NOT NULL,
      last_attempt_at TEXT,
      next_retry_at TEXT,
      synced_at TEXT,
      error_message TEXT,
      conflict_data TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_local_patients_site ON patients (site_id);
    CREATE INDEX IF NOT EXISTS idx_local_visits_patient ON visits (patient_id);
    CREATE INDEX IF NOT EXISTS idx_local_appts_site_date ON appointments (site_id, appointment_date);
    CREATE INDEX IF NOT EXISTS idx_local_sync_queue_status ON sync_queue (site_id, status);
  `);
}

function getDb(): DatabaseSync {
  if (!sqliteDb) {
    throw new Error('SQLite local database has not been initialized.');
  }
  return sqliteDb;
}

export function saveLocalDbToSqlite(local: LocalDatabase): void {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const upsertMeta = db.prepare(
      `INSERT INTO app_metadata (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`
    );
    upsertMeta.run('settings', JSON.stringify(local.settings));
    upsertMeta.run(
      'counters',
      JSON.stringify({
        lastSuccessfulSync: local.lastSuccessfulSync,
        nextPatientSeq: local.nextPatientSeq,
        nextVisitSeq: local.nextVisitSeq,
        nextTokenSeqByDate: local.nextTokenSeqByDate,
      })
    );

    db.exec('DELETE FROM hospitals');
    const insertHospital = db.prepare(
      `INSERT OR REPLACE INTO hospitals (site_id, hospital_name, district_state, hospital_type, contact_phone, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const h of local.hospitals) {
      insertHospital.run(
        h.siteId,
        h.hospitalName,
        h.districtState,
        h.hospitalType,
        h.contactPhone,
        h.createdAt
      );
    }

    db.exec('DELETE FROM staff');
    const insertStaff = db.prepare(
      `INSERT OR REPLACE INTO staff (id, staff_id, name, email, role, roles, approval_status, hospital_name, site_id, active, created_at, password_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of local.staff) {
      insertStaff.run(
        s.id,
        s.staffId,
        s.name,
        s.email,
        s.role,
        JSON.stringify(s.roles || [s.role]),
        s.approvalStatus || 'approved',
        s.hospitalName,
        s.siteId,
        s.active ? 1 : 0,
        s.createdAt,
        s.passwordHash
      );
    }

    db.exec('DELETE FROM invitations');
    const insertInvite = db.prepare(
      `INSERT OR REPLACE INTO invitations (code, role, hospital_name, site_id, created_by, created_at, used_by_email, used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const inv of local.invitations) {
      insertInvite.run(
        inv.code,
        inv.role,
        inv.hospitalName,
        inv.siteId,
        inv.createdBy,
        inv.createdAt,
        inv.usedByEmail,
        inv.usedAt
      );
    }

    db.exec('DELETE FROM sessions');
    const insertSession = db.prepare(
      `INSERT OR REPLACE INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`
    );
    for (const sess of local.sessions) {
      insertSession.run(sess.token, sess.userId, sess.createdAt, sess.expiresAt);
    }

    db.exec('DELETE FROM patients');
    const insertPatient = db.prepare(
      `INSERT OR REPLACE INTO patients (
        id, site_id, name, date_of_birth, estimated_age, age_display, sex, phone, village,
        emergency_contact, known_allergies, version, sync_status, last_visit_date,
        created_at, updated_at, updated_by_name, updated_by_role,
        authorized_doctor_ids, custom_values, demographic_history
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const p of local.patients) {
      insertPatient.run(
        p.id,
        p.siteId || DEFAULT_SITE_ID,
        p.name,
        p.dateOfBirth,
        p.estimatedAge,
        p.ageDisplay,
        p.sex,
        p.phone,
        p.village,
        p.emergencyContact,
        p.knownAllergies,
        p.version,
        p.syncStatus,
        p.lastVisitDate,
        p.createdAt,
        p.updatedAt,
        p.updatedByName,
        p.updatedByRole,
        JSON.stringify(p.authorizedDoctorIds ?? []),
        JSON.stringify(p.customValues ?? {}),
        JSON.stringify(p.demographicHistory ?? [])
      );
    }

    db.exec('DELETE FROM visits');
    const insertVisit = db.prepare(
      `INSERT OR REPLACE INTO visits (
        id, site_id, patient_id, visit_date, presenting_complaint, vitals, assessment,
        treatment_notes, prescriptions, follow_up_date, status, finalized_at,
        recorded_by_id, recorded_by_name, recorded_by_role, recorded_at,
        version, sync_status, appointment_id, custom_values, amendments
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const v of local.visits) {
      insertVisit.run(
        v.id,
        v.siteId || DEFAULT_SITE_ID,
        v.patientId,
        v.visitDate,
        v.presentingComplaint,
        JSON.stringify(v.vitals),
        v.assessment,
        v.treatmentNotes,
        JSON.stringify(v.prescriptions ?? []),
        v.followUpDate,
        v.status || 'finalized',
        v.finalizedAt ?? null,
        v.recordedById,
        v.recordedByName,
        v.recordedByRole,
        v.recordedAt,
        v.version,
        v.syncStatus,
        v.appointmentId ?? null,
        JSON.stringify(v.customValues ?? {}),
        JSON.stringify(v.amendments ?? [])
      );
    }

    db.exec('DELETE FROM appointments');
    const insertAppt = db.prepare(
      `INSERT OR REPLACE INTO appointments (
        id, site_id, token_number, patient_id, patient_name, patient_age_display, patient_sex,
        doctor_id, doctor_name, appointment_date, slot_time, reason, status, custom_values,
        booked_by_name, checked_in_at, consultation_started_at, completed_at, visit_id, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const a of local.appointments) {
      insertAppt.run(
        a.id,
        a.siteId || DEFAULT_SITE_ID,
        a.tokenNumber,
        a.patientId,
        a.patientName,
        a.patientAgeDisplay,
        a.patientSex,
        a.doctorId,
        a.doctorName,
        a.appointmentDate,
        a.slotTime,
        a.reason,
        a.status,
        JSON.stringify(a.customValues ?? {}),
        a.bookedByName,
        a.checkedInAt,
        a.consultationStartedAt,
        a.completedAt,
        a.visitId,
        a.syncStatus
      );
    }

    db.exec('DELETE FROM custom_fields');
    const insertCf = db.prepare(
      `INSERT OR REPLACE INTO custom_fields (
        id, site_id, key, label, category, type, unit, stage, required, options, created_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const cf of local.customFields) {
      insertCf.run(
        cf.id,
        cf.siteId || DEFAULT_SITE_ID,
        cf.key,
        cf.label,
        cf.category ?? null,
        cf.type,
        cf.unit ?? null,
        cf.stage,
        cf.required ? 1 : 0,
        cf.options ? JSON.stringify(cf.options) : null,
        cf.createdAt,
        cf.createdBy
      );
    }

    db.exec('DELETE FROM notifications');
    const insertNotif = db.prepare(
      `INSERT OR REPLACE INTO notifications (id, site_id, type, title, message, related_id, created_at, read)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const n of local.notifications) {
      insertNotif.run(
        n.id,
        n.siteId,
        n.type,
        n.title,
        n.message,
        n.relatedId,
        n.createdAt,
        n.read ? 1 : 0
      );
    }

    db.exec('DELETE FROM audit_logs');
    const insertAudit = db.prepare(
      `INSERT OR REPLACE INTO audit_logs (
        id, site_id, timestamp, actor_id, actor_name, actor_roles, action, target_type, target_id, summary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const a of local.auditLogs) {
      insertAudit.run(
        a.id,
        a.siteId,
        a.timestamp,
        a.actorId,
        a.actorName,
        JSON.stringify(a.actorRoles ?? []),
        a.action,
        a.targetType,
        a.targetId,
        a.summary
      );
    }

    db.exec('DELETE FROM sync_queue');
    const insertQueue = db.prepare(
      `INSERT OR REPLACE INTO sync_queue (
        id, site_id, operation_id, entity_type, entity_id, patient_id, patient_name,
        operation, summary, base_version, payload, recorded_at, recorded_by_name,
        recorded_by_role, status, retry_count, last_attempt_at, next_retry_at,
        synced_at, error_message, conflict_data
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const q of local.syncQueue) {
      insertQueue.run(
        q.id,
        q.siteId || DEFAULT_SITE_ID,
        q.operationId,
        q.entityType,
        q.entityId,
        q.patientId,
        q.patientName,
        q.operation,
        q.summary,
        q.baseVersion,
        JSON.stringify(q.payload ?? {}),
        q.recordedAt,
        q.recordedByName,
        q.recordedByRole,
        q.status,
        q.retryCount,
        q.lastAttemptAt,
        q.nextRetryAt,
        q.syncedAt,
        q.errorMessage,
        q.conflictData ? JSON.stringify(q.conflictData) : null
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

export function saveDemoStateToSqlite(demo: DemoState): void {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO app_metadata (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`
    ).run('demo_state', JSON.stringify(demo));
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore
    }
    throw err;
  }
}

export function loadLocalDbFromSqlite(): { local: LocalDatabase; demo: DemoState } | null {
  const db = getDb();
  const hospRows = db.prepare('SELECT * FROM hospitals ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
  if (hospRows.length === 0) {
    return null;
  }

  const metaRows = db.prepare('SELECT key, value FROM app_metadata').all() as Array<{ key: string; value: string }>;
  const metaMap = new Map<string, unknown>();
  for (const row of metaRows) {
    metaMap.set(row.key, JSON.parse(row.value));
  }

  const hospitals: HospitalSite[] = hospRows.map((r) => ({
    siteId: String(r.site_id),
    hospitalName: String(r.hospital_name),
    districtState: String(r.district_state),
    hospitalType: String(r.hospital_type),
    contactPhone: String(r.contact_phone),
    createdAt: String(r.created_at),
  }));

  const staffRows = db.prepare('SELECT * FROM staff ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
  const staff: StoredStaff[] = staffRows.map((r) => ({
    id: String(r.id),
    staffId: String(r.staff_id),
    name: String(r.name),
    email: String(r.email),
    role: r.role as StoredStaff['role'],
    roles: JSON.parse(String(r.roles)),
    approvalStatus: r.approval_status as StoredStaff['approvalStatus'],
    hospitalName: String(r.hospital_name),
    siteId: String(r.site_id),
    active: Boolean(r.active),
    createdAt: String(r.created_at),
    passwordHash: String(r.password_hash),
  }));

  const inviteRows = db.prepare('SELECT * FROM invitations ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  const invitations: InvitationCode[] = inviteRows.map((r) => ({
    code: String(r.code),
    role: r.role as InvitationCode['role'],
    hospitalName: String(r.hospital_name),
    siteId: String(r.site_id),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    usedByEmail: r.used_by_email ? String(r.used_by_email) : null,
    usedAt: r.used_at ? String(r.used_at) : null,
  }));

  const sessionRows = db.prepare('SELECT * FROM sessions').all() as Array<Record<string, unknown>>;
  const sessions: StoredSession[] = sessionRows.map((r) => ({
    token: String(r.token),
    userId: String(r.user_id),
    createdAt: String(r.created_at),
    expiresAt: String(r.expires_at),
  }));

  const patientRows = db.prepare('SELECT * FROM patients ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
  const patients: Patient[] = patientRows.map((r) => ({
    id: String(r.id),
    siteId: String(r.site_id),
    name: String(r.name),
    dateOfBirth: r.date_of_birth ? String(r.date_of_birth) : null,
    estimatedAge: r.estimated_age !== null && r.estimated_age !== undefined ? Number(r.estimated_age) : null,
    ageDisplay: String(r.age_display),
    sex: r.sex as Patient['sex'],
    phone: String(r.phone),
    village: String(r.village),
    emergencyContact: String(r.emergency_contact),
    knownAllergies: String(r.known_allergies),
    version: Number(r.version),
    syncStatus: r.sync_status as Patient['syncStatus'],
    lastVisitDate: r.last_visit_date ? String(r.last_visit_date) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    updatedByName: String(r.updated_by_name),
    updatedByRole: r.updated_by_role as Patient['updatedByRole'],
    authorizedDoctorIds: JSON.parse(String(r.authorized_doctor_ids)),
    customValues: JSON.parse(String(r.custom_values)),
    demographicHistory: JSON.parse(String(r.demographic_history)),
  }));

  const visitRows = db.prepare('SELECT * FROM visits ORDER BY recorded_at DESC').all() as Array<Record<string, unknown>>;
  const visits: Visit[] = visitRows.map((r) => ({
    id: String(r.id),
    siteId: String(r.site_id),
    patientId: String(r.patient_id),
    visitDate: String(r.visit_date),
    presentingComplaint: String(r.presenting_complaint),
    vitals: JSON.parse(String(r.vitals)),
    assessment: String(r.assessment),
    treatmentNotes: String(r.treatment_notes),
    prescriptions: JSON.parse(String(r.prescriptions)),
    followUpDate: r.follow_up_date ? String(r.follow_up_date) : null,
    status: r.status as Visit['status'],
    finalizedAt: r.finalized_at ? String(r.finalized_at) : null,
    recordedById: String(r.recorded_by_id),
    recordedByName: String(r.recorded_by_name),
    recordedByRole: r.recorded_by_role as Visit['recordedByRole'],
    recordedAt: String(r.recorded_at),
    version: Number(r.version),
    syncStatus: r.sync_status as Visit['syncStatus'],
    appointmentId: r.appointment_id ? String(r.appointment_id) : null,
    customValues: JSON.parse(String(r.custom_values)),
    amendments: JSON.parse(String(r.amendments)),
  }));

  const apptRows = db.prepare('SELECT * FROM appointments ORDER BY appointment_date DESC, token_number ASC').all() as Array<Record<string, unknown>>;
  const appointments: Appointment[] = apptRows.map((r) => ({
    id: String(r.id),
    siteId: String(r.site_id),
    tokenNumber: String(r.token_number),
    patientId: String(r.patient_id),
    patientName: String(r.patient_name),
    patientAgeDisplay: String(r.patient_age_display),
    patientSex: r.patient_sex as Appointment['patientSex'],
    doctorId: String(r.doctor_id),
    doctorName: String(r.doctor_name),
    appointmentDate: String(r.appointment_date),
    slotTime: String(r.slot_time),
    reason: String(r.reason),
    status: r.status as Appointment['status'],
    customValues: JSON.parse(String(r.custom_values)),
    bookedByName: String(r.booked_by_name),
    checkedInAt: r.checked_in_at ? String(r.checked_in_at) : null,
    consultationStartedAt: r.consultation_started_at ? String(r.consultation_started_at) : null,
    completedAt: r.completed_at ? String(r.completed_at) : null,
    visitId: r.visit_id ? String(r.visit_id) : null,
    syncStatus: r.sync_status as Appointment['syncStatus'],
  }));

  const cfRows = db.prepare('SELECT * FROM custom_fields ORDER BY created_at ASC').all() as Array<Record<string, unknown>>;
  const customFields: CustomFieldDefinition[] = cfRows.map((r) => ({
    id: String(r.id),
    siteId: String(r.site_id),
    key: String(r.key),
    label: String(r.label),
    ...(r.category ? { category: r.category as CustomFieldDefinition['category'] } : {}),
    type: r.type as CustomFieldDefinition['type'],
    ...(r.unit ? { unit: String(r.unit) } : {}),
    stage: r.stage as CustomFieldDefinition['stage'],
    required: Boolean(r.required),
    ...(r.options ? { options: JSON.parse(String(r.options)) } : {}),
    createdAt: String(r.created_at),
    createdBy: String(r.created_by),
  }));

  const notifRows = db.prepare('SELECT * FROM notifications ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  const notifications: AdminNotification[] = notifRows.map((r) => ({
    id: String(r.id),
    siteId: String(r.site_id),
    type: r.type as AdminNotification['type'],
    title: String(r.title),
    message: String(r.message),
    relatedId: String(r.related_id),
    createdAt: String(r.created_at),
    read: Boolean(r.read),
  }));

  const auditRows = db.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC').all() as Array<Record<string, unknown>>;
  const auditLogs: AuditLogEntry[] = auditRows.map((r) => ({
    id: String(r.id),
    siteId: String(r.site_id),
    timestamp: String(r.timestamp),
    actorId: String(r.actor_id),
    actorName: String(r.actor_name),
    actorRoles: JSON.parse(String(r.actor_roles)),
    action: String(r.action),
    targetType: r.target_type as AuditLogEntry['targetType'],
    targetId: String(r.target_id),
    summary: String(r.summary),
  }));

  const queueRows = db.prepare('SELECT * FROM sync_queue ORDER BY recorded_at DESC').all() as Array<Record<string, unknown>>;
  const syncQueue: StoredQueueItem[] = queueRows.map((r) => ({
    id: String(r.id),
    siteId: String(r.site_id),
    operationId: String(r.operation_id),
    entityType: r.entity_type as StoredQueueItem['entityType'],
    entityId: String(r.entity_id),
    patientId: String(r.patient_id),
    patientName: String(r.patient_name),
    operation: r.operation as StoredQueueItem['operation'],
    summary: String(r.summary),
    baseVersion: Number(r.base_version),
    payload: JSON.parse(String(r.payload)),
    recordedAt: String(r.recorded_at),
    recordedByName: String(r.recorded_by_name),
    recordedByRole: r.recorded_by_role as StoredQueueItem['recordedByRole'],
    status: r.status as StoredQueueItem['status'],
    retryCount: Number(r.retry_count),
    lastAttemptAt: r.last_attempt_at ? String(r.last_attempt_at) : null,
    nextRetryAt: r.next_retry_at ? String(r.next_retry_at) : null,
    syncedAt: r.synced_at ? String(r.synced_at) : null,
    errorMessage: r.error_message ? String(r.error_message) : null,
    conflictData: r.conflict_data ? JSON.parse(String(r.conflict_data)) : null,
  }));

  const settings = (metaMap.get('settings') as HospitalSettings) ?? {
    hospitalName: hospitals[0].hospitalName,
    siteId: hospitals[0].siteId,
    districtState: hospitals[0].districtState,
    localServerUrl: '/api/local',
    cloudEndpointUrl: '/api/cloud',
    autoSyncIntervalSec: 12,
  };

  const counters = (metaMap.get('counters') as {
    lastSuccessfulSync?: string | null;
    nextPatientSeq?: number;
    nextVisitSeq?: number;
    nextTokenSeqByDate?: Record<string, number>;
  }) ?? {};

  const demo: DemoState = (metaMap.get('demo_state') as DemoState) ?? {
    simulateCloudOffline: false,
    simulateLocalOffline: false,
    failNextSync: false,
  };

  return {
    local: {
      settings,
      hospitals,
      staff,
      invitations,
      sessions,
      patients,
      visits,
      appointments,
      customFields,
      notifications,
      auditLogs,
      syncQueue,
      lastSuccessfulSync: counters.lastSuccessfulSync ?? null,
      nextPatientSeq: Number(counters.nextPatientSeq ?? 111),
      nextVisitSeq: Number(counters.nextVisitSeq ?? 11),
      nextTokenSeqByDate: counters.nextTokenSeqByDate ?? {},
    },
    demo,
  };
}

export function initLocalSqlite(options: {
  legacyLocalJsonPath: string;
  legacyDemoJsonPath: string;
  createSeed: () => { local: LocalDatabase; demo: DemoState };
  migrateLocal: (local: LocalDatabase) => LocalDatabase;
}): { local: LocalDatabase; demo: DemoState; dbPath: string } {
  const dbPath = getLocalSqlitePath();
  ensureParentDir(dbPath);
  activeDbPath = dbPath;

  sqliteDb = new DatabaseSync(dbPath);
  createSchema(sqliteDb);

  const existing = loadLocalDbFromSqlite();
  if (existing) {
    return {
      local: options.migrateLocal(existing.local),
      demo: existing.demo,
      dbPath,
    };
  }

  let initialLocal: LocalDatabase | null = null;
  let initialDemo: DemoState | null = null;

  if (fs.existsSync(options.legacyLocalJsonPath)) {
    try {
      const parsedLocal = JSON.parse(fs.readFileSync(options.legacyLocalJsonPath, 'utf-8')) as LocalDatabase;
      if (parsedLocal && Array.isArray(parsedLocal.hospitals) && parsedLocal.hospitals.length > 0) {
        initialLocal = options.migrateLocal(parsedLocal);
      }
    } catch {
      initialLocal = null;
    }
  }

  if (fs.existsSync(options.legacyDemoJsonPath)) {
    try {
      initialDemo = JSON.parse(fs.readFileSync(options.legacyDemoJsonPath, 'utf-8')) as DemoState;
    } catch {
      initialDemo = null;
    }
  }

  if (!initialLocal || !initialDemo) {
    const seeded = options.createSeed();
    initialLocal = initialLocal ?? seeded.local;
    initialDemo = initialDemo ?? seeded.demo;
  }

  saveLocalDbToSqlite(initialLocal);
  saveDemoStateToSqlite(initialDemo);

  return {
    local: initialLocal,
    demo: initialDemo,
    dbPath,
  };
}

export function getActiveSqlitePath(): string {
  return activeDbPath;
}

export function closeLocalSqlite(): void {
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
}
