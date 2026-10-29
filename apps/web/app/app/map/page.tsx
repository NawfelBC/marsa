import type { Metadata } from 'next';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import { loadMap, type MapMode, type MapView } from './load';
import { ShipmentMap } from './map-view';

export const metadata: Metadata = { title: 'Map' };

// The shipment map (FEATURES-WOW §5). The map keeps its own background (no page grid).

export default async function MapPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const view: MapView = params.view === 'transit' || params.view === 'all' ? params.view : 'attention';
  const mode: MapMode =
    params.mode === 'sea' || params.mode === 'air' || params.mode === 'road' ? params.mode : 'all';
  const { scope, tenant, now } = await shellData();
  const data = await loadMap(scope, { now, timeZone: tenant.timezone, view, mode });
  return (
    <AppScreen
      active="map"
      mainClassName="map no-pg"
      desktop={<ShipmentMap data={data} view={view} mode={mode} variant="desktop" />}
      mobile={{
        title: 'Map',
        subtitle: `${data.counts.active} active · ${data.counts.attention} need attention`,
        back: { href: '/app/shipments', label: 'Back to Shipments' },
        tabBar: true,
        body: <ShipmentMap data={data} view={view} mode={mode} variant="phone" />,
      }}
    />
  );
}
