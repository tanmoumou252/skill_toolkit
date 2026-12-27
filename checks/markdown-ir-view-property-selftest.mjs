// checks/markdown-ir-view-property-selftest.mjs — view 掩蔽不变量属性测试（独立预言机）。
// 契约：逐行 view 恒等于扫描掩蔽结果（围栏行→''；注释片段→等长空白；跨度保留反引号原文），
//   source 单装原文、view 只由 inlines 投影，覆盖通道不可表达（无 rawView 形参）。
// 参考掩蔽函数独立实现（不 import 适配层内部 viewOf），与被测实现不同源。
// 覆盖维度：注释 × 容器（标题/列表/引用/段落）× 跨行跨度 × 围栏，种子 ≥10000。
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('./markdown-parse.cjs');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// 独立参考掩蔽：Text→value；CodeSpan→raw；HtmlComment→等长空白；HtmlInline→raw；Unparsed→raw||''。
function refMask(inlines) {
  return (inlines || []).map((n) => {
    if (n.type === 'Text') return n.value;
    if (n.type === 'CodeSpan') return n.raw;
    if (n.type === 'HtmlComment') return ' '.repeat(n.raw.length);
    if (n.type === 'HtmlInline') return n.raw;
    if (n.type === 'Unparsed') return n.raw || '';
    return '';
  }).join('');
}

// 确定性种子 RNG（mulberry32）。
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COMMENT_BODIES = ['SECRET_TOKEN_X', 'hidden-note-42', '## Files', '```', 'do-not-leak'];
const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'plan', 'note'];

function pick(r, arr) { return arr[Math.floor(r() * arr.length)]; }

function commentInline(r) {
  return '<!-- ' + pick(r, COMMENT_BODIES) + ' -->';
}

// 生成一个文档：若干块拼接（块间空行）。返回 { text, commentBodies }。
function genDoc(seed) {
  const r = rng(seed);
  const blocks = [];
  const commentBodies = [];
  const nBlocks = 1 + Math.floor(r() * 4);
  for (let b = 0; b < nBlocks; b += 1) {
    const kind = Math.floor(r() * 8);
    const w = pick(r, WORDS);
    const withComment = r() < 0.65;
    const cb = withComment ? pick(r, COMMENT_BODIES) : null;
    if (cb) commentBodies.push(cb);
    switch (kind) {
      case 0: // 标题（含注释）
        blocks.push('## ' + w + (cb ? ' ' + commentInline(r) : ''));
        break;
      case 1: // 列表
        blocks.push('- ' + w + (cb ? ' ' + commentInline(r) : ''));
        if (r() < 0.4) blocks.push('- ' + pick(r, WORDS) + (cb ? ' ' + commentInline(r) : ''));
        break;
      case 2: // 引用
        blocks.push('> ' + w + (cb ? ' ' + commentInline(r) : ''));
        break;
      case 3: // 段落
        blocks.push(w + ' text' + (cb ? ' ' + commentInline(r) : ''));
        break;
      case 4: // 围栏
        blocks.push('```\n' + w + ' code\n```');
        break;
      case 5: // 行内跨度
        blocks.push(w + ' `' + pick(r, WORDS) + '` end');
        break;
      case 6: // 跨行跨度（同段落两行）
        blocks.push(w + ' `span-start\nspan-end` ' + pick(r, WORDS));
        break;
      default: // 多行注释
        blocks.push('<!-- ' + (cb || 'multi') + '\ncontinued ' + w + ' -->');
        break;
    }
  }
  return { text: blocks.join('\n\n') + '\n', commentBodies };
}

const SEEDS = 10000;
let okDocs = 0;
let lineChecks = 0;
let firstFail = null;
for (let seed = 1; seed <= SEEDS; seed += 1) {
  const { text, commentBodies } = genDoc(seed);
  const res = parseMarkdown(text);
  if (!res.ok) continue; // 未闭合文档 fail-closed，不消费 lines
  okDocs += 1;
  for (const lv of res.lines) {
    lineChecks += 1;
    if (lv.kind === 'fence-open' || lv.kind === 'fence' || lv.kind === 'fence-close' || lv.kind === 'blank') {
      if (lv.view !== '' && !firstFail) firstFail = { seed, line: lv, why: 'fence/blank view must be empty' };
      continue;
    }
    const expected = refMask(lv.inlines);
    if (lv.view !== expected && !firstFail) firstFail = { seed, line: lv, expected, why: 'view !== refMask(inlines)' };
    if (lv.view.length !== lv.source.length && !firstFail) firstFail = { seed, line: lv, why: 'view length !== source length' };
    for (const body of commentBodies) {
      if (body.length >= 4 && lv.view.includes(body) && !firstFail) {
        firstFail = { seed, line: lv, body, why: 'comment body leaked into view' };
      }
    }
  }
}
check('view-property-10000-seeds', firstFail === null, firstFail ? JSON.stringify(firstFail) : '');
check('view-property-enough-ok-docs', okDocs >= 5000, 'okDocs=' + okDocs);
console.log('view-property okDocs=' + okDocs + ' lineChecks=' + lineChecks);

// 手工最小反例：注释位于标题 / 列表 / 引用行内（rawView 覆盖通道的直接复现）。
{
  const r1 = parseMarkdown('## Title <!-- SECRET_TOKEN_X -->\n');
  const h = r1.lines.find((l) => l.line === 1);
  check('minimal-heading-comment-masked', h && !h.view.includes('SECRET_TOKEN_X') && h.view === refMask(h.inlines),
    JSON.stringify(h));
}
{
  const r2 = parseMarkdown('- item <!-- hidden-note-42 -->\n');
  const l = r2.lines.find((x) => x.line === 1);
  check('minimal-list-comment-masked', l && !l.view.includes('hidden-note-42') && l.view === refMask(l.inlines),
    JSON.stringify(l));
}
{
  const r3 = parseMarkdown('> quote <!-- do-not-leak -->\n');
  const q = r3.lines.find((x) => x.line === 1);
  check('minimal-blockquote-comment-masked', q && !q.view.includes('do-not-leak') && q.view === refMask(q.inlines),
    JSON.stringify(q));
}

// 结构断言：覆盖通道不可表达——适配层源码不得含 rawView。
{
  const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'markdown-ir-adapter.cjs'), 'utf8');
  check('no-rawView-channel', !src.includes('rawView'));
}

console.log('markdown-ir-view-property-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
