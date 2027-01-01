// checks/governance-schema.mjs — 治理 Schema 单源：严格校验、风险/深度分类与 runtime pack 路径派生。
// 纯函数与读盘装载分离：分类函数接受已校验 schema，不回退硬编码常量；任何非法输入均 fail-closed。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// 风险块解析单源＝risk-tier-core.cjs 自含（唯一解析器经 mdParse 注入、riskFencePairs
// 注释盲配对，经 createRiskCore 工厂注入 routine 与 mdParse）。
import { PLATFORMS } from './registry.mjs';

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const createRiskCore = require('./risk-tier-core.cjs');
const MD_PARSE = require('./markdown-parse.cjs');
// 工厂注入单源：deriveRiskTierFromPlan 只消费 MD_PARSE 唯一解析器（MCP 侧由生成器同源拼接注入）。
const makeRiskCore = (routine, runModes) => createRiskCore({ routine, runModes, mdParse: MD_PARSE });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export const STRICT_TOP_KEYS = [
  'schemaVersion',
  'risk',
  'reviewDepths',
  'runModes',
  'runtimeProfiles',
  'platformLoaders',
  'artifactNames',
  'toolInvocation',
  'executionTrace',
  'alwaysOnTokens',
  'ruleExecutor',
];
export const PLATFORM_IDS = [...PLATFORMS];
export const PROFILE_IDS = ['execution', 'plan-writer', 'plan-reviewer', 'pr-reviewer'];

