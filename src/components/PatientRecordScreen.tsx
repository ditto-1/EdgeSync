import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ClipboardPlus,
  FileCheck2,
  FileEdit,
  History,
  Lock,
  Pencil,
  Pill,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  dataService,
  formatShortDate,
  formatTimestamp,
  isClinicalDoctor,
  ServiceError,
} from '../services/dataService.ts';
import type {
  CustomFieldDefinition,
  Patient,
  PrescriptionItem,
  SaveLifecycleState,
  SexOption,
  StaffUser,
  SystemStatus,
  Visit,
  VisitInput,
} from '../types.ts';
import { SaveLifecycleBanner, SyncStatusLabel } from './StatusIndicator.tsx';

interface PatientRecordScreenProps {
  patientId: string;
  currentUser: StaffUser;
  systemStatus: SystemStatus;
  initialOpenVisit?: boolean;
  initialAppointmentId?: string | null;
  onBack: () => void;
  onStatusRefresh: () => Promise<void>;
}

function emptyPrescriptionRow(): PrescriptionItem {
  return {
    id: `rx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    medicine: '',
    dosage: '',
    frequency: '',
    duration: '',
    instructions: '',
  };
}

export function PatientRecordScreen({
  patientId,
  currentUser,
  systemStatus,
  initialOpenVisit = false,
  initialAppointmentId = null,
  onBack,
  onStatusRefresh,
}: PatientRecordScreenProps) {
  const [patient, setPatient] = useState<Patient | null>(null);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [canAccessClinical, setCanAccessClinical] = useState(false);
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'overview' | 'visits' | 'details'>('overview');
  const [expandedVisits, setExpandedVisits] = useState<Record<string, boolean>>({});

  // Consultation Form State (supports new visit OR editing own draft)
  const [showVisitForm, setShowVisitForm] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [linkedAppointmentId, setLinkedAppointmentId] = useState<string | null>(initialAppointmentId);
  const [visitDate, setVisitDate] = useState(new Date().toISOString().slice(0, 10));
  const [presentingComplaint, setPresentingComplaint] = useState('');
  const [temperatureC, setTemperatureC] = useState('');
  const [bpSystolic, setBpSystolic] = useState('');
  const [bpDiastolic, setBpDiastolic] = useState('');
  const [pulseBpm, setPulseBpm] = useState('');
  const [spo2Percent, setSpo2Percent] = useState('');
  const [respiratoryRate, setRespiratoryRate] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [assessment, setAssessment] = useState('');
  const [treatmentNotes, setTreatmentNotes] = useState('');
  const [prescriptions, setPrescriptions] = useState<PrescriptionItem[]>([emptyPrescriptionRow()]);
  const [followUpDate, setFollowUpDate] = useState('');
  const [visitCustomValues, setVisitCustomValues] = useState<Record<string, string>>({});
  const [visitFieldErrors, setVisitFieldErrors] = useState<Record<string, string>>({});
  const [visitSaveState, setVisitSaveState] = useState<SaveLifecycleState>('idle');
  const [visitSaveError, setVisitSaveError] = useState<string | null>(null);
  const [lastSavedVisitStatus, setLastSavedVisitStatus] = useState<'draft' | 'finalized'>('finalized');
  const [lastSavedVisitId, setLastSavedVisitId] = useState<string | null>(null);

  // Amendment Modal/Inline State (for finalized visits)
  const [amendingVisitId, setAmendingVisitId] = useState<string | null>(null);
  const [amendReason, setAmendReason] = useState('');
  const [amendAssessment, setAmendAssessment] = useState('');
  const [amendTreatment, setAmendTreatment] = useState('');
  const [amendPrescriptions, setAmendPrescriptions] = useState<PrescriptionItem[]>([]);
  const [amendBusy, setAmendBusy] = useState(false);
  const [amendError, setAmendError] = useState<string | null>(null);

  // Edit Demographics State
  const [editingDetails, setEditingDetails] = useState(false);
  const [editName, setEditName] = useState('');
  const [editSex, setEditSex] = useState<SexOption>('Female');
  const [editPhone, setEditPhone] = useState('');
  const [editVillage, setEditVillage] = useState('');
  const [editEmergency, setEditEmergency] = useState('');
  const [editAllergies, setEditAllergies] = useState('');
  const [editCustomValues, setEditCustomValues] = useState<Record<string, string>>({});
  const [editSaveState, setEditSaveState] = useState<SaveLifecycleState>('idle');
  const [editSaveError, setEditSaveError] = useState<string | null>(null);

  const isDoc = isClinicalDoctor(currentUser);

  const loadRecord = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await dataService.getPatientRecord(patientId);
      setPatient(data.patient);
      setVisits(data.visits);
      setCanAccessClinical(Boolean(data.canAccessClinical && isDoc));
      setCustomFields(data.customFields ?? []);
      if (data.visits.length > 0) {
        setExpandedVisits((prev) => ({
          ...prev,
          [data.visits[0].id]: prev[data.visits[0].id] ?? true,
        }));
      }
    } catch (err) {
      setLoadError(
        err instanceof ServiceError ? err.message : 'Could not load patient record.'
      );
    } finally {
      setLoading(false);
    }
  }, [patientId, isDoc]);

  useEffect(() => {
    void loadRecord();
  }, [loadRecord, systemStatus.cloudReachable, systemStatus.syncedCount, systemStatus.pendingCount]);

  useEffect(() => {
    if (editSaveState === 'saved_local' && patient?.syncStatus === 'synced') {
      setEditSaveState('synced_cloud');
    }
  }, [editSaveState, patient?.syncStatus]);

  useEffect(() => {
    if (visitSaveState !== 'saved_local' || lastSavedVisitStatus !== 'finalized' || !lastSavedVisitId) {
      return;
    }
    const matchingVisit = visits.find((v) => v.id === lastSavedVisitId);
    if (matchingVisit?.syncStatus === 'synced') {
      setVisitSaveState('synced_cloud');
    }
  }, [visitSaveState, lastSavedVisitStatus, lastSavedVisitId, visits]);

  useEffect(() => {
    if (initialOpenVisit && canAccessClinical && !loading && patient) {
      const existingDraft = initialAppointmentId
        ? visits.find((v) => v.appointmentId === initialAppointmentId && v.status === 'draft')
        : undefined;
      if (existingDraft) {
        openEditDraftForm(existingDraft);
      } else {
        openAddVisitForm(initialAppointmentId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenVisit, initialAppointmentId, canAccessClinical, loading, patient?.id]);

  function openAddVisitForm(aptId: string | null = null) {
    setEditingDraftId(null);
    setLinkedAppointmentId(aptId);
    setVisitDate(new Date().toISOString().slice(0, 10));
    setPresentingComplaint('');
    setTemperatureC('');
    setBpSystolic('');
    setBpDiastolic('');
    setPulseBpm('');
    setSpo2Percent('');
    setRespiratoryRate('');
    setWeightKg('');
    setAssessment('');
    setTreatmentNotes('');
    setPrescriptions([emptyPrescriptionRow()]);
    setFollowUpDate('');
    setVisitCustomValues({});
    setVisitFieldErrors({});
    setVisitSaveState('idle');
    setVisitSaveError(null);
    setLastSavedVisitId(null);
    setShowVisitForm(true);
  }

  function openEditDraftForm(draft: Visit) {
    setEditingDraftId(draft.id);
    setLinkedAppointmentId(draft.appointmentId ?? null);
    setVisitDate(draft.visitDate);
    setPresentingComplaint(draft.presentingComplaint);
    setTemperatureC(draft.vitals.temperatureC);
    setBpSystolic(draft.vitals.bpSystolic);
    setBpDiastolic(draft.vitals.bpDiastolic);
    setPulseBpm(draft.vitals.pulseBpm);
    setSpo2Percent(draft.vitals.spo2Percent);
    setRespiratoryRate(draft.vitals.respiratoryRate);
    setWeightKg(draft.vitals.weightKg);
    setAssessment(draft.assessment);
    setTreatmentNotes(draft.treatmentNotes);
    setPrescriptions(
      draft.prescriptions.length > 0 ? draft.prescriptions : [emptyPrescriptionRow()]
    );
    setFollowUpDate(draft.followUpDate ?? '');
    setVisitCustomValues(draft.customValues ?? {});
    setVisitFieldErrors({});
    setVisitSaveState('idle');
    setVisitSaveError(null);
    setLastSavedVisitId(null);
    setShowVisitForm(true);
  }

  function validateVisit(targetStatus: 'draft' | 'finalized'): boolean {
    const errors: Record<string, string> = {};
    const nonEmptyRx = prescriptions.filter((p) => p.medicine.trim().length > 0);
    if (targetStatus === 'draft') {
      if (!presentingComplaint.trim() && !assessment.trim() && !treatmentNotes.trim() && nonEmptyRx.length === 0) {
        errors.presentingComplaint = 'Enter at least a presenting complaint or clinical note to save a draft.';
      }
    } else {
      if (!visitDate) errors.visitDate = 'Visit date is required.';
      if (!presentingComplaint.trim()) {
        errors.presentingComplaint = 'Enter presenting complaint.';
      }
      if (!assessment.trim()) {
        errors.assessment = 'Enter clinician assessment.';
      }
      if (!treatmentNotes.trim() && nonEmptyRx.length === 0) {
        errors.treatmentNotes = 'Enter treatment notes or add at least one prescription.';
      }
      const consultFields = customFields.filter((f) => f.stage === 'consultation');
      for (const cf of consultFields) {
        const val = (visitCustomValues[cf.id] ?? '').trim();
        if (cf.required && !val) {
          errors[`cf_${cf.id}`] = `"${cf.label}" is required.`;
        }
      }
    }
    setVisitFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function submitVisit(targetStatus: 'draft' | 'finalized') {
    if (!validateVisit(targetStatus)) return;
    setVisitSaveState('saving');
    setVisitSaveError(null);
    setLastSavedVisitStatus(targetStatus);

    const cleanedRx = prescriptions
      .filter((p) => p.medicine.trim().length > 0)
      .map((p) => ({
        ...p,
        medicine: p.medicine.trim(),
        dosage: p.dosage.trim(),
        frequency: p.frequency.trim(),
        duration: p.duration.trim(),
        instructions: p.instructions.trim(),
      }));

    const payload: VisitInput = {
      visitDate,
      presentingComplaint: presentingComplaint.trim(),
      vitals: {
        temperatureC: temperatureC.trim(),
        bpSystolic: bpSystolic.trim(),
        bpDiastolic: bpDiastolic.trim(),
        pulseBpm: pulseBpm.trim(),
        spo2Percent: spo2Percent.trim(),
        respiratoryRate: respiratoryRate.trim(),
        weightKg: weightKg.trim(),
      },
      assessment: assessment.trim(),
      treatmentNotes: treatmentNotes.trim(),
      prescriptions: cleanedRx,
      followUpDate: followUpDate || null,
      status: targetStatus,
      appointmentId: linkedAppointmentId,
      customValues: visitCustomValues,
    };

    try {
      const result = editingDraftId
        ? await dataService.updateDraftVisit(editingDraftId, payload)
        : await dataService.addVisit(patientId, payload);

      setLastSavedVisitId(result.visit.id);
      const refreshed = await dataService.getPatientRecord(patientId);
      setPatient(refreshed.patient);
      setVisits(refreshed.visits);
      const matchingVisit = refreshed.visits.find((v) => v.id === result.visit.id);
      if (targetStatus === 'draft') {
        setEditingDraftId(result.visit.id);
        setVisitSaveState('saved_local');
      } else {
        setEditingDraftId(null);
        setVisitSaveState(
          matchingVisit?.syncStatus === 'synced' ? 'synced_cloud' : 'saved_local'
        );
      }
      await onStatusRefresh();
      setActiveTab('visits');
    } catch (err) {
      if (err instanceof ServiceError && err.code === 'LOCAL_SERVER_UNAVAILABLE') {
        setVisitSaveState('error_local_unavailable');
      } else {
        setVisitSaveState('error_other');
        setVisitSaveError(err instanceof Error ? err.message : 'Could not save · Retry');
      }
      await onStatusRefresh();
    }
  }

  function openAmendmentPanel(visit: Visit) {
    setAmendingVisitId(visit.id);
    setAmendReason('');
    setAmendAssessment(visit.assessment);
    setAmendTreatment(visit.treatmentNotes);
    setAmendPrescriptions(
      visit.prescriptions.length > 0
        ? visit.prescriptions.map((p) => ({ ...p }))
        : [emptyPrescriptionRow()]
    );
    setAmendError(null);
  }

  async function submitAmendment(e: React.FormEvent) {
    e.preventDefault();
    if (!amendingVisitId) return;
    setAmendError(null);
    if (amendReason.trim().length < 3) {
      setAmendError('Enter a reason for this clinical amendment.');
      return;
    }

    const cleanedRx = amendPrescriptions.filter((p) => p.medicine.trim().length > 0);
    setAmendBusy(true);
    try {
      await dataService.amendVisit(amendingVisitId, {
        reason: amendReason.trim(),
        assessment: amendAssessment.trim() || undefined,
        treatmentNotes: amendTreatment.trim() || undefined,
        prescriptions: cleanedRx.length > 0 ? cleanedRx : undefined,
      });
      setAmendingVisitId(null);
      await loadRecord();
      await onStatusRefresh();
    } catch (err) {
      setAmendError(err instanceof ServiceError ? err.message : 'Could not record amendment.');
    } finally {
      setAmendBusy(false);
    }
  }

  function startEditingDemographics() {
    if (!patient) return;
    setEditName(patient.name);
    setEditSex(patient.sex);
    setEditPhone(patient.phone);
    setEditVillage(patient.village);
    setEditEmergency(patient.emergencyContact);
    setEditAllergies(patient.knownAllergies);
    setEditCustomValues(patient.customValues ?? {});
    setEditSaveState('idle');
    setEditSaveError(null);
    setEditingDetails(true);
  }

  async function submitDemographicsEdit() {
    if (!patient) return;
    setEditSaveState('saving');
    setEditSaveError(null);
    try {
      await dataService.updatePatient(patient.id, {
        name: editName.trim(),
        sex: editSex,
        phone: editPhone.replace(/\s+/g, '').trim(),
        village: editVillage.trim(),
        emergencyContact: editEmergency.trim(),
        ...(canAccessClinical ? { knownAllergies: editAllergies.trim() } : {}),
        customValues: editCustomValues,
      });

      const refreshed = await dataService.getPatientRecord(patient.id);
      setPatient(refreshed.patient);
      setEditSaveState(
        refreshed.patient.syncStatus === 'synced' ? 'synced_cloud' : 'saved_local'
      );
      await onStatusRefresh();
    } catch (err) {
      if (err instanceof ServiceError && err.code === 'LOCAL_SERVER_UNAVAILABLE') {
        setEditSaveState('error_local_unavailable');
      } else {
        setEditSaveState('error_other');
        setEditSaveError(err instanceof Error ? err.message : 'Could not save · Retry');
      }
      await onStatusRefresh();
    }
  }

  if (loading && !patient) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (loadError || !patient) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-red-900">
          {loadError || 'Patient record could not be loaded.'}
        </p>
        <div className="flex justify-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Back to patients
          </button>
          <button
            type="button"
            onClick={() => void loadRecord()}
            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const latestFinalizedVisit = visits.find((v) => v.status === 'finalized') ?? visits[0] ?? null;
  const registrationCustomFields = customFields.filter((f) => f.stage === 'patient_registration');
  const consultationCustomFields = customFields.filter((f) => f.stage === 'consultation');

  // Collect all previous prescriptions across finalized visits (including amended prescriptions)
  const previousPrescriptions: Array<{
    visitId: string;
    visitDate: string;
    prescribedBy: string;
    items: PrescriptionItem[];
    isAmendment?: boolean;
  }> = [];
  if (canAccessClinical) {
    for (const v of visits) {
      if (v.status !== 'finalized') continue;
      if (v.prescriptions && v.prescriptions.length > 0) {
        previousPrescriptions.push({
          visitId: v.id,
          visitDate: v.visitDate,
          prescribedBy: v.recordedByName,
          items: v.prescriptions,
        });
      }
      for (const amd of v.amendments ?? []) {
        if (amd.prescriptions && amd.prescriptions.length > 0) {
          previousPrescriptions.push({
            visitId: v.id,
            visitDate: amd.amendedAt.slice(0, 10),
            prescribedBy: `${amd.amendedByName} (Amendment)`,
            items: amd.prescriptions,
            isAmendment: true,
          });
        }
      }
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to patients</span>
        </button>
      </div>

      {/* Patient Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-2xl font-bold text-slate-900 tracking-tight">{patient.name}</h2>
              <SyncStatusLabel status={patient.syncStatus} />
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
              <span className="font-mono font-medium text-slate-800 tabular-nums">{patient.id}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{patient.ageDisplay}</span>
              <span aria-hidden="true">·</span>
              <span>{patient.sex}</span>
              <span aria-hidden="true">·</span>
              <span>{patient.village}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{patient.phone}</span>
            </div>
          </div>

          <div className="shrink-0">
            {canAccessClinical ? (
              <button
                type="button"
                onClick={() => openAddVisitForm(initialAppointmentId)}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap cursor-pointer"
              >
                <ClipboardPlus className="w-4 h-4" aria-hidden="true" />
                <span>Add visit / Start consultation</span>
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
                <Lock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span>Clinical actions restricted (Authorized Doctor role required)</span>
              </div>
            )}
          </div>
        </div>

        {/* Allergy Indicator ONLY visible to authorized clinical Doctors */}
        {canAccessClinical ? (
          patient.knownAllergies ? (
            <div
              role="note"
              className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 flex items-start gap-2.5 text-sm text-red-950"
            >
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-bold">Known allergy: </span>
                <span>{patient.knownAllergies}</span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500">Known allergies: None recorded</div>
          )
        ) : null}
      </section>

      {/* Doctor Consultation Form (Draft or Finalize + Structured Prescriptions) */}
      {showVisitForm && canAccessClinical && (
        <section
          aria-label="Clinical consultation workspace"
          className="bg-white border border-slate-300 rounded-xl p-5 sm:p-6 shadow-xs"
        >
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 mb-5">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                {editingDraftId ? 'Continue consultation draft' : 'New clinical consultation'}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Clinician: {currentUser.name} · Save as editable Draft or Finalize (finalized entries remain immutable with dated amendments).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowVisitForm(false)}
              aria-label="Close consultation form"
              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="visit-date" className="block text-sm font-medium text-slate-800 mb-1">
                  Visit date <span className="text-red-700">*</span>
                </label>
                <input
                  id="visit-date"
                  type="date"
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
                {visitFieldErrors.visitDate && (
                  <p className="mt-1 text-xs text-red-700">{visitFieldErrors.visitDate}</p>
                )}
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="visit-complaint"
                  className="block text-sm font-medium text-slate-800 mb-1"
                >
                  Presenting complaint <span className="text-red-700">*</span>
                </label>
                <input
                  id="visit-complaint"
                  type="text"
                  value={presentingComplaint}
                  onChange={(e) => setPresentingComplaint(e.target.value)}
                  placeholder="e.g. Fever with chills and dry cough for 3 days"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
                {visitFieldErrors.presentingComplaint && (
                  <p className="mt-1 text-xs text-red-700">
                    {visitFieldErrors.presentingComplaint}
                  </p>
                )}
              </div>
            </div>

            {/* Vitals */}
            <fieldset className="border border-slate-200 rounded-lg p-4 bg-slate-50/50">
              <legend className="px-2 text-xs font-semibold text-slate-700">
                Vitals (Optional · with clinical units)
              </legend>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-1">
                <div>
                  <label htmlFor="v-temp" className="block text-xs font-medium text-slate-700 mb-1">
                    Temp (°C)
                  </label>
                  <input
                    id="v-temp"
                    type="text"
                    value={temperatureC}
                    onChange={(e) => setTemperatureC(e.target.value)}
                    placeholder="37.0"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="v-bps" className="block text-xs font-medium text-slate-700 mb-1">
                    BP Systolic (mmHg)
                  </label>
                  <input
                    id="v-bps"
                    type="text"
                    value={bpSystolic}
                    onChange={(e) => setBpSystolic(e.target.value)}
                    placeholder="120"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="v-bpd" className="block text-xs font-medium text-slate-700 mb-1">
                    BP Diastolic (mmHg)
                  </label>
                  <input
                    id="v-bpd"
                    type="text"
                    value={bpDiastolic}
                    onChange={(e) => setBpDiastolic(e.target.value)}
                    placeholder="80"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="v-pulse" className="block text-xs font-medium text-slate-700 mb-1">
                    Pulse (bpm)
                  </label>
                  <input
                    id="v-pulse"
                    type="text"
                    value={pulseBpm}
                    onChange={(e) => setPulseBpm(e.target.value)}
                    placeholder="78"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="v-spo2" className="block text-xs font-medium text-slate-700 mb-1">
                    SpO₂ (%)
                  </label>
                  <input
                    id="v-spo2"
                    type="text"
                    value={spo2Percent}
                    onChange={(e) => setSpo2Percent(e.target.value)}
                    placeholder="98"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="v-wt" className="block text-xs font-medium text-slate-700 mb-1">
                    Weight (kg)
                  </label>
                  <input
                    id="v-wt"
                    type="text"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    placeholder="60.5"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums"
                  />
                </div>
              </div>
              <div className="mt-3 max-w-44">
                <label htmlFor="v-rr" className="block text-xs font-medium text-slate-700 mb-1">
                  Respiratory rate (/min)
                </label>
                <input
                  id="v-rr"
                  type="text"
                  value={respiratoryRate}
                  onChange={(e) => setRespiratoryRate(e.target.value)}
                  placeholder="18"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums"
                />
              </div>
            </fieldset>

            {/* Hospital Custom Consultation Fields */}
            {consultationCustomFields.length > 0 && (
              <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  Hospital clinical fields
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {consultationCustomFields.map((cf) => (
                    <div key={cf.id}>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {cf.label}
                        {cf.unit ? ` (${cf.unit})` : ''}
                        {cf.required && <span className="text-red-700"> *</span>}
                      </label>
                      {cf.type === 'select' ? (
                        <select
                          value={visitCustomValues[cf.id] ?? ''}
                          onChange={(e) =>
                            setVisitCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        >
                          <option value="">Select…</option>
                          {(cf.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : cf.type === 'boolean' ? (
                        <select
                          value={visitCustomValues[cf.id] ?? ''}
                          onChange={(e) =>
                            setVisitCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                        >
                          <option value="">Select…</option>
                          <option value="Yes">Yes</option>
                          <option value="No">No</option>
                        </select>
                      ) : (
                        <div className="relative flex items-center">
                          <input
                            type={cf.type === 'number' ? 'number' : cf.type === 'date' ? 'date' : 'text'}
                            step={cf.type === 'number' ? 'any' : undefined}
                            value={visitCustomValues[cf.id] ?? ''}
                            onChange={(e) =>
                              setVisitCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                            }
                            className={`w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm ${
                              cf.unit && cf.type !== 'date' ? 'pr-16' : ''
                            }`}
                          />
                          {cf.unit && cf.type !== 'date' && (
                            <span className="absolute right-2.5 text-xs font-mono text-slate-500 pointer-events-none">
                              {cf.unit}
                            </span>
                          )}
                        </div>
                      )}
                      {visitFieldErrors[`cf_${cf.id}`] && (
                        <p className="mt-1 text-xs text-red-700">{visitFieldErrors[`cf_${cf.id}`]}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="visit-assessment"
                className="block text-sm font-medium text-slate-800 mb-1"
              >
                Clinician assessment &amp; diagnosis <span className="text-red-700">*</span>
              </label>
              <textarea
                id="visit-assessment"
                rows={2}
                value={assessment}
                onChange={(e) => setAssessment(e.target.value)}
                placeholder="Clinical findings and working diagnosis"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
              />
              {visitFieldErrors.assessment && (
                <p className="mt-1 text-xs text-red-700">{visitFieldErrors.assessment}</p>
              )}
            </div>

            {/* Structured Assigned Prescriptions Builder */}
            <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/40">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Pill className="w-4 h-4 text-teal-700" aria-hidden="true" />
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                    Assigned prescriptions
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setPrescriptions((prev) => [...prev, emptyPrescriptionRow()])}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add medicine</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {prescriptions.map((rx, idx) => (
                  <div
                    key={rx.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start bg-white border border-slate-200 rounded-lg p-2.5"
                  >
                    <input
                      type="text"
                      aria-label={`Medicine ${idx + 1}`}
                      value={rx.medicine}
                      onChange={(e) =>
                        setPrescriptions((prev) =>
                          prev.map((row) => (row.id === rx.id ? { ...row, medicine: e.target.value } : row))
                        )
                      }
                      placeholder="Medicine (e.g. Tab. Amoxicillin)"
                      className="sm:col-span-3 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      aria-label={`Dosage ${idx + 1}`}
                      value={rx.dosage}
                      onChange={(e) =>
                        setPrescriptions((prev) =>
                          prev.map((row) => (row.id === rx.id ? { ...row, dosage: e.target.value } : row))
                        )
                      }
                      placeholder="Dosage (500 mg)"
                      className="sm:col-span-2 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      aria-label={`Frequency ${idx + 1}`}
                      value={rx.frequency}
                      onChange={(e) =>
                        setPrescriptions((prev) =>
                          prev.map((row) => (row.id === rx.id ? { ...row, frequency: e.target.value } : row))
                        )
                      }
                      placeholder="Freq (1-0-1)"
                      className="sm:col-span-2 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      aria-label={`Duration ${idx + 1}`}
                      value={rx.duration}
                      onChange={(e) =>
                        setPrescriptions((prev) =>
                          prev.map((row) => (row.id === rx.id ? { ...row, duration: e.target.value } : row))
                        )
                      }
                      placeholder="Duration (5 days)"
                      className="sm:col-span-2 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      aria-label={`Instructions ${idx + 1}`}
                      value={rx.instructions}
                      onChange={(e) =>
                        setPrescriptions((prev) =>
                          prev.map((row) =>
                            row.id === rx.id ? { ...row, instructions: e.target.value } : row
                          )
                        )
                      }
                      placeholder="After food / notes"
                      className="sm:col-span-2 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        aria-label="Remove prescription row"
                        onClick={() =>
                          setPrescriptions((prev) =>
                            prev.length > 1 ? prev.filter((r) => r.id !== rx.id) : [emptyPrescriptionRow()]
                          )
                        }
                        className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label
                  htmlFor="visit-treatment"
                  className="block text-sm font-medium text-slate-800 mb-1"
                >
                  Treatment &amp; follow-up advice <span className="text-red-700">*</span>
                </label>
                <textarea
                  id="visit-treatment"
                  rows={2}
                  value={treatmentNotes}
                  onChange={(e) => setTreatmentNotes(e.target.value)}
                  placeholder="Clinical plan, investigations ordered, and patient counselling"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
                {visitFieldErrors.treatmentNotes && (
                  <p className="mt-1 text-xs text-red-700">{visitFieldErrors.treatmentNotes}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="visit-followup"
                  className="block text-sm font-medium text-slate-800 mb-1"
                >
                  Follow-up date <span className="text-xs font-normal text-slate-500">(Optional)</span>
                </label>
                <input
                  id="visit-followup"
                  type="date"
                  value={followUpDate}
                  onChange={(e) => setFollowUpDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <SaveLifecycleBanner
              state={visitSaveState}
              errorMessage={visitSaveError}
              onRetry={() => void submitVisit(lastSavedVisitStatus)}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowVisitForm(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={visitSaveState === 'saving'}
                  onClick={() => void submitVisit('draft')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                >
                  <FileEdit className="w-4 h-4 text-slate-600" aria-hidden="true" />
                  <span>Save as draft</span>
                </button>
                <button
                  type="button"
                  disabled={visitSaveState === 'saving'}
                  onClick={() => void submitVisit('finalized')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                >
                  <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                  <span>{visitSaveState === 'saving' ? 'Saving…' : 'Finalize consultation'}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6" role="tablist">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'visits', label: `Visit history (${visits.length})` },
            { id: 'details', label: 'Patient details & history' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={activeTab === tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === tab.id
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Overview */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 space-y-6">
            <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
              <h3 className="text-base font-semibold text-slate-900">Most recent clinical encounter</h3>
              {!canAccessClinical ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex items-start gap-3 text-sm text-slate-700">
                  <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-slate-900">Clinical notes restricted</p>
                    <p className="text-xs text-slate-600 mt-1">
                      Only an authorized Doctor treating this patient can view allergies, vitals, diagnoses, or prescriptions. Receptionist and Administrator-only roles do not have access to clinical notes.
                    </p>
                  </div>
                </div>
              ) : latestFinalizedVisit ? (
                <div className="space-y-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {latestFinalizedVisit.presentingComplaint}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {formatShortDate(latestFinalizedVisit.visitDate)} · {latestFinalizedVisit.status === 'draft' ? 'Draft' : 'Finalized'} · {latestFinalizedVisit.recordedByName}
                      </p>
                    </div>
                    <SyncStatusLabel status={latestFinalizedVisit.syncStatus} />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                    <div>
                      <div className="text-xs text-slate-500">BP</div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {latestFinalizedVisit.vitals.bpSystolic && latestFinalizedVisit.vitals.bpDiastolic
                          ? `${latestFinalizedVisit.vitals.bpSystolic}/${latestFinalizedVisit.vitals.bpDiastolic} mmHg`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Temp</div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {latestFinalizedVisit.vitals.temperatureC ? `${latestFinalizedVisit.vitals.temperatureC} °C` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Pulse</div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {latestFinalizedVisit.vitals.pulseBpm ? `${latestFinalizedVisit.vitals.pulseBpm} bpm` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">SpO₂</div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {latestFinalizedVisit.vitals.spo2Percent ? `${latestFinalizedVisit.vitals.spo2Percent} %` : '—'}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-600">Clinician assessment</h4>
                      <p className="text-slate-900 mt-0.5 leading-relaxed">{latestFinalizedVisit.assessment}</p>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold text-slate-600">Treatment advice</h4>
                      <p className="text-slate-900 mt-0.5 leading-relaxed">
                        {latestFinalizedVisit.treatmentNotes}
                      </p>
                    </div>
                    {latestFinalizedVisit.followUpDate && (
                      <p className="text-xs font-medium text-teal-800 pt-1 tabular-nums">
                        Follow-up scheduled: {formatShortDate(latestFinalizedVisit.followUpDate)}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-600">
                  No clinical visits recorded for this patient yet.
                </p>
              )}
            </section>

            {/* Previous Prescriptions Summary (Doctor Only) */}
            {canAccessClinical && (
              <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center gap-2">
                  <Pill className="w-4 h-4 text-teal-700" aria-hidden="true" />
                  <h3 className="text-base font-semibold text-slate-900">Previous prescriptions</h3>
                </div>
                {previousPrescriptions.length === 0 ? (
                  <p className="text-sm text-slate-600">No structured prescriptions recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-200 text-xs">
                    {previousPrescriptions.map((group, i) => (
                      <div key={`${group.visitId}-${i}`} className="py-3 space-y-1.5">
                        <div className="flex items-center justify-between text-slate-500">
                          <span className="font-semibold text-slate-800">
                            {formatShortDate(group.visitDate)} · {group.visitId}
                          </span>
                          <span>{group.prescribedBy}</span>
                        </div>
                        <ul className="space-y-1">
                          {group.items.map((item) => (
                            <li key={item.id} className="text-slate-800">
                              <span className="font-semibold">{item.medicine}</span>
                              {item.dosage ? ` · ${item.dosage}` : ''}
                              {item.frequency ? ` · ${item.frequency}` : ''}
                              {item.duration ? ` · ${item.duration}` : ''}
                              {item.instructions ? ` (${item.instructions})` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Contact & summary</h3>
            <dl className="divide-y divide-slate-200 text-sm">
              <div className="py-2.5">
                <dt className="text-xs text-slate-500">Village / address</dt>
                <dd className="font-medium text-slate-900 mt-0.5">{patient.village}</dd>
              </div>
              <div className="py-2.5">
                <dt className="text-xs text-slate-500">Phone number</dt>
                <dd className="font-mono text-slate-900 mt-0.5 tabular-nums">{patient.phone}</dd>
              </div>
              <div className="py-2.5">
                <dt className="text-xs text-slate-500">Emergency contact</dt>
                <dd className="text-slate-900 mt-0.5">
                  {patient.emergencyContact || 'Not provided'}
                </dd>
              </div>
              <div className="py-2.5">
                <dt className="text-xs text-slate-500">Record version</dt>
                <dd className="font-mono text-xs text-slate-700 mt-0.5 tabular-nums">
                  v{patient.version} · Updated {formatTimestamp(patient.updatedAt)}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      )}

      {/* Tab 2: Visit History (Draft / Finalized + Preserved Original + Dated Amendments) */}
      {activeTab === 'visits' && (
        <section className="space-y-3">
          {!canAccessClinical ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 flex items-start gap-3 text-sm text-slate-700">
              <Lock className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h3 className="font-semibold text-slate-900">
                  Clinical visit history is restricted to authorized Doctors
                </h3>
                <p className="text-slate-600 mt-1">
                  To protect patient confidentiality, Receptionists and Administrator-only accounts manage scheduling and demographic details without viewing diagnoses, vitals, or prescriptions.
                </p>
              </div>
            </div>
          ) : visits.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">No visits recorded for this patient yet.</p>
              <button
                type="button"
                onClick={() => openAddVisitForm(initialAppointmentId)}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 cursor-pointer"
              >
                Start first consultation
              </button>
            </div>
          ) : (
            visits.map((v) => {
              const isOpen = !!expandedVisits[v.id];
              const isOwnDraft = v.status === 'draft' && v.recordedById === currentUser.id;
              return (
                <article
                  key={v.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedVisits((prev) => ({ ...prev, [v.id]: !prev[v.id] }))
                    }
                    className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-left hover:bg-slate-50/70 cursor-pointer"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-semibold text-slate-900 text-sm">
                          {v.presentingComplaint || 'Draft consultation'}
                        </span>
                        <span className="text-xs font-mono text-slate-500 tabular-nums">{v.id}</span>
                        <span
                          className={`text-xs font-semibold ${
                            v.status === 'draft' ? 'text-amber-700' : 'text-teal-800'
                          }`}
                        >
                          {v.status === 'draft' ? '· Draft (Editable)' : '· Finalized'}
                        </span>
                        {(v.amendments?.length ?? 0) > 0 && (
                          <span className="text-xs font-medium text-slate-600">
                            · {v.amendments!.length} amendment(s)
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-1 tabular-nums">
                        {formatShortDate(v.visitDate)} · {v.recordedByName} ({v.recordedByRole}) ·{' '}
                        {formatTimestamp(v.recordedAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-4">
                      {v.status === 'finalized' && <SyncStatusLabel status={v.syncStatus} />}
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-slate-500" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500" aria-hidden="true" />
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-5 pb-5 pt-3 border-t border-slate-200 space-y-4 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                          {v.status === 'finalized' ? 'Original Finalized Entry (Preserved)' : 'Consultation Draft'}
                        </span>
                        <div className="flex items-center gap-2">
                          {isOwnDraft && (
                            <button
                              type="button"
                              onClick={() => openEditDraftForm(v)}
                              className="inline-flex items-center gap-1 rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-900 hover:bg-teal-100 cursor-pointer"
                            >
                              <FileEdit className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Edit / Finalize draft</span>
                            </button>
                          )}
                          {v.status === 'finalized' && (
                            <button
                              type="button"
                              onClick={() => openAmendmentPanel(v)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Add amendment</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
                        <div>
                          <div className="text-xs text-slate-500">Temp</div>
                          <div className="font-mono font-medium tabular-nums">
                            {v.vitals.temperatureC ? `${v.vitals.temperatureC} °C` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">BP</div>
                          <div className="font-mono font-medium tabular-nums">
                            {v.vitals.bpSystolic && v.vitals.bpDiastolic
                              ? `${v.vitals.bpSystolic}/${v.vitals.bpDiastolic} mmHg`
                              : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Pulse</div>
                          <div className="font-mono font-medium tabular-nums">
                            {v.vitals.pulseBpm ? `${v.vitals.pulseBpm} bpm` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">SpO₂</div>
                          <div className="font-mono font-medium tabular-nums">
                            {v.vitals.spo2Percent ? `${v.vitals.spo2Percent} %` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Resp rate</div>
                          <div className="font-mono font-medium tabular-nums">
                            {v.vitals.respiratoryRate ? `${v.vitals.respiratoryRate} /min` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Weight</div>
                          <div className="font-mono font-medium tabular-nums">
                            {v.vitals.weightKg ? `${v.vitals.weightKg} kg` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500">Follow-up</div>
                          <div className="font-medium tabular-nums">
                            {v.followUpDate ? formatShortDate(v.followUpDate) : 'None'}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-600">Clinician assessment</h4>
                          <p className="mt-1 text-slate-900 leading-relaxed">{v.assessment || '—'}</p>
                        </div>
                        <div>
                          <h4 className="text-xs font-semibold text-slate-600">Treatment advice</h4>
                          <p className="mt-1 text-slate-900 leading-relaxed">{v.treatmentNotes || '—'}</p>
                        </div>
                      </div>

                      {v.prescriptions && v.prescriptions.length > 0 && (
                        <div className="border-t border-slate-200 pt-3">
                          <h4 className="text-xs font-semibold text-slate-600 mb-2">
                            Assigned prescriptions
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            {v.prescriptions.map((rx) => (
                              <div key={rx.id} className="border border-slate-200 rounded-md p-2.5 bg-slate-50/70">
                                <div className="font-semibold text-slate-900">
                                  {rx.medicine} {rx.dosage ? `· ${rx.dosage}` : ''}
                                </div>
                                <div className="text-slate-600 mt-0.5">
                                  {[rx.frequency, rx.duration, rx.instructions].filter(Boolean).join(' · ')}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {v.customValues && Object.keys(v.customValues).length > 0 && (
                        <div className="border-t border-slate-200 pt-3">
                          <h4 className="text-xs font-semibold text-slate-600 mb-1.5">
                            Hospital clinical fields
                          </h4>
                          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
                            {Object.entries(v.customValues).map(([fieldId, val]) => {
                              const def = customFields.find((f) => f.id === fieldId);
                              return (
                                <div key={fieldId}>
                                  <span className="text-slate-500">{def?.label ?? fieldId}: </span>
                                  <span className="font-semibold text-slate-900">
                                    {val}
                                    {def?.unit ? ` ${def.unit}` : ''}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Dated Amendments History */}
                      {v.amendments && v.amendments.length > 0 && (
                        <div className="border-t border-amber-200 bg-amber-50/50 rounded-lg p-3.5 space-y-3">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950 uppercase tracking-wide">
                            <History className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                            <span>Dated clinical amendments ({v.amendments.length})</span>
                          </div>
                          <div className="space-y-2.5">
                            {v.amendments.map((amd) => (
                              <div key={amd.id} className="bg-white border border-amber-200 rounded-md p-3 text-xs space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                                  <span className="font-semibold text-slate-900">
                                    Amended by {amd.amendedByName} · Changed: {amd.fieldChanged}
                                  </span>
                                  <span className="tabular-nums">{formatTimestamp(amd.amendedAt)}</span>
                                </div>
                                <p className="text-amber-900 font-medium">Reason: {amd.reason}</p>
                                {amd.assessment && (
                                  <p className="text-slate-800">
                                    <span className="font-semibold">Updated assessment:</span> {amd.assessment}
                                  </p>
                                )}
                                {amd.treatmentNotes && (
                                  <p className="text-slate-800">
                                    <span className="font-semibold">Updated treatment:</span> {amd.treatmentNotes}
                                  </p>
                                )}
                                {amd.prescriptions && amd.prescriptions.length > 0 && (
                                  <div className="text-slate-800">
                                    <span className="font-semibold">Amended Rx: </span>
                                    {amd.prescriptions
                                      .map((p) => `${p.medicine} ${p.dosage} (${p.frequency})`)
                                      .join('; ')}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Inline Amendment Form */}
                      {amendingVisitId === v.id && (
                        <form
                          onSubmit={submitAmendment}
                          className="border border-slate-300 bg-slate-50 rounded-lg p-4 space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                              Record dated clinical amendment (original entry stays preserved)
                            </h4>
                            <button
                              type="button"
                              onClick={() => setAmendingVisitId(null)}
                              className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Reason for correction <span className="text-red-700">*</span>
                            </label>
                            <input
                              type="text"
                              value={amendReason}
                              onChange={(e) => setAmendReason(e.target.value)}
                              placeholder="e.g. Lab culture result received; adjusted antibiotic"
                              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                            />
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-medium text-slate-700 mb-1">
                                Amended assessment
                              </label>
                              <textarea
                                rows={2}
                                value={amendAssessment}
                                onChange={(e) => setAmendAssessment(e.target.value)}
                                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-slate-700 mb-1">
                                Amended treatment notes
                              </label>
                              <textarea
                                rows={2}
                                value={amendTreatment}
                                onChange={(e) => setAmendTreatment(e.target.value)}
                                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-slate-700">Amended prescription</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setAmendPrescriptions((prev) => [...prev, emptyPrescriptionRow()])
                                }
                                className="text-xs font-semibold text-teal-800 cursor-pointer"
                              >
                                + Add medicine
                              </button>
                            </div>
                            {amendPrescriptions.map((rx) => (
                              <div key={rx.id} className="grid grid-cols-4 gap-2">
                                <input
                                  type="text"
                                  value={rx.medicine}
                                  onChange={(e) =>
                                    setAmendPrescriptions((prev) =>
                                      prev.map((r) => (r.id === rx.id ? { ...r, medicine: e.target.value } : r))
                                    )
                                  }
                                  placeholder="Medicine"
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                />
                                <input
                                  type="text"
                                  value={rx.dosage}
                                  onChange={(e) =>
                                    setAmendPrescriptions((prev) =>
                                      prev.map((r) => (r.id === rx.id ? { ...r, dosage: e.target.value } : r))
                                    )
                                  }
                                  placeholder="Dosage"
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                />
                                <input
                                  type="text"
                                  value={rx.frequency}
                                  onChange={(e) =>
                                    setAmendPrescriptions((prev) =>
                                      prev.map((r) => (r.id === rx.id ? { ...r, frequency: e.target.value } : r))
                                    )
                                  }
                                  placeholder="Frequency"
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                />
                                <input
                                  type="text"
                                  value={rx.duration}
                                  onChange={(e) =>
                                    setAmendPrescriptions((prev) =>
                                      prev.map((r) => (r.id === rx.id ? { ...r, duration: e.target.value } : r))
                                    )
                                  }
                                  placeholder="Duration"
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                />
                              </div>
                            ))}
                          </div>

                          {amendError && <p className="text-xs text-red-700">{amendError}</p>}

                          <div className="flex justify-end gap-2">
                            <button
                              type="submit"
                              disabled={amendBusy}
                              className="rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                            >
                              {amendBusy ? 'Recording…' : 'Save dated amendment'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {/* Tab 3: Patient Details & Demographic Change History */}
      {activeTab === 'details' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200 mb-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Demographic details</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Last modified by {patient.updatedByName} ({patient.updatedByRole}) on{' '}
                  {formatTimestamp(patient.updatedAt)}
                </p>
              </div>
              {!editingDetails && (
                <button
                  type="button"
                  onClick={startEditingDemographics}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Edit details</span>
                </button>
              )}
            </div>

            {!editingDetails ? (
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Patient ID</dt>
                  <dd className="font-mono font-medium text-slate-900 mt-0.5">{patient.id}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Full name</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">{patient.name}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Date of birth / Age</dt>
                  <dd className="text-slate-900 mt-0.5 tabular-nums">
                    {patient.dateOfBirth
                      ? `${formatShortDate(patient.dateOfBirth)} (${patient.ageDisplay})`
                      : patient.ageDisplay}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Sex</dt>
                  <dd className="text-slate-900 mt-0.5">{patient.sex}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Phone number</dt>
                  <dd className="font-mono text-slate-900 mt-0.5 tabular-nums">{patient.phone}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Village / address</dt>
                  <dd className="text-slate-900 mt-0.5">{patient.village}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Emergency contact</dt>
                  <dd className="text-slate-900 mt-0.5">
                    {patient.emergencyContact || 'Not recorded'}
                  </dd>
                </div>
                {canAccessClinical && (
                  <div>
                    <dt className="text-xs text-slate-500">Known allergies</dt>
                    <dd className="text-slate-900 mt-0.5">
                      {patient.knownAllergies || 'None recorded'}
                    </dd>
                  </div>
                )}
                {registrationCustomFields.map((cf) => {
                  const val = patient.customValues?.[cf.id];
                  return (
                    <div key={cf.id}>
                      <dt className="text-xs text-slate-500">{cf.label}</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {val ? `${val}${cf.unit ? ` ${cf.unit}` : ''}` : 'Not recorded'}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitDemographicsEdit();
                }}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="edit-name" className="block text-sm font-medium text-slate-800 mb-1">
                      Full name <span className="text-red-700">*</span>
                    </label>
                    <input
                      id="edit-name"
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-sex" className="block text-sm font-medium text-slate-800 mb-1">
                      Sex <span className="text-red-700">*</span>
                    </label>
                    <select
                      id="edit-sex"
                      value={editSex}
                      onChange={(e) => setEditSex(e.target.value as SexOption)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm"
                    >
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="edit-phone" className="block text-sm font-medium text-slate-800 mb-1">
                      Phone number <span className="text-red-700">*</span>
                    </label>
                    <input
                      id="edit-phone"
                      type="tel"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-village" className="block text-sm font-medium text-slate-800 mb-1">
                      Village / address <span className="text-red-700">*</span>
                    </label>
                    <input
                      id="edit-village"
                      type="text"
                      value={editVillage}
                      onChange={(e) => setEditVillage(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-emergency" className="block text-sm font-medium text-slate-800 mb-1">
                      Emergency contact
                    </label>
                    <input
                      id="edit-emergency"
                      type="text"
                      value={editEmergency}
                      onChange={(e) => setEditEmergency(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  {canAccessClinical && (
                    <div>
                      <label htmlFor="edit-allergies" className="block text-sm font-medium text-slate-800 mb-1">
                        Known allergies
                      </label>
                      <input
                        id="edit-allergies"
                        type="text"
                        value={editAllergies}
                        onChange={(e) => setEditAllergies(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                      />
                    </div>
                  )}
                  {registrationCustomFields.map((cf) => (
                    <div key={cf.id}>
                      <label className="block text-sm font-medium text-slate-800 mb-1">
                        {cf.label}
                        {cf.unit ? ` (${cf.unit})` : ''}
                      </label>
                      {cf.type === 'select' ? (
                        <select
                          value={editCustomValues[cf.id] ?? ''}
                          onChange={(e) =>
                            setEditCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm"
                        >
                          <option value="">Select…</option>
                          {(cf.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : cf.type === 'boolean' ? (
                        <select
                          value={editCustomValues[cf.id] ?? ''}
                          onChange={(e) =>
                            setEditCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm"
                        >
                          <option value="">Select…</option>
                          <option value="Yes">Yes</option>
                          <option value="No">No</option>
                        </select>
                      ) : (
                        <div className="relative flex items-center">
                          <input
                            type={cf.type === 'number' ? 'number' : cf.type === 'date' ? 'date' : 'text'}
                            step={cf.type === 'number' ? 'any' : undefined}
                            value={editCustomValues[cf.id] ?? ''}
                            onChange={(e) =>
                              setEditCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                            }
                            className={`w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm ${
                              cf.unit && cf.type !== 'date' ? 'pr-16' : ''
                            }`}
                          />
                          {cf.unit && cf.type !== 'date' && (
                            <span className="absolute right-3 text-xs font-mono text-slate-500 pointer-events-none">
                              {cf.unit}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <SaveLifecycleBanner
                  state={editSaveState}
                  errorMessage={editSaveError}
                  onRetry={() => void submitDemographicsEdit()}
                />

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingDetails(false)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {editSaveState === 'saved_local' || editSaveState === 'synced_cloud' ? 'Done' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={editSaveState === 'saving'}
                    className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                  >
                    {editSaveState === 'saving' ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Demographic Change History */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-slate-600" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900">Demographic change history</h3>
            </div>
            {!patient.demographicHistory || patient.demographicHistory.length === 0 ? (
              <p className="text-xs text-slate-500">
                No demographic edits recorded since registration. All future changes to name, phone, or address will be logged here.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 text-xs">
                {patient.demographicHistory.map((entry) => (
                  <div key={entry.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between text-slate-600">
                      <span className="font-semibold text-slate-900">
                        Updated by {entry.changedByName} ({entry.changedByRole})
                      </span>
                      <span className="tabular-nums">{formatTimestamp(entry.changedAt)}</span>
                    </div>
                    <ul className="space-y-0.5 text-slate-700">
                      {entry.changes.map((c, idx) => (
                        <li key={idx}>
                          <span className="font-medium">{c.field}:</span>{' '}
                          <span className="line-through text-slate-400">{c.from}</span> →{' '}
                          <span className="font-semibold text-slate-900">{c.to}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
