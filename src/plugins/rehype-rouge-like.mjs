// 코드 블록을 Jekyll(kramdown + rouge)과 같은 HTML 구조/클래스로 출력한다.
// 그래야 기존 monokai.css / screen.css 가 그대로 적용된다.
//
//   <div class="language-cpp highlighter-rouge"><div class="highlight">
//     <pre class="highlight"><code><span class="kt">int</span> ...</code></pre>
//   </div></div>
import hljs from 'highlight.js/lib/core';
import cpp from 'highlight.js/lib/languages/cpp';
import c from 'highlight.js/lib/languages/c';
import python from 'highlight.js/lib/languages/python';
import kotlin from 'highlight.js/lib/languages/kotlin';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import java from 'highlight.js/lib/languages/java';
import xml from 'highlight.js/lib/languages/xml';
import bash from 'highlight.js/lib/languages/bash';
import json from 'highlight.js/lib/languages/json';
import go from 'highlight.js/lib/languages/go';
import sql from 'highlight.js/lib/languages/sql';
import { fromHtml } from 'hast-util-from-html';
import { toText } from 'hast-util-to-text';
import { visit, SKIP } from 'unist-util-visit';

const langs = { cpp, c, python, kotlin, javascript, typescript, java, xml, bash, json, go, sql };
for (const [name, def] of Object.entries(langs)) hljs.registerLanguage(name, def);
hljs.registerAliases(['c++', 'cc', 'h', 'hpp'], { languageName: 'cpp' });
hljs.registerAliases(['py'], { languageName: 'python' });
hljs.registerAliases(['js'], { languageName: 'javascript' });
hljs.registerAliases(['ts'], { languageName: 'typescript' });
hljs.registerAliases(['kt'], { languageName: 'kotlin' });
hljs.registerAliases(['html'], { languageName: 'xml' });
hljs.registerAliases(['sh', 'shell'], { languageName: 'bash' });

const C_LIKE = new Set(['cpp', 'c', 'java', 'kotlin', 'javascript', 'typescript', 'go']);

// highlight.js scope → rouge(pygments) short class
function rougeClass(scopes, insideMeta) {
  const s = scopes.join(' ');
  if (insideMeta) {
    if (/\bhljs-string\b/.test(s)) return 'cpf';
    return 'cp';
  }
  if (/\bhljs-meta\b/.test(s)) return 'cp';
  if (/\bhljs-title\b/.test(s)) {
    if (/\binvoke__\b/.test(s)) return 'n';
    if (/\bclass_\b/.test(s)) return 'nc';
    return 'nf';
  }
  const map = {
    keyword: 'k', type: 'kt', literal: 'kc', built_in: 'n', number: 'mi',
    string: 's', comment: 'c', doctag: 'cs', 'char.escape': 'se', operator: 'o',
    punctuation: 'p', variable: 'nv', attr: 'na', attribute: 'na', symbol: 'ss',
    regexp: 'sr', name: 'nt', 'selector-tag': 'nt', section: 'gh', emphasis: 'ge',
    strong: 'gs', addition: 'gi', deletion: 'gd', property: 'n', params: null,
    subst: null, tag: null, 'template-variable': 'nv', 'template-tag': 'k',
  };
  for (const cls of scopes) {
    const key = cls.replace(/^hljs-/, '');
    if (key in map) return map[key];
  }
  return null;
}

const OP_RE = /([+\-*/%=&|<>!^~?:]+)|([()[\]{};,.])/g;

function splitOperators(value) {
  const out = [];
  let last = 0;
  for (const m of value.matchAll(OP_RE)) {
    if (m.index > last) out.push({ type: 'text', value: value.slice(last, m.index) });
    out.push(span(m[1] ? 'o' : 'p', [{ type: 'text', value: m[0] }]));
    last = m.index + m[0].length;
  }
  if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
  return out;
}

function span(cls, children) {
  return { type: 'element', tagName: 'span', properties: { className: [cls] }, children };
}

// hljs의 hast 출력을 rouge 클래스로 변환
function convert(nodes, ctx) {
  const out = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      if (ctx.cLike && !ctx.inToken) out.push(...splitOperators(node.value));
      else out.push(node);
      continue;
    }
    if (node.type !== 'element') continue;
    const scopes = (node.properties.className || []).map(String);
    const isMeta = scopes.includes('hljs-meta');
    const cls = rougeClass(scopes, ctx.inMeta);
    const childCtx = {
      ...ctx,
      inMeta: ctx.inMeta || isMeta,
      inToken: ctx.inToken || (cls !== null && cls !== 'n') || isMeta,
    };
    const children = convert(node.children, childCtx);
    if (cls) out.push(span(cls, children));
    else out.push(...children);
  }
  return out;
}

export default function rehypeRougeLike() {
  return (tree) => {
    visit(tree, 'element', (node, index, parent) => {
      if (!parent || index === undefined) return;

      // 인라인 코드: <code class="language-plaintext highlighter-rouge">
      if (node.tagName === 'code' && parent.tagName !== 'pre') {
        node.properties.className = ['language-plaintext', 'highlighter-rouge'];
        return SKIP;
      }
      if (node.tagName !== 'pre') return;
      const code = node.children.find((c) => c.type === 'element' && c.tagName === 'code');
      if (!code) return;

      const langClass = (code.properties.className || []).map(String).find((c) => c.startsWith('language-'));
      const lang = langClass ? langClass.slice('language-'.length) : null;
      let text = toText(code, { whitespace: 'pre' });

      let tokens = [{ type: 'text', value: text }];
      const resolved = lang && hljs.getLanguage(lang) ? hljs.getLanguage(lang) : null;
      if (resolved) {
        const html = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
        const frag = fromHtml(html, { fragment: true });
        const canonical = hljs.getLanguage(lang).name?.toLowerCase();
        const cLike = C_LIKE.has(lang) || C_LIKE.has(canonical) || ['c++'].includes(canonical);
        tokens = convert(frag.children, { cLike, inMeta: false, inToken: false });
      }

      const wrapped = {
        type: 'element',
        tagName: 'div',
        properties: { className: lang ? [`language-${lang}`, 'highlighter-rouge'] : ['highlighter-rouge'] },
        children: [
          {
            type: 'element',
            tagName: 'div',
            properties: { className: ['highlight'] },
            children: [
              {
                type: 'element',
                tagName: 'pre',
                properties: { className: ['highlight'] },
                children: [{ type: 'element', tagName: 'code', properties: {}, children: tokens }],
              },
            ],
          },
        ],
      };
      parent.children[index] = wrapped;
      return SKIP;
    });
  };
}
