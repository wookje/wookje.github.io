import type { APIRoute } from 'astro';
import { getPosts, getAllTags } from '../lib/posts';
import { site, authors } from '../data/site';

const iso = (d: Date) => d.toISOString().replace('.000Z', '+00:00');

export const GET: APIRoute = async () => {
  const posts = await getPosts();
  const tags = await getAllTags();
  const url = (loc: string, extra: string) => `  <url>\n    <loc>${site.url}${loc}</loc>\n${extra}  </url>\n`;
  let body = '';
  for (const p of posts) body += url(p.url, `    <lastmod>${iso(p.date)}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n`);
  const pages: [string, string][] = [['/about/', '1.0'], ['/whoami/', '1.0'], ['/library/', '0.7'], ['/tags/', '0.7'], ['/authors/', '0.7']];
  for (const [loc, pr] of pages) body += url(loc, `    <changefreq>hourly</changefreq>\n    <priority>${pr}</priority>\n`);
  for (const a of Object.values(authors)) body += url(`/authors/${a.name}`, `    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n`);
  for (const t of tags) body += url(`/tags/${t}`, `    <changefreq>daily</changefreq>\n    <priority>0.8</priority>\n`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" href="/sitemap.xsl"?>
<urlset xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd"
        xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}</urlset>
`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
