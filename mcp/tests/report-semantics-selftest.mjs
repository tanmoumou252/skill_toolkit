// mcp/tests/report-semantics-selftest.mjs — validate_report_semantics 值语义判定矩阵（只读纯函数直驱）。
// 契约单源：spec/anchor-library/report-value-semantics.md；判定器实现在 mcp/plan-governor.js
// （require.main 守卫保证 require 不启动服务器，先例：state-contract-selftest / verify-commit-closure-helper-selftest）。
// 期望值一律溯源契约锚与现役 spec 契约源，不抄录实现输出。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const governor = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plan-governor.js'));

let fail = 0;
function check(name, fn) {
  try { fn(); console.log('OK   ' + name); }
  catch (error) { fail += 1; console.log('FAIL ' + name + ' :: ' + String(error && error.message || error)); }
}

// 目标契约接口在场守卫：缺席即 TypeError（契约缺失真红类），杜绝「未实现却静默绿」。
function rs(args) {
  assert.equal(typeof governor.validateReportSemantics, 'function',
    'governor.validateReportSemantics is not a function — 目标契约接口缺席');
  return governor.validateReportSemantics(args);
}

// —— 夹具构造器 ——
function shadowReport(o) {
  const x = o || {};
  const lines = ['# Shadow 对账报告', ''];
  if (x.head) lines.push(x.head, '');
  if (x.attackLines) lines.push(x.attackLines, '');
  if (x.eList) lines.push(x.eList, '');
  if (x.probe) lines.push(x.probe, '');
  if (x.attacks !== null) lines.push('ATTACKS=' + (x.attacks === undefined ? '' : x.attacks));
  lines.push('PENETRATIONS=' + (x.pen === undefined ? 0 : x.pen));
  if (x.verdict !== null) lines.push('VERDICT: ' + (x.verdict === undefined ? 'GO' : x.verdict));
  if (x.shadow !== null) lines.push('SHADOW_PASS=' + (x.shadow === undefined ? 'done' : x.shadow));
  return lines.join('\n') + '\n';
}
function prReport(o) {
  const x = o || {};
  const lines = ['# PR 复审报告', ''];
  if (x.verdict !== null) lines.push('VERDICT: ' + (x.verdict === undefined ? 'GO' : x.verdict));
  if (x.rework) lines.push('REWORK=' + x.rework);
  if (x.semantic) lines.push('SEMANTIC_PASS=' + x.semantic);
  if (x.truth) lines.push('TRUTH_PASS=' + x.truth);
  return lines.join('\n') + '\n';
}
function planDoc(o) {
  const x = o || {};
  const lines = ['# 主计划', ''];
  if (x.riskBasis) lines.push('RISK_BASIS=' + x.riskBasis);
  if (x.na) lines.push('本计划无新增/修改拒绝面，ATTACK_SURFACE=N/A。');
  if (x.enforcementHint) lines.push('Files：Modify `mcp/plan-governor.js`（执法面）。');
  return lines.join('\n') + '\n';
}
const TMP_DIRS = [];
function tmpWorkspace(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'report-sem-selftest-'));
  TMP_DIRS.push(root);
  for (const rel of Object.keys(files || {})) {
    const p = path.join(root, '.kilo', 'plans', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, '# fixture\n');
  }
  return root;
}
process.on('exit', () => {
  for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* 回收失败不阻塞 */ } }
});
function gatesOf(res) { return res.gates || {}; }

// —— A. 接口在场与输出形状 ——
check('report-semantics-export-present', () => {
  assert.equal(typeof governor.validateReportSemantics, 'function');
});
check('report-semantics-output-shape', () => {
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }) });
  assert.equal(res.pass, true);
  assert.equal(res.role, 'pr-reviewer');
  assert.ok(Array.isArray(res.violations));
  assert.ok(Array.isArray(res.chainViolations));
  assert.ok(gatesOf(res).enabled.length > 0);
});

// —— B. ① partial×GO（三闸） ——
check('pass-go-shadow-done-clean', () => {
  // 非执法计划＋ATTACK_SURFACE=N/A＋ATTACKS=0×GO 属②豁免域：本夹具只核①不红。
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, shadow: 'done', verdict: 'GO' }), planText: planDoc({ na: true }) });
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});
check('pass-partial-go-shadow-red', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, shadow: 'partial:⑮缺项', verdict: 'GO', attackLines: '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截' }), planText: planDoc({}) });
  const hits = res.violations.filter((v) => v.gate === 'pass-partial-go');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
  assert.ok(hits[0].line >= 1, '违规须带行号');
  assert.equal(res.pass, false);
});
check('pass-partial-nogo-not-triggered', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, shadow: 'partial:缺项', verdict: 'NO-GO', attackLines: '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0);
});
check('pass-partial-go-semantic-red', () => {
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'partial:缺第二问', truth: 'done', verdict: 'GO' }) });
  const hits = res.violations.filter((v) => v.gate === 'pass-partial-go');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
  assert.ok(hits[0].line >= 1);
});
check('pass-partial-go-truth-red', () => {
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'partial:缺回滚表', verdict: 'GO' }) });
  const hits = res.violations.filter((v) => v.gate === 'pass-partial-go');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
});
check('pass-partial-go-fence-masked', () => {
  const report = prReport({ semantic: 'done', truth: 'done', verdict: 'GO' }) + '\n```markdown\nSEMANTIC_PASS=partial:围栏内示例\nTRUTH_PASS=partial:围栏内示例\nVERDICT: GO\n```\n';
  const res = rs({ role: 'pr-reviewer', reportText: report });
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, JSON.stringify(res.violations));
});
check('stray-out-of-domain-reverts-to-last-legal', () => {
  // 值域外 SHADOW_PASS 行不成为生效值（退回末个合法行 done）→ ①不红；退回语义逐行报号 → stray 红。
  const report = shadowReport({ attacks: 2, shadow: 'done', verdict: 'GO', attackLines: '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截' }) + 'SHADOW_PASS=maybe\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, JSON.stringify(res.violations));
  const strays = res.violations.filter((v) => v.gate === 'stray-line');
  assert.equal(strays.length, 1, JSON.stringify(res.violations));
  assert.ok(strays[0].line >= 1, 'stray 须报行号');
});
check('comment-masked-verdict-not-effective', () => {
  // D2：注释内 VERDICT 在渲染 markdown 不可见——不得成为生效值（修复前 reportSemLineView
  // 围栏盲注释 → 注释内 GO 使 isGo 真 → pass-partial-go 误报 = 红）。与 dev 侧 F11 掩注释同契约。
  const report = ['<!--', 'VERDICT: GO', '-->', 'ATTACKS=1', 'PENETRATIONS=0', 'SHADOW_PASS=partial:缺项',
    '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截'].join('\n') + '\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, JSON.stringify(res.violations));
});
check('comment-masked-out-of-domain-not-stray', () => {
  // D2：注释内值域外 VERDICT 不得触发 stray（修复前 stray 消费 raw → 误报 = 红）。
  const report = ['<!--', 'VERDICT: MAYBE', '-->', 'ATTACKS=1', 'PENETRATIONS=0', 'SHADOW_PASS=done',
    '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截',
    'VERDICT: NO-GO'].join('\n') + '\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0, JSON.stringify(res.violations));
});

