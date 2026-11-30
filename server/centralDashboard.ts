import crypto from 'node:crypto';
import fs from 'node:fs';
import { promisify } from 'node:util';
import type { Express, Request, Response, NextFunction } from 'express';
import { getCentralDashboard } from './cloudPostgresStore.ts';

const scrypt = promisify(crypto.scrypt);
const SESSION_MS = 8 * 60 * 60 * 1000;
const COOKIE = 'edgesync_central';

export function installCentralDashboard(app: Express): void {
  const username = (process.env.CENTRAL_ADMIN_USERNAME || '').trim();
  const encoded = process.env.CENTRAL_ADMIN_PASSWORD_HASH || '';
  const parts = encoded.split('$');
  const configured = Boolean(username && parts.length === 3 && parts[0] === 'scrypt'
    && /^[a-f0-9]{32}$/.test(parts[1]) && /^[a-f0-9]{128}$/.test(parts[2]));
  const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
  const sessions = new Map<string, number>();
  // Global limit is deliberately independent of proxy-provided IP headers.
  let attempts = 0;
  let windowEnds = 0;
  const clean = () => {
    const now = Date.now();
    for (const [token, expires] of sessions) if (expires <= now) sessions.delete(token);
  };
  const token = (req: Request) => {
    const cookie = String(req.headers.cookie || '').split(';').map(x => x.trim())
      .find(x => x.startsWith(COOKIE + '='));
    return cookie?.slice(COOKIE.length + 1) || '';
  };
  const setCookie = (res: Response, value: string, maxAge: number) => {
    res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/central; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  };
  app.use('/central', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    if (!configured) { res.status(503).send('Central reporting is not configured. Set the central admin environment variables.'); return; }
    next();
  });
  const auth = (req: Request, res: Response, next: NextFunction) => {
    clean();
    if (!sessions.has(token(req))) { res.status(401).json({ error: 'Please sign in.' }); return; }
    next();
  };
  const write = (req: Request, res: Response, next: NextFunction) => {
    // Browser-only custom header + no CORS support prevents cross-origin form requests.
    if (req.get('x-edgesync-central') !== '1') { res.status(403).json({ error: 'Invalid request.' }); return; }
    const origin = req.get('origin');
    if (origin) {
      try { if (new URL(origin).host !== req.get('host')) throw new Error(); }
      catch { res.status(403).json({ error: 'Invalid origin.' }); return; }
    }
    next();
  };
  app.get(['/central', '/central/'], (_req, res) => {
    const nonce = crypto.randomBytes(18).toString('base64');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
    res.type('html').send(fs.readFileSync(new URL('./central-dashboard.html', import.meta.url), 'utf8').replaceAll('__NONCE__', nonce));
  });
  app.post('/central/api/login', write, async (req, res) => {
    const now = Date.now();
    if (now >= windowEnds) { attempts = 0; windowEnds = now + 15 * 60 * 1000; }
    if (attempts >= 15) { res.setHeader('Retry-After', String(Math.ceil((windowEnds - now) / 1000))); res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' }); return; }
    attempts++;
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length > 512) { res.status(401).json({ error: 'Invalid credentials.' }); return; }
    try {
      const actual = await scrypt(password, parts[1], 64) as Buffer;
      const valid = crypto.timingSafeEqual(actual, Buffer.from(parts[2], 'hex'));
      if (req.body?.username !== username || !valid) { res.status(401).json({ error: 'Invalid credentials.' }); return; }
      clean();
      sessions.delete(token(req));
      if (sessions.size >= 100) sessions.delete(sessions.keys().next().value!);
      const value = crypto.randomBytes(32).toString('hex');
      sessions.set(value, Date.now() + SESSION_MS);
      setCookie(res, value, SESSION_MS / 1000);
      res.json({ ok: true });
    } catch { res.status(500).json({ error: 'Sign-in failed.' }); }
  });
  app.post('/central/api/logout', write, (req, res) => {
    sessions.delete(token(req)); setCookie(res, '', 0); res.json({ ok: true });
  });
  app.get('/central/api/report', auth, async (req, res) => {
    if (req.query.site !== undefined && (typeof req.query.site !== 'string' || req.query.site.length > 150)) {
      res.status(400).json({ error: 'Invalid hospital selection.' }); return;
    }
    try {
      const report = await getCentralDashboard(req.query.site as string | undefined);
      if (!report) { res.status(404).json({ error: 'Hospital not found.' }); return; }
      res.json(report);
    } catch (err) { console.error('Central report failed:', err); res.status(503).json({ error: 'Cloud reporting is temporarily unavailable.' }); }
  });
}
