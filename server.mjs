// Runs Byline.
//   /app/   the app: ideas, drafts, your week and settings
// Settings:
//   PORT, HOST                where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   BYLINE_PASSWORD           the password (needed when not on your own computer)
//   BYLINE_PUBLIC_URL         the address people use to open Byline, such as https://byline.example.com
//                             (LinkedIn sends you back there after you connect; default: the address in the browser)
//   BYLINE_OPENAI_KEY         your OpenAI key (or enter it in Settings)
//   BYLINE_DATA_DIR           where everything is kept (default ./data)
//   BYLINE_TRUST_PROXY        set to 1 behind a proxy such as Render's
//   BYLINE_SECRET             signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, InputError, MAX_POST } from './src/store.js';
import { authorizeUrl, connect, share, postUrl, LinkedInError } from './src/linkedin.js';
import { draftPost, rewritePost, learnStyle, transcribe, REWRITES, WriterError } from './src/writer.js';
import { nextFreeSlot, upcomingSlots, DAYS } from './src/schedule.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const ID = '([a-f0-9]{12})';
const AUDIO = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.wav': 'audio/wav', '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.mpeg': 'audio/mpeg', '.mpga': 'audio/mpeg' };

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: doFetch = fetch, clock = true } = {}) {
  const dir = dataDir ?? env.BYLINE_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const password = env.BYLINE_PASSWORD || '';
  const trustProxy = env.BYLINE_TRUST_PROXY === '1';
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const openaiKey = () => env.BYLINE_OPENAI_KEY || store.config.openaiKey || '';
  const ai = () => ({ key: openaiKey(), base: env.BYLINE_OPENAI_BASE || undefined, model: store.config.writeModel, style: store.config.style, samples: store.config.samples, fetch: doFetch });
  const li = { authBase: env.BYLINE_LINKEDIN_AUTH_BASE || undefined, apiBase: env.BYLINE_LINKEDIN_API_BASE || undefined, fetch: doFetch };
  const states = new Map(); // LinkedIn sign-in states, used once, for ten minutes

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const s = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (s?.who === 'owner' && password && s.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  const publicUrl = (req) => {
    if (env.BYLINE_PUBLIC_URL) return env.BYLINE_PUBLIC_URL.replace(/\/+$/, '');
    const proto = trustProxy && req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0].trim() : req.socket.encrypted ? 'https' : 'http';
    return `${proto}://${req.headers.host}`;
  };
  const redirectUri = (req) => `${publicUrl(req)}/auth/linkedin/callback`;
  async function readBody(req, max = 500000) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError(max > 1e6 ? 'That memo is over 25 MB. Record a shorter one.' : 'That\'s too big.'); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    const b = await readBody(req);
    try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }
  const needAi = () => {
    if (!openaiKey()) throw new InputError('Add your OpenAI key in Settings to get writing help, or write the post yourself.');
    if (!store.config.writeModel) throw new InputError('Choose a writing model in Settings first.');
  };
  const connected = () => {
    const c = store.config.connection;
    return c && c.expiresAt > now() ? c : null;
  };

  // ----- posting -----
  let sending = false;
  async function sendPost(p) {
    const c = connected();
    if (!c) throw new InputError('Connect LinkedIn in Settings first.');
    p.status = 'posting';
    p.error = null;
    store.save(); // saved first, so a crash never sends it twice
    try {
      const urn = await share({ ...li, accessToken: c.accessToken, sub: c.sub, text: p.text });
      Object.assign(p, { status: 'posted', urn, url: postUrl(urn), postedAt: store.iso() });
    } catch (e) {
      Object.assign(p, { status: 'failed', error: e instanceof LinkedInError ? e.message : `Something went wrong: ${e.message}` });
      if (e instanceof LinkedInError && e.expired) store.setConnection({ ...store.config.connection, expiresAt: 0 });
      if (!(e instanceof LinkedInError)) log(e);
    }
    store.save();
    return p;
  }
  /** Sends every approved post whose time has come, one at a time. */
  async function tick() {
    if (sending) return;
    sending = true;
    try {
      const due = store.posts.filter((p) => p.status === 'scheduled' && Date.parse(p.scheduledFor) <= now()).sort((a, b) => a.scheduledFor.localeCompare(b.scheduledFor));
      for (const p of due) {
        if (!connected()) { Object.assign(p, { status: 'failed', error: 'LinkedIn wasn\'t connected when this was due. Connect LinkedIn in Settings, then schedule it again.' }); store.save(); continue; }
        await sendPost(p);
      }
    } finally { sending = false; }
  }

  const state = (req) => {
    const c = store.config;
    const conn = c.connection;
    return {
      ideas: store.ideas,
      posts: store.posts,
      settings: {
        writeModel: c.writeModel, transcribeModel: c.transcribeModel, monthlyAiCalls: c.monthlyAiCalls, aiLeft: store.aiLeft(), timeZone: c.timeZone, slots: c.slots, samples: c.samples, style: c.style,
        hasOpenAI: Boolean(openaiKey()), openaiFromServer: Boolean(env.BYLINE_OPENAI_KEY), linkedinClientId: c.linkedinClientId, hasLinkedinSecret: Boolean(c.linkedinClientSecret),
        redirectUri: redirectUri(req),
      },
      linkedin: conn ? { name: conn.name, picture: conn.picture, expiresAt: new Date(conn.expiresAt).toISOString(), connected: conn.expiresAt > now() } : null,
      upcoming: upcomingSlots(c.slots, c.timeZone, now(), 3).map((t) => new Date(t).toISOString()),
      rewrites: Object.keys(REWRITES), days: DAYS, maxPost: MAX_POST,
      setup: { passwordSet: Boolean(password) },
    };
  };

  async function routes(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    // LinkedIn's sign-in sends the browser here and back.
    if (route === '/auth/linkedin/start' && method === 'GET') {
      if (!signedIn(req)) return redirect(res, '/app/');
      const c = store.config;
      if (!c.linkedinClientId || !c.linkedinClientSecret) return redirect(res, '/app/#settings?linkedin=setup');
      const st = crypto.randomBytes(18).toString('base64url');
      states.set(st, now() + 10 * 60e3);
      return redirect(res, authorizeUrl({ authBase: li.authBase, clientId: c.linkedinClientId, redirectUri: redirectUri(req), state: st }));
    }
    if (route === '/auth/linkedin/callback' && method === 'GET') {
      if (!signedIn(req)) return redirect(res, '/app/');
      const st = url.searchParams.get('state') ?? '';
      const expires = states.get(st);
      states.delete(st);
      if (!expires || expires < now()) return redirect(res, '/app/#settings?linkedin=expired');
      if (url.searchParams.get('error')) return redirect(res, '/app/#settings?linkedin=declined');
      try {
        const c = store.config;
        store.setConnection(await connect({ ...li, clientId: c.linkedinClientId, clientSecret: c.linkedinClientSecret, redirectUri: redirectUri(req), code: url.searchParams.get('code') ?? '', now: now() }));
        return redirect(res, '/app/#settings?linkedin=connected');
      } catch (e) {
        log(e instanceof LinkedInError ? e.message : e);
        return redirect(res, '/app/#settings?linkedin=failed');
      }
    }
    if (!route.startsWith('/api/')) return false;

    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-byline'] !== '1') return send(res, 403, { error: 'Sign in from the app.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set BYLINE_PASSWORD to sign in from another computer.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-byline'] !== '1') return send(res, 403, { error: 'Changes must come from the app.' });

    if (route === '/api/state' && method === 'GET') return send(res, 200, state(req));
    if (route === '/api/settings' && method === 'PUT') { store.setSettings(await readJson(req)); return send(res, 200, { ok: true }); }
    if (route === '/api/linkedin/disconnect' && method === 'POST') { store.setConnection(null); return send(res, 200, { ok: true }); }
    if (route === '/api/style/learn' && method === 'POST') {
      needAi(); store.spendAi();
      store.setSettings({ style: await learnStyle({ ...ai() }) });
      return send(res, 200, { style: store.config.style });
    }

    // ideas
    if (route === '/api/ideas' && method === 'POST') return send(res, 201, { idea: store.addIdea(await readJson(req)) });
    if (route === '/api/ideas/memo' && method === 'POST') {
      if (!openaiKey()) throw new InputError('Add your OpenAI key in Settings to turn voice memos into text.');
      const name = decodeURIComponent(String(req.headers['x-filename'] ?? 'memo.mp3'));
      const ext = path.extname(name).toLowerCase();
      if (!AUDIO[ext]) throw new InputError('Use a voice memo such as M4A, MP3, WAV or WebM.');
      const data = await readBody(req, 25 * 1048576);
      store.spendAi();
      const text = await transcribe({ key: openaiKey(), base: env.BYLINE_OPENAI_BASE || undefined, model: store.config.transcribeModel, data, type: AUDIO[ext], name: `memo${ext}`, fetch: doFetch });
      return send(res, 201, { idea: store.addIdea({ kind: 'memo', text }) });
    }
    if ((m = new RegExp(`^/api/ideas/${ID}$`).exec(route)) && method === 'DELETE') return store.removeIdea(m[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'That idea isn\'t here.' });
    if ((m = new RegExp(`^/api/ideas/${ID}/draft$`).exec(route)) && method === 'POST') {
      const i = store.idea(m[1]);
      if (!i) return send(res, 404, { error: 'That idea isn\'t here.' });
      needAi(); store.spendAi();
      const text = await draftPost({ ...ai(), idea: [i.text, i.link ? `Link: ${i.link}` : ''].filter(Boolean).join('\n') });
      return send(res, 201, { post: store.addPost({ text: text.slice(0, MAX_POST), ideaId: i.id }) });
    }

    // posts
    if (route === '/api/posts' && method === 'POST') return send(res, 201, { post: store.addPost(await readJson(req)) });
    if ((m = new RegExp(`^/api/posts/${ID}(?:/(approve|schedule|unschedule|send|rewrite|undo|copy))?$`).exec(route))) {
      const p = store.post(m[1]);
      if (!p) return send(res, 404, { error: 'That post isn\'t here.' });
      const what = m[2];
      if (!what && method === 'PUT') { store.setText(p, (await readJson(req)).text); return send(res, 200, { post: p }); }
      if (!what && method === 'DELETE') { store.removePost(p.id); return send(res, 200, { ok: true }); }
      if (method !== 'POST') return send(res, 404, { error: 'Not found.' });
      if (what === 'approve') {
        const yes = (await readJson(req)).approved !== false;
        if (!['draft', 'approved', 'scheduled', 'failed'].includes(p.status)) throw new InputError('This post has already gone to LinkedIn.');
        Object.assign(p, yes ? { status: 'approved', approvedAt: store.iso(), scheduledFor: null, error: null } : { status: 'draft', approvedAt: null, scheduledFor: null });
        store.save();
        return send(res, 200, { post: p });
      }
      if (what === 'schedule') {
        if (!['approved', 'scheduled'].includes(p.status)) throw new InputError('Approve the post before you schedule it.');
        const b = await readJson(req);
        let at;
        if (b.at === 'next') {
          const taken = store.posts.filter((x) => x !== p && x.status === 'scheduled').map((x) => Date.parse(x.scheduledFor));
          at = nextFreeSlot(store.config.slots, store.config.timeZone, now(), taken);
          if (!at) throw new InputError('There are no free slots in the next six weeks. Add slots in Settings, or choose a time.');
        } else {
          at = Date.parse(b.at);
          if (!Number.isFinite(at)) throw new InputError('Choose a date and time.');
          if (at < now() + 60e3) throw new InputError('Choose a time in the future.');
          if (at > now() + 366 * 86400e3) throw new InputError('Choose a time within the next year.');
        }
        Object.assign(p, { status: 'scheduled', scheduledFor: store.iso(at), error: null });
        store.save();
        return send(res, 200, { post: p });
      }
      if (what === 'unschedule') { if (p.status !== 'scheduled') throw new InputError('This post isn\'t scheduled.'); Object.assign(p, { status: 'approved', scheduledFor: null }); store.save(); return send(res, 200, { post: p }); }
      if (what === 'send') {
        if (!['approved', 'scheduled', 'failed'].includes(p.status) || (p.status === 'failed' && !p.approvedAt)) throw new InputError('Approve the post before you send it.');
        if (!connected()) throw new InputError('Connect LinkedIn in Settings first.');
        await sendPost(p);
        return send(res, p.status === 'posted' ? 200 : 502, p.status === 'posted' ? { post: p } : { error: p.error, post: p });
      }
      if (what === 'rewrite') {
        needAi();
        const how = (await readJson(req)).how;
        if (!REWRITES[how]) throw new InputError('Choose how to rewrite it.');
        if (['posting', 'posted', 'unknown'].includes(p.status)) throw new InputError('This post has already gone to LinkedIn.');
        store.spendAi();
        const text = await rewritePost({ ...ai(), text: p.text, how });
        store.setText(p, text.slice(0, MAX_POST), { keepPrevious: true });
        return send(res, 200, { post: p });
      }
      if (what === 'undo') { if (!p.previous) throw new InputError('There\'s nothing to undo.'); store.setText(p, p.previous); return send(res, 200, { post: p }); }
      if (what === 'copy') return send(res, 201, { post: store.addPost({ text: p.text, ideaId: p.ideaId }) });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) { if ((await routes(req, res, url)) !== false) return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') return redirect(res, '/app/');
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError || e instanceof WriterError || e instanceof LinkedInError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  let timer = null;
  if (clock) {
    timer = setInterval(() => tick().catch(log), 30e3);
    timer.unref();
    server.on('close', () => clearInterval(timer));
  }
  Object.assign(server, { store, password, tick });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Byline is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No BYLINE_PASSWORD set, so it only works from this computer.');
    console.log('  Keep it running: scheduled posts go out only while Byline is running.');
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
