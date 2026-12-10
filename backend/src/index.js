import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import * as webpush from 'web-push';
import pool from './db.js';
import {
  signSession,
  sessionCookie,
  clearCookie,
  readSessionCookie,
  readSessionValue,
  requireAdmin,
  requireStaff,
  enforceSessionRevocation,
  safeCompare,
  allowedOrigins,
  originGuard,
  csrfProtection,
  issueCsrfToken,
  csrfCookie,
  clientIp,
  limitSubscribe,
  limitLogin,
  limitChatStart,
  limitChat,
  limitUnsubscribe,
  limitSession,
  verifyUnsubscribeToken,
  makeUnsubscribeToken,
  makeChatToken,
  verifyChatToken,
  tokenHash,
  revokeSession,
} from './auth.js';
import { hasProfanity } from './profanity.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isConnectionError = (err) =>
  err &&
  (err.code === 'ECONNREFUSED' ||
    err.code === 'ETIMEDOUT' ||
    err.code === 'ENOTFOUND' ||
    err.code === '57P03' || // cannot_connect_now
    /the database system is starting up/i.test(err.message) ||
    /connection refused/i.test(err.message) ||
    /connection terminated/i.test(err.message) ||
    /timeout expired when trying to connect/i.test(err.message));

async function withDbRetry(label, fn, { maxAttempts = 8, baseDelay = 1500 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isConnectionError(err) || attempt === maxAttempts) throw err;
      const delay = baseDelay * attempt;
      console.log(`${label} retrying in ${delay}ms (attempt ${attempt}/${maxAttempts}): ${err.message}`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

// ---------- In-memory response cache (TTL-based) ----------

const cache = new Map();

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet(key, value, ttlMs) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function cacheInvalidate(prefix) {
  for (const k of cache.keys()) {
    if (k.startsWith(prefix)) cache.delete(k);
  }
}

const CACHE_TTL = {
  schedule: 5 * 60 * 1000,   // 5 minutes
  announcements: 5 * 60 * 1000,
  settings: 5 * 60 * 1000,
  liveState: 30 * 1000,      // 30 seconds
  health: 30 * 1000,         // 30 seconds
};

function invalidateLiveCaches(kind) {
  if (kind) cacheInvalidate(kind);
  cacheInvalidate('live:state');
}

const app = express();
app.disable('x-powered-by');
app.use(express.json());

app.set('trust proxy', 2);

const CHAT_SOCKET_PROTOCOL = 'lamt-chat';
const CHAT_SOCKET_TOKEN_PREFIX = 'lamt-chat-token.';
const chatClients = new Map(); // chatId -> Set of WebSocket clients

function broadcastChat(chatId, data) {
  const clients = chatClients.get(chatId);
  if (!clients) return;
  const message = JSON.stringify(data);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) client.send(message);
  }
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins().includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
    res.setHeader('Access-Control-Max-Age', '600');
    return res.sendStatus(204);
  }
  next();
});

app.use(originGuard);

// Hand every client a csrf_token cookie on a safe request, so /live (which GETs
// /schedule, /announcements, /settings on mount) holds one before its first POST
// and csrfProtection can do a real double-submit check instead of the first-visit
// fallback. Clients read it from document.cookie and echo it in X-CSRF-Token.
// ponytail: these responses now carry Set-Cookie, so a shared cache will skip them;
// server-side cacheGet still serves them. Move to a GET /csrf endpoint if that matters.
app.use((req, res, next) => {
  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    !/(?:^|;\s*)csrf_token=/.test(req.headers.cookie || '')
  ) {
    res.setHeader('Set-Cookie', csrfCookie(issueCsrfToken()));
  }
  next();
});

// Security headers: CSP, frame-ancestors, X-Content-Type-Options, HSTS
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; script-src 'self' https://cdn.jsdelivr.net; font-src 'self' https://cdn.jsdelivr.net;",
  );
  next();
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateEmail(email) {
  return typeof email === 'string' && EMAIL_RE.test(email.trim());
}

app.get('/health', (req, res) => {
  const cached = cacheGet('health');
  if (cached) return res.json(cached);
  const body = { ok: true };
  cacheSet('health', body, CACHE_TTL.health);
  res.setHeader('Cache-Control', 'public, max-age=30');
  return res.json(body);
});

