import scenariosSetup from './scenarios-setup';

// Run before Playwright starts the servers (they need the database to exist): `pnpm demo:check`.
await scenariosSetup();
process.stdout.write('scenario database ready\n');
