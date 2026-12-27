// An amount of money as people type it: "1,212.40", "1.212,40", "1 212", "1'240.50", "CA$1,180", "€780", "CHF 3000",
// "780.-". Pure. A sign or code typed with it says the currency; a bare "$", "¥" or "kr" stands for several, so it is
// handed back as `sign` for the form to check against its own currency.
const SIGNS = new Map([['C$', 'CAD'], ['AU$', 'AUD'], ['S$', 'SGD'], ['Fr', 'CHF'], ['Fr.', 'CHF'], ['SFr.', 'CHF'], ['Rs', 'INR'], ['Rs.', 'INR']]);
const SHARED = new Set(['$', '¥', 'kr']);
const signOf = (code, currencyDisplay) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: code, currencyDisplay }).formatToParts(1).find((p) => p.type === 'currency').value;
const codes = () => { try { return new Set(Intl.supportedValuesOf('currency')); } catch { return new Set(); } };
let known = null;
function learn() {
  if (known) return known;
  known = codes();
  const narrow = new Map();
  for (const c of known) {
    if (!SIGNS.has(signOf(c, 'symbol'))) SIGNS.set(signOf(c, 'symbol'), c);          // as the planner prints it: "CA$", "€"
    const n = signOf(c, 'narrowSymbol'); narrow.set(n, [...(narrow.get(n) || []), c]);
  }
  for (const [n, list] of narrow) if (!SIGNS.has(n) && !SHARED.has(n)) { if (list.length === 1) SIGNS.set(n, list[0]); else SHARED.add(n); }
  return known;
}

// The digits: groups of three (or the Indian 1,00,000) with one mark, and at most one decimal mark with one or two digits
function number(t) {
  const s = t.replace(/[\s'’]/g, ' ').replace(/[.,][-–—]+$/, '');
  if (!/^\d[\d., ]*$/.test(s)) return null;
  if (s.includes(' ') && !/^\d{1,3}( \d{3})+([.,]\d{0,2})?$/.test(s)) return null;
  const n = s.replace(/ /g, ''), last = Math.max(n.lastIndexOf(','), n.lastIndexOf('.'));
  if (last < 0 || last === n.length - 1) return last < 0 || !/[.,]/.test(n.slice(0, last)) ? Number(n.replace(/[.,]$/, '')) : null;
  const mark = n[last], whole = n.slice(0, last), tail = n.slice(last + 1), other = mark === ',' ? '.' : ',';
  const grouped = (w, m) => (w.includes(m) ? new RegExp(`^\\d{1,3}(\\${m}\\d{2,3})*\\${m}\\d{3}$`).test(w) : /^\d+$/.test(w));
  // "1,240" and "1.240" are thousands: prices have two decimals, never three
  if (!whole.includes(other) && !s.includes(' ') && tail.length === 3 && /^[1-9]\d{0,2}$/.test(whole.split(mark)[0]) && grouped(n, mark)) return Number(n.replaceAll(mark, ''));
  if (whole.includes(mark) || !grouped(whole, other) || tail.length > 3 || (tail.length > 2 && whole.includes(other))) return null;
  return Number(`${whole.replaceAll(other, '')}.${tail}`);
}

// { value, currency (null when none was typed), sign (typed, but shared by several) }, or null when it is no amount
export function readAmount(typed) {
  const m = /^([^\d\s.,'’-]*\.?)\s*(\d(?:.*[\d.,–—-])?)\s*([^\d\s.,'’–—-][^\d\s]*)?$/s.exec(String(typed ?? '').trim());
  if (!m || (m[1] && m[3])) return null;
  const value = number(m[2].trim()), word = m[1] || m[3] || '';
  if (value == null || !Number.isFinite(value)) return null;
  if (!word) return { value, currency: null, sign: null };
  learn();
  const code = word.toUpperCase();
  if (known.has(code) || (!known.size && /^[A-Z]{3}$/.test(code))) return { value, currency: code, sign: null };
  if (SIGNS.has(word)) return { value, currency: SIGNS.get(word), sign: null };
  return SHARED.has(word) ? { value, currency: null, sign: word } : null;
}
// Whether a currency is one of those a shared sign stands for: "$" for CAD, not for EUR
export const signFits = (sign, code) => { try { return signOf(code, 'narrowSymbol') === sign; } catch { return false; } };
// A saved amount as a form shows it: two decimals at most, so it is read back as the same amount
export const typedAmount = (n) => (n == null || n === '' ? '' : String(Math.round(Number(n) * 100) / 100));