// —— C. ② 零发现 GO ——
check('zero-attack-go-red', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText: planDoc({}) });
  const hits = res.violations.filter((v) => v.gate === 'zero-attack-go');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
  assert.equal(res.pass, false);
});
check('zero-attack-go-na-exempt-non-enforcement', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText: planDoc({ na: true }) });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 0, JSON.stringify(res.violations));
  assert.equal(res.pass, true);
});
check('zero-attack-go-enforcement-denies-exempt', () => {
  // 执法类计划（提及执法面路径）即使声明 ATTACK_SURFACE=N/A 也不豁免。
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText: planDoc({ na: true, enforcementHint: true }) });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 1, JSON.stringify(res.violations));
});
check('zero-attack-go-enforcement-backslash-path-denies-exempt', () => {
  // 执法面路径提及须先统一分隔符：mcp\plan-governor.js（反斜杠）不得借 N/A 豁免。
  const planText = '# 主计划\n\n本计划无新增/修改拒绝面，ATTACK_SURFACE=N/A。\nFiles：Modify `mcp\\plan-governor.js`（执法面）。\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 1, JSON.stringify(res.violations));
});
check('zero-attack-go-prose-mention-not-exempt', () => {
  // ATTACK_SURFACE=N/A 散文引用（非正式声明子句形态）不构成豁免声明 → 零攻击×GO 仍判红。
  const planText = '# 主计划\n\n审查者不得借 ATTACK_SURFACE=N/A 豁免；见契约源。\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 1, JSON.stringify(res.violations));
});
check('zero-attack-go-negation-not-exempt', () => {
  // 否定说明（本计划不声明 ATTACK_SURFACE=N/A）不构成豁免声明 → 仍判红。
  const planText = '# 主计划\n\n本计划不声明 ATTACK_SURFACE=N/A。\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 1, JSON.stringify(res.violations));
});
check('zero-attack-go-formal-declaration-still-exempt', () => {
  // 正式声明子句形态（声明：ATTACK_SURFACE=N/A）仍获豁免——修复不得收窄合法声明面。
  const planText = '# 主计划\n\n声明：ATTACK_SURFACE=N/A\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 0, JSON.stringify(res.violations));
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});
check('zero-attack-go-codespan-continuation-not-exempt', () => {
  // 跨行 CodeSpan 延续行（无反引号裸内容）含 ATTACK_SURFACE=N/A 不构成正式声明：
  //   声明前缀须来自 Text 节点（#2 RepresentationConfusion）。当前 hasNa 对派生 e.text
  //   跑正则会误豁免 → zero-attack-go 漏报（红）。
  const planText = '# 主计划\n\n`code span opens\nATTACK_SURFACE=N/A\nclosing span`\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 1, JSON.stringify(res.violations));
  assert.equal(res.pass, false);
});
check('zero-attack-go-text-declaration-with-codespan-still-exempt', () => {
  // 声明在 Text 节点、行内另有 CodeSpan 时仍获豁免（修复不得收窄合法声明面）。
  const planText = '# 主计划\n\n本计划声明 ATTACK_SURFACE=N/A，见 `code`。\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 0, JSON.stringify(res.violations));
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});
check('zero-finding-escalated-go-red', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 3, verdict: 'GO', attackLines: '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=3 | 类别=x | 靶点=c:3 | 构造=y | 探针=z | 判定=拦截', probe: 'ZERO_FINDING_ESCALATED' }), planText: planDoc({}) });
  const hits = res.violations.filter((v) => v.gate === 'zero-finding-escalated-go');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
});
check('zero-finding-escalated-fence-masked', () => {
  const report = shadowReport({ attacks: 3, verdict: 'GO', attackLines: '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=3 | 类别=x | 靶点=c:3 | 构造=y | 探针=z | 判定=拦截' }) + '```\nZERO_FINDING_ESCALATED\n```\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-finding-escalated-go').length, 0, JSON.stringify(res.violations));
});
check('zero-attack-nogo-not-triggered', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'NO-GO' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 0);
});

// —— D. ③ 台账实数对账 ——
const ATK1 = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截';
const ATK2 = '- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截';
check('reconcile-match-clean', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2 }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => ['attack-count-mismatch', 'attack-dialect-mixed', 'attack-seq-duplicate', 'ledger-section-missing'].includes(v.gate)).length, 0, JSON.stringify(res.violations));
});
check('reconcile-mismatch-red', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 3, attackLines: ATK1 + '\n' + ATK2 }), planText: planDoc({}) });
  const hits = res.violations.filter((v) => v.gate === 'attack-count-mismatch');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
  assert.ok(hits[0].line >= 1);
});
check('reconcile-self-declared-red', () => {
  // 声明 ATTACKS=2 而零登记行：对账不等即红（自声明形态被同一闸覆盖）。
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2 }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'attack-count-mismatch').length, 1, JSON.stringify(res.violations));
});
check('reconcile-dialect-mixed-red', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, attackLines: ATK1 + '\n| A-2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截 |' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'attack-dialect-mixed').length, 1, JSON.stringify(res.violations));
});
check('reconcile-table-dialect-clean', () => {
  const lines = '| A-1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截 |\n| A-2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截 |';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, attackLines: lines }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => ['attack-count-mismatch', 'attack-dialect-mixed'].includes(v.gate)).length, 0, JSON.stringify(res.violations));
});
check('reconcile-seq-duplicate-red', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, attackLines: ATK1 + '\n- 攻击行: 序号=1 | 类别=x | 靶点=c:3 | 构造=y | 探针=z | 判定=拦截' }), planText: planDoc({}) });
  const hits = res.violations.filter((v) => v.gate === 'attack-seq-duplicate');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
  assert.ok(hits[0].line >= 1);
});
check('reconcile-fail-closed-sentinel', () => {
  // 执法类计划＋无登记攻击行＋无 ATTACKS= 声明行 → fail-closed 拒收。
  const report = shadowReport({ attacks: null, attackLines: null });
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({ enforcementHint: true }) });
  assert.equal(res.violations.filter((v) => v.gate === 'ledger-section-missing').length, 1, JSON.stringify(res.violations));
});
check('reconcile-pr-domain-out-of-domain', () => {
  // 角色域路由：pr-reviewer 域③不在域（空触发域），即便报告含攻击行文本也不裁决。
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }) });
  assert.ok(gatesOf(res).outOfDomain.includes('ledger-reconcile'), JSON.stringify(gatesOf(res)));
  assert.equal(res.violations.filter((v) => v.gate === 'attack-count-mismatch').length, 0);
});

// —— E. ④ ECHO-RISK ——
check('echo-risk-missing-red', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, attackLines: ATK1, probe: 'PROBE=OFFLINE' }), planText: planDoc({}) });
  const hits = res.violations.filter((v) => v.gate === 'echo-risk-missing');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
  assert.ok(hits[0].line >= 1);
});
check('echo-risk-marked-clean', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, attackLines: ATK1, probe: 'PROBE=OFFLINE\nECHO-RISK' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 0, JSON.stringify(res.violations));
});
check('echo-risk-bracket-form-valid', () => {
  // 实样方言：全角括号引导说明的 PROBE=OFFLINE 独立行同样生效。
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, attackLines: ATK1, probe: 'PROBE=OFFLINE（实弹探针不可得，纸面判定）' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 1, JSON.stringify(res.violations));
});
check('echo-risk-prose-not-a-marker', () => {
  // 散文引用不生效：PROBE=OFFLINE 出现在长句中不是标记行 → ④不触发。
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, attackLines: ATK1, probe: '本报告说明：实弹不可得时标注 PROBE=OFFLINE 并加 ECHO-RISK 是契约要求。' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 0, JSON.stringify(res.violations));
});
check('echo-risk-fence-masked', () => {
  // 围栏内标记不生效：PROBE=OFFLINE/ECHO-RISK 均在围栏内 → 无生效标记 → ④不触发（围栏掩蔽对抗）。
  const report = shadowReport({ attacks: 1, attackLines: ATK1 }) + '```\nPROBE=OFFLINE\nECHO-RISK\n```\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 0, JSON.stringify(res.violations));
});
check('echo-risk-zero-attack-not-triggered', () => {
  // ATTACKS=0 时④不触发（零攻击由②封死）：OFFLINE×GO×ATTACKS=0×无 ECHO → 无④违规（②另有红）。
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO', probe: 'PROBE=OFFLINE' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 0, JSON.stringify(res.violations));
});

