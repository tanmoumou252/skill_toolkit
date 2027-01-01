// artifact-skeleton-parity-selftest.mjs — 产物骨架单源对账（路由 / 占位符 fail-closed / 条件行缺席 / 哨兵 / 字段集 / 拼接新鲜度）。
// 期望值由契约推导：artifactNames（spec/governance-schema.json）、角色必需行字段表（mcp 源文）、
// 占位符保守档（risk-tier-core 封闭语法）。不抄录实现返回值。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { deriveRiskBasisFromPlan, loadGovernanceSchema } from './governance-schema.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);

let failed = 0;
let total = 0;
function check(name, ok, detail = '') {
  total += 1;
  if (!ok) failed += 1;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (ok ? '' : ' :: ' + detail));
}

const SAMPLE_ID = '20261228000000-sample';
const schema = loadGovernanceSchema(ROOT);
const mcpSrc = fs.readFileSync(path.join(ROOT, 'mcp', 'plan-governor.js'), 'utf8');
let skeletonSrc = '';
try { skeletonSrc = fs.readFileSync(path.join(ROOT, 'checks', 'artifact-skeletons.cjs'), 'utf8'); } catch { skeletonSrc = ''; }

// —— 1. 骨架单源可加载且导出契约面 ——
let artifactTypeForRel = null;
let artifactSkeletonFor = null;
let artifactSkeletonWithSentinel = null;
try {
  const factory = require('./artifact-skeletons.cjs');
  const skel = factory({});
  artifactTypeForRel = skel.artifactTypeForRel;
  artifactSkeletonFor = skel.artifactSkeletonFor;
  artifactSkeletonWithSentinel = skel.artifactSkeletonWithSentinel;
  check('artifact-skeletons-exports',
    typeof artifactTypeForRel === 'function' && typeof artifactSkeletonFor === 'function'
      && typeof artifactSkeletonWithSentinel === 'function');
} catch (e) {
  check('artifact-skeletons-exports', false, String((e && e.message) || e));
}

// —— 2. 路由：样本七类形态各命中对应类型；r2 先于 r1；未知/租约 → null ——
if (artifactTypeForRel) {
  const routes = [
    ['.kilo/plans/' + SAMPLE_ID + '.md', 'plan'],
    ['.kilo/plans/test-evidence/' + SAMPLE_ID + '-test-evidence.md', 'evidence'],
    ['.kilo/plans/review/' + SAMPLE_ID + '-shadow-draft.md', 'shadowDraft'],
    ['.kilo/plans/review/' + SAMPLE_ID + '-shadow-plan.md', 'shadowR1'],
    ['.kilo/plans/review/' + SAMPLE_ID + '-r2-shadow-plan.md', 'shadowR2'],
    ['.kilo/plans/pr-review/' + SAMPLE_ID + '-pr-review.md', 'prR1'],
    ['.kilo/plans/pr-review/' + SAMPLE_ID + '-r2-pr-review.md', 'prR2'],
  ];
  for (const [rel, want] of routes) {
    const got = artifactTypeForRel(rel);
    check('route:' + want, got === want, 'rel=' + rel + ' got=' + got);
  }
  // 写面闸 g.rel 为 .kilo/plans/ 下相对路径（不含前缀），与治理 schema 全路径同判（调用点实参形态）。
  {
    const bad = [];
    for (const [rel, want] of routes) {
      const planRel = rel.startsWith('.kilo/plans/') ? rel.slice('.kilo/plans/'.length) : rel;
      const got = artifactTypeForRel(planRel);
      if (got !== want) bad.push(planRel + ' want=' + want + ' got=' + got);
    }
    check('route-plan-relative-forms', bad.length === 0, bad.join('; '));
  }
  check('route-r2-precedes-r1',
    artifactTypeForRel('.kilo/plans/review/' + SAMPLE_ID + '-r2-shadow-plan.md') === 'shadowR2'
      && artifactTypeForRel('.kilo/plans/review/' + SAMPLE_ID + '-shadow-plan.md') === 'shadowR1');
  check('route-unknown-file-null-no-injection',
    artifactTypeForRel('.kilo/plans/commit_msg.md') === null
      && artifactTypeForRel('.kilo/plans/issue33-body.md') === null,
    JSON.stringify([artifactTypeForRel('.kilo/plans/commit_msg.md'), artifactTypeForRel('.kilo/plans/issue33-body.md')]));
  check('route-lease-null',
    artifactTypeForRel('.kilo/plans/' + SAMPLE_ID + '.plan-reviewer.lease.md') === null);
  // 退化输入：空串/空值 → null；反斜杠归一后与正斜杠同判。
  check('route-degenerate-inputs-fail-open',
    artifactTypeForRel('') === null && artifactTypeForRel(null) === null && artifactTypeForRel(undefined) === null
      && artifactTypeForRel('.kilo\\plans\\' + SAMPLE_ID + '.md') === 'plan',
    JSON.stringify([artifactTypeForRel(''), artifactTypeForRel(null), artifactTypeForRel('.kilo\\plans\\' + SAMPLE_ID + '.md')]));
}

