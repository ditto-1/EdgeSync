import fs from 'node:fs';
import pg from 'pg';
import type {
  Appointment,
  ConflictDetails,
  ConflictSnapshot,
  CustomFieldDefinition,
  HospitalSite,
  InvitationCode,
  Patient,
  StaffRole,
  StaffUser,
  Visit,
} from '../src/types.ts';
import type { StoredQueueItem, StoredStaff } from './localSqliteStore.ts';

const { Pool } = pg;

export interface StoredPasswordReset {
  email: string;
  code: string;
  expiresAt: string;
}

export interface CloudSeedData {
  hospitals: HospitalSite[];
  patients: Patient[];
  visits: Visit[];
  appointments: Appointment[];
  customFields: CustomFieldDefinition[];
  processedOperationIds: string[];
  invitations: InvitationCode[];
  staff: StoredStaff[];
  passwordResets: StoredPasswordReset[];
}

export interface CloudSyncResultItem {
  queueId: string;
  operationId: string;
  status: 'applied' | 'deduplicated' | 'conflict' | 'failed';
  errorMessage?: string;
  conflictData?: ConflictDetails;
}

const DEFAULT_SITE_ID = 'KTH-TN-04';

let pool: pg.Pool | null = null;

function getPool(): pg.Pool {
  if (!pool) {
    throw new Error('Cloud PostgreSQL pool is not initialized.');
  }
  return pool;
}

export async function initCloudPostgres(options: {
  legacyCloudJsonPath: string;
  createSeedCloud: () => CloudSeedData;
}): Promise<void> {
  const connectionString = (process.env.DATABASE_URL || '').trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required for the Cloud Express Service.');
  }

  const nextPool = new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });

  nextPool.on('error', (err) => {
    console.error('Unexpected Cloud PostgreSQL pool error:', err.message);
  });

  await nextPool.query('SELECT 1');
  pool = nextPool;

  await migrateOrCreateCloudSchema(nextPool, options);
}

export async function checkCloudDbHealth(): Promise<void> {
  const db = getPool();
  await db.query('SELECT 1');
}

export async function closeCloudPostgres(): Promise<void> {
  if (pool) {
    const closing = pool;
    pool = null;
    await closing.end();
  }
}

async function createCleanCloudTables(client: pg.PoolClient | pg.Pool): Promise<void> {
  await client.query(`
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
      roles JSONB NOT NULL,
      approval_status TEXT NOT NULL,
      hospital_name TEXT NOT NULL,
      site_id TEXT NOT NULL,
      active BOOLEAN NOT NULL,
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
      authorized_doctor_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
      demographic_history JSONB NOT NULL DEFAULT '[]'::jsonb
    );

    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      site_id TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      visit_date TEXT NOT NULL,
      presenting_complaint TEXT NOT NULL,
      vitals JSONB NOT NULL,
      assessment TEXT NOT NULL,
      treatment_notes TEXT NOT NULL,
      prescriptions JSONB NOT NULL DEFAULT '[]'::jsonb,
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
      custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
      amendments JSONB NOT NULL DEFAULT '[]'::jsonb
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
      custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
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
      required BOOLEAN NOT NULL,
      options JSONB,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS processed_operations (
      operation_id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      site_id TEXT NOT NULL,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      email TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cloud_patients_site ON patients (site_id);
    CREATE INDEX IF NOT EXISTS idx_cloud_visits_patient ON visits (patient_id);
    CREATE INDEX IF NOT EXISTS idx_cloud_appts_site_date ON appointments (site_id, appointment_date);
  `);
}

