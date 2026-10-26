import type { MetadataRoute } from 'next';

// The installable app (M12 gate: Lighthouse PWA installable): opens on Mission Control, dark like the app.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Marsa',
    short_name: 'Marsa',
    description: 'Your AI crew: approvals, shipments, quotes and invoices.',
    start_url: '/app',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#16171A',
    theme_color: '#16171A',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Approvals', url: '/app/approvals', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Shipments', url: '/app/shipments', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  };
}
