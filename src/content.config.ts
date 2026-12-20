import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// 파일명이 YYYY-MM-DD- 로 시작하는 글만 발행된다 (Jekyll과 같은 규칙).
// '#'으로 시작하는 파일이나 temp 등은 초안으로 취급되어 빌드되지 않는다.
const posts = defineCollection({
  loader: glob({
    pattern: '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-*.md',
    base: './src/content/posts',
    // 파일명 그대로를 id로 사용 (URL 계산에 필요)
    generateId: ({ entry }) => entry,
  }),
  schema: z.object({
    title: z.coerce.string(),
    author: z.string().default('wookje.kwon'),
    // "2017-02-11 00:30" 같은 문자열 (Asia/Seoul 기준). YAML이 Date로 읽은 경우도 허용.
    date: z.union([z.string(), z.date()]),
    tags: z.array(z.coerce.string()).nullish().transform((t) => t ?? []),
    comments: z.boolean().default(true),
    layout: z.string().optional(),
    image: z.string().optional(),
    draft: z.boolean().default(false),
  }),
});

export const collections = { posts };