// —— 3. artifactNames 同源对账：除 lease 外逐条目被同类型路由命中 ——
if (artifactTypeForRel) {
  const bad = [];
  for (const [type, pattern] of Object.entries(schema.artifactNames)) {
    const rel = pattern.replace('<plan-id>', SAMPLE_ID);
    const got = artifactTypeForRel(rel);
    if (type === 'lease') {
      if (got !== null) bad.push(type + ' must route null, got=' + got);
    } else if (got !== type) {
      bad.push(type + ': rel=' + rel + ' got=' + got);
    }
  }
  check('artifact-names-parity', bad.length === 0, bad.join('; '));
}

// —— 4. 占位符 fail-closed：未填骨架恒保守档；填真值后干净 ——
if (artifactSkeletonFor) {
  const planSkel = artifactSkeletonFor('plan');
  const unfilled = deriveRiskBasisFromPlan(planSkel, schema);
  check('skeleton-placeholder-fail-closed',
    unfilled.tier === 'GOVERNED' && Array.isArray(unfilled.reasons) && unfilled.reasons.includes('risk-basis-explicit-invalid'),
    JSON.stringify(unfilled));
  // 填真值：Files 表补一行文档路径 + 声明无工作区外副作用 + RISK_BASIS 文件数占位填实。
  const filled = planSkel
    .replace('RISK_BASIS=__FILL__|否|否|否|否', 'RISK_BASIS=1|否|否|否|否')
    .replace('| --- | --- |\n', '| --- | --- |\n| Modify | `docs/a.md` |\n')
    + '\n无工作区外副作用\n';
  const clean = deriveRiskBasisFromPlan(filled, schema);
  check('skeleton-filled-clean-tier',
    clean.tier === 'ROUTINE' && clean.mismatch === false && Array.isArray(clean.reasons) && clean.reasons.length === 0,
    JSON.stringify(clean));
}

