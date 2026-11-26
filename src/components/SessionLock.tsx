import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

const IDLE_MS = 15 * 60 * 1000;
const TOKEN_KEY = 'edgesync_session_token';

export function SessionLock() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const lastActivity = useRef(Date.now());
  const lastReportedActivity = useRef(0);
  const lockedRef = useRef(false);
  const requestInFlight = useRef(false);

  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function lock() {
      if (lockedRef.current) return;

      lockedRef.current = true;
      setPassword('');
      setError('');
      setLocked(true);
    }

    function recordActivity() {
      if (lockedRef.current) return;

      // Check elapsed time before accepting new activity.
      // This also catches waking the computer after a long sleep.
      if (Date.now() - lastActivity.current >= IDLE_MS) {
        lock();
        return;
      }

      lastActivity.current = Date.now();
    }

    async function checkSession() {
      if (lockedRef.current) return;

      if (Date.now() - lastActivity.current >= IDLE_MS) {
        lock();
        return;
      }

      if (
        requestInFlight.current ||
        lastActivity.current <= lastReportedActivity.current
      ) {
        return;
      }

      const token = sessionStorage.getItem(TOKEN_KEY);
      if (!token) return;

      requestInFlight.current = true;
      const reportingActivity = lastActivity.current;

      try {
        const response = await fetch('/api/local/auth/activity', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(5000),
        });

        if (response.status === 423) {
          lock();
        } else if (response.status === 401) {
          sessionStorage.removeItem(TOKEN_KEY);
          window.location.reload();
        } else if (response.ok) {
          lastReportedActivity.current = reportingActivity;
        }
      } catch {
        // Keep the local timer running if the server is unavailable.
      } finally {
        requestInFlight.current = false;
      }
    }

    const events = [
      'pointerdown',
      'pointermove',
      'keydown',
      'wheel',
      'touchstart',
    ];

    for (const event of events) {
      window.addEventListener(event, recordActivity, {
        passive: true,
        capture: true,
      });
    }

    function checkAfterVisibilityChange() {
      if (!document.hidden) {
        void checkSession();
      }
    }

    window.addEventListener('focus', checkAfterVisibilityChange);
    document.addEventListener(
      'visibilitychange',
      checkAfterVisibilityChange
    );

    void checkSession();
    const timer = window.setInterval(() => {
      void checkSession();
    }, 1000);

    return () => {
      window.clearInterval(timer);

      for (const event of events) {
        window.removeEventListener(event, recordActivity, true);
      }

      window.removeEventListener(
        'focus',
        checkAfterVisibilityChange
      );

      document.removeEventListener(
        'visibilitychange',
        checkAfterVisibilityChange
      );
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (locked && !dialog.open) {
      dialog.showModal();
    } else if (!locked && dialog.open) {
      dialog.close();
    }
  }, [locked]);

  async function unlock(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError('');

    try {
      const token = sessionStorage.getItem(TOKEN_KEY);

      const response = await fetch('/api/local/auth/unlock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token ?? ''}`,
        },
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(10000),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Unable to unlock.');
      }

      lastActivity.current = Date.now();
      lastReportedActivity.current = lastActivity.current;
      lockedRef.current = false;

      setPassword('');
      setLocked(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Hospital server unavailable. Try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => event.preventDefault()}
      aria-labelledby="session-lock-title"
      className="m-auto w-[min(420px,calc(100%-32px))] rounded-2xl border border-slate-200 bg-white p-7 shadow-xl backdrop:bg-slate-950"
    >
      <form onSubmit={unlock} className="space-y-4">
        <div>
          <h2
            id="session-lock-title"
            className="text-xl font-bold text-slate-900"
          >
            EdgeSync is locked
          </h2>

          <p className="mt-2 text-sm text-slate-600">
            You were inactive for 15 minutes. Enter your password
            to continue. Your open forms have been kept.
          </p>
        </div>

        <label className="block text-sm font-medium text-slate-700">
          Password
          <input
            autoFocus
            required
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-teal-700 px-4 py-3 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Unlocking…' : 'Unlock'}
        </button>
      </form>
    </dialog>
  );
}