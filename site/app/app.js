// The Byline app. It talks to the Byline server, which keeps your ideas and posts,
// calls OpenAI with your key and posts to LinkedIn on schedule. On GitHub Pages
// (or with #demo) it shows made-up posts, and nothing leaves the page.
const $ = (id) => document.getElementById(id);
const DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || location.hash === '#demo' || sessionStorage.getItem('byline:demo') === '1';
if (location.hash === '#demo') { sessionStorage.setItem('byline:demo', '1'); history.replaceState(null, '', '#write'); }
const REWRITE_NAMES = { hook: 'Sharper opening', shorter: 'Shorter', plainer: 'Plainer words', question: 'End with a question', fix: 'Fix spelling' };
const STATUS_NAMES = { draft: 'Draft', approved: 'Approved', scheduled: 'Scheduled', posting: 'Sending', posted: 'Posted', failed: 'Didn\'t post', unknown: 'Check LinkedIn' };
const SEE_MORE = 210;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
  return e;
}
let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000); }
const showError = (id, msg) => { $(id).textContent = msg || ''; $(id).hidden = !msg; };
const tz = () => S?.settings.timeZone || 'UTC';
const when = (iso, opts = {}) => new Intl.DateTimeFormat('en-US', { timeZone: tz(), weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...opts }).format(new Date(iso));
const dayKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

