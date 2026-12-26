import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { config } from './config.js';
import { authenticate } from './middleware/auth.js';
import { HttpError, mapPgError } from './lib/http.js';
import { publicRouter, router as adminRouter } from './routes/admin.js';
import { router as masters } from './routes/masters.js';
import { router as operations } from './routes/operations.js';
import { router as costs } from './routes/costs.js';
import { router as billing } from './routes/billing.js';
import { router as reports } from './routes/reports.js';

export function createApp() {
  const app = express();
  if (process.env.TRUST_PROXY) app.set('trust proxy', 1);   // behind Caddy/nginx: use the real client address for rate limits
  app.set('trust proxy', 1);
  // Plain http on a local network must work, so the browser must not be told to upgrade requests to https.
  app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null, 'img-src': ["'self'", 'data:', 'blob:'] } }, hsts: false }));
  app.use(cors({ origin: config.corsOrigin, credentials: false }));
  app.use(express.json({ limit: '1mb' }));
  if (!config.isTest) app.use(morgan('tiny'));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', publicRouter);
  app.use('/api', authenticate, adminRouter, masters, operations, costs, billing, reports);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));
  // Serve the built web app from the same address as the API, so a phone only needs one URL.
  const dist = process.env.FRONTEND_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'frontend', 'dist');
  if (!config.isTest && fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h', setHeaders: (res, f) => { if (/sw\.js$|index\.html$|manifest/.test(f)) res.setHeader('Cache-Control', 'no-cache'); } }));
    app.get(/^\/(?!api\/).*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dist, 'index.html')); });
  }
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const e = err instanceof HttpError ? err : mapPgError(err) || err;
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, details: e.details });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err); // never leak internals to the client
    return res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
