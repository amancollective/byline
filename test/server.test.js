import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, fakeServices, OPENAI_KEY, tmpDir, NOW } from './helpers.js';
import { staticFile } from '../server.mjs';

async function connectLinkedIn(t) {
  await t.json('/api/settings', { method: 'PUT', body: { linkedinClientId: 'li-client', linkedinClientSecret: 'li-secret' } });
  const go = await t.call('/auth/linkedin/start');
  assert.equal(go.status, 302);
  const to = new URL(go.headers.get('location'));
  assert.equal(to.pathname, '/oauth/v2/authorization');
  assert.equal(to.searchParams.get('scope'), 'openid profile w_member_social');
  assert.equal(to.searchParams.get('redirect_uri'), `${t.base}/auth/linkedin/callback`);
  const back = await t.call(`/auth/linkedin/callback?code=good-code&state=${to.searchParams.get('state')}`);
  assert.equal(back.headers.get('location'), '/app/#settings?linkedin=connected');
}

test('the app loads, only from this computer without a password, and a password protects it', async () => {
  let t = await start();
  try {
    const page = await fetch(`${t.base}/app/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    const s = await t.json('/api/state');
    assert.equal(s.linkedin, null);
    assert.equal(s.settings.redirectUri, `${t.base}/auth/linkedin/callback`);
    assert.equal((await fetch(`${t.base}/api/posts`, { method: 'POST', body: '{}' })).status, 403);
    assert.equal((await fetch(`${t.base}/api/state`, { headers: { 'X-Forwarded-For': '203.0.113.9' } })).status, 401);
  } finally { await t.close(); }
  t = await start({ BYLINE_PASSWORD: 'open sesame', BYLINE_PUBLIC_URL: 'https://byline.example.com/' });
  try {
    assert.equal((await t.call('/api/state')).status, 401);
    assert.equal((await t.call('/auth/linkedin/start')).headers.get('location'), '/app/');
    assert.equal((await t.call('/api/login', { method: 'POST', body: { password: 'open sesame' } })).status, 200);
    assert.equal((await t.json('/api/state')).settings.redirectUri, 'https://byline.example.com/auth/linkedin/callback');
  } finally { await t.close(); }
});

test('connecting LinkedIn: the state is checked and used once, and the token stays on the server', async () => {
  const svc = await fakeServices();
  const t = await start(svc.env);
  try {
    // Without the app's keys, it says what to set up.
    assert.equal((await t.call('/auth/linkedin/start')).headers.get('location'), '/app/#settings?linkedin=setup');
    // A made-up state is turned away.
    assert.equal((await t.call('/auth/linkedin/callback?code=good-code&state=nope')).headers.get('location'), '/app/#settings?linkedin=expired');
    await connectLinkedIn(t);
    const tok = svc.calls.find((c) => c.path === '/oauth/v2/accessToken');
    assert.equal(tok.redirectUri, `${t.base}/auth/linkedin/callback`);
    const s = await t.json('/api/state');
    assert.equal(s.linkedin.name, 'Maya Okafor');
    assert.equal(s.linkedin.connected, true);
    assert.equal(s.linkedin.expiresAt, new Date(NOW + 5184000e3).toISOString());
    const raw = JSON.stringify(s);
    assert.ok(!raw.includes('li-token') && !raw.includes('li-secret'));
    assert.equal(fs.statSync(path.join(t.dataDir, 'config.json')).mode & 0o777, 0o600);
    // A wrong code doesn't connect.
    const go = new URL((await t.call('/auth/linkedin/start')).headers.get('location'));
    assert.equal((await t.call(`/auth/linkedin/callback?code=bad&state=${go.searchParams.get('state')}`)).headers.get('location'), '/app/#settings?linkedin=failed');
    await t.json('/api/linkedin/disconnect', { method: 'POST' });
    assert.equal((await t.json('/api/state')).linkedin, null);
  } finally { await t.close(); await svc.close(); }
});

test('nothing posts without approval, a change sends a post back to draft, and scheduled posts go out on time', async () => {
  const svc = await fakeServices();
  const t = await start(svc.env);
  try {
    await connectLinkedIn(t);
    await t.json('/api/settings', { method: 'PUT', body: { timeZone: 'UTC', slots: [{ day: 4, time: '09:00' }] } });
    const { post: p } = await t.json('/api/posts', { method: 'POST', body: { text: 'Our first engineering hire took four months.\n\n\n\nWhat finally worked?  ' } });
    assert.equal(p.text, 'Our first engineering hire took four months.\n\nWhat finally worked?');
    assert.equal(p.status, 'draft');
    // A draft can't be scheduled or sent.
    let r = await t.call(`/api/posts/${p.id}/schedule`, { method: 'POST', body: { at: 'next' } });
    assert.match((await r.json()).error, /Approve the post/);
    r = await t.call(`/api/posts/${p.id}/send`, { method: 'POST' });
    assert.match((await r.json()).error, /Approve the post/);
    // Approve, then schedule in the next slot.
    await t.json(`/api/posts/${p.id}/approve`, { method: 'POST', body: { approved: true } });
    let s = await t.json(`/api/posts/${p.id}/schedule`, { method: 'POST', body: { at: 'next' } });
    assert.equal(s.post.scheduledFor, '2027-03-11T09:00:00.000Z');
    // Changing the words sends it back to draft, unscheduled.
    s = await t.json(`/api/posts/${p.id}`, { method: 'PUT', body: { text: 'Our first engineering hire took four months. Here is why.' } });
    assert.equal(s.post.status, 'draft');
    assert.equal(s.post.scheduledFor, null);
    await t.json(`/api/posts/${p.id}/approve`, { method: 'POST', body: {} });
    await t.json(`/api/posts/${p.id}/schedule`, { method: 'POST', body: { at: 'next' } });
    // A second post takes the slot after.
    const { post: q } = await t.json('/api/posts', { method: 'POST', body: { text: 'Why we killed our free plan.' } });
    await t.json(`/api/posts/${q.id}/approve`, { method: 'POST', body: {} });
    assert.equal((await t.json(`/api/posts/${q.id}/schedule`, { method: 'POST', body: { at: 'next' } })).post.scheduledFor, '2027-03-18T09:00:00.000Z');
    assert.match((await (await t.call(`/api/posts/${q.id}/schedule`, { method: 'POST', body: { at: '2027-03-01T09:00:00Z' } })).json()).error, /future/);
    // Before its time, nothing goes out.
    await t.server.tick();
    assert.equal(svc.calls.filter((c) => c.path === '/v2/ugcPosts').length, 0);
    t.clock.t = Date.parse('2027-03-11T09:00:30Z');
    await t.server.tick();
    await t.server.tick();
    const shares = svc.calls.filter((c) => c.path === '/v2/ugcPosts');
    assert.equal(shares.length, 1, 'sent once');
    assert.equal(shares[0].headers['x-restli-protocol-version'], '2.0.0');
    assert.deepEqual(shares[0].json, { author: 'urn:li:person:abc123', lifecycleState: 'PUBLISHED', specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text: 'Our first engineering hire took four months. Here is why.' }, shareMediaCategory: 'NONE' } }, visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' } });
    s = await t.json('/api/state');
    const sent = s.posts.find((x) => x.id === p.id);
    assert.equal(sent.status, 'posted');
    assert.equal(sent.url, 'https://www.linkedin.com/feed/update/urn:li:share:70000000000000001/');
    assert.equal((await t.call(`/api/posts/${p.id}`, { method: 'PUT', body: { text: 'Edit after posting' } })).status, 400);
    // A copy starts as a new draft.
    const copy = await t.json(`/api/posts/${p.id}/copy`, { method: 'POST' });
    assert.equal(copy.post.status, 'draft');

    // Sending now, when LinkedIn turns it down, keeps the post and says why.
    svc.state.shareStatus = 403;
    r = await t.call(`/api/posts/${q.id}/send`, { method: 'POST' });
    assert.equal(r.status, 502);
    const failed = await r.json();
    assert.equal(failed.post.status, 'failed');
    assert.match(failed.error, /Share on LinkedIn product/);
    svc.state.shareStatus = 201;
    r = await t.call(`/api/posts/${q.id}/send`, { method: 'POST' });
    assert.equal((await r.json()).post.status, 'posted');
  } finally { await t.close(); await svc.close(); }
});

test('if LinkedIn has gone away when a post is due, it waits for you', async () => {
  const svc = await fakeServices();
  const dataDir = tmpDir();
  let t = await start(svc.env, { dataDir });
  try {
    await connectLinkedIn(t);
    const { post: p } = await t.json('/api/posts', { method: 'POST', body: { text: 'Hello.' } });
    await t.json(`/api/posts/${p.id}/approve`, { method: 'POST', body: {} });
    await t.json(`/api/posts/${p.id}/schedule`, { method: 'POST', body: { at: '2027-03-12T10:00:00Z' } });
    t.clock.t = Date.parse('2027-06-01T00:00:00Z'); // after the connection has run out
    await t.server.tick();
    const s = await t.json('/api/state');
    assert.equal(s.linkedin.connected, false);
    assert.equal(s.posts[0].status, 'failed');
    assert.match(s.posts[0].error, /wasn't connected/);
    assert.equal(svc.calls.filter((c) => c.path === '/v2/ugcPosts').length, 0);
    // A post caught mid-send by a restart is never sent again by itself.
    t.server.store.posts[0].status = 'posting';
    t.server.store.save();
  } finally { await t.close(); }
  t = await start(svc.env, { dataDir });
  try {
    const p = (await t.json('/api/state')).posts[0];
    assert.equal(p.status, 'unknown');
    assert.match(p.error, /Check your LinkedIn feed/);
  } finally { await t.close(); await svc.close(); }
});

test('writing help with OpenAI: drafts from ideas and memos, rewrites with undo, and your style', async () => {
  const svc = await fakeServices();
  const t = await start(svc.env);
  try {
    const { idea } = await t.json('/api/ideas', { method: 'POST', body: { kind: 'note', text: 'Free plan cost us more than it made' } });
    let r = await t.call(`/api/ideas/${idea.id}/draft`, { method: 'POST' });
    assert.match((await r.json()).error, /OpenAI key/);
    await t.json('/api/settings', { method: 'PUT', body: { openaiKey: OPENAI_KEY, writeModel: 'gpt-test', monthlyAiCalls: 4, samples: ['Short post one.\nWith a line break.', 'Short post two?'], style: '- Short sentences' } });
    const st = await t.json('/api/state');
    assert.ok(!JSON.stringify(st).includes(OPENAI_KEY));
    r = await t.call(`/api/ideas/${idea.id}/draft`, { method: 'POST' });
    assert.equal(r.status, 201);
    const { post } = await r.json();
    assert.equal(post.text, svc.state.reply);
    assert.equal(post.status, 'draft');
    const chat = svc.calls.find((c) => c.path === '/openai/v1/chat/completions').json;
    assert.equal(chat.model, 'gpt-test');
    assert.match(chat.messages[0].content, /Never invent results/);
    assert.match(chat.messages[0].content, /--- Example 2 ---\nShort post two\?/);
    assert.match(chat.messages[0].content, /- Short sentences/);
    assert.match(chat.messages[1].content, /Free plan cost us more than it made/);
    assert.equal((await t.json('/api/state')).ideas[0].used, true);
    // Rewrite, then undo.
    svc.state.reply = 'Shorter.';
    const rw = await t.json(`/api/posts/${post.id}/rewrite`, { method: 'POST', body: { how: 'shorter' } });
    assert.equal(rw.post.text, 'Shorter.');
    assert.match(svc.calls.filter((c) => c.path === '/openai/v1/chat/completions').at(-1).json.messages[1].content, /about a third shorter/);
    const un = await t.json(`/api/posts/${post.id}/undo`, { method: 'POST' });
    assert.equal(un.post.text, 'We gave our product away for two years.\n\nIt cost us more than it made.');
    // A voice memo becomes an idea.
    r = await t.call('/api/ideas/memo', { method: 'POST', raw: Buffer.from('pretend audio'), headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': 'memo.m4a' } });
    assert.equal(r.status, 201);
    assert.equal((await r.json()).idea.text, 'Hiring our first engineer took four months.');
    assert.ok(svc.calls.find((c) => c.path === '/openai/v1/audio/transcriptions').hasFile);
    // Learning your style
    svc.state.reply = '- Short sentences\n- Ends with a question';
    const ls = await t.json('/api/style/learn', { method: 'POST' });
    assert.equal(ls.style, '- Short sentences\n- Ends with a question');
    // The monthly limit (4) has been reached.
    r = await t.call(`/api/posts/${post.id}/rewrite`, { method: 'POST', body: { how: 'hook' } });
    assert.match((await r.json()).error, /this month's 4 writing requests/);
  } finally { await t.close(); await svc.close(); }
});

test('settings turn down bad input, and only the site folders are served', async () => {
  const t = await start();
  try {
    for (const body of [{ openaiKey: 'has spaces' }, { writeModel: 'bad model!' }, { timeZone: 'Mars/Olympus' }, { slots: [{ day: 9, time: '09:00' }] }, { monthlyAiCalls: -1 }, { linkedinClientId: 'a b' }]) {
      assert.equal((await t.call('/api/settings', { method: 'PUT', body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await t.call('/api/posts', { method: 'POST', body: { text: 'x'.repeat(3001) } })).status, 400);
    assert.equal((await t.call('/api/ideas', { method: 'POST', body: { kind: 'link', link: 'javascript:alert(1)' } })).status, 400);
  } finally { await t.close(); }
  assert.ok(staticFile('/app/'));
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/app/%2e%2e/%2e%2e/server.mjs'), null);
});