function invalid(reason) {
  return new Error('governance-schema-invalid: ' + reason);
}
function isRecord(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function int(v, name) {
  if (!Number.isInteger(v) || v < 0) throw invalid(name + ' 必须为非负整数');
  return v;
}
function bool(v, name) {
  if (typeof v !== 'boolean') throw invalid(name + ' 必须为规范布尔');
  return v;
}
function str(v, name) {
  if (typeof v !== 'string' || v.length === 0) throw invalid(name + ' 必须为非空字符串');
  return v;
}
function stringMap(v, keys, label) {
  if (!isRecord(v)) throw invalid(label + ' 必须为对象');
  for (const k of keys) str(v[k], label + '.' + k);
  const unexpected = Object.keys(v).filter((k) => !keys.includes(k));
  if (unexpected.length > 0) throw invalid(label + ' 未知键: ' + unexpected.join(','));
  return v;
}

function nonEmptyStringArray(value, name) {
  if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === 'string' && item.length > 0)) throw invalid(name + ' 必须为非空字符串数组');
  return value;
}
function validateExecutionTrace(value) {
  const label = 'executionTrace';
  if (!isRecord(value)) throw invalid(label + ' 必须为对象');
  const keys = ['schemaVersion', 'linePrefix', 'version', 'resultEnum', 'assertionEnum', 'phaseEnum', 'reviewModeEnum', 'roleEnum', 'channelEnum', 'worktreeHash', 'lastWinsKey', 'requiredKeys', 'optionalKeys', 'contextKeys', 'requiredOps'];
  const unexpected = Object.keys(value).filter((k) => !keys.includes(k));
  if (unexpected.length > 0) throw invalid(label + ' 未知键: ' + unexpected.join(','));
  if (value.schemaVersion !== 1) throw invalid(label + '.schemaVersion 必须为 1');
  if (value.version !== 1) throw invalid(label + '.version 必须为 1');
  if (value.linePrefix !== 'EXECUTION_TRACE=') throw invalid(label + '.linePrefix 非法');
  for (const key of ['resultEnum', 'assertionEnum', 'phaseEnum', 'reviewModeEnum', 'roleEnum', 'channelEnum', 'lastWinsKey', 'requiredKeys', 'optionalKeys', 'contextKeys']) nonEmptyStringArray(value[key], label + '.' + key);
  // lastWinsKey 完整上下文身份守门：生产契约为 clause/op + ctx.head/worktree/phase/reviewMode 六键；
  //   contextKeys 派生的其余 ctx.* 键（如 ctx.riskTier/ctx.role）允许出现但非必含——
  //   强行必含会改变 execution-trace 末胜出键语义（lastWinsKey 被逐字消费），超出本守卫范围。
  //   退化形态（纯 ["op"]、缺任一核心上下文键）与未知键一律拒绝。
  const coreLastWinsKeys = ['clause', 'op', 'ctx.head', 'ctx.worktree', 'ctx.phase', 'ctx.reviewMode'];
  const allowedLastWinsKeys = new Set([...coreLastWinsKeys, ...value.contextKeys.map((k) => 'ctx.' + k)]);
  for (const key of coreLastWinsKeys) {
    if (!value.lastWinsKey.includes(key)) throw invalid(label + '.lastWinsKey 缺 ' + key);
  }
  for (const key of value.lastWinsKey) {
    if (!allowedLastWinsKeys.has(key)) throw invalid(label + '.lastWinsKey 含未知键 ' + key);
  }
  for (const token of ['T', 'U', 'BLOCKED', 'SKIP', 'E', 'F']) if (!value.resultEnum.includes(token)) throw invalid(label + '.resultEnum 缺 ' + token);
  for (const token of ['PASS', 'FAIL', 'UNVERIFIED', 'INFO']) if (!value.assertionEnum.includes(token)) throw invalid(label + '.assertionEnum 缺 ' + token);
  if (!isRecord(value.worktreeHash) || value.worktreeHash.algorithm !== 'sha256') throw invalid(label + '.worktreeHash 非 sha256');
  nonEmptyStringArray(value.worktreeHash.exclude, label + '.worktreeHash.exclude');
  nonEmptyStringArray(value.worktreeHash.inputs, label + '.worktreeHash.inputs');
  if (!Array.isArray(value.requiredOps) || value.requiredOps.length !== 8) throw invalid(label + '.requiredOps 必须恰为 8 项');
  const identities = new Set();
  for (const op of value.requiredOps) {
    if (!isRecord(op)) throw invalid(label + '.requiredOps 条目非法');
    const opKeys = ['clause', 'op', 'phase', 'reviewMode', 'assertion', 'trigger', 'expected', 'ctxIgnore'];
    const opUnexpected = Object.keys(op).filter((k) => !opKeys.includes(k));
    if (opUnexpected.length > 0) throw invalid(label + '.requiredOps 未知键: ' + opUnexpected.join(','));
    str(op.clause, label + '.requiredOps.clause');
    str(op.op, label + '.requiredOps.op');
    str(op.trigger, label + '.requiredOps.trigger');
    if (!value.phaseEnum.includes(op.phase)) throw invalid(label + '.requiredOps.phase 不在值域');
    if (!value.reviewModeEnum.includes(op.reviewMode) && op.reviewMode !== 'ANY') throw invalid(label + '.requiredOps.reviewMode 不在值域');
    if (!value.assertionEnum.includes(op.assertion)) throw invalid(label + '.requiredOps.assertion 不在值域');
    if (!isRecord(op.expected)) throw invalid(label + '.requiredOps.expected 必须为对象');
    // ctxIgnore 可选条目键——数组，每项 "ctx.<k>" 且 k ∈ contextKeys（闭集派生），允许空数组；
    // 消费侧 makeContextMatcher 仅豁免 contextKeys 成员（豁免面不外溢）。
    if ('ctxIgnore' in op) {
      if (!Array.isArray(op.ctxIgnore)) throw invalid(label + '.requiredOps.ctxIgnore 必须为数组');
      for (const key of op.ctxIgnore) {
        if (typeof key !== 'string' || !key.startsWith('ctx.') || !value.contextKeys.includes(key.slice(4))) throw invalid(label + '.requiredOps.ctxIgnore 项须为 ctx.* 且属 contextKeys 值域');
      }
    }
    const identity = JSON.stringify([op.clause, op.op, op.phase, op.reviewMode]);
    if (identities.has(identity)) throw invalid(label + '.requiredOps 重复: ' + identity);
    identities.add(identity);
  }
  return value;
}

