// reviewer-checklist-parity-selftest.mjs — reviewer 清单条目数双写漂移对账闸（纯函数夹具，零依赖）。
// 断言名与 REVIEWER_CHECKLIST_PARITY_GATE_IDS 登记同源；期望值由行为契约推导，不抄实现输出。
// 红灯期以命名空间导入 + 安全桩把「闸未实现」延迟为断言失败（[PASS-RED] 契约缺失），
// 不让 ESM 链接期 SyntaxError 把逐条真红降级成 [REJECT-FAKE] 脚手架崩溃。
import * as gateNs from './reviewer-checklist-parity.mjs';

const checkReviewerChecklistParity = typeof gateNs.checkReviewerChecklistParity === 'function'
  ? gateNs.checkReviewerChecklistParity
  : () => ({ violations: [{ id: '[PASS-RED] reviewer-checklist-parity-contract-missing', path: 'checks/reviewer-checklist-parity.mjs', msg: 'checkReviewerChecklistParity 尚未实现' }] });
const extractChecklistCount = typeof gateNs.extractChecklistCount === 'function'
  ? gateNs.extractChecklistCount
  : () => null;

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// ① 红夹具（核心缺陷形态）：agent 页引用 13，pack 清单头 12 → reviewer-checklist-parity-mismatch。
//    期望值来自 manifest 契约（pr-reviewer pack 清单头=12，bootstrap 错误引用=13），非抄当前实现。
{
  const r = checkReviewerChecklistParity([
    { platform: 'kilocode', profile: 'pr-reviewer', agentCount: 13, packCount: 12 },
  ]);
  check('reviewer-checklist-parity-mismatch-agent13-pack12',
    r.violations.some((v) => v.id === 'reviewer-checklist-parity-mismatch' && v.path === 'kilocode/agents/pr-reviewer-sp.md'),
    JSON.stringify(r.violations));
}

// ② 绿夹具：plan-reviewer 13/13、pr-reviewer 12/12 → 零违规（不该触发域）。
{
  const r = checkReviewerChecklistParity([
    { platform: 'kilocode', profile: 'plan-reviewer', agentCount: 13, packCount: 13 },
    { platform: 'kilocode', profile: 'pr-reviewer', agentCount: 12, packCount: 12 },
    { platform: 'zcode', profile: 'plan-reviewer', agentCount: 13, packCount: 13 },
    { platform: 'zcode', profile: 'pr-reviewer', agentCount: 12, packCount: 12 },
  ]);
  check('reviewer-checklist-parity-clean-zero-violations', r.violations.length === 0, JSON.stringify(r.violations));
}

// ③ 文本抽取：agent 页「逐条执行 N 项事实核查」为唯一形态；pack 清单头两形（plain / markdown 标题）。
{
  const agentText = 'ROUTINE 亦须逐条执行 13 项事实核查（清单承载于 RUNTIME_PACK';
  const packText = '13 条核查（1-11 事实层，12 设计面，13 纯净性）：';
  check('reviewer-checklist-parity-extract-agent-count',
    extractChecklistCount(agentText, 'agent') === 13,
    'expected=13 actual=' + String(extractChecklistCount(agentText, 'agent')));
  check('reviewer-checklist-parity-extract-pack-count',
    extractChecklistCount(packText, 'pack') === 13,
    'expected=13 actual=' + String(extractChecklistCount(packText, 'pack')));
  // zcode 产物清单头带 markdown 标题前缀（`### N 条…核查（`）——真实装载域形态，必须抽取。
  const zcodePack = '### 12 条 diff 审查核查（1–11 事实与缺陷层，12 设计面）';
  check('reviewer-checklist-parity-extract-zcode-pack-heading',
    extractChecklistCount(zcodePack, 'pack') === 12,
    'expected=12 actual=' + String(extractChecklistCount(zcodePack, 'pack')));
}

// ④ 缺抽取 fail-loud：agent 页缺引用 / pack 缺清单头 → 各自 violation（产物损坏不可静默通过）。
{
  const r = checkReviewerChecklistParity([
    { platform: 'codebuddy', profile: 'plan-reviewer', agentText: '本页无核查句', packText: '13 条核查（1-11）：' },
    { platform: 'codebuddy', profile: 'pr-reviewer', agentText: '逐条执行 12 项事实核查', packText: '无清单头' },
  ]);
  check('reviewer-checklist-parity-missing-agent-count-fail-loud',
    r.violations.some((v) => v.id === 'reviewer-checklist-parity-mismatch' && v.path === 'codebuddy/agents/plan-reviewer-sp.md'),
    JSON.stringify(r.violations));
  check('reviewer-checklist-parity-missing-pack-heading-fail-loud',
    r.violations.some((v) => v.id === 'reviewer-checklist-parity-mismatch' && v.path === 'skills/runtime-codebuddy-pr-reviewer-governance/SKILL.md'),
    JSON.stringify(r.violations));
}

// ⑤ 完整文本形态对账（与加载器真实消费路径一致）：g12「12 条 diff 审查核查（」可抽取。
{
  const r = checkReviewerChecklistParity([
    { platform: 'kilocode', profile: 'pr-reviewer', agentText: '逐条执行 13 项事实核查', packText: '12 条 diff 审查核查（1-11 事实与缺陷层，12 设计面）：' },
  ]);
  check('reviewer-checklist-parity-text-shape-mismatch',
    r.violations.some((v) => v.id === 'reviewer-checklist-parity-mismatch'), JSON.stringify(r.violations));
}

// 真实四端装载：8 组（4 平台 × 2 reviewer 角色）全在场且零漂移。
if (typeof gateNs.loadReviewerChecklistParity === 'function') {
  const realEntries = gateNs.loadReviewerChecklistParity();
  const realResult = checkReviewerChecklistParity(realEntries);
  check('reviewer-checklist-parity-real-four-platforms',
    realEntries.length === 8 && realResult.violations.length === 0,
    'entries=' + realEntries.length + ' violations=' + JSON.stringify(realResult.violations));
} else {
  check('reviewer-checklist-parity-real-four-platforms', false, 'loadReviewerChecklistParity missing');
}

console.log(failures === 0 ? 'REVIEWER-CHECKLIST-PARITY-SELFTEST ALL OK' : 'REVIEWER-CHECKLIST-PARITY-SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
