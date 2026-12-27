// 计划 Files 表解析单一事实源：与 deriveRiskTierFromPlan 共用 markdown-parse.cjs
//   唯一解析器（parseMarkdown 一次解析）+ risk-tier-core 的封闭语法词表与路径规范化。
// 代码/文档分类（riskIsCodePath）与副作用声明正则（RISK_NO_SIDE_EFFECT_RE）同为 core 单源。
import { createRequire } from 'node:module';
import { FILES_HEADING_RE } from './governance-schema.mjs';

const require = createRequire(import.meta.url);
const createRiskCore = require('./risk-tier-core.cjs');
const MD_PARSE = require('./markdown-parse.cjs');
const RISK_CORE = createRiskCore({ routine: { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false } });
const { ACTION_RE, HEADER_CELL_RE, SEP_CELL_RE } = RISK_CORE.riskGrammar;

export const isCodePath = RISK_CORE.riskIsCodePath;
const RISK_NO_SIDE_EFFECT_RE = RISK_CORE.RISK_NO_SIDE_EFFECT_RE;
const RISK_FILES_LIKE_RE = RISK_CORE.RISK_FILES_LIKE_RE;

const ACTION_KIND = { Modify: 'modify', Create: 'create', Test: 'test', 修改: 'modify', 新增: 'create', 测试: 'test' };

// IR 行内节点文本化（与 core irCellText 同口径：HtmlComment 掩蔽不贡献文本）。
const cellTextOf = (cells) => cells.map((n) => (n.type === 'Text' ? n.value : n.type === 'CodeSpan' ? n.content : n.type === 'HtmlInline' ? n.raw : '')).join('');
const isNoFilePlaceholder = (cells) => cells.every((n) => n.type === 'Text') && /^(?:无|无工作区外副作用|n\/?a|none|-|—|不适用)$/i.test(cellTextOf(cells).trim());
// IR 声明行形态判定单源＝core irIsDeclarationRowShape（与 deriveRiskTierFromPlan 共用）。
const isDeclarationRowShape = RISK_CORE.irIsDeclarationRowShape;

