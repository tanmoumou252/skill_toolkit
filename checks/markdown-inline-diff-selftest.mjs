// checks/markdown-inline-diff-selftest.mjs — 行内层差分模糊（差分登记制）。
// 行内层单源声明：逐行行内切分（CodeSpan/HtmlComment/HtmlInline/Unparsed、跨行跨度、
//   未闭合三错误）由适配层 scanSourceStates 状态机决定——CommonMark 行内节点无
//   sourcepos 且换行折叠，无法还原逐行归属，块结构由 CommonMark 决定、行内切分
//   由状态机决定（见 checks/markdown-ir.mjs 行内层单源声明）。
// 本套件把两者分叉变成可度量分叉：确定性随机单行片段，scanner 的 CodeSpan 内容序列
//   与 CommonMark `code` 节点 literal 序列逐项对账；分叉只允许出现在 DIFF_REGISTRY
//   登记表内（签名→理由），未登记分叉即红。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('./markdown-parse.cjs');
const commonmark = require('./vendor/commonmark-0.31.2.cjs');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

function cmCodeLiterals(text) {
  const ast = new commonmark.Parser().parse(text);
  const out = [];
  const walk = (n) => {
    if (n.type === 'code') out.push(n.literal);
    for (let ch = n.firstChild; ch; ch = ch.next) walk(ch);
  };
  walk(ast);
  return out;
}
function scannerSpans(parsed) {
  return parsed.lines.flatMap((l) => l.inlines.filter((n) => n.type === 'CodeSpan').map((n) => n.content));
}
// 前缀形状断言：a 是 b 的逐项前缀（fail-closed 截断分叉的双侧形状）。
const isPrefixOf = (a, b) => a.length <= b.length && JSON.stringify(a) === JSON.stringify(b.slice(0, a.length));

// 分叉登记表（签名 → 理由）：命中即按登记处理，未登记分叉判红。
const DIFF_REGISTRY = new Map([
  // scanner 首个未闭合串即判 unclosed-span（fail-closed 契约，语料钉死），整行 Unparsed；
  //   CommonMark 把未配对串降级为字面量后继续配对后续串（容错重配对）——登记为
  //   「未闭合错误在场」分叉：此时 scanner 不得采信任何跨度，CommonMark 的配对不采信。
  ['unclosed-span', 'scanner fail-closed 判未闭合跨度为 unclosed-span 错误并整行 Unparsed；CommonMark 降级字面量后重配对后续串'],
  // 跨行跨度：scanner 按行分段（逐行归属），CommonMark 折叠为单 code 节点（换行→空格）；
  //   以空格连接的段内容序列与 CommonMark literal 相等。
  ['cross-line-fold', 'scanner 逐行分段 vs CommonMark 折叠单节点；空格连接后内容相等'],
  // 行首 `<!--` / type 7 行首标签：CommonMark 块级吞并为 html_block（无行内节点）；
  //   scanner 行内层仍产 comment/html 节点。登记为块/行内归属分叉，非行内切分错误。
  //   接受须断言双侧形状：CM 零行内节点 + 文档行首为注释/标签 + scanner 无 code 节点。
  ['comment-block-vs-inline', '行首 <!--/type 7 标签 CommonMark 块级吞并为 html_block（无行内节点）；scanner 行内层仍产 comment/html 节点'],
  // 行首 `<!--` 吞并行内含代码跨度：CM 零行内节点，scanner 仍产 code 节点——
  //   与 comment-block-vs-inline 拆分登记（有 code 节点），禁止以吞并签名掩盖。
  ['comment-block-inline-code', '行首 <!-- 块级吞并行内含代码跨度：CM 零行内节点，scanner 仍产 code 节点'],
  // 未闭合注释：scanner 判 unclosed-comment 错误并掩蔽至行尾；CommonMark 无注释节点
  //   （降级为文本/html_block）。登记为 fail-closed 错误信号分叉。
  ['unclosed-comment', 'scanner fail-closed 判未闭合注释为 unclosed-comment 错误并产 HtmlComment 节点；CommonMark 无注释节点'],
  // GFM 表格：适配层续行分类器建 Table 块；CommonMark 核心无 GFM 表格扩展，
  //   孤立表格行落为 paragraph。登记为扩展能力分叉。
  ['gfm-table', '适配层建 GFM Table 块；CommonMark 核心无 GFM 表格扩展，落为 paragraph'],
  // setext：适配层降级为 Paragraph + Opaque(setext)（不提升为标题）；CommonMark
  //   建 heading 节点。登记为刻意降级分叉。
  ['setext-downgrade', '适配层 setext 降级为 Paragraph + Opaque(setext)；CommonMark 建 heading 节点'],
  // 缩进代码：适配层不建缩进代码块（段落文本）；CommonMark 建 code_block。
  ['indented-code', '适配层缩进行归段落文本；CommonMark 建 code_block（缩进代码块）'],
  // 容器内 lazy continuation：适配层按行拆 Opaque/Paragraph；CommonMark 把续行
  //   并入单个 list/block_quote 容器。登记为逐行分类分叉。
  ['opaque-grouping', '适配层逐行拆 Opaque/Paragraph；CommonMark 并入单个 list/block_quote 容器'],
  // html_block 吞并区：CommonMark 把续行并入单个 html_block；适配层只取首行
  //   建 HtmlBlock、余行按正文块结构复活（单源分类器）。登记为吞并复活分叉。
  ['html-block-continuation', 'CommonMark 吞并续行入单个 html_block；适配层只取首行建 HtmlBlock、余行按正文块结构复活'],
  // 孤立 setext 下划线：适配层按谓词建 Opaque(setext)；CommonMark 无前置段落行
  //   时下划线落为普通段落文本。登记为谓词单行判定分叉。
  ['lone-setext', '适配层孤立 setext 下划线建 Opaque(setext)；CommonMark 无前置段落时落为 paragraph 文本'],
]);

