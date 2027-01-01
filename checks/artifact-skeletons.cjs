/* eslint-disable no-unused-vars */
// ARTIFACT-SKELETONS:BEGIN
module.exports = function createArtifactSkeletons(deps) {
// 骨架占位符（fail-closed）：未替换时在对应校验器下恒判保守档——
//   RISK_BASIS 声明行 explicitInvalid→GOVERNED；判定值域外→语义闸退回。禁预填可通过默认值。
const SKELETON_PLACEHOLDER = '__FILL__';
// 路由表（顺序敏感：r2 形态先于基础形态，否则 -r2-shadow-plan.md 被 -shadow-plan.md 抢先）。
//   入参双形态：写面闸 g.rel（.kilo/plans/ 下相对路径）与治理 schema artifactNames（含 .kilo/plans/ 前缀）
//   同判；与 spec/governance-schema.json artifactNames 同源（parity selftest 对账）；lease 不入路由
//   （write 面已在更早的 isLeaseArtifactRel 闸拒绝）。
const ARTIFACT_ROUTES = [
  { type: 'evidence', re: /^(?:\.kilo\/plans\/)?test-evidence\/.+-test-evidence\.md$/ },
  { type: 'shadowDraft', re: /^(?:\.kilo\/plans\/)?review\/.+-shadow-draft\.md$/ },
  { type: 'shadowR2', re: /^(?:\.kilo\/plans\/)?review\/.+-r2-shadow-plan\.md$/ },
  { type: 'shadowR1', re: /^(?:\.kilo\/plans\/)?review\/.+-shadow-plan\.md$/ },
  { type: 'prR2', re: /^(?:\.kilo\/plans\/)?pr-review\/.+-r2-pr-review\.md$/ },
  { type: 'prR1', re: /^(?:\.kilo\/plans\/)?pr-review\/.+-pr-review\.md$/ },
  { type: 'plan', re: /^(?:\.kilo\/plans\/)?\d{8,14}-[^/]*\.md$/ },
];
function artifactTypeForRel(rel) {
  const s = String(rel || '').replace(/\\/g, '/');
  if (/\.lease\.md$/.test(s)) return null;
  for (const r of ARTIFACT_ROUTES) if (r.re.test(s)) return r.type;
  return null;
}
// 影子复审报告骨架（plan-reviewer 角色无条件必需机读行；REWORK=/REPLACEMENT_PASS= 条件行不预填）。
const SHADOW_REPORT_SKELETON = [
  '# 计划复审报告（影子对账）：__FILL__',
  '',
  'VERDICT: __FILL__',
  'ATTACKS=__FILL__',
  'PENETRATIONS=__FILL__',
  'SHADOW_PASS=__FILL__',
  'LEDGER_SCAN=__FILL__',
  'LEDGER_RECEIPT=__FILL__',
  '',
  '【第一部分：独立影子实现计划全文】',
  '',
  '__FILL__',
  '',
  '【第二部分：双卷镜像差集对账表】',
  '',
  '__FILL__',
  '',
  '【第三部分：盘面事实与命令复跑核验表】',
  '',
  '__FILL__',
].join('\n');
// PR 复审报告骨架（pr-reviewer 角色无条件必需机读行；REWORK= 仅 NO-GO、REPLACEMENT_PASS= 条件行不预填）。
const PR_REPORT_SKELETON = [
  '# PR 复审报告：__FILL__',
  '',
  'VERDICT: __FILL__',
  'TRUTH_PASS=__FILL__',
  'SEMANTIC_PASS=__FILL__',
  'LEDGER_SCAN=__FILL__',
  'LEDGER_RECEIPT=__FILL__',
  '',
  '## 结论与 E 清单',
  '',
  '__FILL__',
].join('\n');
const SKELETONS = {
  plan: [
    '# 计划：__FILL__',
    '',
    '> **状态：** 待审批',
    '> **授权门槛声明（逐字）：** 本计划文件本身不等于执行授权；计划审批、执行授权、Git 集成始终是三个独立闸门。',
    '> **创建时间：** __FILL__',
    '> **复审轮次：** r1（待派发）',
    'RISK_BASIS=__FILL__|否|否|否|否',
    'RISK_TIER=GOVERNED',
    '',
    '## Goal',
    '',
    '__FILL__',
    '',
    '## Files',
    '',
    '| 动作 | 文件 |',
    '| --- | --- |',
    '',
    '## 行为契约',
    '',
    '__FILL__',
    '',
    '## 步骤',
    '',
    '__FILL__',
    '',
    '## 明确不纳入的事项',
    '',
    '__FILL__',
    '',
    '## 成功标准',
    '',
    '__FILL__',
    '',
    '## 未验证假设',
    '',
    '__FILL__',
    '',
    '## 已运行核实清单',
    '',
    '__FILL__',
  ].join('\n'),
  evidence: [
    '# 证据日志：__FILL__',
    '',
    '## 已运行核实清单',
    '',
    '__FILL__',
    '',
    'STEP_EXECUTION_BEGIN',
    'STEP_ID=__FILL__ status=__FILL__ evidence=__FILL__ test_exit=__FILL__',
    'STEP_EXECUTION_END',
  ].join('\n'),
  shadowDraft: [
    '# 影子实现计划草稿：__FILL__',
    '',
    '【影子实现计划】',
    '',
    '## Goal',
    '',
    '__FILL__',
    '',
    '## Files',
    '',
    '| 动作 | 文件 |',
    '| --- | --- |',
    '',
    '## 步骤',
    '',
    '__FILL__',
  ].join('\n'),
  shadowR1: SHADOW_REPORT_SKELETON,
  shadowR2: SHADOW_REPORT_SKELETON,
  prR1: PR_REPORT_SKELETON,
  prR2: PR_REPORT_SKELETON,
};
function artifactSkeletonFor(type) {
  return Object.prototype.hasOwnProperty.call(SKELETONS, type) ? SKELETONS[type] : null;
}
function artifactSkeletonWithSentinel(type, sentinelId) {
  const body = artifactSkeletonFor(type);
  if (body === null) return null;
  return body + '\n' + '<!-- LANDER:CONTINUE:' + String(sentinelId || '') + ' -->' + '\n';
}
return { artifactTypeForRel, artifactSkeletonFor, artifactSkeletonWithSentinel, ARTIFACT_ROUTES, SKELETON_PLACEHOLDER, SKELETONS };
};
// ARTIFACT-SKELETONS:END
