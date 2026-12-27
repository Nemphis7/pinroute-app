// Planning before signing up. With this on, Got a Plan is its own sign-in service for Claude (an OAuth authorization
// server, through the MCP SDK's auth router): when someone connects Got a Plan in Claude, the sign-in window closes again
// at once with a new anonymous identity, and they can plan straight away. When they want to keep what they planned,
// "Save to an account" in the planner (or the save_to_account tool) gives a short-lived link to Got a Plan's own
// sign-in page (/save/<token>, src/server.mjs). There, in the traveller's browser and never in the chat or the planner,
// they enter their email and the six-digit code WorkOS Magic Auth sends to it; with the code, the identity joins that
// WorkOS account, which is the same account as signing in with WorkOS AuthKit, so existing accounts and their trips
// stay as they are.
//
// On only when the WorkOS keys are set (WORKOS_API_KEY and WORKOS_CLIENT_ID), alongside AUTH_ISSUER: without them
// nothing could be saved to an account, so sign-in works as before. ANONYMOUS_START=off turns it off.
// Tokens issued before (WorkOS JWTs) keep working: server.mjs checks both kinds.
import { createHash, randomBytes } from 'node:crypto';
import { count, countHealth } from './stats.mjs';
import { InvalidClientMetadataError, InvalidGrantError, InvalidRequestError, InvalidTargetError, TemporarilyUnavailableError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import * as store from './store.mjs';

export const ACCESS_TTL = 3600;                   // an hour; Claude refreshes it by itself
export const REFRESH_TTL = 400 * 86400;           // longer than unsaved plans are kept (a year); each refresh replaces it
const CODE_TTL = 120;                             // the code Claude swaps for tokens, seconds after the window closes
export const SAVE_TTL = 900;                      // the link to the sign-in page, seconds
const DEVICE_COOKIE = 'pinroute_device';

export function anonConfig(env = process.env, auth) {
  if (!auth || !env.WORKOS_API_KEY || !env.WORKOS_CLIENT_ID || /^(off|false|0)$/i.test(env.ANONYMOUS_START || '')) return null;
  return {
    apiKey: env.WORKOS_API_KEY,
    clientId: env.WORKOS_CLIENT_ID,
    api: (env.WORKOS_API_URL || 'https://api.workos.com').replace(/\/+$/, ''),
    keepDays: Number(env.ANONYMOUS_KEEP_DAYS) || 365,          // unsaved plans go after this many days unused (a year)
    google: /^(on|true|1)$/i.test(env.SIGNIN_GOOGLE || ''),     // "Continue with Google" on the save page (Google set up in WorkOS first)
    newPerAddressHour: Number(env.ANONYMOUS_PER_ADDRESS_HOUR) || 10,
    newPerDay: Number(env.ANONYMOUS_PER_DAY) || 2000,
    resource: auth.resource,
    base: auth.base.replace(/\/+$/, ''),
    secure: auth.base.startsWith('https:'),
    redirectAllow: String(env.OAUTH_REDIRECT_ALLOW || '').split(',').map((x) => x.trim()).filter(Boolean),
  };
}

// Where a sign-in code may be sent. /authorize has no consent screen, so a code goes straight to the client's return
// address: if anyone could register one, a crafted link could send a traveller's code (and their unsaved plans) to a
// stranger. Only the AI apps' own return addresses are accepted: Claude's, ChatGPT's, and loopback addresses (Claude
// Code listens on the traveller's own computer, on a changing port). OAUTH_REDIRECT_ALLOW adds more: an exact address,
// or an address ending in * to allow everything that starts with it (README).
export function redirectAllowed(uri, extra = []) {
  let u; try { u = new URL(String(uri)); } catch { return false; }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === 'https:' && !u.port && !u.search) {
    if ((u.hostname === 'claude.ai' || u.hostname === 'claude.com') && u.pathname === '/api/mcp/auth_callback') return true;
    if (u.hostname === 'chatgpt.com' && (u.pathname === '/connector_platform_oauth_redirect' || /^\/connector\/oauth\/[A-Za-z0-9_-]{4,80}$/.test(u.pathname))) return true;
  }
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return true;
  return extra.some((x) => {
    if (!x.endsWith('*')) { try { return u.href === new URL(x).href; } catch { return false; } }
    let p; try { p = new URL(x.slice(0, -1)); } catch { return false; }       // a prefix names a host and ends at a path slash
    return p.protocol === 'https:' && p.pathname.endsWith('/') && !p.search && u.origin === p.origin && u.href.startsWith(p.href);
  });
}

