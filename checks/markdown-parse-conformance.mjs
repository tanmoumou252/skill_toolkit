// checks/markdown-parse-conformance.mjs — CommonMark 规范样例子集 conformance 套件。
// 覆盖：HTML 块 type 1/6 清单逐项、围栏/标题/列表/引用基础形态、
//   未闭合三类错误层。期望值溯源：CommonMark 0.31.0 规范与本仓 IR 契约
//   （checks/markdown-ir.mjs）。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('./markdown-parse.cjs');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// HTML 块 type 1（脚本/样式块）：pre, script, style, textarea。
for (const tag of ['pre', 'script', 'style', 'textarea']) {
  const r = parseMarkdown('<' + tag + '>\n');
  check('type1-' + tag, r.blocks[0] && r.blocks[0].type === 'HtmlBlock' && r.blocks[0].kind === 'type1', JSON.stringify(r.blocks));
}
// HTML 块 type 6 块级标签清单（61 项，h1–h6 展开）。
const TYPE6 = ['address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body', 'caption', 'center', 'col', 'colgroup', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hr', 'html', 'iframe', 'legend', 'link', 'li', 'main', 'menu', 'nav', 'noframes', 'ol', 'optgroup', 'option', 'p', 'param', 'section', 'source', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'title', 'tr', 'track', 'ul'];
for (const tag of TYPE6) {
  const r = parseMarkdown('<' + tag + '>\n');
  check('type6-' + tag, r.blocks[0] && r.blocks[0].type === 'HtmlBlock' && r.blocks[0].kind === 'type6', JSON.stringify(r.blocks));
}
check('type6-list-count', TYPE6.length === 61, 'type 6 清单应为 61 项: ' + TYPE6.length);
// type 7 行内标签独占行不建 HtmlBlock（按正文行处理）。
for (const tag of ['span', 'a', 'em', 'strong', 'code']) {
  const r = parseMarkdown('<' + tag + '>\n');
  check('type7-' + tag, !(r.blocks[0] && r.blocks[0].type === 'HtmlBlock'), JSON.stringify(r.blocks));
}
// 围栏信息串含反引号的反引号围栏不是围栏。
{
  const r = parseMarkdown('```info`tick\nplain\n');
  check('fence-info-backtick', r.blocks[0] && r.blocks[0].type === 'Paragraph', JSON.stringify(r.blocks.map((b) => b.type)));
}
// 未闭合三类错误一次性判定。
check('err-unclosed-fence', parseMarkdown('```\nnever closed\n').errors.some((e) => e.kind === 'unclosed-fence'));
check('err-unclosed-comment', parseMarkdown('<!-- never closed\nmore\n').errors.some((e) => e.kind === 'unclosed-comment'));
check('err-unclosed-span', parseMarkdown('`unclosed span\nnext line\n').errors.some((e) => e.kind === 'unclosed-span'));
// ATX 标题层级与列表/引用 Opaque 降级。
check('atx-level-3', parseMarkdown('### H\n').blocks[0] && parseMarkdown('### H\n').blocks[0].level === 3);
check('list-opaque', parseMarkdown('- one\n- two\n').blocks.every((b) => b.type === 'Opaque' && b.kind === 'list'));
check('quote-opaque', parseMarkdown('> quote\n').blocks[0].type === 'Opaque' && parseMarkdown('> quote\n').blocks[0].kind === 'blockquote');

// 行内规范样例（背书手写行内状态机的规范符合性；期望值溯源 CommonMark 行内规则）。
const BT = String.fromCharCode(96);
{
  // 代码跨度：等长串闭合、内容去首尾空格、转义反引号为字面量。
  const r1 = parseMarkdown('text ' + BT + 'foo' + BT + ' more\n');
  check('spec63-basic-code', r1.ok && r1.blocks[0].lines[0].inlines.some((n) => n.type === 'CodeSpan' && n.content === 'foo'), JSON.stringify(r1.blocks));
  const r2 = parseMarkdown(BT + BT + ' foo ' + BT + ' bar ' + BT + BT + '\n');
  check('spec63-double-backtick', r2.ok && r2.blocks[0].lines[0].inlines.some((n) => n.type === 'CodeSpan' && n.content === 'foo ' + BT + ' bar'), JSON.stringify(r2.blocks));
  const r3 = parseMarkdown(BT + ' foo ' + BT + '\n');
  check('spec63-space-strip', r3.ok && r3.blocks[0].lines[0].inlines.some((n) => n.type === 'CodeSpan' && n.content === 'foo'), JSON.stringify(r3.blocks));
  // 转义反引号为字面量、不作跨度开启（反斜杠转义）。注意：仓内契约严于规范——
  //   未闭合跨度记 unclosed-span 错误（规范按字面量处理），此处只断言转义反引号不建跨度。
  const r4 = parseMarkdown('\\' + BT + 'foo\n');
  check('spec63-escaped-backtick', r4.ok && !r4.blocks[0].lines[0].inlines.some((n) => n.type === 'CodeSpan'), JSON.stringify(r4.blocks));
  // 优先级：代码跨度先于注释（跨度内注释为字面量）。
  const r5 = parseMarkdown(BT + '<!--' + BT + '\n');
  check('spec63-span-beats-comment', r5.ok && r5.blocks[0].lines[0].inlines.some((n) => n.type === 'CodeSpan' && n.content === '<!--'), JSON.stringify(r5.blocks));
  // 跨行代码跨度（换行折叠为空格——IR 按源行投影，内容保留跨行原文）。
  const r6 = parseMarkdown(BT + 'a\nb' + BT + ' tail\n');
  check('spec63-cross-line-span', r6.ok && r6.blocks[0].type === 'Paragraph', JSON.stringify(r6.blocks.map((b) => b.type)));
}
{
  // 注释：掩蔽为等长空白，注释外可见文本保留。
  const r = parseMarkdown('VERDICT: GO <!-- hidden -->\n');
  check('spec66-comment-masked', r.ok && r.lines[0].view.startsWith('VERDICT: GO') && !r.lines[0].view.includes('hidden'), JSON.stringify(r.lines[0].view));
  const r2 = parseMarkdown('<!--\nmulti\n-->\nvisible\n');
  check('spec66-multiline-comment', r2.ok && r2.lines[3].view === 'visible', JSON.stringify(r2.lines.map((l) => l.view)));
}
{
  // 原始 HTML（行内）：标签建 HtmlInline，非标签 `<` 不建。
  const r = parseMarkdown('a <span>x</span> b\n');
  check('spec68-html-inline', r.ok && r.blocks[0].lines[0].inlines.some((n) => n.type === 'HtmlInline' && n.raw === '<span>'), JSON.stringify(r.blocks));
  const r2 = parseMarkdown('a <3 b\n');
  check('spec68-not-a-tag', r2.ok && !r2.blocks[0].lines[0].inlines.some((n) => n.type === 'HtmlInline'), JSON.stringify(r2.blocks));
}

// view 列位不变量：非空白、非围栏行 view 长度恒等于源行长度（注释掩蔽等长
//   空白、跨度 raw 含首尾串）。跨行跨度闭合串在行首时仍须产出节点（raw 含闭合串）。
{
  const r = parseMarkdown('`open\n` tail\n');
  check('view-column-preserved-span-close-at-line-start', r.ok && r.lines[1].view === '` tail'
    && r.lines[1].inlines.some((n) => n.type === 'CodeSpan' && n.raw === '`'), JSON.stringify(r.lines[1]));
  const docs = ['a <!-- x --> b', 'text\n<!-- multi\nline\n--> end', '`a <!-- b` tail', 'pre <!-- mid --> post <!-- tail', 'x <!-- y\nz --> w'];
  let okAll = true;
  for (const doc of docs) {
    for (const lv of parseMarkdown(doc).lines) {
      if (lv.kind === 'blank' || lv.kind.startsWith('fence')) continue;
      if (lv.view.length !== lv.source.length) okAll = false;
    }
  }
  check('view-column-invariant-mixed', okAll);
}

// html_block 续行（CommonMark 吞并至空行，适配层只取首行建 HtmlBlock、续行按
//   正文块结构分类）：逐行分类走与 handleChild 同口径，禁止二次解析派生字符串。
{
  const types = (doc) => parseMarkdown(doc).blocks.map((b) => b.type);
  check('htmlblock-cont-heading', JSON.stringify(types('<div>\n## Files\n')) === JSON.stringify(['HtmlBlock', 'Heading']));
  check('htmlblock-cont-list', JSON.stringify(types('<div>\n- item\n')) === JSON.stringify(['HtmlBlock', 'Opaque']));
  check('htmlblock-cont-table', JSON.stringify(types('<div>\n| A | B |\n|---|---|\n| x | y |\n')) === JSON.stringify(['HtmlBlock', 'Table']));
  check('htmlblock-cont-quote', JSON.stringify(types('<div>\n> quote\n')) === JSON.stringify(['HtmlBlock', 'Opaque']));
  check('htmlblock-cont-fence', JSON.stringify(types('<div>\n```\ncode\n```\n')) === JSON.stringify(['HtmlBlock', 'FencedCode']));
  check('htmlblock-cont-paragraph-group', JSON.stringify(types('<div>\nline1\nline2\n')) === JSON.stringify(['HtmlBlock', 'Paragraph']));
  const r = parseMarkdown('<div>\nline1\nline2\n');
  check('htmlblock-cont-paragraph-lines', r.blocks[1].startLine === 2 && r.blocks[1].endLine === 3 && r.blocks[1].lines.length === 2);
}
// literal 哨兵碰撞按构造排除：文档本身含 __PG_LITERAL_1__ 字面行时哨兵前缀自动避让，
//   载荷行仍按 literal 钩子回填（不被误判为块结构）。
{
  const r = parseMarkdown('__PG_LITERAL_1__\n## Files\n', { literal: (line) => line.startsWith('__PG_LITERAL_') });
  check('literal-sentinel-no-collision', r.ok && r.lines[0].view === '__PG_LITERAL_1__' && r.lines[1].view === '## Files', JSON.stringify(r.lines.map((l) => l.view)));
}

console.log('markdown-parse-conformance failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