// ----- talking to the server -----
class ApiError extends Error { constructor(msg, status, body) { super(msg); this.status = status; this.body = body; } }
const server = {
  async call(path, { method = 'GET', body, raw, headers = {} } = {}) {
    let res;
    try {
      res = await fetch(path, { method, credentials: 'same-origin', headers: { ...(method !== 'GET' ? { 'X-Byline': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    } catch { throw new ApiError('Byline isn\'t answering. Is the server running?', 0, {}); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(j.error || `Something went wrong (${res.status}).`, res.status, j);
    return j;
  },
  state() { return this.call('../api/state'); },
  addIdea(b) { return this.call('../api/ideas', { method: 'POST', body: b }); },
  memo(file) { return this.call('../api/ideas/memo', { method: 'POST', raw: file, headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) } }); },
  removeIdea(id) { return this.call(`../api/ideas/${id}`, { method: 'DELETE' }); },
  draftIdea(id) { return this.call(`../api/ideas/${id}/draft`, { method: 'POST' }); },
  addPost(b) { return this.call('../api/posts', { method: 'POST', body: b }); },
  savePost(id, text) { return this.call(`../api/posts/${id}`, { method: 'PUT', body: { text } }); },
  removePost(id) { return this.call(`../api/posts/${id}`, { method: 'DELETE' }); },
  act(id, what, body = {}) { return this.call(`../api/posts/${id}/${what}`, { method: 'POST', body }); },
  saveSettings(b) { return this.call('../api/settings', { method: 'PUT', body: b }); },
  learn() { return this.call('../api/style/learn', { method: 'POST' }); },
  disconnect() { return this.call('../api/linkedin/disconnect', { method: 'POST' }); },
  login(password) { return this.call('../api/login', { method: 'POST', body: { password } }); },
};

// ----- the demo -----
function demoBackend() {
  let n = 0;
  const id = () => `demo${String(++n).padStart(8, '0')}`;
  const now = Date.now();
  const day = 86400e3;
  const mk = (text, status, extra = {}) => ({ id: id(), text, previous: null, status, createdAt: new Date(now - 3 * day).toISOString(), scheduledFor: null, ...extra });
  const s = {
    ideas: [
      { id: id(), kind: 'note', text: 'Free plan cost us more than it made', createdAt: new Date(now - day).toISOString(), used: true },
      { id: id(), kind: 'memo', text: 'hiring our first engineer took four months and the thing that finally worked was telling twelve people exactly what was broken', createdAt: new Date(now - 2 * day).toISOString(), used: false },
      { id: id(), kind: 'link', text: 'Founder-led sales, and why we still do it', link: 'https://example.com/founder-led-sales', createdAt: new Date(now - 3 * day).toISOString(), used: false },
    ],
    posts: [
      mk('We gave our product away for two years.\n\nIt cost us more than it made, and it taught our customers the wrong thing about what we were worth.\n\nWhen we finally charged, the people who stayed used it twice as much.\n\nWhat did your free plan teach your customers?', 'scheduled', { approvedAt: new Date(now).toISOString(), scheduledFor: new Date(now + 2 * day).toISOString() }),
      mk('Our first engineering hire took four months.\n\nWhat finally worked wasn\'t a job post. It was telling twelve people exactly what was broken.', 'approved', { approvedAt: new Date(now).toISOString() }),
      mk('Churn taught us more about onboarding than any survey did.', 'draft'),
      mk('A customer call last week changed our roadmap. Here\'s the one question she asked.', 'posted', { postedAt: new Date(now - 5 * day).toISOString(), url: null }),
    ],
    settings: { writeModel: 'gpt-4o-mini', transcribeModel: 'whisper-1', monthlyAiCalls: 300, aiLeft: 287, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', slots: [{ day: 2, time: '08:30' }, { day: 4, time: '09:00' }, { day: 5, time: '12:00' }], samples: ['We hired slowly on purpose this year.\n\nHere\'s what that cost us, and what it saved.'], style: '- Short sentences\n- Opens with a story\n- Plain words, no hype\n- Ends with a question', hasOpenAI: true, openaiFromServer: false, linkedinClientId: 'demo', hasLinkedinSecret: true, redirectUri: 'https://your-byline.example.com/auth/linkedin/callback' },
    linkedin: { name: 'Maya Okafor (example)', picture: null, expiresAt: new Date(now + 50 * day).toISOString(), connected: true },
    upcoming: [], rewrites: Object.keys(REWRITE_NAMES), days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], maxPost: 3000, setup: { passwordSet: false }, demo: true,
  };
  // The next three weeks of slots, in this browser's time zone.
  for (let i = 0; i < 21; i++) {
    const d = new Date(now + i * day);
    for (const sl of s.settings.slots.filter((x) => x.day === d.getDay())) { const [h, m] = sl.time.split(':').map(Number); d.setHours(h, m, 0, 0); if (d.getTime() > now) s.upcoming.push(d.toISOString()); }
  }
  s.posts[0].scheduledFor = s.upcoming[0] ?? s.posts[0].scheduledFor;
  const post = (pid) => s.posts.find((p) => p.id === pid);
  const ok = (x = { ok: true }) => Promise.resolve(JSON.parse(JSON.stringify(x)));
  const no = (m) => Promise.reject(new ApiError(m, 400, {}));
  const toDraft = (p) => Object.assign(p, { status: 'draft', scheduledFor: null, approvedAt: null });
  return {
    state: () => ok(s),
    addIdea(b) { if (!b.text && !b.link) return no('Write a few words about the idea.'); const i = { id: id(), kind: b.link ? 'link' : 'note', text: b.text, link: b.link, createdAt: new Date().toISOString(), used: false }; s.ideas.unshift(i); return ok({ idea: i }); },
    memo: () => no('In the demo you can\'t add voice memos.'),
    removeIdea(iid) { s.ideas = s.ideas.filter((i) => i.id !== iid); return ok(); },
    draftIdea(iid) { const i = s.ideas.find((x) => x.id === iid); i.used = true; const p = mk(`${i.text.charAt(0).toUpperCase()}${i.text.slice(1)}.\n\n(In your own Byline, this draft comes from your OpenAI key, written in the style of your past posts.)`, 'draft'); s.posts.unshift(p); return ok({ post: p }); },
    addPost(b) { const p = mk(b.text || 'New post', 'draft'); s.posts.unshift(p); return ok({ post: p }); },
    savePost(pid, text) { const p = post(pid); if (p.text !== text) { p.text = text; toDraft(p); } return ok({ post: p }); },
    removePost(pid) { s.posts = s.posts.filter((p) => p.id !== pid); return ok(); },
    act(pid, what, b) {
      const p = post(pid);
      if (what === 'approve') Object.assign(p, b.approved === false ? { status: 'draft', approvedAt: null, scheduledFor: null } : { status: 'approved', approvedAt: new Date().toISOString(), scheduledFor: null });
      else if (what === 'schedule') { const taken = s.posts.filter((x) => x.status === 'scheduled').map((x) => x.scheduledFor); Object.assign(p, { status: 'scheduled', scheduledFor: b.at === 'next' ? s.upcoming.find((t) => !taken.includes(t)) : new Date(b.at).toISOString() }); }
      else if (what === 'unschedule') Object.assign(p, { status: 'approved', scheduledFor: null });
      else if (what === 'send') return no('In the demo, nothing is sent to LinkedIn.');
      else if (what === 'rewrite') { p.previous = p.text; p.text = b.how === 'shorter' ? p.text.split('\n\n').slice(0, 2).join('\n\n') : b.how === 'question' ? `${p.text}\n\nHas this happened to you?` : p.text; toDraft(p); }
      else if (what === 'undo') { p.text = p.previous; p.previous = null; toDraft(p); }
      else if (what === 'copy') { const c = mk(p.text, 'draft'); s.posts.unshift(c); return ok({ post: c }); }
      return ok({ post: p });
    },
    saveSettings(b) { Object.assign(s.settings, b); return ok(); },
    learn: () => ok({ style: s.settings.style }),
    disconnect: () => no('In the demo, the example account stays connected.'),
    login: () => ok(),
    demo: true,
  };
}
const api = DEMO ? demoBackend() : server;

// ----- state -----
let S = null;
let filter = 'draft';
let openId = null;
async function refresh() {
  try { S = await api.state(); } catch (e) {
    if (e.status === 401) return showSignin(e.body?.passwordSet);
    $('offline').hidden = false;
    for (const t of TABS) $(t).hidden = true;
    return;
  }
  $('signin').hidden = true;
  $('offline').hidden = true;
  render();
}
function showSignin(passwordSet) {
  for (const t of TABS) $(t).hidden = true;
  $('signin').hidden = false;
  if (!passwordSet) showError('signin-error', 'Byline only opens on the computer it runs on until a password is set. Set BYLINE_PASSWORD on the server to use it from here.');
}
$('signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api.login($('password').value); $('password').value = ''; showError('signin-error', ''); await refresh(); } catch (err) { showError('signin-error', err.message); }
});

const TABS = ['write', 'week', 'settings'];
const NOTICES = { connected: 'LinkedIn is connected. Approved posts can now go out.', declined: 'LinkedIn wasn\'t connected: the sign-in was cancelled.', expired: 'That LinkedIn sign-in took too long or was already used. Try Connect LinkedIn again.', failed: 'LinkedIn didn\'t connect. Check the Client ID, Client secret and redirect URL, then try again.', setup: 'Add your LinkedIn app\'s Client ID and Client secret first.' };
function showTab() {
  if (!S) return;
  const [name, query] = location.hash.slice(1).split('?');
  const tab = TABS.includes(name) ? name : 'write';
  for (const t of TABS) $(t).hidden = t !== tab;
  for (const a of document.querySelectorAll('#tabs a')) { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  const note = new URLSearchParams(query ?? '').get('linkedin');
  $('notice').hidden = !NOTICES[note];
  $('notice').textContent = NOTICES[note] ?? '';
  if (note === 'setup') $('li-setup').open = true;
}
window.addEventListener('hashchange', () => { if (location.hash === '#demo') location.reload(); else showTab(); });

function render() {
  const li = S.linkedin;
  $('who').textContent = li?.connected ? `Posting as ${li.name}` : li ? 'LinkedIn needs connecting again' : 'LinkedIn isn\'t connected yet';
  renderIdeas();
  renderPosts();
  renderWeek();
  renderSettings();
  showTab();
}
const canWrite = () => S.settings.hasOpenAI && S.settings.writeModel;

// ----- ideas -----
function renderIdeas() {
  $('ideas').replaceChildren(...S.ideas.map((i) => el('li', { class: `idea${i.used ? ' used' : ''}` },
    el('div', { class: 'split' }, el('span', { class: 'kind', text: i.kind === 'memo' ? 'Voice memo' : i.kind === 'link' ? 'Link' : 'Note' }), i.used ? el('span', { class: 'mute', text: 'Drafted' }) : null),
    i.text ? el('p', { text: i.text }) : null,
    i.link ? el('p', { class: 'mute', text: i.link }) : null,
    el('div', { class: 'row' },
      el('button', { class: 'btn small primary', type: 'button', disabled: !canWrite(), title: canWrite() ? '' : 'Add your OpenAI key and a writing model in Settings', onclick: async (e) => {
        e.currentTarget.disabled = true; e.currentTarget.textContent = 'Drafting…';
        try { const { post } = await api.draftIdea(i.id); openId = post.id; filter = 'draft'; await refresh(); } catch (err) { toast(err.message); await refresh(); }
      } }, 'Draft a post'),
      el('button', { class: 'btn small', type: 'button', onclick: async () => { try { const { post } = await api.addPost({ text: [i.text, i.link].filter(Boolean).join('\n\n'), ideaId: i.id }); openId = post.id; filter = 'draft'; await refresh(); } catch (err) { toast(err.message); } } }, 'Write it myself'),
      el('button', { class: 'btn small danger', type: 'button', onclick: async () => { try { await api.removeIdea(i.id); await refresh(); } catch (err) { toast(err.message); } } }, 'Remove')))));
}
$('idea-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('idea-text').value.trim();
  const link = $('idea-link').value.trim();
  try { await api.addIdea(link ? { kind: 'link', text, link } : { kind: 'note', text }); $('idea-text').value = ''; $('idea-link').value = ''; await refresh(); } catch (err) { toast(err.message); }
});
$('memo').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  toast('Turning the memo into text…');
  try { await api.memo(f); await refresh(); toast('Voice memo added as an idea.'); } catch (err) { toast(err.message); }
});

