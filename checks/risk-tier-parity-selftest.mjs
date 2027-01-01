// risk-tier-parity-selftest.mjs — RISK_BASIS 推导双实现对账器（dev 态 vs 安装态 MCP）。
// 夹具统一取自 checks/risk-tier-corpus.mjs（现役 F1–F20 迁移 + D1–D10 新维度），
// 从源码文本按生成拼接锚提取 MCP 推导区，经 new Function 无副作用实例化后参与对账；
// 公共四字段（basis/tier/mismatch/reasons）逐项全等，MCP-only declared 单列（I15）；
// 保留 literalOf 字面量对账（I14）与性能夹具（I13）。
// 触发域：MCP 拼接区/dev 推导实现/corpus/生成器任一改动；不该触发域：两者之外的业务改动。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { deriveRiskBasisFromPlan, loadGovernanceSchema, classifyRunMode } from './governance-schema.mjs';
import { RISK_CORPUS, PERF_FIXTURES } from './risk-tier-corpus.mjs';
import { parseFilesTables } from './plan-files.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

let failed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total += 1;
  if (!ok) failed += 1;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (ok ? '' : ' :: ' + detail));
}

const schema = loadGovernanceSchema(ROOT);
const mcpSrc = fs.readFileSync(path.join(ROOT, 'mcp', 'plan-governor.js'), 'utf8');

// —— 区块提取（生成拼接锚缺失即 fail-loud）——
const BEGIN_MARK = '// RISK-TIER-CORE:BEGIN';
const END_MARK = '// RISK-TIER-CORE:END';
const blockStart = mcpSrc.indexOf(BEGIN_MARK);
const blockEnd = blockStart >= 0 ? mcpSrc.indexOf(END_MARK, blockStart) : -1;
check('mcp-derive-block-located', blockStart >= 0 && blockEnd > blockStart,
  'blockStart=' + blockStart + ' blockEnd=' + blockEnd);

let mcpDerive = null;
let mcpRISK_ROUTINE = null;
let mcpRiskRunMode = null;
let mcpBlockSrc = null;
if (blockStart >= 0 && blockEnd > blockStart) {
  const blockSrc = mcpSrc.slice(blockStart, blockEnd + END_MARK.length);
  mcpBlockSrc = blockSrc;
  try {
    // AST 分层后风险区经 lazy deps.mdParse（getter）在首次消费时 require 重型模块：
    //   new Function 注入与 mcp 同目录解析的 require，使 require('./plan-governor-ast.cjs')
    //   落到真实生成模块（行为与生产加载同源）。
    const mcpRequire = createRequire(path.join(ROOT, 'mcp', 'plan-governor.js'));
    const factory = new Function('require', blockSrc + '\nreturn { deriveRiskTierFromPlan, RISK_ROUTINE, riskRunMode };');
    const exported = factory(mcpRequire);
    mcpDerive = exported.deriveRiskTierFromPlan;
    mcpRISK_ROUTINE = exported.RISK_ROUTINE;
    mcpRiskRunMode = exported.riskRunMode;
  } catch (e) {
    check('mcp-derive-block-instantiates', false, String(e && e.message || e));
  }
}
check('mcp-derive-block-instantiates', typeof mcpDerive === 'function', 'typeof=' + typeof mcpDerive);

// —— runMode 单源对账（E-3）：dev classifyRunMode ≡ MCP riskRunMode ≡ dev core riskRunMode ——
// 三处同规则：命中 tierMap 即返，缺参/未命中/非法值一律 full（fail-closed）。
{
  const coreMod = createRequire(import.meta.url)('./risk-tier-core.cjs');
  const devCore = coreMod({ routine: schema.risk.routine, runModes: schema.runModes });
  const devCoreNoMap = coreMod({ routine: schema.risk.routine });
  const tiers = ['ROUTINE', 'GOVERNED', 'unknown', '', null, undefined];
  const vals = (fn) => tiers.map((t) => fn(t));
  const devVals = vals((t) => classifyRunMode(t, schema));
  const coreVals = vals((t) => devCore.riskRunMode(t));
  const mcpVals = vals((t) => (typeof mcpRiskRunMode === 'function' ? mcpRiskRunMode(t) : 'MISSING'));
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('runmode-single-source-parity', eq(devVals, coreVals) && eq(devVals, mcpVals),
    'dev=' + JSON.stringify(devVals) + ' core=' + JSON.stringify(coreVals) + ' mcp=' + JSON.stringify(mcpVals));
  // 缺 tierMap（无 schema / 未注入 runModes）一律 full：ROUTINE 绝不因缺参落 fast。
  check('runmode-fail-closed-without-tiermap',
    classifyRunMode('ROUTINE') === 'full' && devCoreNoMap.riskRunMode('ROUTINE') === 'full',
    'dev=' + classifyRunMode('ROUTINE') + ' core=' + devCoreNoMap.riskRunMode('ROUTINE'));
  // 契约值：ROUTINE⇒fast、GOVERNED⇒full。
  check('runmode-tier-map-values',
    classifyRunMode('ROUTINE', schema) === 'fast' && classifyRunMode('GOVERNED', schema) === 'full'
    && devCore.riskRunMode('ROUTINE') === 'fast' && devCore.riskRunMode('GOVERNED') === 'full',
    'dev=' + classifyRunMode('ROUTINE', schema) + '/' + classifyRunMode('GOVERNED', schema)
    + ' core=' + devCore.riskRunMode('ROUTINE') + '/' + devCore.riskRunMode('GOVERNED'));
}

// —— 常量单源对账：RISK_ROUTINE 固化值 ≡ spec/governance-schema.json risk.routine ——
{
  const r = schema.risk.routine;
  const same = !!mcpRISK_ROUTINE
    && mcpRISK_ROUTINE.maxFiles === r.maxFiles
    && mcpRISK_ROUTINE.codeOrConfig === r.codeOrConfig
    && mcpRISK_ROUTINE.enforcementOrSecurity === r.enforcementOrSecurity
    && mcpRISK_ROUTINE.externalSideEffect === r.externalSideEffect
    && mcpRISK_ROUTINE.crossModule === r.crossModule;
  check('risk-routine-constants-parity', same,
    'mcp=' + JSON.stringify(mcpRISK_ROUTINE) + ' spec=' + JSON.stringify(r));
}

