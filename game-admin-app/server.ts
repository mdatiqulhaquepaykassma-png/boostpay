import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const API_TARGET = (process.env.API_PROXY_TARGET || 'http://boostpay-l2q4ry:3000').replace(/\/+$/, '');
const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '256kb' }));
app.get('/healthz', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, service: 'boostpay-game-control' });
});

app.use('/api', async (req, res) => {
  try {
    const targetUrl = `${API_TARGET}${req.originalUrl}`;
    const headers: Record<string, string> = {};
    for (const [rawKey, value] of Object.entries(req.headers)) {
      const key = rawKey.toLowerCase();
      if (['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding'].includes(key)) continue;
      if (typeof value === 'string') headers[key] = value;
      else if (Array.isArray(value)) headers[key] = value.join(', ');
    }

    const method = req.method.toUpperCase();
    const hasBody = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      redirect: 'manual',
    });
    const outgoing: Record<string, string> = {};
    upstream.headers.forEach((value, key) => {
      if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(key.toLowerCase())) {
        outgoing[key] = value;
      }
    });
    res.status(upstream.status).set(outgoing);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error: any) {
    console.error('[game-control] API proxy failed:', String(error?.message || error));
    res.status(502).json({ error: 'Could not reach the BoostPay API.' });
  }
});

const distDir = path.resolve(__dirname, 'dist');
app.use(express.static(distDir, { index: false, setHeaders(res, filePath) {
  if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
} }));
app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(distDir, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[boostpay-game-control] listening on :${PORT}; API proxy target configured`);
});
