// RISK-TIER-CORE:BEGIN
module.exports = function createRiskCore(deps) {
const RISK_ROUTINE = deps.routine || { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false };
// 唯一解析器注入（dev：checks/markdown-parse.cjs；MCP：生成器把同源解析器正文
//   拼接进风险块并以 mdParse 注入）。deriveRiskTierFromPlan 只消费 IR。
// 未注入时 dev 侧回退同目录 require（MCP 拼接区由生成器注入 mdParse，短路不触发回退）。
const MD_PARSE = deps.mdParse || (() => { try { return require('./markdown-parse.cjs'); } catch { return null; } })();
// IR 行内节点文本化（Text 取 value、CodeSpan 取 content、HtmlInline 取 raw；
//   HtmlComment 掩蔽不贡献文本，与旧 MASK token 过滤同义）。
const irCellText = (cells) => cells.map((n) => (n.type === 'Text' ? n.value : n.type === 'CodeSpan' ? n.content : n.type === 'HtmlInline' ? n.raw : '')).join('');
// IR 声明行形态判定（D2，riskIsDeclarationRowShape 的 IR 版，derive 区外扫描消费）。
function irIsDeclarationRowShape(inlines) {
  const cells = MD_PARSE.splitTableCells(inlines);
  if (cells.length < 2) return false;
  if (!ACTION_RE.test(irCellText(cells[0]).trim())) return false;
  return cells[1].some((n) => n.type === 'CodeSpan' && (n.content || '').trim() !== '');
}
// IR 占位符判定（纯 Text 闭集，与旧 isNoFilePlaceholder 同规则）。
const irIsNoFilePlaceholder = (cells) => cells.every((n) => n.type === 'Text') && /^(?:无|无工作区外副作用|n\/?a|none|-|—|不适用)$/i.test(irCellText(cells).trim());
const RISK_DOC_EXT_RE = /\.(?:md|txt|rst|adoc)$/i;
// 无扩展名纯文档名豁免集（约定俗成的文档文件，不按逻辑目标对待）；其余无扩展名目标
//   （bin/foo、Makefile、Dockerfile 等）属逻辑目标，按代码对待。
const RISK_PURE_DOC_BASENAMES = new Set(['readme', 'license', 'licence', 'changelog', 'notice', 'authors', 'contributing', 'copying', 'history', 'todo', 'news']);
// 副作用声明短语（唯一正则）：Files 节内结构行豁免与围栏外独立整行声明判定共用；
//   调用点分别以 trim 后/原始行测试（缩进示例不算豁免的语义由调用方形态承载）。
const RISK_NO_SIDE_EFFECT_RE = /^(?:无工作区外副作用|无外部副作用|无副作用|no external side effect)$/i;
const RISK_BASIS_LINE_RE = /^RISK_BASIS=(\d+)\|(是|否)\|(是|否)\|(是|否)\|(是|否)$/;
// 执法/安全面路径启发（与 checks/governance-schema.mjs RISK_ENFORCEMENT_RE 同式；parity 对账锁同源）。
// 单一字面量＝完整检测面：显式清单（执法实现文件）与目录规则（checks/ 下非 .md 脚本）并列，
// 读一处正则即见全部执法判定面；调用点禁止行内第二条件（parity 断言 enforcement-single-surface-coverage 钉死）。
const RISK_ENFORCEMENT_RE = /(?:^|\/)(?:(?:mcp\/plan-governor\.js|mcp\/webui\.js|checks\/build-agents\.mjs|checks\/governance-schema\.mjs|checks\/selftest\.mjs|checks\/invariants\.mjs|checks\/registry\.mjs)|checks\/(?!.*\.md$).*\.(?:mjs|cjs|js))$/;
const RISK_FILES_HEADING_RE = /^## (?:\d+(?:\.\d+)*\.?[ \t]*)?Files(?:[ \t]*(?:清单|声明))?(?![\w\u4e00-\u9fff-])/;
//「疑似 Files 节标题」识别（fail-closed）：含 files/file list/文件 字样但不合 RISK_FILES_HEADING_RE
//   闭集的 `## ` 标题——此类标题会让 inFiles 恒 false，静默失活 plan-files 的终验门（hasCode=false）
//   与档位推导（no-files→GOVERNED 却不会激活交付门）。命中即判未解析→GOVERNED，未枚举标题写法
//   最坏表现为过严而非静默放行。dev↔mcp 字面一致由 parity 断言钉死。
const RISK_FILES_LIKE_RE = /^## .*(?:files?|file\s*list|文件)/i;
// 围栏规则原语（riskFencePairs 共用的唯一围栏规则源——围栏识别规则只此一处）：
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
// 围栏行判定：反引号围栏 info 含反引号的行既不开启也不闭合（CommonMark 行内代码语义）。
function riskFenceLineMatch(line) {
  const fm = FENCE_RE.exec(line);
  if (!fm) return null;
  if (fm[2][0] === '`' && fm[3].includes('`')) return null;
  return { ch: fm[2][0], len: fm[2].length, info: fm[3] };
}
// 闭合三条件：同字符、长度不短于开启围栏、标记后仅空白。
function riskFenceCloses(state, m) {
  return m.ch === state.ch && m.len >= state.len && m.info.trim() === '';
}
// 未闭合掩蔽判定单源（IR 结构化错误，注释感知）：只读唯一解析器的 errors——
//   unclosed-fence ⇒ 存在未闭合围栏（注释内围栏标记不开启，D16/D17b 语义不变）；
//   unclosed-comment ⇒ 未闭合 HTML 注释吞没文末。零新围栏/注释规则。
//   注释盲的 riskFencePairs 仅供报告级未闭合围栏闸（更严方向），不得用于 Files 解析。
function riskUnclosedMask(text) {
  if (!MD_PARSE) throw new Error('risk-core-mdParse-missing');
  const parsed = MD_PARSE.parseMarkdown(String(text || ''));
  const fenceErr = parsed.errors.find((e) => e.kind === 'unclosed-fence');
  return { fence: !!fenceErr, fenceOpenLine: fenceErr ? fenceErr.line : 0, comment: parsed.errors.some((e) => e.kind === 'unclosed-comment') };
}
// A2 正文不可解析判定单源：消费方一律委托本函数做 fail-closed 默认拒收。
//   本函数只判未闭合跨度（unclosed-span）；未闭合围栏 / 未闭合注释由 riskUnclosedMask
//   单源判定，仅 parseFilesTables / deriveRiskTierFromPlan 消费（计划面全拒收）。
//   不并入本函数：execution-trace 等消费方的文本里 `<!--` 可能是 JSON 载荷数据，
//   全局并入会把合法载荷误判为未闭合注释而整批拒收（visible-text 契约）。
function riskBodyUnparsable(text) {
  if (!MD_PARSE) throw new Error('risk-core-mdParse-missing');
  return MD_PARSE.parseMarkdown(String(text || '')).errors.some((e) => e.kind === 'unclosed-span');
}
// 不可解析三信号的组合单源（计划面全拒收消费方共用）：三信号同源于唯一解析器的
//   errors 闭集（unclosed-span / unclosed-fence / unclosed-comment）。仅判信号、不定策略：
//   execution-trace 等载荷上下文仍只消费 riskBodyUnparsable 单信号（`<!--` 可能为数据）。
function riskParseIssues(text) {
  if (!MD_PARSE) throw new Error('risk-core-mdParse-missing');
  const kinds = new Set(MD_PARSE.parseMarkdown(String(text || '')).errors.map((e) => e.kind));
  return { span: kinds.has('unclosed-span'), fence: kinds.has('unclosed-fence'), comment: kinds.has('unclosed-comment') };
}
// 注释盲围栏配对（与原 invariants.scanFences 契约同型）：围栏状态由唯一解析器的
//   commentBlind 策略产出（注释内围栏标记照常开启/关闭），配对参数（字符/长度/info）
//   仍取 riskFenceLineMatch 单源。供未闭合围栏闸等「注释盲＝更严」契约消费——
//   注释内嵌未闭合围栏仍由本函数报出（不被注释放宽）；不得用于 Files 解析。
function riskFencePairs(text) {
  if (!MD_PARSE) throw new Error('risk-core-mdParse-missing');
  const parsed = MD_PARSE.parseMarkdown(String(text || ''), { commentBlind: true });
  const pairs = [];
  let open = null;
  for (const lv of parsed.lines) {
    if (lv.kind === 'fence-open') {
      const m = riskFenceLineMatch(lv.source);
      if (m && !open) open = { ch: m.ch, len: m.len, info: m.info.trim(), openLine: lv.line };
    } else if (lv.kind === 'fence-close' && open) {
      // IR 给候选闭合行，闭合确认仍走 riskFenceCloses 规则单源（防 IR/规则漂移）。
      const m = riskFenceLineMatch(lv.source);
      if (m && riskFenceCloses(open, m)) {
        pairs.push({ ...open, closeLine: lv.line });
        open = null;
      }
    }
  }
  return { pairs, unclosed: open ? [open.openLine] : [] };
}
// 注释掩蔽视图（围栏行保留原文）：HTML 注释 span→等长空白（未闭合掩到行尾并跨行持续），围栏行
// 与围栏内容原样保留（围栏内注释语法惰性）。供声明块配对、.md 目标注释掩蔽等「注释不可见」契约。
function riskMaskComments(text) {
  if (!MD_PARSE) throw new Error('risk-core-mdParse-missing');
  return MD_PARSE.parseMarkdown(String(text || '')).lines
    .map((lv) => (lv.kind === 'fence-open' || lv.kind === 'fence' || lv.kind === 'fence-close' ? lv.source : lv.view))
    .join('\n');
}
// 可见文本视图（单源）：围栏行→空行、HTML 注释 span→等长空白，保留行结构与列位。
//   供「必需项在场 / 计数锚 / 裁决 / 回执候选 / 覆盖集」等在场判定委托；禁止类规则维持原始
//   文本或注释盲面（更严方向）。与 deriveRiskTierFromPlan / plan-files / final-review-contract
//   stripFences 同源消费唯一解析器的行视图，实现「哪些文本对闸可见」唯一事实源。
function riskVisibleLines(text, literal = null) {
  if (!MD_PARSE) throw new Error('risk-core-mdParse-missing');
  // 有载荷回调时经唯一解析器的 literal 选项（状态机钩子先于围栏/注释判定）。
  return MD_PARSE.parseMarkdown(String(text || ''), literal ? { literal } : undefined).lines.map((lv) => lv.view);
}
function riskVisibleText(text) {
  return riskVisibleLines(text).join('\n');
}
// 路径规范化单源（IR 选择器封闭声明路径判定与 reportSemEnforcementHint 共用，防双口径漂移）：
//   反斜杠归一 + 全部 `.` 与空段消解 + 内部 `..` 段词法消解（段栈）。`..` 消解越出根（负深度）
//   ＝不可解析，返回 null（调用方判未解析→GOVERNED）；消解为空（如 `a/..`）同判不可解析。
//   所有路径统一经段栈消解，保证 `mcp/./plan-governor.js`、`mcp//plan-governor.js` 与规范路径
//   `mcp/plan-governor.js` 得到同一文件集与同一档位（等价路径不产生不同审查要求）。
function riskNormalizePath(raw) {
  // 绝对/盘符形态（前导 / 或 \、盘符 X:）不可解析：无工作区上下文不猜根，返回 null
  //   （调用方判未解析 → GOVERNED / unparsedActionRows，fail-closed）。
  if (/^(?:[\\/]|[A-Za-z]:)/.test(String(raw))) return null;
  const p = String(raw).replace(/\\/g, '/').trim();
  if (!p) return '';
  const stack = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  const resolved = stack.join('/');
  return resolved === '' ? null : resolved;
}
// 代码/文档分类唯一判定（单源）：反斜杠归一→末段最后一个点取扩展名（首点不算扩展名，
//   与 path.extname 语义对齐）；无扩展名走纯文档名豁免集（README/LICENSE 等按文档，
//   Makefile/bin/foo 等逻辑目标按代码）；有扩展名按文档扩展名白名单取反。
//   plan-files.mjs 重导出本函数消费、零本地定义；档位推导 codeOrConfig 位同源消费——
//   口径分叉由 parity 结构断言（唯一定义/零本地定义/字面量对账）与 P5 等价域钉死。
function riskIsCodePath(p) {
  const normalized = String(p).replace(/\\/g, '/');
  const seg = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dot = seg.lastIndexOf('.');
  if (dot <= 0) return !RISK_PURE_DOC_BASENAMES.has(seg.toLowerCase());
  return !RISK_DOC_EXT_RE.test(seg.slice(dot).toLowerCase());
}
// 封闭语法词表单源（工厂作用域，deriveRiskTierFromPlan 与 plan-files.mjs 共用同一实例；
//   第二份内联即第二真相源——由 parity 结构断言钉住 core 内唯一定义、plan-files 零本地定义）。
//   切格单源＝唯一解析器 splitTableCells（IR 行内节点切格），声明行形态单源＝
//   irIsDeclarationRowShape（见工厂头部）。
const ACTION_RE = /^(?:Modify|Create|Test|修改|新增|测试)$/i;
const HEADER_CELL_RE = /^(?:动作|文件|文件路径|路径|Action|File|Path)$/i;
const SEP_CELL_RE = /^:?-+:?$/;
function riskDeriveBasis(input) {
  const yes = (v) => (v ? '是' : '否');
  const files = Number.isInteger(input && input.files) && input.files >= 0 ? input.files : -1;
  if (files < 0) throw new Error('deriveRiskBasis.files 必须为非负整数');
  const r = RISK_ROUTINE;
  if (input.files > r.maxFiles) return 'RISK_BASIS=' + files + '|是|否|否|' + yes(input.crossModule);
  return 'RISK_BASIS=' + files + '|' + yes(input.codeOrConfig) + '|' + yes(input.enforcementOrSecurity) + '|' + yes(input.externalSideEffect) + '|' + yes(input.crossModule);
}
function riskParseBasis(line) {
  const m = typeof line === 'string' ? RISK_BASIS_LINE_RE.exec(line) : null;
  if (!m) return { valid: false, files: 0, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false };
  return { valid: true, files: Number(m[1]), codeOrConfig: m[2] === '是', enforcementOrSecurity: m[3] === '是', externalSideEffect: m[4] === '是', crossModule: m[5] === '是' };
}
function riskClassify(basis, schema) {
  const b = basis || riskParseBasis('');
  if (!b.valid || (arguments.length > 1 && !schema)) return { tier: 'GOVERNED', mismatch: true };
  const r = RISK_ROUTINE;
  const ok = b.files <= r.maxFiles && b.codeOrConfig === r.codeOrConfig
    && b.enforcementOrSecurity === r.enforcementOrSecurity
    && b.externalSideEffect === r.externalSideEffect
    && b.crossModule === r.crossModule;
  return ok ? { tier: 'ROUTINE', mismatch: false } : { tier: 'GOVERNED', mismatch: false };
}
// runMode 派生（单源：deps.runModes.tierMap，由 schema 注入；缺参/未命中一律 fail-closed 返回 full）。
function riskRunMode(tier) {
  const map = deps && deps.runModes && deps.runModes.tierMap;
  if (!map || typeof tier !== 'string' || !Object.prototype.hasOwnProperty.call(map, tier)) return 'full';
  const mode = map[tier];
  return mode === 'fast' || mode === 'full' ? mode : 'full';
}
// 声明↔推导按位比对单源（正常路径与解析异常分支共用）：文件数或档位不同才算 mismatch；
//   files>maxFiles 时布尔位为保守推导，如实声明的其它布尔位不应触发全等误拒。
//   declared 为 null（缺省声明）不判冲突；声明形态非法时按 GOVERNED 档比对。
function riskMismatchAgainst(declared, basis, derivedTier) {
  if (declared === null) return false;
  const declaredParts = declared.split('|');
  const derivedParts = String(basis).replace(/^RISK_BASIS=/, '').split('|');
  const declaredRisk = riskParseBasis('RISK_BASIS=' + declared);
  const declaredTier = declaredRisk && declaredRisk.valid ? riskClassify(declaredRisk).tier : 'GOVERNED';
  return Number(declaredParts[0]) !== Number(derivedParts[0]) || declaredTier !== derivedTier;
}
// 主入口：从计划全文确定性推导档位（fail-closed；与 checks/governance-schema.mjs
//   deriveRiskBasisFromPlan 同规则，一致性由 dev 侧 risk-tier-parity-selftest 常驻对账）。
// 返回 { declared, basis, tier, mismatch, reasons }：declared=计划头声明（缺省 null）；
//   basis=Files 表推导基线；tier=ROUTINE|GOVERNED（缺参/冲突/无文件/解析失败一律 GOVERNED）；
//   mismatch=声明与推导冲突（true 即 RISK_TIER_MISMATCH，档位只升不降）。
function deriveRiskTierFromPlan(planText) {
  if (!MD_PARSE || typeof MD_PARSE.parseMarkdown !== 'function') throw new Error('risk-core-mdParse-missing');
  const src = String(planText || '');
  // 唯一解析：全文只解析一次，全部判定消费 IR（parsed.lines 逐行投影 + errors 三信号）。
  const parsed = MD_PARSE.parseMarkdown(src);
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
  const declarationLines = parsed.lines.map((l) => l.view);
  const issues = {
    span: parsed.errors.some((e) => e.kind === 'unclosed-span'),
    fence: parsed.errors.some((e) => e.kind === 'unclosed-fence'),
    comment: parsed.errors.some((e) => e.kind === 'unclosed-comment'),
  };
  const unparsable = issues.span || issues.comment;
  if (unparsable || issues.fence) {
    const basis = 'RISK_BASIS=0|是|否|是|否';
    let declared = null;
    for (const { view } of parsed.lines) {
      const rm = view.trim().match(/^RISK_BASIS[ \t]*=(\d+\|(?:是|否)\|(?:是|否)\|(?:是|否)\|(?:是|否))\s*$/);
      if (rm) declared = rm[1];
    }
    const reasons = ['no-files-resolved', 'files-action-cell-unparsed'];
    if (unparsable) reasons.push('body-unparsable');
    if (issues.fence) reasons.push('unclosed-fence=1');
    return { declared, basis, tier: 'GOVERNED', mismatch: riskMismatchAgainst(declared, basis, 'GOVERNED'), reasons, runMode: riskRunMode('GOVERNED') };
  }
  let declared = null;
  let explicitInvalid = false;
  let inFiles = false;
  const fileSet = new Set();
  let actionCellUnparsed = false;
  let outsideRegionDecls = 0;
  for (const lv of parsed.lines) {
    const { view, inlines } = lv;
    if (headingByLine.has(lv.line)) {
      // 区界判定由 Heading 块（level 2 闭集）给出，标题文本取源行原文测封闭正则。
      if (RISK_FILES_HEADING_RE.test(lv.source)) inFiles = true;
      else { inFiles = false; if (RISK_FILES_LIKE_RE.test(lv.source)) actionCellUnparsed = true; }
      continue;
    }
    if (/^RISK_BASIS[ \t]*=/.test(view.trim())) {
      const rm = view.trim().match(/^RISK_BASIS[ \t]*=(\d+\|(?:是|否)\|(?:是|否)\|(?:是|否)\|(?:是|否))\s*$/);
      if (rm) declared = rm[1];
      else explicitInvalid = true;
    }
    if (lv.kind === 'fence-open' || lv.kind === 'fence' || lv.kind === 'fence-close') continue;
    const visible = inlines.filter((n) => n.type === 'Text' || n.type === 'CodeSpan' || n.type === 'HtmlInline' || n.type === 'Unparsed');
    if (!inFiles) {
      // 区外扫描（D3）：Files 区结束（或未开始）后继续扫——声明行形态行不得静默丢弃，
      //   计数留痕并 fail-closed（同级于 files-action-cell-unparsed）。围栏/注释掩蔽行
      //   无可见节点不命中（掩蔽语义不变）；普通表格行/散文首格不合 ACTION_RE 不命中。
      if (visible.length > 0 && irIsDeclarationRowShape(inlines)) outsideRegionDecls += 1;
      continue;
    }
    if (visible.length === 0) continue;
    if (visible.some((n) => n.type === 'Unparsed')) { actionCellUnparsed = true; continue; }
    if (visible.length === 1 && visible[0].type === 'Text'
      && RISK_NO_SIDE_EFFECT_RE.test(visible[0].value.trim())) continue;
    if (tableSepLines.has(lv.line)) continue;
    const rawCells = tableCellsByLine.get(lv.line) || MD_PARSE.splitTableCells(inlines);
    if (rawCells.length === 0) { actionCellUnparsed = true; continue; }
    // 孤立分隔行（非 Table 块行）：仍按全格分隔符内容规则跳过。
    if (rawCells.every((c) => SEP_CELL_RE.test(irCellText(c).trim()))) continue;
    // 表头行＝全格封闭表头词集（动作/文件/路径/Action/File/Path）且无 CodeSpan；裸 ACTION 词行不是
    //   表头行——落入下方声明判定判未解析（fail-closed 升档，非静默接受）。
    if (!inlines.some((n) => n.type === 'CodeSpan')
      && rawCells.every((c) => HEADER_CELL_RE.test(irCellText(c).trim()))) continue;
    if (rawCells.length !== 2 || !ACTION_RE.test(irCellText(rawCells[0]).trim())) { actionCellUnparsed = true; continue; }
    const pathCell = rawCells[1];
    if (irIsNoFilePlaceholder(pathCell)) continue;
    const spans = pathCell.filter((n) => n.type === 'CodeSpan');
    const nonWsText = pathCell.some((n) => n.type === 'Text' && n.value.trim() !== '');
    if (spans.length !== 1 || nonWsText) { actionCellUnparsed = true; continue; }
    const raw = spans[0].content;
    if (!raw || /\s/.test(raw) || raw.includes('|')) { actionCellUnparsed = true; continue; }
    const normalized = riskNormalizePath(raw);
    if (normalized === null) { actionCellUnparsed = true; continue; }
    fileSet.add(normalized);
  }
  const files = [...fileSet];
  const topDirs = new Set();
  let codeOrConfig = false, enforcementOrSecurity = false, externalSideEffect = false, crossModule = false;
  for (const f of files) {
    const parts = f.split('/');
    if (parts.length > 1) topDirs.add(parts[0]);
    if (riskIsCodePath(f)) codeOrConfig = true;
    if (RISK_ENFORCEMENT_RE.test(f)) enforcementOrSecurity = true;
    if (/(?:external|外部|副作用|side.?effect|网络|network|安装|install)/i.test(f)) externalSideEffect = true;
  }
  if (files.length > RISK_ROUTINE.maxFiles) codeOrConfig = true;
  const businessDirs = [...topDirs].filter((d) => /^(?:mcp|checks|spec|skills|kilocode|codebuddy|zcode|openchamber)$/.test(d));
  if (businessDirs.length > 1 || topDirs.size > 2) crossModule = true;
  else if (businessDirs.length === 1 && files.some((f) => /^(?:mcp|checks|spec)\//.test(f))) crossModule = true;
  // externalSideEffect 缺失 ⇒ GOVERNED（按是处理，不放行缺字段）；仅从围栏外、HTML 注释外
  //   的行首零缩进独立整行逐字声明判定（缩进示例/注释内/长句内嵌均不算豁免）。
  if (!declarationLines.some((l) => RISK_NO_SIDE_EFFECT_RE.test(l))) externalSideEffect = true;
  if (files.length === 0 || explicitInvalid || actionCellUnparsed || outsideRegionDecls > 0) {
    const reasons = [];
    if (files.length === 0) reasons.push('no-files-resolved');
    if (explicitInvalid) reasons.push('risk-basis-explicit-invalid');
    if (actionCellUnparsed) reasons.push('files-action-cell-unparsed');
    if (outsideRegionDecls > 0) reasons.push('declarations-out-of-files-region=' + outsideRegionDecls);
    // 解析异常分支保留已解析事实（已有文件时以保守位派生真实文件数的 basis），tier 恒 GOVERNED；
    //   mismatch 不硬置 false——声明在场且与保守 basis 按位冲突（文件数或档位不同）时标
    //   RISK_TIER_MISMATCH（档位只升不降的安全侧不变，仅补标记位）。
    if (files.length > 0) {
      const basis = riskDeriveBasis({ files: files.length, codeOrConfig: true, enforcementOrSecurity: true, externalSideEffect: true, crossModule });
      return {
        declared,
        basis,
        tier: 'GOVERNED',
        mismatch: riskMismatchAgainst(declared, basis, 'GOVERNED'),
        reasons,
        runMode: riskRunMode('GOVERNED'),
      };
    }
    const basis = 'RISK_BASIS=0|是|否|是|否';
    return { declared, basis, tier: 'GOVERNED', mismatch: riskMismatchAgainst(declared, basis, 'GOVERNED'), reasons, runMode: riskRunMode('GOVERNED') };
  }
  const basis = riskDeriveBasis({ files: files.length, codeOrConfig, enforcementOrSecurity, externalSideEffect, crossModule });
  const cls = riskClassify(riskParseBasis(basis));
  const mismatch = riskMismatchAgainst(declared, basis, cls.tier);
  return { declared, basis, tier: mismatch ? 'GOVERNED' : cls.tier, mismatch, reasons: [], runMode: riskRunMode(mismatch ? 'GOVERNED' : cls.tier) };
}
return { deriveRiskTierFromPlan, riskRunMode, irIsDeclarationRowShape, deriveRiskBasis: riskDeriveBasis, parseRiskBasis: riskParseBasis, classifyRisk: riskClassify, riskFencePairs, riskUnclosedMask, riskParseIssues, riskMaskComments, riskVisibleText, riskVisibleLines, riskBodyUnparsable, riskIsCodePath, riskNormalizePath, riskFenceLineMatch, riskFenceCloses, riskGrammar: { ACTION_RE, HEADER_CELL_RE, SEP_CELL_RE }, RISK_ROUTINE, RISK_DOC_EXT_RE, RISK_PURE_DOC_BASENAMES, RISK_NO_SIDE_EFFECT_RE, RISK_BASIS_LINE_RE, RISK_ENFORCEMENT_RE, RISK_FILES_HEADING_RE, RISK_FILES_LIKE_RE };
};
// RISK-TIER-CORE:END
