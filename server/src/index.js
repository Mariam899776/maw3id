import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb } from './db.js';
import { publicRoutes } from './routes-public.js';
import { adminRoutes } from './routes-admin.js';
import { assistantRoutes } from './assistant.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

export async function createApp(dbUrl = process.env.DATABASE_URL) {
  if (!dbUrl) throw new Error('DATABASE_URL is required');
  const db = await initDb(dbUrl);
  const app = express();
  app.use(express.json({ limit: '50kb' }));
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use('/api', publicRoutes(db));
  app.use('/api/admin', adminRoutes(db));
  app.use('/api/assistant', assistantRoutes(db));

  // Production (non-Vercel): serve the built React app
  const dist = path.join(__dirname, '..', '..', 'dist');
  app.use(express.static(dist));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createApp()
    .then((app) => app.listen(PORT, () => console.log(`Maw3id running on http://localhost:${PORT}`)))
    .catch((e) => { console.error(e); process.exit(1); });
}
