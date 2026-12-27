// checks/triage-truth-table.mjs — 分诊 Action / FIX_VERDICT / OSCILLATION_STATE 单一可执行真值表。
// 零 IO 纯函数：技能散文（skills/review-triage-archaeology/SKILL.md）描述本表，
//   checks/triage-truth-table-selftest.mjs 枚举对账散文与本表一致。优先级链：
//   信号命中 → REFUSE_VARIANT_FIX（优先于一切）；否则按 Action 映射。
export function decideAction(item) {
  const { validity, defectClass, firstAppearance, origin, locked, sameClassTpCount, localFixEliminatesMechanism } = item;
  if (validity === 'UNVERIFIED') return 'INVESTIGATE';
  if (validity !== 'TRUE_POSITIVE') return 'NO_ACTION';
  // #9：FIX_INDUCED 一律升阶（技能 §0 STRUCTURAL_REMEDIATION 触发④），与 firstClassBranch 的排除口径一致；
  //   decideAction 为 Action 唯一真值源，技能散文（review-triage-archaeology）引用本表。
  const isolatedBranch = defectClass === 'ISOLATED' && origin !== 'FIX_INDUCED';
  const firstClassBranch = firstAppearance === true && sameClassTpCount === 1
    && origin !== 'FIX_INDUCED' && localFixEliminatesMechanism === true;
  if (!locked && (isolatedBranch || firstClassBranch)) return 'POINT_FIX';
  return 'STRUCTURAL_REMEDIATION';
}

export function decideFixVerdict(action, signals, options = {}) {
  if (Array.isArray(signals) && signals.length > 0) return 'REFUSE_VARIANT_FIX';
  if (action === 'STRUCTURAL_REMEDIATION') return 'STRUCTURAL_ONLY';
  if (action === 'POINT_FIX') {
    // 解耦放行（批次 REFUSE_VARIANT_FIX 时的孤立点修豁免）：仅当人类已登记残余接受
    //   （residualAccepted）且条目为孤立点修（decoupledIsolated）双真才放行；任一缺失
    //   仍拒。未传 options（batchRefused 缺省 false）保持旧行为：POINT_FIX 直接放行。
    //   解耦只放行孤立 POINT_FIX，不放行变体修复与结构改造，CIRCUIT_STATE 保持 LOCKED。
    if (options.batchRefused === true
      && !(options.residualAccepted === true && options.decoupledIsolated === true)) {
      return 'REFUSE_VARIANT_FIX';
    }
    return 'POINT_FIX_ALLOWED';
  }
  return 'N/A';
}

export function decideOscillationState(metrics) {
  const { tpCount, fixInduced, badFixRate, variantRecurrence, consecutiveNonDecreasing } = metrics;
  if (tpCount === 0) return 'NONE';
  if (badFixRate === 'UNBOUNDED' || (typeof badFixRate === 'number' && badFixRate >= 1.0)
    || (consecutiveNonDecreasing === true && variantRecurrence === true)) return 'DIVERGENT';
  if (fixInduced > 0) return 'BAD_FIX_DETECTED';
  return 'DISTINCT_ISOLATED';
}
