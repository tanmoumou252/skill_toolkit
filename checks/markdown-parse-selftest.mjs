// checks/markdown-parse-selftest.mjs — 子集解析器 conformance 子集。
// 期望值溯源：计划架构节（块/行内节点、错误种类闭集）与既有 T1/T2 跨行跨度契约。
import { createRequire } from 'node:module';
import { IR_LINE_KINDS, IR_BLOCK_TYPES } from './markdown-ir.mjs';

const require = createRequire(import.meta.url);
const { parseMarkdown, splitTableCells } = require('./markdown-parse.cjs');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}
const kinds = (r) => r.blocks.map((b) => b.type);
const errKinds = (r) => r.errors.map((e) => e.kind);

{
  const r = parseMarkdown('## Files\n\n| Action | File |\n|---|---|\n| Modify | `a.md` |\n');
  check('atx-heading', kinds(r).join() === 'Heading,Table' && r.blocks[0].level === 2, JSON.stringify(kinds(r)));
  check('table-cells', r.blocks[1].rows.length === 1
    && splitTableCells(r.blocks[1].rows[0].cells).length === 1, JSON.stringify(r.blocks[1]));
  const cells = r.blocks[1].header.cells;
  check('table-header-code-span', cells[1].some((n) => n.type === 'Text'), JSON.stringify(cells));
  check('ok-no-errors', r.ok === true && r.errors.length === 0);
}
{
  const r = parseMarkdown('```js\nconst x = 1;\n```\n');
  check('fence-backtick', kinds(r).join() === 'FencedCode' && r.blocks[0].info.trim() === 'js'
    && r.blocks[0].closeLine === 3, JSON.stringify(r.blocks));
  check('fence-view-masked', r.lines.every((l) => l.view === ''));
}
{
  const r = parseMarkdown('~~~\ntext\n~~~\n');
  check('fence-tilde', kinds(r).join() === 'FencedCode' && r.ok);
}
{
  const r = parseMarkdown('```info`tick\nplain\n');
  check('fence-info-backtick-not-open', kinds(r).join() === 'Paragraph', JSON.stringify(kinds(r)));
}
{
  const r = parseMarkdown('```\nnever closed\n');
  check('unclosed-fence', r.ok === false && errKinds(r).join() === 'unclosed-fence'
    && r.errors[0].line === 1, JSON.stringify(r.errors));
}
{
  const r = parseMarkdown('```\ntext\n``\n');
  check('fence-close-shorter-not-close', r.ok === false && errKinds(r).join() === 'unclosed-fence');
}
{
  const r = parseMarkdown('```\ntext\n````\n');
  check('fence-close-longer-closes', r.ok && r.blocks[0].closeLine === 3);
}
{
  const r = parseMarkdown('   ```\ntext\n   ```\n');
  check('fence-indent-3', kinds(r).join() === 'FencedCode' && r.ok);
}
{
  const r = parseMarkdown('    ```\ntext\n');
  check('fence-indent-4-not-fence', kinds(r).join() === 'Paragraph', JSON.stringify(kinds(r)));
}
{
  const r = parseMarkdown('text `code` more\n');
  const p = r.blocks[0];
  check('inline-span-same-line', p.type === 'Paragraph'
    && p.lines[0].inlines.some((n) => n.type === 'CodeSpan' && n.content === 'code'), JSON.stringify(p));
}
{
  const r = parseMarkdown('`a <!-- literal\nstill span` tail\n');
  check('cross-line-span-comment-literal', r.ok && r.blocks[0].type === 'Paragraph', JSON.stringify(r.errors));
}
{
  const r = parseMarkdown('`unclosed span\nnext line\n');
  check('unclosed-span', r.ok === false && errKinds(r).join() === 'unclosed-span'
    && r.errors[0].line === 1, JSON.stringify(r.errors));
}
{
  const r = parseMarkdown('`unclosed\n\n## Heading\n');
  check('span-cannot-cross-blank-boundary', r.ok === false && errKinds(r).join() === 'unclosed-span');
}
{
  const r = parseMarkdown('a ``x`y`` b\n');
  check('span-equal-length-close', r.ok && r.blocks[0].lines[0].inlines
    .some((n) => n.type === 'CodeSpan' && n.content === 'x`y'));
}
{
  const r = parseMarkdown('<!-- hidden\nstill hidden -->\nvisible\n');
  check('comment-cross-line-masked', r.ok && r.lines[0].view.trim() === '' && r.lines[1].view.trim() === ''
    && r.lines[2].view === 'visible', JSON.stringify(r.lines.map((l) => l.view)));
}
{
  const r = parseMarkdown('<!-- never closed\nmore\n');
  check('unclosed-comment', r.ok === false && errKinds(r).join() === 'unclosed-comment', JSON.stringify(r.errors));
  const r2 = parseMarkdown('<!-- never closed\nmore\n', { allowUnclosedComment: true });
  check('allowUnclosedComment-suppresses', r2.ok === true && r2.errors.length === 0);
}
{
  const r = parseMarkdown('`<!--` in span\n');
  check('comment-open-in-span-literal', r.ok && r.blocks[0].lines[0].inlines
    .some((n) => n.type === 'CodeSpan' && n.content === '<!--'));
}
{
  const r = parseMarkdown('<!-- `fence inside comment\n```\n-->\ntext\n');
  check('fence-in-comment-inert', r.ok && kinds(r).join() === 'Paragraph', JSON.stringify(kinds(r)));
}
{
  const r = parseMarkdown('```\n<!-- inside fence -->\n```\n');
  check('comment-in-fence-inert', r.ok && kinds(r).join() === 'FencedCode');
}
{
  const r = parseMarkdown('| A | B |\n|---|---|\n| `x|y` | b\\|c |\n');
  const row = r.blocks[0].rows[0];
  check('table-span-pipe-not-split', row.cells.length === 2, JSON.stringify(row.cells));
  check('table-escaped-pipe-not-split', row.cells[1].some((n) => n.type === 'Text' && n.value.includes('b|c')));
}
{
  const r = parseMarkdown('- item\n> quote\n---\ntext\n');
  check('opaque-list-quote-break', kinds(r).join() === 'Opaque,Opaque,Opaque,Paragraph', JSON.stringify(kinds(r)));
}
{
  const r = parseMarkdown('<div>\ntext\n');
  check('html-block-single-line', kinds(r).join() === 'HtmlBlock,Paragraph', JSON.stringify(kinds(r)));
}
{
  const r = parseMarkdown('Title\n===\n');
  check('setext-underline-opaque', kinds(r).join() === 'Paragraph,Opaque', JSON.stringify(kinds(r)));
}
{
  const r = parseMarkdown('plain <span>inline</span> text\n');
  check('html-inline-opaque-node', r.blocks[0].lines[0].inlines.some((n) => n.type === 'HtmlInline'));
}
{
  const r = parseMarkdown('## Files\n\n| Modify | `docs/a.md` |\n');
  check('no-separator-no-table', kinds(r).join() === 'Heading,Paragraph', JSON.stringify(kinds(r)));
}
{
  const r = parseMarkdown('');
  check('empty-input-ok', r.ok && r.blocks.length === 0 && r.lines.length === 1);
}
{
  // commentBlind：注释内围栏照常开启/关闭（行 kind 取 scan 围栏状态）。
  const doc = '<!--\n```js\nconst x = 1;\n```\n-->\nafter\n';
  const blind = parseMarkdown(doc, { commentBlind: true });
  check('comment-blind-fence-in-comment-kinds', blind.ok && JSON.stringify(blind.lines.map((l) => l.kind)) === JSON.stringify(['prose', 'fence-open', 'fence', 'fence-close', 'prose', 'prose', 'blank']), JSON.stringify(blind.lines.map((l) => l.kind)));
  const masked = parseMarkdown(doc);
  check('comment-aware-fence-in-comment-inert', masked.ok && masked.lines.every((l) => l.kind === 'prose' || l.kind === 'blank'), JSON.stringify(masked.lines.map((l) => l.kind)));
}
{
  // HTML type 1/6 清单采样（CommonMark §5.6 全表逐项见 markdown-parse-conformance.mjs）：
  //   type 1 四标签建 HtmlBlock type1，type 6 清单标签建 type6；非清单标签（span）不建 HtmlBlock。
  for (const tag of ['pre', 'script', 'style', 'textarea']) {
    const r = parseMarkdown('<' + tag + '>\n');
    check('html-type1-' + tag, r.blocks[0] && r.blocks[0].type === 'HtmlBlock' && r.blocks[0].kind === 'type1', JSON.stringify(r.blocks));
  }
  for (const tag of ['address', 'article', 'div', 'h1', 'h6', 'li', 'ol', 'table', 'ul', 'section', 'header', 'footer']) {
    const r = parseMarkdown('<' + tag + '>\n');
    check('html-type6-' + tag, r.blocks[0] && r.blocks[0].type === 'HtmlBlock' && r.blocks[0].kind === 'type6', JSON.stringify(r.blocks));
  }
  const rSpan = parseMarkdown('<span>\n');
  check('html-nonlist-tag-not-htmlblock', !(rSpan.blocks[0] && rSpan.blocks[0].type === 'HtmlBlock'), JSON.stringify(rSpan.blocks));
}
{
  // lines.kind 为解析状态闭集（fence/blank/prose），语义块类型只在 blocks[].type。
  const r = parseMarkdown('## Files\n\n| A | B |\n|---|---|\n| x | y |\n\n<div>\n- item\n```\ncode\n```\npara\n');
  check('line-kind-closed-set', r.lines.every((l) => IR_LINE_KINDS.includes(l.kind)), JSON.stringify(r.lines.map((l) => l.kind)));
  check('block-types-semantic', r.blocks.every((b) => IR_BLOCK_TYPES.includes(b.type))
    && ['Heading', 'Table', 'HtmlBlock', 'Opaque', 'FencedCode', 'Paragraph'].every((t) => r.blocks.some((b) => b.type === t)),
    JSON.stringify(r.blocks.map((b) => b.type)));
}

console.log('markdown-parse-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
