// HTTP entry point: Streamable HTTP, stateless (every POST gets a fresh server), as in Claude's MCP Apps quickstart.
// With AUTH_ISSUER set, people sign in (OAuth) and each one gets their own trips; tool calls that need an account are
// answered with 401 before the MCP SDK runs, which makes Claude show its Connect card and retry after sign-in.
import express from 'express';
import { hostHeaderValidation, localhostHostValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { pathToFileURL } from 'node:url';
import { timingSafeEqual, randomBytes } from 'node:crypto';
import { hasCuratedPhoto } from './geo.mjs';
import { statsPage, countHealth, count, realTap, notePartnerLinks, noteReturn } from './stats.mjs';
import { readFileSync } from 'node:fs';
import { buildServer, VERSION } from './app.mjs';
import { photosFor } from './photos.mjs';
import { loadDotEnv } from './env.mjs';
import { flightProvider, ownSearchOn } from './providers/index.mjs';
import { linksOn as bookingLinksOn } from './hotels.mjs';
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { publicUrl, authConfig, resourceMetadata, challenge, bearer, verifyToken, needsSignIn, signInFirst, SCOPES } from './auth.mjs';
import { anonConfig, makeProvider, identityFor, isOwnToken, saveGrant, endSaveLinks, sendCode, checkCode, SAVE_TTL, googleUrl, googleState, takeGoogleState, linkHash, linkAlive, checkGoogle, joinKey, takeJoin } from './oauth.mjs';
import { tripPage, PRINT_JS_HASH } from './sharepage.mjs';
import { INDEXNOW_KEY, KEY_PATH, pingIndexNow } from './indexnow.mjs';
import { welcomePage, addPage, aiPlannerPage, multiStopPage, roadTripPage, connectorsPage, planIndexPage, planCountryPage, robotsTxt, sitemapXml, addTarget, startChatUrl, helpPage, savePage, notFoundPage, privacyPage, termsPage, impressumPage, ICON_SVG, ICON_DARK_SVG } from './pages.mjs';
import { LOCAL, tripByCalendar, getPicks, moveOwner, ownerOf, touchIdentity, sweepIdentities, getIdentity, linkIdentity, countTrips, listTrips, bumpUsage, accountHolds, databaseTrouble, closeDb } from './store.mjs';
import { tripCalendar, TOKEN } from './calendar.mjs';
import { schedule } from './trips.mjs';
import { configured as recentOn, setLinkReporter } from './providers/travelpayouts.mjs';
import { scheduleBackups } from './backup.mjs';
import { restoreAtStart } from './restore.mjs';
import { makeLimiter, limits as rateLimits } from './ratelimit.mjs';

// On Railway (it sets RAILWAY_PROJECT_ID) the server listens on all interfaces and accepts its public domain by itself
const onRailway = (env) => !!(env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_NAME);
export const defaultHost = (env = process.env) => env.HOST || (onRailway(env) ? '0.0.0.0' : '127.0.0.1');

const rpcError = (message, code = -32000) => ({ jsonrpc: '2.0', error: { code, message }, id: null });
const MAX_BATCH = 4;   // messages in one JSON-RPC array; the assistants' apps send one message per request

export function createApp(env = process.env) {
  const host = defaultHost(env);
  const local = host === '127.0.0.1' || host === 'localhost';
  const auth = authConfig(env);
  const anon = anonConfig(env, auth);       // planning before signing up: Got a Plan issues the tokens (src/oauth.mjs)
  // Local: DNS-rebinding protection on. Hosted: only requests addressed to the public host name(s) are answered.
  const named = env.PUBLIC_URL ? [new URL(env.PUBLIC_URL).hostname] : [];
  // With PUBLIC_URL set, the Railway-generated address and www. are only doorways: they send people on to PUBLIC_URL
  // (a test environment forked from production would inherit PUBLIC_URL, so only production redirects)
  const prod = !env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT_NAME === 'production';
  const doorways = env.PUBLIC_URL && prod ? [env.RAILWAY_PUBLIC_DOMAIN, `www.${named[0]}`].map((h) => (h || '').trim().toLowerCase()).filter(Boolean).filter((h) => h !== named[0].toLowerCase()) : [];
  const allowed = [...new Set([...(env.ALLOWED_HOSTS || env.RAILWAY_PUBLIC_DOMAIN || '').split(','), ...named, ...doorways].map((s) => s.trim()).filter(Boolean))];
  // Railway keeps answering on the address it generated (<name>.up.railway.app) after a custom domain is attached, but
  // RAILWAY_PUBLIC_DOMAIN then no longer names it (it names the custom domain), so it is in no list. Its edge only passes on
  // hosts attached to this service, so in production any such host is this service's old address: a doorway for pages.
  const generated = (h) => !!env.PUBLIC_URL && prod && onRailway(env) && h.endsWith('.up.railway.app') && h !== named[0].toLowerCase();
  const hostOf = (req) => { try { return new URL(`http://${req.headers.host}`).hostname.toLowerCase(); } catch { return ''; } };
  const app = express();
  app.disable('x-powered-by');
  // Pages opened on an old address move to the new one, before the host check: a redirect to PUBLIC_URL gives nothing
  // away. Everything else is left to the host check below. On the listed doorways /mcp and sign-in are still answered,
  // since clients drop their token on a cross-origin redirect; the sign-in challenge points at PUBLIC_URL, so they move on.
  if (env.PUBLIC_URL && prod) app.use((req, res, next) => {
    const h = hostOf(req);
    return (req.method === 'GET' || req.method === 'HEAD') && (doorways.includes(h) || generated(h)) && req.originalUrl.startsWith('/') && !req.path.startsWith('/.well-known/')
      ? res.redirect(308, `${env.PUBLIC_URL.replace(/\/+$/, '')}${req.originalUrl}`) : next();
  });
  // The same order as the MCP library's own app: the host check first, so a refused request's body is never read
  if (local || host === '::1') app.use(localhostHostValidation());
  else if (allowed.length) app.use(hostHeaderValidation(allowed));
  else console.warn(`Warning: listening on ${host} with no allowed host names. Set PUBLIC_URL or ALLOWED_HOSTS so only requests addressed to this server are answered.`);
  // Railway's edge proxy is the one hop in front: the address it saw is the visitor's, one a visitor wrote is not
  if (onRailway(env)) app.set('trust proxy', 1);
  // Express's own last-resort error answer lists this server's files and line numbers unless it is told it runs for
  // real: it then gives the status in two words (the error itself still goes to the log)
  app.set('env', 'production');
  // Security headers on every answer, before the body is read, so that an answer to a body that cannot be read has
  // them too. The pages are plain HTML with inline CSS and the icon: nothing else may load,
  // nothing may frame them, and no address leaks to the sites people go on to.
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      ...(local ? {} : { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' }),
    });
    next();
  });
  app.use(express.json());
  // A body that is not JSON, or is too large, is answered in one line like every other refusal here
  app.use((err, req, res, next) => {
    const status = Number(err?.status);
    if (res.headersSent || !err?.type || !(status >= 400 && status < 500)) return next(err);
    const [message, code] = err.type === 'entity.too.large' ? ['This request is too large for Got a Plan.', -32600]
      : err.type === 'entity.parse.failed' ? ['Got a Plan could not read this request: it is not valid JSON.', -32700]
        : ['Got a Plan could not read this request.', -32600];
    res.status(status).json(rpcError(message, code));
  });
  // Server errors are counted as they end, for the Health block of the private stats page (a number, nothing else). A
  // picture Wikimedia is too busy to hand out is none: one map asks for dozens, and they would hide the real ones.
  app.use((req, res, next) => { res.on('finish', () => { if (res.statusCode >= 500 && res.statusCode <= 599 && !res.locals.busy) countHealth('x_error'); }); next(); });
  const rate = rateLimits(env);
  const perAccount = makeLimiter({ limit: rate.account }), perAddress = makeLimiter({ limit: rate.address });
  const tooMany = (res, wait) => res.status(429).set('Retry-After', String(wait)).json(rpcError(`Too many requests to Got a Plan. Try again in ${wait} seconds.`));
  // With sign-in, the address is /mcp for everyone. Without it, a long random MCP_SECRET in the path keeps strangers
  // out: the URL itself is the password.
  const path = !auth && env.MCP_SECRET ? `/mcp/${env.MCP_SECRET}` : '/mcp';

  const unauthorized = (res, why) => res.status(401).set('WWW-Authenticate', challenge(auth, why)).json({ error: 'invalid_token', error_description: why || 'Sign in to Got a Plan to use this tool' });

  app.post(path, async (req, res) => {
    try {
      // One request is one message, as MCP has asked since 2025-06-18. A JSON-RPC array is still read for older
      // clients, but only a short one, and every message in it counts towards the limits: a hundred "send the
      // planner" in one 9 KB request were 246 MB of answer, counted as one request.
      // An array that is too long counts as one message more than is read, not as its length: it is refused anyway,
      // and must not use up the minute of everyone else behind the same address.
      const messages = Array.isArray(req.body) ? Math.min(Math.max(1, req.body.length), MAX_BATCH + 1) : 1;
      const busy = perAddress(req.ip || 'unknown', messages);
      if (busy) return tooMany(res, busy);
      if (messages > MAX_BATCH) return res.status(400).json(rpcError(`Got a Plan reads at most ${MAX_BATCH} messages in one request. Send them one at a time.`, -32600));
      let owner = auth ? null : LOCAL;               // null: not signed in, only the open tools work
      let identity = null;                           // Got a Plan's own identity behind the token, saved to an account or not
      if (auth) {
        const token = bearer(req);
        if (token && isOwnToken(token)) {
          const found = anon ? identityFor(token) : null;
          if (!found) return unauthorized(res, 'Your Got a Plan sign-in has expired or is not valid');
          identity = found.identity;
          if (Date.now() - Date.parse(identity.seen) >= 3600_000) noteReturn(identity);   // before touchIdentity moves "seen"; at most once an hour
          try { touchIdentity(identity); } catch (e) { console.error('Could not note the visit:', e.message); }   // a full disk must not stop anyone from reading
          owner = ownerOf(identity);
        } else if (token) {
          try { owner = (await verifyToken(auth, token)).sub; } catch (e) {
            if (e.invalid) return unauthorized(res, 'Your Got a Plan sign-in has expired or is not valid');
            console.error('Sign-in check failed:', e.message);
            return res.status(503).json(rpcError('Got a Plan cannot check sign-ins right now. Try again in a minute.'));
          }
        }
        if (!owner && (needsSignIn(req.body) || signInFirst(req))) return unauthorized(res);
        const wait = owner ? perAccount(owner, messages) : 0;
        if (wait) return tooMany(res, wait);
      }
      const server = buildServer({ owner, env, account: anon ? { identity, keepDays: anon.keepDays, cfg: anon } : null });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('MCP request failed:', e.message);       // never the body: it can hold someone's trip
      if (!res.headersSent) res.status(500).json(rpcError('Got a Plan had an internal error. Try again.', -32603));
    }
  });
  const notAllowed = (req, res) => res.status(405).json(rpcError('Method not allowed.'));
  app.get(path, notAllowed);
  app.delete(path, notAllowed);

  // RFC 9728: where Claude learns which sign-in service issues tokens for this server
  if (auth) {
    const prm = (req, res) => res.set('Access-Control-Allow-Origin', '*').json(resourceMetadata(auth, anon));
    app.get('/.well-known/oauth-protected-resource', prm);
    app.get('/.well-known/oauth-protected-resource/mcp', prm);
  }
  // Got a Plan's own sign-in service, with no sign-in screen (see src/oauth.mjs): its metadata, client registration,
  // /authorize, /token and /revoke. Claude registers and swaps tokens from its own servers, where many travellers share
  // a few addresses, so those limits sit well above the SDK's defaults; /authorize comes from each traveller's browser.
  if (anon) {
    const per = (max, windowMs) => ({ rateLimit: { max, windowMs } });
    // RFC 9207: say that authorization responses carry the issuer, which ChatGPT asks for
    app.use('/.well-known/oauth-authorization-server', (req, res, next) => { const json = res.json.bind(res); res.json = (b) => json(b && b.issuer ? { ...b, authorization_response_iss_parameter_supported: true } : b); next(); });
    // ... and every redirect from /authorize, errors included, carries it
    app.use('/authorize', (req, res, next) => { const go = res.redirect.bind(res); res.redirect = (...a) => { const to = a.pop(); try { const u = new URL(to); u.searchParams.set('iss', new URL(auth.base).href); a.push(u.href); } catch { a.push(to); } return go(...a); }; next(); });
    // The sign-in window is opened by a link. A form posted from another site arrives without this browser's device
    // cookie, so it would be given a new identity whose cookie replaces the browser's own, and the plans not yet
    // saved to an account would not come back on the next connect.
    app.post('/authorize', (req, res) => res.status(405).set('Allow', 'GET').json({ error: 'invalid_request', error_description: 'Open the sign-in address with GET.' }));
    app.use(mcpAuthRouter({
      provider: makeProvider(anon),
      issuerUrl: new URL(auth.base),
      resourceServerUrl: new URL(auth.resource),
      serviceDocumentationUrl: new URL(`${auth.base}/help`),
      scopesSupported: [...SCOPES, 'offline_access'],
      resourceName: 'Got a Plan Trip Planner',
      // A client that registers with a secret keeps it: the library's default ends it after 30 days, and with it
      // every connection of that client, which could then never refresh its tokens again
      clientRegistrationOptions: { ...per(600, 3600_000), clientSecretExpirySeconds: 0 },
      tokenOptions: per(3000, 900_000),
      revocationOptions: per(600, 900_000),
      authorizationOptions: per(60, 900_000),
    }));

    // Got a Plan's own sign-in page, where "Save to an account" ends: the email and the emailed code are entered here,
    // in the traveller's browser, never inside an AI app. The secret in the address stands for one unsaved identity
    // (save_to_account makes it, src/oauth.mjs); Got a Plan never logs it, caches it or sends it on as a referrer (the
    // host's own request log keeps addresses for a few days, longer than the link lives).
    const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
    const saveTries = makeLimiter({ limit: 30 });                // form posts a minute from one address
    const sign = (res, status, state) => res.status(status).type('html').set({
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    }).send(savePage(env, { minutes: SAVE_TTL / 60, google: anon.google && res.req.params.token && state.step === 'email' ? `${res.req.params.token}/google?n=${pageKey(res.req, res)}` : '', ...state }));
    const saving = (req) => { const g = saveGrant(req.params.token); const who = g && getIdentity(g.identity); return who || null; };
    // What is being saved, by name: someone who was sent a stranger's link sees trips that are not theirs
    const plannedOf = (who) => listTrips(who.id).slice(0, 3).map((t) => String(t.name || 'A trip'));
    // The code (or Google) has proved the account. A brand-new one is joined at once; one that already holds anything
    // (trips, a draft, picks, another chat) asks once more first, naming it: whoever made the link gets all of it in
    // their chat, now and later, and a link can come from a stranger.
    const finish = (res, who, id, token, { email = '', via = '' } = {}) => {
      const has = accountHolds(id);
      if (has.trips || has.chats || has.plans) return sign(res, 200, { step: 'join', trips: has.trips, chats: has.chats, plans: has.plans, theirs: plannedOf({ id }), planned: plannedOf(who), action: `/save/${token}`, join: joinKey(who.id, id, linkHash(token), { via }) });
      linkIdentity(who.id, id);
      endSaveLinks(who.id);
      sign(res, 200, { step: 'done', email, via, trips: countTrips(id) });
    };
    // Continue with Google: a link (not a form, whose redirects the page's form-action would stop) to WorkOS and
    // Google. Two short-lived keys tie it to this browser: the save page sets one that its Google link must carry (so
    // a Google link sent by someone else can't start a sign-in without the page, its trip names and its warning), and
    // the start sets the state with the save link, so the answer finishes only in the browser that asked and can go
    // back to the save page when Google is cancelled. The save link itself never goes to WorkOS or Google.
    const PAGE_COOKIE = 'pinroute_save', STATE_COOKIE = 'pinroute_google';
    const cookieOf = (req, name) => String(req.headers.cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(`${name}=`))?.slice(name.length + 1) || '';
    const GOOGLE_ERR = { cancel: 'Google sign-in was cancelled. Try again, or use your email.', failed: 'Google sign-in did not finish. Try again, or use your email.' };
    const pageKey = (req, res) => {
      if (!anon.google) return '';
      const n = randomBytes(18).toString('base64url');
      res.cookie(PAGE_COOKIE, n, { httpOnly: true, secure: anon.secure, sameSite: 'lax', path: '/save', maxAge: SAVE_TTL * 1000 });
      return n;
    };
    if (anon.google) {
      app.get('/save/google', async (req, res) => {
        const [sent, token] = cookieOf(req, STATE_COOKIE).split('.');
        res.clearCookie(STATE_COOKIE, { path: '/save/google' });
        const state = String(req.query.state || '');
        const g = sent && sent === state ? takeGoogleState(state) : null;
        if (!g || !linkAlive(g.data.link) || linkHash(token) !== g.data.link) return sign(res, 410, { step: 'gone' });
        const who = getIdentity(g.identity);
        if (!who) return sign(res, 410, { step: 'gone' });
        if (who.account) return sign(res, 200, { step: 'done', trips: countTrips(who.account) });
        const again = (why) => res.set('Cache-Control', 'no-store').redirect(303, `/save/${token}?google=${why}`);
        if (req.query.error || !req.query.code) return again('cancel');
        if (saveTries(req.ip || 'unknown')) return again('failed');
        try {
          const id = await checkGoogle(anon, String(req.query.code));
          const now = getIdentity(who.id);
          if (!now || !linkAlive(g.data.link)) return sign(res, 410, { step: 'gone' });
          if (now.account) return sign(res, 200, { step: 'done', trips: countTrips(now.account) });
          finish(res, now, id, token, { via: 'google' });
        } catch (e) {
          if (!e.user) console.error('Google sign-in failed:', e.message);
          again('failed');
        }
      });
      app.get('/save/:token/google', (req, res) => {
        const who = saving(req);
        if (!who) return sign(res, 410, { step: 'gone' });
        if (who.account) return sign(res, 200, { step: 'done', trips: countTrips(who.account) });
        const n = cookieOf(req, PAGE_COOKIE);
        // Not from the save page in this browser: show the page, with its warning, instead of going to Google
        if (!n || n !== String(req.query.n || '')) return res.set('Cache-Control', 'no-store').redirect(303, `/save/${req.params.token}`);
        if (saveTries(req.ip || 'unknown')) return sign(res, 429, { step: 'email', planned: plannedOf(who), err: 'Too many tries from this network. Wait a minute and try again.' });
        const state = googleState(who.id, linkHash(req.params.token));
        res.cookie(STATE_COOKIE, `${state}.${req.params.token}`, { httpOnly: true, secure: anon.secure, sameSite: 'lax', path: '/save/google', maxAge: 600_000 });
        res.set('Cache-Control', 'no-store').redirect(303, googleUrl(anon, state));
      });
    }
    app.get('/save/:token', (req, res) => {
      const who = saving(req);
      if (!who) return sign(res, 410, { step: 'gone' });
      if (who.account) return sign(res, 200, { step: 'done', trips: countTrips(who.account) });
      sign(res, 200, { step: 'email', planned: plannedOf(who), err: GOOGLE_ERR[req.query.google] || '' });
    });
    app.post('/save/:token', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
      const who = saving(req);
      if (!who) return sign(res, 410, { step: 'gone' });
      if (who.account) return sign(res, 200, { step: 'done', trips: countTrips(who.account) });
      const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 254), code = String(req.body?.code || '').replace(/\D/g, '');
      const planned = plannedOf(who), key = `id:${who.id}`, step = req.body?.code == null ? 'email' : 'code';
      if (saveTries(req.ip || 'unknown')) return sign(res, 429, { step, email, planned, err: 'Too many tries from this network. Wait a minute and try again.' });
      // The answer to "add this chat to your account?": the key stands for the account proved a moment ago, on this link
      if (req.body?.join != null) {
        const g = takeJoin(req.body.join);
        if (!g || g.identity !== who.id || g.data.link !== linkHash(req.params.token)) return sign(res, 410, { step: 'gone' });
        if (req.body.stop != null) { endSaveLinks(who.id); return sign(res, 200, { step: 'stopped' }); }
        linkIdentity(who.id, g.data.account);
        endSaveLinks(who.id);
        return sign(res, 200, { step: 'done', via: g.data.via || '', trips: countTrips(g.data.account) });
      }
      if (!EMAIL.test(email)) return sign(res, 400, { step: 'email', email, planned, err: 'Enter your email address, such as ana@example.com.' });
      try {
        if (step === 'email') {
          if (bumpUsage(key, 'code-send') > 6) return sign(res, 429, { step: 'code', email, planned, err: 'That is the most codes for today. Use the latest code you got, or try again tomorrow.' });
          await sendCode(anon, email);
          return sign(res, 200, { step: 'code', email, planned });
        }
        if (code.length !== 6) return sign(res, 400, { step: 'code', email, planned, err: 'Enter the six digits from the email.' });
        if (bumpUsage(key, 'code-try') > 15) return sign(res, 429, { step: 'code', email, planned, err: 'Too many codes tried today. Try again tomorrow.' });
        const id = await checkCode(anon, email, code);
        // The answer took a moment: the link may have ended or been used by now, and an identity is saved only once
        const now = saving(req);
        if (!now) return sign(res, 410, { step: 'gone' });
        if (now.account) return sign(res, 200, { step: 'done', trips: countTrips(now.account) });
        finish(res, now, id, req.params.token, { email });
      } catch (e) {
        if (!e.user) console.error('Saving to an account failed:', e.message);
        sign(res, e.user ? 400 : 502, { step, email, planned, err: e.message });
      }
    });
  }

  const notFound = (res, why) => res.status(404).type('html').send(notFoundPage(env, why));

  // A trip's calendar, for the calendar apps subscribed to it. The secret token in the address is the key, as with
  // a private calendar address in Google Calendar: calendar apps can't sign in. calendar_link makes, renews or stops it.
  app.get('/calendar/:file', (req, res) => {
    res.set('X-Robots-Tag', 'noindex');
    const m = /^(.+)\.ics$/.exec(req.params.file);
    const found = m && TOKEN.test(m[1]) ? tripByCalendar(m[1]) : null;
    if (!found) return res.status(404).type('text').send('No calendar at this address. The link may have been renewed or switched off in Got a Plan.');
    const { owner, trip } = found;
    const picks = Object.fromEntries(schedule(trip).map((s) => [s.place, getPicks(owner, s.place)]));
    const name = String(trip.name).replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'trip';
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `inline; filename="${name}.ics"`, 'Cache-Control': 'private, max-age=300' }).send(tripCalendar(trip, picks));
  });

  // The same trip as a page anyone with the link can read, share or print (src/sharepage.mjs). Same secret token as the
  // calendar: a new link or switching it off in the planner does both. Never indexed; its only script is the print button.
  app.get('/trip/:token', (req, res) => {
    const found = TOKEN.test(req.params.token) ? tripByCalendar(req.params.token) : null;
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, max-age=60' });
    if (!found) return notFound(res, 'No trip at this address. The link may have been renewed or switched off in Got a Plan.');
    const { owner, trip } = found;
    const picks = Object.fromEntries(schedule(trip).map((s) => [s.place, getPicks(owner, s.place)]));
    res.set('Content-Security-Policy', `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src '${PRINT_JS_HASH}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    res.type('html').send(tripPage(trip, picks, env));
  });

  // Public pages for people and for the directory listing
  // ChatGPT checks who owns the server by fetching this token (OPENAI_APPS_CHALLENGE, from its submission page)
  if (env.OPENAI_APPS_CHALLENGE) app.get('/.well-known/openai-apps-challenge', (req, res) => res.type('text').send(env.OPENAI_APPS_CHALLENGE.trim()));
  // Google checks the same for Gemini's Connected Apps with its own token file (GOOGLE_CONNECTED_APPS_TOKEN: the file's content)
  if (env.GOOGLE_CONNECTED_APPS_TOKEN) app.get('/.well-known/google-connected-apps', (req, res) => res.type('text').send(env.GOOGLE_CONNECTED_APPS_TOKEN.trim()));
  app.get('/add', (req, res) => res.type('html').send(addPage(env)));
  // Tap addresses: count a real tap (not a link checker or crawler), then go on to Claude. No cookie, nothing kept but the count.
  const perTapAddress = makeLimiter({ limit: 20 });   // a flood from one address stops counting; it is still sent on
  const tap = (step, to) => (req, res) => {
    if (realTap(req.headers) && !perTapAddress(req.ip || 'unknown')) count(step);
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).redirect(302, to(req));
  };
  app.get('/go/add', tap('add_tap', () => addTarget(env) || `${publicUrl(env)}/add`));
  app.get('/go/start', tap('start_tap', () => startChatUrl()));
  app.get('/help', (req, res) => res.type('html').send(helpPage(env)));
  // Plain answer pages, and what crawlers may read
  app.get('/ai-trip-planner', (req, res) => res.type('html').send(aiPlannerPage(env)));
  app.get('/multi-stop-trip', (req, res) => res.type('html').send(multiStopPage(env)));
  app.get('/road-trip', (req, res) => res.type('html').send(roadTripPage(env)));
  app.get('/travel-connectors', (req, res) => res.type('html').send(connectorsPage(env)));
  // Trip guides by country; an unknown country gets the site's usual 404
  app.get('/plan', (req, res) => res.type('html').send(planIndexPage(env)));
  app.get('/plan/:country', (req, res, next) => {
    const slug = req.params.country.toLowerCase(), html = planCountryPage(slug, env);
    if (!html) return next();
    const ask = req.url.indexOf('?');
    return slug === req.params.country ? res.type('html').send(html) : res.redirect(301, `/plan/${slug}${ask < 0 ? '' : req.url.slice(ask)}`);
  });
  // IndexNow's key file: the search engines read it to check that the pings about our pages come from us (src/indexnow.mjs)
  app.get(KEY_PATH, (req, res) => res.type('text').send(INDEXNOW_KEY));
  app.get('/robots.txt', (req, res) => res.type('text').send(robotsTxt(env)));
  app.get('/sitemap.xml', (req, res) => res.type('application/xml').send(sitemapXml(env)));
  // The private page of anonymous counts: only with STATS_TOKEN set, at /stats/<token>
  if (env.STATS_TOKEN && String(env.STATS_TOKEN).length >= 16) {
    const want = Buffer.from(String(env.STATS_TOKEN));
    app.get('/stats/:token', (req, res) => {
      const got = Buffer.from(String(req.params.token));
      if (got.length !== want.length || !timingSafeEqual(got, want)) return notFound(res);
      res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).type('html').send(statsPage(12, { env }));
    });
  }
  app.get('/privacy', (req, res) => res.type('html').send(privacyPage(env)));
  app.get('/impressum', (req, res) => res.type('html').send(impressumPage(env)));
  app.get('/terms', (req, res) => res.type('html').send(termsPage(env)));
  const cache = { 'Cache-Control': 'public, max-age=86400' };
  const PIP_AND_WREN = readFileSync(new URL('./assets/pip-and-wren.jpg', import.meta.url));
  app.get('/icon.svg', (req, res) => res.type('image/svg+xml').set(cache).send(ICON_SVG));
  app.get('/icon-dark.svg', (req, res) => res.type('image/svg+xml').set(cache).send(ICON_DARK_SVG));
  // Photos of the places on the map, openly licensed (credits are in the places' data and shown on the card)
  app.get('/places/:file', async (req, res) => {
    if (!/^[a-z]{2}-[a-z0-9-]+\.jpg$/.test(req.params.file)) return res.status(404).end();
    // A photo found for a place on demand (src/photos.mjs) is passed on from Wikimedia; only ones already found
    if (req.params.file.startsWith('wk-')) {
      const found = await photosFor(env, `${publicUrl(env)}/help`).image(req.params.file).catch(() => null);
      if (found === 'busy') { res.locals.busy = true; return res.status(503).set({ 'Cache-Control': 'no-store', 'Retry-After': '30' }).end(); }
      if (!found) return res.status(404).set({ 'Cache-Control': 'no-store' }).end();
      return res.type('image/jpeg').set({ 'Cache-Control': 'public, max-age=604800', 'Cross-Origin-Resource-Policy': 'cross-origin' }).send(found);
    }
    if (!hasCuratedPhoto(req.params.file)) return res.status(404).end();   // only photos with a credit that may be shown
    let img; try { img = readFileSync(new URL(`./data/photos/${req.params.file}`, import.meta.url)); } catch { return res.status(404).end(); }
    res.type('image/jpeg').set({ 'Cache-Control': 'public, max-age=604800', 'Cross-Origin-Resource-Policy': 'cross-origin' }).send(img);
  });
  // PNG copies for places that do not take SVG: the connector and directory listing (512) and iPhone home screens (180)
  for (const [path, file] of [['/icon.png', 'icon-512.png'], ['/apple-touch-icon.png', 'icon-180.png'], ['/favicon.ico', 'icon-180.png']]) {
    const png = readFileSync(new URL(`./assets/${file}`, import.meta.url));
    app.get(path, (req, res) => res.type('image/png').set(cache).send(png));
  }
  // The screen recording OpenAI's plugin review asks for (a link in the review form). Not for search engines. Opened
  // by itself the browser wraps it in its own player page, which the site's strict policy would block, so this one
  // answer allows its own media; Safari only plays what it can ask for in byte ranges.
  const walkthrough = readFileSync(new URL('./assets/chatgpt-walkthrough.mp4', import.meta.url));
  app.get('/media/chatgpt-walkthrough.mp4', (req, res) => {
    res.type('video/mp4').set({ ...cache, 'X-Robots-Tag': 'noindex', 'Accept-Ranges': 'bytes',
      'Content-Security-Policy': "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '')), size = walkthrough.length;
    if (!m || (!m[1] && !m[2])) return res.send(walkthrough);
    const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (from >= size || from > to) return res.status(416).set('Content-Range', `bytes */${size}`).end();
    res.status(206).set('Content-Range', `bytes ${from}-${to}/${size}`).send(walkthrough.subarray(from, to + 1));
  });

  // The welcome page for travellers
  app.get('/', (req, res) => res.type('html').send(welcomePage(env)));
  app.get('/pip-and-wren.jpg', (req, res) => res.type('image/jpeg').set(cache).send(PIP_AND_WREN));
  // A status page to check a deployment from a phone: says whether the database works and live fares and sign-in are on,
  // never shows a key. The database is asked at most every ten seconds, however often the page is opened.
  let asked = 0, trouble = null;
  const troubleNow = () => { if (Math.abs(Date.now() - asked) > 10_000) { trouble = databaseTrouble(); asked = Date.now(); } return trouble; };
  app.get('/status', (req, res) => {
    const p = flightProvider(env), bad = troubleNow();
    const site = `https://${req.headers.host || '<this domain>'}`;
    res.status(bad?.read ? 503 : 200).set('X-Robots-Tag', 'noindex').type('text').send([
      `Got a Plan MCP server ${VERSION} is running.${env.RAILWAY_GIT_COMMIT_SHA ? ` Build ${env.RAILWAY_GIT_COMMIT_SHA.slice(0, 7)}.` : ''}${env.RAILWAY_ENVIRONMENT_NAME && env.RAILWAY_ENVIRONMENT_NAME !== 'production' ? ` Environment: ${env.RAILWAY_ENVIRONMENT_NAME} (test copy, not live).` : ''}`,
      `Database: ${bad ? `${bad.is} (${bad.what})` : 'ok'}.`,
      `Flights: ${p.name}; Got a Plan's own fare search ${ownSearchOn(env) ? 'shown to travellers' : 'hidden (AMADEUS_FLIGHTS is not on): Trip.com and the flight-search sites give the prices'}.`,
      `Recent prices (Aviasales via Travelpayouts): ${recentOn(env) ? 'on' : 'off (AVIASALES_PRICES is not on)'}. Partner links: ${env.TRAVELPAYOUTS_MARKER ? `on${env.TRAVELPAYOUTS_TRS ? '' : ' (marker only; TRAVELPAYOUTS_TRS is not set)'}` : 'off (TRAVELPAYOUTS_MARKER is not set)'}.`,
      `Hotels (Booking.com links): partner links ${bookingLinksOn(env) ? 'on' : 'off (BOOKING_LINK_TEMPLATE or BOOKING_AID is not set)'}.`,
      `Sign-in: ${auth ? `on, through ${auth.issuer}` : env.MCP_SECRET ? 'off; the address is protected by MCP_SECRET' : 'off'}.`,
      ...(auth ? [`Planning before signing up: ${anon ? `on; Got a Plan connects people without a sign-in screen, saves to an account on its own sign-in page (/save/<token>, with an emailed code), and deletes unsaved plans after ${anon.keepDays} days unused` : 'off (WORKOS_API_KEY and WORKOS_CLIENT_ID are not both set, or ANONYMOUS_START is off): connecting needs a sign-in'}.`] : []),
      `Address for Claude: ${site}${auth || !env.MCP_SECRET ? '/mcp' : '/mcp/<your MCP_SECRET>'}`,
      `Help: ${site}/help · Privacy: ${site}/privacy · Terms: ${site}/terms`,
    ].join('\n'));
  });
  // Any other address a person opens: a page of the site, not Express's bare "Cannot GET". Addresses under /__ are left
  // for the tests and screenshot scripts, which add their stand-in pages after this.
  app.use((req, res, next) => ((req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/__') ? notFound(res) : next()));
  return { app, path, auth, anon };
}

// Unsaved plans go once they have not been used for the days set (ANONYMOUS_KEEP_DAYS), with expired tokens: at start,
// then every six hours
export function scheduleSweep(anon, log = console) {
  if (!anon) return null;
  const run = () => {
    try {
      const n = sweepIdentities(anon.keepDays);
      if (n.identities) log.log(`Removed ${n.identities} unsaved Got a Plan connection${n.identities === 1 ? '' : 's'} not used for ${anon.keepDays} days, with what they planned.`);
    } catch (e) { log.error('Clearing unsaved plans failed:', e.message); }
  };
  run();
  return setInterval(run, 6 * 3600_000).unref();
}

// MOVE_ACCOUNT=<old id>:<new id> moves one person's saved trips to their new account id when the sign-in service
// changes (for example from WorkOS Staging to Production). Runs at start; running it again moves nothing more.
// Remove it once the log says it moved.
export function moveAccount(env = process.env, log = console) {
  const m = /^\s*([^:\s]+)\s*:\s*([^:\s]+)\s*$/.exec(env.MOVE_ACCOUNT || '');
  if (!m) { if (env.MOVE_ACCOUNT) log.error('MOVE_ACCOUNT should be <old account id>:<new account id>; nothing moved.'); return null; }
  const moved = moveOwner(m[1], m[2]);
  log.log(`MOVE_ACCOUNT: moved ${moved.trips} trips, ${moved.picks} places of picks, ${moved.drafts} drafts and ${moved.answers} answers to the new account. Remove MOVE_ACCOUNT now.`);
  return moved;
}

// A deploy sends SIGTERM: stop taking new requests, let the ones under way finish (at most 10 s), then close the database
// and leave cleanly
export function onShutdown(server, { log = console, exit = process.exit, signals = ['SIGTERM', 'SIGINT'], graceMs = 10_000 } = {}) {
  let closing = false;
  const end = () => { try { closeDb(); } catch (e) { log.error('Could not close the database:', e.message); } exit(0); };
  const handler = (sig) => {
    if (closing) return;
    closing = true;
    log.log(`${sig}: finishing the requests under way, then stopping.`);
    server.close(end);
    server.closeIdleConnections?.();
    setTimeout(end, graceMs).unref();
  };
  for (const sig of signals) process.on(sig, handler);
  return handler;
}

export function start({ port = Number(process.env.PORT ?? 3000), host = defaultHost(process.env) } = {}) {
  setLinkReporter(notePartnerLinks);   // partner-link results feed the Health line on the stats page
  const { app, path, auth, anon } = createApp({ ...process.env, HOST: host });
  scheduleSweep(anon);
  return new Promise((resolve, reject) => {
    const srv = app.listen(port, host, (err) => {
      if (err) return reject(err);
      const base = `http://${host === '0.0.0.0' ? 'localhost' : host}:${srv.address().port}`;
      resolve({ server: srv, url: `${base}${path}`, shown: `${base}${path === '/mcp' ? '/mcp' : '/mcp/<MCP_SECRET>'}`, auth });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  loadDotEnv();
  await restoreAtStart().catch((e) => { console.error('Restore failed:', e.message); process.exit(1); });   // does nothing without RESTORE_FROM
  // Without its database the server would answer every traveller with an error and still look live: end here instead, so
  // that the host shows the deploy as failed and starts it again. When it only cannot save (a full disk) or works only in
  // part, people can still read their plans: the server starts, /status says so and the deploy check goes red. So it does
  // for one that was not there, until the first trip is saved.
  const bad = databaseTrouble();
  if (bad) console.error(`The database ${bad.is}: ${bad.what}${bad.at ? ` in ${bad.at}` : ''}`);
  if (bad?.read) process.exit(1);
  moveAccount();
  // The log shows the address without the secret: logs are read in more places than the settings
  scheduleBackups();
  // A stray rejection in one request is logged instead of ending the process for everyone
  process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e instanceof Error ? e.stack || e.message : String(e)));
  start().then(({ server, shown, auth }) => {
    onShutdown(server);
    // Once per start, a few seconds in: tells search engines about the site's pages when they changed (src/indexnow.mjs)
    setTimeout(() => pingIndexNow().then((n) => n && console.log(`IndexNow: told search engines about ${n} page(s)`)).catch((e) => console.warn('IndexNow:', e.message)), 10000).unref();
    return { shown, auth };
  })
    .then(({ shown, auth }) => console.log(`Got a Plan MCP server ${VERSION} on ${shown} (flights: ${flightProvider().name}; recent prices: ${recentOn(process.env) ? 'on' : 'off'}; partner links: ${process.env.TRAVELPAYOUTS_MARKER ? 'on' : 'off'}; sign-in: ${auth ? 'on' : 'off'})`))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