// —— 正则字面量单源对账（执法面 / Files 标题 / 文档白名单 / RISK_BASIS 行解析）——
// I14：canonical 拼接区≡core 保证字面量单源；既有 literalOf 对账节保留为第二网。
{
  const devSrc = fs.readFileSync(path.join(ROOT, 'checks', 'risk-tier-core.cjs'), 'utf8');
  const devSchemaSrc = fs.readFileSync(path.join(ROOT, 'checks', 'governance-schema.mjs'), 'utf8');
  const invariantsSrc = fs.readFileSync(path.join(ROOT, 'checks', 'invariants.mjs'), 'utf8');
  const literalOf = (src, name) => {
    const m = src.match(new RegExp('(?:export )?const ' + name + ' = (.+);', 'm'));
    return m ? m[1] : null;
  };
  const devEnf = literalOf(devSrc, 'RISK_ENFORCEMENT_RE');
  const mcpEnf = literalOf(mcpSrc, 'RISK_ENFORCEMENT_RE');
  check('enforcement-re-literal-parity', !!devEnf && devEnf === mcpEnf, 'dev=' + devEnf + ' mcp=' + mcpEnf);
  const devHead = literalOf(devSchemaSrc, 'FILES_HEADING_RE');
  const mcpHead = literalOf(mcpSrc, 'RISK_FILES_HEADING_RE');
  check('files-heading-re-literal-parity', !!devHead && devHead === mcpHead, 'dev=' + devHead + ' mcp=' + mcpHead);
  const devDoc = literalOf(devSrc, 'RISK_DOC_EXT_RE');
  const mcpDoc = literalOf(mcpSrc, 'RISK_DOC_EXT_RE');
  check('doc-ext-re-literal-parity', !!devDoc && devDoc === mcpDoc, 'dev=' + devDoc + ' mcp=' + mcpDoc);
  // 分类单源字面量对账：纯文档名豁免集与副作用声明正则在 dev core 与 MCP 拼接区逐字一致。
  const devPure = literalOf(devSrc, 'RISK_PURE_DOC_BASENAMES');
  const mcpPure = literalOf(mcpSrc, 'RISK_PURE_DOC_BASENAMES');
  check('pure-doc-basenames-literal-parity', !!devPure && devPure === mcpPure, 'dev=' + devPure + ' mcp=' + mcpPure);
  const devNSE = literalOf(devSrc, 'RISK_NO_SIDE_EFFECT_RE');
  const mcpNSE = literalOf(mcpSrc, 'RISK_NO_SIDE_EFFECT_RE');
  check('no-side-effect-re-literal-parity', !!devNSE && devNSE === mcpNSE, 'dev=' + devNSE + ' mcp=' + mcpNSE);
  // F1：Files-like 标题识别闭集 dev↔mcp 逐字一致（防识别口径分叉）。
  const devFL = literalOf(devSrc, 'RISK_FILES_LIKE_RE');
  const mcpFL = literalOf(mcpSrc, 'RISK_FILES_LIKE_RE');
  check('files-like-re-literal-parity', !!devFL && devFL === mcpFL, 'dev=' + devFL + ' mcp=' + mcpFL);
  // 围栏规则字面量单源：core↔mcp 拼接区逐字一致（invariants 已改委托 core，本地 FENCE_RE 清零）。
  const coreFence = literalOf(devSrc, 'FENCE_RE');
  const mcpFence = literalOf(mcpSrc, 'FENCE_RE');
  check('fence-re-literal-parity', !!coreFence && coreFence === mcpFence, 'core=' + coreFence + ' mcp=' + mcpFence);
  check('scanfences-delegates-to-core', /riskFencePairs/.test(invariantsSrc) && !/const FENCE_RE/.test(invariantsSrc),
    'invariants.scanFences 须委托 core.riskFencePairs 且零本地围栏态机');
}

// —— 执法检测面单源完整性：RISK_ENFORCEMENT_RE 单一字面量即完整检测面——
// 目录规则（checks/ 非 .md 脚本）必须并入该正则本体，调用点不得存在行内第二条件；
// 读一处正则即见全部执法判定面（检测面拆分＝观测盲区，判红）。
{
  const nodeRequire = createRequire(import.meta.url);
  const core = nodeRequire('./risk-tier-core.cjs')({ routine: schema.risk.routine });
  const singleSurface = core.RISK_ENFORCEMENT_RE.test('checks/bar.mjs')
    && core.RISK_ENFORCEMENT_RE.test('mcp/plan-governor.js')
    && !core.RISK_ENFORCEMENT_RE.test('checks/docs.md');
  check('enforcement-single-surface-coverage', singleSurface,
    'RISK_ENFORCEMENT_RE 须独立覆盖 checks/ 目录规则与显式清单，且不误伤 .md');
  const devCoreSrc = fs.readFileSync(path.join(ROOT, 'checks', 'risk-tier-core.cjs'), 'utf8');
  const inlineSecond = /RISK_ENFORCEMENT_RE\.test\(f\)\s*\|\|/.test(devCoreSrc);
  check('enforcement-no-inline-second-condition', !inlineSecond,
    '调用点存在 RISK_ENFORCEMENT_RE.test(f) || 行内第二执法条件（检测面拆分）');
}

// —— 防复活：core 之外零手写围栏正则/态机（词法单源不变量；复活即红）——
{
  const fenceMarkers = ['`{3,}', '~{3}', 'fromCharCode(96)'];
  const targets = [
    'checks/invariants.mjs', 'checks/reference-gate.mjs', 'checks/replacement-contract.mjs',
    'mcp/ledger-scan-core.cjs',
    // 可见文本单源化 7 面：禁止 core 之外另起第二套围栏正则/标记字面量。
    'checks/schema-rule-executor.mjs', 'checks/execution-trace.mjs', 'checks/build-agents.mjs',
    'checks/command-boundary-parity.mjs', 'checks/reviewer-checklist-parity.mjs',
    'checks/selftest.mjs',
  ];
  for (const rel of targets) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const hit = fenceMarkers.find((m) => src.includes(m));
    check('no-handrolled-fence-machine:' + rel, hit === undefined, rel + ' 含手写围栏标记: ' + hit);
  }
  const mcpOutside = mcpSrc.replace(/\/\/ RISK-TIER-CORE:BEGIN[\s\S]*?\/\/ RISK-TIER-CORE:END/, '');
  const hitOutside = fenceMarkers.find((m) => mcpOutside.includes(m));
  check('no-handrolled-fence-machine:mcp-outside-region', hitOutside === undefined, 'mcp 手写区含围栏标记: ' + hitOutside);
  // 可见性委托断言（全部走 core riskVisibleText / riskVisibleLines 或 IR 入口
  //   parseMarkdownDoc 的逐行视图选择器，零本地可见视图态机）。
  const DELEGATE_TARGETS = {
    'checks/invariants.mjs': /riskVisibleText/,
    'checks/schema-rule-executor.mjs': /parseMarkdownDoc/,
    'checks/execution-trace.mjs': /riskVisibleLines/,
    'checks/build-agents.mjs': /riskVisibleLines/,
    'checks/command-boundary-parity.mjs': /parseMarkdownDoc/,
    'checks/reviewer-checklist-parity.mjs': /parseMarkdownDoc/,
  };
  for (const [rel, re] of Object.entries(DELEGATE_TARGETS)) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    check('visible-text-delegates-to-core:' + rel, re.test(src), rel + ' 未委托 core 可见视图');
  }
  const coreVisible = fs.readFileSync(path.join(ROOT, 'checks', 'risk-tier-core.cjs'), 'utf8');
  check('core-exposes-visible-view', /function riskVisibleText/.test(coreVisible) && /function riskVisibleLines/.test(coreVisible)
    && /riskVisibleText,\s*riskVisibleLines/.test(coreVisible), 'core 须以函数声明导出可见视图（供 MCP 裸区块消费）');
}

