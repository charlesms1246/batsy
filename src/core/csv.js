const cell = (v) => {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(headers, rows) {
  return [headers.map((h) => cell(h.label)).join(','), ...rows.map((r) => headers.map((h) => cell(r[h.key])).join(','))].join('\r\n') + '\r\n';
}

export const PAYOUT_COLUMNS = [
  { key: 'period', label: 'Period' },
  { key: 'partnerId', label: 'Partner Id' },
  { key: 'partnerName', label: 'Partner' },
  { key: 'regKey', label: 'Registration' },
  { key: 'dealId', label: 'Opportunity Id' },
  { key: 'closeDate', label: 'Close Date' },
  { key: 'creditType', label: 'Type' },
  { key: 'amount', label: 'Deal Amount' },
  { key: 'currency', label: 'Currency' },
  { key: 'rate', label: 'Rate' },
  { key: 'credit', label: 'Credit' },
  { key: 'reason', label: 'Note' },
];

// Column names chosen to map one-to-one in Salesforce Data Loader and HubSpot import.
export const ATTRIBUTION_COLUMNS = [
  { key: 'dealId', label: 'Opportunity Id' },
  { key: 'partnerId', label: 'Partner Id' },
  { key: 'attribution', label: 'Partner Attribution' },
  { key: 'regKey', label: 'Registration Key' },
];

export function payoutCsv(lines, partnersById, period) {
  const rows = lines
    .filter((l) => l.period === period)
    .map((l) => ({ ...l, partnerName: partnersById[l.partnerId]?.name ?? '' }));
  return { filename: `batsy-payout-${period}.csv`, csv: toCsv(PAYOUT_COLUMNS, rows) };
}

export function attributionCsv(registrations, period) {
  const rows = registrations
    .filter((r) => r.dealId && r.decisionType)
    .map((r) => ({ dealId: r.dealId, partnerId: r.partnerId, attribution: r.decisionType === 'influenced' ? 'Influenced' : 'Sourced', regKey: r.regKey }));
  return { filename: `batsy-attribution-${period ?? 'all'}.csv`, csv: toCsv(ATTRIBUTION_COLUMNS, rows) };
}
