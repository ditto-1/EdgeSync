import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudOff,
  Loader2,
  XCircle,
} from 'lucide-react';
import type { SaveLifecycleState, SyncStatus } from '../types.ts';

export function SyncStatusLabel({ status }: { status: SyncStatus }) {
  switch (status) {
    case 'synced':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-green-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Synced to cloud</span>
        </span>
      );
    case 'pending':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Pending sync</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Sync failed</span>
        </span>
      );
    case 'conflict':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Conflict · Review required</span>
        </span>
      );
  }
}

export function SaveLifecycleBanner({
  state,
  errorMessage,
  onRetry,
}: {
  state: SaveLifecycleState;
  errorMessage?: string | null;
  onRetry?: () => void;
}) {
  if (state === 'idle') return null;

  if (state === 'saving') {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-700"
      >
        <Loader2 className="w-4 h-4 animate-spin text-teal-700 shrink-0" aria-hidden="true" />
        <span>Saving…</span>
      </div>
    );
  }

  if (state === 'saved_local') {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-900"
      >
        <CloudOff className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
        <span>Saved to hospital server · Awaiting cloud sync</span>
      </div>
    );
  }

  if (state === 'synced_cloud') {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-green-300 bg-green-50 px-3.5 py-2.5 text-sm font-medium text-green-900"
      >
        <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0" aria-hidden="true" />
        <span>Synced to cloud</span>
      </div>
    );
  }

  if (state === 'error_local_unavailable') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-900"
      >
        <div className="flex items-center gap-2">
          <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
          <span>Hospital server unavailable. This change has not been saved.</span>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 whitespace-nowrap"
          >
            Retry save
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-900"
    >
      <div className="flex items-center gap-2">
        <XCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
        <span>{errorMessage || 'Could not save · Retry'}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 whitespace-nowrap"
        >
          Retry
        </button>
      )}
    </div>
  );
}