// —— F. ⑤ PEN 计数对账与逐项引用闸 ——
// 新方向（契约源 body-shared-plan-reviewer.md:166）：E 条目值引用其攻击行序号（序号=<n>/A-<n>）；
//   攻击行本身不要求反向标注 E 编号。校验方向为 E 条目 → 攻击行序号。
const ATK_PEN1 = '- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=击穿';
const ATK_PEN2 = '- 攻击行: 序号=3 | 类别=x | 靶点=c:3 | 构造=y | 探针=z | 判定=击穿';
const ELIST_23 = '| E2 | **Important** | 条目二 | 序号=2 |\n| E3 | **Minor** | 条目三 | 序号=3 |';
check('pen-exceeds-attacks-red', () => {
  // 击穿实数 2 > 声明 ATTACKS=1（物理不可能）→ pen-exceeds-attacks；PEN=2 与击穿实数一致避免 count-mismatch 干扰。
  const lines = ATK_PEN1 + '\n' + ATK_PEN2;
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 2, attackLines: lines, eList: ELIST_23 }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-exceeds-attacks'), JSON.stringify(res.violations));
});
check('pen-e-entry-citation-clean', () => {
  // 新方向正向：E 条目值引用其攻击行序号（序号=2），攻击行本身不携带 E 标注 → 合法零 pen-* 违规。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=击穿';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, pen: 1, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=2 |' }), planText: planDoc({}) });
  assert.equal(res.violations.some((v) => v.gate === 'pen-without-e-citation'), false, JSON.stringify(res.violations));
  assert.equal(res.violations.some((v) => v.gate === 'pen-citations-insufficient'), false, JSON.stringify(res.violations));
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});
check('pen-count-mismatch-zero-declaration-red', () => {
  // 声明 PENETRATIONS=0 但实际有击穿行 → 声明与击穿实数不符；E 条目按新方向引用攻击行序号。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=击穿';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 0, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=1 |' }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-count-mismatch'), JSON.stringify(res.violations));
});
check('pen-citation-clean', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 3, pen: 2, attackLines: ATK1 + '\n' + ATK_PEN1 + '\n' + ATK_PEN2, eList: ELIST_23 }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate.startsWith('pen-')).length, 0, JSON.stringify(res.violations));
  assert.equal(res.pass, true);
});
check('pen-citation-unregistered-red', () => {
  // E 条目引用未登记攻击行序号 99（攻击行只有序号 1/2）→ pen-citation-unregistered。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=击穿';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, pen: 1, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=99 |' }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-citation-unregistered'), JSON.stringify(res.violations));
});
check('pen-citation-dangling-red', () => {
  // E 条目引用已登记攻击行 1（拦截行），击穿行 2/3 无 E 条目引用 → 去重已登记引用数 1 < 击穿实数 2。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=击穿\n- 攻击行: 序号=3 | 类别=x | 靶点=c:3 | 构造=y | 探针=z | 判定=击穿';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 3, pen: 2, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=1 |' }), planText: planDoc({}) });
  assert.equal(res.violations.some((v) => v.gate === 'pen-citation-unregistered'), false, JSON.stringify(res.violations));
  assert.ok(res.violations.some((v) => v.gate === 'pen-citations-insufficient'), JSON.stringify(res.violations));
});
check('pen-breach-uncovered-red', () => {
  // E 条目引用已登记但非击穿的攻击行（序号=2 拦截），击穿行（序号=1）未被任何 E 条目引用 → 引用非击穿行不得抵扣缺失的击穿引用。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=击穿\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=拦截';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, pen: 1, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=2 |' }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-citations-insufficient'), JSON.stringify(res.violations));
  assert.equal(res.pass, false);
});
check('pen-dedup-insufficient-red', () => {
  // 新方向：E 条目未引用任何攻击行序号 → citedSeqs 空 → 去重已登记引用数 0 < 击穿实数 2 → 红。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截\n- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=击穿（→E1）\n- 攻击行: 序号=3 | 类别=x | 靶点=c:3 | 构造=y | 探针=z | 判定=击穿（→E1）';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 3, pen: 2, attackLines: lines, eList: '| E1 | **Minor** | 条目一 |' }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-citations-insufficient'), JSON.stringify(res.violations));
});
check('pen-attack-row-missing-or-invalid-verdict-fail-closed', () => {
  // 攻击行判定字段缺失或值域外（契约闭集 击穿|拦截|仅推演）不得静默算「非击穿」——
  //   否则 PENETRATIONS=0 可对账通过、E 引用闸不触发（fail-open）。修复前无违规＝红。
  const bad = [
    '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z',
    '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=未知词',
  ];
  for (const row of bad) {
    const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 0, attackLines: row }), planText: planDoc({}) });
    assert.ok(res.violations.some((v) => v.gate === 'attack-verdict-unknown'),
      row + ' 须判 attack-verdict-unknown: ' + JSON.stringify(res.violations));
  }
  // 表格方言同样覆盖。
  const table = '| A-1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z |';
  const resT = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 0, attackLines: table }), planText: planDoc({}) });
  assert.ok(resT.violations.some((v) => v.gate === 'attack-verdict-unknown'), JSON.stringify(resT.violations));
});
check('pen-breach-field-only-no-whole-row-search', () => {
  // 击穿实数只认「判定」字段：构造/探针/说明列出现“击穿”不得计数；判定字段非“击穿”也不得计数。
  const lines = [
    '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=击穿模板 | 探针=z | 判定=拦截',
    '- 攻击行: 序号=2 | 类别=x | 靶点=b:2 | 构造=y | 探针=击穿回执 | 判定=仅推演',
  ].join('\n');
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, pen: 0, attackLines: lines }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pen-count-mismatch').length, 0, JSON.stringify(res.violations));
});
check('pen-breach-table-field-only', () => {
  // 表格方言同样只认判定字段：其他字段出现“击穿”不得计数，判定格精确“击穿”才计数。
  const lines = [
    '| A-1 | 类别=x | 靶点=a:1 | 构造=击穿模板 | 探针=z | 判定=拦截 |',
    '| A-2 | 类别=x | 靶点=b:2 | 构造=y | 探针=z | 判定=击穿 |',
  ].join('\n');
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, pen: 1, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=2 |' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pen-count-mismatch').length, 0, JSON.stringify(res.violations));
});
check('pen-zero-not-triggered', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, pen: 0, attackLines: ATK1 + '\n' + ATK2 }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate.startsWith('pen-')).length, 0);
});
check('pen-verdict-span-internal-pipe-not-split', () => {
  // 构造字段的 SPAN 内含 `|判定=拦截`：SPAN 内管道不切格，唯一判定字段为行尾 击穿，
  //   PEN=1 + E1 引用序号 1 应全绿（裸 split 取首个伪判定会误算拦截 → pen-count-mismatch 假红）。
  const BT = String.fromCharCode(96);
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=' + BT + 'x|判定=拦截' + BT + ' | 探针=z | 判定=击穿';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 1, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=1 |' }), planText: planDoc({}) });
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});
check('pen-verdict-escaped-pipe-not-split', () => {
  // 构造字段含转义管道 `\|判定=击穿`：转义管道不切格，唯一判定字段为 拦截，PEN=0 应全绿。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=a\\|判定=击穿 | 探针=z | 判定=拦截';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 0, attackLines: lines }), planText: planDoc({}) });
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});
check('pen-verdict-duplicate-fields-red', () => {
  // 同一行出现两个判定字段（先拦截后击穿）：取首个会漏计击穿，须判红。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截 | 判定=击穿';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 0, attackLines: lines }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'attack-verdict-duplicate'), JSON.stringify(res.violations));
});
check('pen-verdict-duplicate-table-dialect-red', () => {
  const lines = '| A-1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截 | 判定=击穿 |';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 0, attackLines: lines }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'attack-verdict-duplicate'), JSON.stringify(res.violations));
});
check('pen-zero-rows-nonzero-declaration-red', () => {
  // 收敛契约：计数对账不以登记行非空为条件——零登记行按零击穿核对。
  // 零登记行＋无 ATTACKS= 行＋PEN=1＋非执法计划：②（需显式 ATTACKS=0 行）与 ③（仅执法类）
  // 均不覆盖该形态，⑤ 必须补对账判 mismatch（修复前「不双写」论据有洞、静默通过＝红）。
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: null, pen: 1 }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-count-mismatch'), JSON.stringify(res.violations));
});
check('pen-zero-rows-zero-declaration-pass', () => {
  // 合法零形态：零登记行＋PEN=0 → 0≡0 对账通过；PEN 行缺席同样不触发。
  const res0 = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: null, pen: 0 }), planText: planDoc({}) });
  assert.equal(res0.pass, true, JSON.stringify(res0.violations));
  const noPen = ['# Shadow 对账报告', '', 'VERDICT: GO', 'SHADOW_PASS=done'].join('\n') + '\n';
  const resNone = rs({ role: 'plan-reviewer', reportText: noPen, planText: planDoc({}) });
  assert.equal(resNone.pass, true, JSON.stringify(resNone.violations));
});
check('pen-e-entry-codespan-continuation-not-registered', () => {
  // 跨行 CodeSpan 延续行含 | E1 | 前缀不得登记 E（#3 RepresentationConfusion）：
  //   击穿行未被真实 E 条目覆盖 → pen-citations-insufficient。当前对派生 e.visible
  //   跑正则会误登记并提取引用 → 漏报（红）。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=击穿';
  const eList = '`code span opens\n| E1 | **Minor** | 条目一 | 序号=1 |\nclosing span`';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 1, attackLines: lines, eList }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-citations-insufficient'), JSON.stringify(res.violations));
});
check('pen-e-entry-inline-code-body-still-registered', () => {
  // 真实 E 条目前缀在 Text、body 含行内代码时仍登记（#3：内部行内代码不影响登记）。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=击穿';
  const eList = '| E1 | **Minor** | 条目一 `code` | 序号=1 |';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 1, attackLines: lines, eList }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pen-citations-insufficient').length, 0, JSON.stringify(res.violations));
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});

