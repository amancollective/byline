// Byline's data, kept in the data folder:
//   config.json   your keys, settings and LinkedIn connection (readable by its owner only)
//   byline.json   ideas, posts and this month's usage
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanSlots, validZone } from './schedule.js';

export class InputError extends Error {}
const id = () => crypto.randomBytes(6).toString('hex');
const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Post text keeps its line breaks. */
export const postText = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
export const MAX_POST = 3000;

function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}

export const DEFAULTS = { openaiKey: '', writeModel: '', transcribeModel: 'whisper-1', monthlyAiCalls: 300, timeZone: 'UTC', slots: [{ day: 2, time: '08:30' }, { day: 4, time: '09:00' }], samples: [], style: '', linkedinClientId: '', linkedinClientSecret: '', connection: null };

export class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    fs.mkdirSync(dir, { recursive: true });
    this.configFile = path.join(dir, 'config.json');
    this.dataFile = path.join(dir, 'byline.json');
    this.config = { ...DEFAULTS, ...readJson(this.configFile, {}) };
    const d = readJson(this.dataFile, {});
    this.ideas = d.ideas ?? [];
    this.posts = d.posts ?? [];
    this.usage = d.usage ?? { month: '', ai: 0 };
    // A post that was being sent when the server stopped may or may not be on LinkedIn.
    for (const p of this.posts) if (p.status === 'posting') { p.status = 'unknown'; p.error = 'Byline stopped while sending this. Check your LinkedIn feed before sending it again.'; }
  }
  iso(t = this.now()) { return new Date(t).toISOString(); }
  saveConfig() { writeJson(this.configFile, this.config, 0o600); }
  save() { writeJson(this.dataFile, { ideas: this.ideas, posts: this.posts, usage: this.usage }); }

  aiLeft() {
    const m = this.iso().slice(0, 7);
    if (this.usage.month !== m) this.usage = { month: m, ai: 0 };
    return Math.max(0, this.config.monthlyAiCalls - this.usage.ai);
  }
  spendAi() {
    if (this.aiLeft() <= 0) throw new InputError(`You've used this month's ${this.config.monthlyAiCalls} writing requests. Raise the limit in Settings, or write this one yourself.`);
    this.usage.ai++;
    this.save();
  }

  setSettings(input = {}) {
    const c = this.config;
    for (const k of ['openaiKey', 'linkedinClientSecret']) {
      if (input[k] === null) c[k] = '';
      else if (typeof input[k] === 'string' && input[k].trim()) {
        const v = input[k].trim();
        if (/\s/.test(v) || v.length > 300) throw new InputError('That doesn\'t look like a key.');
        c[k] = v;
      }
    }
    if (input.linkedinClientId !== undefined) { const v = line(input.linkedinClientId, 100); if (v && !/^[\w-]+$/.test(v)) throw new InputError('The LinkedIn Client ID has letters and numbers only.'); c.linkedinClientId = v; }
    for (const f of ['writeModel', 'transcribeModel']) {
      if (input[f] === undefined) continue;
      const v = line(input[f], 80);
      if (v && !/^[\w.:-]+$/.test(v)) throw new InputError('A model name has letters, numbers, dots and dashes only.');
      c[f] = f === 'transcribeModel' ? v || 'whisper-1' : v;
    }
    if (input.monthlyAiCalls !== undefined) { const n = Number(input.monthlyAiCalls); if (!(Number.isInteger(n) && n >= 0 && n <= 100000)) throw new InputError('The limit is a whole number.'); c.monthlyAiCalls = n; }
    if (input.timeZone !== undefined) { if (!validZone(input.timeZone)) throw new InputError('Choose a time zone like America/New_York.'); c.timeZone = input.timeZone; }
    if (input.slots !== undefined) { try { c.slots = cleanSlots(input.slots); } catch (e) { throw new InputError(e.message); } }
    if (input.samples !== undefined) {
      if (!Array.isArray(input.samples)) throw new InputError('Examples should be a list.');
      c.samples = input.samples.map(postText).filter(Boolean).slice(0, 8).map((s) => s.slice(0, MAX_POST));
    }
    if (input.style !== undefined) c.style = postText(input.style).slice(0, 1500);
    this.saveConfig();
  }
  setConnection(conn) { this.config.connection = conn; this.saveConfig(); }

  // ----- ideas -----
  idea(iid) { return this.ideas.find((i) => i.id === iid) ?? null; }
  addIdea({ kind = 'note', text, link }) {
    const t = postText(text).slice(0, 5000);
    let l = '';
    if (kind === 'link') {
      try { const u = new URL(String(link ?? '').trim()); if (!/^https?:$/.test(u.protocol)) throw new Error(); l = u.href; } catch { throw new InputError('Give a link starting with https://.'); }
    }
    if (!t && !l) throw new InputError('Write a few words about the idea.');
    if (!['note', 'memo', 'link'].includes(kind)) throw new InputError('Unknown kind of idea.');
    const i = { id: id(), kind, text: t, link: l, createdAt: this.iso(), used: false };
    this.ideas.unshift(i);
    if (this.ideas.length > 500) this.ideas.length = 500;
    this.save();
    return i;
  }
  removeIdea(iid) { const n = this.ideas.length; this.ideas = this.ideas.filter((i) => i.id !== iid); this.save(); return this.ideas.length < n; }

  // ----- posts -----
  post(pid) { return this.posts.find((p) => p.id === pid) ?? null; }
  addPost({ text, ideaId = null }) {
    const t = postText(text);
    if (!t) throw new InputError('Write the post first.');
    if (t.length > MAX_POST) throw new InputError(`LinkedIn posts are up to ${MAX_POST.toLocaleString('en')} characters. This one is ${t.length.toLocaleString('en')}.`);
    const p = { id: id(), text: t, previous: null, ideaId, status: 'draft', createdAt: this.iso(), updatedAt: this.iso(), scheduledFor: null };
    this.posts.unshift(p);
    if (ideaId) { const i = this.idea(ideaId); if (i) i.used = true; }
    this.save();
    return p;
  }
  /** Any change to the words sends a post back to draft, so nothing changed goes out unapproved. */
  setText(p, text, { keepPrevious = false } = {}) {
    if (['posting', 'posted', 'unknown'].includes(p.status)) throw new InputError('This post has already gone to LinkedIn. Change it there, or make a copy.');
    const t = postText(text);
    if (!t) throw new InputError('A post needs some words.');
    if (t.length > MAX_POST) throw new InputError(`LinkedIn posts are up to ${MAX_POST.toLocaleString('en')} characters. This one is ${t.length.toLocaleString('en')}.`);
    if (t === p.text) return p;
    p.previous = keepPrevious ? p.text : null;
    p.text = t;
    if (p.status !== 'draft') { p.status = 'draft'; p.scheduledFor = null; p.approvedAt = null; p.error = null; }
    p.updatedAt = this.iso();
    this.save();
    return p;
  }
  removePost(pid) {
    const p = this.post(pid);
    if (!p) return false;
    if (p.status === 'posting') throw new InputError('This post is being sent right now.');
    this.posts = this.posts.filter((x) => x !== p);
    this.save();
    return true;
  }
}
