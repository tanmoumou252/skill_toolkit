// checks/triage-truth-table-selftest.mjs — 分诊真值表机器对账。
// 契约：Action 与 FIX_VERDICT 共用单一优先级链；OSCILLATION_STATE 四值互斥闭集；
//   ALREADY_FIXED 三要素单源定义；LOCKED 类永不映射 POINT_FIX_ALLOWED。
// 枚举闭集输入空间断言唯一性、优先级一致性与守恒；散文对账断言定义单源与值域一致。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

let tt;
try {
  tt = require('./triage-truth-table.mjs');
} catch (e) {
  console.log('FAIL triage-truth-table-loadable ' + e.message);
  console.log('triage-truth-table-selftest failures=1');
  process.exit(1);
}
check('truth-table-exports', typeof tt.decideAction === 'function'
  && typeof tt.decideFixVerdict === 'function'
  && typeof tt.decideOscillationState === 'function');

// —— decideAction 枚举 ——
{
  let bad = null;
  const validities = ['TRUE_POSITIVE', 'ALREADY_FIXED', 'FALSE_POSITIVE', 'STALE_CONTRACT', 'ACCEPTED_RISK', 'UNVERIFIED'];
  const classes = [
    { defectClass: 'ISOLATED', firstAppearance: false },
    { defectClass: 'ShotgunParser', firstAppearance: true },
    { defectClass: 'ShotgunParser', firstAppearance: false },
  ];
  const origins = ['REGRESSION', 'FIX_INDUCED', 'LATENT', 'UNKNOWN_ORIGIN'];
  for (const validity of validities) {
    for (const cls of classes) {
      for (const origin of origins) {
        for (const locked of [true, false]) {
          for (const sameClassTpCount of [1, 2]) {
            for (const localFixEliminatesMechanism of [true, false]) {
              const item = { validity, defectClass: cls.defectClass, firstAppearance: cls.firstAppearance, origin, locked, sameClassTpCount, localFixEliminatesMechanism };
              const a = tt.decideAction(item);
              if (!['NO_ACTION', 'INVESTIGATE', 'POINT_FIX', 'STRUCTURAL_REMEDIATION'].includes(a)) { bad = { item, a, why: 'unknown action' }; }
              if (validity !== 'TRUE_POSITIVE') {
                const want = validity === 'UNVERIFIED' ? 'INVESTIGATE' : 'NO_ACTION';
                if (a !== want && !bad) bad = { item, a, want, why: 'non-TP mapping' };
              }
              if (validity === 'TRUE_POSITIVE' && a === 'POINT_FIX' && locked && !bad) bad = { item, a, why: 'LOCKED mapped to POINT_FIX' };
              if (validity === 'TRUE_POSITIVE' && a === 'POINT_FIX' && cls.defectClass === 'ShotgunParser' && !cls.firstAppearance && !bad) bad = { item, a, why: 'non-first standard class POINT_FIX' };
              if (validity === 'TRUE_POSITIVE' && a === 'POINT_FIX' && origin === 'FIX_INDUCED' && !bad) bad = { item, a, why: 'FIX_INDUCED mapped to POINT_FIX' };
              if (bad) break;
            }
            if (bad) break;
          }
          if (bad) break;
        }
        if (bad) break;
      }
      if (bad) break;
    }
    if (bad) break;
  }
  check('decideAction-enumeration', bad === null, JSON.stringify(bad));
  // 正例：首次标准类 + 同类恰 1 条 + 非 FIX_INDUCED + 可消除机制 → POINT_FIX。
  check('decideAction-first-class-point-fix',
    tt.decideAction({ validity: 'TRUE_POSITIVE', defectClass: 'ShotgunParser', firstAppearance: true, origin: 'LATENT', locked: false, sameClassTpCount: 1, localFixEliminatesMechanism: true }) === 'POINT_FIX');
  check('decideAction-isolated-point-fix',
    tt.decideAction({ validity: 'TRUE_POSITIVE', defectClass: 'ISOLATED', firstAppearance: false, origin: 'REGRESSION', locked: false, sameClassTpCount: 1, localFixEliminatesMechanism: false }) === 'POINT_FIX');
  check('decideAction-locked-structural',
    tt.decideAction({ validity: 'TRUE_POSITIVE', defectClass: 'ISOLATED', firstAppearance: false, origin: 'REGRESSION', locked: true, sameClassTpCount: 1, localFixEliminatesMechanism: true }) === 'STRUCTURAL_REMEDIATION');
  // #9 负向：ISOLATED + FIX_INDUCED + 未锁定 必须升阶 STRUCTURAL_REMEDIATION（技能 §0 触发④），不得落入 POINT_FIX。
  check('decideAction-isolated-fix-induced-structural',
    tt.decideAction({ validity: 'TRUE_POSITIVE', defectClass: 'ISOLATED', firstAppearance: false, origin: 'FIX_INDUCED', locked: false, sameClassTpCount: 1, localFixEliminatesMechanism: false }) === 'STRUCTURAL_REMEDIATION');
}