// —— 单行差分模糊：片段随机拼接，CodeSpan 序列必须逐项相等 ——
{
  let seed = 20261226;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const frags = ['`', '``', '```', '\\`', 'a', ' ', 'b', '<!--', '-->', '<b>', 'x|y', 'a b', '``a', 'a``', '  ', '\\'];
  let unclosedSeen = 0;
  let unregistered = 0;
  let registered = 0;
  for (let t = 0; t < 500; t += 1) {
    const n = 1 + Math.floor(rnd() * 6);
    const doc = Array.from({ length: n }, () => frags[Math.floor(rnd() * frags.length)]).join('');
    if (!doc.trim()) continue;
    const parsed = parseMarkdown(doc);
    const got = scannerSpans(parsed);
    const want = cmCodeLiterals(doc);
    const hasUnclosed = parsed.errors.some((e) => e.kind === 'unclosed-span');
    if (hasUnclosed) unclosedSeen += 1;
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      // 登记接受须绑定双侧形状签名：未闭合错误在场且 scanner 已整行 Unparsed（fail-closed
      //   形态），且 scanner 跨度序列为 CM 序列的前缀（未闭合串之前一致，CM 仅在
      //   未闭合串之后重配对出额外跨度）；仅有未闭合错误而无 Unparsed 或前缀不成立
      //   的分叉不豁免。
      const hasUnparsed = parsed.lines.some((l) => l.inlines.some((n) => n.type === 'Unparsed'));
      if (hasUnclosed && hasUnparsed && isPrefixOf(got, want) && DIFF_REGISTRY.has('unclosed-span')) { registered += 1; continue; }
      unregistered += 1;
      if (unregistered <= 5) console.log('DIFF-MISMATCH doc=' + JSON.stringify(doc) + ' scanner=' + JSON.stringify(got) + ' cm=' + JSON.stringify(want) + ' errors=' + JSON.stringify(parsed.errors.map((e) => e.kind)));
    }
  }
  console.log('INFO inline-diff-single-line-500 unregistered=' + unregistered + ' registered=' + registered + ' unclosedSeen=' + unclosedSeen);
  check('inline-diff-single-line-500', unregistered === 0, 'unregistered=' + unregistered + ' registered=' + registered);
  check('inline-diff-unclosed-span-registered', DIFF_REGISTRY.has('unclosed-span') && unclosedSeen > 0 && registered > 0, 'unclosedSeen=' + unclosedSeen + ' registered=' + registered);
}

// —— 跨行跨度：逐行段空格连接 == CommonMark 折叠 literal ——
{
  const cases = ['`a\nb`', '`a <!-- x\nstill span` tail', '``x\ny`` z', '`one\ntwo\nthree`'];
  let okAll = true;
  for (const c of cases) {
    const parsed = parseMarkdown(c);
    const joined = scannerSpans(parsed).join(' ');
    const want = cmCodeLiterals(c).join(' ');
    if (joined !== want) { okAll = false; console.log('CROSSLINE-DIFF doc=' + JSON.stringify(c) + ' scanner=' + JSON.stringify(joined) + ' cm=' + JSON.stringify(want)); }
  }
  check('inline-diff-cross-line-fold-registered', DIFF_REGISTRY.has('cross-line-fold') && okAll);
}