// —— 5. 报告骨架必需行在场 + 9. 集合相等（骨架字段集 ≡ mcp 角色字段表键集）——
const FIELD_TOKEN_RE = /^([A-Z_]+[:=])/;
const fieldTokensOf = (text) => {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = FIELD_TOKEN_RE.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
};
const extractMcpRoleTable = (src) => {
  const m = src.match(/\b(?:REPORT_CONTRACT_)?REQUIRED_FIELDS\s*=\s*\{([\s\S]*?)\};/);
  if (!m) return null;
  const roles = {};
  for (const rm of m[1].matchAll(/'([a-z-]+)':\s*\[([^\]]*)\]/g)) {
    roles[rm[1]] = [...rm[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  }
  return roles;
};
if (artifactSkeletonFor) {
  const shadowFields = ['shadowR1', 'shadowR2'].map((t) => fieldTokensOf(artifactSkeletonFor(t) || ''));
  const prFields = ['prR1', 'prR2'].map((t) => fieldTokensOf(artifactSkeletonFor(t) || ''));
  const wantShadow = ['VERDICT:', 'ATTACKS=', 'PENETRATIONS=', 'SHADOW_PASS=', 'LEDGER_SCAN=', 'LEDGER_RECEIPT='];
  const wantPr = ['VERDICT:', 'TRUTH_PASS=', 'SEMANTIC_PASS=', 'LEDGER_SCAN=', 'LEDGER_RECEIPT='];
  const eqSet = (a, b) => {
    const sa = new Set(a);
    const sb = new Set(b);
    return sa.size === sb.size && [...sa].every((x) => sb.has(x));
  };
  for (const [label, fields] of [['shadowR1', shadowFields[0]], ['shadowR2', shadowFields[1]], ['prR1', prFields[0]], ['prR2', prFields[1]]]) {
    const want = label.startsWith('shadow') ? wantShadow : wantPr;
    check('skeleton-required-lines:' + label, eqSet(fields, want),
      'got=' + JSON.stringify(fields) + ' want=' + JSON.stringify(want));
  }
  // 集合相等（禁计数相等）：骨架机读行字段名集合 ≡ mcp 源文角色字段表对应键集。
  const table = extractMcpRoleTable(mcpSrc);
  check('skeleton-required-lines-set-equal',
    !!table && eqSet(shadowFields[0], table['plan-reviewer'] || []) && eqSet(prFields[0], table['pr-reviewer'] || []),
    'table=' + JSON.stringify(table));
}

// —— 6. 条件/可选机读行缺席：REWORK= / REPLACEMENT_PASS= 不预填；shadowDraft 无判定行 ——
if (artifactSkeletonFor) {
  const prSkel = artifactSkeletonFor('prR1') || '';
  const shadowSkel = artifactSkeletonFor('shadowR1') || '';
  const draftSkel = artifactSkeletonFor('shadowDraft') || '';
  check('skeleton-no-conditional-lines',
    !/^REWORK=/m.test(prSkel) && !/^REPLACEMENT_PASS=/m.test(prSkel)
      && !/^REWORK=/m.test(shadowSkel)
      && !/^REPLACEMENT_PASS=/m.test(shadowSkel),
    JSON.stringify({ pr: prSkel.slice(0, 120) }));
  const decisionRe = /^(?:VERDICT:|ATTACKS=|PENETRATIONS=|SHADOW_PASS=)/m;
  check('shadow-draft-no-decision-lines', !decisionRe.test(draftSkel), draftSkel.slice(0, 160));
}

// —— 7. 骨架源不含三反引号/波浪号围栏标记（与 risk-tier-parity 防复活同一字面集）——
{
  const fenceMarkers = ['`{3,}', '~{3}', 'fromCharCode(96)'];
  const hit = fenceMarkers.find((m) => skeletonSrc.includes(m));
  check('skeleton-source-no-fence-markers', hit === undefined, 'hit=' + hit);
}

// —— 8. 哨兵：独立整行末行、标识非空无空白、与骨架正文拼接 ——
if (artifactSkeletonFor && artifactSkeletonWithSentinel) {
  const body = artifactSkeletonFor('plan');
  const withSent = artifactSkeletonWithSentinel('plan', 'createonly-abc123');
  const lines = String(withSent || '').split('\n');
  let lastNonEmpty = '';
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() !== '') { lastNonEmpty = lines[i]; break; }
  }
  const m = /^<!--\s*LANDER:CONTINUE:(\S+)\s*-->$/.exec(lastNonEmpty.trim());
  check('skeleton-trailing-sentinel-line',
    !!m && m[1] === 'createonly-abc123' && !/\s/.test(m[1]) && String(withSent).startsWith(body),
    JSON.stringify({ lastNonEmpty, id: m ? m[1] : null }));
  check('artifact-skeleton-unknown-type-null',
    artifactSkeletonFor('nope') === null && artifactSkeletonWithSentinel('nope', 'x') === null);
}

