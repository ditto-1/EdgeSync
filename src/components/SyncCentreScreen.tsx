import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Lock,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  dataService,
  formatTimestamp,
  isClinicalDoctor,
  ServiceError,
  userHasRole,
} from '../services/dataService.ts';
import type {
  ConflictSnapshot,
  ReplayDeduplicationResult,
  StaffUser,
  SyncQueueItem,
  SystemStatus,
} from '../types.ts';
import { SyncStatusLabel } from './StatusIndicator.tsx';

interface SyncCentreScreenProps {
  currentUser: StaffUser;
  systemStatus: SystemStatus;
  onStatusRefresh: () => Promise<void>;
  onOpenPatientRecord: (patientId: string) => void;
}

export function SyncCentreScreen({
  currentUser,
  systemStatus,
  onStatusRefresh,
  onOpenPatientRecord,
}: SyncCentreScreenProps) {
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [doctors, setDoctors] = useState<Array<{ id: string; staffId: string; name: string }>>([]);
  const [status, setStatus] = useState<SystemStatus>(systemStatus);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [dedupResult, setDedupResult] = useState<ReplayDeduplicationResult | null>(null);

  // Conflict Resolution UI state (Doctor)
  const [activeConflict, setActiveConflict] = useState<SyncQueueItem | null>(null);
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeFields, setMergeFields] = useState<ConflictSnapshot>({});
  const [resolving, setResolving] = useState(false);

  // Conflict Routing UI state (Admin)
  const [routingQueueId, setRoutingQueueId] = useState<string | null>(null);
  const [routeDoctorId, setRouteDoctorId] = useState('');
  const [routeNote, setRouteNote] = useState('');
  const [routingBusy, setRoutingBusy] = useState(false);

  const isAdmin = userHasRole(currentUser, 'Administrator');
  const isDoc = isClinicalDoctor(currentUser);

  const loadSyncCentre = useCallback(async () => {
    setLoading(true);
    try {
      const data = await dataService.getSyncCentre();
      setQueue(data.queue);
      setStatus(data.status);
      setDoctors(data.doctors ?? []);
      if ((data.doctors ?? []).length > 0 && !routeDoctorId) {
        setRouteDoctorId(data.doctors[0].id);
      }
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof ServiceError ? err.message : 'Unable to reach local server sync queue.',
      });
    } finally {
      setLoading(false);
    }
  }, [routeDoctorId]);

  useEffect(() => {
    void loadSyncCentre();
  }, [loadSyncCentre, systemStatus.cloudReachable, systemStatus.localServerReachable, systemStatus.pendingCount]);

  async function handleSyncNow() {
    setSyncing(true);
    setBannerMessage(null);
    setDedupResult(null);
    try {
      const res = await dataService.runSyncNow();
      setStatus(res.status);
      await loadSyncCentre();
      await onStatusRefresh();
      if (res.result.error) {
        setBannerMessage({ type: 'error', text: res.result.error });
      } else if (res.result.attempted === 0) {
        setBannerMessage({ type: 'success', text: 'All local changes are already synchronized.' });
      } else {
        setBannerMessage({
          type: res.result.failed > 0 || res.result.conflicts > 0 ? 'warning' : 'success',
          text: `Sync run complete: ${res.result.synced} synced, ${res.result.failed} failed, ${res.result.conflicts} conflict(s).`,
        });
      }
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof ServiceError ? err.message : 'Sync run failed.',
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleRetryItem(queueId: string) {
    setBannerMessage(null);
    setDedupResult(null);
    try {
      const res = await dataService.retryQueueItem(queueId);
      setStatus(res.status);
      await loadSyncCentre();
      await onStatusRefresh();
      if (res.result.synced > 0) {
        setBannerMessage({ type: 'success', text: 'Queued operation synchronized successfully.' });
      } else if (res.result.conflicts > 0) {
        setBannerMessage({
          type: 'warning',
          text: 'Conflict detected during retry. An authorized Doctor can review and resolve below.',
        });
      } else if (res.result.failed > 0) {
        setBannerMessage({
          type: 'error',
          text: 'Retry failed. Entry remains queued for automatic backoff retry.',
        });
      }
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof ServiceError ? err.message : 'Retry failed.',
      });
    }
  }

  async function handleReplayDeduplication(queueId: string) {
    setBannerMessage(null);
    try {
      const result = await dataService.replayOperation(queueId);
      setDedupResult(result);
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof ServiceError ? err.message : 'Could not replay operation.',
      });
    }
  }

  async function handleRouteConflict(e: React.FormEvent) {
    e.preventDefault();
    if (!routingQueueId || !routeDoctorId) return;
    setRoutingBusy(true);
    setBannerMessage(null);
    try {
      await dataService.routeConflict(routingQueueId, routeDoctorId, routeNote.trim());
      setRoutingQueueId(null);
      setRouteNote('');
      setBannerMessage({
        type: 'success',
        text: 'Conflict flagged and routed to the selected Doctor for clinical resolution.',
      });
      await loadSyncCentre();
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof ServiceError ? err.message : 'Could not route conflict.',
      });
    } finally {
      setRoutingBusy(false);
    }
  }

  function openConflictModal(item: SyncQueueItem) {
    setActiveConflict(item);
    setMergeMode(false);
    if (item.conflictData) {
      const local = item.conflictData.localSnapshot;
      const cloud = item.conflictData.cloudSnapshot;
      const combinedAllergies = [local.knownAllergies, cloud.knownAllergies]
        .filter(Boolean)
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
        .join(' | ');
      setMergeFields({
        name: local.name || cloud.name || '',
        phone: local.phone || cloud.phone || '',
        village: local.village || cloud.village || '',
        emergencyContact: local.emergencyContact || cloud.emergencyContact || '',
        knownAllergies: combinedAllergies,
      });
    }
  }

  async function submitConflictResolution(resolution: 'keep_local' | 'keep_cloud' | 'merge') {
    if (!activeConflict) return;
    setResolving(true);
    try {
      await dataService.resolveConflict(
        activeConflict.id,
        resolution,
        resolution === 'merge' ? mergeFields : undefined
      );
      setActiveConflict(null);
      setBannerMessage({
        type: 'success',
        text: 'Conflict resolved explicitly by Doctor and synchronized to cloud.',
      });
      await loadSyncCentre();
      await onStatusRefresh();
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof ServiceError ? err.message : 'Could not resolve conflict.',
      });
    } finally {
      setResolving(false);
    }
  }

  async function handleDemoToggleCloud() {
    await dataService.updateDemoState({
      simulateCloudOffline: !status.demoState.simulateCloudOffline,
    });
    await onStatusRefresh();
    await loadSyncCentre();
  }

  async function handleDemoFailNextSync() {
    await dataService.updateDemoState({
      failNextSync: !status.demoState.failNextSync,
    });
    await onStatusRefresh();
    await loadSyncCentre();
  }

  async function handleDemoConflict() {
    setBannerMessage(null);
    try {
      const res = await dataService.simulateConflict();
      setBannerMessage({ type: 'warning', text: res.message });
      await onStatusRefresh();
      await loadSyncCentre();
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof ServiceError ? err.message : 'Could not simulate conflict.',
      });
    }
  }

  const conflicts = queue.filter((q) => q.status === 'conflict');

  return (
    <div className="space-y-6">
      {/* Status Summary Row */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Local server</p>
          <div className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold">
            {status.localServerReachable ? (
              <span className="inline-flex items-center gap-1.5 text-green-700">
                <Server className="w-4 h-4" aria-hidden="true" />
                Available
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-red-700">
                <XCircle className="w-4 h-4" aria-hidden="true" />
                Unavailable
              </span>
            )}
          </div>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Cloud connection</p>
          <div className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold">
            {status.cloudReachable ? (
              <span className="inline-flex items-center gap-1.5 text-green-700">
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                Connected
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-700">
                <CloudOff className="w-4 h-4" aria-hidden="true" />
                Offline
              </span>
            )}
          </div>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Last synchronization</p>
          <p className="mt-1.5 text-xs font-semibold text-slate-900 tabular-nums">
            {formatTimestamp(status.lastSuccessfulSync)}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Queue counts</p>
          <p className="mt-1.5 text-xs font-medium text-slate-800 tabular-nums">
            <span className="text-amber-700 font-semibold">{status.pendingCount} pending</span>
            {' · '}
            <span className="text-green-700 font-semibold">{status.syncedCount} synced</span>
          </p>
          <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
            <span className={status.failedCount > 0 ? 'text-red-700 font-semibold' : ''}>
              {status.failedCount} failed
            </span>
            {' · '}
            <span className={status.conflictCount > 0 ? 'text-red-700 font-semibold' : ''}>
              {status.conflictCount} conflict
            </span>
          </p>
        </div>

        <div className="p-4 flex items-center justify-end">
          {isAdmin ? (
            <button
              type="button"
              disabled={syncing || !status.localServerReachable}
              onClick={() => void handleSyncNow()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{syncing ? 'Syncing…' : 'Sync now'}</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sync retry: Admin only</span>
            </div>
          )}
        </div>
      </section>

      {/* Clearly Separated Demo Simulation Strip */}
      <section className="bg-slate-100 border border-slate-300 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            Demo Mode · Fault &amp; Sync Simulation
          </p>
          <p className="text-xs text-slate-600 mt-0.5">
            Test offline persistence, retries, deduplication, and conflict routing between Administrator and Doctor roles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDemoToggleCloud()}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
              status.demoState.simulateCloudOffline
                ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {status.demoState.simulateCloudOffline
              ? 'Restore simulated cloud'
              : 'Disconnect simulated cloud'}
          </button>
          <button
            type="button"
            onClick={() => void handleDemoFailNextSync()}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
              status.demoState.failNextSync
                ? 'border-red-400 bg-red-50 text-red-900'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {status.demoState.failNextSync ? 'Next sync will fail (Armed)' : 'Simulate sync failure'}
          </button>
          {(isAdmin || isDoc) && (
            <button
              type="button"
              onClick={() => void handleDemoConflict()}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              Simulate record conflict
            </button>
          )}
        </div>
      </section>

      {bannerMessage && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm flex items-center gap-2.5 ${
            bannerMessage.type === 'success'
              ? 'border-green-300 bg-green-50 text-green-900'
              : bannerMessage.type === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-red-300 bg-red-50 text-red-900'
          }`}
        >
          {bannerMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{bannerMessage.text}</span>
        </div>
      )}

      {dedupResult && (
        <div
          role="status"
          className="rounded-xl border border-green-300 bg-green-50 p-4 text-sm text-green-950 space-y-1"
        >
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0" aria-hidden="true" />
            <span>Idempotent Retry Verified ({dedupResult.status})</span>
          </div>
          <p className="text-xs text-green-900">{dedupResult.message}</p>
          <p className="text-xs font-mono text-green-900 tabular-nums">
            Cloud records before retry: {dedupResult.patientCountBefore} patients /{' '}
            {dedupResult.visitCountBefore} visits · After retry: {dedupResult.patientCountAfter}{' '}
            patients / {dedupResult.visitCountAfter} visits
          </p>
        </div>
      )}

      {/* Conflicted Records: Admin Routes to Doctor; Doctor Decides Clinical Resolution */}
      {conflicts.length > 0 && (
        <section className="bg-white border border-red-300 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-red-800">
            <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h2 className="text-base font-bold">
              Conflicted edits requiring review ({conflicts.length})
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            Administrators can flag and route clinical conflicts to an authorized Doctor. Only an authorized Doctor can decide and commit the clinical resolution.
          </p>

          <div className="space-y-3">
            {conflicts.map((item) => (
              <div
                key={item.id}
                className="border border-slate-200 rounded-lg p-4 space-y-3 bg-red-50/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-sm text-slate-900">
                      {item.patientName}{' '}
                      <span className="font-mono text-xs text-slate-600">({item.patientId})</span>
                    </div>
                    <p className="text-xs text-red-800 mt-0.5">{item.errorMessage}</p>
                    {item.conflictData?.routedToDoctorName && (
                      <p className="text-xs text-teal-800 font-medium mt-1">
                        Routed to {item.conflictData.routedToDoctorName}
                        {item.conflictData.routingNote ? ` · Note: ${item.conflictData.routingNote}` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setRoutingQueueId(routingQueueId === item.id ? null : item.id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {item.conflictData?.routedToDoctorName ? 'Re-route to Doctor' : 'Route to Doctor'}
                        </span>
                      </button>
                    )}

                    {isDoc ? (
                      <button
                        type="button"
                        onClick={() => openConflictModal(item)}
                        className="rounded-lg bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800 whitespace-nowrap cursor-pointer"
                      >
                        Compare &amp; resolve (Doctor)
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Awaiting Doctor decision</span>
                      </span>
                    )}
                  </div>
                </div>

                {isAdmin && routingQueueId === item.id && (
                  <form
                    onSubmit={handleRouteConflict}
                    className="bg-white border border-slate-200 rounded-lg p-3 grid grid-cols-1 md:grid-cols-3 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Route to authorized Doctor
                      </label>
                      <select
                        value={routeDoctorId}
                        onChange={(e) => setRouteDoctorId(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {doctors.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.staffId})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Routing note
                      </label>
                      <input
                        type="text"
                        value={routeNote}
                        onChange={(e) => setRouteNote(e.target.value)}
                        placeholder="e.g. Please verify allergy mismatch from District Hub"
                        className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setRoutingQueueId(null)}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={routingBusy || !routeDoctorId}
                        className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                      >
                        {routingBusy ? 'Routing…' : 'Send to Doctor'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Doctor Side-by-Side Conflict Resolution Panel */}
      {isDoc && activeConflict && activeConflict.conflictData && (
        <section
          aria-label="Conflict comparison"
          className="bg-white border border-slate-300 rounded-xl p-5 sm:p-6 shadow-xs space-y-5"
        >
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                Clinical conflict resolution · {activeConflict.patientName} ({activeConflict.patientId})
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Changed fields: {activeConflict.conflictData.changedFields.join(', ') || 'Version mismatch'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveConflict(null)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border border-amber-300 bg-amber-50/40 rounded-lg p-4 space-y-2.5">
              <span className="text-xs font-bold text-amber-900 uppercase tracking-wide">
                Hospital Local Version (v{activeConflict.conflictData.localVersion})
              </span>
              <p className="text-xs text-slate-700">
                Author: <span className="font-semibold">{activeConflict.conflictData.localAuthor}</span>
                <br />
                Recorded: <span className="tabular-nums">{formatTimestamp(activeConflict.conflictData.localTimestamp)}</span>
              </p>
              <dl className="text-xs space-y-1.5 pt-2 border-t border-amber-200">
                <div>
                  <dt className="text-slate-500">Known allergies</dt>
                  <dd className="font-medium text-slate-900">
                    {activeConflict.conflictData.localSnapshot.knownAllergies || 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Emergency contact</dt>
                  <dd className="font-medium text-slate-900">
                    {activeConflict.conflictData.localSnapshot.emergencyContact || 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Phone / Village</dt>
                  <dd className="font-medium text-slate-900">
                    {activeConflict.conflictData.localSnapshot.phone} ·{' '}
                    {activeConflict.conflictData.localSnapshot.village}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="border border-slate-300 bg-slate-50 rounded-lg p-4 space-y-2.5">
              <span className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Cloud Server Version (v{activeConflict.conflictData.cloudVersion})
              </span>
              <p className="text-xs text-slate-700">
                Author: <span className="font-semibold">{activeConflict.conflictData.cloudAuthor}</span>
                <br />
                Recorded: <span className="tabular-nums">{formatTimestamp(activeConflict.conflictData.cloudTimestamp)}</span>
              </p>
              <dl className="text-xs space-y-1.5 pt-2 border-t border-slate-200">
                <div>
                  <dt className="text-slate-500">Known allergies</dt>
                  <dd className="font-medium text-slate-900">
                    {activeConflict.conflictData.cloudSnapshot.knownAllergies || 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Emergency contact</dt>
                  <dd className="font-medium text-slate-900">
                    {activeConflict.conflictData.cloudSnapshot.emergencyContact || 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Phone / Village</dt>
                  <dd className="font-medium text-slate-900">
                    {activeConflict.conflictData.cloudSnapshot.phone} ·{' '}
                    {activeConflict.conflictData.cloudSnapshot.village}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {mergeMode && (
            <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Edit combined record before saving
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Combined known allergies
                  </label>
                  <input
                    type="text"
                    value={mergeFields.knownAllergies ?? ''}
                    onChange={(e) =>
                      setMergeFields((prev) => ({ ...prev, knownAllergies: e.target.value }))
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Combined emergency contact
                  </label>
                  <input
                    type="text"
                    value={mergeFields.emergencyContact ?? ''}
                    onChange={(e) =>
                      setMergeFields((prev) => ({ ...prev, emergencyContact: e.target.value }))
                    }
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={resolving}
              onClick={() => void submitConflictResolution('keep_cloud')}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Accept cloud version
            </button>
            <button
              type="button"
              disabled={resolving}
              onClick={() => void submitConflictResolution('keep_local')}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Keep local version
            </button>
            {!mergeMode ? (
              <button
                type="button"
                onClick={() => setMergeMode(true)}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
              >
                Combine both versions
              </button>
            ) : (
              <button
                type="button"
                disabled={resolving}
                onClick={() => void submitConflictResolution('merge')}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
              >
                {resolving ? 'Saving resolution…' : 'Save combined version'}
              </button>
            )}
          </div>
        </section>
      )}

      {/* Persistent Outgoing Synchronization Queue Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Synchronization queue ({queue.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Each change has a unique <span className="font-mono">operationId</span> so retries never create duplicate records on the cloud server.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-5 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : queue.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">
            No synchronization entries recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4">Patient ID</th>
                  <th className="py-2.5 px-4">Operation</th>
                  <th className="py-2.5 px-4">Recorded time</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {queue.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenPatientRecord(item.patientId)}
                        className="font-mono text-xs font-semibold text-teal-800 hover:underline tabular-nums cursor-pointer"
                      >
                        {item.patientId}
                      </button>
                      <div className="text-xs text-slate-500">{item.patientName}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 text-xs">{item.operation}</div>
                      <div className="text-xs text-slate-600">{item.summary}</div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                        OpID: {item.operationId}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      <div>{formatTimestamp(item.recordedAt)}</div>
                      <div className="text-slate-500">{item.recordedByName}</div>
                    </td>
                    <td className="py-3 px-4">
                      <SyncStatusLabel status={item.status} />
                      {item.errorMessage && (
                        <p className="text-xs text-red-700 mt-1 max-w-xs">{item.errorMessage}</p>
                      )}
                      {item.retryCount > 0 && item.status === 'failed' && (
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          Retries: {item.retryCount}
                          {item.nextRetryAt ? ` · Next: ${formatTimestamp(item.nextRetryAt)}` : ''}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {item.status === 'conflict' && isDoc ? (
                        <button
                          type="button"
                          onClick={() => openConflictModal(item)}
                          className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 cursor-pointer"
                        >
                          Resolve
                        </button>
                      ) : isAdmin ? (
                        item.status === 'conflict' ? (
                          <button
                            type="button"
                            onClick={() => setRoutingQueueId(item.id)}
                            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                          >
                            Route to Doctor
                          </button>
                        ) : item.status === 'failed' || item.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => void handleRetryItem(item.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Retry</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleReplayDeduplication(item.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Test retry</span>
                          </button>
                        )
                      ) : (
                        <span className="text-xs text-slate-400">Status only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
