// checks/plan-governor-ast-split-selftest.mjs — 快速模式 AST 分层自检（计划 20261226221215 Task 3）。
// 契约：快速模式（ROUTINE）仍经 Plan Governor 权限/租约/受控写/命令闸，但 require
//   plan-governor.js 与 deriveRiskTierFast 快速路径均不得加载重型模块
//   mcp/plan-governor-ast.cjs（CommonMark + IR 适配层）；GOVERNED/全文推导才懒加载。
// 观测面＝干净子进程 require.cache（同进程缓存污染不可断言）；行为对账锚定 dev 侧
//   deriveRiskBasisFromPlan（与 risk-tier-parity-selftest 同规则单源）。
// 触发域：plan-governor.js / build-agents.mjs 风险块 / AST 模块生成任一改动；不该触发域：其余。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { deriveRiskBasisFromPlan, loadGovernanceSchema } from './governance-schema.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const SERVER = path.join(root, 'mcp', 'plan-governor.js');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

const FQ = '`';
const routinePlan = [
  'RISK_BASIS=1|否|否|否|否', '', '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
  '| Modify | ' + FQ + 'docs/a.md' + FQ + ' |', '', '无工作区外副作用', '',
].join('\n');
const governedPlan = [
  'RISK_BASIS=16|是|否|否|是', '', '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
  '| Modify | ' + FQ + 'mcp/plan-governor.js' + FQ + ' |', '', '无工作区外副作用', '',
].join('\n');
const lyingPlan = [
  'RISK_BASIS=1|否|否|否|否', '', '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
  '| Modify | ' + FQ + 'docs/a.md' + FQ + ' |', '| Create | ' + FQ + 'docs/b.md' + FQ + ' |',
  '| Modify | ' + FQ + 'docs/c.md' + FQ + ' |', '| Create | ' + FQ + 'docs/d.md' + FQ + ' |',
  '', '无工作区外副作用', '',
].join('\n');

// —— 1) 文本面：plan-governor.js 零内联解析器（vendor/适配层已迁入 AST 模块）——
const governorSrc = fs.readFileSync(SERVER, 'utf8');
check('governor-no-inline-parser',
  !governorSrc.includes('var CM_IMPL') && !governorSrc.includes('var MD_PARSE_IMPL')
    && !governorSrc.includes('commonmark 0.31.2'),
  'plan-governor.js 仍内联 vendor/解析器正文');

