// Imported first by the support checks that load playwright.config.ts: the
// config refuses to load without a database address (support/database.ts),
// and these checks need none. A side-effect import runs before the imports
// after it, so the stand-in is in place when the config loads.
process.env.E2E_DATABASE_URL ??= 'postgresql://lde_e2e:x@localhost:5432/lde_e2e';
