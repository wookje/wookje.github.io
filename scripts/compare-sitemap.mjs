// 배포 후 기존 사이트와 새 사이트의 sitemap URL 목록을 비교한다.
// 사용법: node scripts/compare-sitemap.mjs https://wookje.dance https://wookje-blog.pages.dev
const [oldBase, newBase] = process.argv.slice(2);
if (!oldBase || !newBase) {
  console.error('usage: node scripts/compare-sitemap.mjs <기존 사이트> <새 사이트>');
  process.exit(1);
}
const paths = async (base) => {
  const xml = await (await fetch(`${base}/sitemap.xml`)).text();
  return new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => {
    const u = new URL(m[1]);
    return decodeURIComponent(u.pathname).replace(/\/?$/, '/');
  }));
};
const [a, b] = await Promise.all([paths(oldBase), paths(newBase)]);
const missing = [...a].filter((p) => !b.has(p));
const added = [...b].filter((p) => !a.has(p));
console.log(`기존 ${a.size}개, 새 사이트 ${b.size}개`);
console.log(`새 사이트에 없는 주소 ${missing.length}개`);
for (const p of missing) console.log('  -', p);
console.log(`새로 생긴 주소 ${added.length}개`);
for (const p of added.slice(0, 50)) console.log('  +', p);

// 새 사이트에서 실제로 200이 나오는지 확인
let bad = 0;
for (const p of a) {
  const r = await fetch(newBase + p.split('/').map(encodeURIComponent).join('/'), { redirect: 'follow' });
  if (r.status !== 200) { bad++; console.log(`  ${r.status} ${p}`); }
}
console.log(bad ? `응답이 200이 아닌 주소 ${bad}개` : '기존 주소 전부 200 OK');