// ----- posts -----
const GROUPS = { draft: ['draft'], approved: ['approved'], scheduled: ['scheduled', 'posting'], posted: ['posted'], attention: ['failed', 'unknown'] };
const GROUP_NAMES = { draft: 'Drafts', approved: 'Approved', scheduled: 'Scheduled', posted: 'Posted', attention: 'Needs a look' };
function renderPosts() {
  const opened = S.posts.find((x) => x.id === openId);
  if (opened) filter = Object.entries(GROUPS).find(([, st]) => st.includes(opened.status))?.[0] ?? filter;
  const counts = Object.fromEntries(Object.entries(GROUPS).map(([g, st]) => [g, S.posts.filter((p) => st.includes(p.status)).length]));
  $('post-tabs').replaceChildren(...Object.keys(GROUPS).filter((g) => g !== 'attention' || counts.attention).map((g) => el('button', { type: 'button', role: 'tab', 'aria-selected': g === filter ? 'true' : 'false', onclick: () => { filter = g; openId = null; renderPosts(); } }, `${GROUP_NAMES[g]} ${counts[g]}`)));
  const list = S.posts.filter((p) => GROUPS[filter].includes(p.status)).sort((a, b) => (filter === 'scheduled' ? a.scheduledFor.localeCompare(b.scheduledFor) : (b.postedAt ?? b.createdAt).localeCompare(a.postedAt ?? a.createdAt)));
  $('posts').replaceChildren(...list.map((p) => el('li', { class: `post${p.id === openId ? ' open' : ''}`, tabindex: '0', onclick: () => openPost(p.id), onkeydown: (e) => { if (e.key === 'Enter') openPost(p.id); } },
    el('p', { text: p.text }),
    el('span', { class: `badge ${p.status}`, text: p.status === 'scheduled' ? when(p.scheduledFor) : p.status === 'posted' ? `Posted ${when(p.postedAt, { hour: undefined, minute: undefined })}` : STATUS_NAMES[p.status] }))));
  $('no-posts').hidden = list.length > 0;
  $('no-posts').textContent = { draft: 'No drafts. Draft one from an idea, or write one.', approved: 'Nothing approved and waiting. Approve a draft to schedule it.', scheduled: 'Nothing scheduled.', posted: 'Nothing posted from Byline yet.', attention: '' }[filter];
  const p = S.posts.find((x) => x.id === openId);
  $('editor').hidden = !p;
  if (p) fillEditor(p);
}
function openPost(pid) {
  const p = S.posts.find((x) => x.id === pid);
  openId = pid;
  filter = Object.entries(GROUPS).find(([, st]) => st.includes(p.status))[0];
  renderPosts();
  $('editor').scrollIntoView?.({ block: 'nearest' });
}
function nextSlot(p) {
  const taken = S.posts.filter((x) => x !== p && x.status === 'scheduled').map((x) => Date.parse(x.scheduledFor));
  return S.upcoming.find((t) => !taken.some((x) => Math.abs(x - Date.parse(t)) < 60e3)) ?? null;
}
function fillEditor(p) {
  const locked = ['posting', 'posted', 'unknown'].includes(p.status);
  $('ed-title').textContent = locked ? 'Sent to LinkedIn' : p.status === 'draft' ? 'Draft' : 'Ready to post';
  $('ed-status').className = `badge ${p.status}`;
  $('ed-status').textContent = STATUS_NAMES[p.status];
  if (document.activeElement !== $('ed-text')) $('ed-text').value = p.text;
  $('ed-text').readOnly = locked;
  $('ed-rewrites').replaceChildren(...(locked ? [] : S.rewrites.map((how) => el('button', { class: 'btn small', type: 'button', disabled: !canWrite(), title: canWrite() ? '' : 'Add your OpenAI key and a writing model in Settings', onclick: async (e) => {
    e.currentTarget.disabled = true;
    try { await saveIfChanged(p); await api.act(p.id, 'rewrite', { how }); await refresh(); } catch (err) { showError('ed-error', err.message); await refresh(); }
  } }, REWRITE_NAMES[how] ?? how))));
  $('ed-undo').hidden = !p.previous || locked;
  $('ed-save').hidden = locked;
  updatePreview();
  showError('ed-error', p.status === 'failed' || p.status === 'unknown' ? p.error : '');
  // What happens next
  const steps = $('ed-steps');
  const btn = (label, fn, cls = 'btn') => el('button', { class: cls, type: 'button', onclick: async (e) => { e.currentTarget.disabled = true; try { await fn(); await refresh(); } catch (err) { showError('ed-error', err.message); await refresh(); } } }, label);
  const slot = nextSlot(p);
  const pick = el('input', { type: 'datetime-local', 'aria-label': 'Choose a time' });
  const pickRow = el('div', { class: 'row' }, el('span', { class: 'mute', text: 'Or choose a time (this computer\'s clock):' }), pick, btn('Schedule', () => { if (!pick.value) throw new Error('Choose a date and time.'); return api.act(p.id, 'schedule', { at: new Date(pick.value).toISOString() }); }));
  const connected = S.linkedin?.connected;
  const sendNow = btn('Post now', async () => { if (!confirm('Post this on LinkedIn now, as you, for anyone to see?')) return; await api.act(p.id, 'send'); toast('Posted on LinkedIn.'); });
  const items = {
    draft: () => [el('p', { class: 'quiet', text: 'Nothing goes to LinkedIn until you approve it. Any change after approving sends it back here.' }), btn('Approve this post', async () => { await saveIfChanged(p); await api.act(p.id, 'approve', { approved: true }); }, 'btn primary')],
    approved: () => [el('p', { class: 'ok-line', text: 'Approved.' }), slot ? btn(`Schedule for ${when(slot)}`, () => api.act(p.id, 'schedule', { at: 'next' }), 'btn primary') : el('p', { class: 'mute', text: 'No free slots. Add slots in Settings, or choose a time.' }), pickRow, connected ? sendNow : null, btn('Back to draft', () => api.act(p.id, 'approve', { approved: false }))],
    scheduled: () => [el('p', { class: 'ok-line', text: `Goes out ${when(p.scheduledFor)}.` }), connected ? null : el('p', { class: 'bad-line', text: 'Connect LinkedIn in Settings, or this won\'t go out.' }), btn('Unschedule', () => api.act(p.id, 'unschedule')), connected ? sendNow : null],
    posting: () => [el('p', { class: 'quiet', text: 'Sending to LinkedIn now.' })],
    posted: () => [el('p', { class: 'ok-line', text: `Posted ${when(p.postedAt)}.` }), p.url ? el('a', { class: 'btn', href: p.url, target: '_blank', rel: 'noopener' }, 'Open on LinkedIn') : null, btn('Make a copy', async () => { const { post } = await api.act(p.id, 'copy'); openId = post.id; })],
    failed: () => [el('p', { class: 'quiet', text: 'It didn\'t go out. Fix what the message says, then approve it again.' }), btn('Approve again', () => api.act(p.id, 'approve', { approved: true }), 'btn primary')],
    unknown: () => [btn('Make a copy', async () => { const { post } = await api.act(p.id, 'copy'); openId = post.id; })],
  };
  steps.replaceChildren(...(items[p.status]?.() ?? []).filter(Boolean));
}
function updatePreview() {
  const text = $('ed-text').value;
  const n = text.trim().length;
  $('ed-count').textContent = `${n.toLocaleString()} of ${S.maxPost.toLocaleString()} characters.${n > SEE_MORE ? ` LinkedIn shows about the first ${SEE_MORE} before "see more", so the opening carries the post.` : ''}`;
  $('ed-count').className = n > S.maxPost ? 'error' : 'mute';
  const name = S.linkedin?.name ?? 'You';
  $('pv-name').textContent = name;
  $('pv-avatar').textContent = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const cut = text.length > SEE_MORE || text.split('\n').length > 3;
  const lines = text.split('\n').slice(0, 3).join('\n');
  $('pv-text').replaceChildren(cut ? lines.slice(0, SEE_MORE).replace(/\s+\S*$/, '') : text, cut ? el('span', { class: 'more', text: '…see more' }) : '');
}
$('ed-text').addEventListener('input', updatePreview);
async function saveIfChanged(p) { if ($('ed-text').value.trim() !== p.text) await api.savePost(p.id, $('ed-text').value); }
$('ed-save').addEventListener('click', async () => {
  const p = S.posts.find((x) => x.id === openId);
  const was = p.status;
  try { await api.savePost(p.id, $('ed-text').value); showError('ed-error', ''); $('ed-text').blur(); await refresh(); toast(was !== 'draft' && $('ed-text').value.trim() !== p.text ? 'Saved. The change sent it back to draft: approve it again.' : 'Saved.'); } catch (err) { showError('ed-error', err.message); }
});
$('ed-undo').addEventListener('click', async () => { try { await api.act(openId, 'undo'); await refresh(); } catch (e) { toast(e.message); } });
$('ed-remove').addEventListener('click', async () => {
  const p = S.posts.find((x) => x.id === openId);
  if (!confirm(p.status === 'posted' ? 'Remove this from Byline? It stays on LinkedIn.' : 'Remove this post?')) return;
  try { await api.removePost(p.id); openId = null; await refresh(); } catch (e) { toast(e.message); }
});
$('ed-close').addEventListener('click', () => { openId = null; renderPosts(); });
$('new-post').addEventListener('click', async () => { try { const { post } = await api.addPost({ text: 'Write your post here.' }); openId = post.id; filter = 'draft'; await refresh(); $('ed-text').select(); } catch (e) { toast(e.message); } });