// What is kept of a registration: the fields sign-in uses, each within a length. Registering needs no sign-in, so what
// a client sends beyond them (keys, statements, contacts: up to 100 KB a time) is not stored.
const short = (v, n) => (typeof v === 'string' && v.length <= n ? v : undefined);
const shortList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length <= 60).slice(0, 6) : undefined);
const MAX_URI = 400, MAX_URIS = 10;
export function slimClient(c, uris) {
  const kept = {
    client_id: c.client_id, client_secret: c.client_secret, client_id_issued_at: c.client_id_issued_at, client_secret_expires_at: c.client_secret_expires_at,
    redirect_uris: uris, token_endpoint_auth_method: short(c.token_endpoint_auth_method, 40), grant_types: shortList(c.grant_types), response_types: shortList(c.response_types),
    client_name: typeof c.client_name === 'string' ? c.client_name.slice(0, 120) : undefined, client_uri: short(c.client_uri, MAX_URI), scope: short(c.scope, 200),
    software_id: short(c.software_id, 100), software_version: short(c.software_version, 60),
  };
  return Object.fromEntries(Object.entries(kept).filter(([, v]) => v !== undefined));
}
// The scopes kept with a code or token: a few short words. Got a Plan decides nothing by them.
const fewScopes = (list) => (Array.isArray(list) ? list.filter((s) => typeof s === 'string' && /^[\x21-\x7e]{1,40}$/.test(s)).slice(0, 8) : []);

const hash = (s) => createHash('sha256').update(String(s)).digest('base64url');
const secret = (prefix) => `${prefix}${randomBytes(32).toString('base64url')}`;
export const isOwnToken = (t) => /^pra_[A-Za-z0-9_-]{40,}$/.test(t);

function cookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// New identities per network address (the traveller's browser opens the sign-in window) and per day, in memory
function newLimiter(cfg, now = () => Date.now()) {
  const byAddress = new Map();
  return (ip) => {
    const t = now(), hour = 3600_000;
    for (const [k, list] of byAddress) if (list.at(-1) < t - hour) byAddress.delete(k);
    const list = (byAddress.get(ip) || []).filter((x) => x > t - hour);
    if (list.length >= cfg.newPerAddressHour) { countHealth('x_turned_away'); return 'Too many new Got a Plan connections from this network. Try again in an hour.'; }
    if (store.countIdentitiesSince(new Date(t - 86400_000).toISOString()) >= cfg.newPerDay) { countHealth('x_turned_away'); return 'Got a Plan is taking no new connections for a few hours. Try again later.'; }
    byAddress.set(ip, [...list, t]);
    return null;
  };
}

