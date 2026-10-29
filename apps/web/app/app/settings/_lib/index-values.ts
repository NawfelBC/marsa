// The values beside the phone's settings list (design/screens/PhoneSettings): how many services are
// connected, and the rate sheet that runs out first.

const DAY_MS = 86_400_000;
const days = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** "1 expires in 6 days" for the current sheets that end within `within` days; null when none does. */
export function expiringNote(
  sheets: ReadonlyArray<{ status: string; validTo: string | null }>,
  today: string,
  // As the Rate sheets page's "Renew soon" (02 §2.10: expiring within 7 days).
  within = 7,
): string | null {
  const left = sheets
    .filter((s) => s.status === 'active' && s.validTo !== null && s.validTo >= today)
    .map((s) => days(today, s.validTo!))
    .filter((d) => d <= within)
    .sort((a, b) => a - b);
  if (left.length === 0) return null;
  const first = left[0]!;
  const when = first === 0 ? 'today' : first === 1 ? 'tomorrow' : `in ${first} days`;
  // Short enough to sit beside "Rate sheets" on a phone row.
  return left.length === 1 ? `1 expires ${when}` : `${left.length} expire soon`;
}

/** The services connected, counted as the Connections page shows them: email, WhatsApp, accounting, TMS. */
export function connectedServices(connections: ReadonlyArray<{ kind: string; status: string }>): number {
  const on = new Set(connections.filter((c) => c.status === 'connected').map((c) => c.kind));
  const groups = [
    ['outlook', 'gmail', 'demo_email', 'forwarding'],
    ['whatsapp', 'whatsapp_simulator'],
    ['zoho_books'],
    ['tms_mock', 'tms_export'],
  ];
  return groups.filter((kinds) => kinds.some((k) => on.has(k))).length;
}