// —— G. ⑥ 链序熔断（独立轴） ——
check('chain-clean-two-rounds', () => {
  const root = tmpWorkspace({
    'review/20261220-demo-shadow-plan.md': true,
    'review/20261220-demo-r2-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-cap-exceeded-red', () => {
  const root = tmpWorkspace({
    'review/20261220-demo-shadow-plan.md': true,
    'review/20261220-demo-r2-shadow-plan.md': true,
    'review/20261220-demo-r3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-round-cap-exceeded'), JSON.stringify(res.chainViolations));
});
check('chain-gap-red', () => {
  const root = tmpWorkspace({
    'review/20261220-demo-shadow-plan.md': true,
    'review/20261220-demo-r3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-order-gap'), JSON.stringify(res.chainViolations));
});
check('chain-historical-violation-not-in-current-violations', () => {
  // #8 历史链（r3 断档/超限）违规不得阻断当前合法链：传 chainBase 后 chainViolations 只含
  //   当前链，历史链违规落入 chainDiagnostics（诊断，不阻断）。当前实现全链并入
  //   chainViolations → 历史链误阻断（红）。
  const root = tmpWorkspace({
    'review/20261220-history-shadow-plan.md': true,
    'review/20261220-history-r3-shadow-plan.md': true,
    'review/20261220-current-shadow-plan.md': true,
    'review/20261220-current-r2-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root, chainBase: '20261220-current' });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
  assert.ok(Array.isArray(res.chainDiagnostics)
    && res.chainDiagnostics.some((c) => c.finding === 'chain-order-gap' && c.chain === '20261220-history'),
    JSON.stringify(res.chainDiagnostics));
});
check('chain-current-violation-still-blocks', () => {
  // #8 当前链自身断档仍须停派：传 chainBase 后当前链违规仍入 chainViolations。
  const root = tmpWorkspace({
    'review/20261220-current-shadow-plan.md': true,
    'review/20261220-current-r3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root, chainBase: '20261220-current' });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-order-gap'), JSON.stringify(res.chainViolations));
});
check('chain-base-drift-red', () => {
  const root = tmpWorkspace({
    'pr-review/20261127122911-demo-pr-review.md': true,
    'pr-review/20261127122911-demo-r2-pr-review.md': true,
    'pr-review/20261127122911-demo-acceptance4-pr-review.md': true,
    'pr-review/20261127122911-demo-postcheckpoint-pr-review.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-base-drift'), JSON.stringify(res.chainViolations));
});
check('chain-two-reset-variants-coexist-red', () => {
  // A-2 红（R3 形状）：同基下两个重置变体并存（无任何普通文件）也必须报 chain-base-drift——
  //   旧实现要求「另一文件无重置段」（hasReset && hasPlain），两重置并存时漏报。
  const root = tmpWorkspace({
    'pr-review/20261127122911-demo-acceptance4-pr-review.md': true,
    'pr-review/20261127122911-demo-postcheckpoint-pr-review.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-base-drift'),
    '两个重置变体并存须报 base-drift：' + JSON.stringify(res.chainViolations));
});

check('chain-acceptance-base-fold', () => {
  // acceptance 后缀剥离不得多删主题字符：alpha-acceptance1 与 alpha 必须归同链（修复前 base 被裁成 alph→两份各成单文件组被跳过）。
  const root = tmpWorkspace({
    'review/20261220-alpha-review.md': true,
    'review/20261220-alpha-acceptance1-review.md': true,
    'review/20261220-alpha-r2-review.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-base-drift'),
    'acceptance 变体应与普通/轮次后缀同链，重置变体共存触发 base-drift：' + JSON.stringify(res.chainViolations));
});
check('chain-suffix-dialect-clean', () => {
  const root = tmpWorkspace({
    'pr-review/20261130143342-demo-pr-review.md': true,
    'pr-review/20261130143342-demo-pr-review-r1.md': true,
    'pr-review/20261130143342-demo-pr-review-r2.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-letter-suffix-fold-clean', () => {
  // r1a/r1b 折为第 1 轮：与裸产物同轮去重 → 无断档无超限。
  const root = tmpWorkspace({
    'pr-review/20261216005500-demo-pr-review.md': true,
    'pr-review/20261216005500-demo-pr-review-r1a.md': true,
    'pr-review/20261216005500-demo-pr-review-r1b.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-letter-ordinal-gap-red', () => {
  // rA–rF 折为第 1–6 轮：rA(1) 与 rC(3) 同链缺第 2 轮 → chain-order-gap。
  const root = tmpWorkspace({
    'review/20261220-demo-rA-shadow-plan.md': true,
    'review/20261220-demo-rC-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-order-gap' && /missing-round=2/.test(c.detail)),
    'rA/rC 同链应折算 1/3 判跳轮：' + JSON.stringify(res.chainViolations));
});
check('chain-letter-ordinal-consecutive-clean', () => {
  // rA(1) 与 rB(2) 同链连续 → 无链序发现。
  const root = tmpWorkspace({
    'review/20261220-demo-rA-shadow-plan.md': true,
    'review/20261220-demo-rB-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-single-file-explicit-ordinal-cap-red', () => {
  // 单文件链携带显式序数 r3：按第 3 轮参与熔断判定 → 超限（修复前单文件跳过零发现）。
  const root = tmpWorkspace({
    'review/20261220-demo-r3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-round-cap-exceeded'), JSON.stringify(res.chainViolations));
});
check('chain-single-file-explicit-ordinal-clean', () => {
  // 单文件链显式 r1：按第 1 轮参与判定，无超限无断档 → 零发现。
  const root = tmpWorkspace({
    'review/20261220-demo-r1-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-t-dialect-gap-red', () => {
  // t 并行前缀（t1/t3 折 1/3）同链缺第 2 轮 → chain-order-gap missing-round=2。
  const root = tmpWorkspace({
    'review/20261220-demo-t1-shadow-plan.md': true,
    'review/20261220-demo-t3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-order-gap' && /missing-round=2/.test(c.detail)), JSON.stringify(res.chainViolations));
});
check('chain-x-dialect-clean', () => {
  // x 并行前缀（x1/x2 折 1/2）同链连续 → 零发现（防过度矫正守卫）。
  const root = tmpWorkspace({
    'review/20261220-demo-x1-shadow-plan.md': true,
    'review/20261220-demo-x2-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-dialect-pr-fold-red', () => {
  // pr 并行前缀（pr3 折 3）：单文件链携带显式序数 3 → 超限（修复前单文件跳过＋pr 方言不识别）。
  const root = tmpWorkspace({
    'review/20261220-demo-pr3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-round-cap-exceeded'), JSON.stringify(res.chainViolations));
});
check('chain-dialect-x-fold-red', () => {
  // x 并行前缀（x3 折 3）：单文件链携带显式序数 3 → 超限。
  const root = tmpWorkspace({
    'review/20261220-demo-x3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.ok(res.chainViolations.some((c) => c.finding === 'chain-round-cap-exceeded'), JSON.stringify(res.chainViolations));
});
check('chain-fold-dialect-clean', () => {
  const root = tmpWorkspace({
    'pr-review/20261130125124-demo-pr-review.md': true,
    'pr-review/20261130125124-demo-fixround-pr-review.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-lease-and-sentinel-excluded', () => {
  // 租约伴生（.lease.md）与非 .md 伴生（哨兵历史）不入链：仅裸产物单文件 → 无发现。
  const root = tmpWorkspace({
    'review/20261220-demo-shadow-plan.md': true,
    'review/20261220-demo-r2-shadow-plan.lease.md': true,
    'review/20261220-demo-shadow-plan.md.sentinel-history.json': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-topic-marker-not-folded', () => {
  // 主题段内记号（-r1-r4-、-p2a-、batch2）不被误折：同基两份 → {1,2} 干净。
  const root = tmpWorkspace({
    'pr-review/20261214-residual-r1-r4-guard-hardening-pr-review.md': true,
    'pr-review/20261214-residual-r1-r4-guard-hardening-r2-pr-review.md': true,
    'pr-review/20261212-batch2-demo-pr-review.md': true,
    'pr-review/20261212-batch2-demo-r2-pr-review.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-pr-prefix-and-hash-base', () => {
  const root = tmpWorkspace({
    'pr-review/pr-20261220-demo-pr-review.md': true,
    'pr-review/pr-20261220-demo-r2-pr-review.md': true,
    'pr-review/20261208102606-92643bf-local-pr-review.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0, JSON.stringify(res.chainViolations));
});
check('chain-independence-axis', () => {
  // 独立轴：链序发现不翻转报告侧 pass。
  const root = tmpWorkspace({
    'review/20261220-demo-shadow-plan.md': true,
    'review/20261220-demo-r2-shadow-plan.md': true,
    'review/20261220-demo-r3-shadow-plan.md': true,
  });
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.pass, true);
  assert.ok(res.chainViolations.length > 0);
});
check('chain-dirs-absent-no-error', () => {
  const root = tmpWorkspace({});
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), workspaceRoot: root });
  assert.equal(res.chainViolations.length, 0);
  assert.equal(res.pass, true);
});

// —— H. 角色域路由矩阵 ——
check('routing-plan-reviewer-full-domain', () => {
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, attackLines: ATK1 }), planText: planDoc({}) });
  const g = gatesOf(res);
  for (const id of ['pass-partial-go', 'zero-finding-go', 'ledger-reconcile', 'echo-risk', 'pen-citation', 'chain-order', 'stray-line']) {
    assert.ok(g.enabled.includes(id), 'enabled 缺 ' + id + '：' + JSON.stringify(g));
  }
  assert.equal(g.outOfDomain.length, 0);
});
check('routing-pr-reviewer-out-of-domain', () => {
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }) });
  const g = gatesOf(res);
  assert.ok(g.enabled.includes('pass-partial-go') && g.enabled.includes('chain-order') && g.enabled.includes('stray-line'), JSON.stringify(g));
  for (const id of ['zero-finding-go', 'ledger-reconcile', 'echo-risk', 'pen-citation']) {
    assert.ok(g.outOfDomain.includes(id), 'pr 域应显式裁定空触发域 ' + id + '：' + JSON.stringify(g));
  }
});

// —— I. 值域外判定行退回（stray，逐行报号） ——
check('stray-verdict-out-of-domain-red', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1, shadow: 'done', verdict: 'GO' }) + 'VERDICT: MAYBE\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  const strays = res.violations.filter((v) => v.gate === 'stray-line');
  assert.equal(strays.length, 1, JSON.stringify(res.violations));
  assert.ok(strays[0].line >= 1);
});
check('stray-attacks-non-integer-red', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1 }) + 'ATTACKS=abc\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'stray-line'), JSON.stringify(res.violations));
});
check('stray-list-form-not-stray', () => {
  // 列表承载＝勘误合法非锚定形态：不触发 stray，且列表行不是生效值（①不触发）。
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: null, verdict: null }) + '- VERDICT: GO\n- SHADOW_PASS=partial:缺项\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0, JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, '列表行不构成生效值：' + JSON.stringify(res.violations));
});
check('stray-fence-masked', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1 }) + '```\nVERDICT: MAYBE\nATTACKS=abc\n```\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0, JSON.stringify(res.violations));
});
check('stray-pr-domain-keyset', () => {
  // pr 域退回键集＝VERDICT/SEMANTIC_PASS/TRUTH_PASS/REWORK：SHADOW_PASS= 不在键集（shadow 域专属）。
  const report = prReport({ semantic: 'done', truth: 'done' }) + 'SHADOW_PASS=maybe\nREWORK=bogus\n';
  const res = rs({ role: 'pr-reviewer', reportText: report });
  const strays = res.violations.filter((v) => v.gate === 'stray-line');
  assert.equal(strays.length, 1, 'pr 域仅 REWORK 入键集：' + JSON.stringify(res.violations));
});
check('stray-plus-list-form-not-effective', () => {
  // `+` 列表符承载＝勘误合法非锚定形态：不触发 stray，且列表行不是生效值（①不触发）。
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: null, verdict: null }) + '+ VERDICT: GO\n+ SHADOW_PASS=partial:缺项\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0, JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, '+ 列表行不构成生效值：' + JSON.stringify(res.violations));
});
check('stray-star-list-form-not-effective', () => {
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: null, verdict: null }) + '* VERDICT: GO\n* SHADOW_PASS=partial:缺项\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0, JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, '* 列表行不构成生效值：' + JSON.stringify(res.violations));
});
check('bare-go-partial-then-list-nogo-still-red', () => {
  // 真实 GO＋partial 后跟列表 NO-GO：列表行不构成生效值，①仍触发。
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: 'GO' }) + '- VERDICT: NO-GO\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pass-partial-go'), '列表 NO-GO 不得覆盖生效 GO：' + JSON.stringify(res.violations));
});
check('bare-go-partial-then-list-done-still-red', () => {
  // 真实 GO＋partial 后跟列表 done：列表行不构成生效值，①仍触发。
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: 'GO' }) + '- SHADOW_PASS=done\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pass-partial-go'), '列表 done 不得覆盖生效 partial：' + JSON.stringify(res.violations));
});
check('bare-nogo-then-list-go-not-effective', () => {
  // 裸 NO-GO 后接列表 GO：列表行不构成生效值，生效判定仍为 NO-GO，①不触发。
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: 'NO-GO' }) + '- VERDICT: GO\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, JSON.stringify(res.violations));
});
check('indent-0-3-spaces-effective', () => {
  for (const pad of ['', ' ', '  ', '   ']) {
    const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: null }) + pad + 'VERDICT: GO\n';
    const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
    assert.ok(res.violations.some((v) => v.gate === 'pass-partial-go'), '缩进 ' + pad.length + ' 空格应生效：' + JSON.stringify(res.violations));
  }
});
check('indent-4-spaces-not-effective', () => {
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: null }) + '    VERDICT: GO\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, JSON.stringify(res.violations));
});
check('indent-tab-not-effective', () => {
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: null }) + '\tVERDICT: GO\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, JSON.stringify(res.violations));
});
check('leading-comment-verdict-effective', () => {
  // 行首注释移除后的独立可见行参与生效判定：<!-- 旧稿 --> VERDICT: GO 与 partial 并存 → ①红。
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: null }) + '<!-- 旧稿 --> VERDICT: GO\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pass-partial-go'), JSON.stringify(res.violations));
});
check('leading-comment-zero-finding-escalated-effective', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1, shadow: 'done', verdict: 'GO' }) + '<!-- 旧稿 --> ZERO_FINDING_ESCALATED\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'zero-finding-escalated-go'), JSON.stringify(res.violations));
});
check('leading-comment-echo-risk-effective', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1, probe: 'PROBE=OFFLINE' }) + '<!-- 旧稿 --> ECHO-RISK\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 0, JSON.stringify(res.violations));
});
check('leading-comment-probe-offline-effective', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1 }) + '<!-- 旧稿 --> PROBE=OFFLINE\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'echo-risk-missing'), JSON.stringify(res.violations));
});
check('marker-fully-hidden-in-comment-not-effective', () => {
  // 三种标记整段藏于 HTML 注释内 → 不生效（④不触发、②不触发）。
  const report = shadowReport({ attacks: 1, attackLines: ATK1 }) + '<!--\nPROBE=OFFLINE\nECHO-RISK\nZERO_FINDING_ESCALATED\n-->\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 0, JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'zero-finding-escalated-go').length, 0, JSON.stringify(res.violations));
});
check('marker-trailing-note-effective', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1, probe: 'PROBE=OFFLINE: 实弹不可得' }) + 'ECHO-RISK: 已向人类明示\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'echo-risk-missing').length, 0, JSON.stringify(res.violations));
});
check('stray-trailing-note-red', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1, shadow: 'done', verdict: 'GO' }) + 'VERDICT: GO 尾注\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'stray-line'), JSON.stringify(res.violations));
});
check('stray-illegal-suffix-red', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1, shadow: 'done', verdict: 'GO' }) + 'VERDICT: GO!\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'stray-line'), JSON.stringify(res.violations));
});
check('errata-last-line-effective', () => {
  // 勘误末行：裸 NO-GO 后接裸 GO，末次生效值为 GO → ①触发。
  const report = shadowReport({ attacks: 2, attackLines: ATK1 + '\n' + ATK2, shadow: 'partial:缺项', verdict: 'NO-GO' }) + 'VERDICT: GO\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pass-partial-go'), JSON.stringify(res.violations));
});
check('table-hidden-verdict-unknown', () => {
  // 表格行判定格藏于注释内 → 可见判定缺失 → attack-verdict-unknown（可见击穿仍按击穿算）。
  const lines = '| A-1 | 类别=x | 判定=击穿 |\n| A-2 | 类别=x | <!-- 判定=拦截 --> |';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 2, pen: 1, attackLines: lines, eList: '| E1 | **Minor** | 条目一 | 序号=1 |' }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'attack-verdict-unknown'), JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'pen-count-mismatch').length, 0, JSON.stringify(res.violations));
});
check('table-hidden-reference-insufficient', () => {
  // E 条目引用藏于注释内 → 不可见 → pen-citations-insufficient。
  const lines = '| A-1 | 类别=x | 判定=击穿 |';
  const eList = '<!-- | E1 | **Minor** | 条目一 | 序号=1 | -->';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 1, attackLines: lines, eList }), planText: planDoc({}) });
  assert.ok(res.violations.some((v) => v.gate === 'pen-citations-insufficient'), JSON.stringify(res.violations));
});
check('table-hidden-unregistered-reference-not-reported', () => {
  // 隐藏的未登记引用（序号=99 在注释内）不报 pen-citation-unregistered。
  const lines = '| A-1 | 类别=x | 判定=击穿 |';
  const eList = '| E1 | **Minor** | 条目一 | 序号=1 |\n<!-- | E2 | **Minor** | 条目二 | 序号=99 | -->';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 1, attackLines: lines, eList }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'pen-citation-unregistered').length, 0, JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'pen-citations-insufficient').length, 0, JSON.stringify(res.violations));
});
check('list-attack-and-e-dialect-legal', () => {
  // 列表攻击行与 E 条目（列表形态）仍按方言解析合法。
  const lines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=击穿';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, pen: 1, attackLines: lines, eList: '- E1：条目一 序号=1' }), planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate.startsWith('pen-') || v.gate === 'attack-count-mismatch').length, 0, JSON.stringify(res.violations));
});
check('attack-row-token-bold-dialect', () => {
  // token 级加粗承载（**攻击行**：…）＝登记方言（契约第四.③「加粗承载允许」，与标记行/E 行同型口径）：漏计即实数对账假红。
  const report = shadowReport({ attacks: 1, attackLines: '**攻击行**：序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截', shadow: 'done', verdict: 'GO' });
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'attack-count-mismatch').length, 0, 'token 加粗登记行应计入实数：' + JSON.stringify(res.violations));
});
check('attack-row-underscore-bold-dialect', () => {
  // __ 下划线加粗承载（markdown bold）＝登记方言，与 ** 同口径：漏计即实数对账假红。
  const report = shadowReport({ attacks: 1, attackLines: '__攻击行__：序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截', shadow: 'done', verdict: 'GO' });
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'attack-count-mismatch').length, 0, '__ 加粗登记行应计入实数：' + JSON.stringify(res.violations));
});
check('attack-row-triple-asterisk-dialect', () => {
  // *** 粗斜体承载（markdown bold+italic）＝登记方言，加粗承载允许的自然延伸：漏计即实数对账假红。
  const report = shadowReport({ attacks: 1, attackLines: '***攻击行***：序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=拦截', shadow: 'done', verdict: 'GO' });
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({}) });
  assert.equal(res.violations.filter((v) => v.gate === 'attack-count-mismatch').length, 0, '*** 登记行应计入实数：' + JSON.stringify(res.violations));
});

