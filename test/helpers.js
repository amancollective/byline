import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';

export const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'byline-test-'));
export const NOW = Date.parse('2027-03-10T12:00:00Z'); // a Wednesday
export const OPENAI_KEY = 'sk-test-0123456789';

/** A pretend LinkedIn (sign-in, who you are, and sharing) and a pretend OpenAI, on one server. */
export async function fakeServices() {
  const calls = [];
  const state = { shareStatus: 201, n: 0, reply: 'We gave our product away for two years.\n\nIt cost us more than it made.' };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://x');
    const call = { method: req.method, path: url.pathname, auth: req.headers.authorization, headers: req.headers, body };
    calls.push(call);
    const out = (status, o, h = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/oauth/v2/accessToken') {
      const f = new URLSearchParams(body);
      if (f.get('code') !== 'good-code' || f.get('client_secret') !== 'li-secret') return out(400, { error: 'invalid_request', error_description: 'Unable to retrieve access token: appid/redirect uri/code verifier does not match authorization code.' });
      call.redirectUri = f.get('redirect_uri');
      return out(200, { access_token: 'li-token', expires_in: 5184000, scope: 'openid,profile,w_member_social' });
    }
    if (url.pathname === '/v2/userinfo') {
      if (req.headers.authorization !== 'Bearer li-token') return out(401, { message: 'Invalid access token' });
      return out(200, { sub: 'abc123', name: 'Maya Okafor', given_name: 'Maya', family_name: 'Okafor', picture: null });
    }
    if (url.pathname === '/v2/ugcPosts') {
      if (req.headers.authorization !== 'Bearer li-token') return out(401, { message: 'Invalid access token' });
      if (state.shareStatus !== 201) return out(state.shareStatus, { message: 'Not enough permissions to access: ugcPosts.CREATE.NO_VERSION' });
      call.json = JSON.parse(body);
      state.n++;
      return out(201, {}, { 'X-RestLi-Id': `urn:li:share:7000000000000000${state.n}` });
    }
    if (url.pathname === '/openai/v1/chat/completions') {
      if (req.headers.authorization !== `Bearer ${OPENAI_KEY}`) return out(401, { error: { message: 'Incorrect API key provided.' } });
      call.json = JSON.parse(body);
      return out(200, { choices: [{ message: { content: state.reply } }] });
    }
    if (url.pathname === '/openai/v1/audio/transcriptions') {
      call.hasFile = /filename="memo\.m4a"/.test(body) && /name="model"\r\n\r\nwhisper-1/.test(body);
      return out(200, { text: 'Hiring our first engineer took four months.' });
    }
    out(404, { message: 'Not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { calls, state, env: { BYLINE_LINKEDIN_AUTH_BASE: base, BYLINE_LINKEDIN_API_BASE: base, BYLINE_OPENAI_BASE: `${base}/openai` }, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

export async function start(env = {}, { dataDir = tmpDir(), clock = { t: NOW } } = {}) {
  const server = createServer({ env, dataDir, log: () => {}, now: () => clock.t, clock: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (p, { method = 'GET', body, raw, headers = {} } = {}) => {
    const h = { ...(method !== 'GET' ? { 'X-Byline': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers };
    const r = await fetch(base + p, { method, headers: h, body: raw ?? (body ? JSON.stringify(body) : undefined), redirect: 'manual' });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return r;
  };
  const json = async (p, o) => (await call(p, o)).json();
  return { server, base, call, json, dataDir, clock, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
