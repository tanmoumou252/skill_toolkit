// checks/markdown-parse-parity-selftest.mjs — 唯一解析器对账（影子对账的常驻形态）。
// 对 risk-tier-corpus 全量：独立 parseMarkdown 与 core IR 包装器（riskVisibleLines /
//   riskParseIssues）及生产消费面 parseFilesTables 在
//   ① 逐行可见视图（view）② 不可解析三信号（span/fence/comment）③ Files 声明集合
// 上逐项对账。差异只允许出现在 EXPECTED_DIFFS 登记表内（逐条理由），未登记差异即红。
// 另含确定性差分模糊（种子固定）：随机行集两路径对比，可见视图与三信号必须全等。
import { createRequire } from 'node:module';
import { RISK_CORPUS } from './risk-tier-corpus.mjs';
import { parseFilesTables } from './plan-files.mjs';

const require = createRequire(import.meta.url);
const createRiskCore = require('./risk-tier-core.cjs');
const { parseMarkdown, splitTableCells } = require('./markdown-parse.cjs');
const RISK_CORE = createRiskCore({ routine: { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false } });
const { ACTION_RE, HEADER_CELL_RE, SEP_CELL_RE } = RISK_CORE.riskGrammar;

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// —— 生产侧声明集合：parseFilesTables 采纳条目路径集 ——
function prodDecls(src) {
  return new Set(parseFilesTables(src).entries.map((e) => e.path));
}

// —— 新侧声明提取（IR lines + splitTableCells，行级选择器影子版）——
//   全拒收：存在任何结构化错误（unclosed-*）时不得部分采集，与 plan-files 同口径。
function newDecls(parsed) {
  if (!parsed.ok) return new Set();
  const out = new Set();
  let inFiles = false;
  for (const lv of parsed.lines) {
    if (lv.kind === 'fence-open' || lv.kind === 'fence' || lv.kind === 'fence-close') continue;
    if (/^## (?!#)/.test(lv.view)) { inFiles = RISK_CORE.RISK_FILES_HEADING_RE.test(lv.view); continue; }
    if (!inFiles || lv.kind !== 'prose') continue;
    if (lv.inlines.some((n) => n.type === 'Unparsed')) continue;
    const cells = splitTableCells(lv.inlines);
    if (!cells.length) continue;
    if (cells.every((c) => SEP_CELL_RE.test(cellTextOf(c).trim()))) continue;
    if (!lv.inlines.some((n) => n.type === 'CodeSpan') && cells.every((c) => HEADER_CELL_RE.test(cellTextOf(c).trim()))) continue;
    if (cells.length !== 2 || !ACTION_RE.test(cellTextOf(cells[0]).trim())) continue;
    const pathCell = cells[1];
    if (pathCell.every((n) => n.type === 'Text') && /^(?:无|无工作区外副作用|n\/?a|none|-|—|不适用)$/i.test(cellTextOf(pathCell).trim())) continue;
    const spans = pathCell.filter((n) => n.type === 'CodeSpan');
    if (spans.length !== 1 || pathCell.some((n) => n.type === 'Text' && n.value.trim() !== '')) continue;
    const raw = spans[0].content;
    if (!raw || /\s/.test(raw) || raw.includes('|')) continue;
    const p = RISK_CORE.riskNormalizePath(raw);
    if (p) out.add(p);
  }
  return out;
}
function cellTextOf(cells) {
  return cells.map((n) => (n.type === 'Text' ? n.value : n.type === 'CodeSpan' ? n.content : '')).join('');
}

const EXPECTED_DIFFS = new Map(); // fixture 名 -> 理由（当前应为空集；新增必须带理由）

for (const fx of RISK_CORPUS) {
  const coreViews = RISK_CORE.riskVisibleLines(fx.plan);
  const parsed = parseMarkdown(fx.plan);
  const newViews = parsed.lines.map((l) => l.view);
  const viewSame = JSON.stringify(coreViews) === JSON.stringify(newViews);
  const issues = RISK_CORE.riskParseIssues(fx.plan);
  const newIssues = {
    span: parsed.errors.some((e) => e.kind === 'unclosed-span'),
    fence: parsed.errors.some((e) => e.kind === 'unclosed-fence'),
    comment: parsed.errors.some((e) => e.kind === 'unclosed-comment'),
  };
  const issuesSame = JSON.stringify(issues) === JSON.stringify(newIssues);
  const declSame = JSON.stringify([...prodDecls(fx.plan)].sort()) === JSON.stringify([...newDecls(parsed)].sort());
  const registered = EXPECTED_DIFFS.has(fx.name);
  if (registered) {
    check('parity-registered-diff:' + fx.name, !viewSame || !issuesSame || !declSame, '登记差异未复现（应删除登记）');
  } else {
    check('parity-visible:' + fx.name, viewSame, viewSame ? '' : JSON.stringify({ core: coreViews, new: newViews }));
    check('parity-issues:' + fx.name, issuesSame, 'core=' + JSON.stringify(issues) + ' new=' + JSON.stringify(newIssues));
    check('parity-decls:' + fx.name, declSame, 'prod=' + JSON.stringify([...prodDecls(fx.plan)]) + ' new=' + JSON.stringify([...newDecls(parsed)]));
  }
}

// —— 确定性差分模糊：种子 RNG 生成行集，visible + 三信号必须全等 ——
{
  let seed = 20261225;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const frags = ['| Modify | `docs/a.md` |', '## Files', '```', '~~~', '<!-- note -->', 'text `code` more',
    '`open span', 'close` here', '<!-- open', '--> close', '', '| --- | --- |', 'plain text',
    '- item', '> quote', '## Other', 'RISK_BASIS=1|否|否|否|否', '无工作区外副作用', '``double``', '`tick`'];
  let mismatches = 0;
  for (let t = 0; t < 300; t += 1) {
    const n = 1 + Math.floor(rnd() * 8);
    const doc = Array.from({ length: n }, () => frags[Math.floor(rnd() * frags.length)]).join('\n');
    const coreViews = RISK_CORE.riskVisibleLines(doc);
    const parsed = parseMarkdown(doc);
    const newViews = parsed.lines.map((l) => l.view);
    const issues = RISK_CORE.riskParseIssues(doc);
    const newIssues = {
      span: parsed.errors.some((e) => e.kind === 'unclosed-span'),
      fence: parsed.errors.some((e) => e.kind === 'unclosed-fence'),
      comment: parsed.errors.some((e) => e.kind === 'unclosed-comment'),
    };
    if (JSON.stringify(coreViews) !== JSON.stringify(newViews) || JSON.stringify(issues) !== JSON.stringify(newIssues)) {
      mismatches += 1;
      if (mismatches <= 3) console.log('FUZZ-MISMATCH doc=' + JSON.stringify(doc) + '\n  coreViews=' + JSON.stringify(coreViews) + '\n  newViews=' + JSON.stringify(newViews) + '\n  coreIssues=' + JSON.stringify(issues) + ' newIssues=' + JSON.stringify(newIssues));
    }
  }
  check('fuzz-300-visible-issues-parity', mismatches === 0, 'mismatches=' + mismatches);
}

console.log('markdown-parse-parity-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