// ----- your week -----
function renderWeek() {
  const scheduled = S.posts.filter((p) => p.status === 'scheduled');
  $('week-lead').textContent = scheduled.length ? `${scheduled.length} post${scheduled.length === 1 ? '' : 's'} scheduled. Times are in ${tz()}.` : `Nothing scheduled yet. Approve posts, then schedule them into your slots. Times are in ${tz()}.`;
  const days = [];
  for (let i = 0; i < 7; i++) days.push(Date.now() + i * 86400e3);
  $('calendar').replaceChildren(...days.map((d, i) => {
    const key = dayKey(d);
    const slots = S.upcoming.filter((t) => dayKey(Date.parse(t)) === key);
    const posts = scheduled.filter((p) => dayKey(Date.parse(p.scheduledFor)) === key);
    const times = [...new Set([...slots, ...posts.map((p) => p.scheduledFor)].map((t) => new Date(t).toISOString()))].sort();
    return el('div', { class: `day${i === 0 ? ' today' : ''}` },
      el('h3', { text: new Intl.DateTimeFormat('en-US', { timeZone: tz(), weekday: 'short', day: 'numeric' }).format(new Date(d)) }),
      times.map((t) => {
        const p = posts.find((x) => Math.abs(Date.parse(x.scheduledFor) - Date.parse(t)) < 60e3);
        const time = el('time', { text: new Intl.DateTimeFormat('en-US', { timeZone: tz(), hour: 'numeric', minute: '2-digit' }).format(new Date(t)) });
        return p ? el('div', { class: 'slot full', tabindex: '0', onclick: () => { location.hash = '#write'; openPost(p.id); } }, time, p.text.split('\n')[0].slice(0, 60)) : el('div', { class: 'slot' }, time, 'Open slot');
      }));
  }));
  const posted = S.posts.filter((p) => p.status === 'posted').sort((a, b) => b.postedAt.localeCompare(a.postedAt));
  $('posted').replaceChildren(...(posted.length ? posted.slice(0, 12).map((p) => el('li', {}, el('div', { class: 'mute', text: when(p.postedAt) }), el('div', { text: p.text.split('\n')[0].slice(0, 120) }), p.url ? el('a', { href: p.url, target: '_blank', rel: 'noopener' }, 'Open on LinkedIn') : null)) : [el('li', { class: 'mute', text: 'Nothing posted from Byline yet.' })]));
  const weeks = [];
  for (let w = 5; w >= 0; w--) {
    const end = Date.now() - w * 7 * 86400e3;
    weeks.push({ label: w === 0 ? 'This week' : `${w} wk ago`, n: posted.filter((p) => { const t = Date.parse(p.postedAt); return t <= end && t > end - 7 * 86400e3; }).length });
  }
  const max = Math.max(1, ...weeks.map((w) => w.n));
  $('stats').replaceChildren(...weeks.map((w) => { const bar = el('span'); bar.style.height = `${(w.n / max) * 80}%`; return el('div', {}, el('b', { text: String(w.n) }), bar, w.label); }));
}