// —— T2：拼接机制与新鲜度（标记区唯一 + 同源内容 + 缺锚/重锚/形状不符 fail-loud）——
{
  const buildMod = await import('./build-agents.mjs');
  const haveFns = typeof buildMod.buildSkeletonBlock === 'function'
    && typeof buildMod.checkSkeletonBlockFreshness === 'function'
    && typeof buildMod.SKELETON_BLOCK_BEGIN === 'string'
    && typeof buildMod.SKELETON_BLOCK_END === 'string';
  check('skeleton-block-builders-exported', haveFns, 'build-agents.mjs 缺骨架拼接导出');
  if (haveFns) {
    const B = buildMod.SKELETON_BLOCK_BEGIN;
    const E = buildMod.SKELETON_BLOCK_END;
    const bCount = mcpSrc.split(B).length - 1;
    const eCount = mcpSrc.split(E).length - 1;
    check('skeleton-block-markers-unique',
      bCount === 1 && eCount === 1 && mcpSrc.indexOf(B) < mcpSrc.indexOf(E),
      'begin=' + bCount + ' end=' + eCount);
    const slice = (() => {
      const b = mcpSrc.indexOf(B);
      const e = mcpSrc.indexOf(E, b);
      return b >= 0 && e > b ? mcpSrc.slice(b, e + E.length) : null;
    })();
    let expected = null;
    let buildErr = '';
    try { expected = buildMod.buildSkeletonBlock(skeletonSrc, mcpSrc); } catch (e) { buildErr = String((e && e.message) || e); }
    check('skeleton-block-freshness', buildErr === '' && slice !== null && expected !== null && slice === expected,
      'err=' + buildErr + ' sliceLen=' + (slice ? slice.length : -1) + ' expectedLen=' + (expected ? expected.length : -1));
    let fresh = null;
    let freshErr = '';
    try { fresh = buildMod.checkSkeletonBlockFreshness(ROOT); } catch (e) { freshErr = String((e && e.message) || e); }
    check('skeleton-block-freshness-function', freshErr === '' && fresh === false, 'err=' + freshErr + ' stale=' + fresh);

    // 缺锚 / 重锚 / 形状不符 fail-loud（隔离临时根驱动真实函数）。
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'skel-parity-'));
    try {
      fs.mkdirSync(path.join(tmpRoot, 'checks'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'mcp'), { recursive: true });
      const writeTmp = (rel, text) => fs.writeFileSync(path.join(tmpRoot, ...rel.split('/')), text, 'utf8');
      writeTmp('checks/artifact-skeletons.cjs', skeletonSrc);
      // 缺锚：mcp 无标记区 → throw。
      writeTmp('mcp/plan-governor.js', 'const x = 1;\n');
      let threwMissing = false;
      try { buildMod.checkSkeletonBlockFreshness(tmpRoot); } catch { threwMissing = true; }
      check('build-skeleton-block-missing-anchor-throws', threwMissing);
      // 重锚：双标记区 → throw。
      writeTmp('mcp/plan-governor.js', B + '\n' + E + '\n' + B + '\n' + E + '\n');
      let threwDup = false;
      try { buildMod.checkSkeletonBlockFreshness(tmpRoot); } catch { threwDup = true; }
      check('build-skeleton-block-duplicate-anchor-throws', threwDup);
      // 形状不符：core 首行非工厂形 → throw。
      writeTmp('checks/artifact-skeletons.cjs', B + '\nconst notFactory = 1;\n' + E + '\n');
      writeTmp('mcp/plan-governor.js', B + '\n' + E + '\n');
      let threwShape = false;
      try { buildMod.checkSkeletonBlockFreshness(tmpRoot); } catch { threwShape = true; }
      check('build-skeleton-block-bad-shape-throws', threwShape);
      // 陈旧检出：源改而 mcp 块未重生成 → checkSkeletonBlockFreshness === true（stale）。
      writeTmp('checks/artifact-skeletons.cjs', skeletonSrc.replace("const SKELETON_PLACEHOLDER = '__FILL__';", "const SKELETON_PLACEHOLDER = '__STALE__';"));
      writeTmp('mcp/plan-governor.js', mcpSrc);
      let staleDetected = false;
      try { staleDetected = buildMod.checkSkeletonBlockFreshness(tmpRoot) === true; } catch { staleDetected = false; }
      check('skeleton-block-stale-detected', staleDetected);
      const buildSrc = fs.readFileSync(path.join(ROOT, 'checks', 'build-agents.mjs'), 'utf8');
      check('skeleton-block-stale-wired-into-check',
        buildSrc.includes("stale.push('mcp/plan-governor.js (skeleton-block-stale)')")
          && buildSrc.includes('checkSkeletonBlockFreshness(root)'));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
}