export function makeProvider(cfg) {
  const allowNew = newLimiter(cfg);
  // scopes: what this access token carries; given: what the sign-in gave, which the refresh token keeps (a refresh
  // that asked for fewer can ask for all of them again next time)
  const issue = (client, identity, scopes, given = scopes) => {
    const access = secret('pra_'), refresh = secret('prr_'), now = Date.now();
    store.putGrant(hash(access), 'access', client, identity, { scopes }, now + ACCESS_TTL * 1000);
    store.putGrant(hash(refresh), 'refresh', client, identity, { scopes: given }, now + REFRESH_TTL * 1000);
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: scopes.join(' ') };
  };
  return {
    clientsStore: {
      // Only the allowed return addresses of a client count, so one that listed others too (before this rule, or after
      // it was narrowed) keeps working through the allowed ones, and never through the rest
      // A secret never ends, also not one given out while the library still wrote an end date 30 days on
      getClient: (id) => { const c = store.getClient(id); const ok = (c?.redirect_uris || []).filter((u) => redirectAllowed(u, cfg.redirectAllow)); return ok.length ? { ...c, redirect_uris: ok, ...(c.client_secret && { client_secret_expires_at: 0 }) } : undefined; },
      registerClient: (client) => {
        const ok = (client.redirect_uris || []).filter((u) => String(u).length <= MAX_URI && redirectAllowed(u, cfg.redirectAllow)).slice(0, MAX_URIS);
        if (!ok.length) {
          // Host and path only, so a new AI app's return address can be read from the log and added to OAUTH_REDIRECT_ALLOW
          const asked = (client.redirect_uris || []).slice(0, 3).map((u) => { try { const x = new URL(String(u)); return `${x.origin !== 'null' ? x.origin : x.protocol}${x.pathname}`.slice(0, 200); } catch { return 'not an address'; } });
          console.warn('Sign-in refused for return address:', asked.join(', ') || 'none given');
          throw new InvalidClientMetadataError('This return address is not one Got a Plan sends sign-in codes to. Write to the support address on /help to have your AI app added.');
        }
        return store.putClient(slimClient(client, ok));
      },
    },

    // No sign-in screen: the window goes straight back to Claude with a code for an identity. The same browser gets
    // its unsaved identity back (a cookie on Got a Plan's own address), so connecting again keeps what was planned.
    async authorize(client, params, res) {
      if (params.resource && params.resource.href.replace(/\/+$/, '') !== cfg.resource) throw new InvalidTargetError('This sign-in is for Got a Plan\'s /mcp address only.');
      // A PKCE challenge is 43 characters (at most 128): it is kept with the code, so nothing longer is taken
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(String(params.codeChallenge || ''))) throw new InvalidRequestError('The code challenge is not a PKCE challenge.');
      const req = res.req;
      const known = cookie(req, DEVICE_COOKIE);
      // Only an identity not yet saved to an account comes back this way: an account always needs its emailed code
      let who = known && /^[A-Za-z0-9_-]{30,80}$/.test(known) ? store.identityByDevice(hash(known)) : null;
      if (who?.account) who = null;
      let device = known;
      if (!who) {
        const no = allowNew(req.ip || 'unknown');
        if (no) throw new TemporarilyUnavailableError(no);
        device = randomBytes(32).toString('base64url');
        who = store.makeIdentity(hash(device));
        count('connected');
      }
      const code = secret('prc_'), scopes = fewScopes(params.scopes);
      store.putGrant(hash(code), 'code', client.client_id, who.id, { challenge: params.codeChallenge, redirectUri: params.redirectUri, scopes: scopes.length ? scopes : ['openid'] }, Date.now() + CODE_TTL * 1000);
      res.cookie(DEVICE_COOKIE, device, { httpOnly: true, secure: cfg.secure, sameSite: 'lax', path: '/authorize', maxAge: cfg.keepDays * 86400_000 });
      const to = new URL(params.redirectUri);
      to.searchParams.set('code', code);
      if (params.state !== undefined) to.searchParams.set('state', params.state);
      res.redirect(302, to.href);
    },

    async challengeForAuthorizationCode(client, code) {
      const g = store.getGrant(hash(code), 'code');
      if (!g || g.client !== client.client_id || g.expires < Date.now()) throw new InvalidGrantError('The sign-in code is not valid or has expired.');
      return g.data.challenge;
    },

    async exchangeAuthorizationCode(client, code, verifier, redirectUri, resource) {
      const g = store.takeGrant(hash(code), 'code');
      if (!g || g.client !== client.client_id || g.expires < Date.now()) throw new InvalidGrantError('The sign-in code is not valid or has expired.');
      if (redirectUri && redirectUri !== g.data.redirectUri) throw new InvalidGrantError('The redirect address does not match.');
      if (resource && resource.href.replace(/\/+$/, '') !== cfg.resource) throw new InvalidTargetError('This sign-in is for Got a Plan\'s /mcp address only.');
      if (!store.getIdentity(g.identity)) throw new InvalidGrantError('This Got a Plan connection is no longer known.');
      return issue(client.client_id, g.identity, g.data.scopes);
    },

    async exchangeRefreshToken(client, refreshToken, scopes, resource) {
      const g = store.takeGrant(hash(refreshToken), 'refresh');
      if (!g || g.client !== client.client_id || g.expires < Date.now()) throw new InvalidGrantError('The refresh token is not valid or has expired.');
      if (resource && resource.href.replace(/\/+$/, '') !== cfg.resource) throw new InvalidTargetError('This sign-in is for Got a Plan\'s /mcp address only.');
      if (!store.getIdentity(g.identity)) throw new InvalidGrantError('This Got a Plan connection is no longer known.');
      // A refresh can ask for fewer scopes than the sign-in gave, never for others (RFC 6749, section 6)
      const given = Array.isArray(g.data.scopes) ? g.data.scopes : ['openid'];
      const asked = (Array.isArray(scopes) ? scopes : []).filter((s) => given.includes(s));
      return issue(client.client_id, g.identity, asked.length ? asked : given, given);
    },

    async verifyAccessToken(token) {
      const who = identityFor(token);
      if (!who) throw new InvalidRequestError('Invalid token');
      return { token, clientId: who.client, scopes: who.scopes, expiresAt: Math.floor(who.expires / 1000), extra: { identity: who.identity.id } };
    },

    async revokeToken(client, { token }) {
      for (const kind of ['access', 'refresh']) {
        const g = store.getGrant(hash(token), kind);
        if (g && g.client === client.client_id) store.dropGrant(g.hash);
      }
    },
  };
}

// The identity behind one of Got a Plan's access tokens, or null for an unknown or expired one
export function identityFor(token) {
  if (!isOwnToken(token)) return null;
  const g = store.getGrant(hash(token), 'access');
  if (!g || g.expires < Date.now()) return null;
  const identity = store.getIdentity(g.identity);
  return identity ? { identity, client: g.client, scopes: g.data.scopes, expires: g.expires } : null;
}

