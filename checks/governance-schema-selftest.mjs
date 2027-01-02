// governance-schema-selftest.mjs — Schema 单源、fail-closed 与边界契约 Red/Green 夹具。
// 期望值从主计划行为契约推导；红灯阶段所有导出以安全桩提供，断言失败为 [PASS-RED] 契约缺失，
// 不使用会在 ESM 链接期崩溃的裸命名导入伪造红灯。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as g from './governance-schema.mjs';
import { RISK_CORPUS } from './risk-tier-corpus.mjs';

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}
const hasFn = (name) => typeof g[name] === 'function' ? g[name] : () => { throw new TypeError(name + ' is not a function'); };
const loadGovernanceSchema = hasFn('loadGovernanceSchema');
const validateGovernanceSchema = hasFn('validateGovernanceSchema');
const parseRiskBasis = hasFn('parseRiskBasis');
const classifyRisk = hasFn('classifyRisk');
const classifyReviewDepth = hasFn('classifyReviewDepth');
const classifyRunMode = hasFn('classifyRunMode');
const runtimePackPath = hasFn('runtimePackPath');
const deriveRiskBasis = hasFn('deriveRiskBasis');
const deriveRiskBasisFromPlan = hasFn('deriveRiskBasisFromPlan');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let schema = null;
try { schema = loadGovernanceSchema(root); } catch { /* 红灯：缺失实现时让各行为断言逐条响红 */ }

function risk(line) {
  try { return classifyRisk(parseRiskBasis(line), schema); } catch { return { tier: '<未实现>' }; }
}
function depth(line) {
  try { return classifyReviewDepth(parseRiskBasis(line), schema); } catch { return { depth: '<未实现>' }; }
}

// deriveRiskBasisFromPlan 断言执行器：实现缺失/异常时捕获单个用例异常（记录用例名与
//   错误），继续运行后续断言与失败汇总，不再中断整个自测进程（对照组见本文件既有
//   try/catch 先例）；任意异常返回 null ⇒ 预期断言必须判红，异常不得被当作通过。
function deriveSafe(name, text) {
  try {
    return deriveRiskBasisFromPlan(text, schema);
  } catch (e) {
    check(name + '-threw', false, String((e && e.message) || e));
    return null;
  }
}

check('schema-routine-boundary-three', risk('RISK_BASIS=3|否|否|否|否').tier === 'ROUTINE');
check('schema-four-files-governed', risk('RISK_BASIS=4|否|否|否|否').tier === 'GOVERNED');
check('schema-code-one-file-governed', risk('RISK_BASIS=1|是|否|否|否').tier === 'GOVERNED');
check('schema-enforcement-governed', risk('RISK_BASIS=1|否|是|否|否').tier === 'GOVERNED');
check('schema-external-side-effect-governed', risk('RISK_BASIS=1|否|否|是|否').tier === 'GOVERNED');
check('schema-cross-module-governed-deep', depth('RISK_BASIS=2|否|否|否|是').depth === 'deep');
check('schema-missing-basis-governed', risk('').tier === 'GOVERNED');
check('schema-invalid-bool-governed', risk('RISK_BASIS=1|true|否|否|否').tier === 'GOVERNED');
check('schema-standard-boundary-ten', depth('RISK_BASIS=10|否|否|否|否').depth === 'standard');
check('schema-deep-boundary-eleven', depth('RISK_BASIS=11|否|否|否|否').depth === 'deep');

// classifyRisk 默认 schema：省略第二参时按已解析默认 schema 分类，不向 core 传 undefined。
{
  const basis = parseRiskBasis('RISK_BASIS=3|否|否|否|否');
  const omitted = classifyRisk(basis);
  const invalidOmitted = classifyRisk(parseRiskBasis('RISK_BASIS=bad'));
  check('schema-classify-risk-omitted-schema-uses-default', omitted.tier === 'ROUTINE' && omitted.mismatch === false, JSON.stringify(omitted));
  check('schema-classify-risk-invalid-basis-fail-closed', invalidOmitted.tier === 'GOVERNED' && invalidOmitted.mismatch === true, JSON.stringify(invalidOmitted));
}