// —— T5：规格文本对齐（手打骨架口径 → createOnly 空 content 取工具注入骨架口径）——
{
  const NEW_COMMON = '首笔以 write_scoped_file(createOnly=true) 空 content 调用取工具注入骨架（机读行占位符＋哨兵）';
  const carriers = [
    { rel: 'spec/blocks/body-incremental-landing.md', oldPhrase: '**首笔即落骨架+哨兵**', newPhrase: '**首笔以 write_scoped_file(createOnly=true) 空 content 调用取工具注入骨架**' },
    { rel: 'spec/blocks/body-zcode-plan-writer.md', oldPhrase: '首笔即落骨架+哨兵，其后每节优先', newPhrase: NEW_COMMON + '，其后每节优先' },
    { rel: 'spec/blocks/body-openchamber-plan-writer.md', oldPhrase: '首笔即落骨架+哨兵，其后每节优先', newPhrase: NEW_COMMON + '，其后每节优先' },
    { rel: 'spec/platform/kilocode/manifest.json', oldPhrase: '首笔即落骨架+哨兵、其后每节优先', newPhrase: NEW_COMMON + '、其后每节优先' },
    { rel: 'spec/platform/codebuddy/manifest.json', oldPhrase: '首笔即落骨架+哨兵，其后每节优先', newPhrase: NEW_COMMON + '，其后每节优先' },
    { rel: 'spec/platform/kilocode/manifest.json', oldPhrase: '首笔即落骨架+哨兵，每节优先', newPhrase: NEW_COMMON + '，每节优先' },
    { rel: 'spec/platform/codebuddy/manifest.json', oldPhrase: '首笔即落骨架+哨兵，每节优先', newPhrase: NEW_COMMON + '，每节优先' },
    { rel: 'spec/platform/zcode/manifest.json', oldPhrase: '首笔即落骨架+哨兵，每节优先', newPhrase: NEW_COMMON + '，每节优先' },
    { rel: 'spec/platform/openchamber/manifest.json', oldPhrase: '首笔即落骨架+哨兵，每节优先', newPhrase: NEW_COMMON + '，每节优先' },
    { rel: 'spec/platform/zcode/manifest.json', oldPhrase: '首笔即落骨架+哨兵，每节 append 优先续写', newPhrase: NEW_COMMON + '，每节 append 优先续写' },
    { rel: 'spec/platform/openchamber/manifest.json', oldPhrase: '首笔即落骨架+哨兵，每节 append 优先续写', newPhrase: NEW_COMMON + '，每节 append 优先续写' },
    { rel: 'spec/anchor-library/landing-timing-skeleton-sentinel.md', oldPhrase: '首笔即落骨架+哨兵，其后每节优先', newPhrase: NEW_COMMON + '，其后每节优先' },
    { rel: 'spec/anchor-library/resumable-path-protocol.md', oldPhrase: '首笔 write 落骨架+哨兵', newPhrase: NEW_COMMON },
    { rel: 'skills/plan-file-first/SKILL.md', oldPhrase: '首笔即落骨架+哨兵', newPhrase: NEW_COMMON },
    { rel: 'skills/zcode-plan-first/SKILL.md', oldPhrase: '首笔即落骨架+哨兵', newPhrase: NEW_COMMON },
    { rel: 'checks/registry.mjs', oldPhrase: '首笔即落骨架+哨兵', newPhrase: '首笔以 write_scoped_file(createOnly=true) 空 content 调用取工具注入骨架' },
  ];
  const bad = [];
  for (const c of carriers) {
    let text;
    try { text = fs.readFileSync(path.join(ROOT, ...c.rel.split('/')), 'utf8'); } catch { bad.push(c.rel + ' missing'); continue; }
    if (!text.includes(c.newPhrase)) bad.push(c.rel + ' missing-new');
    if (text.includes(c.oldPhrase)) bad.push(c.rel + ' old-present');
  }
  check('spec-text-skeleton-phrasing-replaced', bad.length === 0, bad.join(' | '));
}

console.log('');
console.log('artifact-skeleton-parity-selftest: ' + (total - failed) + '/' + total + ' checks passed');
if (failed > 0) {
  console.error('FAIL artifact-skeleton-parity-selftest: ' + failed + ' check(s) failed — 骨架单源/路由/占位符契约不一致');
  process.exit(1);
}