// —— 类型化行内节点差分：HtmlComment/HtmlInline/CodeSpan 序列对账 ——
//   scanner 的类型化行内节点序列（code/comment/html）与 CommonMark 的 code/html_inline
//   节点序列逐项对账；分叉只允许命中 comment-block-vs-inline（行首 <!-- 被块级吞并）
//   或 unclosed-comment（未闭合注释错误）登记签名。
function cmTypedNodes(text) {
  const ast = new commonmark.Parser().parse(text);
  const out = [];
  const walk = (n) => {
    if (n.type === 'code') out.push(['code', n.literal]);
    else if (n.type === 'html_inline') out.push([n.literal.startsWith('<!--') ? 'comment' : 'html', n.literal]);
    for (let ch = n.firstChild; ch; ch = ch.next) walk(ch);
  };
  walk(ast);
  return out;
}
function scannerTypedNodes(parsed) {
  const out = [];
  for (const l of parsed.lines) {
    for (const n of l.inlines) {
      if (n.type === 'CodeSpan') out.push(['code', n.content]);
      else if (n.type === 'HtmlComment') out.push(['comment', n.raw]);
      else if (n.type === 'HtmlInline') out.push(['html', n.raw]);
    }
  }
  return out;
}
{
  let seed = 20261227;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const frags = ['`', '``', '\\`', 'a', ' ', 'b', '<!--', '-->', '<b>', '</b>', '<br/>', 'x|y', 'a b', '  ', '\\', '<i>'];
  let unregistered = 0;
  let registered = 0;
  for (let t = 0; t < 400; t += 1) {
    const n = 1 + Math.floor(rnd() * 6);
    const doc = Array.from({ length: n }, () => frags[Math.floor(rnd() * frags.length)]).join('');
    if (!doc.trim()) continue;
    const parsed = parseMarkdown(doc);
    const got = scannerTypedNodes(parsed);
    const want = cmTypedNodes(doc);
    if (JSON.stringify(got) === JSON.stringify(want)) continue;
    const hasUnclosedComment = parsed.errors.some((e) => e.kind === 'unclosed-comment');
    const hasUnclosedSpan = parsed.errors.some((e) => e.kind === 'unclosed-span');
    const hasUnparsed = parsed.lines.some((l) => l.inlines.some((n) => n.type === 'Unparsed'));
    const isPrefix = isPrefixOf(got, want);
    // 双侧形状断言：未闭合注释分叉须 scanner 剔除注释节点后的序列为 CM 序列的
    //   前缀（未闭合注释处 scanner fail-closed 截断，CM 把未闭合 `<!--` 降级文本
    //   后继续产节点）；未闭合跨度分叉须 scanner 节点序列为 CM 序列的前缀且已
    //   整行 Unparsed；块级吞并分叉须 CM 零行内节点 + 文档行首为注释/标签独占行
    //   + scanner 无 code 节点（吞并内代码跨度另走 comment-block-inline-code）。
    //   信号在场但形状不符者一律判红。
    const commentPrefix = isPrefixOf(got.filter((n) => n[0] !== 'comment'), want);
    const cmSwallowed = want.length === 0 && (/^ {0,3}<!--/.test(doc) || /^ {0,3}<\/?[A-Za-z][^>\n]*>[ \t]*$/.test(doc));
    const startsComment = /^ {0,3}<!--/.test(doc);
    if (hasUnclosedComment && commentPrefix && DIFF_REGISTRY.has('unclosed-comment')) { registered += 1; continue; }
    if (hasUnclosedSpan && hasUnparsed && isPrefix && DIFF_REGISTRY.has('unclosed-span')) { registered += 1; continue; }
    if (cmSwallowed && got.every((n) => n[0] !== 'code') && DIFF_REGISTRY.has('comment-block-vs-inline')) { registered += 1; continue; }
    if (want.length === 0 && startsComment && got.some((n) => n[0] === 'code') && DIFF_REGISTRY.has('comment-block-inline-code')) { registered += 1; continue; }
    unregistered += 1;
    if (unregistered <= 5) console.log('TYPED-DIFF doc=' + JSON.stringify(doc) + ' scanner=' + JSON.stringify(got) + ' cm=' + JSON.stringify(want) + ' errors=' + JSON.stringify(parsed.errors.map((e) => e.kind)));
  }
  console.log('INFO inline-diff-typed-nodes-400 unregistered=' + unregistered + ' registered=' + registered);
  check('inline-diff-typed-nodes-400', unregistered === 0, 'unregistered=' + unregistered + ' registered=' + registered);
  check('inline-diff-typed-nodes-registered', DIFF_REGISTRY.has('comment-block-vs-inline') && DIFF_REGISTRY.has('comment-block-inline-code') && DIFF_REGISTRY.has('unclosed-comment') && registered > 0, 'registered=' + registered);
}

