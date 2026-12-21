import { invoke } from '@forge/bridge';

// Resolver calls return data or throw an Error with a readable message.
export async function call(fn, payload) {
  const res = await invoke(fn, payload);
  if (res && res.error) throw new Error(typeof res.error === 'string' ? res.error : res.error.message || 'Request failed');
  return res;
}

export const fmtDate = (v) => (v ? new Date(v).toLocaleString() : '');
export const money = (n) => (n == null ? '' : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }));

export function download({ filename, csv }) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
