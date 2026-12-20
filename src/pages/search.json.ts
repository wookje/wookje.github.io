import type { APIRoute } from 'astro';
import { getPosts } from '../lib/posts';

// simple-jekyll-search 가 읽는 형식 그대로
export const GET: APIRoute = async () => {
  const posts = await getPosts();
  const data = posts.map((p) => ({
    title: p.title,
    category: '',
    tags: p.tags.join(', '),
    url: p.url,
    date: p.date.toISOString(),
  }));
  return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};
