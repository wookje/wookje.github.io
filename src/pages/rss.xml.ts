import type { APIRoute } from 'astro';
import { getPosts } from '../lib/posts';
import { site } from '../data/site';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const rfc822 = (d: Date) => d.toUTCString().replace('GMT', '+0000');

export const GET: APIRoute = async () => {
  const posts = (await getPosts()).slice(0, 10);
  const now = rfc822(new Date());
  const items = posts.map((p) => `
      <item>
        <title>${esc(p.title)}</title>
        <description>${esc(p.entry.rendered?.html ?? '')}</description>
        <pubDate>${rfc822(p.date)}</pubDate>
        <link>${site.url}${p.url}</link>
        <guid isPermaLink="true">${site.url}${p.url}</guid>
        ${p.tags.map((t) => `<category>${esc(t)}</category>`).join('\n        ')}
      </item>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${esc(site.title)}</title>
    <description>${esc(site.description)}</description>
    <link>${site.url}/</link>
    <atom:link href="${site.url}/rss.xml" rel="self" type="application/rss+xml"/>
    <pubDate>${now}</pubDate>
    <lastBuildDate>${now}</lastBuildDate>
    <generator>Astro</generator>${items}
  </channel>
</rss>
`;
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
};
