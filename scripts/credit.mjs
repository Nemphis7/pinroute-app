// Turns a Wikimedia Commons "Artist" field into a short credit. Many uploaders put licence boilerplate or requests in it;
// when it looks like that, the author's name is picked out (or "Wikimedia Commons" is used). Other credits stay as they are.
const BOILER = /feel free|may re-use|not in the public domain|machine-readable|unknown author|taken by|work by|if you (use|want)|assumed|upload|when reusing|please/i;
export function cleanCredit(raw) {
  const s = String(raw || '').replace(/\bUser:/g, '').replace(/\s+/g, ' ').trim();
  const name = (t) => (/\s[A-Z]$/.test(t) ? `${t}.` : t);
  const cut = (t) => (t.length > 60 ? `${t.slice(0, 57).replace(/\s+\S*$/, '')}…` : t);
  if (!BOILER.test(s)) return s ? cut(s) : 'Wikimedia Commons';
  const assumed = /machine-readable author provided\.\s+(.{2,40}?)\s+assumed/i.exec(s);
  if (assumed) return assumed[1];
  const by = /(?:taken by|work by|photo by)\s+(?:Wikipedia and Wikimedia Commons user\s+)?([A-Z][^.,;:(]{1,38})/.exec(s);
  if (by) return name(by[1].trim());
  const lead = /^([A-ZÀ-Ý][^.,;:—-]{1,38}?)(?:\.\s|\s---|\s—|$)/.exec(s);
  if (lead && !BOILER.test(lead[1])) return name(lead[1].trim());
  return 'Wikimedia Commons';
}
