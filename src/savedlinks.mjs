// A tour or hotel page that Claude found itself (a web search, or the traveller's own GetYourGuide or Expedia connector)
// and saved to a trip becomes Got a Plan's partner link when its site is a programme that is switched on
// (src/partners.mjs), the same way the links Got a Plan makes itself are. A page on any other site, and a link
// Travelpayouts can't convert, stays exactly as it was saved. Whoever shows the link then shows the affiliate note with it.
import * as tp from './providers/travelpayouts.mjs';
import { PROGRAMMES, active } from './partners.mjs';

// The sites' own country addresses, listed, so a look-alike (getyourguide.ab.io) is never taken for one
const TLD = 'com|de|at|ch|fr|es|it|nl|be|pt|pl|dk|se|no|fi|ie|ca|in|jp|mx|co\\.uk|co\\.nz|co\\.jp|co\\.kr|co\\.in|com\\.au|com\\.br|com\\.mx|com\\.sg|com\\.hk|com\\.tr|com\\.ar';
const HOSTS = {
  getyourguide: new RegExp(`(^|\\.)getyourguide\\.(${TLD})$`),
  klook: /(^|\.)klook\.com$/,
  viator: /(^|\.)viator\.com$/,
  tripadvisor: new RegExp(`(^|\\.)tripadvisor\\.(${TLD})$`),
  expedia: new RegExp(`(^|\\.)expedia\\.(${TLD})$`),
  hotelscom: /(^|\.)hotels\.com$/,
};
// Travelpayouts' own link hosts: such a link is a partner link already
const MADE = /(^|\.)(tp\.media|tp\.st|tpk\.lv|tpo\.mx|travelpayouts\.com)$/;
const hostOf = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : null; } catch { return null; } };

// The programme a page belongs to, when it is on and sells this kind ('tour' or 'hotel'); else null
export function programmeOf(url, kind, env = process.env) {
  const host = hostOf(url);
  if (!host) return null;
  const on = active(env);
  return Object.keys(HOSTS).find((id) => HOSTS[id].test(host) && on.has(id) && PROGRAMMES[id].kinds.includes(kind)) || null;
}

// urls (null where there is none), in order → [{ url, partner }]: partner is the site's name when the link is now a
// partner link, true when it already was one, and null when it is a plain link
export async function savedPartnerLinks(urls, kind, env = process.env, ctx = {}) {
  const ids = urls.map((u) => (u ? programmeOf(u, kind, env) : null));
  const todo = urls.filter((u, i) => ids[i]);
  const made = todo.length ? await tp.partnerLinks(todo, { ...ctx, env, fallback: 'plain', step: kind }) : [];
  let j = 0;
  return urls.map((u, i) => {
    if (!u) return { url: u ?? null, partner: null };
    if (!ids[i]) return { url: u, partner: tp.linksOn(env) && MADE.test(hostOf(u) || '') ? true : null };
    const link = made[j++];
    return { url: link, partner: link !== u ? PROGRAMMES[ids[i]].name : null };
  });
}