// —— 续行块分类差分：handleContinuationLines 逐行分类 vs CommonMark 块分类 ——
//   续行形态以 `<div>\n<shape>` 触发适配层续行分类；同形态独立解析取 CommonMark
//   块分类作 oracle；两者按粗签名（heading/fenced-code/paragraph/table/opaque:<kind>）
//   对账，分叉只允许命中 gfm-table / setext-downgrade 登记签名。
function adapterBlockSig(blocks) {
  return blocks.map((b) => b.type === 'Heading' ? 'heading'
    : b.type === 'FencedCode' ? 'fenced-code'
    : b.type === 'Table' ? 'table'
    : b.type === 'Paragraph' ? 'paragraph'
    : b.type === 'Opaque' ? 'opaque:' + b.kind
    : b.type === 'HtmlBlock' ? 'htmlblock'
    : b.type);
}
function cmBlockSig(text) {
  const ast = new commonmark.Parser().parse(text);
  const out = [];
  for (let ch = ast.firstChild; ch; ch = ch.next) {
    out.push(ch.type === 'heading' ? 'heading'
      : ch.type === 'code_block' ? 'fenced-code'
      : ch.type === 'paragraph' ? 'paragraph'
      : ch.type === 'list' ? 'opaque:list'
      : ch.type === 'block_quote' ? 'opaque:blockquote'
      : ch.type === 'thematic_break' ? 'opaque:thematic-break'
      : ch.type === 'html_block' ? 'htmlblock'
      : ch.type);
  }
  return out;
}
{
  const shapes = [
    ['atx', '## Files'],
    ['fence', '```js\ncode\n```'],
    ['list', '- item'],
    ['quote', '> q'],
    ['thematic', '---'],
    ['para', 'text'],
    ['para2', 'text\ntext2'],
    ['table', '| a | b |\n|---|---|\n| x | y |'],
    ['setext', 'Title\n==='],
    ['htmlstart', '<div>'],
  ];
  let okAll = true;
  for (const [name, shape] of shapes) {
    const parsed = parseMarkdown('<div>\n' + shape);
    const got = adapterBlockSig(parsed.blocks.slice(1));
    const want = cmBlockSig(shape);
    if (JSON.stringify(got) === JSON.stringify(want)) continue;
    const isTable = JSON.stringify(got) === JSON.stringify(['table']) && JSON.stringify(want) === JSON.stringify(['paragraph']);
    const isSetext = JSON.stringify(got) === JSON.stringify(['paragraph', 'opaque:setext']) && JSON.stringify(want) === JSON.stringify(['heading']);
    if ((isTable && DIFF_REGISTRY.has('gfm-table')) || (isSetext && DIFF_REGISTRY.has('setext-downgrade'))) continue;
    okAll = false;
    console.log('BLOCK-DIFF ' + name + ' adapter=' + JSON.stringify(got) + ' cm=' + JSON.stringify(want));
  }
  check('block-diff-continuation-registered', okAll && DIFF_REGISTRY.has('gfm-table') && DIFF_REGISTRY.has('setext-downgrade'));
}

