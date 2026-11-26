import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import {
  dataService,
  formatShortDate,
  isClinicalDoctor,
  ServiceError,
} from '../services/dataService.ts';
import type {
  CustomFieldDefinition,
  Patient,
  PatientInput,
  SaveLifecycleState,
  SexOption,
  StaffUser,
  SystemStatus,
} from '../types.ts';
import { SaveLifecycleBanner, SyncStatusLabel } from './StatusIndicator.tsx';

interface PatientsScreenProps {
  currentUser: StaffUser;
  systemStatus: SystemStatus;
  initialQuery?: string;
  initialOpenRegister?: boolean;
  onConsumeInitialFlags: () => void;
  onOpenPatientRecord: (patientId: string) => void;
  onStatusRefresh: () => Promise<void>;
}

const PAGE_SIZE = 7;

export function PatientsScreen({
  currentUser,
  systemStatus,
  initialQuery = '',
  initialOpenRegister = false,
  onConsumeInitialFlags,
  onOpenPatientRecord,
  onStatusRefresh,
}: PatientsScreenProps) {
  const isDoc = isClinicalDoctor(currentUser);

  const [query, setQuery] = useState(initialQuery);
  const [statusFilter, setStatusFilter] = useState<'all' | 'synced' | 'pending' | 'attention'>('all');
  const [page, setPage] = useState(1);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);

  // Registration Form State
  const [showRegister, setShowRegister] = useState(initialOpenRegister);
  const [name, setName] = useState('');
  const [dobUnknown, setDobUnknown] = useState(false);
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [estimatedAge, setEstimatedAge] = useState('');
  const [sex, setSex] = useState<SexOption>('Female');
  const [phone, setPhone] = useState('');
  const [village, setVillage] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [knownAllergies, setKnownAllergies] = useState('');
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveState, setSaveState] = useState<SaveLifecycleState>('idle');
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [lastCreatedPatientId, setLastCreatedPatientId] = useState<string | null>(null);

  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
    if (initialOpenRegister) setShowRegister(true);
    if (initialQuery || initialOpenRegister) onConsumeInitialFlags();
  }, [initialQuery, initialOpenRegister, onConsumeInitialFlags]);

  const fetchPatients = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, cfRes] = await Promise.all([
        dataService.listPatients({
          query,
          status: statusFilter,
          page,
          pageSize: PAGE_SIZE,
        }),
        dataService.listCustomFields().catch(() => ({ customFields: [] })),
      ]);
      setPatients(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setCustomFields(cfRes.customFields.filter((f) => f.stage === 'patient_registration'));
    } catch (err) {
      if (err instanceof ServiceError) {
        setLoadError(err.message);
      } else {
        setLoadError('Unable to reach hospital server to load patients.');
      }
    } finally {
      setLoading(false);
    }
  }, [query, statusFilter, page]);

  useEffect(() => {
    void fetchPatients();
  }, [
    fetchPatients,
    systemStatus.localServerReachable,
    systemStatus.cloudReachable,
    systemStatus.pendingCount,
    systemStatus.syncedCount,
  ]);

  useEffect(() => {
    if (saveState !== 'saved_local' || !lastCreatedPatientId) return;
    const match = patients.find((p) => p.id === lastCreatedPatientId);
    if (match?.syncStatus === 'synced') {
      setSaveState('synced_cloud');
    }
  }, [patients, saveState, lastCreatedPatientId]);

  function resetRegisterForm() {
    setName('');
    setDobUnknown(false);
    setDateOfBirth('');
    setEstimatedAge('');
    setSex('Female');
    setPhone('');
    setVillage('');
    setEmergencyContact('');
    setKnownAllergies('');
    setCustomValues({});
    setFieldErrors({});
    setSaveState('idle');
    setSaveErrorMsg(null);
    setLastCreatedPatientId(null);
  }

  function validateForm(): boolean {
    const errors: Record<string, string> = {};
    if (name.trim().length < 2) {
      errors.name = 'Enter patient full name (at least 2 characters).';
    }
    if (!dobUnknown) {
      if (!dateOfBirth) {
        errors.dateOfBirth = 'Select date of birth, or choose estimated age.';
      } else if (new Date(dateOfBirth) > new Date()) {
        errors.dateOfBirth = 'Date of birth cannot be in the future.';
      }
    } else {
      const ageNum = Number(estimatedAge);
      if (!estimatedAge || Number.isNaN(ageNum) || ageNum < 0 || ageNum > 125) {
        errors.estimatedAge = 'Enter estimated age between 0 and 125.';
      }
    }
    const cleanPhone = phone.replace(/\s+/g, '');
    if (!/^\d{10}$/.test(cleanPhone)) {
      errors.phone = 'Enter a valid 10-digit phone number.';
    }
    if (!village.trim()) {
      errors.village = 'Enter village or residential address.';
    }
    for (const cf of customFields) {
      const val = (customValues[cf.id] ?? '').trim();
      if (cf.required && !val) {
        errors[`cf_${cf.id}`] = `"${cf.label}" is required.`;
      } else if (val && cf.type === 'number' && Number.isNaN(Number(val))) {
        errors[`cf_${cf.id}`] = `"${cf.label}" must be a number.`;
      }
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function submitRegistration() {
    if (!validateForm()) return;

    setSaveState('saving');
    setSaveErrorMsg(null);

    const payload: PatientInput = {
      name: name.trim(),
      dateOfBirth: dobUnknown ? null : dateOfBirth,
      estimatedAge: dobUnknown ? Number(estimatedAge) : null,
      sex,
      phone: phone.replace(/\s+/g, '').trim(),
      village: village.trim(),
      emergencyContact: emergencyContact.trim(),
      knownAllergies: isDoc ? knownAllergies.trim() : '',
      customValues,
    };

    try {
      const created = await dataService.registerPatient(payload);
      setLastCreatedPatientId(created.patient.id);
      setSaveState(created.patient.syncStatus === 'synced' ? 'synced_cloud' : 'saved_local');

      await onStatusRefresh();
      await fetchPatients();
    } catch (err) {
      if (err instanceof ServiceError && err.code === 'LOCAL_SERVER_UNAVAILABLE') {
        setSaveState('error_local_unavailable');
      } else {
        setSaveState('error_other');
        setSaveErrorMsg(err instanceof Error ? err.message : 'Could not save · Retry');
      }
      await onStatusRefresh();
    }
  }

  function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitRegistration();
  }

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search patients by name, ID, or phone number"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder={
                isDoc
                  ? 'Search authorized patients by name, ID, or phone…'
                  : 'Search by name, patient ID, or phone…'
              }
              className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
            />
          </div>

          <div
            role="group"
            aria-label="Filter by sync status"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'synced', label: 'Synced' },
                { id: 'pending', label: 'Pending' },
                { id: 'attention', label: 'Needs review' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            resetRegisterForm();
            setShowRegister(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>Register patient</span>
        </button>
      </section>

      {/* Registration Panel */}
      {showRegister && (
        <section
          aria-label="Register new patient"
          className="bg-white border border-slate-300 rounded-xl p-5 sm:p-6 shadow-xs"
        >
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 mb-5">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Register new patient</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                A stable unique hospital patient ID (e.g. <span className="font-mono">KTH-2026-00111</span>) is generated automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRegister(false)}
              aria-label="Close registration form"
              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleRegisterSubmit} noValidate className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="reg-name" className="block text-sm font-medium text-slate-800 mb-1">
                  Patient full name <span className="text-red-700">*</span>
                </label>
                <input
                  id="reg-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rajeshwari Muthu"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                />
                {fieldErrors.name && (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.name}</p>
                )}
              </div>

              <div>
                <label htmlFor="reg-sex" className="block text-sm font-medium text-slate-800 mb-1">
                  Sex <span className="text-red-700">*</span>
                </label>
                <select
                  id="reg-sex"
                  value={sex}
                  onChange={(e) => setSex(e.target.value as SexOption)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                >
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="reg-dob" className="text-sm font-medium text-slate-800">
                    {dobUnknown ? 'Estimated age (years)' : 'Date of birth'}{' '}
                    <span className="text-red-700">*</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-teal-800 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dobUnknown}
                      onChange={(e) => {
                        setDobUnknown(e.target.checked);
                        setFieldErrors((prev) => ({
                          ...prev,
                          dateOfBirth: '',
                          estimatedAge: '',
                        }));
                      }}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                    />
                    <span>Date of birth unknown</span>
                  </label>
                </div>

                {!dobUnknown ? (
                  <>
                    <input
                      id="reg-dob"
                      type="date"
                      max={new Date().toISOString().slice(0, 10)}
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                    />
                    {fieldErrors.dateOfBirth && (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.dateOfBirth}</p>
                    )}
                  </>
                ) : (
                  <>
                    <input
                      id="reg-dob"
                      type="number"
                      min={0}
                      max={125}
                      value={estimatedAge}
                      onChange={(e) => setEstimatedAge(e.target.value)}
                      placeholder="e.g. 52"
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                    />
                    {fieldErrors.estimatedAge && (
                      <p className="mt-1 text-xs text-red-700">{fieldErrors.estimatedAge}</p>
                    )}
                  </>
                )}
              </div>

              <div>
                <label htmlFor="reg-phone" className="block text-sm font-medium text-slate-800 mb-1">
                  Phone number <span className="text-red-700">*</span>
                </label>
                <input
                  id="reg-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 9840112233"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                />
                {fieldErrors.phone && (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.phone}</p>
                )}
              </div>

              <div>
                <label htmlFor="reg-village" className="block text-sm font-medium text-slate-800 mb-1">
                  Village / address <span className="text-red-700">*</span>
                </label>
                <input
                  id="reg-village"
                  type="text"
                  value={village}
                  onChange={(e) => setVillage(e.target.value)}
                  placeholder="e.g. Pennagaram, Dharmapuri"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                />
                {fieldErrors.village && (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.village}</p>
                )}
              </div>

              <div>
                <label htmlFor="reg-emergency" className="block text-sm font-medium text-slate-800 mb-1">
                  Emergency contact{' '}
                  <span className="text-xs font-normal text-slate-500">(Optional)</span>
                </label>
                <input
                  id="reg-emergency"
                  type="text"
                  value={emergencyContact}
                  onChange={(e) => setEmergencyContact(e.target.value)}
                  placeholder="Name, relation & phone"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                />
              </div>

              {isDoc && (
                <div className="md:col-span-2">
                  <label htmlFor="reg-allergies" className="block text-sm font-medium text-slate-800 mb-1">
                    Known allergies{' '}
                    <span className="text-xs font-normal text-slate-500">(Clinician entry · Optional)</span>
                  </label>
                  <input
                    id="reg-allergies"
                    type="text"
                    value={knownAllergies}
                    onChange={(e) => setKnownAllergies(e.target.value)}
                    placeholder="e.g. Penicillin (rash), Sulfa drugs"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-2 focus:outline-teal-700/20"
                  />
                </div>
              )}

              {/* Hospital-Specific Custom Registration Fields */}
              {customFields.length > 0 && (
                <div className="md:col-span-2 pt-3 border-t border-slate-200">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-3">
                    Hospital-specific registration fields
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {customFields.map((cf) => (
                      <div key={cf.id}>
                        <label className="block text-sm font-medium text-slate-800 mb-1">
                          {cf.label}
                          {cf.unit ? ` (${cf.unit})` : ''}
                          {cf.required && <span className="text-red-700"> *</span>}
                        </label>
                        {cf.type === 'select' ? (
                          <select
                            value={customValues[cf.id] ?? ''}
                            onChange={(e) =>
                              setCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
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
                            value={customValues[cf.id] ?? ''}
                            onChange={(e) =>
                              setCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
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
                              value={customValues[cf.id] ?? ''}
                              onChange={(e) =>
                                setCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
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
                        {fieldErrors[`cf_${cf.id}`] && (
                          <p className="mt-1 text-xs text-red-700">{fieldErrors[`cf_${cf.id}`]}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <SaveLifecycleBanner
              state={saveState}
              errorMessage={saveErrorMsg}
              onRetry={() => void submitRegistration()}
            />

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowRegister(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {saveState === 'saved_local' || saveState === 'synced_cloud' ? 'Done' : 'Cancel'}
              </button>
              {saveState === 'saved_local' || saveState === 'synced_cloud' ? (
                <button
                  type="button"
                  onClick={resetRegisterForm}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 cursor-pointer"
                >
                  Register another patient
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={saveState === 'saving'}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                >
                  {saveState === 'saving' ? 'Saving…' : 'Save patient record'}
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {/* Patient Directory Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="text-sm font-medium text-slate-700">
            Showing <span className="font-semibold text-slate-900 tabular-nums">{total}</span>{' '}
            {total === 1 ? 'patient' : 'patients'}
            {isDoc && !currentUser.roles?.includes('Administrator') && !currentUser.roles?.includes('Receptionist')
              ? ' (authorized for your care)'
              : ''}
          </div>
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setPage(1);
              }}
              className="text-xs font-medium text-teal-800 hover:text-teal-900 underline underline-offset-2 cursor-pointer"
            >
              Clear search
            </button>
          )}
        </div>

        {loadError ? (
          <div className="p-8 text-center space-y-3">
            <AlertCircle className="w-7 h-7 text-red-700 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-red-900">{loadError}</p>
            <button
              type="button"
              onClick={() => void fetchPatients()}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Retry loading patients
            </button>
          </div>
        ) : loading ? (
          <div className="p-5 space-y-3" aria-busy="true">
            {[1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : patients.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-base font-semibold text-slate-900">No matching patients found</p>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              {query
                ? `No patient record matches "${query}". Try searching by a different name, ID, or 10-digit phone number.`
                : 'No patients match the selected filter.'}
            </p>
            <div className="flex items-center justify-center gap-3 pt-1">
              {(query || statusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setStatusFilter('all');
                    setPage(1);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Reset filters
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  resetRegisterForm();
                  setShowRegister(true);
                }}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 cursor-pointer"
              >
                Register patient
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4">Patient ID</th>
                    <th className="py-3 px-4">Patient name</th>
                    <th className="py-3 px-4">Age</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4">Last visit</th>
                    <th className="py-3 px-4">Sync status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {patients.map((patient) => (
                    <tr key={patient.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-mono text-xs font-medium text-slate-800 tabular-nums whitespace-nowrap">
                        {patient.id}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{patient.name}</div>
                        <div className="text-xs text-slate-500">
                          {patient.sex} · {patient.village}
                          {isDoc && patient.knownAllergies ? (
                            <span className="text-red-700 font-medium">
                              {' '}
                              · Allergy: {patient.knownAllergies}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700 tabular-nums whitespace-nowrap">
                        {patient.ageDisplay}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {patient.phone}
                      </td>
                      <td className="py-3 px-4 text-slate-700 text-xs tabular-nums whitespace-nowrap">
                        {formatShortDate(patient.lastVisitDate)}
                      </td>
                      <td className="py-3 px-4">
                        <SyncStatusLabel status={patient.syncStatus} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenPatientRecord(patient.id)}
                          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 hover:border-teal-700 hover:text-teal-800 whitespace-nowrap cursor-pointer"
                        >
                          View record
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-between gap-4 bg-slate-50/60">
              <p className="text-xs text-slate-600 tabular-nums">
                Page <span className="font-semibold text-slate-900">{page}</span> of{' '}
                <span className="font-semibold text-slate-900">{totalPages}</span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