export function parseFilesTables(text) {
  // D1 逐行 disposition：每行恰一条 { line, disposition, reason }——解析产物不允许存在
  //   第三类内容（既不采纳也不留痕）。disposition ∈ {adopted, skipped, unparsed}；
  //   reason 来自固定可枚举集合（见各分支注释）。
  const dispositions = [];
  const pushDisp = (line, disposition, reason) => dispositions.push(reason === undefined ? { line, disposition } : { line, disposition, reason });
  // 不可解析三信号单次判定（唯一解析器 errors，优先级 span > fence > comment）：
  //   任一命中 → 全部声明拒收、不得部分采集；理由映射 span/comment→body-unparsable、
  //   fence→unclosed-fence（与 deriveRiskTierFromPlan 同源组合）。
  const parsed = MD_PARSE.parseMarkdown(String(text || ''));
  const hasKind = (k) => parsed.errors.some((e) => e.kind === k);
  if (hasKind('unclosed-span')) {
    parsed.lines.forEach((lv) => pushDisp(lv.line, 'unparsed', 'body-unparsable'));
    return { entries: [], codeFiles: [], hasCode: true, unparsedActionRows: ['body-unparsable'], dispositions };
  }
  if (hasKind('unclosed-fence')) {
    parsed.lines.forEach((lv) => pushDisp(lv.line, 'unparsed', 'unclosed-fence'));
    return { entries: [], codeFiles: [], hasCode: true, unparsedActionRows: ['unclosed-fence'], dispositions };
  }
  if (hasKind('unclosed-comment')) {
    parsed.lines.forEach((lv) => pushDisp(lv.line, 'unparsed', 'body-unparsable'));
    return { entries: [], codeFiles: [], hasCode: true, unparsedActionRows: ['body-unparsable'], dispositions };
  }
  // 块级选择器（语义分类只认 blocks）：Files 区边界＝level 2 Heading 块（闭集），
  //   声明行切格＝Table 块行预切单元格；非 Table 段落行才回退逐行切格。
  const headingByLine = new Map();
  const tableCellsByLine = new Map();
  const tableSepLines = new Set();
  for (const b of parsed.blocks) {
    if (b.type === 'Heading' && b.level === 2) headingByLine.set(b.line, b);
    if (b.type === 'Table') {
      tableCellsByLine.set(b.header.line, b.header.cells);
      tableSepLines.add(b.separatorLine);
      for (const r of b.rows) tableCellsByLine.set(r.line, r.cells);
    }
  }
  const entries = [];
  const unparsedActionRows = [];
  let inFiles = false;
  let seenFilesRegion = false;
  let kind;
  for (const lv of parsed.lines) {
    const { inlines } = lv;
    const lineNo = lv.line;
    if (headingByLine.has(lineNo)) {
      // 区界判定由 Heading 块（level 2 闭集）给出，标题文本取源行原文测封闭正则。
      if (FILES_HEADING_RE.test(lv.source)) {
        inFiles = true;
        seenFilesRegion = true;
        pushDisp(lineNo, 'skipped', 'heading');
      } else {
        inFiles = false;
        if (RISK_FILES_LIKE_RE.test(lv.source)) {
          unparsedActionRows.push(lineNo);
          pushDisp(lineNo, 'unparsed', 'files-like-heading');
        } else {
          pushDisp(lineNo, 'skipped', 'heading');
        }
      }
      continue;
    }
    if (lv.kind === 'fence-open' || lv.kind === 'fence' || lv.kind === 'fence-close') {
      pushDisp(lineNo, 'skipped', 'fence');
      continue;
    }
    const visible = inlines.filter((n) => n.type === 'Text' || n.type === 'CodeSpan' || n.type === 'HtmlInline' || n.type === 'Unparsed');
    if (visible.length === 0) {
      // 区内纯空白行（非空源行）切格为空 → 未解析面（与旧词法器 TEXT 空白行口径一致）；
      //   真空行与注释掩蔽行留痕跳过。
      if (inFiles && lv.source !== '' && lv.source.trim() === '') {
        unparsedActionRows.push(lineNo);
        pushDisp(lineNo, 'unparsed', 'in-region-unparsed');
      } else {
        pushDisp(lineNo, 'skipped', inlines.some((n) => n.type === 'HtmlComment') ? 'comment' : 'blank');
      }
      continue;
    }
    if (!inFiles) {
      if (isDeclarationRowShape(inlines)) {
        const reason = seenFilesRegion ? 'after-files-region' : 'before-files-region';
        unparsedActionRows.push(lineNo);
        pushDisp(lineNo, 'unparsed', reason);
      } else {
        pushDisp(lineNo, 'skipped', 'outside-files-region');
      }
      continue;
    }
    if (visible.length === 1 && visible[0].type === 'Text'
      && RISK_NO_SIDE_EFFECT_RE.test(visible[0].value.trim())) { pushDisp(lineNo, 'skipped', 'side-effect-decl'); continue; }
    if (tableSepLines.has(lineNo)) { pushDisp(lineNo, 'skipped', 'separator'); continue; }
    const rawCells = tableCellsByLine.get(lineNo) || MD_PARSE.splitTableCells(inlines);
    if (rawCells.length === 0) { unparsedActionRows.push(lineNo); pushDisp(lineNo, 'unparsed', 'in-region-unparsed'); continue; }
    // 孤立分隔行（非 Table 块行）：仍按全格分隔符内容规则跳过。
    if (rawCells.every((c) => SEP_CELL_RE.test(cellTextOf(c).trim()))) { pushDisp(lineNo, 'skipped', 'separator'); continue; }
    const hasSpan = inlines.some((n) => n.type === 'CodeSpan');
    const hasUnparsed = inlines.some((n) => n.type === 'Unparsed');
    if (!hasSpan && !hasUnparsed
      && rawCells.every((c) => HEADER_CELL_RE.test(cellTextOf(c).trim()))) { pushDisp(lineNo, 'skipped', 'header'); continue; }
    const firstCellAction = ACTION_RE.test(cellTextOf(rawCells[0]).trim());
    if (rawCells.length === 2 && firstCellAction && !hasUnparsed) {
      const pathToks = rawCells[1];
      if (isNoFilePlaceholder(pathToks)) { pushDisp(lineNo, 'skipped', 'placeholder'); continue; }
      const spans = pathToks.filter((n) => n.type === 'CodeSpan');
      const nonWsText = pathToks.some((n) => n.type === 'Text' && n.value.trim() !== '');
      if (spans.length === 1 && !nonWsText) {
        const raw = spans[0].content;
        if (raw && !/\s/.test(raw) && !raw.includes('|')) {
          const p = RISK_CORE.riskNormalizePath(raw);
          if (p) {
            kind = ACTION_KIND[cellTextOf(rawCells[0]).trim()] || 'other';
            entries.push({ path: p, kind, code: isCodePath(p), line: lineNo });
            pushDisp(lineNo, 'adopted');
            continue;
          }
        }
      }
    }
    unparsedActionRows.push(lineNo);
    pushDisp(lineNo, 'unparsed', 'in-region-unparsed');
  }
  const codeFiles = [];
  const seen = new Set();
  for (const e of entries) {
    if (e.code && !seen.has(e.path)) { seen.add(e.path); codeFiles.push(e.path); }
  }
  return { entries, codeFiles, hasCode: codeFiles.length > 0 || unparsedActionRows.length > 0, unparsedActionRows, dispositions };
}
export function hasCodeChanges(text) { return parseFilesTables(text).hasCode; }