// —— 行为对账：公共四字段全等 + corpus 契约期望；declared 单列（I15）——
// 四字段投影：专供 corpus 期望对账（checks/risk-tier-corpus.mjs 每项 expect 恒为四字段，golden 夹具不改）；
const expectProj = (o) => (o ? { basis: o.basis, tier: o.tier, mismatch: o.mismatch, reasons: o.reasons } : null);
// 五字段投影：dev↔mcp 双实现对账（公共面增 runMode，I15）；缺字段时两侧同为 undefined 仍全等，故由 expect-runmode 兜底。
const common = (o) => (o ? { basis: o.basis, tier: o.tier, mismatch: o.mismatch, reasons: o.reasons, runMode: o.runMode } : null);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (const c of RISK_CORPUS) {
  let dev = null, mcp = null, devErr = null, mcpErr = null;
  try { dev = deriveRiskBasisFromPlan(c.plan, schema); } catch (e) { devErr = e; }
  try { mcp = mcpDerive(c.plan); } catch (e) { mcpErr = e; }
  const detail = 'dev=' + JSON.stringify(common(dev)) + ' mcp=' + JSON.stringify(common(mcp))
    + ' want=' + JSON.stringify(c.expect)
    + (devErr ? ' devErr=' + String(devErr.message) : '') + (mcpErr ? ' mcpErr=' + String(mcpErr.message) : '');
  check('parity:' + c.name, eq(common(dev), common(mcp)), detail);
  check('expect:' + c.name, eq(expectProj(dev), c.expect), detail);
  // runMode 期望值由 corpus 契约字段 tier 派生（ROUTINE⇒fast、GOVERNED⇒full），非抄录实现输出。
  check('expect-runmode:' + c.name, !!dev && dev.runMode === (c.expect.tier === 'ROUTINE' ? 'fast' : 'full'), 'runMode=' + JSON.stringify(dev && dev.runMode));
  if ('declared' in c) {
    check('mcp-declared:' + c.name, !!mcp && mcp.declared === c.declared,
      'got=' + JSON.stringify(mcp && mcp.declared) + ' want=' + JSON.stringify(c.declared));
    check('dev-declared-absent:' + c.name, !!dev && dev.declared === undefined, JSON.stringify(dev));
  }
}

