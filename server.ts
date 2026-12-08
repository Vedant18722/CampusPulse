import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server/app.ts';
import { createDatabase } from './server/db.ts';
import { seedDemoEnvironment } from './server/seed.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  const dbPath = process.env.DATABASE_PATH || path.resolve(__dirname, 'data', 'campuspulse.db');
  const uploadsDir = process.env.UPLOADS_DIR || path.resolve(__dirname, 'data', 'uploads');

  const db = createDatabase(dbPath);
  seedDemoEnvironment(db);

  const app = createApp({ db, uploadsDir });
  const httpServer = http.createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const allowedHosts: string[] = [];
    if (process.env.APP_URL) {
      try {
        const parsedAppUrl = new URL(process.env.APP_URL);
        if (parsedAppUrl.hostname) {
          allowedHosts.push(parsedAppUrl.hostname);
        }
      } catch {
        // Ignore malformed APP_URL
      }
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        host: '0.0.0.0',
        port: PORT,
        ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      })
    );
    // Nested-route SPA fallback (excluding /api/*)
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Production build not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CampusPulse AI server running on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CampusPulse AI server:', err);
  process.exit(1);
});
