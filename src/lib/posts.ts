import { getCollection, type CollectionEntry } from 'astro:content';
import { postUrl, parseSeoul, seoulParts } from './jekyll-url.mjs';
import tagTitles from '../data/tags.json';

export type Post = {
  id: string;
  entry: CollectionEntry<'posts'>;
  title: string;
  author: string;
  date: Date;
  tags: string[];
  url: string;
  comments: boolean;
  layout: string;
  image?: string;
  excerpt: string; // Jekyll: excerpt | strip_html | truncatewords: 75
};

// Liquid strip_html
export function stripHtml(html: string): string {
  return html
    .replace(/<script.*?<\/script>/gs, '')
    .replace(/<!--.*?-->/gs, '')
    .replace(/<style.*?<\/style>/gs, '')
    .replace(/<.*?>/gs, '');
}

/** HTML 엔티티 → 문자 (meta 속성에 넣을 때 이중 이스케이프 방지) */
export function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return named[e.toLowerCase()] ?? m;
  });
}

// Liquid truncatewords
export function truncateWords(s: string, n = 75): string {
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length <= n) return words.join(' ');
  return words.slice(0, n).join(' ') + '...';
}

export function formatDate(d: Date): string {
  const p = seoulParts(d);
  return `${p.y}-${p.mo}-${p.d} ${p.h}:${p.mi}`;
}

/** 글 상단 표시용: "2026년 12월 13일 20:37" */
export function formatDateLong(d: Date): string {
  const p = seoulParts(d);
  return `${p.y}년 ${Number(p.mo)}월 ${Number(p.d)}일 ${p.h}:${p.mi}`;
}

/** <time datetime> 용 ISO 문자열 (+09:00) */
export function isoSeoul(d: Date): string {
  const p = seoulParts(d);
  return `${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}:00+09:00`;
}

let cache: Post[] | null = null;

/** 최신순 정렬된 발행 글 목록 (Jekyll site.posts 와 같은 순서) */
export async function getPosts(): Promise<Post[]> {
  if (cache) return cache;
  const entries = await getCollection('posts', (e) => !e.data.draft);
  const posts = entries.map((entry) => {
    const date = entry.data.date instanceof Date ? entry.data.date : parseSeoul(entry.data.date);
    return {
      id: entry.id,
      entry,
      title: entry.data.title,
      author: entry.data.author,
      date,
      tags: entry.data.tags,
      // Workers 정적 파일 서버는 '+', ',' 를 %2B, %2C 로 쓴 주소를 정식으로 본다 (원래 형태는 307로 넘어옴)
      url: postUrl(entry.id, date).replace(/\+/g, '%2B').replace(/,/g, '%2C'),
      comments: entry.data.comments,
      layout: entry.data.layout ?? 'post',
      image: entry.data.image,
      excerpt: truncateWords(stripHtml(entry.rendered?.html ?? '')),
    } satisfies Post;
  });
  // Jekyll: 날짜 오름차순(동률이면 경로순) → site.posts 는 그 역순
  posts.sort((a, b) => a.date.getTime() - b.date.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  posts.reverse();
  cache = posts;
  return posts;
}

/** 글에 쓰인 태그 + _tags 에 정의돼 있던 태그 전체 */
export async function getAllTags(): Promise<string[]> {
  const posts = await getPosts();
  const set = new Set<string>(Object.keys(tagTitles));
  for (const p of posts) for (const t of p.tags) set.add(t);
  return [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function tagTitle(tag: string): string {
  return (tagTitles as Record<string, string>)[tag] ?? tag;
}

/** 태그는 /tags/{tag}/ — Jekyll 컬렉션 경로와 동일하게 그대로 사용 */
export function tagPath(tag: string): string {
  return `/tags/${tag}/`;
}