// —— 2) 干净子进程 require.cache 观测（每场景独立子进程，缓存不共享）——
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ast-split-selftest-'));
try {
  const childScript = [
    "const pg = require(process.argv[3]);",
    "const mode = process.argv[2];",
    "const astLoaded = () => Object.keys(require.cache).some((k) => k.split(/[\\\\/]/).join('/').endsWith('plan-governor-ast.cjs'));",
    "const routinePlan = ['RISK_BASIS=1|否|否|否|否','','## Files','','| 动作 | 文件 |','| --- | --- |','| Modify | `docs/a.md` |','','无工作区外副作用',''].join('\\n');",
    "const governedPlan = ['RISK_BASIS=16|是|否|否|是','','## Files','','| 动作 | 文件 |','| --- | --- |','| Modify | `mcp/plan-governor.js` |','','无工作区外副作用',''].join('\\n');",
    "if (mode === 'require') process.exit(astLoaded() ? 1 : 0);",
    "if (mode === 'fast') {",
    "  const r = pg.deriveRiskTierFast(routinePlan);",
    "  if (!r || r.tier !== 'ROUTINE' || r.mismatch !== false) { console.log('FAST-FAIL ' + JSON.stringify(r)); process.exit(1); }",
    "  process.exit(astLoaded() ? 1 : 0);",
    "}",
    "if (mode === 'fallback') {",
    "  if (pg.deriveRiskTierFast(governedPlan) !== null) { console.log('GOVERNED-NOT-FALLBACK'); process.exit(1); }",
    "  const r = pg.deriveRiskTierFromPlan(governedPlan);",
    "  if (!r || r.tier !== 'GOVERNED') { console.log('FULL-FAIL ' + JSON.stringify(r)); process.exit(1); }",
    "  process.exit(astLoaded() ? 0 : 1);",
    "}",
    "if (mode === 'heavy') {",
    "  const r = pg.deriveRiskTierFromPlan(governedPlan);",
    "  if (!r || r.tier !== 'GOVERNED') { console.log('FULL-FAIL ' + JSON.stringify(r)); process.exit(1); }",
    "  process.exit(astLoaded() ? 0 : 1);",
    "}",
    "process.exit(2);",
  ].join('\n');
  const scriptFile = path.join(tmp, 'ast-split-child.cjs');
  fs.writeFileSync(scriptFile, childScript, 'utf8');
  const runChild = (mode) => spawnSync(process.execPath, [scriptFile, mode, SERVER], { encoding: 'utf8', timeout: 60000 });
  const req = runChild('require');
  check('ast-split-require-no-heavy-load', req.status === 0, 'status=' + req.status + ' ' + String(req.stdout || '').trim() + ' ' + String(req.stderr || '').trim());
  const fast = runChild('fast');
  check('ast-split-fast-routine-no-heavy-load', fast.status === 0, 'status=' + fast.status + ' ' + String(fast.stdout || '').trim() + ' ' + String(fast.stderr || '').trim());
  const fb = runChild('fallback');
  check('ast-split-governed-fallback-lazy-loads', fb.status === 0, 'status=' + fb.status + ' ' + String(fb.stdout || '').trim() + ' ' + String(fb.stderr || '').trim());
  const heavy = runChild('heavy');
  check('ast-split-heavy-loads-ast', heavy.status === 0, 'status=' + heavy.status + ' ' + String(heavy.stdout || '').trim() + ' ' + String(heavy.stderr || '').trim());
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// —— 3) 进程内行为对账：快速路径与全文推导 vs dev 侧 deriveRiskBasisFromPlan ——
const schema = loadGovernanceSchema(root);
const pg = createRequire(import.meta.url)(SERVER);
const common = (o) => (o ? { basis: o.basis, tier: o.tier, mismatch: o.mismatch, reasons: o.reasons } : null);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
{
  const devRoutine = deriveRiskBasisFromPlan(routinePlan, schema);
  const fastRoutine = pg.deriveRiskTierFast(routinePlan);
  check('fast-routine-matches-dev', !!fastRoutine && eq(common(fastRoutine), common(devRoutine))
    && fastRoutine.declared === '1|否|否|否|否',
    'fast=' + JSON.stringify(fastRoutine) + ' dev=' + JSON.stringify(devRoutine));
  const devGoverned = deriveRiskBasisFromPlan(governedPlan, schema);
  const fullGoverned = pg.deriveRiskTierFromPlan(governedPlan);
  check('heavy-governed-matches-dev', !!fullGoverned && eq(common(fullGoverned), common(devGoverned)),
    'mcp=' + JSON.stringify(fullGoverned) + ' dev=' + JSON.stringify(devGoverned));
  // 声明说谎（声明 1 件、Files 4 件）：快速路径必须回退，全文推导判 mismatch GOVERNED（不洗白）。
  check('fast-lying-declaration-falls-back', pg.deriveRiskTierFast(lyingPlan) === null,
    'lying plan 未回退');
  const fullLying = pg.deriveRiskTierFromPlan(lyingPlan);
  const devLying = deriveRiskBasisFromPlan(lyingPlan, schema);
  check('lying-declaration-governed-mismatch', !!fullLying && fullLying.tier === 'GOVERNED' && fullLying.mismatch === true
    && eq(common(fullLying), common(devLying)),
    'mcp=' + JSON.stringify(fullLying) + ' dev=' + JSON.stringify(devLying));
  // 缺参/非法声明：快速路径回退，AST 仍只在全文推导时加载（进程内缓存已由上方 heavy 触发，不再断言）。
  check('fast-missing-declaration-falls-back', pg.deriveRiskTierFast('# p\n\n## Files\n\n| Modify | ' + FQ + 'docs/a.md' + FQ + ' |\n\n无工作区外副作用\n') === null);
  check('fast-invalid-declaration-falls-back', pg.deriveRiskTierFast('RISK_BASIS=1|yes|否|否|否\n\n## Files\n\n| Modify | ' + FQ + 'docs/a.md' + FQ + ' |\n\n无工作区外副作用\n') === null);
  // 零真实文件：声明 0|否|否|否|否 且 Files 表仅占位行 → 全文推导判 no-files-resolved GOVERNED，
  //   快速路径必须回退（不以零文件声明洗白），与 dev 侧全等。
  const zeroPlan = [
    'RISK_BASIS=0|否|否|否|否', '', '## Files', '', '| 动作 | 文件 |', '| --- | --- |',
    '| Test | N/A |', '', '无工作区外副作用', '',
  ].join('\n');
  check('fast-zero-files-falls-back', pg.deriveRiskTierFast(zeroPlan) === null, '零文件声明未回退');
  const fullZero = pg.deriveRiskTierFromPlan(zeroPlan);
  const devZero = deriveRiskBasisFromPlan(zeroPlan, schema);
  check('zero-files-governed-parity', !!fullZero && fullZero.tier === 'GOVERNED'
    && fullZero.reasons.includes('no-files-resolved') && eq(common(fullZero), common(devZero)),
    'mcp=' + JSON.stringify(fullZero) + ' dev=' + JSON.stringify(devZero));
}

// —— 4) 权限面基线快照：拆分不得减少导出（ALLOW/DENY/FORBIDDEN 键集与命令闸面保持）——
const PERMISSION_EXPORT_BASELINE = [
  'auditCommand', 'deriveGateType', 'validateReportSemantics',
  'deriveRiskTierFast', 'deriveRiskTierFromPlan',
  'riskFencePairs', 'riskMaskComments', 'riskVisibleText', 'riskParseIssues',
  'riskUnclosedMask', 'riskBodyUnparsable',
  'ALLOW_KEYS', 'DENY_KEYS', 'FORBIDDEN_KEYS', 'PWSH_CMDLET_PREFIXES',
  'effectiveAllowKeys', 'effectiveDenyKeys',
  'acquireScopedLock', 'releaseScopedLock', 'quarantineScopedLock',
  'enforceActiveLeaseHolder', 'loadPolicy', 'signPolicy', 'canonicalPolicy', 'verifyLockfileHash',
  'resolveShellForCommand', 'sanitizedGitEnv', 'expandVerifyTargets',
];
const missingExports = PERMISSION_EXPORT_BASELINE.filter((k) => !(k in pg));
check('permission-exports-not-reduced', missingExports.length === 0, '缺导出: ' + missingExports.join(','));
check('permission-keysets-nonempty',
  Array.isArray(pg.ALLOW_KEYS) && pg.ALLOW_KEYS.length > 0
    && Array.isArray(pg.DENY_KEYS) && pg.DENY_KEYS.length > 0
    && Array.isArray(pg.FORBIDDEN_KEYS) && pg.FORBIDDEN_KEYS.length > 0,
  'ALLOW_KEYS=' + (pg.ALLOW_KEYS || []).length + ' DENY_KEYS=' + (pg.DENY_KEYS || []).length + ' FORBIDDEN_KEYS=' + (pg.FORBIDDEN_KEYS || []).length);

console.log(failures === 0 ? 'PLAN-GOVERNOR-AST-SPLIT-SELFTEST ALL OK' : 'PLAN-GOVERNOR-AST-SPLIT-SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
