// Jekyll 3 permalink rules: /:year/:month/:day/:title/ with pretty slugify (cased) + Addressable PATH escaping
export function slugifyPretty(s) {
  return s.replace(/[^\p{M}\p{L}\p{Nd}._~!$&'()+,;=@]+/gu, '-').replace(/^-|-$/g, '');
}
const PATH_OK = /[A-Za-z0-9\-._~!$&'()*+,;=:@\/]/;
export function escapePath(p) {
  if (/^[a-zA-Z0-9./-]+$/.test(p)) return p;
  let out = '';
  for (const ch of p) {
    if (PATH_OK.test(ch)) out += ch;
    else for (const b of new TextEncoder().encode(ch)) out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}
// "YYYY-MM-DD HH:MM[:SS]" interpreted in Asia/Seoul (no DST)
export function parseSeoul(s) {
  const m = String(s).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  const [, y, mo, d, h = '0', mi = '0', se = '0'] = m;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h - 9, +mi, +se));
}
export function seoulParts(date) {
  const t = new Date(date.getTime() + 9 * 3600e3);
  const p = n => String(n).padStart(2, '0');
  return { y: t.getUTCFullYear(), mo: p(t.getUTCMonth() + 1), d: p(t.getUTCDate()), h: p(t.getUTCHours()), mi: p(t.getUTCMinutes()) };
}
export function postUrl(filename, date) {
  const slug = filename.replace(/^\d{2,4}-\d{1,2}-\d{1,2}-/, '').replace(/\.[^.]+$/, '');
  const { y, mo, d } = seoulParts(date);
  return `/${y}/${mo}/${d}/${escapePath(slugifyPretty(slug))}/`;
}
