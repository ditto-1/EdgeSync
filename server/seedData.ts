import crypto from 'node:crypto';
import type {
  Appointment,
  AuditLogEntry,
  CustomFieldDefinition,
  DemoState,
  HospitalSite,
  InvitationCode,
  Patient,
  SexOption,
  Visit,
} from '../src/types.ts';
import type { CloudSeedData } from './cloudPostgresStore.ts';
import type { LocalDatabase, StoredQueueItem, StoredStaff } from './localSqliteStore.ts';

export const DEFAULT_SITE_ID = 'KTH-TN-04';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function computeAgeDisplay(dateOfBirth: string | null, estimatedAge: number | null): string {
  if (dateOfBirth) {
    const dob = new Date(dateOfBirth);
    if (!Number.isNaN(dob.getTime())) {
      const today = new Date();
      let years = today.getFullYear() - dob.getFullYear();
      const monthDiff = today.getMonth() - dob.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) {
        years -= 1;
      }
      return `${Math.max(0, years)} yrs`;
    }
  }
  if (estimatedAge !== null && !Number.isNaN(estimatedAge)) {
    return `~${Math.max(0, Math.round(estimatedAge))} yrs (est.)`;
  }
  return 'Unknown';
}

export function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

export function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createSeedDatabases(): {
  local: LocalDatabase;
  cloud: CloudSeedData;
  demo: DemoState;
} {
  const hospitalName = 'Kaveri Taluk Hospital';
  const siteId = DEFAULT_SITE_ID;
  const defaultPasswordHash = hashPassword('EdgeSync@2026');

  const hospitals: HospitalSite[] = [
    {
      siteId,
      hospitalName,
      districtState: 'Dharmapuri District, Tamil Nadu',
      hospitalType: 'Taluk Hospital',
      contactPhone: '04342260100',
      createdAt: '2026-01-01T08:00:00.000Z',
    },
  ];

  const staff: StoredStaff[] = [
    {
      id: 'usr-101',
      staffId: 'STF-101',
      name: 'Dr. Ananya Deshmukh',
      email: 'dr.ananya@kaveritaluk.org',
      role: 'Doctor',
      roles: ['Doctor'],
      approvalStatus: 'approved',
      hospitalName,
      siteId,
      active: true,
      createdAt: '2026-01-10T08:00:00.000Z',
      passwordHash: defaultPasswordHash,
    },
    {
      id: 'usr-102',
      staffId: 'STF-102',
      name: 'Ramesh Kulkarni',
      email: 'ramesh.desk@kaveritaluk.org',
      role: 'Receptionist',
      roles: ['Receptionist'],
      approvalStatus: 'approved',
      hospitalName,
      siteId,
      active: true,
      createdAt: '2026-01-12T08:00:00.000Z',
      passwordHash: defaultPasswordHash,
    },
    {
      id: 'usr-103',
      staffId: 'STF-103',
      name: 'Meera Sundaram',
      email: 'admin.meera@kaveritaluk.org',
      role: 'Administrator',
      roles: ['Administrator'],
      approvalStatus: 'approved',
      hospitalName,
      siteId,
      active: true,
      createdAt: '2026-01-05T08:00:00.000Z',
      passwordHash: defaultPasswordHash,
    },
  ];

  const invitations: InvitationCode[] = [
    {
      code: 'KTH-DOC-2026',
      role: 'Doctor',
      hospitalName,
      siteId,
      createdBy: 'Meera Sundaram',
      createdAt: '2026-10-01T09:00:00.000Z',
      usedByEmail: null,
      usedAt: null,
    },
    {
      code: 'KTH-REC-2026',
      role: 'Receptionist',
      hospitalName,
      siteId,
      createdBy: 'Meera Sundaram',
      createdAt: '2026-10-01T09:05:00.000Z',
      usedByEmail: null,
      usedAt: null,
    },
  ];

  const today = todayDateStr();

  const customFields: CustomFieldDefinition[] = [
    {
      id: 'cf-abha-id',
      siteId,
      key: 'abha_health_id',
      label: 'ABHA / OPD Card Number',
      category: 'demographics_id',
      type: 'text',
      stage: 'patient_registration',
      required: false,
      createdAt: '2026-01-06T08:00:00.000Z',
      createdBy: 'Meera Sundaram',
    },
    {
      id: 'cf-triage-priority',
      siteId,
      key: 'arrival_triage_priority',
      label: 'Arrival Triage Priority',
      category: 'triage_intake',
      type: 'select',
      stage: 'appointment_checkin',
      required: false,
      options: ['Routine', 'Priority / Elderly', 'Urgent'],
      createdAt: '2026-01-06T08:10:00.000Z',
      createdBy: 'Meera Sundaram',
    },
    {
      id: 'cf-rbs-mgdl',
      siteId,
      key: 'random_blood_sugar_mgdl',
      label: 'Random Blood Sugar (RBS)',
      category: 'vitals_measurements',
      type: 'number',
      unit: 'mg/dL',
      stage: 'consultation',
      required: false,
      createdAt: '2026-01-06T08:15:00.000Z',
      createdBy: 'Meera Sundaram',
    },
  ];

  const rawPatients: Array<{
    id: string;
    name: string;
    dateOfBirth: string | null;
    estimatedAge: number | null;
    sex: SexOption;
    phone: string;
    village: string;
    emergencyContact: string;
    knownAllergies: string;
    lastVisitDate: string | null;
    hoursAgo: number;
    customValues?: Record<string, string>;
  }> = [
    {
      id: 'KTH-2026-00101',
      name: 'Lakshmi Narayanan',
      dateOfBirth: '1968-04-12',
      estimatedAge: null,
      sex: 'Female',
      phone: '9840123410',
      village: 'Pennagaram',
      emergencyContact: 'Senthil Narayanan (Son) · 9840123419',
      knownAllergies: 'Penicillin (Severe rash)',
      lastVisitDate: today,
      hoursAgo: 2,
      customValues: { 'cf-abha-id': '91-4420-8811-101' },
    },
    {
      id: 'KTH-2026-00102',
      name: 'Murugan Velu',
      dateOfBirth: null,
      estimatedAge: 44,
      sex: 'Male',
      phone: '9443288102',
      village: 'Hogenakkal',
      emergencyContact: 'Selvi Murugan (Spouse) · 9443288109',
      knownAllergies: '',
      lastVisitDate: today,
      hoursAgo: 4,
      customValues: { 'cf-abha-id': '91-4420-8811-102' },
    },
    {
      id: 'KTH-2026-00103',
      name: 'Fathima Begum',
      dateOfBirth: '1995-08-23',
      estimatedAge: null,
      sex: 'Female',
      phone: '9789045129',
      village: 'Palacode',
      emergencyContact: 'Imran Khan (Spouse) · 9789045130',
      knownAllergies: 'Sulfa drugs',
      lastVisitDate: '2026-11-10',
      hoursAgo: 36,
    },
    {
      id: 'KTH-2026-00104',
      name: 'Arjun Gowda',
      dateOfBirth: '2017-06-15',
      estimatedAge: null,
      sex: 'Male',
      phone: '9620177431',
      village: 'Marandahalli',
      emergencyContact: 'Deepa Gowda (Mother) · 9620177431',
      knownAllergies: '',
      lastVisitDate: '2026-11-09',
      hoursAgo: 60,
    },
    {
      id: 'KTH-2026-00105',
      name: 'Savithriammal Devi',
      dateOfBirth: null,
      estimatedAge: 71,
      sex: 'Female',
      phone: '9894511203',
      village: 'Karimangalam',
      emergencyContact: 'Prakash (Nephew) · 9894511299',
      knownAllergies: 'NSAIDs / Ibuprofen',
      lastVisitDate: '2026-11-08',
      hoursAgo: 84,
    },
    {
      id: 'KTH-2026-00106',
      name: 'Karthikeyan Rajan',
      dateOfBirth: '1990-02-19',
      estimatedAge: null,
      sex: 'Male',
      phone: '9486133920',
      village: 'Harur',
      emergencyContact: 'Nithya Karthik (Spouse) · 9486133925',
      knownAllergies: '',
      lastVisitDate: '2026-11-06',
      hoursAgo: 120,
    },
    {
      id: 'KTH-2026-00107',
      name: 'Meenakshi Sundar',
      dateOfBirth: '1974-09-05',
      estimatedAge: null,
      sex: 'Female',
      phone: '9940266718',
      village: 'Pappireddipatti',
      emergencyContact: 'Sundar R (Spouse) · 9940266710',
      knownAllergies: 'Shellfish',
      lastVisitDate: '2026-11-05',
      hoursAgo: 148,
    },
    {
      id: 'KTH-2026-00108',
      name: 'Suresh Babu',
      dateOfBirth: '1963-11-30',
      estimatedAge: null,
      sex: 'Male',
      phone: '9345190822',
      village: 'Nallampalli',
      emergencyContact: 'Vani Suresh (Daughter) · 9345190801',
      knownAllergies: '',
      lastVisitDate: '2026-11-03',
      hoursAgo: 192,
    },
    {
      id: 'KTH-2026-00109',
      name: 'Kavya Natarajan',
      dateOfBirth: '2002-01-14',
      estimatedAge: null,
      sex: 'Female',
      phone: '9751244091',
      village: 'Dharmapuri East',
      emergencyContact: 'Natarajan V (Father) · 9751244002',
      knownAllergies: '',
      lastVisitDate: '2026-11-02',
      hoursAgo: 216,
    },
    {
      id: 'KTH-2026-00110',
      name: 'Venkatesh Perumal',
      dateOfBirth: '1978-07-08',
      estimatedAge: null,
      sex: 'Male',
      phone: '9865422190',
      village: 'Morappur',
      emergencyContact: 'Priya Venkatesh (Spouse) · 9865422191',
      knownAllergies: 'Aspirin',
      lastVisitDate: '2026-10-30',
      hoursAgo: 260,
    },
  ];

  const patients: Patient[] = rawPatients.map((p) => ({
    id: p.id,
    name: p.name,
    dateOfBirth: p.dateOfBirth,
    estimatedAge: p.estimatedAge,
    ageDisplay: computeAgeDisplay(p.dateOfBirth, p.estimatedAge),
    sex: p.sex,
    phone: p.phone,
    village: p.village,
    emergencyContact: p.emergencyContact,
    knownAllergies: p.knownAllergies,
    version: 1,
    syncStatus: 'synced',
    lastVisitDate: p.lastVisitDate,
    createdAt: isoHoursAgo(p.hoursAgo + 24),
    updatedAt: isoHoursAgo(p.hoursAgo),
    updatedByName: 'Dr. Ananya Deshmukh',
    updatedByRole: 'Doctor',
    siteId,
    authorizedDoctorIds: ['usr-101'],
    customValues: p.customValues ?? {},
    demographicHistory: [],
  }));

  const visits: Visit[] = [
    {
      id: 'VIS-2026-0001',
      patientId: 'KTH-2026-00101',
      visitDate: today,
      presentingComplaint: 'Morning headache and dizziness for 2 days',
      vitals: {
        temperatureC: '36.8',
        bpSystolic: '154',
        bpDiastolic: '94',
        pulseBpm: '82',
        spo2Percent: '98',
        respiratoryRate: '18',
        weightKg: '61.5',
      },
      assessment: 'Essential hypertension — mild elevation; ran out of morning Amlodipine 3 days ago.',
      treatmentNotes: 'Restart Amlodipine after breakfast. Low-salt dietary counselling provided.',
      prescriptions: [
        {
          id: 'rx-seed-101',
          medicine: 'Tab. Amlodipine',
          dosage: '5 mg',
          frequency: '1-0-0 (Once daily)',
          duration: '30 days',
          instructions: 'Take after breakfast',
        },
      ],
      followUpDate: '2026-11-26',
      status: 'finalized',
      finalizedAt: isoHoursAgo(2),
      recordedById: 'usr-101',
      recordedByName: 'Dr. Ananya Deshmukh',
      recordedByRole: 'Doctor',
      recordedAt: isoHoursAgo(2),
      version: 1,
      syncStatus: 'synced',
      siteId,
      customValues: { 'cf-rbs-mgdl': '118' },
      amendments: [],
    },
    {
      id: 'VIS-2026-0002',
      patientId: 'KTH-2026-00102',
      visitDate: today,
      presentingComplaint: 'High-grade fever with body ache since 3 days',
      vitals: {
        temperatureC: '38.6',
        bpSystolic: '116',
        bpDiastolic: '76',
        pulseBpm: '98',
        spo2Percent: '97',
        respiratoryRate: '20',
        weightKg: '68.0',
      },
      assessment: 'Acute undifferentiated febrile illness; NS1 antigen and CBC ordered to rule out dengue.',
      treatmentNotes: 'Antipyretic and ORS hydration 2.5 L/day. Return immediately if bleeding or persistent vomiting.',
      prescriptions: [
        {
          id: 'rx-seed-102',
          medicine: 'Tab. Paracetamol',
          dosage: '650 mg',
          frequency: 'SOS (Max 3/day)',
          duration: '5 days',
          instructions: 'Take after food when fever > 38°C',
        },
        {
          id: 'rx-seed-103',
          medicine: 'ORS Sachet',
          dosage: '1 litre',
          frequency: '2-3 sachets/day',
          duration: '5 days',
          instructions: 'Sip steadily throughout the day',
        },
      ],
      followUpDate: '2026-11-14',
      status: 'finalized',
      finalizedAt: isoHoursAgo(4),
      recordedById: 'usr-101',
      recordedByName: 'Dr. Ananya Deshmukh',
      recordedByRole: 'Doctor',
      recordedAt: isoHoursAgo(4),
      version: 1,
      syncStatus: 'synced',
      siteId,
      amendments: [],
    },
    {
      id: 'VIS-2026-0003',
      patientId: 'KTH-2026-00103',
      visitDate: '2026-11-10',
      presentingComplaint: 'Routine 28-week antenatal review and mild fatigue',
      vitals: {
        temperatureC: '36.7',
        bpSystolic: '110',
        bpDiastolic: '72',
        pulseBpm: '84',
        spo2Percent: '99',
        respiratoryRate: '16',
        weightKg: '57.2',
      },
      assessment: '28 weeks gestation, fetal heart sounds regular (144 bpm). Mild anaemia (Hb 10.1 g/dL).',
      treatmentNotes: 'Continue Iron + Folic Acid with Vitamin C. Dietary iron guidance.',
      prescriptions: [
        {
          id: 'rx-seed-104',
          medicine: 'Tab. Iron + Folic Acid',
          dosage: '100 mg',
          frequency: '1-0-1 (Twice daily)',
          duration: '30 days',
          instructions: 'Take with citrus/water, avoid tea/coffee nearby',
        },
      ],
      followUpDate: '2026-11-24',
      status: 'finalized',
      finalizedAt: isoHoursAgo(36),
      recordedById: 'usr-101',
      recordedByName: 'Dr. Ananya Deshmukh',
      recordedByRole: 'Doctor',
      recordedAt: isoHoursAgo(36),
      version: 1,
      syncStatus: 'synced',
      siteId,
      amendments: [],
    },
    {
      id: 'VIS-2026-0004',
      patientId: 'KTH-2026-00104',
      visitDate: '2026-11-09',
      presentingComplaint: 'Dry cough and mild wheeze at night',
      vitals: {
        temperatureC: '37.2',
        bpSystolic: '96',
        bpDiastolic: '64',
        pulseBpm: '104',
        spo2Percent: '96',
        respiratoryRate: '24',
        weightKg: '26.4',
      },
      assessment: 'Mild childhood reactive airway episode; bilateral scattered rhonchi, no distress.',
      treatmentNotes: 'Salbutamol nebulization given in OPD (SpO2 improved to 99%). Prescribed Budesonide inhaler with spacer.',
      prescriptions: [
        {
          id: 'rx-seed-105',
          medicine: 'Budesonide Inhaler',
          dosage: '100 mcg',
          frequency: '1 puff BD',
          duration: '14 days',
          instructions: 'Use with spacer and rinse mouth after',
        },
      ],
      followUpDate: '2026-11-16',
      status: 'finalized',
      finalizedAt: isoHoursAgo(60),
      recordedById: 'usr-101',
      recordedByName: 'Dr. Ananya Deshmukh',
      recordedByRole: 'Doctor',
      recordedAt: isoHoursAgo(60),
      version: 1,
      syncStatus: 'synced',
      siteId,
      amendments: [],
    },
    {
      id: 'VIS-2026-0010',
      patientId: 'KTH-2026-00101',
      visitDate: '2026-10-15',
      presentingComplaint: 'Quarterly diabetes and blood pressure refill check',
      vitals: {
        temperatureC: '36.6',
        bpSystolic: '134',
        bpDiastolic: '84',
        pulseBpm: '76',
        spo2Percent: '98',
        respiratoryRate: '16',
        weightKg: '62.0',
      },
      assessment: 'Well-controlled hypertension and Type 2 DM (FBS 118 mg/dL).',
      treatmentNotes: 'Continue oral hypoglycemic and antihypertensive regimen for 30 days.',
      prescriptions: [
        {
          id: 'rx-seed-106',
          medicine: 'Tab. Metformin',
          dosage: '500 mg',
          frequency: '1-0-1 (Twice daily)',
          duration: '30 days',
          instructions: 'After meals',
        },
        {
          id: 'rx-seed-107',
          medicine: 'Tab. Amlodipine',
          dosage: '5 mg',
          frequency: '1-0-0 (Once daily)',
          duration: '30 days',
          instructions: 'After breakfast',
        },
      ],
      followUpDate: '2026-11-15',
      status: 'finalized',
      finalizedAt: '2026-10-15T10:15:00.000Z',
      recordedById: 'usr-101',
      recordedByName: 'Dr. Ananya Deshmukh',
      recordedByRole: 'Doctor',
      recordedAt: '2026-10-15T10:15:00.000Z',
      version: 1,
      syncStatus: 'synced',
      siteId,
      amendments: [],
    },
  ];

  const appointments: Appointment[] = [
    {
      id: 'APT-2026-001',
      siteId,
      tokenNumber: 'T-01',
      patientId: 'KTH-2026-00105',
      patientName: 'Savithriammal Devi',
      patientAgeDisplay: '~71 yrs (est.)',
      patientSex: 'Female',
      doctorId: 'usr-101',
      doctorName: 'Dr. Ananya Deshmukh',
      appointmentDate: today,
      slotTime: '09:30 AM',
      reason: 'Scheduled BP follow-up check',
      status: 'checked_in',
      customValues: { 'cf-triage-priority': 'Priority / Elderly' },
      bookedByName: 'Ramesh Kulkarni',
      checkedInAt: isoHoursAgo(1),
      consultationStartedAt: null,
      completedAt: null,
      visitId: null,
      syncStatus: 'synced',
    },
    {
      id: 'APT-2026-002',
      siteId,
      tokenNumber: 'T-02',
      patientId: 'KTH-2026-00106',
      patientName: 'Karthikeyan Rajan',
      patientAgeDisplay: computeAgeDisplay('1990-02-19', null),
      patientSex: 'Male',
      doctorId: 'usr-101',
      doctorName: 'Dr. Ananya Deshmukh',
      appointmentDate: today,
      slotTime: '10:00 AM',
      reason: 'General OPD review',
      status: 'checked_in',
      customValues: { 'cf-triage-priority': 'Routine' },
      bookedByName: 'Ramesh Kulkarni',
      checkedInAt: isoHoursAgo(0.5),
      consultationStartedAt: null,
      completedAt: null,
      visitId: null,
      syncStatus: 'synced',
    },
    {
      id: 'APT-2026-003',
      siteId,
      tokenNumber: '—',
      patientId: 'KTH-2026-00103',
      patientName: 'Fathima Begum',
      patientAgeDisplay: computeAgeDisplay('1995-08-23', null),
      patientSex: 'Female',
      doctorId: 'usr-101',
      doctorName: 'Dr. Ananya Deshmukh',
      appointmentDate: today,
      slotTime: '11:15 AM',
      reason: 'Antenatal follow-up visit',
      status: 'booked',
      customValues: {},
      bookedByName: 'Ramesh Kulkarni',
      checkedInAt: null,
      consultationStartedAt: null,
      completedAt: null,
      visitId: null,
      syncStatus: 'synced',
    },
  ];

  const auditLogs: AuditLogEntry[] = [
    {
      id: 'aud-seed-1',
      siteId,
      timestamp: isoHoursAgo(2),
      actorId: 'usr-101',
      actorName: 'Dr. Ananya Deshmukh',
      actorRoles: ['Doctor'],
      action: 'VISIT_FINALIZED',
      targetType: 'visit',
      targetId: 'VIS-2026-0001',
      summary: 'Finalized OPD consultation for KTH-2026-00101',
    },
    {
      id: 'aud-seed-2',
      siteId,
      timestamp: isoHoursAgo(1),
      actorId: 'usr-102',
      actorName: 'Ramesh Kulkarni',
      actorRoles: ['Receptionist'],
      action: 'PATIENT_CHECKED_IN',
      targetType: 'appointment',
      targetId: 'APT-2026-001',
      summary: 'Checked in KTH-2026-00105 · Issued token T-01 (Assigned to Dr. Ananya Deshmukh)',
    },
  ];

  const seedSyncQueue: StoredQueueItem[] = [
    {
      id: 'SQ-SEED-001',
      operationId: 'op-seed-vis-0001',
      entityType: 'visit',
      entityId: 'VIS-2026-0001',
      patientId: 'KTH-2026-00101',
      patientName: 'Lakshmi Narayanan',
      operation: 'RECORD_VISIT',
      summary: 'OPD visit recorded (Hypertension follow-up)',
      baseVersion: 0,
      payload: { visitId: 'VIS-2026-0001' },
      recordedAt: isoHoursAgo(2),
      recordedByName: 'Dr. Ananya Deshmukh',
      recordedByRole: 'Doctor',
      status: 'synced',
      retryCount: 0,
      lastAttemptAt: isoHoursAgo(2),
      nextRetryAt: null,
      syncedAt: isoHoursAgo(2),
      errorMessage: null,
      conflictData: null,
      siteId,
    },
    {
      id: 'SQ-SEED-002',
      operationId: 'op-seed-vis-0002',
      entityType: 'visit',
      entityId: 'VIS-2026-0002',
      patientId: 'KTH-2026-00102',
      patientName: 'Murugan Velu',
      operation: 'RECORD_VISIT',
      summary: 'OPD visit recorded (Acute febrile illness)',
      baseVersion: 0,
      payload: { visitId: 'VIS-2026-0002' },
      recordedAt: isoHoursAgo(4),
      recordedByName: 'Dr. Ananya Deshmukh',
      recordedByRole: 'Doctor',
      status: 'synced',
      retryCount: 0,
      lastAttemptAt: isoHoursAgo(4),
      nextRetryAt: null,
      syncedAt: isoHoursAgo(4),
      errorMessage: null,
      conflictData: null,
      siteId,
    },
  ];

  const lastSync = isoHoursAgo(2);

  const local: LocalDatabase = {
    settings: {
      hospitalName,
      siteId,
      districtState: 'Dharmapuri District, Tamil Nadu',
      localServerUrl: '/api/local',
      cloudEndpointUrl: '/api/cloud',
      autoSyncIntervalSec: 12,
    },
    hospitals,
    staff,
    invitations,
    sessions: [],
    patients,
    visits,
    appointments,
    customFields,
    notifications: [],
    auditLogs,
    syncQueue: seedSyncQueue,
    lastSuccessfulSync: lastSync,
    nextPatientSeq: 111,
    nextVisitSeq: 11,
    nextTokenSeqByDate: { [today]: 3 },
  };

  const cloud: CloudSeedData = {
    hospitals: structuredClone(hospitals),
    patients: structuredClone(patients),
    visits: structuredClone(visits),
    appointments: structuredClone(appointments),
    customFields: structuredClone(customFields),
    processedOperationIds: ['op-seed-vis-0001', 'op-seed-vis-0002'],
    invitations: structuredClone(invitations),
    staff: structuredClone(staff),
    passwordResets: [],
  };

  const demo: DemoState = {
    simulateCloudOffline: false,
    simulateLocalOffline: false,
    failNextSync: false,
  };

  return { local, cloud, demo };
}