// —— J. local/draft 域与退化输入 ——
check('local-only-note', () => {
  const res = rs({ role: 'pr-reviewer', reportText: '# 局部报告\n\nLOCAL_GO\n' });
  assert.ok((res.notes || []).includes('LOCAL_ONLY'), JSON.stringify(res));
  assert.equal(res.pass, true);
  assert.equal(res.violations.length, 0);
});
check('local-marker-with-final-verdict-not-local-only', () => {
  // 纯局部报告豁免不能覆盖混合终稿：LOCAL_GO 与 VERDICT/SEMANTIC_PASS 同现必须按终稿规则裁决。
  const res = rs({ role: 'pr-reviewer', reportText: '# 混合报告\n\nLOCAL_GO\nVERDICT: GO\nSEMANTIC_PASS=partial:missing-x\nTRUTH_PASS=done\n' });
  assert.ok(!(res.notes || []).includes('LOCAL_ONLY'), JSON.stringify(res));
  assert.equal(res.pass, false, JSON.stringify(res));
  assert.ok(res.violations.some((v) => v.gate === 'pass-partial-go'), JSON.stringify(res.violations));
});
check('degenerate-empty-report-throws', () => {
  assert.equal(typeof governor.validateReportSemantics, 'function');
  assert.throws(() => rs({ role: 'pr-reviewer', reportText: '   \n' }));
});
check('degenerate-role-invalid-throws', () => {
  assert.equal(typeof governor.validateReportSemantics, 'function');
  assert.throws(() => rs({ role: 'plan-writer', reportText: prReport({}) }));
  assert.throws(() => rs({ role: 'execution', reportText: prReport({}) }));
});
check('degenerate-plan-text-required-throws', () => {
  assert.equal(typeof governor.validateReportSemantics, 'function');
  assert.throws(() => rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 1, attackLines: ATK1 }) }));
});
check('degenerate-pr-plan-text-optional', () => {
  assert.equal(typeof governor.validateReportSemantics, 'function');
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }) });
  assert.equal(res.pass, true);
});
check('degenerate-oversize-throws', () => {
  assert.equal(typeof governor.validateReportSemantics, 'function');
  const big = 'x'.repeat(2 * 1024 * 1024 + 1);
  assert.throws(() => rs({ role: 'pr-reviewer', reportText: big }));
  assert.throws(() => rs({ role: 'plan-reviewer', reportText: prReport({ semantic: 'done', truth: 'done' }), planText: big }));
});
check('degenerate-nonstring-throws', () => {
  assert.equal(typeof governor.validateReportSemantics, 'function');
  assert.throws(() => rs({ role: 'pr-reviewer', reportText: 42 }));
});

