import { redirect } from 'next/navigation';

// The overview with tenant health arrives in M3; until then the console opens on the tenant list.
export default function OpsHome() {
  redirect('/ops/tenants');
}