function validateRuleExecutor(value) {
  const label = 'ruleExecutor';
  if (!isRecord(value)) throw invalid(label + ' 必须为对象');
  const unexpected = Object.keys(value).filter((k) => k !== 'rules');
  if (unexpected.length > 0) throw invalid(label + ' 未知键: ' + unexpected.join(','));
  if (!Array.isArray(value.rules)) throw invalid(label + '.rules 必须为数组');
  const ids = new Set();
  const kinds = new Set(['required_text', 'forbidden_cooccurrence', 'required_all_tokens', 'forbidden_pattern']);
  for (const rule of value.rules) {
    if (!isRecord(rule)) throw invalid(label + '.rules 条目必须为对象');
    const ruleKeys = ['id', 'kind', 'scope', 'msg', 'value', 'values', 'first', 'second'];
    const ruleUnexpected = Object.keys(rule).filter((k) => !ruleKeys.includes(k));
    if (ruleUnexpected.length > 0) throw invalid(label + '.rules 未知键: ' + ruleUnexpected.join(','));
    str(rule.id, label + '.rules.id');
    str(rule.kind, label + '.rules.kind');
    str(rule.scope, label + '.rules.scope');
    str(rule.msg, label + '.rules.msg');
    if (ids.has(rule.id)) throw invalid(label + '.rules 重复 id: ' + rule.id);
    ids.add(rule.id);
    if (!kinds.has(rule.kind)) throw invalid(label + '.rules 未知 kind: ' + rule.kind);
    if (rule.kind === 'required_text') {
      str(rule.value, label + '.rules.value');
      if ('first' in rule || 'second' in rule || 'values' in rule) throw invalid(label + '.required_text 不得含 first/second/values');
    } else if (rule.kind === 'required_all_tokens') {
      if (!Array.isArray(rule.values) || rule.values.length === 0) throw invalid(label + '.required_all_tokens.values 必须为非空数组');
      for (const token of rule.values) str(token, label + '.required_all_tokens.values item');
      if ('value' in rule || 'first' in rule || 'second' in rule) throw invalid(label + '.required_all_tokens 不得含 value/first/second');
    } else if (rule.kind === 'forbidden_pattern') {
      str(rule.value, label + '.rules.value');
      if ('values' in rule || 'first' in rule || 'second' in rule) throw invalid(label + '.forbidden_pattern 不得含 values/first/second');
      try { new RegExp(rule.value, 'm'); } catch { throw invalid(label + '.forbidden_pattern 非法正则: ' + rule.id); }
    } else {
      str(rule.first, label + '.rules.first');
      str(rule.second, label + '.rules.second');
      if ('value' in rule || 'values' in rule) throw invalid(label + '.forbidden_cooccurrence 不得含 value/values');
    }
    try { new RegExp(rule.scope, 'm'); } catch { throw invalid(label + '.rules.scope 非法正则: ' + rule.id); }
    if (rule.kind === 'forbidden_cooccurrence') {
      try { new RegExp(rule.first, 'm'); } catch { throw invalid(label + '.rules.first 非法正则: ' + rule.id); }
      try { new RegExp(rule.second, 'm'); } catch { throw invalid(label + '.rules.second 非法正则: ' + rule.id); }
    }
  }
  return value;
}