// —— K. 未闭合围栏判红（body-shared-plan-reviewer.md {{g130}}「代码围栏必须闭合，未闭合判红」；
//     report-value-semantics.md 第一.2 节同口径；原「保守少报」废弃） ——
check('unclosed-fence-red-pr', () => {
  // 干净 PR 报告后接未闭合围栏（扫描结束 fence 仍在场）→ unclosed-fence 违规带开启行号、pass=false。
  const report = prReport({ semantic: 'done', truth: 'done', verdict: 'GO' }) + '```\nVERDICT: NO-GO\n';
  const res = rs({ role: 'pr-reviewer', reportText: report });
  const hits = res.violations.filter((v) => v.gate === 'unclosed-fence');
  assert.equal(hits.length, 1, JSON.stringify(res.violations));
  assert.ok(hits[0].line >= 1, 'unclosed-fence 须带开启行号');
  assert.equal(res.pass, false);
});
check('unclosed-fence-red-shadow', () => {
  const report = shadowReport({ attacks: 1, attackLines: ATK1, shadow: 'done', verdict: 'GO' }) + '~~~\nSHADOW_PASS=partial:掩蔽示例\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({ na: true }) });
  assert.ok(res.violations.some((v) => v.gate === 'unclosed-fence'), JSON.stringify(res.violations));
  assert.equal(res.pass, false);
});
check('closed-fence-not-red', () => {
  // 正对照：已闭合围栏内示例行仍不参与判定、不判红（既有语义零变化）。
  const report = prReport({ semantic: 'done', truth: 'done', verdict: 'GO' }) + '```\nVERDICT: NO-GO\nSEMANTIC_PASS=partial:围栏内示例\n```\n';
  const res = rs({ role: 'pr-reviewer', reportText: report });
  assert.equal(res.violations.filter((v) => v.gate === 'unclosed-fence').length, 0, JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, JSON.stringify(res.violations));
});
check('unclosed-fence-masks-stray-still-red', () => {
  // 未闭合围栏内藏值域外判定行：其内容仍被掩蔽（不触发 stray），但围栏未闭合本身判红——
  //   不得借未闭合围栏把违规行整段洗出判定面（保守少报的反向危害）。
  const report = shadowReport({ attacks: 1, attackLines: ATK1, shadow: 'done', verdict: 'GO' }) + '```\nVERDICT: MAYBE\n';
  const res = rs({ role: 'plan-reviewer', reportText: report, planText: planDoc({ na: true }) });
  assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0, '围栏内值域外行仍掩蔽不触发 stray');
  assert.ok(res.violations.some((v) => v.gate === 'unclosed-fence'), '未闭合围栏须判红：' + JSON.stringify(res.violations));
  assert.equal(res.pass, false);
});
check('unclosed-fence-local-only-exempt', () => {
  // 纯 local 报告不在校验域（沿用 LOCAL_ONLY 早退）：未闭合围栏不判红。
  const res = rs({ role: 'pr-reviewer', reportText: '# 局部\nLOCAL_GO\n```\nVERDICT: NO-GO\n' });
  assert.ok((res.notes || []).includes('LOCAL_ONLY'), JSON.stringify(res));
  assert.equal(res.violations.filter((v) => v.gate === 'unclosed-fence').length, 0, JSON.stringify(res.violations));
});

