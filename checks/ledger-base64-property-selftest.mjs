// checks/ledger-base64-property-selftest.mjs — base64 数据段包含性质属性测试。
// 契约（闭集）：数据段＝两个显式字母表（标准 A-Za-z0-9+/= 与 URL 安全 A-Za-z0-9-_）的
//   极大连续区间，长度 ≥40；过滤 ⟺ 匹配区间完整包含于单一数据段内。无法证明完整包含 → 不过滤。
// 独立参考实现：区间生成式（先显式构造全部极大区间，再逐区间判定），与生产预计算扫描不同源。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../mcp/ledger-scan-core.cjs');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

const STD_SET = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=');
const URL_SET = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_');
const MIN_RUN = 40;

// 独立参考：显式构造全部极大连续区间（按字母表分开，永不混并）。
function refRuns(line) {
  const runs = [];
  for (const set of [STD_SET, URL_SET]) {
    let i = 0;
    while (i < line.length) {
      if (set.has(line[i])) {
        let j = i;
        while (j < line.length && set.has(line[j])) j += 1;
        runs.push([i, j]);
        i = j;
      } else i += 1;
    }
  }
  return runs;
}
function refOutside(line, re) {
  const runs = refRuns(line);
  const flags = (re.flags || '').includes('g') ? (re.flags || '') : ((re.flags || '') + 'g');
  const g = new RegExp(re.source, flags);
  let m;
  while ((m = g.exec(line)) !== null) {
    const s = m.index;
    const e = m.index + m[0].length;
    const contained = runs.some(([a, b]) => a <= s && e <= b && (b - a) >= MIN_RUN);
    if (!contained) return true;
    if (m[0].length === 0) g.lastIndex += 1;
  }
  return false;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

const STD_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
const URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const SEP_CHARS = ['.', ':', ' ', ',', ';', '|', '(', ')', '-', '_', '#'];
const TOKENS = ['.md:12', '.mjs:345', '.cjs:7', 'E1', 'G9', 'F12', 'Batch 3', 'PR #7', 'Task 2', 'fix-id-ref'];

function genLine(seed) {
  const r = rng(seed);
  let line = '';
  const parts = 2 + Math.floor(r() * 5);
  for (let p = 0; p < parts; p += 1) {
    const kind = Math.floor(r() * 4);
    if (kind === 0) {
      const len = Math.floor(r() * 101); // 0..100
      const alphabet = r() < 0.5 ? STD_CHARS : URL_CHARS;
      for (let i = 0; i < len; i += 1) line += alphabet[Math.floor(r() * alphabet.length)];
    } else if (kind === 1) {
      line += pick(r, SEP_CHARS);
    } else if (kind === 2) {
      line += pick(r, TOKENS);
    } else {
      line += pick(r, SEP_CHARS) + pick(r, TOKENS) + pick(r, SEP_CHARS);
    }
  }
  return line;
}

const TEST_RES = [
  { rule: 'line-cross-ref', re: /\.(mjs|cjs|js|json|ya?ml|md):[0-9]+/ },
  { rule: 'fix-id-dot', re: /[A-Z]\.[0-9]/ },
  { rule: 'fix-id-colon', re: /[A-Z]:[0-9]{1,2}/ },
  ...core.LEDGER_HIGH_RULES,
];

check('ruleMatchesOutsideData-exported', typeof core.ruleMatchesOutsideData === 'function');

if (typeof core.ruleMatchesOutsideData === 'function') {
  let firstFail = null;
  let checked = 0;
  for (let seed = 1; seed <= 3000 && !firstFail; seed += 1) {
    const line = genLine(seed);
    for (const { rule, re } of TEST_RES) {
      const expected = refOutside(line, re);
      const actual = core.ruleMatchesOutsideData(line, re);
      checked += 1;
      if (actual !== expected) { firstFail = { seed, rule, line, expected, actual }; break; }
    }
  }
  check('base64-containment-property-3000-seeds', firstFail === null,
    firstFail ? JSON.stringify(firstFail) : '');
  console.log('base64-property checked=' + checked);

  // 手工最小反例：含 `.`/`:` 的匹配两侧紧邻长字母表段，不应被误判在段内过滤。
  {
    const line = 'A'.repeat(40) + '.md:12' + 'B'.repeat(40);
    check('minimal-dot-colon-match-not-filtered',
      core.ruleMatchesOutsideData(line, TEST_RES[0].re) === true, line);
  }
  {
    // 纯字母表段内匹配（无分隔符）应被过滤。
    const line = 'A'.repeat(50) + 'E1' + 'B'.repeat(50);
    check('pure-run-match-filtered',
      core.ruleMatchesOutsideData(line, /E1/) === false, line);
  }
  {
    // base64url 段（含 - 与 _）内匹配应被过滤（第二字母表闭集）。
    const line = 'ab-_'.repeat(12) + 'E1' + 'cd-_'.repeat(12);
    check('base64url-run-match-filtered',
      core.ruleMatchesOutsideData(line, /E1/) === false, line);
  }

  // 缩放探针（退化报警，非严格证明）：同行 200 匹配 vs 1 匹配，耗时比有界。
  //   逐匹配双向扩张形态为 O(k×L)（200×20000 字符量级），区间预计算为 O(L)+O(k·runs)，
  //   两者在该尺度下可区分：逐匹配扩张必破 < 30× + 2ms 地板，预计算形态稳定在地板内。
  {
    const build = (k) => {
      let s = 'A'.repeat(20000);
      for (let i = 0; i < k; i += 1) s += 'E1' + 'B'.repeat(20);
      return s;
    };
    const re = /E1/;
    const timeIt = (line) => {
      let best = Infinity;
      for (let t = 0; t < 3; t += 1) {
        const t0 = process.hrtime.bigint();
        core.ruleMatchesOutsideData(line, re);
        best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
      }
      return best;
    };
    const t1 = timeIt(build(1));
    const t200 = timeIt(build(200));
    check('scaling-probe-bounded', t200 < 30 * t1 + 2, 't1=' + t1.toFixed(2) + 'ms t200=' + t200.toFixed(2) + 'ms');
  }

  // #1 多区间×多匹配性质对账（≥50 段 × ≥50 匹配），独立参考零失配（修复后 correctness 守卫）。
  {
    let firstFail = null;
    for (let seed = 1; seed <= 40 && !firstFail; seed += 1) {
      const r = rng(seed + 77000);
      const R = 50 + Math.floor(r() * 50);
      let line = '';
      for (let i = 0; i < R; i += 1) {
        if (i) line += pick(r, SEP_CHARS);
        const len = 40 + Math.floor(r() * 20);
        const alpha = r() < 0.5 ? STD_CHARS : URL_CHARS;
        let run = '';
        for (let j = 0; j < len; j += 1) run += alpha[Math.floor(r() * alpha.length)];
        const tok = pick(r, ['E1', 'G9']);
        const pos = Math.floor(r() * (run.length - tok.length + 1));
        run = run.slice(0, pos) + tok + run.slice(pos + tok.length);
        line += run;
      }
      const expected = refOutside(line, /E1/);
      const actual = core.ruleMatchesOutsideData(line, /E1/);
      if (actual !== expected) firstFail = { seed, expected, actual, head: line.slice(0, 120) };
    }
    check('multi-interval-property-40-seeds', firstFail === null, firstFail ? JSON.stringify(firstFail) : '');
  }

  // #1 缩放探针（退化报警，非严格证明）：多区间×多匹配 vs 同长度无匹配基线。
  //   intervalContains 逐匹配从 runs 头部线性重扫 → 多区间×多匹配 O(R²)；修复后 O(R·logR)。
  //   同长度无匹配基线（正则不命中→仅 dataRunIntervals）隔离公共成本，比值机器无关。
  //   当前实现 intervalPart 主导（实测 R=3000：dataOnly≈4ms、intervalPart≈22ms）→ 破界判红。
  {
    const runBlock = 'A'.repeat(39) + 'E1' + 'B'.repeat(10);
    let line = '';
    for (let i = 0; i < 3000; i += 1) { if (i) line += '.'; line += runBlock; }
    const timeIt = (re) => {
      let best = Infinity;
      for (let t = 0; t < 5; t += 1) {
        const t0 = process.hrtime.bigint();
        core.ruleMatchesOutsideData(line, re);
        best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
      }
      return best;
    };
    const tData = timeIt(/QZXM_NO_MATCH_TOKEN/);
    const tFull = timeIt(/E1/);
    check('multi-interval-scaling-probe-bounded', tFull < 3 * tData + 2,
      'tData=' + tData.toFixed(2) + 'ms tFull=' + tFull.toFixed(2) + 'ms');
  }
}

console.log('ledger-base64-property-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
