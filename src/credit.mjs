// Turns a Wikimedia Commons "Artist" field into a short credit. Many uploaders put licence boilerplate or requests in it;
// when it looks like that, the author's name is picked out (or "Wikimedia Commons" is used). Other credits stay as they are.
const BOILER = /feel free|may re-use|not in the public domain|machine-readable|unknown author|taken by|work by|if you (use|want)|assumed|upload|when reusing|please/i;
export function cleanCredit(raw) {
  let s0 = String(raw || '');
  const up = /original uploader was\s+(.+?)\s+at\s/i.exec(s0);
  if (up) s0 = up[1].replace(/\s*\(.*\)\s*$/, '');
  const url = /^https?:\/\/(?:www\.)?(?:flickr\.com\/photos|pixabay\.com\/(?:en\/)?users)\/([^/]+)/i.exec(s0.trim());
  if (url) s0 = url[1].replace(/-\d+$/, '').replace(/_/g, ' ');
  s0 = s0.replace(/^File:[^:]*\.\w{3,4}:\s*/, '').replace(/\s+derivative work.*$/i, '').replace(/^derivative work:\s*/i, '').replace(/\s*\[\d+\]/g, '').replace(/\s*\(talk\)/g, '').replace(/\s*\[?https?:\/\/\S+\]?/g, '').replace(/\s*\[[^\]]*\]/g, '').replace(/\s+from [A-Z][a-z]+ \([-\d., ]+\).*$/, '').replace(/\s*\($/, '').replace(/\s+from\s*-?\s*$/, '').replace(/ - .*$/, '').replace(/[,\s-]+$/, '');
  const s = s0.replace(/\bUser:/g, '').replace(/\s+/g, ' ').trim();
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

// CC BY and CC BY-SA need the author named; public domain and CC0 do not. A photo whose author is unclear is never shown.
export const needsAuthor = (lic) => !/^(cc0|public domain|pd[- ])/i.test(String(lic || '').trim());
// Words that stand where a name should be ("Own work", "Unknown", a site's name) name nobody
const NOBODY = /^(own work|self[- ]?(made|photographed|published|taken)?|unknown( \w+)?|anonymous|n\/?a|none|various|flickr|pixabay|wikipedia|wikimedia( commons)?|[^\p{L}\p{N}]*)$/iu;
export const creditOk = ({ by, lic } = {}) => !(needsAuthor(lic) && NOBODY.test(String(by || '').trim()));