// —— 续行块分类种子模糊：`<div>` 续行 vs 同形态独立解析的 CommonMark 块分类 ——
//   不变量：适配层续行块按行范围精化 CommonMark 块；粗签名分叉只允许命中登记
//   签名。html_block 吞并区递归：适配层块组首块须 HtmlBlock，余块按续行子文本
//   独立解析递归对账（登记签名 html-block-continuation）。
function adapterBlockRange(b) {
  if (b.type === 'FencedCode') return [b.openLine, b.closeLine || b.openLine];
  if (b.type === 'Table') return [b.startLine, b.rows.length ? b.rows[b.rows.length - 1].line : b.startLine];
  if (b.type === 'Paragraph') return [b.startLine, b.endLine];
  return [b.line, b.line];
}
function cmBlockRange(n) {
  return [n.sourcepos[0][0], n.sourcepos[1][0]];
}
function cmSigOf(n) {
  return n.type === 'heading' ? 'heading'
    : n.type === 'code_block' ? 'fenced-code'
    : n.type === 'paragraph' ? 'paragraph'
    : n.type === 'list' ? 'opaque:list'
    : n.type === 'block_quote' ? 'opaque:blockquote'
    : n.type === 'thematic_break' ? 'opaque:thematic-break'
    : n.type === 'html_block' ? 'htmlblock'
    : n.type;
}
function cmChildren(text) {
  const ast = new commonmark.Parser().parse(text);
  const out = [];
  for (let ch = ast.firstChild; ch; ch = ch.next) out.push(ch);
  return out;
}
// 返回 { unregistered: bool, registered: bool }；adapterBlocks 为相对行号范围的
//   适配层块（rel 已减去基线行偏移），cmBlocks 为对应 CommonMark 块。
function compareBlocks(adapterBlocks, rel, cmBlocks, contLines, depth) {
  let unregistered = false;
  let registered = false;
  const handled = new Set();
  // 第一遍：适配层块跨多个 CM 块——仅缩进代码并入段落（paragraph 跨 code_block+
  //   paragraph）可登记；其余跨块合并判未登记。
  for (let bi = 0; bi < adapterBlocks.length; bi += 1) {
    const [s, e] = rel[bi];
    const overlap = cmBlocks.filter((n) => { const [cs, ce] = cmBlockRange(n); return s <= ce && e >= cs; });
    if (overlap.length === 0) { unregistered = true; continue; }
    if (overlap.length > 1) {
      const aSig = adapterBlockSig([adapterBlocks[bi]])[0];
      if (aSig === 'paragraph' && overlap.every((n) => n.type === 'code_block' || n.type === 'paragraph') && overlap.some((n) => n.type === 'code_block') && DIFF_REGISTRY.has('indented-code')) {
        registered = true;
        handled.add(bi);
      } else unregistered = true;
    }
  }
  // 第二遍：按 CM 块分组比对（一个 CM 块内适配层块组形状须整体命中登记签名）。
  for (const n of cmBlocks) {
    const [cs, ce] = cmBlockRange(n);
    const groupIdx = adapterBlocks.map((b, bi) => bi).filter((bi) => !handled.has(bi) && rel[bi][0] >= cs && rel[bi][1] <= ce);
    const covered = groupIdx.length > 0 || adapterBlocks.some((b, bi) => handled.has(bi) && rel[bi][0] <= ce && rel[bi][1] >= cs);
    if (!covered) { unregistered = true; continue; }
    const group = groupIdx.map((bi) => adapterBlocks[bi]);
    const groupSigs = adapterBlockSig(group);
    const cmSig = cmSigOf(n);
    // 组为空＝仅被第一遍跨块处理（缩进代码并入段落）覆盖，类型比对已在第一遍登记。
    if (groupSigs.length === 0) continue;
    if (groupSigs.length === 1 && groupSigs[0] === cmSig) continue;
    if (cmSig === 'htmlblock' && depth < 4) {
      // html_block 吞并区：首块须 HtmlBlock，余块递归对账续行子文本独立解析。
      if (groupSigs[0] !== 'htmlblock') { unregistered = true; continue; }
      const subLines = contLines.slice(cs, ce); // 相对行 cs+1..ce（0 基 cs..ce-1）
      const subCm = cmChildren(subLines.join('\n'));
      const subRel = groupIdx.slice(1).map((bi) => [rel[bi][0] - cs, rel[bi][1] - cs]);
      const sub = compareBlocks(group.slice(1), subRel, subCm, subLines, depth + 1);
      if (sub.unregistered) unregistered = true;
      if (sub.registered || group.length > 1) registered = true;
      if (DIFF_REGISTRY.has('html-block-continuation') && !sub.unregistered) registered = true;
      continue;
    }
    const isTable = groupSigs.includes('table') && cmSig === 'paragraph' && DIFF_REGISTRY.has('gfm-table');
    // 分组谓词逐签名精确：setext 组只含段落/下划线块且以不下划线收尾（CM setext
    //   heading 可吞多行段落文本）；容器组按容器类型限成员集并要求至少一项同类
    //   opaque 成员。
    const isSetext = cmSig === 'heading' && groupSigs.length >= 2
      && groupSigs.every((s) => s === 'paragraph' || s === 'opaque:setext' || s === 'opaque:thematic-break')
      && (groupSigs[groupSigs.length - 1] === 'opaque:setext' || groupSigs[groupSigs.length - 1] === 'opaque:thematic-break')
      && DIFF_REGISTRY.has('setext-downgrade');
    const isLoneSetext = cmSig === 'paragraph' && groupSigs.length > 0 && groupSigs[0] === 'opaque:setext' && groupSigs.slice(1).every((s) => s === 'paragraph') && DIFF_REGISTRY.has('lone-setext');
    const isIndented = groupSigs.length === 1 && groupSigs[0] === 'paragraph' && cmSig === 'fenced-code' && DIFF_REGISTRY.has('indented-code');
    const isGrouping = cmSig === 'opaque:list'
      ? groupSigs.includes('opaque:list') && groupSigs.every((s) => s === 'opaque:list' || s === 'opaque:setext' || s === 'paragraph') && DIFF_REGISTRY.has('opaque-grouping')
      : cmSig === 'opaque:blockquote'
        ? groupSigs.includes('opaque:blockquote') && groupSigs.every((s) => s === 'opaque:blockquote' || s === 'opaque:setext' || s === 'paragraph') && DIFF_REGISTRY.has('opaque-grouping')
        : false;
    if (isTable || isSetext || isLoneSetext || isIndented || isGrouping) { registered = true; continue; }
    unregistered = true;
  }
  return { unregistered, registered };
}
{
  let seed = 20261228;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const frags = [
    '## Heading', 'text line', '    indented code', '- item', '  - nested item',
    '> quote', '---', 'Title', '===', '| a | b |', '|---|---|', '| x | y |',
    '| a \\| b | c |', '```', 'code', '<span>inline</span>', '<div>', '1. numbered',
    'lazy continuation', '***', 'para with `code`',
  ];
  let unregistered = 0;
  let registered = 0;
  let skipped = 0;
  for (let t = 0; t < 400; t += 1) {
    const n = 1 + Math.floor(rnd() * 5);
    const contLines = Array.from({ length: n }, () => frags[Math.floor(rnd() * frags.length)]);
    const cont = contLines.join('\n');
    const parsed = parseMarkdown('<div>\n' + cont);
    if (!parsed.ok || parsed.blocks.length === 0 || parsed.blocks[0].type !== 'HtmlBlock') { skipped += 1; continue; }
    const adapterBlocks = parsed.blocks.slice(1);
    const rel = adapterBlocks.map((b) => { const [s, e] = adapterBlockRange(b); return [s - 1, e - 1]; });
    const result = compareBlocks(adapterBlocks, rel, cmChildren(cont), contLines, 0);
    if (result.unregistered) {
      unregistered += 1;
      if (unregistered <= 5) console.log('BLOCK-FUZZ cont=' + JSON.stringify(cont) + ' adapter=' + JSON.stringify(adapterBlockSig(adapterBlocks)) + ' ranges=' + JSON.stringify(rel));
    }
    if (result.registered) registered += 1;
  }
  console.log('INFO block-diff-continuation-fuzz-400 unregistered=' + unregistered + ' registered=' + registered + ' skipped=' + skipped);
  check('block-diff-continuation-fuzz-400', unregistered === 0, 'unregistered=' + unregistered + ' registered=' + registered + ' skipped=' + skipped);
  // 有效样本下界：skipped（错误态/首块非 HtmlBlock）不得吞掉模糊主体，防止空转绿。
  check('block-diff-continuation-fuzz-coverage-floor', 400 - skipped >= 300, 'effective=' + (400 - skipped) + ' skipped=' + skipped);
  check('block-diff-continuation-fuzz-registered', DIFF_REGISTRY.has('indented-code') && DIFF_REGISTRY.has('opaque-grouping') && DIFF_REGISTRY.has('html-block-continuation') && registered > 0, 'registered=' + registered);
}

// —— 固定锚点：代码跨度内容规则（空格剥离）双向一致 ——
{
  const cases = [['` a `', 'a'], ['`  a  `', ' a '], ['` `', ' '], ['`` a ``', 'a']];
  let okAll = true;
  for (const [doc, want] of cases) {
    const got = scannerSpans(parseMarkdown(doc));
    if (JSON.stringify(got) !== JSON.stringify([want]) || JSON.stringify(cmCodeLiterals(doc)) !== JSON.stringify([want])) okAll = false;
  }
  check('inline-diff-section-6-3-space-strip', okAll);
}

console.log('markdown-inline-diff-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
