// 사이트 전역 설정 (구 _config.yml)
export const site = {
  title: 'Wookje blog',
  description: '알고리즘 블로그였던 것\n',
  url: 'https://wookje.dance',
  email: 'wookje.happy@gmail.com',
  image: '/assets/images/default_blog_cover.jpg',
  paginate: 10,
  gaMeasurementId: 'G-8MPYXFJ7VV',
  github: { username: 'wookje' },
  facebook: { username: 'wookje' },
  // 댓글 스팸 방지용 Cloudflare Turnstile site key (공개값). 비워두면 위젯 없이 동작.
  turnstileSiteKey: '',
};

export const authors = {
  'wookje.kwon': {
    name: 'wookje.kwon',
    title: '권욱제',
    image: '/files/authors/wookje.kwon.jpg',
  },
} as const;

export type AuthorName = keyof typeof authors;
