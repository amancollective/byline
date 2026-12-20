// Your LinkedIn account, through LinkedIn's own self-serve access: "Sign In with
// LinkedIn using OpenID Connect" to know who you are, and "Share on LinkedIn" to
// post as you. You make the LinkedIn app yourself, so the access is yours.

export class LinkedInError extends Error {
  constructor(msg, { expired = false } = {}) { super(msg); this.expired = expired; }
}
export const SCOPES = 'openid profile w_member_social';

export function authorizeUrl({ authBase = 'https://www.linkedin.com', clientId, redirectUri, state }) {
  return `${authBase}/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state, scope: SCOPES })}`;
}

async function call(url, init, fetchFn) {
  let res;
  try { res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(30e3) }); } catch (e) { throw new LinkedInError(`Couldn't reach LinkedIn: ${e.message}`); }
  const text = await res.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = j?.error_description ?? j?.message ?? j?.error ?? (text.slice(0, 200) || `HTTP ${res.status}`);
    if (res.status === 401) throw new LinkedInError(`LinkedIn says the connection has expired or was removed. Connect LinkedIn again in Settings. (${msg})`, { expired: true });
    if (res.status === 403) throw new LinkedInError(`LinkedIn didn't allow this. Check that your LinkedIn app has the Share on LinkedIn product. (${msg})`);
    if (res.status === 429) throw new LinkedInError(`LinkedIn says too many requests. Try again later. (${msg})`);
    throw new LinkedInError(`LinkedIn said: ${msg}`);
  }
  return { res, json: j };
}

/** Swaps the code LinkedIn sent back for an access token, then asks who you are. */
export async function connect({ authBase = 'https://www.linkedin.com', apiBase = 'https://api.linkedin.com', clientId, clientSecret, redirectUri, code, now = Date.now(), fetch: fetchFn = fetch }) {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret });
  const { json: tok } = await call(`${authBase}/oauth/v2/accessToken`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }, fetchFn);
  if (!tok?.access_token) throw new LinkedInError('LinkedIn didn\'t send an access token.');
  const { json: me } = await call(`${apiBase}/v2/userinfo`, { headers: { Authorization: `Bearer ${tok.access_token}` } }, fetchFn);
  if (!me?.sub) throw new LinkedInError('LinkedIn didn\'t say who you are. Check that your LinkedIn app has Sign In with LinkedIn using OpenID Connect.');
  return { accessToken: tok.access_token, expiresAt: now + Number(tok.expires_in ?? 0) * 1000, sub: me.sub, name: me.name ?? [me.given_name, me.family_name].filter(Boolean).join(' '), picture: me.picture ?? null };
}

/** Shares a text post as you, visible to anyone on LinkedIn. Returns the post's id. */
export async function share({ apiBase = 'https://api.linkedin.com', accessToken, sub, text, fetch: fetchFn = fetch }) {
  const body = {
    author: `urn:li:person:${sub}`,
    lifecycleState: 'PUBLISHED',
    specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text }, shareMediaCategory: 'NONE' } },
    visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
  };
  const { res, json } = await call(`${apiBase}/v2/ugcPosts`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', 'X-Restli-Protocol-Version': '2.0.0' }, body: JSON.stringify(body) }, fetchFn);
  const id = res.headers.get('x-restli-id') ?? json?.id;
  if (!id) throw new LinkedInError('LinkedIn took the post but didn\'t say its id. Check your LinkedIn feed before trying again.');
  return id;
}

export const postUrl = (id) => (/^urn:li:(share|ugcPost):\d+$/.test(id) ? `https://www.linkedin.com/feed/update/${id}/` : null);
