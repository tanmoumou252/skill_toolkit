// checks/markdown-ir-adapter-perf-selftest.mjs — 扫描性能自检（F9/F13 孤立点修回归）。
// 契约：scanSourceStates 的标签扫描与反引号串查找不得随输入规模呈平方级增长。
//   以规模翻倍耗时比断言线性（非绝对预算，避免机器噪声误判）；同时断言解析正确性
//   （CodeSpan/HtmlInline 计数随输入线性增长），防止「以丢解析换速度」的假绿。
// 触发域：checks/markdown-ir-adapter.cjs 的 scanFrom/backtickRuns 改动；不该触发域：其余。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseMarkdown } = require('./markdown-ir-adapter.cjs');

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// 夹具：每行含大量反引号串与 HTML 标签候选（`x` 与 <i> 交替），
//   命中两处平方级热点：逐反引号 runs.findIndex 线性查找、逐标签 line.slice + 锚定正则。
function makeLine(segments) {
  return Array.from({ length: segments }, () => '`x` <i>').join(' ');
}
function makeFixture(lineCount, segmentsPerLine) {
  const lines = ['# perf fixture', ''];
  for (let i = 0; i < lineCount; i += 1) lines.push(makeLine(segmentsPerLine));
  return lines.join('\n') + '\n';
}
// 无 `>` 夹具：每行含大量反引号串与 `<a` 标签候选但整行无 `>`，
//   标签正则逐候选扫到行尾时呈平方级。
function makeNoGtLine(segments) {
  return Array.from({ length: segments }, () => '`x` <a').join(' ');
}
function makeNoGtFixture(lineCount, segmentsPerLine) {
  const lines = ['# perf no-gt fixture', ''];
  for (let i = 0; i < lineCount; i += 1) lines.push(makeNoGtLine(segmentsPerLine));
  return lines.join('\n') + '\n';
}

function countInlines(parsed) {
  let codeSpans = 0;
  let htmlInlines = 0;
  for (const lv of parsed.lines) {
    for (const node of lv.inlines || []) {
      if (node.type === 'CodeSpan') codeSpans += 1;
      if (node.type === 'HtmlInline') htmlInlines += 1;
    }
  }
  return { codeSpans, htmlInlines };
}

function timeMin(fn, reps) {
  let best = Infinity;
  for (let r = 0; r < reps; r += 1) {
    const t0 = process.hrtime.bigint();
    fn();
    const elapsed = Number(process.hrtime.bigint() - t0) / 1e6;
    if (elapsed < best) best = elapsed;
  }
  return best;
}

const N = 200;
const SEGMENTS = 400;
const fixtureS = makeFixture(N, SEGMENTS);
const fixture2S = makeFixture(N, 2 * SEGMENTS);
// 预热（JIT）：测量前各跑一次，不计入。
parseMarkdown(fixtureS);
parseMarkdown(fixture2S);

const countsS = countInlines(parseMarkdown(fixtureS));
const counts2S = countInlines(parseMarkdown(fixture2S));
// 正确性：每行段数翻倍时 CodeSpan/HtmlInline 计数严格翻倍（解析未丢面）。
check('perf-fixture-correctness',
  countsS.codeSpans === N * SEGMENTS && countsS.htmlInlines === N * SEGMENTS
    && counts2S.codeSpans === 2 * countsS.codeSpans && counts2S.htmlInlines === 2 * countsS.htmlInlines,
  'S=' + JSON.stringify(countsS) + ' 2S=' + JSON.stringify(counts2S));

// 耗时比（每行段数翻倍）：线性 → 约 2×；平方级 → 逼近 4×。取 3.0 为红线
//   （实测未修复实现约 3.3，修复后约 2.0–2.2；取 min 削峰）。
const tS = timeMin(() => parseMarkdown(fixtureS), 3);
const t2S = timeMin(() => parseMarkdown(fixture2S), 3);
const ratio = t2S / tS;
check('perf-linear-scaling', ratio < 3.0, `tS=${tS.toFixed(1)}ms t2S=${t2S.toFixed(1)}ms ratio=${ratio.toFixed(2)}`);

const noGtFixtureS = makeNoGtFixture(N, SEGMENTS);
const noGtFixture2S = makeNoGtFixture(N, 2 * SEGMENTS);
parseMarkdown(noGtFixtureS);
parseMarkdown(noGtFixture2S);
const noGtCountsS = countInlines(parseMarkdown(noGtFixtureS));
const noGtCounts2S = countInlines(parseMarkdown(noGtFixture2S));
check('perf-no-gt-fixture-correctness',
  noGtCountsS.codeSpans === N * SEGMENTS && noGtCountsS.htmlInlines === 0
    && noGtCounts2S.codeSpans === 2 * noGtCountsS.codeSpans && noGtCounts2S.htmlInlines === 0,
  'S=' + JSON.stringify(noGtCountsS) + ' 2S=' + JSON.stringify(noGtCounts2S));
const tNoGtS = timeMin(() => parseMarkdown(noGtFixtureS), 3);
const tNoGt2S = timeMin(() => parseMarkdown(noGtFixture2S), 3);
const ratioNoGt = tNoGt2S / tNoGtS;
check('perf-no-gt-linear-scaling', ratioNoGt < 3.0, `tNoGtS=${tNoGtS.toFixed(1)}ms tNoGt2S=${tNoGt2S.toFixed(1)}ms ratio=${ratioNoGt.toFixed(2)}`);

console.log('markdown-ir-adapter-perf-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