// ----- settings -----
function renderSettings() {
  if (document.activeElement && $('settings').contains(document.activeElement)) return;
  const st = S.settings;
  const li = S.linkedin;
  $('li-status').replaceChildren(li?.connected ? el('p', { class: 'ok-line', text: `Connected as ${li.name}. LinkedIn asks you to connect again by ${new Date(li.expiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.` })
    : li ? el('p', { class: 'bad-line', text: 'The LinkedIn connection has run out. Connect LinkedIn again so scheduled posts can go out.' })
      : el('p', { class: 'quiet', text: 'Byline posts through your own LinkedIn app, which takes about ten minutes to set up once.' }));
  if (!st.linkedinClientId) $('li-setup').open = true;
  $('redirect-uri').textContent = st.redirectUri;
  $('li-client').value = st.linkedinClientId;
  $('li-secret').value = '';
  $('li-secret').placeholder = st.hasLinkedinSecret ? 'Saved. Type a new one to replace it.' : 'Paste the client secret';
  $('li-secret-saved').hidden = !st.hasLinkedinSecret;
  $('li-connect').textContent = li ? 'Connect again' : 'Connect LinkedIn';
  $('li-disconnect').hidden = !li;
  // When
  const zones = Intl.supportedValuesOf?.('timeZone') ?? [st.timeZone];
  if (!zones.includes(st.timeZone)) zones.unshift(st.timeZone);
  if (!zones.includes('UTC')) zones.unshift('UTC');
  $('tz').replaceChildren(...zones.map((z) => el('option', { value: z, selected: z === st.timeZone }, z.replace(/_/g, ' '))));
  renderSlots(st.slots);
  // Voice
  const samples = st.samples.length ? st.samples : ['', ''];
  $('samples').replaceChildren(...samples.map((s, i) => el('textarea', { rows: '4', 'aria-label': `Past post ${i + 1}`, placeholder: `A post you wrote (${i + 1})` }, s)));
  $('style').value = st.style;
  // AI
  $('openai-key').value = '';
  $('openai-key').disabled = st.openaiFromServer;
  $('openai-key').placeholder = st.openaiFromServer ? 'Set on the server' : st.hasOpenAI ? 'Saved. Type a new one to replace it.' : 'Paste your OpenAI key';
  $('openai-saved').hidden = !st.hasOpenAI;
  $('openai-remove').hidden = !st.hasOpenAI || st.openaiFromServer;
  $('write-model').value = st.writeModel;
  $('ai-limit').value = st.monthlyAiCalls;
  $('ai-left').textContent = `${st.aiLeft} writing requests left this month.`;
}
function renderSlots(slots) {
  $('slots').replaceChildren(...slots.map((s) => el('li', {},
    el('select', { 'aria-label': 'Day' }, S.days.map((d, i) => el('option', { value: String(i), selected: i === s.day }, d))),
    el('input', { type: 'time', value: s.time, 'aria-label': 'Time' }),
    el('button', { class: 'btn small', type: 'button', onclick: (e) => e.currentTarget.closest('li').remove() }, 'Remove'))));
}
const readSlots = () => [...$('slots').querySelectorAll('li')].map((li) => ({ day: Number(li.querySelector('select').value), time: li.querySelector('input').value }));
$('add-slot').addEventListener('click', () => renderSlots([...readSlots(), { day: 3, time: '09:00' }]));
$('add-sample').addEventListener('click', () => { if ($('samples').children.length < 8) $('samples').append(el('textarea', { rows: '4', 'aria-label': 'Past post', placeholder: 'A post you wrote' })); });
async function saveSettings(body, msg = 'Saved.') { try { await api.saveSettings(body); document.activeElement?.blur(); await refresh(); toast(msg); } catch (e) { toast(e.message); } }
$('li-form').addEventListener('submit', (e) => { e.preventDefault(); const b = { linkedinClientId: $('li-client').value.trim() }; if ($('li-secret').value.trim()) b.linkedinClientSecret = $('li-secret').value.trim(); saveSettings(b); });
$('li-connect').addEventListener('click', (e) => { if (api.demo) { e.preventDefault(); toast('In the demo, the example account is already connected.'); } });
$('li-disconnect').addEventListener('click', async () => { if (!confirm('Disconnect LinkedIn? Scheduled posts won\'t go out until you connect again.')) return; try { await api.disconnect(); await refresh(); } catch (e) { toast(e.message); } });
$('when-form').addEventListener('submit', (e) => { e.preventDefault(); saveSettings({ timeZone: $('tz').value, slots: readSlots() }); });
$('voice-form').addEventListener('submit', (e) => { e.preventDefault(); saveSettings({ samples: [...$('samples').querySelectorAll('textarea')].map((t) => t.value), style: $('style').value }); });
$('learn').addEventListener('click', async (e) => {
  e.currentTarget.disabled = true;
  try { await api.saveSettings({ samples: [...$('samples').querySelectorAll('textarea')].map((t) => t.value) }); await api.learn(); document.activeElement?.blur(); await refresh(); toast('Style notes written from your posts. Change anything that\'s off.'); } catch (err) { toast(err.message); }
  e.currentTarget.disabled = false;
});
$('ai-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const b = { writeModel: $('write-model').value, monthlyAiCalls: Number($('ai-limit').value) };
  if ($('openai-key').value.trim()) b.openaiKey = $('openai-key').value.trim();
  saveSettings(b);
});
$('openai-remove').addEventListener('click', () => saveSettings({ openaiKey: null }, 'Key removed.'));

if (DEMO) $('demo-bar').hidden = false;
refresh();