export function validateGovernanceSchema(schema) {
  if (!isRecord(schema)) throw invalid('顶层必须为对象');
  const unexpected = Object.keys(schema).filter((k) => !STRICT_TOP_KEYS.includes(k));
  if (unexpected.length > 0) throw invalid('未知顶层键: ' + unexpected.join(','));
  if (!Number.isInteger(schema.schemaVersion) || schema.schemaVersion !== 2) throw invalid('schemaVersion 必须为 2');

  const risk = schema.risk;
  if (!isRecord(risk)) throw invalid('risk 必须为对象');
  const riskKeys = ['basisKey', 'basisFormat', 'tierKey', 'routine', 'fallbackTier'];
  const rUnexpected = Object.keys(risk).filter((k) => !riskKeys.includes(k));
  if (rUnexpected.length > 0) throw invalid('risk 未知键: ' + rUnexpected.join(','));
  str(risk.basisKey, 'risk.basisKey');
  if (risk.basisKey !== 'RISK_BASIS') throw invalid('risk.basisKey 必须为 RISK_BASIS');
  str(risk.basisFormat, 'risk.basisFormat');
  if (risk.basisFormat !== 'RISK_BASIS=<Files>|<是|否>|<是|否>|<是|否>|<是|否>') throw invalid('risk.basisFormat 非闭集');
  str(risk.tierKey, 'risk.tierKey');
  if (risk.tierKey !== 'RISK_TIER') throw invalid('risk.tierKey 必须为 RISK_TIER');
  if (risk.fallbackTier !== 'GOVERNED') throw invalid('risk.fallbackTier 必须为 GOVERNED');
  const routine = risk.routine;
  if (!isRecord(routine)) throw invalid('risk.routine 必须为对象');
  const rk = ['maxFiles', 'codeOrConfig', 'enforcementOrSecurity', 'externalSideEffect', 'crossModule'];
  const rkUnexpected = Object.keys(routine).filter((k) => !rk.includes(k));
  if (rkUnexpected.length > 0) throw invalid('risk.routine 未知键: ' + rkUnexpected.join(','));
  int(routine.maxFiles, 'risk.routine.maxFiles');
  for (const k of rk.slice(1)) bool(routine[k], 'risk.routine.' + k);

  const depths = schema.reviewDepths;
  if (!isRecord(depths)) throw invalid('reviewDepths 必须为对象');
  const dkUnexpected = Object.keys(depths).filter((k) => !['mini', 'standard', 'deep'].includes(k));
  if (dkUnexpected.length > 0) throw invalid('reviewDepths 未知键: ' + dkUnexpected.join(',') + (dkUnexpected.includes('light') ? '（light 已改名 mini，破坏性升级，无兼容别名）' : ''));
  if (!isRecord(depths.mini) || !isRecord(depths.standard) || !isRecord(depths.deep)) throw invalid('reviewDepths 档位必须为对象');
  int(depths.mini.maxFiles, 'reviewDepths.mini.maxFiles');
  bool(depths.mini.docsOnly, 'reviewDepths.mini.docsOnly');
  int(depths.standard.minFiles, 'reviewDepths.standard.minFiles');
  int(depths.standard.maxFiles, 'reviewDepths.standard.maxFiles');
  int(depths.deep.minFiles, 'reviewDepths.deep.minFiles');
  bool(depths.deep.crossModule, 'reviewDepths.deep.crossModule');
  if (routine.maxFiles >= depths.standard.maxFiles) throw invalid('routine.maxFiles 必须小于 standard.maxFiles');
  if (depths.mini.maxFiles !== routine.maxFiles) throw invalid('reviewDepths.mini.maxFiles 必须等于 risk.routine.maxFiles');
  if (depths.standard.minFiles !== depths.mini.maxFiles + 1) throw invalid('reviewDepths.standard.minFiles 必须等于 mini.maxFiles + 1');
  if (depths.standard.minFiles > depths.standard.maxFiles) throw invalid('reviewDepths.standard.minFiles 不得大于 standard.maxFiles');
  if (depths.deep.minFiles !== depths.standard.maxFiles + 1) throw invalid('reviewDepths.deep.minFiles 必须等于 standard.maxFiles + 1');

  const runModes = schema.runModes;
  if (!isRecord(runModes)) throw invalid('runModes 必须为对象');
  const rmUnexpected = Object.keys(runModes).filter((k) => !['key', 'tierMap', 'fast', 'full'].includes(k));
  if (rmUnexpected.length > 0) throw invalid('runModes 未知键: ' + rmUnexpected.join(','));
  str(runModes.key, 'runModes.key');
  if (runModes.key !== 'RUN_MODE') throw invalid('runModes.key 必须为 RUN_MODE');
  stringMap(runModes.tierMap, ['ROUTINE', 'GOVERNED'], 'runModes.tierMap');
  if (runModes.tierMap.ROUTINE === runModes.tierMap.GOVERNED) throw invalid('runModes.tierMap 必须双射（ROUTINE 与 GOVERNED 不得同值）');
  if (runModes.tierMap.ROUTINE !== 'fast' || runModes.tierMap.GOVERNED !== 'full') throw invalid('runModes.tierMap 必须为 ROUTINE=fast / GOVERNED=full');
  for (const modeKey of ['fast', 'full']) {
    const m = runModes[modeKey];
    if (!isRecord(m)) throw invalid('runModes.' + modeKey + ' 必须为对象');
    const mk = ['shadowReview', 'loadRuntimePack', 'loadAst'];
    const mkUnexpected = Object.keys(m).filter((k) => !mk.includes(k));
    if (mkUnexpected.length > 0) throw invalid('runModes.' + modeKey + ' 未知键: ' + mkUnexpected.join(','));
    for (const k of mk) bool(m[k], 'runModes.' + modeKey + '.' + k);
  }
  if (runModes.fast.shadowReview !== false) throw invalid('runModes.fast.shadowReview 必须为 false');
  if (runModes.full.shadowReview !== true) throw invalid('runModes.full.shadowReview 必须为 true');

  const profiles = schema.runtimeProfiles;
  if (!isRecord(profiles)) throw invalid('runtimeProfiles 必须为对象');
  const pUnexpected = Object.keys(profiles).filter((k) => !PROFILE_IDS.includes(k));
  if (pUnexpected.length > 0) throw invalid('runtimeProfiles 未知 profile: ' + pUnexpected.join(','));
  for (const id of PROFILE_IDS) {
    const p = profiles[id];
    if (!isRecord(p)) throw invalid('runtimeProfiles.' + id + ' 必须为对象');
    const pk = ['bootstrapMaxNonWhitespace', 'productMaxBytes', 'packMaxBytes', 'alwaysOnTokens', 'checklistCount'];
    const pkUnexpected = Object.keys(p).filter((k) => !pk.includes(k));
    if (pkUnexpected.length > 0) throw invalid('runtimeProfiles.' + id + ' 未知键: ' + pkUnexpected.join(','));
    int(p.bootstrapMaxNonWhitespace, 'runtimeProfiles.' + id + '.bootstrapMaxNonWhitespace');
    int(p.productMaxBytes, 'runtimeProfiles.' + id + '.productMaxBytes');
    int(p.packMaxBytes, 'runtimeProfiles.' + id + '.packMaxBytes');
    int(p.checklistCount, 'runtimeProfiles.' + id + '.checklistCount');
    if (!Array.isArray(p.alwaysOnTokens) || !p.alwaysOnTokens.every((t) => typeof t === 'string' && t.length > 0)) {
      throw invalid('runtimeProfiles.' + id + '.alwaysOnTokens 必须为非空字符串数组');
    }
  }
  stringMap(schema.platformLoaders, PLATFORM_IDS, 'platformLoaders');
  stringMap(schema.toolInvocation, PLATFORM_IDS, 'toolInvocation');
  stringMap(schema.artifactNames, [
    'plan', 'evidence', 'shadowDraft', 'shadowR1', 'shadowR2', 'prR1', 'prR2', 'lease',
  ], 'artifactNames');
  validateExecutionTrace(schema.executionTrace);
  if (!Array.isArray(schema.alwaysOnTokens) || schema.alwaysOnTokens.length === 0
    || !schema.alwaysOnTokens.every((t) => typeof t === 'string' && t.length > 0)) {
    throw invalid('alwaysOnTokens 必须为非空字符串数组');
  }
  validateRuleExecutor(schema.ruleExecutor);
  return schema;
}