// ---- The link to the sign-in page: a secret in the address that stands for one unsaved identity for 15 minutes. Kept
// as a hash like every code and token; all of an identity's links end when it is saved.
export function saveLink(cfg, identity) {
  const token = secret('prs_');
  store.putGrant(hash(token), 'save', 'save', identity, {}, Date.now() + SAVE_TTL * 1000);
  return `${cfg.base}/save/${token}`;
}
export function saveGrant(token) {
  if (!/^prs_[A-Za-z0-9_-]{40,}$/.test(String(token))) return null;
  const g = store.getGrant(hash(token), 'save');
  return g && g.expires > Date.now() ? g : null;
}
export const endSaveLinks = (identity) => store.dropGrants(identity, 'save');    // every link of the identity, not only the one used

// ---- WorkOS Magic Auth: a six-digit code by email, then the account it belongs to (made if the email is new)
async function workos(cfg, path, body) {
  const r = await fetch(`${cfg.api}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}
export async function sendCode(cfg, email) {
  const r = await workos(cfg, '/user_management/magic_auth', { email });
  if (r.ok) return true;                          // the answer also holds the code: it never leaves this function
  if (r.status === 422 || r.status === 400) throw Object.assign(new Error('That email address doesn\'t look right. Check it and try again.'), { user: true });
  if (r.status === 429) throw Object.assign(new Error('Too many codes asked for. Wait a few minutes and try again.'), { user: true });
  throw new Error(`Got a Plan could not send the code right now (${r.status}). Try again in a minute.`);
}
// ---- Sign in with Google, through WorkOS (AuthKit's Google connection): the browser goes to WorkOS, which sends it
// to Google and back to /save/google with a code; the code gives the WorkOS account, the same one an emailed code for
// that Google address gives. Got a Plan uses only the account id.
export const googleUrl = (cfg, state) => `${cfg.api}/user_management/authorize?${new URLSearchParams({ response_type: 'code', provider: 'GoogleOAuth', client_id: cfg.clientId, redirect_uri: `${cfg.base}/save/google`, state })}`;
export function googleState(identity, link) {
  const state = secret('prg_');
  store.putGrant(hash(state), 'google', 'save', identity, { link }, Date.now() + 600_000);   // ten minutes at Google
  return state;
}
export function takeGoogleState(state) {
  if (!/^prg_[A-Za-z0-9_-]{40,}$/.test(String(state))) return null;
  const g = store.takeGrant(hash(state), 'google');
  return g && g.expires > Date.now() ? g : null;
}
export const linkHash = (token) => hash(token);
// ---- One more question before joining an account that already has trips: the code (or Google) has proved the account,
// and this short-lived key, put in the page's "Yes" form, stands for that proof for ten minutes, for this link only.
// Whoever made the link gets that account's trips in their chat, so a traveller sent a stranger's link sees it first.
export function joinKey(identity, account, link, extra = {}) {
  const key = secret('prj_');
  store.putGrant(hash(key), 'join', 'save', identity, { account, link, ...extra }, Date.now() + 600_000);
  return key;
}
export function takeJoin(key) {
  if (!/^prj_[A-Za-z0-9_-]{40,}$/.test(String(key))) return null;
  const g = store.takeGrant(hash(key), 'join');
  return g && g.expires > Date.now() ? g : null;
}
export function linkAlive(h) { const g = store.getGrant(h, 'save'); return !!g && g.expires > Date.now(); }
export async function checkGoogle(cfg, code) {
  const r = await workos(cfg, '/user_management/authenticate', { client_id: cfg.clientId, client_secret: cfg.apiKey, grant_type: 'authorization_code', code });
  if (r.ok && r.data?.user?.id) return String(r.data.user.id);
  if (r.status >= 400 && r.status < 500) throw Object.assign(new Error('Google sign-in did not finish. Try again, or use your email.'), { user: true });
  throw new Error(`Got a Plan could not finish the Google sign-in right now (${r.status}). Try again in a minute.`);
}
export async function checkCode(cfg, email, code) {
  const r = await workos(cfg, '/user_management/authenticate', { client_id: cfg.clientId, client_secret: cfg.apiKey, grant_type: 'urn:workos:oauth:grant-type:magic-auth:code', email, code });
  if (r.ok && r.data?.user?.id) return String(r.data.user.id);
  if (r.status >= 400 && r.status < 500) throw Object.assign(new Error('That code doesn\'t match or has expired. Check the latest email, or ask for a new code.'), { user: true });
  throw new Error(`Got a Plan could not check the code right now (${r.status}). Try again in a minute.`);
}