// —— decideFixVerdict 枚举（七信号子集 × Action）——
{
  let bad = null;
  const allSignals = [1, 2, 3, 4, 5, 6, 7];
  for (let mask = 0; mask < 128 && !bad; mask += 1) {
    const signals = allSignals.filter((s) => (mask & (1 << (s - 1))) !== 0);
    for (const action of ['POINT_FIX', 'STRUCTURAL_REMEDIATION']) {
      const v = tt.decideFixVerdict(action, signals);
      const want = signals.length > 0 ? 'REFUSE_VARIANT_FIX'
        : (action === 'STRUCTURAL_REMEDIATION' ? 'STRUCTURAL_ONLY' : 'POINT_FIX_ALLOWED');
      if (v !== want) bad = { action, signals, v, want };
      if (v === 'POINT_FIX_ALLOWED' && action !== 'POINT_FIX' && !bad) bad = { action, signals, v, why: 'POINT_FIX_ALLOWED without POINT_FIX' };
    }
  }
  check('decideFixVerdict-enumeration', bad === null, JSON.stringify(bad));
}

// —— decideFixVerdict 解耦裁决（批次 REFUSE_VARIANT_FIX 时孤立点修放行）——
// 契约：解耦只放行已登记残余 + 孤立点修双真者；变体信号/结构改造/任一缺失仍拒。
{
  const dec = (action, signals, options) => tt.decideFixVerdict(action, signals, options);
  check('decideFixVerdict-decoupled-structural-still-only',
    dec('STRUCTURAL_REMEDIATION', [], { residualAccepted: true, decoupledIsolated: true, batchRefused: true }) === 'STRUCTURAL_ONLY');
  check('decideFixVerdict-decoupled-variant-signal-still-refused',
    dec('POINT_FIX', [1], { residualAccepted: true, decoupledIsolated: true, batchRefused: true }) === 'REFUSE_VARIANT_FIX');
  check('decideFixVerdict-decoupled-isolated-point-fix-allowed',
    dec('POINT_FIX', [], { residualAccepted: true, decoupledIsolated: true, batchRefused: true }) === 'POINT_FIX_ALLOWED');
  check('decideFixVerdict-decoupled-missing-isolated-still-refused',
    dec('POINT_FIX', [], { residualAccepted: true, decoupledIsolated: false, batchRefused: true }) === 'REFUSE_VARIANT_FIX');
  check('decideFixVerdict-decoupled-missing-residual-accept-still-refused',
    dec('POINT_FIX', [], { residualAccepted: false, decoupledIsolated: true, batchRefused: true }) === 'REFUSE_VARIANT_FIX');
  // 未传 options 旧行为不变：batchRefused 缺省 false，POINT_FIX 直接放行。
  check('decideFixVerdict-no-options-legacy-behavior',
    tt.decideFixVerdict('POINT_FIX', []) === 'POINT_FIX_ALLOWED'
      && tt.decideFixVerdict('POINT_FIX', [], {}) === 'POINT_FIX_ALLOWED'
      && tt.decideFixVerdict('STRUCTURAL_REMEDIATION', []) === 'STRUCTURAL_ONLY'
      && tt.decideFixVerdict('NO_ACTION', []) === 'N/A');
}

// —— decideOscillationState 枚举 ——
{
  let bad = null;
  for (const tpCount of [0, 1, 5]) {
    // 现实约束：tpCount=0 时 fixInduced 必为 0 且坏修率无定义（null）。
    const fixInducedValues = tpCount === 0 ? [0] : [0, 1, 3];
    const rateValues = tpCount === 0 ? [null] : [null, 0.5, 1.0, 2.0, 'UNBOUNDED'];
    for (const fixInduced of fixInducedValues) {
      for (const badFixRate of rateValues) {
        for (const variantRecurrence of [true, false]) {
          for (const consecutiveNonDecreasing of [true, false]) {
            const v = tt.decideOscillationState({ tpCount, fixInduced, badFixRate, variantRecurrence, consecutiveNonDecreasing });
            if (!['NONE', 'DISTINCT_ISOLATED', 'BAD_FIX_DETECTED', 'DIVERGENT'].includes(v)) bad = { tpCount, fixInduced, badFixRate, variantRecurrence, consecutiveNonDecreasing, v, why: 'unknown value' };
            if (tpCount === 0 && v !== 'NONE' && !bad) bad = { tpCount, v, why: 'tpCount=0 must be NONE' };
            if (tpCount > 0 && v === 'NONE' && !bad) bad = { tpCount, v, why: 'NONE with tpCount>0' };
            if ((badFixRate === 'UNBOUNDED' || (typeof badFixRate === 'number' && badFixRate >= 1.0)) && v !== 'DIVERGENT' && !bad) bad = { badFixRate, v, why: 'rate>=1 must be DIVERGENT' };
            if (fixInduced > 0 && typeof badFixRate === 'number' && badFixRate < 1.0 && !variantRecurrence && v !== 'BAD_FIX_DETECTED' && !bad) bad = { fixInduced, badFixRate, v, why: 'expected BAD_FIX_DETECTED' };
            if (bad) break;
          }
          if (bad) break;
        }
        if (bad) break;
      }
      if (bad) break;
    }
    if (bad) break;
  }
  check('decideOscillationState-enumeration', bad === null, JSON.stringify(bad));
}