export function loadGovernanceSchema(root = ROOT) {
  let raw;
  try { raw = fs.readFileSync(path.join(root, 'spec', 'governance-schema.json'), 'utf8'); }
  catch (e) { throw invalid('无法读取 spec/governance-schema.json: ' + e.message); }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (e) { throw invalid('JSON 解析失败: ' + e.message); }
  return validateGovernanceSchema(parsed);
}

// Files 标题判定单源：编号前缀（## 5.Files清单）与中文后缀（清单/声明）识别；
// plan-files.mjs 复用本正则；切格单源于唯一解析器 splitTableCells（IR 行内节点）。
export const FILES_HEADING_RE = /^## (?:\d+(?:\.\d+)*\.?[ \t]*)?Files(?:[ \t]*(?:清单|声明))?(?![\w\u4e00-\u9fff-])/;

export function deriveRiskBasis(input, schema) {
  const core = createRiskCore({ routine: (schema || loadGovernanceSchema(ROOT)).risk.routine });
  try { return core.deriveRiskBasis(input); }
  catch (e) { throw invalid(String((e && e.message) || e)); }
}

export function deriveRiskBasisFromPlan(planText, schema) {
  const s = schema || loadGovernanceSchema(ROOT);
  const core = makeRiskCore(s.risk.routine, s.runModes);
  const out = core.deriveRiskTierFromPlan(planText);
  // dev 公共面（I15）：declared 为 MCP-only 输出，不进 dev 返回；runMode 与 MCP 同源同形。
  return { basis: out.basis, tier: out.tier, mismatch: out.mismatch, reasons: out.reasons, runMode: out.runMode };
}