async function migrateOrCreateCloudSchema(
  db: pg.Pool,
  options: {
    legacyCloudJsonPath: string;
    createSeedCloud: () => CloudSeedData;
  }
): Promise<void> {
  const scopeColRes = await db.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'hospitals' AND column_name = 'scope'`
  );

  if (scopeColRes.rowCount && scopeColRes.rowCount > 0) {
    console.log('Migrating Neon database from dual-scope layout to dedicated cloud schema (preserving existing cloud data)...');
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      const [hospRes, staffRes, invRes, patRes, visRes, apptRes, cfRes, metaRes, resetRes] =
        await Promise.all([
          client.query(`SELECT * FROM hospitals WHERE scope = 'cloud'`),
          client.query(`SELECT * FROM staff WHERE scope = 'cloud'`),
          client.query(`SELECT * FROM invitations WHERE scope = 'cloud'`),
          client.query(`SELECT * FROM patients WHERE scope = 'cloud'`),
          client.query(`SELECT * FROM visits WHERE scope = 'cloud'`),
          client.query(`SELECT * FROM appointments WHERE scope = 'cloud'`),
          client.query(`SELECT * FROM custom_fields WHERE scope = 'cloud'`),
          client.query(`SELECT value FROM app_metadata WHERE key = 'cloud_processed_operation_ids'`),
          client.query(`SELECT * FROM password_resets`),
        ]);

      const processedIds = Array.isArray(metaRes.rows[0]?.value)
        ? (metaRes.rows[0].value as string[])
        : [];

      await client.query(`
        DROP TABLE IF EXISTS
          sync_queue,
          audit_logs,
          notifications,
          sessions,
          app_metadata,
          custom_fields,
          appointments,
          visits,
          patients,
          invitations,
          staff,
          hospitals,
          password_resets
        CASCADE
      `);

      await createCleanCloudTables(client);

      const preserved: CloudSeedData = {
        hospitals: hospRes.rows.map((r) => ({
          siteId: r.site_id,
          hospitalName: r.hospital_name,
          districtState: r.district_state,
          hospitalType: r.hospital_type,
          contactPhone: r.contact_phone,
          createdAt: r.created_at,
        })),
        staff: staffRes.rows.map((r) => ({
          id: r.id,
          staffId: r.staff_id,
          name: r.name,
          email: r.email,
          role: r.role,
          roles: r.roles,
          approvalStatus: r.approval_status,
          hospitalName: r.hospital_name,
          siteId: r.site_id,
          active: Boolean(r.active),
          createdAt: r.created_at,
          passwordHash: r.password_hash,
        })),
        invitations: invRes.rows.map((r) => ({
          code: r.code,
          role: r.role,
          hospitalName: r.hospital_name,
          siteId: r.site_id,
          createdBy: r.created_by,
          createdAt: r.created_at,
          usedByEmail: r.used_by_email,
          usedAt: r.used_at,
        })),
        patients: patRes.rows.map((r) => ({
          id: r.id,
          siteId: r.site_id,
          name: r.name,
          dateOfBirth: r.date_of_birth,
          estimatedAge: r.estimated_age,
          ageDisplay: r.age_display,
          sex: r.sex,
          phone: r.phone,
          village: r.village,
          emergencyContact: r.emergency_contact,
          knownAllergies: r.known_allergies,
          version: Number(r.version),
          syncStatus: 'synced',
          lastVisitDate: r.last_visit_date,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          updatedByName: r.updated_by_name,
          updatedByRole: r.updated_by_role,
          authorizedDoctorIds: r.authorized_doctor_ids ?? [],
          customValues: r.custom_values ?? {},
          demographicHistory: r.demographic_history ?? [],
        })),
        visits: visRes.rows.map((r) => ({
          id: r.id,
          siteId: r.site_id,
          patientId: r.patient_id,
          visitDate: r.visit_date,
          presentingComplaint: r.presenting_complaint,
          vitals: r.vitals,
          assessment: r.assessment,
          treatmentNotes: r.treatment_notes,
          prescriptions: r.prescriptions ?? [],
          followUpDate: r.follow_up_date,
          status: r.status,
          finalizedAt: r.finalized_at,
          recordedById: r.recorded_by_id,
          recordedByName: r.recorded_by_name,
          recordedByRole: r.recorded_by_role,
          recordedAt: r.recorded_at,
          version: Number(r.version),
          syncStatus: 'synced',
          appointmentId: r.appointment_id,
          customValues: r.custom_values ?? {},
          amendments: r.amendments ?? [],
        })),
        appointments: apptRes.rows.map((r) => ({
          id: r.id,
          siteId: r.site_id,
          tokenNumber: r.token_number,
          patientId: r.patient_id,
          patientName: r.patient_name,
          patientAgeDisplay: r.patient_age_display,
          patientSex: r.patient_sex,
          doctorId: r.doctor_id,
          doctorName: r.doctor_name,
          appointmentDate: r.appointment_date,
          slotTime: r.slot_time,
          reason: r.reason,
          status: r.status,
          customValues: r.custom_values ?? {},
          bookedByName: r.booked_by_name,
          checkedInAt: r.checked_in_at,
          consultationStartedAt: r.consultation_started_at,
          completedAt: r.completed_at,
          visitId: r.visit_id,
          syncStatus: 'synced',
        })),
        customFields: cfRes.rows.map((r) => ({
          id: r.id,
          siteId: r.site_id,
          key: r.key,
          label: r.label,
          ...(r.category ? { category: r.category } : {}),
          type: r.type,
          ...(r.unit ? { unit: r.unit } : {}),
          stage: r.stage,
          required: Boolean(r.required),
          ...(r.options ? { options: r.options } : {}),
          createdAt: r.created_at,
          createdBy: r.created_by,
        })),
        processedOperationIds: processedIds,
        passwordResets: resetRes.rows.map((r) => ({
          email: r.email,
          code: r.code,
          expiresAt: r.expires_at,
        })),
      };

      await insertCloudSeedInTx(client, preserved);
      await client.query('COMMIT');
      console.log('Migration to dedicated cloud PostgreSQL schema complete.');
      return;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  await createCleanCloudTables(db);

  const countRes = await db.query('SELECT COUNT(*)::int AS cnt FROM hospitals');
  if ((countRes.rows[0]?.cnt ?? 0) > 0) {
    return;
  }

  let initialCloud: CloudSeedData | null = null;
  if (fs.existsSync(options.legacyCloudJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(options.legacyCloudJsonPath, 'utf-8')) as CloudSeedData;
      if (parsed && Array.isArray(parsed.hospitals) && parsed.hospitals.length > 0) {
        initialCloud = parsed;
      }
    } catch {
      initialCloud = null;
    }
  }

  if (!initialCloud) {
    initialCloud = options.createSeedCloud();
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await insertCloudSeedInTx(client, initialCloud);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function insertCloudSeedInTx(client: pg.PoolClient, data: CloudSeedData): Promise<void> {
  for (const h of data.hospitals) {
    await client.query(
      `INSERT INTO hospitals (site_id, hospital_name, district_state, hospital_type, contact_phone, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (site_id) DO NOTHING`,
      [h.siteId, h.hospitalName, h.districtState, h.hospitalType, h.contactPhone, h.createdAt]
    );
  }

  for (const s of data.staff) {
    await client.query(
      `INSERT INTO staff (id, staff_id, name, email, role, roles, approval_status, hospital_name, site_id, active, created_at, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO NOTHING`,
      [
        s.id,
        s.staffId,
        s.name,
        s.email,
        s.role,
        JSON.stringify(s.roles || [s.role]),
        s.approvalStatus || 'approved',
        s.hospitalName,
        s.siteId,
        Boolean(s.active),
        s.createdAt,
        s.passwordHash,
      ]
    );
  }

  for (const inv of data.invitations) {
    await client.query(
      `INSERT INTO invitations (code, role, hospital_name, site_id, created_by, created_at, used_by_email, used_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (code) DO NOTHING`,
      [
        inv.code,
        inv.role,
        inv.hospitalName,
        inv.siteId,
        inv.createdBy,
        inv.createdAt,
        inv.usedByEmail,
        inv.usedAt,
      ]
    );
  }

  for (const p of data.patients) {
    await upsertPatientInTx(client, { ...p, syncStatus: 'synced' });
  }

  for (const v of data.visits) {
    await upsertVisitInTx(client, { ...v, syncStatus: 'synced' });
  }

  for (const a of data.appointments) {
    await upsertAppointmentInTx(client, { ...a, syncStatus: 'synced' });
  }

  for (const cf of data.customFields) {
    await upsertCustomFieldInTx(client, cf);
  }

  for (const opId of data.processedOperationIds) {
    await client.query(
      `INSERT INTO processed_operations (operation_id, entity_type, entity_id, site_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (operation_id) DO NOTHING`,
      [opId, 'seed', opId, DEFAULT_SITE_ID]
    );
  }

  for (const r of data.passwordResets) {
    await client.query(
      `INSERT INTO password_resets (email, code, expires_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET code = EXCLUDED.code, expires_at = EXCLUDED.expires_at`,
      [r.email, r.code, r.expiresAt]
    );
  }
}

function rowToPatient(r: Record<string, unknown>): Patient {
  return {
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
    authorizedDoctorIds: (r.authorized_doctor_ids as string[]) ?? [],
    customValues: (r.custom_values as Record<string, string>) ?? {},
    demographicHistory: (r.demographic_history as Patient['demographicHistory']) ?? [],
  };
}

async function upsertPatientInTx(client: pg.PoolClient, p: Patient): Promise<void> {
  await client.query(
    `INSERT INTO patients (
      id, site_id, name, date_of_birth, estimated_age, age_display, sex, phone, village,
      emergency_contact, known_allergies, version, sync_status, last_visit_date,
      created_at, updated_at, updated_by_name, updated_by_role,
      authorized_doctor_ids, custom_values, demographic_history
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9,
      $10, $11, $12, $13, $14,
      $15, $16, $17, $18,
      $19::jsonb, $20::jsonb, $21::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      site_id = EXCLUDED.site_id,
      name = EXCLUDED.name,
      date_of_birth = EXCLUDED.date_of_birth,
      estimated_age = EXCLUDED.estimated_age,
      age_display = EXCLUDED.age_display,
      sex = EXCLUDED.sex,
      phone = EXCLUDED.phone,
      village = EXCLUDED.village,
      emergency_contact = EXCLUDED.emergency_contact,
      known_allergies = EXCLUDED.known_allergies,
      version = EXCLUDED.version,
      sync_status = EXCLUDED.sync_status,
      last_visit_date = COALESCE(EXCLUDED.last_visit_date, patients.last_visit_date),
      updated_at = EXCLUDED.updated_at,
      updated_by_name = EXCLUDED.updated_by_name,
      updated_by_role = EXCLUDED.updated_by_role,
      authorized_doctor_ids = EXCLUDED.authorized_doctor_ids,
      custom_values = EXCLUDED.custom_values,
      demographic_history = EXCLUDED.demographic_history`,
    [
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
      JSON.stringify(p.demographicHistory ?? []),
    ]
  );
}

async function upsertVisitInTx(client: pg.PoolClient, v: Visit): Promise<void> {
  await client.query(
    `INSERT INTO visits (
      id, site_id, patient_id, visit_date, presenting_complaint, vitals, assessment,
      treatment_notes, prescriptions, follow_up_date, status, finalized_at,
      recorded_by_id, recorded_by_name, recorded_by_role, recorded_at,
      version, sync_status, appointment_id, custom_values, amendments
    ) VALUES (
      $1, $2, $3, $4, $5, $6::jsonb, $7,
      $8, $9::jsonb, $10, $11, $12,
      $13, $14, $15, $16,
      $17, $18, $19, $20::jsonb, $21::jsonb
    )
    ON CONFLICT (id) DO UPDATE SET
      visit_date = EXCLUDED.visit_date,
      presenting_complaint = EXCLUDED.presenting_complaint,
      vitals = EXCLUDED.vitals,
      assessment = EXCLUDED.assessment,
      treatment_notes = EXCLUDED.treatment_notes,
      prescriptions = EXCLUDED.prescriptions,
      follow_up_date = EXCLUDED.follow_up_date,
      status = EXCLUDED.status,
      finalized_at = EXCLUDED.finalized_at,
      recorded_at = EXCLUDED.recorded_at,
      version = EXCLUDED.version,
      sync_status = EXCLUDED.sync_status,
      appointment_id = EXCLUDED.appointment_id,
      custom_values = EXCLUDED.custom_values,
      amendments = EXCLUDED.amendments`,
    [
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
      JSON.stringify(v.amendments ?? []),
    ]
  );
}

async function upsertAppointmentInTx(client: pg.PoolClient, a: Appointment): Promise<void> {
  await client.query(
    `INSERT INTO appointments (
      id, site_id, token_number, patient_id, patient_name, patient_age_display, patient_sex,
      doctor_id, doctor_name, appointment_date, slot_time, reason, status, custom_values,
      booked_by_name, checked_in_at, consultation_started_at, completed_at, visit_id, sync_status
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11, $12, $13, $14::jsonb,
      $15, $16, $17, $18, $19, $20
    )
    ON CONFLICT (id) DO UPDATE SET
      token_number = EXCLUDED.token_number,
      doctor_id = EXCLUDED.doctor_id,
      doctor_name = EXCLUDED.doctor_name,
      appointment_date = EXCLUDED.appointment_date,
      slot_time = EXCLUDED.slot_time,
      reason = EXCLUDED.reason,
      status = EXCLUDED.status,
      custom_values = EXCLUDED.custom_values,
      checked_in_at = EXCLUDED.checked_in_at,
      consultation_started_at = EXCLUDED.consultation_started_at,
      completed_at = EXCLUDED.completed_at,
      visit_id = EXCLUDED.visit_id,
      sync_status = EXCLUDED.sync_status`,
    [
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
      a.syncStatus,
    ]
  );
}

async function upsertCustomFieldInTx(client: pg.PoolClient, cf: CustomFieldDefinition): Promise<void> {
  await client.query(
    `INSERT INTO custom_fields (
      id, site_id, key, label, category, type, unit, stage, required, options, created_at, created_by
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)
    ON CONFLICT (id) DO UPDATE SET
      label = EXCLUDED.label,
      category = EXCLUDED.category,
      unit = EXCLUDED.unit,
      required = EXCLUDED.required,
      options = EXCLUDED.options`,
    [
      cf.id,
      cf.siteId || DEFAULT_SITE_ID,
      cf.key,
      cf.label,
      cf.category ?? null,
      cf.type,
      cf.unit ?? null,
      cf.stage,
      Boolean(cf.required),
      cf.options ? JSON.stringify(cf.options) : null,
      cf.createdAt,
      cf.createdBy,
    ]
  );
}

function computeDiffFields(localSnap: ConflictSnapshot, cloudSnap: ConflictSnapshot): string[] {
  const keys = new Set([...Object.keys(localSnap), ...Object.keys(cloudSnap)]);
  const changed: string[] = [];
  for (const key of keys) {
    const lv = (localSnap as Record<string, unknown>)[key] ?? '';
    const cv = (cloudSnap as Record<string, unknown>)[key] ?? '';
    if (String(lv) !== String(cv)) {
      changed.push(key);
    }
  }
  return changed;
}

export async function applyCloudSyncItem(item: StoredQueueItem): Promise<CloudSyncResultItem> {
  const db = getPool();
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const dedupRes = await client.query(
      'SELECT 1 FROM processed_operations WHERE operation_id = $1',
      [item.operationId]
    );
    if (dedupRes.rowCount && dedupRes.rowCount > 0) {
      await client.query('ROLLBACK');
      return {
        queueId: item.id,
        operationId: item.operationId,
        status: 'deduplicated',
      };
    }

    if (item.entityType === 'patient') {
      const incoming = item.payload as unknown as Patient;
      const existingRes = await client.query(
        'SELECT * FROM patients WHERE id = $1 FOR UPDATE',
        [incoming.id]
      );

      if (!existingRes.rowCount || existingRes.rowCount === 0) {
        await upsertPatientInTx(client, { ...incoming, syncStatus: 'synced' });
        await client.query(
          `INSERT INTO processed_operations (operation_id, entity_type, entity_id, site_id)
           VALUES ($1, $2, $3, $4)`,
          [item.operationId, item.entityType, item.entityId, item.siteId || DEFAULT_SITE_ID]
        );
        await client.query('COMMIT');
        return { queueId: item.id, operationId: item.operationId, status: 'applied' };
      }

      const cloudPatient = rowToPatient(existingRes.rows[0]);
      if (cloudPatient.version !== item.baseVersion) {
        const localSnapshot: ConflictSnapshot = {
          name: incoming.name,
          phone: incoming.phone,
          village: incoming.village,
          emergencyContact: incoming.emergencyContact,
          knownAllergies: incoming.knownAllergies,
        };
        const cloudSnapshot: ConflictSnapshot = {
          name: cloudPatient.name,
          phone: cloudPatient.phone,
          village: cloudPatient.village,
          emergencyContact: cloudPatient.emergencyContact,
          knownAllergies: cloudPatient.knownAllergies,
        };
        const conflictData: ConflictDetails = {
          entityType: 'patient',
          entityId: incoming.id,
          patientId: incoming.id,
          localVersion: incoming.version,
          localAuthor: `${item.recordedByName} (${item.recordedByRole})`,
          localTimestamp: item.recordedAt,
          localSnapshot,
          cloudVersion: cloudPatient.version,
          cloudAuthor: `${cloudPatient.updatedByName} (${cloudPatient.updatedByRole})`,
          cloudTimestamp: cloudPatient.updatedAt,
          cloudSnapshot,
          changedFields: computeDiffFields(localSnapshot, cloudSnapshot),
        };
        await client.query('ROLLBACK');
        return {
          queueId: item.id,
          operationId: item.operationId,
          status: 'conflict',
          errorMessage: `Version conflict: local edit based on v${item.baseVersion}, cloud is at v${cloudPatient.version}.`,
          conflictData,
        };
      }

      await upsertPatientInTx(client, { ...incoming, syncStatus: 'synced' });
      await client.query(
        `INSERT INTO processed_operations (operation_id, entity_type, entity_id, site_id)
         VALUES ($1, $2, $3, $4)`,
        [item.operationId, item.entityType, item.entityId, item.siteId || DEFAULT_SITE_ID]
      );
      await client.query('COMMIT');
      return { queueId: item.id, operationId: item.operationId, status: 'applied' };
    }

    // Visit operation
    const incomingVisit = item.payload as unknown as Visit;
    await upsertVisitInTx(client, { ...incomingVisit, syncStatus: 'synced' });
    await client.query(
      `UPDATE patients
       SET last_visit_date = CASE
         WHEN last_visit_date IS NULL OR $2 > last_visit_date THEN $2
         ELSE last_visit_date
       END
       WHERE id = $1`,
      [incomingVisit.patientId, incomingVisit.visitDate]
    );
    await client.query(
      `INSERT INTO processed_operations (operation_id, entity_type, entity_id, site_id)
       VALUES ($1, $2, $3, $4)`,
      [item.operationId, item.entityType, item.entityId, item.siteId || DEFAULT_SITE_ID]
    );
    await client.query('COMMIT');
    return { queueId: item.id, operationId: item.operationId, status: 'applied' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return {
      queueId: item.id,
      operationId: item.operationId,
      status: 'failed',
      errorMessage: err instanceof Error ? err.message : 'Cloud database transaction failed.',
    };
  } finally {
    client.release();
  }
}

export async function getCloudCounts(): Promise<{ patientCount: number; visitCount: number }> {
  const db = getPool();
  const [pRes, vRes] = await Promise.all([
    db.query('SELECT COUNT(*)::int AS cnt FROM patients'),
    db.query('SELECT COUNT(*)::int AS cnt FROM visits'),
  ]);
  return {
    patientCount: Number(pRes.rows[0]?.cnt ?? 0),
    visitCount: Number(vRes.rows[0]?.cnt ?? 0),
  };
}

export async function simulateCloudConflictOnPatient(patientId: string): Promise<boolean> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query('SELECT * FROM patients WHERE id = $1 FOR UPDATE', [patientId]);
    if (!res.rowCount || res.rowCount === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    const existing = rowToPatient(res.rows[0]);
    const cloudTime = new Date(Date.now() - 180000).toISOString();
    const updatedAllergies = existing.knownAllergies
      ? `${existing.knownAllergies}; Cephalosporins (noted at District Hub)`
      : 'Cephalosporins (noted at District Hub)';

    await client.query(
      `UPDATE patients
       SET version = $2,
           known_allergies = $3,
           emergency_contact = $4,
           updated_at = $5,
           updated_by_name = $6,
           updated_by_role = $7
       WHERE id = $1`,
      [
        patientId,
        existing.version + 1,
        updatedAllergies,
        'Senthil Narayanan (Son) · 9840123419 · District Referral Card #442',
        cloudTime,
        'Dr. Kavita Rao',
        'Doctor',
      ]
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function resolveCloudConflictForPatient(params: {
  patientId: string;
  operationId: string;
  resolution: 'keep_local' | 'keep_cloud' | 'merge';
  localPatient: Patient;
  mergedFields?: Partial<ConflictSnapshot>;
  actorName: string;
}): Promise<Patient | null> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query('SELECT * FROM patients WHERE id = $1 FOR UPDATE', [params.patientId]);
    if (!res.rowCount || res.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const cloudPat = rowToPatient(res.rows[0]);
    const nowIso = new Date().toISOString();
    const nextVersion = Math.max(params.localPatient.version, cloudPat.version) + 1;

    let resolved: Patient;
    if (params.resolution === 'keep_cloud') {
      resolved = {
        ...cloudPat,
        version: nextVersion,
        syncStatus: 'synced',
        updatedAt: nowIso,
        updatedByName: params.actorName,
        updatedByRole: 'Doctor',
      };
    } else if (params.resolution === 'keep_local') {
      resolved = {
        ...params.localPatient,
        version: nextVersion,
        syncStatus: 'synced',
        updatedAt: nowIso,
        updatedByName: params.actorName,
        updatedByRole: 'Doctor',
      };
    } else {
      const m = params.mergedFields ?? {};
      resolved = {
        ...params.localPatient,
        name: String(m.name ?? params.localPatient.name).trim() || params.localPatient.name,
        phone: String(m.phone ?? params.localPatient.phone).trim() || params.localPatient.phone,
        village: String(m.village ?? params.localPatient.village).trim() || params.localPatient.village,
        emergencyContact: String(m.emergencyContact ?? params.localPatient.emergencyContact).trim(),
        knownAllergies: String(m.knownAllergies ?? params.localPatient.knownAllergies).trim(),
        version: nextVersion,
        syncStatus: 'synced',
        updatedAt: nowIso,
        updatedByName: params.actorName,
        updatedByRole: 'Doctor',
      };
    }

    await upsertPatientInTx(client, resolved);
    await client.query(
      `INSERT INTO processed_operations (operation_id, entity_type, entity_id, site_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (operation_id) DO NOTHING`,
      [params.operationId, 'patient', resolved.id, resolved.siteId || DEFAULT_SITE_ID]
    );
    await client.query('COMMIT');
    return resolved;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function registerHospitalInCloud(params: {
  hospital: HospitalSite;
  adminStaff: StoredStaff;
  invitations: InvitationCode[];
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const dupEmail = await client.query('SELECT 1 FROM staff WHERE LOWER(email) = LOWER($1)', [
      params.adminStaff.email,
    ]);
    if (dupEmail.rowCount && dupEmail.rowCount > 0) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        status: 409,
        error: 'This email address is already registered with a hospital on EdgeSync India.',
      };
    }

    const dupHosp = await client.query(
      'SELECT site_id, hospital_name FROM hospitals WHERE LOWER(hospital_name) = LOWER($1)',
      [params.hospital.hospitalName]
    );
    if (dupHosp.rowCount && dupHosp.rowCount > 0) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        status: 409,
        error: `A hospital named "${dupHosp.rows[0].hospital_name}" (${dupHosp.rows[0].site_id}) is already registered.`,
      };
    }

    await client.query(
      `INSERT INTO hospitals (site_id, hospital_name, district_state, hospital_type, contact_phone, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        params.hospital.siteId,
        params.hospital.hospitalName,
        params.hospital.districtState,
        params.hospital.hospitalType,
        params.hospital.contactPhone,
        params.hospital.createdAt,
      ]
    );

    const s = params.adminStaff;
    await client.query(
      `INSERT INTO staff (id, staff_id, name, email, role, roles, approval_status, hospital_name, site_id, active, created_at, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12)`,
      [
        s.id,
        s.staffId,
        s.name,
        s.email,
        s.role,
        JSON.stringify(s.roles),
        s.approvalStatus,
        s.hospitalName,
        s.siteId,
        s.active,
        s.createdAt,
        s.passwordHash,
      ]
    );

    for (const inv of params.invitations) {
      await client.query(
        `INSERT INTO invitations (code, role, hospital_name, site_id, created_by, created_at, used_by_email, used_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          inv.code,
          inv.role,
          inv.hospitalName,
          inv.siteId,
          inv.createdBy,
          inv.createdAt,
          inv.usedByEmail,
          inv.usedAt,
        ]
      );
    }

    await client.query('COMMIT');
    return { ok: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function createInvitationInCloud(invite: InvitationCode): Promise<void> {
  const db = getPool();
  await db.query(
    `INSERT INTO invitations (code, role, hospital_name, site_id, created_by, created_at, used_by_email, used_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (code) DO NOTHING`,
    [
      invite.code,
      invite.role,
      invite.hospitalName,
      invite.siteId,
      invite.createdBy,
      invite.createdAt,
      invite.usedByEmail,
      invite.usedAt,
    ]
  );
}

export async function redeemInvitationAndCreateStaffInCloud(params: {
  invitationCode: string;
  email: string;
  staff: StoredStaff;
}): Promise<
  | { ok: true; invitation: InvitationCode }
  | { ok: false; status: number; error: string }
> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const invRes = await client.query(
      'SELECT * FROM invitations WHERE UPPER(code) = UPPER($1) FOR UPDATE',
      [params.invitationCode]
    );
    if (!invRes.rowCount || invRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        status: 400,
        error: 'Invitation code not recognized. Ask your hospital administrator for a valid code.',
      };
    }
    const row = invRes.rows[0];
    if (row.used_by_email) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: 'This invitation code has already been used.' };
    }

    const dupEmail = await client.query('SELECT 1 FROM staff WHERE LOWER(email) = LOWER($1)', [
      params.email,
    ]);
    if (dupEmail.rowCount && dupEmail.rowCount > 0) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        status: 409,
        error: 'An account with this email already exists at this hospital.',
      };
    }

    const nowIso = new Date().toISOString();
    await client.query(
      'UPDATE invitations SET used_by_email = $2, used_at = $3 WHERE code = $1',
      [row.code, params.email, nowIso]
    );

    const s: StoredStaff = {
      ...params.staff,
      role: row.role as StaffUser['role'],
      roles: [row.role as StaffRole],
      hospitalName: String(row.hospital_name),
      siteId: String(row.site_id),
    };

    await client.query(
      `INSERT INTO staff (id, staff_id, name, email, role, roles, approval_status, hospital_name, site_id, active, created_at, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12)`,
      [
        s.id,
        s.staffId,
        s.name,
        s.email,
        s.role,
        JSON.stringify(s.roles),
        s.approvalStatus,
        s.hospitalName,
        s.siteId,
        s.active,
        s.createdAt,
        s.passwordHash,
      ]
    );

    await client.query('COMMIT');
    return {
      ok: true,
      invitation: {
        code: String(row.code),
        role: row.role as InvitationCode['role'],
        hospitalName: String(row.hospital_name),
        siteId: String(row.site_id),
        createdBy: String(row.created_by),
        createdAt: String(row.created_at),
        usedByEmail: params.email,
        usedAt: nowIso,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function updateStaffInCloud(params: {
  userId: string;
  approvalStatus?: string;
  active?: boolean;
  role?: StaffRole;
  roles?: StaffRole[];
}): Promise<void> {
  const db = getPool();
  await db.query(
    `UPDATE staff
     SET approval_status = COALESCE($2, approval_status),
         active = COALESCE($3, active),
         role = COALESCE($4, role),
         roles = COALESCE($5::jsonb, roles)
     WHERE id = $1`,
    [
      params.userId,
      params.approvalStatus ?? null,
      params.active !== undefined ? params.active : null,
      params.role ?? null,
      params.roles ? JSON.stringify(params.roles) : null,
    ]
  );
}

export async function savePasswordResetInCloud(reset: StoredPasswordReset): Promise<void> {
  const db = getPool();
  await db.query(
    `INSERT INTO password_resets (email, code, expires_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET code = EXCLUDED.code, expires_at = EXCLUDED.expires_at`,
    [reset.email, reset.code, reset.expiresAt]
  );
}

export async function confirmPasswordResetInCloud(params: {
  email: string;
  resetCode: string;
  newPasswordHash: string;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      'SELECT * FROM password_resets WHERE LOWER(email) = LOWER($1) AND UPPER(code) = UPPER($2)',
      [params.email, params.resetCode]
    );
    if (!res.rowCount || res.rowCount === 0) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: 'Invalid or expired reset code.' };
    }
    const entry = res.rows[0];
    if (new Date(entry.expires_at).getTime() < Date.now()) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: 'Invalid or expired reset code.' };
    }

    await client.query('UPDATE staff SET password_hash = $2 WHERE LOWER(email) = LOWER($1)', [
      params.email,
      params.newPasswordHash,
    ]);
    await client.query('DELETE FROM password_resets WHERE LOWER(email) = LOWER($1)', [params.email]);
    await client.query('COMMIT');
    return { ok: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function upsertCustomFieldInCloud(field: CustomFieldDefinition): Promise<void> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await upsertCustomFieldInTx(client, field);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteCustomFieldInCloud(fieldId: string): Promise<void> {
  const db = getPool();
  await db.query('DELETE FROM custom_fields WHERE id = $1', [fieldId]);
}

export async function upsertAppointmentInCloud(appointment: Appointment): Promise<void> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await upsertAppointmentInTx(client, { ...appointment, syncStatus: 'synced' });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function resetCloudDatabaseInPg(seed: CloudSeedData): Promise<void> {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      TRUNCATE TABLE
        password_resets,
        processed_operations,
        custom_fields,
        appointments,
        visits,
        patients,
        invitations,
        staff,
        hospitals
    `);
    await insertCloudSeedInTx(client, seed);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}


/** Read-only central reporting. No clinical fields or credentials are returned. */
export async function getCentralDashboard(siteId?: string) {
  const db = getPool();
  const sites = await db.query(`
    WITH site_keys AS (
      SELECT site_id FROM hospitals UNION SELECT site_id FROM patients
      UNION SELECT site_id FROM visits
    ), patient_counts AS (
      SELECT site_id, COUNT(*)::int AS patient_count FROM patients GROUP BY site_id
    ), visit_counts AS (
      SELECT site_id, COUNT(*)::int AS visit_count FROM visits GROUP BY site_id
    )
    SELECT k.site_id, COALESCE(h.hospital_name, k.site_id) AS hospital_name,
      COALESCE(p.patient_count, 0)::int AS patient_count,
      COALESCE(v.visit_count, 0)::int AS visit_count
    FROM site_keys k LEFT JOIN hospitals h USING (site_id)
    LEFT JOIN patient_counts p USING (site_id)
    LEFT JOIN visit_counts v USING (site_id)
    ORDER BY hospital_name, k.site_id
  `);
  if (siteId && !sites.rows.some(row => row.site_id === siteId)) return null;
  const activity = await db.query(`
    SELECT kind, record_id, site_id, record_date FROM (
      SELECT 'registration'::text AS kind, id AS record_id, site_id,
        created_at AS record_date FROM patients WHERE ($1::text IS NULL OR site_id = $1)
      UNION ALL
      SELECT 'consultation'::text AS kind, id AS record_id, site_id,
        recorded_at AS record_date FROM visits WHERE ($1::text IS NULL OR site_id = $1)
    ) events ORDER BY record_date DESC, kind, record_id LIMIT 30
  `, [siteId || null]);
  const selected = siteId ? sites.rows.filter(row => row.site_id === siteId) : sites.rows;
  return {
    sites: sites.rows,
    selectedSiteId: siteId || null,
    totals: {
      patients: selected.reduce((n, row) => n + row.patient_count, 0),
      consultations: selected.reduce((n, row) => n + row.visit_count, 0),
      sites: selected.length,
    },
    activity: activity.rows,
    refreshedAt: new Date().toISOString(),
  };
}
