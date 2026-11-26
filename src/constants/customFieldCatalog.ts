import type {
  CustomFieldCategory,
  CustomFieldStage,
  CustomFieldType,
} from '../types.ts';

export interface CustomFieldPreset {
  id: string;
  label: string;
  type: CustomFieldType;
  unit?: string;
  stage: CustomFieldStage;
  options?: string[];
}

export interface CustomFieldCategorySpec {
  id: CustomFieldCategory;
  label: string;
  description: string;
  defaultStage: CustomFieldStage;
  presets: CustomFieldPreset[];
}

export const CUSTOM_FIELD_CATEGORIES: CustomFieldCategorySpec[] = [
  {
    id: 'vitals_measurements',
    label: 'Vitals & bedside measurements',
    description: 'Numeric clinical readings with standard units collected during consultation.',
    defaultStage: 'consultation',
    presets: [
      {
        id: 'rbs',
        label: 'Random Blood Sugar (RBS)',
        type: 'number',
        unit: 'mg/dL',
        stage: 'consultation',
      },
      {
        id: 'fbs',
        label: 'Fasting Blood Sugar (FBS)',
        type: 'number',
        unit: 'mg/dL',
        stage: 'consultation',
      },
      {
        id: 'hb',
        label: 'Haemoglobin (Hb)',
        type: 'number',
        unit: 'g/dL',
        stage: 'consultation',
      },
      {
        id: 'height',
        label: 'Height',
        type: 'number',
        unit: 'cm',
        stage: 'consultation',
      },
      {
        id: 'muac',
        label: 'Mid-Upper Arm Circumference (MUAC)',
        type: 'number',
        unit: 'cm',
        stage: 'consultation',
      },
      {
        id: 'pefr',
        label: 'Peak Expiratory Flow Rate',
        type: 'number',
        unit: 'L/min',
        stage: 'consultation',
      },
      {
        id: 'hba1c',
        label: 'Hemoglobin A1c (HbA1c)',
        type: 'number',
        unit: '%',
        stage: 'consultation',
      },
      {
        id: 'head_circumference',
        label: 'Head Circumference',
        type: 'number',
        unit: 'cm',
        stage: 'consultation',
      },
    ],
  },
  {
    id: 'triage_intake',
    label: 'Appointment & check-in triage',
    description: 'Intake details collected at reception when checking a patient into the OPD queue.',
    defaultStage: 'appointment_checkin',
    presets: [
      {
        id: 'arrival_triage_priority',
        label: 'Arrival Triage Priority',
        type: 'select',
        stage: 'appointment_checkin',
        options: ['Routine', 'Priority / Elderly', 'Urgent'],
      },
      {
        id: 'symptom_duration',
        label: 'Symptom Duration',
        type: 'number',
        unit: 'days',
        stage: 'appointment_checkin',
      },
      {
        id: 'mode_of_arrival',
        label: 'Mode of Arrival',
        type: 'select',
        stage: 'appointment_checkin',
        options: ['Walk-in', '108 Ambulance', 'Referred from PHC', 'Private vehicle'],
      },
      {
        id: 'fasting_hours',
        label: 'Fasting Duration Before Test',
        type: 'number',
        unit: 'hours',
        stage: 'appointment_checkin',
      },
      {
        id: 'mobility_assistance',
        label: 'Wheelchair / Stretcher Needed',
        type: 'boolean',
        stage: 'appointment_checkin',
      },
      {
        id: 'referral_date',
        label: 'External Referral Date',
        type: 'date',
        stage: 'appointment_checkin',
      },
    ],
  },
  {
    id: 'demographics_id',
    label: 'Patient identity & welfare IDs',
    description: 'Registration identifiers, insurance schemes, and patient demographic fields.',
    defaultStage: 'patient_registration',
    presets: [
      {
        id: 'abha_id',
        label: 'ABHA / OPD Card Number',
        type: 'text',
        stage: 'patient_registration',
      },
      {
        id: 'ration_card_category',
        label: 'Ration Card / Insurance Category',
        type: 'select',
        stage: 'patient_registration',
        options: ['PM-JAY', 'State Health Scheme', 'BPL', 'APL', 'Uninsured'],
      },
      {
        id: 'blood_group',
        label: 'Blood Group',
        type: 'select',
        stage: 'patient_registration',
        options: ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'],
      },
      {
        id: 'travel_distance',
        label: 'Distance from Village to Hospital',
        type: 'number',
        unit: 'km',
        stage: 'patient_registration',
      },
      {
        id: 'occupation',
        label: 'Primary Occupation',
        type: 'text',
        stage: 'patient_registration',
      },
    ],
  },
  {
    id: 'community_program',
    label: 'Community & public health outreach',
    description: 'ASHA worker, PHC linkage, maternal tracking, and paediatric outreach fields.',
    defaultStage: 'patient_registration',
    presets: [
      {
        id: 'asha_worker',
        label: 'ASHA Worker Name',
        type: 'text',
        stage: 'patient_registration',
      },
      {
        id: 'sub_centre',
        label: 'Sub-Centre / PHC Name',
        type: 'text',
        stage: 'patient_registration',
      },
      {
        id: 'rch_id',
        label: 'RCH / Maternal Tracking ID',
        type: 'text',
        stage: 'patient_registration',
      },
      {
        id: 'age_in_months',
        label: 'Paediatric Age',
        type: 'number',
        unit: 'months',
        stage: 'patient_registration',
      },
      {
        id: 'immunization_status',
        label: 'Immunization Up to Date',
        type: 'boolean',
        stage: 'patient_registration',
      },
    ],
  },
  {
    id: 'specialty_clinical',
    label: 'Specialty & lab screening',
    description: 'Antenatal, infectious-disease rapid tests, and point-of-care clinical fields.',
    defaultStage: 'consultation',
    presets: [
      {
        id: 'gestational_age',
        label: 'Gestational Age',
        type: 'number',
        unit: 'weeks',
        stage: 'consultation',
      },
      {
        id: 'malaria_rdt',
        label: 'Malaria RDT Result',
        type: 'select',
        stage: 'consultation',
        options: ['Negative', 'P. vivax', 'P. falciparum', 'Pending'],
      },
      {
        id: 'dengue_ns1',
        label: 'Dengue NS1 / IgM',
        type: 'select',
        stage: 'consultation',
        options: ['Negative', 'Positive', 'Pending'],
      },
      {
        id: 'sputum_afb',
        label: 'Sputum AFB Result',
        type: 'select',
        stage: 'consultation',
        options: ['Negative', 'Positive', 'Pending'],
      },
      {
        id: 'urine_albumin',
        label: 'Urine Protein / Albumin',
        type: 'select',
        stage: 'consultation',
        options: ['Nil', 'Trace', '+1', '+2', '+3'],
      },
      {
        id: 'edd',
        label: 'Expected Delivery Date (EDD)',
        type: 'date',
        stage: 'consultation',
      },
      {
        id: 'high_risk_pregnancy',
        label: 'High-Risk Pregnancy Flag',
        type: 'boolean',
        stage: 'consultation',
      },
    ],
  },
];

export const COMMON_FIELD_UNITS: string[] = [
  'mg/dL',
  'g/dL',
  'mmol/L',
  '%',
  'cm',
  'kg',
  'kg/m²',
  '°C',
  'mmHg',
  'bpm',
  'km',
  'days',
  'hours',
  'weeks',
  'months',
  'years',
  'mL',
  'L/min',
  'IU/L',
];

export const CATEGORY_LABEL_MAP: Record<CustomFieldCategory, string> = {
  vitals_measurements: 'Vitals & bedside measurements',
  triage_intake: 'Appointment & check-in triage',
  demographics_id: 'Patient identity & welfare IDs',
  community_program: 'Community & public health outreach',
  specialty_clinical: 'Specialty & lab screening',
};

export function inferCategoryFromStage(stage: CustomFieldStage): CustomFieldCategory {
  if (stage === 'appointment_checkin') return 'triage_intake';
  if (stage === 'consultation') return 'vitals_measurements';
  return 'demographics_id';
}