// —— L. 语料保真复合夹具（实样结构镜像） ——
check('corpus-faithful-shadow-green', () => {
  // 镜像现役实样结构：3 攻击行（1 拦截 2 击穿）＋E 清单表（E 条目值引用攻击行序号）＋OFFLINE（括号式）＋ECHO-RISK＋四行机读。
  const attackLines = '- 攻击行: 序号=1 | 类别：信任根入口 | 靶点=a:1 | 构造=考古重探 | 探针=rev-parse Exit 0 | 判定=拦截\n'
    + '- 攻击行: 序号=2 | 类别：语义分叉 | 靶点=b:2 | 构造=证伪探针 | 探针=read Exit 0 | 判定=击穿\n'
    + '- 攻击行: 序号=3 | 类别：参数求值 | 靶点=c:3 | 构造=退化枚举 | 探针=推演 | 判定=击穿';
  const eList = '| E2 | **Important** | 语义分叉残余 | 序号=2 |\n| E3 | **Minor** | 参数退化残余 | 序号=3 |';
  const probe = 'PROBE=OFFLINE（新增拒绝面未实现，实弹探针不可得）\nECHO-RISK';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 3, pen: 2, attackLines, eList, probe }), planText: planDoc({ na: true }) });
  assert.equal(res.pass, true, JSON.stringify(res.violations));
  assert.equal(res.violations.length, 0, JSON.stringify(res.violations));
});
check('corpus-faithful-pr-green', () => {
  const res = rs({ role: 'pr-reviewer', reportText: prReport({ semantic: 'done', truth: 'done', verdict: 'NO-GO', rework: 'IN_PLACE' }) });
  assert.equal(res.pass, true, JSON.stringify(res.violations));
});

