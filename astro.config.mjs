import { defineConfig } from 'astro/config';
import rehypeRougeLike from './src/plugins/rehype-rouge-like.mjs';

export default defineConfig({
  site: 'https://wookje.dance',
  output: 'static',
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  markdown: {
    // kramdown+rouge 와 같은 마크업을 내기 위해 Astro 기본 하이라이터는 끈다
    syntaxHighlight: false,
    rehypePlugins: [rehypeRougeLike],
    gfm: true,
    smartypants: true,
  },
});