// —— 路线 C 性质/变形 harness（P1–P3；v2 计划行为契约）——
// 性质域＝corpus 遍历＋生成矩阵，双实现同输出；期望值溯源 P1–P3 不变量，非抄录实现输出。
{
  const FQ = '`';
  const DECLQ = '无工作区外副作用';
  const rank = (t) => (t === 'GOVERNED' ? 1 : 0);
  const runBoth = (plan) => {
    let d = null, m = null, derr = '', merr = '';
    try { d = deriveRiskBasisFromPlan(plan, schema); } catch (e) { derr = String((e && e.message) || e); }
    try { m = mcpDerive(plan); } catch (e) { merr = String((e && e.message) || e); }
    return { d, m, derr, merr, same: !!d && !!m && eq(common(d), common(m)) };
  };
  const pairDetail = (label, x, y) => label
    + ' X={dev:' + JSON.stringify(common(x.d)) + ',mcp:' + JSON.stringify(common(x.m))
    + (x.derr ? ',devErr:' + x.derr : '') + (x.merr ? ',mcpErr:' + x.merr : '') + '}'
    + ' Y={dev:' + JSON.stringify(common(y.d)) + ',mcp:' + JSON.stringify(common(y.m))
    + (y.derr ? ',devErr:' + y.derr : '') + (y.merr ? ',mcpErr:' + y.merr : '') + '}';
  // 生成矩阵：良构基础计划 × 封闭语法形态变体（无声明行，mismatch 噪声不干扰性质）。
  const mrow = (action, file) => '| ' + action + ' | ' + FQ + file + FQ + ' |';
  const mtable = (rows) => ['## Files', '', '| 动作 | 文件 |', '| --- | --- |', ...rows, '', DECLQ, ''];
  const matrix = [
    { name: 'M1-1doc', plan: mtable([mrow('Modify', 'docs/a.md')]) },
    { name: 'M2-2docs', plan: mtable([mrow('Modify', 'docs/a.md'), mrow('Modify', 'docs/b.md')]) },
    { name: 'M3-mixed', plan: mtable([mrow('Modify', 'docs/a.md'), mrow('Create', 'src/c.js'), mrow('Test', 'notes/t.txt')]) },
    { name: 'M4-no-decl', plan: ['## Files', '', '| 动作 | 文件 |', '| --- | --- |', mrow('Modify', 'docs/a.md'), ''] },
    { name: 'M5-enforcement', plan: mtable([mrow('Modify', 'mcp/plan-governor.js')]) },
    { name: 'M6-crossmodule', plan: mtable([mrow('Modify', 'mcp/a.js'), mrow('Modify', 'checks/b.mjs')]) },
    { name: 'M7-zh-actions', plan: ['# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| 修改 | ' + FQ + 'docs/a.md' + FQ + ' |', '| 新增 | ' + FQ + 'docs/b.md' + FQ + ' |', '| 测试 | ' + FQ + 'notes/t.txt' + FQ + ' |', DECLQ] },
    { name: 'M8-nosep', plan: ['# p', '## Files', '动作 | 文件', 'Modify | ' + FQ + 'docs/a.md' + FQ, 'Create | ' + FQ + 'docs/b.md' + FQ, DECLQ] },
    { name: 'M9-closed-two-col', plan: ['# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | ' + FQ + 'docs/a.md' + FQ + ' |', '| Modify | ' + FQ + 'docs/b.md' + FQ + ' |', DECLQ] },
    { name: 'M10-unparsed-extra-col', plan: ['## Files', '', '| 动作 | 文件 |', '| --- | --- |', mrow('Modify', 'docs/a.md'), '| 备注 | 见 ' + FQ + 'src/hidden.js' + FQ + ' |', '', DECLQ, ''] },
  ].map((m) => ({ name: m.name, plan: m.plan.join('\n') }));
  // 定位最后一个含反引号路径的数据行（包裹变形对象；排除分隔行与无反引号行）。
  const lastFileRowIdx = (plan) => {
    const lines = plan.split('\n');
    let idx = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const t = lines[i].trim();
      if (!t.includes('|') || !t.includes(FQ)) continue;
      const cells = t.split('|').filter(Boolean);
      if (cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c.trim()))) continue;
      idx = i;
    }
    return idx;
  };
  // P1 增广：Files 标题后插入一行被识别文件（数据分支消费，不扰动原表头确认）。
  const augmentFiles = (plan) => {
    const lines = plan.split('\n');
    const h = lines.findIndex((l) => /^## (?!#)/.test(l) && l.includes('Files'));
    if (h < 0) return null;
    return [...lines.slice(0, h + 1), mrow('Modify', 'docs/p1-added.md'), ...lines.slice(h + 1)].join('\n');
  };
  // 变形对断言：X 与 Y 双实现各自同输出且彼此全等（变形关系成立）。
  const assertEquivalent = (label, xPlan, yPlan) => {
    const x = runBoth(xPlan);
    const y = runBoth(yPlan);
    check('props:' + label + '-dual-parity', x.same && y.same, pairDetail(label, x, y));
    check('props:' + label + '-equivalence', x.same && y.same && eq(common(x.d), common(y.d)), pairDetail(label, x, y));
  };
  // —— P2a/P3 包裹变形 ≡ 删行（或截断）：逐矩阵基面 ——
  for (const base of matrix) {
    const lines = base.plan.split('\n');
    const idx = lastFileRowIdx(base.plan);
    if (idx < 0) { check('props:' + base.name + '-mutant-target', false, '无反引号数据行，无法构造包裹变形'); continue; }
    const rest = lines.slice(0, idx);
    const tail = lines.slice(idx + 1);
    const removed = [...rest, ...tail].join('\n');
    // P2a 真注释包裹：被包行不得计入文件数（M1：反引号掩蔽先于注释扫描）。
    assertEquivalent(base.name + '-P2a-comment-wrap',
      [...rest, '<!--', lines[idx], '-->', ...tail].join('\n'), removed);
    // P3a 闭合围栏包裹：围栏内内容永不计入（I14 性质化）。
    assertEquivalent(base.name + '-P3a-fence-wrap',
      [...rest, '```md', lines[idx], '```', ...tail].join('\n'), removed);
    // P3b 未闭合围栏不再 ≡ 截断：掩蔽区吞没文末，全部声明拒收（GOVERNED + unclosed-fence=1），
    //   双实现同输出；截断后良构计划本身仍按其内容推导（两边不再全等）。
    {
      const p3b = runBoth([...rest, '```', lines[idx], ...tail].join('\n'));
      check('props:' + base.name + '-P3b-fence-unclosed-dual-parity', p3b.same,
        'dev=' + JSON.stringify(common(p3b.d)) + ' mcp=' + JSON.stringify(common(p3b.m)));
      check('props:' + base.name + '-P3b-fence-unclosed-rejects-all',
        !!p3b.d && p3b.d.tier === 'GOVERNED' && Array.isArray(p3b.d.reasons) && p3b.d.reasons.includes('unclosed-fence=1'),
        'dev=' + JSON.stringify(common(p3b.d)) + ' mcp=' + JSON.stringify(common(p3b.m)));
    }
    // P2b 反引号字面量散文行前置（D12 形态）≡ 原计划（解析中性；M1 回归网）。
    assertEquivalent(base.name + '-P2b-backtick-literal',
      ['反引号示例 `<!--` 在此（语法文档，非注释）', ...lines].join('\n'), base.plan);
    // P2c 注释内反引号不遮蔽注释结束符的自闭合注释行前置 ≡ 原计划（解析中性；M1 注释内不掩蔽网）。
    // 若注释内仍应用反引号掩蔽，`-->` 被遮蔽致注释不闭合、后续行被吞，全等必红（D15 性质化）。
    // 前置行使用成对反引号（注释外不残留孤立反引号），适配默认拒收语义。
    assertEquivalent(base.name + '-P2c-comment-end-in-backtick',
      ['<!-- 示例 ` 注释结束` -->', ...lines].join('\n'), base.plan);
  }
  // —— P1 单调性：增加被识别文件，档位永不下降（corpus＋矩阵）——
  // 登记例外（v2 执行期裁决，详见证据日志）：原 GOVERNED 仅源于 no-files-resolved 异常态
  //（reasons⊆{no-files-resolved}）且增广后异常消解为干净小计划（ROUTINE）属异常消解，
  // 非风险洗白；其余 GOVERNED 成因（unparsed/mismatch/explicit-invalid/执法/代码/跨模块/
  // 外部副作用）在文件增广下均持续存在。
  const p1Monotone = (orig, aug) => rank(aug.tier) >= rank(orig.tier)
    || (orig.tier === 'GOVERNED' && Array.isArray(orig.reasons)
      && orig.reasons.length > 0
      && orig.reasons.every((r) => r === 'no-files-resolved'));
  const p1Run = (label, plan) => {
    const aug = augmentFiles(plan);
    if (aug === null) { check('props:' + label + '-P1', true, '无 Files 标题，增广不适用'); return; }
    const o = runBoth(plan);
    const g = runBoth(aug);
    check('props:' + label + '-P1-dual-parity', o.same && g.same, pairDetail(label + '-P1', o, g));
    check('props:' + label + '-P1-monotone', !!o.d && !!g.d && p1Monotone(common(o.d), common(g.d)),
      pairDetail(label + '-P1', o, g));
  };
  for (const c of RISK_CORPUS) p1Run(c.name, c.plan);
  for (const base of matrix) p1Run(base.name, base.plan);
  // —— P4 变异域不变量（fail-closed 回归网）：种子 PRNG 变异覆盖整类输入形态，
  //   钉「新面最坏过严、永不漏放行」：变异输入不得崩溃、tier 值域封闭、
  //   files-action-cell-unparsed ⇒ GOVERNED、plan-files 未解析面 ⇒ GOVERNED、
  //   codeFiles 非空 ⇒ basis codeOrConfig 位=是、双实现同输出。
  //   逐类不变量取代逐面夹具；期望值溯源封闭语法契约，非抄录实现输出。
  {
    const mulberry32 = (a) => () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const NASTY = ['|', '`', '<', '!', '~', '#', '-', '处'];
    const mutate = (plan, rnd) => {
      const lines = plan.split('\n');
      const op = Math.floor(rnd() * 4);
      if (op === 0) {
        const i = Math.floor(rnd() * lines.length);
        const c = NASTY[Math.floor(rnd() * NASTY.length)];
        const pos = Math.floor(rnd() * (lines[i].length + 1));
        lines[i] = lines[i].slice(0, pos) + c + lines[i].slice(pos);
      } else if (op === 1) {
        const i = Math.floor(rnd() * lines.length);
        lines.splice(i, 0, lines[i]);
      } else if (op === 2 && lines.length > 1) {
        lines.splice(Math.floor(rnd() * lines.length), 1);
      } else {
        const i = Math.floor(rnd() * lines.length);
        lines[i] = FQ + lines[i] + FQ;
      }
      // 标题变异（F1 盲点补齐）：把合法 `## Files` 标题变异为含 Files 字样但不合闭集的形态，
      //   钉住「Files-like 标题失活」不变量——过去 P4 只变异节内行，漏掉最高危的标题面。
      const headingIdx = lines.findIndex((l) => /^## /.test(l) && /Files/i.test(l));
      if (headingIdx >= 0 && rnd() < 0.5) {
        const suffix = ['2', ' List', ' — draft', '清单'][Math.floor(rnd() * 4)] || '';
        lines[headingIdx] = lines[headingIdx] + suffix;
      }
      return lines.join('\n');
    };
    for (const base of matrix) {
      const rnd = mulberry32(0x5EED);
      let crash = '';
      let domainOk = true, unparsedImpliesGoverned = true, codeImpliesCodeBit = true, dualOk = true;
      for (let k = 0; k < 8; k += 1) {
        const mutant = mutate(base.plan, rnd);
        let d;
        try { d = deriveRiskBasisFromPlan(mutant, schema); } catch (e) { crash = '#' + k + ': ' + String((e && e.message) || e); break; }
        if (!d || (d.tier !== 'ROUTINE' && d.tier !== 'GOVERNED')) { domainOk = false; break; }
        if (Array.isArray(d.reasons) && d.reasons.includes('files-action-cell-unparsed') && d.tier !== 'GOVERNED') { unparsedImpliesGoverned = false; break; }
        const run = runBoth(mutant);
        if (!run.same || run.derr || run.merr) { dualOk = false; break; }
        const pf = parseFilesTables(mutant);
        if (pf.unparsedActionRows.length > 0 && d.tier !== 'GOVERNED') { unparsedImpliesGoverned = false; break; }
        if (pf.hasCode && d.tier !== 'GOVERNED') { unparsedImpliesGoverned = false; break; }
        if (pf.codeFiles.length > 0 && (!d.basis || d.basis.split('|')[1] !== '是')) { codeImpliesCodeBit = false; break; }
      }
      check('props:P4-no-crash:' + base.name, !crash, base.name + ' ' + crash);
      check('props:P4-tier-domain:' + base.name, domainOk && !crash, base.name);
      check('props:P4-unparsed-implies-governed:' + base.name, unparsedImpliesGoverned && !crash, base.name);
      check('props:P4-codefiles-implies-code-bit:' + base.name, codeImpliesCodeBit && !crash, base.name);
      check('props:P4-dual-parity:' + base.name, dualOk && !crash, base.name);
    }
  }
}

// —— 性能夹具（I13，PERF_FIXTURES 驱动）——
{
  let first = true;
  for (const fixture of PERF_FIXTURES) {
    let text;
    if (fixture.unclosedSpanLines) {
      const BT = String.fromCharCode(96);
      const spanLines = [];
      for (let L = 1; L <= fixture.unclosedSpanLines; L += 1) spanLines.push('x' + BT.repeat(L) + 'y');
      text = [...spanLines, '## Files', '无工作区外副作用', ''].join('\n');
    } else {
      const parts = ['## Files', '', ...Array(fixture.blankLines).fill('')];
      if (fixture.longPipeLen > 0) parts.push('| ' + '-'.repeat(fixture.longPipeLen) + ' |');
      parts.push('无工作区外副作用', '');
      text = parts.join('\n');
    }
    const t0 = Date.now();
    const rMcp = mcpDerive(text);
    const elapsedMcp = Date.now() - t0;
    const t1 = Date.now();
    const rDev = deriveRiskBasisFromPlan(text, schema);
    const elapsedDev = Date.now() - t1;
    check('perf:' + fixture.name,
      rMcp.tier === fixture.expectTier && elapsedMcp < fixture.budgetMs
      && rDev.tier === fixture.expectTier && elapsedDev < fixture.budgetMs
      && eq(common(rMcp), common(rDev)),
      'mcpMs=' + elapsedMcp + ' devMs=' + elapsedDev + ' mcp=' + JSON.stringify(common(rMcp)) + ' dev=' + JSON.stringify(common(rDev)));
    if (first) check('mcp-declared-field-present', rMcp && typeof rMcp.declared !== 'undefined', JSON.stringify(rMcp && rMcp.declared));
    first = false;
  }
}

// —— 线性工作量夹具（密集反引号串 + 注释，防 O(n^1.5) 回退）——
// 单行 k 个长度互异且不配对的反引号串、注释分隔：每个开串需找等长闭串，未闭合时若逐次
//   扫尾会超线性（k=1200/~730KB 实测秒级，阻塞 MCP 事件循环）。预算约束必须线性。
{
  const FQ = String.fromCharCode(96);
  const segs = [];
  for (let L = 1; L <= 1200; L += 1) segs.push(FQ.repeat(L) + 'x', '<!--c-->');
  const text = [segs.join(' '), '## Files', '无工作区外副作用', ''].join('\n');
  const t0 = Date.now();
  const rMcp = mcpDerive(text);
  const msMcp = Date.now() - t0;
  const t1 = Date.now();
  const rDev = deriveRiskBasisFromPlan(text, schema);
  const msDev = Date.now() - t1;
  check('perf:dense-backtick-runs-linear',
    msMcp < 800 && msDev < 800 && rMcp.tier === 'GOVERNED' && rDev.tier === 'GOVERNED'
    && eq(common(rMcp), common(rDev)),
    'mcpMs=' + msMcp + ' devMs=' + msDev + ' tier=' + rMcp.tier + ' dev=' + JSON.stringify(common(rDev)));
}

// —— 单 token 流与封闭语法活性（路线 B）：唯一词法入口 + 无并行解析残留 + fail-closed 活性 ——
{
  const coreSrc = fs.readFileSync(path.join(ROOT, 'checks', 'risk-tier-core.cjs'), 'utf8');
  const forbidden = [
    'barePathOutsideBackticks', 'cellUnparsed', 'filesRegionLines', 'riskMaskNonSemantic',
    'isPathShape', 'sepMemo', 'pathMemo', 'nextNonEmptyIdx', 'riskSplitUnescapedPipes',
  ];
  for (const name of forbidden) {
    check('single-token-stream-absent-dev:' + name, !coreSrc.includes(name), 'canonical core 残留旧并行解析符号: ' + name);
    check('single-token-stream-absent-mcp:' + name, !!mcpBlockSrc && !mcpBlockSrc.includes(name), 'MCP 拼接区残留旧并行解析符号: ' + name);
  }
  check('single-token-stream-no-second-extract-dev',
    !coreSrc.includes('matchAll(/`') && !coreSrc.includes('replace(/`'), 'canonical core 仍有第二套反引号正则抽取');
  check('single-token-stream-no-second-extract-mcp',
    !!mcpBlockSrc && !mcpBlockSrc.includes('matchAll(/`') && !mcpBlockSrc.includes('replace(/`'), 'MCP 拼接区仍有第二套反引号正则抽取');
  // 唯一解析单源：dev core 经 MD_PARSE 注入消费 checks/markdown-parse.cjs；
  //   MCP 风险区（AST 分层后）零解析器正文，经 lazy deps.mdParse 在首次消费时 require
  //   重型模块 mcp/plan-governor-ast.cjs；解析器正文的唯一家＝生成的 AST 模块。
  check('md-parse-present-dev', /MD_PARSE\.parseMarkdown/.test(coreSrc) && /deps\.mdParse/.test(coreSrc), 'canonical core 未经 MD_PARSE 唯一解析器');
  check('md-parse-lazy-mcp', !!mcpBlockSrc && !/function parseMarkdown\(/.test(mcpBlockSrc)
    && !mcpBlockSrc.includes('var MD_PARSE_IMPL') && !mcpBlockSrc.includes('CM_IMPL')
    && /mdParse:\s*\{[\s\S]*get parseMarkdown\(\)/.test(mcpBlockSrc)
    && /require\('\.\/plan-governor-ast\.cjs'\)/.test(mcpBlockSrc),
    'MCP 风险区未走 lazy mdParse 注入（AST 分层未生效）');
  const astSrc = fs.readFileSync(path.join(ROOT, 'mcp', 'plan-governor-ast.cjs'), 'utf8');
  check('md-parse-present-ast-module', /function parseMarkdown\(/.test(astSrc) && /var MD_PARSE_IMPL/.test(astSrc)
    && astSrc.trimEnd().endsWith('module.exports = { parseMarkdown, splitTableCells };'),
    '生成 AST 模块缺唯一解析器正文或固定 exports 收尾');
  check('md-parse-absent-lexer-dev', !/function riskLexPlan\(/.test(coreSrc), 'canonical core 残留已删除的 riskLexPlan');
  check('md-parse-absent-lexer-mcp', !!mcpBlockSrc && !/function riskLexPlan\(/.test(mcpBlockSrc), 'MCP 拼接区残留已删除的 riskLexPlan');
  // 词表单源：封闭语法词表在 core 工厂作用域唯一定义，plan-files 经 riskGrammar 复用、零本地定义。
  const countOf = (src, re) => (src.match(re) || []).length;
  for (const [name, re] of [
    ['ACTION_RE', /const ACTION_RE =/g],
    ['HEADER_CELL_RE', /const HEADER_CELL_RE =/g],
    ['SEP_CELL_RE', /const SEP_CELL_RE =/g],
  ]) {
    check('grammar-single-source-core:' + name, countOf(coreSrc, re) === 1, 'core 内 ' + name + ' 定义数≠1: ' + countOf(coreSrc, re));
  }
  check('risk-grammar-exported-dev', /return \{[^}]*\briskGrammar\b/.test(coreSrc), 'core 工厂导出面缺 riskGrammar');
  const planFilesSrc = fs.readFileSync(path.join(ROOT, 'checks', 'plan-files.mjs'), 'utf8');
  for (const [name, re] of [
    ['ACTION_RE', /const ACTION_RE =/],
    ['HEADER_CELL_RE', /const HEADER_CELL_RE =/],
    ['SEP_CELL_RE', /const SEP_CELL_RE =/],
  ]) {
    check('grammar-no-second-source-plan-files:' + name, !re.test(planFilesSrc), 'plan-files.mjs 残留第二份 ' + name + ' 本地定义');
  }
  check('grammar-consumed-from-core-plan-files', /RISK_CORE\.riskGrammar/.test(planFilesSrc), 'plan-files.mjs 未从 core riskGrammar 复用词表');
  // 分类单源：代码/文档分类唯一判定 riskIsCodePath 在 core 工厂作用域唯一定义并导出，
  //   plan-files 零本地定义、经 core 消费；第二份内联即第二真相源（口径分叉回归网）。
  check('is-code-path-single-source-core', countOf(coreSrc, /function riskIsCodePath/g) === 1,
    'core 内 riskIsCodePath 定义数≠1: ' + countOf(coreSrc, /function riskIsCodePath/g));
  check('is-code-path-single-source-mcp', !!mcpBlockSrc && countOf(mcpBlockSrc, /function riskIsCodePath/g) === 1,
    'MCP 拼接区内 riskIsCodePath 定义数≠1: ' + countOf(mcpBlockSrc || '', /function riskIsCodePath/g));
  check('pure-doc-basenames-single-source-core', countOf(coreSrc, /const RISK_PURE_DOC_BASENAMES =/g) === 1,
    'core 内 RISK_PURE_DOC_BASENAMES 定义数≠1');
  check('no-side-effect-re-single-source-core', countOf(coreSrc, /const RISK_NO_SIDE_EFFECT_RE =/g) === 1,
    'core 内 RISK_NO_SIDE_EFFECT_RE 定义数≠1');
  check('grammar-no-second-source-plan-files:isCodePath',
    !/function isCodePath/.test(planFilesSrc) && !/PURE_DOC_BASENAMES\s*=\s*new Set/.test(planFilesSrc),
    'plan-files.mjs 残留第二份代码/文档分类本地定义');
  check('is-code-path-consumed-from-core-plan-files', /RISK_CORE\.riskIsCodePath/.test(planFilesSrc),
    'plan-files.mjs 未从 core 消费 riskIsCodePath');
  check('risk-is-code-path-exported-dev', /return \{[^}]*\briskIsCodePath\b/.test(coreSrc), 'core 工厂导出面缺 riskIsCodePath');
  // F1：Files-like 标题识别闭集单源于 core；plan-files 消费同一导出、零本地定义。
  check('files-like-re-single-source-core', countOf(coreSrc, /const RISK_FILES_LIKE_RE =/g) === 1, 'core 内 RISK_FILES_LIKE_RE 定义数≠1');
  check('files-like-re-consumed-from-core-plan-files', /RISK_CORE\.RISK_FILES_LIKE_RE/.test(planFilesSrc), 'plan-files.mjs 未从 core 消费 RISK_FILES_LIKE_RE');
  // D2：声明行形态判定单源于 core irIsDeclarationRowShape；plan-files 与 derive 共用
  //   同一 IR 选择器，零本地定义；MCP 拼接区同源（build-agents 生成）。
  check('declaration-shape-ir-single-source-core', countOf(coreSrc, /function irIsDeclarationRowShape/g) === 1,
    'core 内 irIsDeclarationRowShape 定义数≠1: ' + countOf(coreSrc, /function irIsDeclarationRowShape/g));
  check('declaration-shape-ir-single-source-mcp', !!mcpBlockSrc && countOf(mcpBlockSrc, /function irIsDeclarationRowShape/g) === 1,
    'MCP 拼接区内 irIsDeclarationRowShape 定义数≠1: ' + countOf(mcpBlockSrc || '', /function irIsDeclarationRowShape/g));
  check('declaration-shape-consumed-from-core-plan-files', /RISK_CORE\.irIsDeclarationRowShape/.test(planFilesSrc),
    'plan-files.mjs 未从 core 消费 irIsDeclarationRowShape');
  check('declaration-shape-no-second-source-plan-files', !/function riskIsDeclarationRowShape/.test(planFilesSrc) && !/function irIsDeclarationRowShape/.test(planFilesSrc),
    'plan-files.mjs 残留第二份声明行形态判定本地定义');
  check('declaration-shape-exported-dev', /return \{[^}]*\birIsDeclarationRowShape\b/.test(coreSrc),
    'core 工厂导出面缺 irIsDeclarationRowShape');
  // 活性：封闭语法对非唯一形态（方言/散文/额外列/未转义管道）必须产出 files-action-cell-unparsed 证据。
  const liveness = [
    ['batch-dialect', ['# p', '## Files', '| 批次 | Modify | Create | Test |', '|---|---|---|---|', '| 1 | `docs/a.md` | 无 | `notes/t.txt` |', '无工作区外副作用'].join('\n')],
    ['prose-line', ['# p', '## Files', '| Modify | `docs/a.md` |', '散文提及 src/b.md', '无工作区外副作用'].join('\n')],
    ['extra-column', ['# p', '## Files', '| Modify | `docs/a.md` | 备注 |', '无工作区外副作用'].join('\n')],
    ['span-pipe', ['# p', '## Files', '| Modify | `docs/a|b.md` |', '无工作区外副作用'].join('\n')],
    ['bare-action-word', ['# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | `docs/a.md` |', 'Modify', '无工作区外副作用'].join('\n')],
  ];
  for (const [name, plan] of liveness) {
    const d = deriveRiskBasisFromPlan(plan, schema);
    check('closed-grammar-liveness:' + name,
      !!d && d.tier === 'GOVERNED' && Array.isArray(d.reasons) && d.reasons.includes('files-action-cell-unparsed'),
      JSON.stringify(d));
  }
}

// —— A3：占位符 token 化与绝对/盘符路径拒收（dev / MCP / parseFilesTables 三入口独立预期）——
{
  const nodeRequire = createRequire(import.meta.url);
  const devCore = nodeRequire('./risk-tier-core.cjs')({ routine: { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false } });
  const FQ = '`';
  const mkPlan = (rows) => ['# p', '## Files', '| 动作 | 文件 |', '|---|---|', ...rows, '无工作区外副作用'].join('\n');
  // 裸 N/A 占位符：只剩文档 → hasCode=false（dev/MCP/parseFilesTables 三入口一致）。
  const barePlan = mkPlan(['| Modify | ' + FQ + 'docs/a.md' + FQ + ' |', '| Test | N/A |']);
  const bareDev = deriveRiskBasisFromPlan(barePlan, schema);
  const bareMcp = mcpDerive ? mcpDerive(barePlan) : null;
  const bareFiles = parseFilesTables(barePlan);
  check('placeholder-bare-na-doc-only', !!bareDev && bareDev.tier === 'ROUTINE'
    && !!bareMcp && bareMcp.tier === 'ROUTINE' && bareFiles.hasCode === false
    && bareFiles.codeFiles.length === 0 && bareFiles.unparsedActionRows.length === 0,
    JSON.stringify({ bareDev, bareMcp, bareFiles }));
  // 反引号 `n/a`：计代码 → 2 项、codeOrConfig=true、GOVERNED、codeFiles 含 n/a（不得以未解析冒充成功）。
  const quotedPlan = mkPlan(['| Modify | ' + FQ + 'docs/a.md' + FQ + ' |', '| Test | ' + FQ + 'n/a' + FQ + ' |']);
  const quotedDev = deriveRiskBasisFromPlan(quotedPlan, schema);
  const quotedMcp = mcpDerive ? mcpDerive(quotedPlan) : null;
  const quotedFiles = parseFilesTables(quotedPlan);
  check('placeholder-quoted-na-is-code', !!quotedDev && quotedDev.tier === 'GOVERNED'
    && quotedDev.basis.split('|')[0] === 'RISK_BASIS=2' && quotedDev.basis.split('|')[1] === '是'
    && !!quotedMcp && quotedMcp.tier === 'GOVERNED'
    && quotedFiles.codeFiles.includes('n/a') && quotedFiles.hasCode === true,
    JSON.stringify({ quotedDev, quotedMcp, quotedFiles }));
  // 混合文字不豁免：反引号 none / NA / 单横线均计入文件集（占位判定只认纯 TEXT 闭集）；
  //   含空白的混合文字不豁免且不可解析（入未解析面，hasCode=true）。
  for (const [name, cell] of [['none', FQ + 'none' + FQ], ['NA', FQ + 'NA' + FQ], ['dash', FQ + '-' + FQ]]) {
    const p = mkPlan(['| Test | ' + cell + ' |']);
    const f = parseFilesTables(p);
    check('placeholder-mixed-not-exempt:' + name, f.entries.length === 1 && f.hasCode === true, JSON.stringify(f));
  }
  const mixedF = parseFilesTables(mkPlan(['| Test | ' + FQ + 'n/a 文档' + FQ + ' |']));
  check('placeholder-mixed-text-unparsed', mixedF.entries.length === 0 && mixedF.hasCode === true && mixedF.unparsedActionRows.length > 0, JSON.stringify(mixedF));
  // 绝对/盘符/UNC/越根：core 返 null 并报 files-action-cell-unparsed；parseFilesTables 入未解析面且 hasCode=true。
  const absCases = ['/docs/a.md', 'C:/docs/a.md', 'C:docs/a.md', 'C:\\docs\\a.md', '//host/share/a.md', '\\docs\\a.md', '../docs/a.md'];
  for (const p of absCases) {
    const plan = mkPlan(['| Modify | ' + FQ + p + FQ + ' |']);
    const d = deriveRiskBasisFromPlan(plan, schema);
    const m = mcpDerive ? mcpDerive(plan) : null;
    const f = parseFilesTables(plan);
    const normFn = typeof devCore.riskNormalizePath === 'function' ? devCore.riskNormalizePath : null;
    check('absolute-path-unparsed:' + p, normFn !== null && normFn(p) === null
      && !!d && d.tier === 'GOVERNED' && d.reasons.includes('files-action-cell-unparsed')
      && !!m && m.tier === 'GOVERNED' && m.reasons.includes('files-action-cell-unparsed')
      && f.unparsedActionRows.length > 0 && f.hasCode === true && f.entries.length === 0,
      JSON.stringify({ d, m, f, norm: normFn ? normFn(p) : 'unexported' }));
  }
  // 合法相对路径段栈等价：空段/`.`/内部 `..` 消解后 core 与 parseFilesTables 同值。
  //   注：`docs//x/.././a.md` 段栈消解为 `docs/a.md`（x 与 `..` 抵消），`docs/x/a.md`
  //   由 `docs//x/./a.md` 与 `docs/x/../x/./a.md` 得到——两端须一致。
  const normFn = typeof devCore.riskNormalizePath === 'function' ? devCore.riskNormalizePath : null;
  const equivCases = [
    ['docs//x/.././a.md', 'docs/a.md'],
    ['docs//x/./a.md', 'docs/x/a.md'],
    ['docs/x/../x/./a.md', 'docs/x/a.md'],
  ];
  for (const [raw, want] of equivCases) {
    const f = parseFilesTables(mkPlan(['| Modify | ' + FQ + raw + FQ + ' |']));
    check('relative-segment-stack-equivalence:' + raw, normFn !== null && normFn(raw) === want
      && f.entries.length === 1 && f.entries[0].path === want, JSON.stringify(f));
  }
}

// —— P5 分类等价域：单文件计划的 basis codeOrConfig 位 ≡ riskIsCodePath（双实现）——
// 期望值溯源分类契约（无扩展名逻辑目标=代码、纯文档名豁免、文档扩展名=非代码），
// 非抄录实现输出；路径矩阵覆盖无扩展名/纯文档名/大小写折叠/点文件/尾随点边界。
{
  const nodeRequire = createRequire(import.meta.url);
  const devCore = nodeRequire('./risk-tier-core.cjs')({ routine: { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false } });
  const FQ = '`';
  const paths = [
    'checks/a.mjs', 'spec/x.md', 'notes/t.txt', 'docs/a.RST', 'A.Md', 'a.b.md',
    'README', 'readme', 'LICENSE', 'Licence', 'CHANGELOG', 'TODO', 'news', 'COPYING', 'AUTHORS', 'CONTRIBUTING', 'History',
    'bin/foo', 'Makefile', 'Dockerfile', 'src/lib.rs', 'cfg.json', 'web/index.html',
    '.gitignore', 'dir./x', 'x.',
  ];
  const bad = [];
  for (const p of paths) {
    let want;
    try { want = devCore.riskIsCodePath(p); } catch (e) { bad.push(p + ': throw: ' + String((e && e.message) || e)); continue; }
    const plan = ['# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | ' + FQ + p + FQ + ' |', '无工作区外副作用'].join('\n');
    const d = deriveRiskBasisFromPlan(plan, schema);
    const m = mcpDerive ? mcpDerive(plan) : null;
    const bit = d && d.basis ? d.basis.split('|')[1] : '?';
    const mbit = m && m.basis ? m.basis.split('|')[1] : '?';
    if (bit !== (want ? '是' : '否')) bad.push(p + ': want=' + want + ' devBit=' + bit + ' basis=' + (d && d.basis));
    else if (mbit !== bit) bad.push(p + ': devBit=' + bit + ' mcpBit=' + mbit);
  }
  check('props:P5-classifier-equivalence', bad.length === 0, bad.join('; '));
}

// —— P6 路径规范化等价域（C）：原路径与等价 `.`/空段路径须得同一档位（双实现全等）；
//   越根 `..` 拒绝行为保留（判未解析→GOVERNED），单文件 Files 表与独立副作用声明不变。
{
  const FQ = '`';
  const group = (p) => ['# p', '## Files', '| 动作 | 文件 |', '|---|---|', '| Modify | ' + FQ + p + FQ + ' |', '无工作区外副作用'].join('\n');
  const cases = [
    ['mcp/plan-governor.js', 'mcp/./plan-governor.js', 'mcp//plan-governor.js', './mcp/./plan-governor.js'],
    ['checks/risk-tier-core.cjs', 'checks/./risk-tier-core.cjs', 'checks//risk-tier-core.cjs'],
    ['docs/a.md', 'docs/./a.md', 'docs//a.md'],
  ];
  const bad = [];
  for (const aliases of cases) {
    const want = common(deriveRiskBasisFromPlan(group(aliases[0]), schema));
    for (const alias of aliases.slice(1)) {
      const d = common(deriveRiskBasisFromPlan(group(alias), schema));
      const m = mcpDerive ? common(mcpDerive(group(alias))) : null;
      if (!eq(d, want)) bad.push(alias + ' != ' + aliases[0] + ': ' + JSON.stringify(d) + ' vs ' + JSON.stringify(want));
      else if (!eq(m, want)) bad.push(alias + ' mcp != dev: ' + JSON.stringify(m));
    }
  }
  // 越根拒绝：dev 与 mcp 的 riskNormalizePath 均返 null，且等价路径仍判 GOVERNED（不静默洗白）。
  const escape = '../outside/a.js';
  const escPlan = group(escape);
  const escD = deriveRiskBasisFromPlan(escPlan, schema);
  const escM = mcpDerive ? mcpDerive(escPlan) : null;
  if (!escD || escD.tier !== 'GOVERNED' || !eq(common(escD), common(escM))) bad.push('escape-path: ' + JSON.stringify(common(escD)));
  check('props:P6-path-normalization-equivalence', bad.length === 0, bad.join('; '));
}

// —— P7 掩码器欠掩变异域防复活：rangeFullyInComments 承重于目标文件语言注释掩码器，
//   欠掩＝not_applied 翻 applied（fail-open）。变异域钉死「每个掩码器删一处掩码分支即翻红」，
//   且必须接入常驻 test:static 入口——摘除变异域或其接线即判红。
{
  const mutRel = 'checks/replacement-masker-mutation-selftest.mjs';
  const mutSrc = fs.readFileSync(path.join(ROOT, mutRel), 'utf8');
  check('masker-mutation-domain-exists', fs.existsSync(path.join(ROOT, mutRel)), mutRel);
  const checksPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'checks', 'package.json'), 'utf8'));
  check('masker-mutation-domain-wired-test-static',
    String(checksPkg.scripts['test:static'] || '').includes('node replacement-masker-mutation-selftest.mjs'),
    'test:static 未绑定掩码器变异域');
  for (const m of ['maskJsComments', 'maskHashComments', 'maskPs1Comments', 'maskHtmlComments', 'riskMaskComments', 'maskHtmlCommentsUnclosed']) {
    check('masker-mutation-covered:' + m,
      mutSrc.includes("masker: '" + m + "'") && mutSrc.includes('变异锚未命中'),
      '掩码器 ' + m + ' 缺欠掩变异锚或空变异闸');
  }
}

// —— 可见文本单源化防复活：新行为域+欠掩变异域必须物理存在且接入常驻 test:static ——
{
  const rel = 'checks/visible-text-single-source-selftest.mjs';
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  check('visible-text-selftest-exists', fs.existsSync(path.join(ROOT, rel)), rel);
  const checksPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'checks', 'package.json'), 'utf8'));
  check('visible-text-selftest-wired-test-static',
    String(checksPkg.scripts['test:static'] || '').includes('node visible-text-single-source-selftest.mjs'),
    'test:static 未绑定可见文本单源化 selftest');
  for (const tag of ['R-F1', 'R-F2', 'R-F3', 'R-F4', 'R-F5', 'R-F6', 'R-F7', 'R-F8', 'R-F9', 'R-F10', 'R-GUARD-G1', 'R-GUARD-G2', 'R-GUARD-G3', 'R-GUARD-G7', 'R-GUARD-G8', 'MUT-']) {
    check('visible-text-selftest-covers:' + tag, src.includes(tag), '缺 ' + tag + ' 夹具');
  }
}

console.log('');
console.log('risk-tier-parity-selftest: ' + (total - failed) + '/' + total + ' checks passed');
if (failed > 0) {
  console.error('FAIL risk-tier-parity-selftest: ' + failed + ' check(s) failed — canonical core / MCP 拼接区 / dev 消费必须同步');
  process.exit(1);
}