// 项 4 红→绿：`**E1**: 序号=1` 加粗 E 条目不得被列表符正则剥掉起始 `*`；`- **E1**` 仍须识别。
check('bold-e-item-start-preserved', () => {
  const attackLines = '- 攻击行: 序号=1 | 类别=x | 靶点=a:1 | 构造=y | 探针=z | 判定=击穿';
  const base = { attacks: 1, pen: 1, attackLines };
  const bold = rs({ role: 'plan-reviewer',
    reportText: shadowReport({ ...base, eList: '**E1**: 序号=1 | 攻击行 1 击穿 | 处置' }), planText: planDoc({}) });
  assert.ok(!bold.violations.some((v) => v.gate.startsWith('pen-')),
    '**E1** 加粗条目须被 REPORT_SEM_E_LINE_RE 登记，不得误判 pen-citations-insufficient: ' + JSON.stringify(bold.violations));
  const listBold = rs({ role: 'plan-reviewer',
    reportText: shadowReport({ ...base, eList: '- **E1**: 序号=1 | 攻击行 1 击穿 | 处置' }), planText: planDoc({}) });
  assert.ok(!listBold.violations.some((v) => v.gate.startsWith('pen-')),
    '- **E1** 列表加粗条目须保留加粗并登记: ' + JSON.stringify(listBold.violations));
});

// —— M. 四空格伪围栏拒绝 + 0–3 空格合法围栏对照（D；与 invariants.scanFences 0–3 空格单源同口径） ——
check('four-space-pseudo-fence-not-fence-semantics', () => {
  // 四空格缩进的 ``` 行不是围栏（CommonMark 0–3 空格，与 riskFencePairs 同口径）→ unclosed-fence 不触发。
  //   同段落存在等长闭合时判跨行代码跨度：跨度内 VERDICT: MAYBE 属 inline-code 承载
  //   （契约第四.⑦ 合法非锚定形态）→ stray-line 不触发、不成为生效值，报告按锚定 GO 生效。
  const report = prReport({ semantic: 'done', truth: 'done', verdict: 'GO' }) + '    ```\nVERDICT: MAYBE\n    ```\n';
  const res = rs({ role: 'pr-reviewer', reportText: report });
  assert.equal(res.violations.filter((v) => v.gate === 'unclosed-fence').length, 0, JSON.stringify(res.violations));
  assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0,
    '代码跨度内 MAYBE 属 inline-code 承载（⑦），不触 stray: ' + JSON.stringify(res.violations));
  assert.equal(res.pass, true, JSON.stringify(res.violations));
  // 无排除口：未闭合四空格 ```（段落内无等长闭合）→ UNPARSEABLE → body-unparsable fail-closed 拒收。
  const unpaired = prReport({ semantic: 'done', truth: 'done', verdict: 'GO' }) + '    ```\nVERDICT: MAYBE\n';
  const res2 = rs({ role: 'pr-reviewer', reportText: unpaired });
  assert.ok(res2.violations.some((v) => v.gate === 'body-unparsable'),
    '未闭合四空格 ``` 须判 body-unparsable: ' + JSON.stringify(res2.violations));
  assert.equal(res2.pass, false, JSON.stringify(res2.violations));
});
check('three-space-fence-still-masks-contents', () => {
  // 正对照：0–3 空格合法围栏仍掩蔽其内示例行，不判 unclosed-fence、不触发 stray。
  for (const indent of ['', ' ', '  ', '   ']) {
    const report = prReport({ semantic: 'done', truth: 'done', verdict: 'GO' }) + indent + '```\nVERDICT: NO-GO\nSEMANTIC_PASS=partial:示例\n' + indent + '```\n';
    const res = rs({ role: 'pr-reviewer', reportText: report });
    assert.equal(res.violations.filter((v) => v.gate === 'unclosed-fence').length, 0, indent + ': ' + JSON.stringify(res.violations));
    assert.equal(res.violations.filter((v) => v.gate === 'pass-partial-go').length, 0, indent + ': ' + JSON.stringify(res.violations));
    assert.equal(res.violations.filter((v) => v.gate === 'stray-line').length, 0, indent + ': ' + JSON.stringify(res.violations));
  }
});

// —— N. 执法面等价路径归一化（F；与 core riskNormalizePath 单源） ——
check('enforcement-hint-dot-segment-normalized', () => {
  // mcp/./plan-governor.js 与规范路径 mcp/plan-governor.js 等价：零攻击 N/A 豁免须被拒。
  const planText = '# 主计划\n\n本计划无新增/修改拒绝面，ATTACK_SURFACE=N/A。\nFiles：Modify `mcp/./plan-governor.js`（执法面）。\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: 0, verdict: 'GO' }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'zero-attack-go').length, 1, JSON.stringify(res.violations));
});
check('ledger-section-missing-dot-segment-normalized', () => {
  // 执法类等价路径＋无登记攻击行＋无 ATTACKS= 行 → 缺台账哨兵须触发。
  const planText = '# 主计划\n\nFiles：Modify `mcp/./plan-governor.js`（执法面）。\n';
  const res = rs({ role: 'plan-reviewer', reportText: shadowReport({ attacks: null, attackLines: null }), planText });
  assert.equal(res.violations.filter((v) => v.gate === 'ledger-section-missing').length, 1, JSON.stringify(res.violations));
});

// —— 风险解析测试面（RISK-TIER-CORE 区导出直驱）：钉区域行为与 dev core 同契约（防漂移）——
check('risk-parser-region-surface-parity', () => {
  assert.equal(typeof governor.riskFencePairs, 'function', 'riskFencePairs 未导出');
  assert.equal(typeof governor.riskMaskComments, 'function', 'riskMaskComments 未导出');
  // riskMaskComments：注释 span→空白（渲染不可见），围栏行原文保留（B2：围栏内容域不掩）。
  const masked = governor.riskMaskComments('<!-- x -->\nFROZEN\n```\ncode\n```\n');
  const mLines = masked.split('\n');
  assert.equal(mLines[0].trim(), '', '注释行必须被掩蔽');
  assert.equal(mLines[1], 'FROZEN', '非注释行必须保留');
  assert.equal(mLines[2], '```', '围栏行必须原文保留');
  assert.equal(mLines[3], 'code', '围栏内容必须原文保留');
  // riskFencePairs：注释盲配对（未闭合围栏闸契约）＋反引号 info 含反引号非围栏。
  const fp = governor.riskFencePairs('```\na\n```\n');
  assert.equal(fp.pairs.length, 1, '闭合围栏对必须配对');
  assert.equal(fp.unclosed.length, 0);
  const fpUnclosed = governor.riskFencePairs('```\na\n');
  assert.equal(fpUnclosed.unclosed.length, 1, '未闭合围栏必须报出（注释盲=更严）');
  const fpInfo = governor.riskFencePairs('```js `x`\na\n');
  assert.equal(fpInfo.pairs.length, 0, '反引号 info 含反引号的行不得当围栏开启');
  // riskVisibleText（IR 委托）：注释 span→等长空白（可见文本保留）。
  const visible = governor.riskVisibleText ? governor.riskVisibleText('VERDICT: GO <!-- x -->\n') : null;
  assert.ok(visible !== null && visible.startsWith('VERDICT: GO'), 'view 必须保留可见文本');
  assert.ok(visible !== null && !visible.includes('x -->'), 'view 必须掩蔽注释内容');
});


console.log('summary: report-semantics-selftest failures=' + fail);
process.exit(fail === 0 ? 0 : 1);