app.post('/subscribe', limitSubscribe, csrfProtection, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!validateEmail(email)) return res.status(400).json({ error: 'invalid email' });
  try {
    // Single upsert: concurrent first-time submits can no longer race between SELECT and INSERT.
    // xmax = 0 means a fresh insert; a non-zero xmax means the ON CONFLICT branch ran.
    const result = await withDbRetry('subscribe', () =>
      pool.query(
        `INSERT INTO subscribers (email, consent_at) VALUES ($1, now())
         ON CONFLICT (email) DO UPDATE
           SET unsubscribed_at = NULL, consent_at = now()
           WHERE subscribers.unsubscribed_at IS NOT NULL
         RETURNING id, (xmax = 0) AS inserted`,
        [email],
      ),
    );
    if (result.rows.length === 0) return res.json({ status: 'already' });
    const row = result.rows[0];
    return res.json({ status: row.inserted ? 'ok' : 'back', id: row.id });
  } catch (err) {
    console.error('subscribe error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/unsubscribe', limitUnsubscribe, csrfProtection, async (req, res) => {
  const token = req.body?.token;
  const parsed = verifyUnsubscribeToken(token);
  if (!parsed) return res.status(400).json({ error: 'invalid token' });
  try {
    const hash = tokenHash(token);
    const used = await pool.query('SELECT 1 FROM used_unsubscribe_tokens WHERE token_hash = $1', [hash]);
    if (used.rows.length > 0) return res.json({ status: 'ok' });
    const row = await pool.query(
      'UPDATE subscribers SET unsubscribed_at = now() WHERE email = $1 AND unsubscribed_at IS NULL RETURNING id',
      [parsed.email],
    );
    await pool.query('INSERT INTO used_unsubscribe_tokens (token_hash) VALUES ($1)', [hash]);
    return res.json({ status: row.rows.length > 0 ? 'unsubscribed' : 'not_subscribed' });
  } catch (err) {
    console.error('unsubscribe error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/subscribers', requireAdmin, limitSession, enforceSessionRevocation, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, email, consent_at, unsubscribed_at FROM subscribers ORDER BY consent_at DESC, id DESC',
    );
    const subscribers = result.rows.map((row) => ({
      ...row,
      // Relative path: the admin resolves it against its own origin when copying.
      unsubscribe_url: `/unsubscribe?token=${encodeURIComponent(makeUnsubscribeToken(row.email, new Date(row.consent_at).toISOString()))}`,
    }));
    return res.json({ subscribers });
  } catch (err) {
    console.error('subscribers error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.delete('/subscribers/:id', requireAdmin, csrfProtection, limitSession, enforceSessionRevocation, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'invalid id' });
  try {
    const result = await pool.query('DELETE FROM subscribers WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'not found' });
    return res.json({ status: 'deleted' });
  } catch (err) {
    console.error('subscriber delete error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/announcements', async (req, res) => {
  const cached = cacheGet('announcements');
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    return res.json(cached);
  }
  try {
    const result = await pool.query('SELECT id, title, body, priority, created_at FROM announcements ORDER BY created_at DESC, id DESC');
    const body = { announcements: result.rows };
    cacheSet('announcements', body, CACHE_TTL.announcements);
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    return res.json(body);
  } catch (err) {
    console.error('announcements error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

// ---------- Web Push notifications ----------

let vapidKeysCache = null;

async function ensureVapidConfig() {
  if (vapidKeysCache) return vapidKeysCache;
  const subject = process.env.VAPID_SUBJECT || 'mailto:info@lamt.net';
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapidKeysCache = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
    webpush.setVapidDetails(subject, vapidKeysCache.publicKey, vapidKeysCache.privateKey);
    return vapidKeysCache;
  }

  const existing = await pool.query('SELECT public_key, private_key FROM push_config WHERE id = 1');
  if (existing.rows.length > 0) {
    vapidKeysCache = {
      publicKey: existing.rows[0].public_key,
      privateKey: existing.rows[0].private_key,
    };
  } else {
    const generated = webpush.generateVAPIDKeys();
    await pool.query(
      'INSERT INTO push_config (id, public_key, private_key) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING',
      [generated.publicKey, generated.privateKey],
    );
    const reread = await pool.query('SELECT public_key, private_key FROM push_config WHERE id = 1');
    vapidKeysCache = {
      publicKey: reread.rows[0].public_key,
      privateKey: reread.rows[0].private_key,
    };
  }

  webpush.setVapidDetails(subject, vapidKeysCache.publicKey, vapidKeysCache.privateKey);
  return vapidKeysCache;
}

function parse12hMinutes(str) {
  const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const mins = Number(m[2]);
  if (Number.isNaN(h) || Number.isNaN(mins) || h < 1 || h > 12 || mins < 0 || mins > 59) return null;
  const period = m[3].toUpperCase();
  if (period === 'AM') {
    if (h === 12) h = 0;
  } else if (h !== 12) {
    h += 12;
  }
  return h * 60 + mins;
}

function format12hMinutes(totalMins) {
  const normalized = ((Math.round(totalMins) % (24 * 60)) + 24 * 60) % (24 * 60);
  const h24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

function mapSiteModeToEnum(siteMode) {
  if (siteMode === 'countdown' || siteMode === 'PRE_LAUNCH') return 'PRE_LAUNCH';
  if (siteMode === 'tournament' || siteMode === 'LIVE_DAY') return 'LIVE_DAY';
  if (siteMode === 'post_event' || siteMode === 'POST_EVENT') return 'POST_EVENT';
  return 'OFFSEASON';
}

function mapEnumToSiteMode(mode) {
  if (mode === 'PRE_LAUNCH') return 'countdown';
  if (mode === 'LIVE_DAY') return 'tournament';
  if (mode === 'POST_EVENT') return 'post_event';
  return 'offseason';
}

async function sendPushToRows(rows, { title, body, url, tag }) {
  if (!rows || rows.length === 0) return { targeted: 0, sent: 0, pruned: 0 };
  await ensureVapidConfig();
  const payload = JSON.stringify({ title, body, url, tag });
  const staleIds = [];
  let sent = 0;

  // Batch fan-out in chunks of 100 concurrent promises
  const CHUNK_SIZE = 100;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    await Promise.allSettled(
      chunk.map(async (row) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: row.endpoint,
              keys: { p256dh: row.p256dh, auth: row.auth },
            },
            payload,
          );
          sent += 1;
        } catch (err) {
          if (err && (err.statusCode === 404 || err.statusCode === 410)) {
            staleIds.push(row.id);
          }
        }
      }),
    );
  }

  if (staleIds.length > 0) {
    await pool.query('DELETE FROM push_subscriptions WHERE id = ANY($1::int[])', [staleIds]);
  }
  return { targeted: rows.length, sent, pruned: staleIds.length };
}

async function sendPushNotification({
  title,
  body,
  url = '/live?tab=updates',
  tag = 'lamt-live-update',
  role = 'student',
  topic = 'tournament',
}) {
  try {
    let subs;
    if (role === 'admin') {
      subs = await pool.query("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE role = 'admin'");
    } else if (topic === 'daily') {
      subs = await pool.query("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE role = 'student' AND topic_daily = true");
    } else {
      subs = await pool.query("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE role = 'student' AND topic_tournament = true");
    }
    return await sendPushToRows(subs.rows, { title, body, url, tag });
  } catch (err) {
    console.error('push broadcast error', err.message);
    return { targeted: 0, sent: 0, pruned: 0 };
  }
}

app.get('/push/vapid-key', async (req, res) => {
  try {
    const { publicKey } = await ensureVapidConfig();
    return res.json({ publicKey });
  } catch (err) {
    console.error('push key error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/push/subscribe', limitSubscribe, csrfProtection, async (req, res) => {
  const { endpoint, keys, role, audienceRole = 'all', topic_tournament, topic_daily } = req.body || {};
  if (typeof endpoint !== 'string' || !keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return res.status(400).json({ error: 'valid push subscription required' });
  }
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
      return res.status(400).json({ error: 'https push endpoint required' });
    }
  } catch {
    return res.status(400).json({ error: 'invalid endpoint url' });
  }

  // Only allow registering admin push subscriptions for authenticated staff/directors
  let resolvedRole = 'student';
  if (role === 'admin') {
    const session = readSessionCookie(req);
    if (!session || (session.userRole !== 'admin' && session.userRole !== 'volunteer')) {
      return res.status(401).json({ error: 'staff authentication required for admin push registration' });
    }
    resolvedRole = 'admin';
  }
  const normalizedAudience = ['competitor', 'coach', 'parent', 'all'].includes(String(audienceRole))
    ? String(audienceRole)
    : 'all';
  const nextTopicTournament = topic_tournament === false ? false : true;
  const nextTopicDaily = topic_daily === true;

  try {
    await pool.query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, role, audience_role, topic_tournament, topic_daily)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (endpoint) DO UPDATE
         SET p256dh = $2, auth = $3, role = $4, audience_role = $5, topic_tournament = $6, topic_daily = $7`,
      [
        endpoint.slice(0, 1000),
        keys.p256dh.slice(0, 500),
        keys.auth.slice(0, 500),
        resolvedRole,
        normalizedAudience,
        nextTopicTournament,
        nextTopicDaily,
      ],
    );
    return res.status(201).json({ status: 'subscribed', role: resolvedRole, audienceRole: normalizedAudience });
  } catch (err) {
    console.error('push subscribe error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/push/broadcast', requireAdmin, csrfProtection, async (req, res) => {
  const { title, body, severity = 'standard', audienceRole = 'all', sendPush = true } = req.body || {};
  if (typeof body !== 'string' || body.trim() === '') return res.status(400).json({ error: 'body required' });
  if (hasProfanity(body) || (typeof title === 'string' && hasProfanity(title))) {
    return res.status(400).json({ error: 'profanity not allowed' });
  }
  const normalizedSeverity = ['standard', 'schedule_change', 'urgent'].includes(String(severity))
    ? String(severity)
    : 'standard';
  const normalizedAudience = ['all', 'competitor', 'coach', 'parent'].includes(String(audienceRole))
    ? String(audienceRole)
    : 'all';
  try {
    const result = await pool.query(
      'INSERT INTO announcements (title, body, priority) VALUES ($1, $2, $3) RETURNING id, title, body, priority, created_at',
      [typeof title === 'string' && title.trim() ? title.trim() : null, body.trim(), normalizedSeverity],
    );
    invalidateLiveCaches('announcements');
    const created = result.rows[0];
    let pushStats = { targeted: 0, sent: 0, pruned: 0 };
    if (sendPush !== false) {
      const prefix = normalizedSeverity === 'urgent' ? 'URGENT: ' : normalizedSeverity === 'schedule_change' ? 'Schedule Update: ' : '';
      const rawTitle = (typeof title === 'string' && title.trim()) || 'LAMT Live Update';
      pushStats = await sendPushNotification({
        title: `${prefix}${rawTitle}`.slice(0, 120),
        body: body.trim().slice(0, 220),
        url: '/live?tab=updates',
        tag: `lamt-announcement-${created.id}`,
        role: 'student',
        audienceRole: normalizedAudience,
        topic: 'tournament',
      });
    }
    return res.status(201).json({ announcement: created, pushStats, audienceRole: normalizedAudience });
  } catch (err) {
    console.error('push broadcast route error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/push/preview-admin', requireAdmin, csrfProtection, async (req, res) => {
  const { title, body, severity = 'standard' } = req.body || {};
  const textBody = (typeof body === 'string' && body.trim()) || 'Preview notification from LAMT Admin.';
  if (hasProfanity(textBody) || (typeof title === 'string' && hasProfanity(title))) {
    return res.status(400).json({ error: 'profanity not allowed' });
  }
  const normalizedSeverity =
    severity === 'urgent' || severity === 'schedule_change' ? severity : 'standard';
  const prefix =
    normalizedSeverity === 'urgent'
      ? 'URGENT: '
      : normalizedSeverity === 'schedule_change'
        ? 'Schedule Update: '
        : '';
  const rawTitle = (typeof title === 'string' && title.trim()) || 'LAMT Live Update';
  try {
    const pushStats = await sendPushNotification({
      title: `[PREVIEW] ${prefix}${rawTitle}`.slice(0, 120),
      body: textBody.slice(0, 220),
      url: '/admin?tab=announcements',
      tag: 'lamt-ops-preview',
      role: 'admin',
      topic: 'tournament',
    });
    return res.json({ pushStats });
  } catch (err) {
    console.error('push preview-admin error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/push/unsubscribe', csrfProtection, async (req, res) => {
  const { endpoint } = req.body || {};
  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    return res.status(400).json({ error: 'endpoint required' });
  }
  try {
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint.trim()]);
    return res.json({ status: 'unsubscribed' });
  } catch (err) {
    console.error('push unsubscribe error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/announcements', requireAdmin, csrfProtection, async (req, res) => {
  const { title, body, priority = 'normal', notify = true } = req.body || {};
  if (typeof body !== 'string' || body.trim() === '') return res.status(400).json({ error: 'body required' });
  if (hasProfanity(body) || (typeof title === 'string' && hasProfanity(title)))
    return res.status(400).json({ error: 'profanity not allowed' });
  try {
    const result = await pool.query(
      'INSERT INTO announcements (title, body, priority) VALUES ($1, $2, $3) RETURNING id, title, body, priority, created_at',
      [typeof title === 'string' ? title : null, body, priority],
    );
    invalidateLiveCaches('announcements');
    const created = result.rows[0];
    if (notify !== false) {
      void sendPushNotification({
        title: (typeof title === 'string' && title.trim()) || 'LAMT Live Update',
        body: body.trim().slice(0, 220),
        url: '/live?tab=updates',
        tag: `lamt-announcement-${created.id}`,
      });
    }
    return res.status(201).json({ announcement: created });
  } catch (err) {
    console.error('announcement create error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.patch('/announcements/:id', requireAdmin, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const { title, body, notify = false } = req.body || {};
  if (typeof title !== 'string' && typeof body !== 'string') {
    return res.status(400).json({ error: 'title or body required' });
  }
  if (typeof body === 'string' && body.trim() === '') {
    return res.status(400).json({ error: 'body cannot be empty' });
  }
  try {
    const existing = await pool.query('SELECT title, body FROM announcements WHERE id = $1', [id]);
    if (existing.rows.length === 0) return res.status(404).json({ error: 'not found' });
    const current = existing.rows[0];
    const nextTitle = typeof title === 'string' ? (title.trim() === '' ? null : title) : current.title;
    const nextBody = typeof body === 'string' ? body : current.body;
    const result = await pool.query(
      'UPDATE announcements SET title = $1, body = $2 WHERE id = $3 RETURNING id, title, body, priority, created_at',
      [nextTitle, nextBody, id],
    );
    invalidateLiveCaches('announcements');
    const updated = result.rows[0];
    if (notify === true) {
      void sendPushNotification({
        title: (nextTitle && nextTitle.trim()) || 'LAMT Live Update',
        body: String(nextBody).trim().slice(0, 220),
        url: '/live?tab=updates',
        tag: `lamt-announcement-${updated.id}`,
      });
    }
    return res.json({ announcement: updated });
  } catch (err) {
    console.error('announcement update error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.delete('/announcements/:id', requireAdmin, csrfProtection, async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM announcements WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'not found' });
    invalidateLiveCaches('announcements');
    return res.json({ status: 'deleted' });
  } catch (err) {
    console.error('announcement delete error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/schedule', async (req, res) => {
  const cached = cacheGet('schedule');
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    return res.json(cached);
  }
  try {
    const result = await pool.query(
      'SELECT id, time, "end", event, location, original_time, original_end, adjustment_reason, position FROM schedule_items ORDER BY position, id',
    );
    const body = { schedule: result.rows };
    cacheSet('schedule', body, CACHE_TTL.schedule);
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    return res.json(body);
  } catch (err) {
    console.error('schedule error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/schedule', requireAdmin, csrfProtection, async (req, res) => {
  const { time, end, event, location } = req.body || {};
  if (!time || !end || !event || !location) return res.status(400).json({ error: 'time, end, event, location required' });
  try {
    const result = await pool.query(
      'INSERT INTO schedule_items (time, "end", event, location, position) VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(position), 0) + 1 FROM schedule_items)) RETURNING id, time, "end", event, location, original_time, original_end, adjustment_reason, position',
      [time, end, event, location],
    );
    invalidateLiveCaches('schedule');
    return res.status(201).json({ item: result.rows[0] });
  } catch (err) {
    console.error('schedule create error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/schedule/cascade', requireAdmin, csrfProtection, async (req, res) => {
  const { startId, offsetMinutes, reason = '', publishUpdate = false, sendPush = true } = req.body || {};
  const offset = Number(offsetMinutes);
  const startIdNum = Number(startId);
  if (!Number.isInteger(startIdNum) || !Number.isFinite(offset) || offset === 0 || Math.abs(offset) > 240) {
    return res.status(400).json({ error: 'valid startId and non-zero offsetMinutes (-240..240) required' });
  }
  let client;
  try {
    const allRes = await pool.query(
      'SELECT id, time, "end", event, location, original_time, original_end, adjustment_reason, position FROM schedule_items ORDER BY position, id',
    );
    const items = allRes.rows;
    const startIdx = items.findIndex((item) => item.id === startIdNum);
    if (startIdx === -1) return res.status(404).json({ error: 'start row not found' });

    const targetSlice = items.slice(startIdx);
    const updates = [];
    for (const row of targetSlice) {
      const startMins = parse12hMinutes(row.time);
      const endMins = parse12hMinutes(row.end);
      if (startMins === null || endMins === null) {
        return res.status(400).json({ error: `Cannot parse time for "${row.event}" (${row.time} – ${row.end})` });
      }
      const nextTime = format12hMinutes(startMins + offset);
      const nextEnd = format12hMinutes(endMins + offset);
      const origTime = row.original_time || row.time;
      const origEnd = row.original_end || row.end;
      const cleanReason = String(reason || '').trim();
      const note = cleanReason || `${offset > 0 ? `+${offset}` : offset} min schedule adjustment`;
      updates.push({
        id: row.id,
        time: nextTime,
        end: nextEnd,
        original_time: origTime,
        original_end: origEnd,
        adjustment_reason: note,
      });
    }

    client = await pool.connect();
    await client.query('BEGIN');
    for (const u of updates) {
      await client.query(
        'UPDATE schedule_items SET time = $1, "end" = $2, original_time = $3, original_end = $4, adjustment_reason = $5 WHERE id = $6',
        [u.time, u.end, u.original_time, u.original_end, u.adjustment_reason, u.id],
      );
    }
    await client.query('COMMIT');
    invalidateLiveCaches('schedule');

    const refreshed = await pool.query(
      'SELECT id, time, "end", event, location, original_time, original_end, adjustment_reason, position FROM schedule_items ORDER BY position, id',
    );

    let publishedAnnouncement = null;
    if (publishUpdate === true) {
      const firstRow = items[startIdx];
      const deltaLabel = offset > 0 ? `delayed by ${offset} min` : `moved earlier by ${Math.abs(offset)} min`;
      const annTitle = `Schedule Update: ${firstRow.event} & Later Rounds`;
      const annBody = `${firstRow.event} and all following blocks are ${deltaLabel}.${
        String(reason || '').trim() ? ` Reason: ${String(reason).trim()}` : ''
      }`;
      const annRes = await pool.query(
        'INSERT INTO announcements (title, body, priority) VALUES ($1, $2, $3) RETURNING id, title, body, priority, created_at',
        [annTitle, annBody, 'schedule_change'],
      );
      invalidateLiveCaches('announcements');
      publishedAnnouncement = annRes.rows[0];
      if (sendPush !== false) {
        void sendPushNotification({
          title: annTitle,
          body: annBody.slice(0, 220),
          url: '/live?tab=home',
          tag: `lamt-cascade-${firstRow.id}`,
          role: 'student',
          topic: 'tournament',
        });
      }
    }

    return res.json({ status: 'cascaded', updatedCount: updates.length, schedule: refreshed.rows, announcement: publishedAnnouncement });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('schedule cascade error', err.message);
    return res.status(500).json({ error: 'internal error' });
  } finally {
    if (client) client.release();
  }
});

app.patch('/schedule/:id(\\d+)', requireAdmin, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const { time, end, event, location, originalTime, originalEnd, adjustmentReason, position, notify = false } = req.body || {};
  try {
    const existing = await pool.query('SELECT * FROM schedule_items WHERE id = $1', [id]);
    if (existing.rows.length === 0) return res.status(404).json({ error: 'not found' });
    const current = existing.rows[0];
    const hasOriginalTime = originalTime !== undefined;
    const hasOriginalEnd = originalEnd !== undefined;
    const next = {
      time: time !== undefined ? time : current.time,
      end: end !== undefined ? end : current.end,
      event: event !== undefined ? event : current.event,
      location: location !== undefined ? location : current.location,
      // The client owns the "modified" pair: whatever it sends is stored verbatim.
      // A null original means "not modified", so /live shows the plain time.
      original_time: hasOriginalTime ? (originalTime ? String(originalTime) : null) : current.original_time,
      original_end: hasOriginalEnd ? (originalEnd ? String(originalEnd) : null) : current.original_end,
      adjustment_reason: adjustmentReason !== undefined
        ? (adjustmentReason ? String(adjustmentReason) : null)
        : current.adjustment_reason,
      position: position !== undefined ? position : current.position,
    };
    const result = await pool.query(
      `UPDATE schedule_items
       SET time = $1, "end" = $2, event = $3, location = $4, original_time = $5, original_end = $6, adjustment_reason = $7, position = $8
       WHERE id = $9
       RETURNING id, time, "end", event, location, original_time, original_end, adjustment_reason, position`,
      [next.time, next.end, next.event, next.location, next.original_time, next.original_end, next.adjustment_reason, next.position, id],
    );
    invalidateLiveCaches('schedule');
    if (notify === true) {
      void sendPushNotification({
        title: `Schedule Update: ${next.event}`,
        body: next.adjustment_reason
          ? `${next.time} – ${next.end} · ${next.adjustment_reason}`
          : `Updated to ${next.time} – ${next.end} (${next.location})`,
        url: '/live?tab=home',
        tag: `lamt-schedule-${id}`,
      });
    }
    return res.json({ item: result.rows[0] });
  } catch (err) {
    console.error('schedule update error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.delete('/schedule/:id(\\d+)', requireAdmin, csrfProtection, async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM schedule_items WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'not found' });
    invalidateLiveCaches('schedule');
    return res.json({ status: 'deleted' });
  } catch (err) {
    console.error('schedule delete error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.patch('/schedule/reorder', requireAdmin, csrfProtection, async (req, res) => {
  const { order } = req.body || {};
  if (!Array.isArray(order) || order.some((item) => typeof item.id !== 'number' || typeof item.position !== 'number')) {
    return res.status(400).json({ error: 'order must be an array of { id, position }' });
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    for (const { id, position } of order) {
      await client.query('UPDATE schedule_items SET position = $1 WHERE id = $2', [position, id]);
    }
    await client.query('COMMIT');
    invalidateLiveCaches('schedule');
    return res.json({ status: 'reordered' });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('schedule reorder error', err.message);
    return res.status(500).json({ error: 'internal error' });
  } finally {
    if (client) client.release();
  }
});

// ---------- Live Chat ----------

function serializeChat(row, messages = []) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    status: row.status,
    claimedBy: row.claimed_by || null,
    createdAt: row.created_at,
    claimedAt: row.claimed_at,
    closedAt: row.closed_at,
    messages: messages.map((m) => ({
      id: m.id,
      sender: m.sender,
      staffName: m.staff_name || m.staffName || undefined,
      body: m.body,
      createdAt: m.created_at ?? m.createdAt,
    })),
  };
}

async function computePosition(pool, chatId) {
  const chat = await pool.query('SELECT status FROM live_chats WHERE id = $1', [chatId]);
  if (chat.rows.length === 0) return 0;
  if (chat.rows[0].status !== 'waiting') return 0;
  const result = await pool.query(
    "SELECT COUNT(*)::int AS pos FROM live_chats WHERE status = 'waiting' AND id <= $1",
    [chatId],
  );
  return result.rows[0].pos;
}

app.post('/chat/start', limitChatStart, csrfProtection, async (req, res) => {
  const { name, email } = req.body || {};
  if (!name || String(name).trim() === '') return res.status(400).json({ error: 'name required' });
  if (email && !validateEmail(email)) return res.status(400).json({ error: 'invalid email' });
  if (hasProfanity(name)) return res.status(400).json({ error: 'profanity not allowed' });

  // Bind chat token to logged-in user if present (admin/volunteer starting a chat)
  let userId = null;
  const session = readSessionCookie(req);
  if (session) userId = session.userId;

  try {
    const cleanName = String(name).trim().slice(0, 100);
    const inserted = await pool.query(
      'INSERT INTO live_chats (name, email) VALUES ($1, $2) RETURNING id, name, email, status, claimed_by, created_at, claimed_at, closed_at',
      [cleanName, email ? String(email).trim().slice(0, 200) : null],
    );
    const chat = inserted.rows[0];
    const position = await computePosition(pool, chat.id);
    const chatToken = makeChatToken(chat.id, userId);
    void sendPushNotification({
      title: `New Help Desk: ${cleanName}`,
      body: `${cleanName} opened a Help Desk conversation.`,
      url: '/admin?tab=livechat',
      tag: `lamt-desk-${chat.id}`,
      role: 'admin',
      topic: 'admin',
    });
    // Append, don't overwrite: csrfProtection may have just issued csrf_token in this same response.
    const priorCookies = res.getHeader('Set-Cookie');
    res.setHeader('Set-Cookie', [
      ...(priorCookies ? [].concat(priorCookies) : []),
      `lamt_chat_token=${chatToken}; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=${24 * 60 * 60}`,
    ]);
    return res.status(201).json({ chat: serializeChat(chat, []), position, socketToken: chatToken });
  } catch (err) {
    console.error('chat start error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/chat/:id', limitChat, async (req, res) => {
  const id = req.params.id;
  // Read chat token from HttpOnly cookie (not query string)
  let chatToken = '';
  const cookieHeader = req.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === 'lamt_chat_token') chatToken = rest.join('=');
  }
  const session = readSessionCookie(req);
  const userId = session ? session.userId : null;
  if (!verifyChatToken(chatToken, id, userId)) return res.status(401).json({ error: 'invalid or missing chat token' });
  try {
    const chatRes = await pool.query(
      'SELECT id, name, email, status, claimed_by, created_at, claimed_at, closed_at FROM live_chats WHERE id = $1',
      [id],
    );
    if (chatRes.rows.length === 0) return res.status(404).json({ error: 'not found' });
    const msgRes = await pool.query(
      'SELECT id, sender, staff_name, body, created_at FROM live_chat_messages WHERE chat_id = $1 ORDER BY id ASC',
      [id],
    );
    const position = await computePosition(pool, Number(id));
    const socketToken = makeChatToken(Number(id), userId);
    return res.json({ chat: serializeChat(chatRes.rows[0], msgRes.rows), position, socketToken });
  } catch (err) {
    console.error('chat get error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/chat/:id', limitChat, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const { body } = req.body || {};
  if (typeof body !== 'string' || body.trim() === '') return res.status(400).json({ error: 'body required' });

  // Verify chat token from HttpOnly cookie
  let chatToken = '';
  const cookieHeader = req.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === 'lamt_chat_token') chatToken = rest.join('=');
  }
  const session = readSessionCookie(req);
  const userId = session ? session.userId : null;
  if (!verifyChatToken(chatToken, id, userId)) return res.status(401).json({ error: 'invalid or missing chat token' });

  try {
    const chatRes = await pool.query('SELECT status, name FROM live_chats WHERE id = $1', [id]);
    if (chatRes.rows.length === 0) return res.status(404).json({ error: 'not found' });
    if (chatRes.rows[0].status === 'closed') return res.status(400).json({ error: 'chat closed' });
    const cleanBody = String(body).trim().slice(0, 2000);
    const inserted = await pool.query(
      'INSERT INTO live_chat_messages (chat_id, sender, body) VALUES ($1, $2, $3) RETURNING id, created_at',
      [id, 'user', cleanBody],
    );
    const message = inserted.rows[0];
    broadcastChat(Number(id), {
      type: 'message',
      chatId: Number(id),
      id: message.id,
      sender: 'user',
      body: cleanBody,
      createdAt: message.created_at,
    });
    void sendPushNotification({
      title: `Help Desk: ${chatRes.rows[0].name}`,
      body: cleanBody.slice(0, 180),
      url: '/admin?tab=livechat',
      tag: `lamt-desk-${id}`,
      role: 'admin',
      topic: 'admin',
    });
    return res.json({ status: 'sent' });
  } catch (err) {
    console.error('chat send error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/chat/:id/push', limitChat, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const { endpoint } = req.body || {};
  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    return res.status(400).json({ error: 'endpoint required' });
  }
  let chatToken = '';
  const cookieHeader = req.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === 'lamt_chat_token') chatToken = rest.join('=');
  }
  const session = readSessionCookie(req);
  const userId = session ? session.userId : null;
  if (!verifyChatToken(chatToken, id, userId)) return res.status(401).json({ error: 'invalid or missing chat token' });

  try {
    await pool.query('UPDATE live_chats SET push_endpoint = $1 WHERE id = $2', [endpoint.trim().slice(0, 2048), id]);
    return res.json({ status: 'attached' });
  } catch (err) {
    console.error('chat push attach error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/chats', requireStaff, limitSession, enforceSessionRevocation, async (req, res) => {
  try {
    const waitingRes = await pool.query(
      "SELECT id, name, email, status, claimed_by, created_at, claimed_at, closed_at FROM live_chats WHERE status = 'waiting' ORDER BY created_at ASC",
    );
    const activeRes = await pool.query(
      "SELECT id, name, email, status, claimed_by, created_at, claimed_at, closed_at FROM live_chats WHERE status = 'active' ORDER BY claimed_at DESC",
    );
    const ids = [...waitingRes.rows, ...activeRes.rows].map((r) => r.id);
    let messagesByChat = {};
    if (ids.length > 0) {
      const msgRes = await pool.query(
        'SELECT chat_id, id, sender, staff_name, body, created_at FROM live_chat_messages WHERE chat_id = ANY($1) ORDER BY id ASC',
        [ids],
      );
      messagesByChat = msgRes.rows.reduce((acc, m) => {
        (acc[m.chat_id] = acc[m.chat_id] || []).push({
          id: m.id,
          sender: m.sender,
          staff_name: m.staff_name,
          body: m.body,
          createdAt: m.created_at,
        });
        return acc;
      }, {});
    }
    const queue = waitingRes.rows.map((r, i) => ({
      ...serializeChat(r, messagesByChat[r.id] || []),
      position: i + 1,
    }));
    const active = activeRes.rows.map((r) => serializeChat(r, messagesByChat[r.id] || []));
    return res.json({ waitingCount: queue.length, queue, active });
  } catch (err) {
    console.error('chats list error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/chat/:id/claim', requireStaff, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const session = readSessionCookie(req);
  const staffName = session?.userName ? String(session.userName).slice(0, 100) : null;
  try {
    const result = await pool.query(
      "UPDATE live_chats SET status = 'active', claimed_at = COALESCE(claimed_at, now()), claimed_by = $2 WHERE id = $1 AND status <> 'closed' RETURNING id, claimed_by",
      [id, staffName],
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'not found or closed' });
    const nextClaimedBy = result.rows[0].claimed_by || staffName;
    broadcastChat(Number(id), { type: 'chat_status_changed', chatId: Number(id), status: 'active', claimedBy: nextClaimedBy });
    return res.json({ status: 'claimed', claimedBy: nextClaimedBy });
  } catch (err) {
    console.error('chat claim error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/chat/:id/unclaim', requireStaff, csrfProtection, async (req, res) => {
  const id = req.params.id;
  try {
    const result = await pool.query(
      "UPDATE live_chats SET status = 'waiting', claimed_at = NULL, claimed_by = NULL WHERE id = $1 AND status <> 'closed' RETURNING id",
      [id],
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'not found or closed' });
    broadcastChat(Number(id), { type: 'chat_status_changed', chatId: Number(id), status: 'waiting', claimedBy: null });
    return res.json({ status: 'waiting' });
  } catch (err) {
    console.error('chat unclaim error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/chat/:id/staff', requireStaff, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const { body } = req.body || {};
  if (typeof body !== 'string' || body.trim() === '') return res.status(400).json({ error: 'body required' });
  const session = readSessionCookie(req);
  const staffName = session?.userName ? String(session.userName).slice(0, 100) : null;
  try {
    const chatRes = await pool.query('SELECT status, push_endpoint FROM live_chats WHERE id = $1', [id]);
    if (chatRes.rows.length === 0) return res.status(404).json({ error: 'not found' });
    if (chatRes.rows[0].status === 'closed') return res.status(400).json({ error: 'chat closed' });
    const cleanBody = String(body).trim().slice(0, 2000);
    const inserted = await pool.query(
      'INSERT INTO live_chat_messages (chat_id, sender, staff_name, body) VALUES ($1, $2, $3, $4) RETURNING id, created_at',
      [id, 'staff', staffName, cleanBody],
    );
    // Keep claimed_by current if another staff member steps in or replies directly from queue
    await pool.query(
      "UPDATE live_chats SET status = 'active', claimed_at = COALESCE(claimed_at, now()), claimed_by = COALESCE($2, claimed_by) WHERE id = $1",
      [id, staffName],
    );
    const message = inserted.rows[0];
    broadcastChat(Number(id), {
      type: 'message',
      chatId: Number(id),
      id: message.id,
      sender: 'staff',
      staffName: staffName || undefined,
      body: cleanBody,
      createdAt: message.created_at,
    });
    const pushEndpoint = chatRes.rows[0].push_endpoint;
    if (pushEndpoint) {
      void pool
        .query('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = $1', [pushEndpoint])
        .then((subRes) =>
          sendPushToRows(subRes.rows, {
            title: staffName ? `Reply from ${staffName}` : 'LAMT Help Desk Reply',
            body: cleanBody.slice(0, 180),
            url: '/live?tab=help',
            tag: `lamt-help-${id}`,
          }),
        )
        .catch(() => {});
    }
    return res.json({ status: 'sent' });
  } catch (err) {
    console.error('chat staff send error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/chat/:id/close', requireStaff, csrfProtection, async (req, res) => {
  const id = req.params.id;
  try {
    const result = await pool.query(
      "UPDATE live_chats SET status = 'closed', closed_at = now() WHERE id = $1 AND status <> 'closed' RETURNING id",
      [id],
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'not found' });
    broadcastChat(Number(id), { type: 'chat_status_changed', chatId: Number(id), status: 'closed' });
    return res.json({ status: 'closed' });
  } catch (err) {
    console.error('chat close error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

// ---------- Settings, Site Config & Unified Live State ----------

function normalizeReminderDays(input) {
  const raw = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [30, 14, 7, 2];
  const nums = raw
    .map((v) => Math.floor(Number(v)))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365);
  return Array.from(new Set(nums)).sort((a, b) => b - a);
}

async function buildLiveStatePayload() {
  const [settingsRes, configRes, schedRes, annRes] = await Promise.all([
    pool.query('SELECT key, value FROM settings'),
    pool.query('SELECT mode, event_name, target_timestamp, offseason_subtitle, show_arrival_prompt, reminder_days FROM site_config WHERE id = 1'),
    pool.query('SELECT id, time, "end", event, location, original_time, original_end, adjustment_reason, position FROM schedule_items ORDER BY position, id'),
    pool.query('SELECT id, title, body, priority, created_at FROM announcements ORDER BY created_at DESC, id DESC'),
  ]);
  const settings = {};
  for (const row of settingsRes.rows) settings[row.key] = row.value;
  const row = configRes.rows[0] || {
    mode: mapSiteModeToEnum(settings.site_mode),
    event_name: settings.tournament_name || 'LAMT Gold 2027',
    target_timestamp: settings.tournament_date || '',
    offseason_subtitle: '',
    show_arrival_prompt: false,
    reminder_days: [30, 14, 7, 2],
  };
  return {
    serverTime: new Date().toISOString(),
    siteConfig: {
      mode: row.mode,
      eventName: row.event_name,
      targetTimestamp: row.target_timestamp,
      offseasonSubtitle: row.offseason_subtitle,
      showArrivalPrompt: Boolean(row.show_arrival_prompt),
      reminderDays: Array.isArray(row.reminder_days) ? row.reminder_days : [30, 14, 7, 2],
    },
    settings,
    schedule: schedRes.rows,
    announcements: annRes.rows,
  };
}

function formatIcsUtc(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

app.get('/api/calendar/event.ics', async (req, res) => {
  try {
    const [configRes, settingsRes] = await Promise.all([
      pool.query('SELECT event_name, target_timestamp FROM site_config WHERE id = 1'),
      pool.query('SELECT key, value FROM settings'),
    ]);
    const settings = {};
    for (const row of settingsRes.rows) settings[row.key] = row.value;
    let rawTs = configRes.rows[0]?.target_timestamp || '';
    let eventName = configRes.rows[0]?.event_name || 'Los Angeles Math Tournament';
    if (!rawTs && settings.competitions) {
      try {
        const comps = JSON.parse(settings.competitions);
        const activeComp = Array.isArray(comps) ? comps.find((c) => !c.archived && c.showOnHome !== false && c.date) : null;
        if (activeComp?.date) {
          rawTs = activeComp.date;
          if (activeComp.name) eventName = activeComp.name;
        }
      } catch {}
    }
    const parsedMs = rawTs ? Date.parse(rawTs) : Number.NaN;
    if (!Number.isFinite(parsedMs)) {
      return res.status(404).json({ error: 'no event date configured yet' });
    }
    const startDate = new Date(parsedMs);
    const endDate = new Date(parsedMs + 8 * 60 * 60 * 1000);
    const uid = `lamt-${startDate.toISOString().slice(0, 10)}@lamt.net`;
    const nowStamp = formatIcsUtc(new Date());
    const escapedSummary = String(eventName).replace(/[\\,;]/g, '\\$&');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Los Angeles Math Tournament//LAMT Live//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART:${formatIcsUtc(startDate)}`,
      `DTEND:${formatIcsUtc(endDate)}`,
      `SUMMARY:${escapedSummary}`,
      'LOCATION:UCLA Campus\\, Dodd Hall & Dickson Court North\\, Los Angeles\\, CA',
      'DESCRIPTION:Open LAMT Live at https://lamt.net/live for schedules\\, campus maps\\, and real-time updates.',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:LAMT is 7 days away — check roster and logistics on lamt.net/live',
      'TRIGGER:-P7D',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:LAMT starts tomorrow — open LAMT Live for campus guide and schedule',
      'TRIGGER:-PT24H',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:LAMT starts in 2 hours — check Parking Structure 2 & Dickson Court North on LAMT Live',
      'TRIGGER:-PT2H',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="lamt-event.ics"');
    return res.send(ics);
  } catch (err) {
    console.error('ics error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/arrival-plan', limitSubscribe, csrfProtection, async (req, res) => {
  const { role = 'competitor', arrivalMethod, arrivalWindow } = req.body || {};
  const validRoles = ['competitor', 'coach', 'parent'];
  const validMethods = ['School Bus', 'Parent Drop-Off', 'Student Parking'];
  const validWindows = ['7:30-8:00 AM', '8:00-8:30 AM', 'After 8:30 AM'];
  if (
    !validRoles.includes(String(role)) ||
    !validMethods.includes(String(arrivalMethod)) ||
    !validWindows.includes(String(arrivalWindow))
  ) {
    return res.status(400).json({ error: 'valid role, arrivalMethod, and arrivalWindow required' });
  }
  try {
    await pool.query(
      'INSERT INTO arrival_plans (role, arrival_method, arrival_window) VALUES ($1, $2, $3)',
      [String(role), String(arrivalMethod), String(arrivalWindow)],
    );
    return res.status(201).json({ status: 'recorded' });
  } catch (err) {
    console.error('arrival plan error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

async function handleLiveStateGet(req, res) {
  const cached = cacheGet('live:state');
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    return res.json({ ...cached, serverTime: new Date().toISOString() });
  }
  try {
    const payload = await buildLiveStatePayload();
    cacheSet('live:state', payload, CACHE_TTL.liveState);
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    return res.json(payload);
  } catch (err) {
    console.error('live state error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
}

app.get('/api/live/state', handleLiveStateGet);
app.get('/live/state', handleLiveStateGet);

app.get('/admin/telemetry', requireStaff, limitSession, enforceSessionRevocation, async (req, res) => {
  try {
    const [subRes, chatRes, arrRes] = await Promise.all([
      pool.query('SELECT role, audience_role, COUNT(*)::int AS cnt FROM push_subscriptions GROUP BY role, audience_role'),
      pool.query("SELECT status, COUNT(*)::int AS cnt FROM live_chats WHERE status IN ('waiting', 'active') GROUP BY status"),
      pool.query('SELECT arrival_method, arrival_window, COUNT(*)::int AS cnt FROM arrival_plans GROUP BY arrival_method, arrival_window'),
    ]);
    let studentPushSubscribers = 0;
    let adminPushSubscribers = 0;
    const studentPushByRole = { competitor: 0, coach: 0, parent: 0, all: 0 };
    for (const r of subRes.rows) {
      if (r.role === 'admin') {
        adminPushSubscribers += r.cnt;
      } else {
        studentPushSubscribers += r.cnt;
        const key = ['competitor', 'coach', 'parent'].includes(r.audience_role) ? r.audience_role : 'all';
        studentPushByRole[key] += r.cnt;
      }
    }
    let waitingChats = 0;
    let activeChats = 0;
    for (const r of chatRes.rows) {
      if (r.status === 'waiting') waitingChats = r.cnt;
      if (r.status === 'active') activeChats = r.cnt;
    }
    let arrivalTotal = 0;
    const byMethod = {};
    const byWindow = {};
    for (const r of arrRes.rows) {
      arrivalTotal += r.cnt;
      byMethod[r.arrival_method] = (byMethod[r.arrival_method] || 0) + r.cnt;
      byWindow[r.arrival_window] = (byWindow[r.arrival_window] || 0) + r.cnt;
    }
    return res.json({
      pushSubscribers: studentPushSubscribers + adminPushSubscribers,
      studentPushSubscribers,
      studentPushByRole,
      adminPushSubscribers,
      waitingChats,
      activeChats,
      openTickets: waitingChats + activeChats,
      arrivalPlanBreakdown: {
        total: arrivalTotal,
        byMethod,
        byWindow,
      },
    });
  } catch (err) {
    console.error('telemetry error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.patch('/site-config', requireAdmin, csrfProtection, async (req, res) => {
  const { mode, eventName, targetTimestamp, offseasonSubtitle, showArrivalPrompt } = req.body || {};
  if (mode !== undefined && !['OFFSEASON', 'PRE_LAUNCH', 'LIVE_DAY', 'POST_EVENT'].includes(String(mode))) {
    return res.status(400).json({ error: 'invalid mode' });
  }
  try {
    const existingRes = await pool.query('SELECT mode, event_name, target_timestamp, offseason_subtitle, show_arrival_prompt, reminder_days, reminders_sent_days FROM site_config WHERE id = 1');
    const cur = existingRes.rows[0] || {
      mode: 'OFFSEASON',
      event_name: 'LAMT Gold 2027',
      target_timestamp: '',
      offseason_subtitle: '',
      show_arrival_prompt: false,
      reminder_days: [30, 14, 7, 2],
      reminders_sent_days: [],
    };
    const nextTimestamp = targetTimestamp !== undefined ? String(targetTimestamp) : cur.target_timestamp;
    const nextReminderDays =
      req.body?.reminderDays !== undefined
        ? normalizeReminderDays(req.body.reminderDays)
        : Array.isArray(cur.reminder_days)
          ? cur.reminder_days
          : [30, 14, 7, 2];
    const nextSentDays =
      nextTimestamp !== cur.target_timestamp
        ? []
        : Array.isArray(cur.reminders_sent_days)
          ? cur.reminders_sent_days
          : [];
    const next = {
      mode: mode !== undefined ? String(mode) : cur.mode,
      event_name: eventName !== undefined ? String(eventName) : cur.event_name,
      target_timestamp: nextTimestamp,
      offseason_subtitle: offseasonSubtitle !== undefined ? String(offseasonSubtitle) : cur.offseason_subtitle,
      show_arrival_prompt: showArrivalPrompt !== undefined ? Boolean(showArrivalPrompt) : Boolean(cur.show_arrival_prompt),
      reminder_days: nextReminderDays,
      reminders_sent_days: nextSentDays,
    };
    await pool.query(
      `INSERT INTO site_config (id, mode, event_name, target_timestamp, offseason_subtitle, show_arrival_prompt, reminder_days, reminders_sent_days)
       VALUES (1, $1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET mode = $1, event_name = $2, target_timestamp = $3, offseason_subtitle = $4, show_arrival_prompt = $5, reminder_days = $6, reminders_sent_days = $7`,
      [
        next.mode,
        next.event_name,
        next.target_timestamp,
        next.offseason_subtitle,
        next.show_arrival_prompt,
        next.reminder_days,
        next.reminders_sent_days,
      ],
    );
    const mappedSiteMode = mapEnumToSiteMode(next.mode);
    await pool.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ('site_mode', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()`,
      [mappedSiteMode],
    );
    invalidateLiveCaches('settings');
    return res.json({
      siteConfig: {
        mode: next.mode,
        eventName: next.event_name,
        targetTimestamp: next.target_timestamp,
        offseasonSubtitle: next.offseason_subtitle,
        showArrivalPrompt: next.show_arrival_prompt,
        reminderDays: next.reminder_days,
      },
      siteMode: mappedSiteMode,
    });
  } catch (err) {
    console.error('site config update error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/settings', async (req, res) => {
  const cached = cacheGet('settings');
  if (cached) {
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    return res.json(cached);
  }
  try {
    const result = await pool.query('SELECT key, value FROM settings');
    const settings = {};
    for (const row of result.rows) settings[row.key] = row.value;
    const body = { settings };
    cacheSet('settings', body, CACHE_TTL.settings);
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    return res.json(body);
  } catch (err) {
    console.error('settings get error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.patch('/settings', requireAdmin, csrfProtection, async (req, res) => {
  const entries = req.body || {};
  if (typeof entries !== 'object' || Array.isArray(entries)) {
    return res.status(400).json({ error: 'object required' });
  }
  const allowed = [
    'tournament_date',
    'tournament_name',
    'event1_name',
    'event1_date',
    'event2_name',
    'event2_date',
    'registration_deadline',
    'register_enabled',
    'register_url',
    'competitions',
    'site_mode', // offseason | countdown | tournament | post_event
  ];
  const unknown = Object.keys(entries).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    return res.status(400).json({ error: `unknown settings: ${unknown.join(', ')}` });
  }
  if (
    entries.site_mode !== undefined &&
    !['offseason', 'countdown', 'tournament', 'post_event'].includes(String(entries.site_mode))
  ) {
    return res.status(400).json({ error: 'invalid site_mode' });
  }
  if (entries.competitions !== undefined) {
    try {
      const parsed = JSON.parse(String(entries.competitions));
      if (!Array.isArray(parsed)) {
        return res.status(400).json({ error: 'competitions must be a JSON array' });
      }
    } catch {
      return res.status(400).json({ error: 'competitions must be valid JSON' });
    }
  }
  try {
    const updated = {};
    for (const key of Object.keys(entries)) {
      const value = String(entries[key]);
      await pool.query(
        `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()`,
        [key, value],
      );
      updated[key] = value;
    }
    if (updated.site_mode !== undefined) {
      const enumMode = mapSiteModeToEnum(updated.site_mode);
      await pool.query(
        `INSERT INTO site_config (id, mode) VALUES (1, $1)
         ON CONFLICT (id) DO UPDATE SET mode = $1`,
        [enumMode],
      );
    }
    invalidateLiveCaches('settings');
    return res.json({ status: 'updated', updated });
  } catch (err) {
    console.error('settings update error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

// ---------- Team Management ----------

app.get('/admin/users', requireAdmin, limitSession, enforceSessionRevocation, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, role, permanent, created_at FROM users ORDER BY role DESC, name ASC',
    );
    return res.json({ users: result.rows });
  } catch (err) {
    console.error('users list error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/admin/users', requireAdmin, csrfProtection, async (req, res) => {
  const { name } = req.body || {};
  if (!name || String(name).trim() === '') return res.status(400).json({ error: 'name required' });
  if (hasProfanity(String(name))) return res.status(400).json({ error: 'profanity not allowed' });
  try {
    const result = await pool.query(
      'INSERT INTO users (name, role) VALUES ($1, $2) RETURNING id, name, role, permanent, created_at',
      [String(name).trim().slice(0, 100), 'volunteer'],
    );
    return res.status(201).json({ user: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'name already exists' });
    console.error('user create error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.patch('/admin/users/:id', requireAdmin, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const { role, permanent } = req.body || {};
  const session = readSessionCookie(req);
  if (session && Number(session.userId) === Number(id)) {
    if (role && role !== 'admin') {
      return res.status(403).json({ error: 'cannot change your own role away from admin' });
    }
  }
  // Validate role against allowed values
  if (role !== undefined && !['admin', 'volunteer', 'off'].includes(role)) {
    return res.status(400).json({ error: 'invalid role' });
  }
  try {
    const existing = await pool.query('SELECT permanent, session_version FROM users WHERE id = $1', [id]);
    if (existing.rows.length === 0) return res.status(404).json({ error: 'not found' });
    if (existing.rows[0].permanent && permanent === false) {
      return res.status(403).json({ error: 'cannot remove permanent status' });
    }
    // Block demoting permanent users (Arpit Uppal, Vicky Zhang)
    if (existing.rows[0].permanent && role && role !== 'admin') {
      return res.status(403).json({ error: 'cannot demote permanent user' });
    }
    const newVersion = (existing.rows[0].session_version || 0) + (role || permanent !== undefined ? 1 : 0);
    const result = await pool.query(
      'UPDATE users SET role = COALESCE($1, role), permanent = COALESCE($2, permanent), session_version = $3 WHERE id = $4 RETURNING id, name, role, permanent, created_at',
      [role, permanent, newVersion, id],
    );
    return res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('user update error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.delete('/admin/users/:id', requireAdmin, csrfProtection, async (req, res) => {
  const id = req.params.id;
  const session = readSessionCookie(req);
  if (session && Number(session.userId) === Number(id)) {
    return res.status(403).json({ error: 'cannot delete yourself' });
  }
  try {
    const existing = await pool.query('SELECT permanent FROM users WHERE id = $1', [id]);
    if (existing.rows.length === 0) return res.status(404).json({ error: 'not found' });
    if (existing.rows[0].permanent) return res.status(403).json({ error: 'cannot delete permanent user' });
    await pool.query('DELETE FROM users WHERE id = $1', [id]);
    return res.json({ status: 'deleted' });
  } catch (err) {
    console.error('user delete error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/session', limitSession, (req, res) => {
  const session = readSessionCookie(req);
  // Issue the csrf_token cookie on the login-page GET too, so POST /login's double-submit check is enforceable.
  res.setHeader('Set-Cookie', csrfCookie(issueCsrfToken()));
  if (!session) return res.status(401).json({ authed: false });
  return res.json({ authed: true, user: { id: session.userId, name: session.userName, role: session.userRole } });
});

app.post('/login', limitLogin, csrfProtection, async (req, res) => {
  const { password, name } = req.body || {};
  if (!password || !safeCompare(password, process.env.ADMIN_PASSWORD || '')) {
    return res.status(401).json({ error: 'invalid credentials' });
  }
  if (!name || String(name).trim() === '') {
    return res.status(401).json({ error: 'invalid credentials' });
  }
  try {
    const result = await pool.query('SELECT id, name, role, session_version FROM users WHERE name = $1', [String(name).trim()]);
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'invalid credentials' });
    }
    const user = result.rows[0];
    if (user.role === 'off') {
      return res.status(401).json({ error: 'invalid credentials' });
    }
    const sessionValue = signSession({ userId: user.id, userName: user.name, userRole: user.role, sessionVersion: user.session_version });
    const csrfToken = issueCsrfToken();
    res.setHeader('Set-Cookie', [sessionCookie(sessionValue), csrfCookie(csrfToken)]);
    return res.json({ ok: true, user: { id: user.id, name: user.name, role: user.role } });
  } catch (err) {
    console.error('login error', err.message);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.post('/logout', csrfProtection, async (req, res) => {
  try {
    const token = readSessionValue(req);
    if (token) await revokeSession(token);
  } catch {}
  res.setHeader('Set-Cookie', clearCookie());
  return res.json({ ok: true });
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, '..', '..', 'out');

const SCHEMA_PATH = path.join(__dirname, '..', 'schema.sql');

async function waitForDatabase(maxAttempts = 30, delayMs = 2000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await pool.query('SELECT 1');
      console.log(`Database ready after ${attempt} attempt${attempt === 1 ? '' : 's'}`);
      return true;
    } catch (err) {
      console.log(`Database not ready (attempt ${attempt}/${maxAttempts}): ${err.message}`);
      if (attempt < maxAttempts) await sleep(delayMs);
    }
  }
  console.error('Database never became ready');
  return false;
}

async function runMigrations() {
  try {
    const schema = fs.readFileSync(SCHEMA_PATH, 'utf-8');
    const statements = schema
      .split(/;\s*\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('--'));
    for (const stmt of statements) {
      try {
        await pool.query(stmt + ';');
      } catch (stmtErr) {
        console.error('Schema statement failed:', stmtErr.message, '— SQL:', stmt.slice(0, 80));
      }
    }
    console.log('Database schema initialized');
  } catch (err) {
    console.error('Schema migration failed:', err.message);
  }
}

app.use(express.static(OUT_DIR, { extensions: ['html'], index: 'index.html' }));

app.use((req, res) => {
  res.status(404).json({ error: 'not found' });
});

const port = process.env.PORT || 3000;

function validateSecrets() {
  const required = ['DATABASE_URL', 'SESSION_SECRET', 'ADMIN_PASSWORD', 'UNSUBSCRIBE_SECRET', 'CHAT_TOKEN_SECRET'];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}

validateSecrets();

waitForDatabase()
  .then((ready) => (ready ? runMigrations().then(() => ensureVapidConfig()) : Promise.resolve()))
  .then(() => {
    const server = app.listen(port, () => {
      console.log(`LAMT backend listening on port ${port}`);
    });

    // ---------- WebSocket server for live chat ----------

    const wsConnections = new Map(); // ip -> active connection count
    const WS_MAX_CONNECTIONS = 10;

    const wss = new WebSocketServer({
      server,
      path: '/ws/chat',
      handleProtocols(protocols) {
        return protocols.has(CHAT_SOCKET_PROTOCOL) ? CHAT_SOCKET_PROTOCOL : false;
      },
    });

    wss.on('connection', (ws, req) => {
      try {
        const origin = req.headers.origin;
        if (origin && !allowedOrigins().includes(origin)) {
          ws.close(4003, 'origin not allowed');
          return;
        }

        // Per-IP WebSocket connection rate limit
        const ip = clientIp(req);
        const count = (wsConnections.get(ip) || 0) + 1;
        if (count > WS_MAX_CONNECTIONS) {
          ws.close(4029, 'rate limited');
          return;
        }
        wsConnections.set(ip, count);
        ws.on('close', () => {
          wsConnections.set(ip, Math.max(0, (wsConnections.get(ip) || 1) - 1));
          if (wsConnections.get(ip) === 0) wsConnections.delete(ip);
        });

        const url = new URL(req.url, `http://${req.headers.host}`);
        const chatId = url.searchParams.get('chatId');
        if (!chatId) {
          ws.close(4001, 'missing chat id');
          return;
        }

        // Production sockets connect straight to Railway while the REST cookie
        // belongs to www.lamt.net. Carry the short-lived HMAC token in a
        // WebSocket subprotocol so it is not exposed in the URL or access logs.
        const protocols = String(req.headers['sec-websocket-protocol'] || '')
          .split(',')
          .map((value) => value.trim());
        const tokenProtocol = protocols.find((value) => value.startsWith(CHAT_SOCKET_TOKEN_PREFIX));
        let chatToken = tokenProtocol ? tokenProtocol.slice(CHAT_SOCKET_TOKEN_PREFIX.length) : '';

        // Same-origin development can still authenticate with the HttpOnly cookie.
        if (!chatToken) {
          const cookieHeader = req.headers.cookie || '';
          for (const part of cookieHeader.split(';')) {
            const [name, ...rest] = part.trim().split('=');
            if (name === 'lamt_chat_token') chatToken = rest.join('=');
          }
        }
        if (!chatToken || !verifyChatToken(chatToken, Number(chatId))) {
          ws.close(4001, 'invalid or missing chat token');
          return;
        }

        const id = Number(chatId);
        if (!chatClients.has(id)) chatClients.set(id, new Set());
        chatClients.get(id).add(ws);
        ws.on('close', () => {
          const clients = chatClients.get(id);
          if (clients) {
            clients.delete(ws);
            if (clients.size === 0) chatClients.delete(id);
          }
        });
        ws.on('error', () => {});
      } catch {
        ws.close(4001, 'invalid request');
      }
    });

    async function checkAndSendCountdownReminders() {
      try {
        await pool.query(`ALTER TABLE site_config ADD COLUMN IF NOT EXISTS reminder_days INTEGER[] NOT NULL DEFAULT '{30,14,7,2}'`).catch(() => {});
        await pool.query(`ALTER TABLE site_config ADD COLUMN IF NOT EXISTS reminders_sent_days INTEGER[] NOT NULL DEFAULT '{}'`).catch(() => {});
        const res = await pool.query(
          'SELECT event_name, target_timestamp, reminder_days, reminders_sent_days FROM site_config WHERE id = 1',
        );
        const cfg = res.rows[0];
        if (!cfg || !cfg.target_timestamp) return;
        const targetMs = Date.parse(cfg.target_timestamp);
        if (!Number.isFinite(targetMs)) return;
        const daysUntil = Math.ceil((targetMs - Date.now()) / 86_400_000);
        if (daysUntil < 0) return;

        const reminderDays = Array.isArray(cfg.reminder_days) ? cfg.reminder_days : [30, 14, 7, 2];
        const sentDays = Array.isArray(cfg.reminders_sent_days) ? cfg.reminders_sent_days : [];
        const dueDays = reminderDays.filter((d) => daysUntil <= d && !sentDays.includes(d));
        if (dueDays.length === 0) return;

        const eventName = cfg.event_name || 'LAMT Gold 2027';
        for (const day of dueDays) {
          await sendPushNotification({
            title: `${eventName} in ${day} ${day === 1 ? 'day' : 'days'}`,
            body: `Get ready for ${eventName}! Open LAMT Live for schedules, campus guide, and updates.`,
            url: '/live',
            tag: `lamt-reminder-${day}d`,
            role: 'student',
            topic: 'tournament',
          });
          sentDays.push(day);
        }
        await pool.query('UPDATE site_config SET reminders_sent_days = $1 WHERE id = 1', [sentDays]);
      } catch (err) {
        console.error('countdown reminder check error', err.message);
      }
    }

    setTimeout(() => void checkAndSendCountdownReminders(), 10_000);
    setInterval(() => void checkAndSendCountdownReminders(), 15 * 60 * 1000);

  })
  .catch((err) => console.error('Startup error', err));