function badSchemaCase(name, mutate) {
  const base = schema ? JSON.parse(JSON.stringify(schema)) : {};
  try { mutate(base); } catch { /* 红灯阶段 schema 未装载：本用例随基线缺失自然响红 */ }
  let msg = '';
  try { validateGovernanceSchema(base); } catch (e) { msg = String((e && e.message) || e); }
  check(name, msg.includes('governance-schema-invalid'), msg);
}
const nonEmpty = schema !== null;
check('schema-valid-baseline-no-throw', nonEmpty && (() => {
  try { validateGovernanceSchema(JSON.parse(JSON.stringify(schema))); return true; } catch { return false; }
})());
badSchemaCase('schema-unknown-top-key-rejected', (s) => { s.unexpected = true; });
badSchemaCase('schema-rule-executor-missing-rejected', (s) => { delete s.ruleExecutor; });
badSchemaCase('schema-rule-executor-unknown-kind-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'not_supported', scope: '.*', msg: 'x' }); });
badSchemaCase('schema-rule-executor-missing-fields-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'required_text', scope: '.*' }); });
check('schema-command-boundary-rule-kinds-accepted', (() => {
  if (!schema) return false;
  const base = JSON.parse(JSON.stringify(schema));
  base.ruleExecutor.rules.push({
    id: 'cmd-required',
    kind: 'required_all_tokens',
    scope: '.*',
    msg: 'x',
    values: ['a', 'b'],
  }, {
    id: 'cmd-forbidden',
    kind: 'forbidden_pattern',
    scope: '.*',
    msg: 'x',
    value: '^[ \\t]*-[ \\t]*(?:\\*\\*)?(?:允许|拒绝|禁入|allow|deny)(?:\\*\\*)?[ \\t]*[：:]',
  });
  try { validateGovernanceSchema(base); return true; } catch { return false; }
})());
badSchemaCase('schema-rule-executor-required-all-tokens-empty-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'required_all_tokens', scope: '.*', msg: 'x', values: [] }); });
badSchemaCase('schema-rule-executor-required-all-tokens-bad-value-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'required_all_tokens', scope: '.*', msg: 'x', values: ['a', 1] }); });
badSchemaCase('schema-rule-executor-required-all-tokens-extra-first-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'required_all_tokens', scope: '.*', msg: 'x', values: ['a'], first: 'a' }); });
badSchemaCase('schema-rule-executor-forbidden-pattern-missing-value-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'forbidden_pattern', scope: '.*', msg: 'x' }); });
badSchemaCase('schema-rule-executor-forbidden-pattern-bad-regex-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'forbidden_pattern', scope: '.*', msg: 'x', value: '(' }); });
badSchemaCase('schema-rule-executor-forbidden-pattern-extra-values-rejected', (s) => { s.ruleExecutor.rules.push({ id: 'x', kind: 'forbidden_pattern', scope: '.*', msg: 'x', value: 'x', values: ['a'] }); });
badSchemaCase('schema-threshold-string-rejected', (s) => { s.reviewDepths.mini.maxFiles = '3'; });
badSchemaCase('schema-routine-ge-standard-rejected', (s) => { s.risk.routine.maxFiles = 11; s.reviewDepths.standard.maxFiles = 10; });
badSchemaCase('schema-mini-max-must-equal-routine', (s) => { s.reviewDepths.mini.maxFiles = s.risk.routine.maxFiles + 1; });
badSchemaCase('schema-standard-min-must-follow-mini', (s) => { s.reviewDepths.standard.minFiles = s.reviewDepths.mini.maxFiles + 2; });
badSchemaCase('schema-mini-threshold-string-rejected', (s) => { s.reviewDepths.mini.docsOnly = 'true'; });
badSchemaCase('schema-light-key-rejected', (s) => { s.reviewDepths.light = s.reviewDepths.mini; delete s.reviewDepths.mini; });
badSchemaCase('schema-runmodes-unknown-key-rejected', (s) => { s.runModes.unknown = true; });
badSchemaCase('schema-runmodes-tier-map-bijective', (s) => { s.runModes.tierMap.GOVERNED = 'fast'; });
badSchemaCase('schema-runmodes-fast-no-shadow', (s) => { s.runModes.fast.shadowReview = true; });
badSchemaCase('schema-runmodes-missing-rejected', (s) => { delete s.runModes; });
badSchemaCase('schema-standard-range-ordered', (s) => { s.reviewDepths.standard.minFiles = s.reviewDepths.standard.maxFiles + 1; });
badSchemaCase('schema-deep-min-must-follow-standard', (s) => { s.reviewDepths.deep.minFiles = s.reviewDepths.standard.maxFiles + 2; });
badSchemaCase('schema-unknown-loader-rejected', (s) => { s.platformLoaders.unknown = 'x'; });
badSchemaCase('schema-risk-basis-key-closure-rejected', (s) => { s.risk.basisKey = 'RISK_SCORE'; });
badSchemaCase('schema-risk-basis-format-closure-rejected', (s) => { s.risk.basisFormat = 'RISK_BASIS=<Files>|<是|否>|<是|否>|<是|否>'; });
badSchemaCase('schema-risk-tier-key-closure-rejected', (s) => { s.risk.tierKey = 'RISK_LEVEL'; });
badSchemaCase('schema-unknown-profile-rejected', (s) => { s.runtimeProfiles.unknown = {}; });
badSchemaCase('schema-runtime-profile-missing-checklist-count-rejected', (s) => { delete s.runtimeProfiles['pr-reviewer'].checklistCount; });
// executionTrace v2 的未知键、坏枚举、缺 requiredOps、hash 输入与版本夹具。
badSchemaCase('schema-execution-trace-unknown-key-rejected', (s) => { s.executionTrace.unknown = true; });
badSchemaCase('schema-execution-trace-bad-result-rejected', (s) => { s.executionTrace.resultEnum = ['E']; });
badSchemaCase('schema-execution-trace-bad-assertion-rejected', (s) => { s.executionTrace.assertionEnum = ['PASS']; });
badSchemaCase('schema-execution-trace-missing-required-rejected', (s) => { delete s.executionTrace.requiredKeys; });
badSchemaCase('schema-execution-trace-bad-hash-inputs-rejected', (s) => { s.executionTrace.worktreeHash.inputs = []; });
badSchemaCase('schema-execution-trace-ops-count-rejected', (s) => { s.executionTrace.requiredOps = s.executionTrace.requiredOps.slice(0, 7); });
badSchemaCase('schema-duplicate-operation-context', (s) => { s.executionTrace.requiredOps[1] = { ...s.executionTrace.requiredOps[0] }; });
if (schema) {
  const scoped = structuredClone(schema);
  const basis = parseRiskBasis('RISK_BASIS=2|否|否|否|是');
  scoped.reviewDepths.deep.crossModule = false;
  check('schema-cross-module-switch-off', classifyReviewDepth(basis, scoped).depth === 'mini');
  scoped.reviewDepths.deep.crossModule = true;
  check('schema-deep-before-mini', classifyReviewDepth(basis, scoped).depth === 'deep');
  // runMode 与 depth 正交（schema 已加载分支）：ROUTINE⇒fast 且无深度；GOVERNED⇒full 按阈值定深度。
  const fastRes = classifyReviewDepth(parseRiskBasis('RISK_BASIS=3|否|否|否|否'), schema);
  check('schema-fast-no-depth', fastRes.runMode === 'fast' && fastRes.depth === 'N/A', JSON.stringify(fastRes));
  const miniRes = classifyReviewDepth(parseRiskBasis('RISK_BASIS=3|否|是|否|否'), schema);
  check('schema-governed-mini', miniRes.runMode === 'full' && miniRes.depth === 'mini', JSON.stringify(miniRes));
  const badRes = classifyReviewDepth(parseRiskBasis('RISK_BASIS=bad'), schema);
  check('schema-mini-requires-valid-basis', badRes.depth !== 'mini', JSON.stringify(badRes));
  check('schema-classify-runmode-matrix',
    classifyRunMode('ROUTINE', schema) === 'fast' && classifyRunMode('GOVERNED', schema) === 'full' && classifyRunMode('unknown', schema) === 'full' && classifyRunMode(undefined, schema) === 'full');
  let lightMsg = '';
  try {
    const s2 = structuredClone(schema);
    s2.reviewDepths.light = s2.reviewDepths.mini;
    delete s2.reviewDepths.mini;
    validateGovernanceSchema(s2);
  } catch (e) { lightMsg = String((e && e.message) || e); }
  check('schema-light-key-message', /governance-schema-invalid/.test(lightMsg) && /已改名 mini/.test(lightMsg), lightMsg);
  // !schema 分支 fail-closed：无 schema 即无 tierMap，runMode 取 full，绝不允许缺省落 fast。
  const noSchema = classifyReviewDepth(parseRiskBasis('RISK_BASIS=3|否|否|否|否'));
  check('schema-depth-no-schema-runmode-full', noSchema.depth === 'deep' && noSchema.runMode === 'full', JSON.stringify(noSchema));
}
badSchemaCase('schema-v1-rejected', (s) => { s.schemaVersion = 1; });
let pathEscaped = false;
try { runtimePackPath('../evil', 'execution'); pathEscaped = true; } catch { /* expected fail-closed */ }
check('schema-runtime-path-canonical', (() => { try { return runtimePackPath('kilocode', 'plan-writer') === 'skills/runtime-kilocode-plan-writer-governance/SKILL.md'; } catch { return false; } })());
check('schema-runtime-path-escape-rejected', !pathEscaped);
// 定向零残留闸：旧深度名（light）与旧档位称（轻量*）不得残留于契约/校验/技能/安装态源码。
// 禁词集以字符数组拼接构造（源文不含禁词本串，闸体不自指命中）；扫描域排除本文件自身——
//   下方 schema-light-key-rejected / schema-light-key-message 的旧键反例夹具是合法测试形态。
{
  const RESIDUE_TOKENS = [
    ['轻', '量', '模', '式'].join(''),
    ['轻', '量', '档'].join(''),
    ['轻', '量', '例', '外'].join(''),
    ['轻', '量', '（'].join(''),
    ['轻', '量', '＝'].join(''),
    ['轻', '量', '前', '置'].join(''),
    ['轻', '量', '返', '工'].join(''),
    ['轻', '量', '须'].join(''),
    ['reviewDepths', 'light'].join('.'),
  ];
  const RESIDUE_WHITELIST = ['skills/pwsh-gnu-bridge', 'skills/lean-readme', 'spec/blocks/agents-md-execution-iron-laws.md', 'mcp/webui-client.html', 'mcp/README.md', 'mcp/tests/sandbox-probe.mjs'];
  const RESIDUE_SELF = ['checks/governance-schema-selftest.mjs'];
  const RESIDUE_SKIP_DIRS = new Set(['node_modules', 'vendor', '.git', 'plans']);
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).replace(/\\/g, '/');
      if (e.isDirectory()) { if (!RESIDUE_SKIP_DIRS.has(e.name)) walk(abs); continue; }
      if (RESIDUE_SELF.includes(rel)) continue;
      if (RESIDUE_WHITELIST.some((w) => rel === w || rel.startsWith(w + '/'))) continue;
      const body = fs.readFileSync(abs, 'utf8');
      if (RESIDUE_TOKENS.some((t) => body.includes(t))) hits.push(rel);
    }
  };
  for (const d of ['spec', 'checks', 'skills', 'mcp']) walk(path.join(root, d));
  check('repo-no-light-residue', hits.length === 0, '命中: ' + hits.join(', '));
}
check('schema-openchamber-loader-and-tool-invocation',
  !!schema && typeof schema.platformLoaders.openchamber === 'string'
    && schema.platformLoaders.openchamber.includes('~/.config/opencode/skills')
    && schema.toolInvocation.openchamber === 'plan-governor-<instance>_<tool>');
check('schema-derive-risk-basis-roundtrip', (() => {
  try {
    const d = deriveRiskBasis({ files: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false }, schema);
    return d === 'RISK_BASIS=3|否|否|否|否' && classifyRisk(parseRiskBasis(d), schema).tier === 'ROUTINE';
  } catch { return false; }
})(), 'deriveRiskBasis 缺失或错值');

// —— 从计划 Files 表确定性推导 RISK_BASIS（contract missing 真红）——
{
  const plan3 = [
    '# p',
    '## Files',
    '| Modify | `README.md` |',
    '| Modify | `docs/one.md` |',
    '| Create | `notes/two.md` |',
    '## Notes',
    '无工作区外副作用',
  ].join('\n');
  let derived;
  try { derived = deriveRiskBasisFromPlan(plan3, schema); } catch { derived = null; }
  check('schema-derive-risk-basis-from-plan-routine', derived
    && derived.basis === 'RISK_BASIS=3|否|否|否|否' && derived.tier === 'ROUTINE' && derived.mismatch === false, JSON.stringify(derived));

  const failClosed = [
    ['schema-derive-risk-basis-external-side-effect-missing', plan3.replace('无工作区外副作用', '外部副作用请见备注')],
    ['schema-derive-risk-basis-enforcement-file', plan3.replace('`README.md`', '`checks/attack-ledger.mjs`')],
    ['schema-derive-risk-basis-cross-module', plan3.replace('`notes/two.md`', '`mcp/plan-governor.js`')],
  ];
  for (const [name, text] of failClosed) {
    let d;
    try { d = deriveRiskBasisFromPlan(text, schema); } catch { d = null; }
    check(name, d && d.tier === 'GOVERNED', JSON.stringify(d));
  }

  const declaredConflict = plan3.replace('# p', '# p\nRISK_BASIS=3|否|否|否|否').replace('| Modify | `docs/one.md`', '| Modify | `checks/attack-ledger.mjs`');
  let conflict;
  try { conflict = deriveRiskBasisFromPlan(declaredConflict, schema); } catch { conflict = null; }
  check('schema-risk-basis-declared-derived-mismatch-red', conflict && conflict.mismatch === true && conflict.tier === 'GOVERNED', JSON.stringify(conflict));

  // 按位语义比对：files 与 tier 相同、布尔位不同的如实声明不得判 mismatch。
  {
    const truthful = [
      '# p', 'RISK_BASIS=4|否|否|是|否', '## Files',
      '| Modify | `docs/a.md` |', '| Modify | `docs/b.md` |',
      '| Modify | `docs/c.md` |', '| Modify | `docs/d.md` |',
    ].join('\n');
    const d = deriveSafe('schema-risk-basis-same-tier-truthful-no-mismatch', truthful);
    check('schema-risk-basis-same-tier-truthful-no-mismatch',
      d && d.tier === 'GOVERNED' && d.mismatch === false && d.basis.startsWith('RISK_BASIS=4|'), JSON.stringify(d));
    const underreport = truthful.replace('RISK_BASIS=4|', 'RISK_BASIS=2|');
    const du = deriveSafe('schema-risk-basis-file-count-mismatch-still-red', underreport);
    check('schema-risk-basis-file-count-mismatch-still-red', du && du.mismatch === true, JSON.stringify(du));
  }

  // Files 表形态夹具（路线 B 封闭语法）：合法声明形态＝| <ACTION> | `<path>` |，逐行单路径。
  const batchTable = [
    '# p',
    '## Files',
    '| 动作 | 文件 |',
    '| --- | --- |',
    '| Modify | `README.md` |',
    '| Modify | `docs/one.md` |',
    '| Create | `notes/two.md` |',
    '无工作区外副作用',
  ].join('\n');
  let batchDerived;
  try { batchDerived = deriveRiskBasisFromPlan(batchTable, schema); } catch { batchDerived = null; }
  check('schema-risk-basis-real-batch-files-table', batchDerived && batchDerived.basis === 'RISK_BASIS=3|否|否|否|否' && batchDerived.tier === 'ROUTINE', JSON.stringify(batchDerived));

  // 反例：封闭语法 + 业务目录 ⇒ 必须推导出真实文件数并升档（不得 files=0）。
  const batchBusiness = [
    '# p',
    '## Files',
    '| 动作 | 文件 |',
    '| --- | --- |',
    '| Modify | `spec/a.md` |',
    '| Modify | `skills/b.md` |',
    '| Test | `mcp/c.js` |',
  ].join('\n');
  let batchBiz;
  try { batchBiz = deriveRiskBasisFromPlan(batchBusiness, schema); } catch { batchBiz = null; }
  check('schema-risk-basis-real-batch-business-governed', batchBiz && batchBiz.basis.startsWith('RISK_BASIS=3|是') && batchBiz.tier === 'GOVERNED', JSON.stringify(batchBiz));

  // 夹具：无前导 `|` 的封闭声明行（首尾管道可选）仍须解析（否则 fail-open 少计文件→误判 ROUTINE）。
  const noLeadingPipe = [
    '# p',
    '## Files',
    'Modify | `docs/a.md`',
    'Create | `docs/b.md` |',
    '无副作用',
  ].join('\n');
  let noLead;
  try { noLead = deriveRiskBasisFromPlan(noLeadingPipe, schema); } catch { noLead = null; }
  check('schema-risk-basis-files-no-leading-pipe', noLead && noLead.basis === 'RISK_BASIS=2|否|否|否|否', JSON.stringify(noLead));

  // 夹具：无尾随 `|` 的封闭声明行（首尾管道可选）同样解析。
  const noTrailingPipe = [
    '# p',
    '## Files',
    '| Modify | `docs/a.md`',
    '| Create | `docs/b.md`',
    '无副作用',
  ].join('\n');
  let noTrail;
  try { noTrail = deriveRiskBasisFromPlan(noTrailingPipe, schema); } catch { noTrail = null; }
  check('schema-risk-basis-files-no-trailing-pipe', noTrail && noTrail.basis === 'RISK_BASIS=2|否|否|否|否', JSON.stringify(noTrail));

  // 红夹具：显式 RISK_BASIS=bad 必须判 GOVERNED 并给诊断；表格解析不得被 \| / 多空格 / 缺列 / 多路径欺骗 ——
  const badRisk = deriveSafe('schema-risk-basis-explicit-invalid-governed', ['# p', 'RISK_BASIS=bad', '## Files', '| Modify | `docs/a.md` |', '无副作用'].join('\n'));
  check('schema-risk-basis-explicit-invalid-governed', badRisk && badRisk.tier === 'GOVERNED' && badRisk.reasons.some((r) => /risk-basis|invalid|malformed/i.test(r)), JSON.stringify(badRisk));

  const multiSpace = deriveSafe('schema-risk-basis-trailing-spaces-routine', ['# p', 'RISK_BASIS=1|否|否|否|否   ', '## Files', '| Modify | `docs/a.md` |', '无副作用'].join('\n'));
  check('schema-risk-basis-trailing-spaces-routine', multiSpace && multiSpace.basis === 'RISK_BASIS=1|否|否|否|否' && multiSpace.tier === 'ROUTINE', JSON.stringify(multiSpace));

  const missingField = deriveSafe('schema-risk-basis-missing-field-governed', ['# p', 'RISK_BASIS=1|否|否', '## Files', '| Modify | `docs/a.md` |', '无副作用'].join('\n'));
  check('schema-risk-basis-missing-field-governed', missingField && missingField.tier === 'GOVERNED' && missingField.reasons.some((r) => /risk-basis|invalid|malformed/i.test(r)), JSON.stringify(missingField));

  // 路线 B：转义管道格（多 SPAN/额外列）非唯一合法形态 ⇒ 未解析 → GOVERNED。
  const escapedPipe = deriveSafe('schema-risk-basis-escaped-pipe-cell', ['# p', '## Files', '| Modify | `docs/a.md`\\|\\`docs/b.md\\` | x |', '无副作用'].join('\n'));
  check('schema-risk-basis-escaped-pipe-cell', escapedPipe && escapedPipe.tier === 'GOVERNED' && escapedPipe.reasons.includes('files-action-cell-unparsed'), JSON.stringify(escapedPipe));

  const noPipes = deriveSafe('schema-risk-basis-no-pipe-table-row-governed', ['# p', '## Files', 'Modify `docs/a.md`', '无副作用'].join('\n'));
  check('schema-risk-basis-no-pipe-table-row-governed', noPipes && noPipes.tier === 'GOVERNED', JSON.stringify(noPipes));

  // 路线 B：一格多路径/额外列非唯一合法形态 ⇒ 未解析 → GOVERNED。
  const actionMultiPath = deriveSafe('schema-risk-basis-action-multi-path', ['# p', '## Files', '| Modify | `docs/a.md`、`docs/b.md`、x | 动作列 |', '无副作用'].join('\n'));
  check('schema-risk-basis-action-multi-path', actionMultiPath && actionMultiPath.tier === 'GOVERNED' && actionMultiPath.reasons.includes('files-action-cell-unparsed'), JSON.stringify(actionMultiPath));
}

// —— jsx 归代码扩展 / 空 files 升 GOVERNED / maxFiles 早退保留 crossModule ——
{
  const jsxPlan = ['# p', '## Files', '| Modify | `src/Foo.jsx` |', '无工作区外副作用'].join('\n');
  let jsxD;
  try { jsxD = deriveRiskBasisFromPlan(jsxPlan, schema); } catch { jsxD = null; }
  check('schema-jsx-counts-as-code', jsxD && jsxD.basis.startsWith('RISK_BASIS=1|是') && jsxD.tier === 'GOVERNED', JSON.stringify(jsxD));

  const emptyFiles = ['# p', '## Notes', '无副作用'].join('\n');
  let emptyD;
  try { emptyD = deriveRiskBasisFromPlan(emptyFiles, schema); } catch { emptyD = null; }
  check('schema-empty-files-governed', emptyD && emptyD.tier === 'GOVERNED' && Array.isArray(emptyD.reasons) && emptyD.reasons.includes('no-files-resolved'), JSON.stringify(emptyD));

  let maxD;
  try { maxD = deriveRiskBasis({ files: 5, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: true }, schema); } catch { maxD = null; }
  check('schema-maxfiles-preserves-crossmodule', maxD === 'RISK_BASIS=5|是|否|否|是', String(maxD));
}

// —— 扩展名倒置口径＋派生前剥围栏 ——
{
  // 红夹具：白名单外扩展名（.rs）在现行白名单口径下不计代码 → 全否误判 ROUTINE；契约要求未识别类型一律 codeOrConfig=是。
  const rustPlan = ['# p', '## Files', '| Modify | `src/lib.rs` |', '无工作区外副作用'].join('\n');
  let rustD;
  try { rustD = deriveRiskBasisFromPlan(rustPlan, schema); } catch { rustD = null; }
  check('schema-rust-file-counts-as-code', rustD && rustD.basis === 'RISK_BASIS=1|是|否|否|否' && rustD.tier === 'GOVERNED', JSON.stringify(rustD));
  // 对照夹具：仅 .md 文档且其余全否 → codeOrConfig=否（既有 schema-risk-basis-real-batch 族语义保持）。
  const mdOnly = ['# p', '## Files', '| Modify | `docs/a.md` |', '无工作区外副作用'].join('\n');
  let mdD;
  try { mdD = deriveRiskBasisFromPlan(mdOnly, schema); } catch { mdD = null; }
  check('schema-md-only-stays-doc', mdD && mdD.basis === 'RISK_BASIS=1|否|否|否|否' && mdD.tier === 'ROUTINE', JSON.stringify(mdD));
  // 大小写退化输入：.RS 经 i 旗标归一仍判文档（已知文档类型扩展名大小写不敏感）。
  const upperMd = ['# p', '## Files', '| Modify | `docs/A.MD` |', '无工作区外副作用'].join('\n');
  let upperD;
  try { upperD = deriveRiskBasisFromPlan(upperMd, schema); } catch { upperD = null; }
  check('schema-doc-ext-case-insensitive', upperD && upperD.basis === 'RISK_BASIS=1|否|否|否|否', JSON.stringify(upperD));

  // 红夹具 1：围栏内示例 Files 表与 RISK_BASIS 声明不参与推导。
  const fencedPlan = ['# p', '## Files', '| Modify | `docs/a.md` |', '无工作区外副作用', '```md', '## Files', '| Modify | `a.js` |', '| Modify | `b.js` |', '| Modify | `c.js` |', '| Modify | `d.py` |', '| Modify | `e.sh` |', 'RISK_BASIS=5|是|否|否|否', '```'].join('\n');
  let fencedD;
  try { fencedD = deriveRiskBasisFromPlan(fencedPlan, schema); } catch { fencedD = null; }
  check('schema-risk-basis-fenced-files-ignored', fencedD && fencedD.basis === 'RISK_BASIS=1|否|否|否|否' && fencedD.tier === 'ROUTINE' && fencedD.mismatch === false, JSON.stringify(fencedD));
  // 红夹具 2：真实正文无副作用声明、围栏内示例含 `无外部副作用` → externalSideEffect 必须按「是」（GOVERNED 方向）。
  const fenceDeclare = ['# p', '## Files', '| Modify | `docs/a.md` |', '```', '无外部副作用', '```'].join('\n');
  let declareD;
  try { declareD = deriveRiskBasisFromPlan(fenceDeclare, schema); } catch { declareD = null; }
  check('schema-side-effect-declaration-fence-ignored', declareD && declareD.basis === 'RISK_BASIS=1|否|否|是|否' && declareD.tier === 'GOVERNED', JSON.stringify(declareD));
  // 未闭合围栏拒收：掩蔽区吞没文末 → 全部声明拒收（连围栏前的 docs/a.md 也不采纳），
  //   basis 全保守 + 理由含 unclosed-fence=1（不得部分采集降档）。
  const unclosedFence = ['# p', '## Files', '| Modify | `docs/a.md` |', '```', '无外部副作用'].join('\n');
  let unclosedD;
  try { unclosedD = deriveRiskBasisFromPlan(unclosedFence, schema); } catch { unclosedD = null; }
  check('schema-unclosed-fence-declaration-not-consumed', unclosedD && unclosedD.basis === 'RISK_BASIS=0|是|否|是|否' && unclosedD.tier === 'GOVERNED' && Array.isArray(unclosedD.reasons) && unclosedD.reasons.includes('unclosed-fence=1'), JSON.stringify(unclosedD));

  // 内嵌短语（「并非无外部副作用」）不得命中整行免责声明；路线 B 下区外散文置于 Files 区外。
  const embedded = ['# p', '**并非**无外部副作用', '## Files', '| Modify | `docs/a.md` |'].join('\n');
  let embeddedD;
  try { embeddedD = deriveRiskBasisFromPlan(embedded, schema); } catch { embeddedD = null; }
  check('schema-side-effect-embedded-phrase-not-exempt', embeddedD && embeddedD.basis === 'RISK_BASIS=1|否|否|是|否' && embeddedD.tier === 'GOVERNED', JSON.stringify(embeddedD));

  // 红夹具：多行 HTML 注释内的整行「无副作用」声明不得冒充正文声明（应 externalSideEffect=是/GOVERNED）。
  const commentOnly = ['# p', '## Files', '| Modify | `docs/a.md` |', '<!--', '无工作区外副作用', '-->'].join('\n');
  let commentOnlyD;
  try { commentOnlyD = deriveRiskBasisFromPlan(commentOnly, schema); } catch { commentOnlyD = null; }
  check('schema-side-effect-html-comment-not-declaration',
    commentOnlyD && commentOnlyD.basis === 'RISK_BASIS=1|否|否|是|否' && commentOnlyD.tier === 'GOVERNED', JSON.stringify(commentOnlyD));

  // 对照：注释后正文仍有真实声明时豁免成立，ROUTINE 不变。
  const commentThenReal = ['# p', '## Files', '| Modify | `docs/a.md` |', '<!--', '无工作区外副作用', '-->', '无工作区外副作用'].join('\n');
  let commentThenRealD;
  try { commentThenRealD = deriveRiskBasisFromPlan(commentThenReal, schema); } catch { commentThenRealD = null; }
  check('schema-side-effect-comment-then-real-declaration',
    commentThenRealD && commentThenRealD.basis === 'RISK_BASIS=1|否|否|否|否' && commentThenRealD.tier === 'ROUTINE', JSON.stringify(commentThenRealD));

  // 缩进代码示例不得冒充行首声明：4 空格缩进的「无副作用」不在零缩进行首 → 豁免不成立 → GOVERNED。
  const indentedPlan = ['# p', '## Files', '| Modify | `docs/a.md` |', '    无副作用'].join('\n');
  let indentedD;
  try { indentedD = deriveRiskBasisFromPlan(indentedPlan, schema); } catch { indentedD = null; }
  check('schema-side-effect-indented-example-not-declaration', indentedD && indentedD.basis === 'RISK_BASIS=1|否|否|是|否' && indentedD.tier === 'GOVERNED', JSON.stringify(indentedD));

  // 无扩展名源码/配置文件（Makefile）按 codeOrConfig=是。
  const noExtPlan = ['# p', '## Files', '| Modify | `Makefile` |', '无工作区外副作用'].join('\n');
  let noExtD;
  try { noExtD = deriveRiskBasisFromPlan(noExtPlan, schema); } catch { noExtD = null; }
  check('schema-no-ext-makefile-counts-as-code', noExtD && noExtD.basis === 'RISK_BASIS=1|是|否|否|否' && noExtD.tier === 'GOVERNED', JSON.stringify(noExtD));

  // 同一路径（反斜杠/正斜杠）在 Modify 与 Test 双列只计一次。
  const dedupPlan = ['# p', '## Files', '| Modify | `mcp/plan-governor.js` |', '| Test | `mcp\\plan-governor.js` |', '无工作区外副作用'].join('\n');
  let dedupD;
  try { dedupD = deriveRiskBasisFromPlan(dedupPlan, schema); } catch { dedupD = null; }
  check('schema-files-dedup-across-action-cols', dedupD && dedupD.basis.startsWith('RISK_BASIS=1|') && dedupD.tier === 'GOVERNED', JSON.stringify(dedupD));

  // 路线 B 迁移：粗体子节标记不再为声明来源；改写为封闭语法 11 行，保留「11 文件升 deep」面。
  const rows11 = Array.from({ length: 11 }, (_, idx) => '| Modify | `src/mod-' + idx + '.js` |');
  const boldSectionPlan = ['# p', '## Files', '| 动作 | 文件 |', '|---|---|', ...rows11, '无工作区外副作用'].join('\n');
  let boldD;
  try { boldD = deriveRiskBasisFromPlan(boldSectionPlan, schema); } catch { boldD = null; }
  const boldDepth = boldD ? classifyReviewDepth(parseRiskBasis(boldD.basis), schema) : null;
  check('schema-bold-subsection-files-counts-deep',
    boldD && boldD.basis === 'RISK_BASIS=11|是|否|否|否' && boldD.tier === 'GOVERNED' && boldDepth && boldDepth.depth === 'deep',
    JSON.stringify({ boldD, boldDepth }));

  // Files 数据行动作格非空但无反引号路径 token——纯文本描述无法证明指向任何文件，
  //   必须落 files-action-cell-unparsed 原因并强制 GOVERNED（不静默丢弃降档）。
  {
    const textCell = [
      '# p', '## Files',
      '| 批次 | Modify | Create | Test |',
      '|---|---|---|---|',
      '| b | 修改计划文件 | 无 | 无 |',
      '无工作区外副作用',
    ].join('\n');
    const d = deriveSafe('schema-files-action-cell-unparsed-governed', textCell);
    check('schema-files-action-cell-unparsed-governed',
      d && d.tier === 'GOVERNED' && Array.isArray(d.reasons) && d.reasons.some((r) => String(r).includes('files-action-cell-unparsed')),
      JSON.stringify(d));
    // 对照：占位行（无/N/A 等）合法留空不升档；`**Test**：无` 散文行在封闭语法下判未解析，
    //   故改用占位行形态对照（路线 B：空单元格不再合法留空）。
    const blank = [
      '# p', '## Files',
      '| 动作 | 文件 |',
      '|---|---|',
      '| Modify | 无 |',
      '| Create | N/A |',
      '无工作区外副作用',
    ].join('\n');
    const db = deriveSafe('schema-files-blank-and-bold-test-not-unparsed', blank);
    check('schema-files-blank-and-bold-test-not-unparsed',
      db && Array.isArray(db.reasons) && !db.reasons.some((r) => String(r).includes('files-action-cell-unparsed')),
      JSON.stringify(db));
  }

  // 退化 lastWinsKey（仅含 ["op"]，缺失 clause 或 ctx.* 上下文身份键）必须被 schema 校验器拒绝。
  badSchemaCase('schema-last-wins-key-op-only-rejected', (s) => { s.executionTrace.lastWinsKey = ['op']; });
  badSchemaCase('schema-last-wins-key-missing-context-rejected', (s) => { s.executionTrace.lastWinsKey = ['clause', 'op', 'ctx.head']; });

  // 红夹具（路线 B）：伪表头/文件列方言行（批次表、文件列表）非唯一合法形态，
  //   不得静默丢弃降档；须落 files-action-cell-unparsed ⇒ GOVERNED。
  {
    const actionLabelRow = [
      '# p', '## Files',
      '| 批次 | Modify | Create | Test |',
      '|---|---|---|---|',
      '| b | `docs/a.md` | 无 | 无 |',
      '| 批次 | Modify | Create | Test |',
      '无工作区外副作用',
    ].join('\n');
    const d = deriveSafe('schema-files-action-label-row-not-header', actionLabelRow);
    check('schema-files-action-label-row-not-header',
      d && d.tier === 'GOVERNED' && Array.isArray(d.reasons) && d.reasons.some((r) => String(r).includes('files-action-cell-unparsed')),
      JSON.stringify(d));

    const fileLabelRow = [
      '# p', '## Files',
      '| 文件 | 用途 |',
      '|---|---|',
      '| `docs/a.md` | x |',
      '| 文件 | 用途 |',
      '无工作区外副作用',
    ].join('\n');
    const df = deriveSafe('schema-files-filecol-label-row-not-header', fileLabelRow);
    check('schema-files-filecol-label-row-not-header',
      df && df.tier === 'GOVERNED' && Array.isArray(df.reasons) && df.reasons.some((r) => String(r).includes('files-action-cell-unparsed')),
      JSON.stringify(df));

    // 文件列方言行（`| 文件 | src/auth.js |`）借分隔行结构证据伪表头身份时，
    //   路径既不入 fileSet 也不置未解析会静默少计文件误降档；路线 B 下整行判未解析 ⇒ GOVERNED。
    const fileColBareRow = [
      '# p', '## Files',
      '| 文件 | 用途 |',
      '|---|---|',
      '| `docs/a.md` | x |',
      '| 文件 | src/auth.js |',
      '|---|---|',
      '无工作区外副作用',
    ].join('\n');
    const dcb = deriveSafe('schema-files-filecol-bare-path-row-not-header', fileColBareRow);
    check('schema-files-filecol-bare-path-row-not-header',
      dcb && dcb.tier === 'GOVERNED' && Array.isArray(dcb.reasons) && dcb.reasons.some((r) => String(r).includes('files-action-cell-unparsed')),
      JSON.stringify(dcb));

    // 同一 Files 节内两张表格（其间无粗体/标题分隔）：第二张表的表头行（动作|文件）可再确认，
    //   不得误落数据行分支产生 files-action-cell-unparsed 强制 GOVERNED（过严方向）。
    const twoTables = [
      '# p', '## Files',
      '| 动作 | 文件 |',
      '|---|---|',
      '| Modify | `docs/a.md` |',
      '| 动作 | 文件 |',
      '|---|---|',
      '| Create | `docs/b.md` |',
      '无工作区外副作用',
    ].join('\n');
    const d2t = deriveSafe('schema-files-second-table-header-with-separator-not-unparsed', twoTables);
    check('schema-files-second-table-header-with-separator-not-unparsed',
      d2t && d2t.tier === 'ROUTINE' && Array.isArray(d2t.reasons) && !d2t.reasons.some((r) => String(r).includes('files-action-cell-unparsed')) && d2t.basis === 'RISK_BASIS=2|否|否|否|否',
      JSON.stringify(d2t));

    // 对照（既有语义不回退）：伪表头行无分隔行回落时仍须落数据行分支判未解析
    //   ——上面 actionLabelRow/fileLabelRow 两夹具即此语义，此处不重复。
  }
}

// 主表「文件」列裸文本 + 英文散文逃逸——路线 B 封闭语法下文件列非文本 token 的行
//   （如 `| Modify | add retry helper module |`）判 files-action-cell-unparsed 强制 GOVERNED。
{
  const schemaF = g.loadGovernanceSchema ? g.loadGovernanceSchema() : null;
  const textCol = [
    '# p', '## Files',
    '| 动作 | 文件 |',
    '|---|---|',
    '| Modify | add retry helper module |',
    '无工作区外副作用',
  ].join('\n');
  let dCol;
  try { dCol = schemaF && g.deriveRiskBasisFromPlan ? g.deriveRiskBasisFromPlan(textCol, schemaF) : null; } catch { dCol = null; }
  check('schema-files-filecol-english-prose-governed',
    dCol && dCol.tier === 'GOVERNED' && Array.isArray(dCol.reasons) && dCol.reasons.some((r) => String(r).includes('files-action-cell-unparsed')),
    JSON.stringify(dCol));
  // 对照：封闭语法反引号路径正常抽取、不误升档。
  const textBare = textCol.replace('| Modify | add retry helper module |', '| Modify | `docs/a.md` |');
  let dBare;
  try { dBare = schemaF && g.deriveRiskBasisFromPlan ? g.deriveRiskBasisFromPlan(textBare, schemaF) : null; } catch { dBare = null; }
  check('schema-files-filecol-backtick-control',
    dBare && dBare.basis === 'RISK_BASIS=1|否|否|否|否' && dBare.tier === 'ROUTINE'
    && !(Array.isArray(dBare.reasons) && dBare.reasons.some((r) => String(r).includes('files-action-cell-unparsed'))),
    JSON.stringify(dBare));
}

// ledger-nonzero-go-forbidden 的「末次有效裁决」语义（经真实 schema + 执行器联合实跑）——
//   动态导入 + null 降级：执行器缺失时各断言自然响红（契约缺失），不让链接期崩溃伪造假红。
{
  const ex = await import('./schema-rule-executor.mjs').catch(() => null);
  const ruleId = 'schema-rule-ledger-nonzero-go-forbidden';
  const ledgerHits = (text) => {
    if (!ex || !schema || typeof ex.evaluateSchemaRules !== 'function') return null;
    return ex.evaluateSchemaRules([{ path: 'pr-review.md', text }], { schema })
      .some((v) => v.id === ruleId);
  };
  check('schema-ledger-last-nogo-after-go-passes', ledgerHits('LEDGER_SCAN=3\nVERDICT: GO\nVERDICT: NO-GO\n') === false, '(a) 旧 GO 行后被 NO-GO 覆盖＋非零 LEDGER_SCAN：末次非 GO，本规则不得拦');
  check('schema-ledger-last-go-after-nogo-red', ledgerHits('LEDGER_SCAN=3\nVERDICT: NO-GO\nVERDICT: GO\n') === true, '(b) NO-GO 后再接 GO＋非零 LEDGER_SCAN：末次 GO 必须记违规');
  check('schema-ledger-single-go-red', ledgerHits('LEDGER_SCAN=3\nVERDICT: GO\n') === true, '(c) 单 GO＋非零 LEDGER_SCAN 必须记违规');
  check('schema-ledger-fenced-go-not-last-verdict', ledgerHits('VERDICT: NO-GO\n```\nVERDICT: GO\n```\nLEDGER_SCAN=3\n') === false, '(d) 围栏内旧 GO 行不参与末次判定');
  // 末次有效裁决语义按 rule.id 收窄，不得套用于其他 forbidden_cooccurrence 规则 ——
  //   自定义共现规则（first/second 与 VERDICT 行无关）维持原顺序无关共现判定：共现成立即违规，
  //   文本里存在 VERDICT: NO-GO/GO 都不影响；旧实现无条件套用末次裁决 → `A\nB\nVERDICT: NO-GO`
  //   被误放行。夹具走内联自定义 schema（真实 schema 仅含 ledger 一条共现规则，无法覆盖该面）。
  const customHits = (text) => {
    if (!ex || typeof ex.evaluateSchemaRules !== 'function') return null;
    return ex.evaluateSchemaRules([{ path: 'x.md', text }], {
      schema: { ruleExecutor: { rules: [{ id: 'custom-ab-forbidden', kind: 'forbidden_cooccurrence', scope: '.*', first: '^A$', second: '^B$', msg: 'A and B are mutually exclusive' }] } },
    }).some((v) => v.id === 'schema-rule-custom-ab-forbidden');
  };
  check('schema-custom-cooccurrence-ignores-last-nogo', customHits('A\nB\nVERDICT: NO-GO\n') === true, '(e) 非 ledger 自定义共现规则：共现成立＋末次 VERDICT: NO-GO 仍必须判违规');
  check('schema-custom-cooccurrence-ignores-last-go', customHits('A\nB\nVERDICT: GO\n') === true, '(f) 非 ledger 自定义共现规则：末次 VERDICT: GO 同样判违规（裁决行不参与判定）');
  check('schema-custom-cooccurrence-no-cooccurrence-green', customHits('A\nVERDICT: NO-GO\n') === false, '(g) 仅 A 无 B 不共现：不得凭空违规');
}

// 解析异常分支保留已解析事实：actionCellUnparsed 分支无条件回落 'RISK_BASIS=0|是|否|是|否'，
//   已解析出的文件数与跨模块事实在 basis 中丢失（11 路径 + 1 未解析行的计划不再判 deep）。
//   路线 B 迁移：改写为封闭语法 11 合法行 + 1 未解析行，保留「异常分支保留已解析文件数」面。
{
  const elevenPlusUnparsed = [
    '# p', '## Files',
    '| 动作 | 文件 |',
    '|---|---|',
    ...Array.from({ length: 11 }, (_, idx) => '| Modify | `docs/' + String.fromCharCode(97 + idx) + '.md` |'),
    '| Modify | 修改计划文件 |',
    '无工作区外副作用',
  ].join('\n');
  const d = deriveSafe('schema-parse-anomaly-preserves-file-count', elevenPlusUnparsed);
  const dd = d ? classifyReviewDepth(parseRiskBasis(d.basis), schema) : null;
  check('schema-parse-anomaly-preserves-file-count',
    d && Array.isArray(d.reasons) && d.reasons.some((r) => String(r).includes('files-action-cell-unparsed'))
      && d.tier === 'GOVERNED' && d.basis.startsWith('RISK_BASIS=11|')
      && dd && dd.depth === 'deep',
    JSON.stringify({ d, dd }));
}

// 单 token 裸路径（Makefile/Dockerfile/LICENSE 等无反引号、非占位符）无法证明指向文件，
//   须判 files-action-cell-unparsed 强制 GOVERNED；占位符（无/N/A/- 等）豁免不变。
//   路线 B 迁移：文件列裸 token 行（无 SPAN）即未解析形态。
{
  const bareToken = [
    '# p', '## Files',
    '| 批次 | Modify | Create | Test |',
    '|---|---|---|---|',
    '| 1 | `docs/a.md` | Makefile | 无 |',
    '无工作区外副作用',
  ].join('\n');
  const d = deriveSafe('schema-bare-token-cell-unparsed-governed', bareToken);
  check('schema-bare-token-cell-unparsed-governed',
    d && d.tier === 'GOVERNED' && Array.isArray(d.reasons) && d.reasons.some((r) => String(r).includes('files-action-cell-unparsed')),
    JSON.stringify(d));
  // 纯文档夹具 ROUTINE 结果不伤：反引号路径格照常抽取、不误升档（路线 B 封闭行）。
  const docKeep = deriveSafe('schema-routine-doc-fixture-not-hurt', [
    '# p', '## Files',
    '| 动作 | 文件 |',
    '|---|---|',
    '| Modify | `docs/a.md` |',
    '无工作区外副作用',
  ].join('\n'));
  check('schema-routine-doc-fixture-not-hurt',
    docKeep && docKeep.tier === 'ROUTINE' && docKeep.basis === 'RISK_BASIS=1|否|否|否|否'
      && !(Array.isArray(docKeep.reasons) && docKeep.reasons.some((r) => String(r).includes('files-action-cell-unparsed'))),
    JSON.stringify(docKeep));
}

// html_block 吞并区过采集方向（正向钉住）：声明只在 `<div>` 续行内时仍采纳，
//   代码文件 → GOVERNED。防未来续行分类漂移成漏采（渲染不可见 ≠ 不采纳）。
{
  const swallow = '<div>\n## Files\n\n| Modify | `src/x.js` |\n|---|---|\n</div>\n';
  const d = deriveSafe('html-block-swallow-overcollect', swallow);
  check('html-block-swallow-overcollect-governed', d && d.tier === 'GOVERNED' && d.basis === 'RISK_BASIS=1|是|是|是|否',
    JSON.stringify(d));
}

// —— 统一 corpus 双轨回归：公共四字段契约期望（dev 消费 canonical core 后与 MCP 同源）——
for (const c of RISK_CORPUS) {
  const d = deriveSafe('corpus:' + c.name, c.plan);
  const got = d ? { basis: d.basis, tier: d.tier, mismatch: d.mismatch, reasons: d.reasons } : null;
  check('corpus:' + c.name,
    JSON.stringify(got) === JSON.stringify(c.expect),
    'got=' + JSON.stringify(got) + ' want=' + JSON.stringify(c.expect));
}

console.log(failures === 0 ? 'GOVERNANCE-SCHEMA-SELFTEST ALL OK' : 'GOVERNANCE-SCHEMA-SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