// —— 散文对账 ——
{
  const skill = fs.readFileSync(path.join(root, 'skills', 'review-triage-archaeology', 'SKILL.md'), 'utf8');
  const count = (sub) => skill.split(sub).length - 1;
  check('already-fixed-definition-single-source', count('① 修复在场') === 1, 'count=' + count('① 修复在场'));
  check('already-fixed-no-ledger-prerequisite', !skill.includes('无台账佐证者降级'));
  check('oscillation-template-four-values', count('`OSCILLATION_STATE`=<NONE|DISTINCT_ISOLATED|BAD_FIX_DETECTED|DIVERGENT>') === 1);
  check('oscillation-definition-mentions-distinct', count('DISTINCT_ISOLATED') >= 2);
  check('point-fix-two-branch-condition', skill.includes('首次出现') && skill.includes('未命中任何 `LOCKED`'));
  // #5：coderabbit-cli 停派上锁条件须收敛到真值表 SSOT——DISTINCT_ISOLATED（非同一族新孤立
  //   真缺陷）不自动停派上锁；上锁仅限同族复发/坏修/结构性缺陷。
  const crb = fs.readFileSync(path.join(root, 'skills', 'coderabbit-cli', 'SKILL.md'), 'utf8');
  check('coderabbit-cli-distinct-isolated-carve-out', crb.includes('DISTINCT_ISOLATED'));
  check('coderabbit-cli-lock-limited-to-recurrence-badfix-structural',
    crb.includes('同族复发') && crb.includes('FIX_INDUCED>0') && crb.includes('TP_STRUCTURAL'));
  // 解耦口径同步：coderabbit-cli 修复前闸须承认 DECOUPLED_POINT_FIX=ALLOWED（仅孤立点修），
  //   且 CIRCUIT_STATE=LOCKED 仍不放行常规复审（解耦 ≠ 解除熔断）。
  check('coderabbit-cli-decoupled-point-fix-allowed',
    crb.includes('DECOUPLED_POINT_FIX=ALLOWED') && crb.includes('仅放行孤立点修'));
  check('coderabbit-cli-circuit-locked-still-blocks-review',
    crb.includes('CIRCUIT_STATE=LOCKED') && crb.includes('不解除审查熔断'));
  // #7：分诊技能信号②/红旗判 FIX_INDUCED 须因果证据（Step 4 L1 边界切割），仅重叠位置不得直接判。
  check('triage-signal2-causal-evidence-required',
    skill.includes('仅为疑点信号') && skill.includes('须因果证据'));
  check('triage-redflag-causal-evidence-required',
    skill.includes('判 `FIX_INDUCED` 须因果证据'));
  // 解耦契约散文对账（计划 20261227020050）：残余裁决与孤立点修解耦口径须在技能中唯一在场。
  check('triage-accepted-residual-adjudication', skill.includes('ACCEPTED_RESIDUAL'));
  check('triage-decoupled-point-fix-allowed', skill.includes('DECOUPLED_POINT_FIX=ALLOWED'));
  check('triage-variant-not-downgraded', skill.includes('变体不得降级为 FALSE_POSITIVE'));
  check('triage-circuit-state-stays-locked', skill.includes('`CIRCUIT_STATE` 保持 `LOCKED`'));
  check('triage-decoupling-scope-limited',
    skill.includes('解耦只放行孤立 `POINT_FIX`，不放行变体/结构改造/常规复审'));
  check('triage-residual-disposition-machine-lines',
    skill.includes('- 残余处置：ACCEPTED_RESIDUAL|OPEN') && skill.includes('- 点修解耦：ALLOWED|BLOCKED'));
}

console.log('triage-truth-table-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