export function parseRiskBasis(line) {
  // parse 为纯函数：解析路径不读盘、不依赖 schema（core.parseRiskBasis 只消费正则）。
  return createRiskCore({ routine: { maxFiles: 3, codeOrConfig: false, enforcementOrSecurity: false, externalSideEffect: false, crossModule: false } }).parseRiskBasis(line);
}

export function classifyRisk(basis, schema) {
  const s = schema || loadGovernanceSchema(ROOT);
  const core = createRiskCore({ routine: s.risk.routine });
  return core.classifyRisk(basis);
}

export function classifyRunMode(tier, schema) {
  const map = schema && schema.runModes && schema.runModes.tierMap;
  if (!map || typeof tier !== 'string' || !Object.prototype.hasOwnProperty.call(map, tier)) return 'full';
  const mode = map[tier];
  return mode === 'fast' || mode === 'full' ? mode : 'full';
}

export function classifyReviewDepth(basis, schema) {
  const risk = classifyRisk(basis, schema);
  const b = basis || parseRiskBasis('');
  if (!schema) return { depth: 'deep', runMode: 'full', tier: risk.tier };
  const runMode = classifyRunMode(risk.tier, schema);
  if (runMode === 'fast') return { depth: 'N/A', runMode: 'fast', tier: risk.tier };
  const deep = schema.reviewDepths.deep;
  if ((deep.crossModule && b.crossModule) || b.files >= deep.minFiles) return { depth: 'deep', runMode: 'full', tier: risk.tier };
  const mini = schema.reviewDepths.mini;
  if (b.valid && b.files <= mini.maxFiles && b.codeOrConfig === false) return { depth: 'mini', runMode: 'full', tier: risk.tier };
  return { depth: 'standard', runMode: 'full', tier: risk.tier };
}

export function runtimePackName(platform, profile) {
  return 'runtime-' + platform + '-' + profile + '-governance';
}
export function runtimePackPath(platform, profile) {
  if (!PLATFORM_IDS.includes(platform)) throw invalid('未知 platform: ' + String(platform));
  if (!PROFILE_IDS.includes(profile)) throw invalid('未知 runtime profile: ' + String(profile));
  return 'skills/' + runtimePackName(platform, profile) + '/SKILL.md';
}
export function schemaSlots(schema) {
  const s = schema || loadGovernanceSchema(ROOT);
  return {
    'schema.reviewDepths.mini.maxFiles': String(s.reviewDepths.mini.maxFiles),
    'schema.reviewDepths.standard.minFiles': String(s.reviewDepths.standard.minFiles),
    'schema.reviewDepths.standard.maxFiles': String(s.reviewDepths.standard.maxFiles),
    'schema.reviewDepths.deep.minFiles': String(s.reviewDepths.deep.minFiles),
    'schema.risk.basisFormat': String(s.risk.basisFormat),
  };
}
