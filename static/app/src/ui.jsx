import { useCallback, useEffect, useState } from 'react';
import { call, fmtDate } from './api.js';

export const Btn = ({ kind = '', small, ...p }) => <button type="button" className={`btn ${kind} ${small ? 'sm' : ''}`} {...p} />;
export const Lozenge = ({ tone = '', children }) => <span className={`lozenge ${tone}`}>{children}</span>;
export const Msg = ({ tone = 'info', children }) => (children ? <div className={`msg ${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>{children}</div> : null);
export const Spin = () => <span className="spin" role="progressbar" aria-label="Loading" />;
export const Field = ({ label, id, children }) => <><label htmlFor={id}>{label}</label>{children}</>;
export const Progress = ({ value }) => <div className="bar" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin="0" aria-valuemax="100"><i style={{ width: `${value}%` }} /></div>;

// Runs an async loader on mount and on reload; exposes {data, error, loading, reload}.
export function useLoad(fn, deps = []) {
  const [s, set] = useState({ data: null, error: null, loading: true });
  const reload = useCallback(() => {
    set((p) => ({ ...p, loading: true, error: null }));
    return fn().then((data) => set({ data, error: null, loading: false }), (e) => set({ data: null, error: e.message, loading: false }));
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);
  return { ...s, reload };
}

export function Freshness({ status }) {
  if (!status) return null;
  const when = status.refreshedAt ? `Data from ${fmtDate(status.refreshedAt)}${status.refreshedBy ? ` by ${status.refreshedBy}` : ''} (${status.ageMinutes ?? 0} min ago)` : 'Not refreshed yet';
  return <div className={`stamp ${status.stale || status.needsRefresh ? 'stale' : ''}`}>{when}{status.stale ? ' · stale' : ''}{status.deals != null ? ` · ${status.deals} deals, ${status.accounts} accounts` : ''}</div>;
}

// Opens a view: checks the index, pages a refresh when due, reports progress.
export function useFreshIndex({ recompute = false } = {}) {
  const [status, setStatus] = useState(null);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [ready, setReady] = useState(false);
  const run = useCallback(async (force) => {
    setError(null); setReady(false);
    try {
      let st = await call('index.status');
      if (force || st.needsRefresh) {
        let cursor = null, pages = 0, done = false;
        setProgress(0);
        while (!done) {
          const r = await call('index.refreshPage', { cursor, full: !!force });
          cursor = r.cursor ?? null; done = !!r.done; pages += 1;
          if (r.unavailable) setError(`Showing the last index: ${r.unavailable}`);
          setProgress(Math.min(95, pages * 20));
        }
        if (recompute) await call('ledger.recompute');
        st = await call('index.status');
      }
      setStatus(st); setReady(true);
    } catch (e) {
      // A failed refresh still shows the last index; the stamp marks it stale.
      setError(`Index refresh failed, showing the last index: ${e.message}`);
      const st = await call('index.status').catch(() => null);
      if (st) { setStatus(st); setReady(true); }
    } finally { setProgress(null); }
  }, [recompute]);
  useEffect(() => { run(false); }, [run]);
  return { status, progress, error, ready, refresh: () => run(true) };
}
