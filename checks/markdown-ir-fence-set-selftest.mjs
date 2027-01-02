// checks/markdown-ir-fence-set-selftest.mjs — FencedCode 行集合 == 扫描态围栏行集合 属性测试。
// 独立预言机：自含围栏/注释状态机（围栏仅在非注释态开启、闭合按同字符 ≥ 长度且 info 为空），
//   与生产适配层不同源；续行分类器必须消费同一围栏事实源，禁止按原始行特征自创围栏。
// 另断言：每个源行在 lines 中恰出现一次（行号严格 1..N 连续、无重复投影）。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mod = require('./markdown-parse.cjs');
const { parseMarkdown } = mod;

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name);
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// —— 独立预言机：围栏/注释状态机（生成器不含行内跨度与行内标签，状态语义与扫描层一致）——
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
function fenceMatchOracle(line) {
  const m = FENCE_RE.exec(line);
  if (!m) return null;
  if (m[2][0] === '`' && m[3].includes('`')) return null;
  return { ch: m[2][0], len: m[2].length, info: m[3] };
}
function oracleFenceSet(lines) {
  const set = new Set();
  let fence = null;
  let inComment = false;
  lines.forEach((line, i) => {
    const ln = i + 1;
    if (fence) {
      set.add(ln);
      const m = fenceMatchOracle(line);
      if (m && m.ch === fence.ch && m.len >= fence.len && m.info.trim() === '') fence = null;
      return;
    }
    if (!inComment) {
      const fm = fenceMatchOracle(line);
      if (fm) { fence = { ch: fm.ch, len: fm.len }; set.add(ln); return; }
    }
    let j = 0;
    while (j < line.length) {
      if (inComment) {
        const end = line.indexOf('-->', j);
        if (end < 0) { break; }
        inComment = false;
        j = end + 3;
      } else {
        const open = line.indexOf('<!--', j);
        if (open < 0) break;
        const end = line.indexOf('-->', open + 4);
        if (end < 0) { inComment = true; break; }
        j = end + 3;
      }
    }
  });
  return set;
}

function blockCoveredLines(blocks) {
  const set = new Set();
  for (const b of blocks) {
    if (b.type !== 'FencedCode') continue;
    const end = b.closeLine ?? (b.lines.length ? b.lines[b.lines.length - 1].line : b.openLine);
    for (let ln = b.openLine; ln <= end; ln += 1) set.add(ln);
  }
  return set;
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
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
const BODIES = ['hidden-1', '## Files', 'note-7', 'secret'];
const WORDS = ['alpha', 'beta', 'gamma'];

function genDoc(seed) {
  const r = rng(seed);
  const start = pick(r, ['<script>', '<pre>', '<div>', '<section>', '<style>', '<textarea>']);
  const units = [];
  const nUnits = 1 + Math.floor(r() * 4);
  for (let u = 0; u < nUnits; u += 1) {
    switch (Math.floor(r() * 6)) {
      case 0: units.push(['<!-- ' + pick(r, BODIES), pick(r, ['```', '~~~']), 'end -->']); break;
      case 1: units.push(['<!-- ' + pick(r, BODIES) + ' -->']); break;
      case 2: units.push(['```', 'code ' + pick(r, WORDS), '```']); break;
      case 3: units.push(['## ' + pick(r, ['Files', 'Notes', 'Other'])]); break;
      case 4: units.push([pick(r, WORDS) + ' text']); break;
      default: units.push(['- ' + pick(r, WORDS)]);
    }
  }
  const lines = [start, ...units.flat()];
  if (['<script>', '<pre>', '<style>', '<textarea>'].includes(start) && r() < 0.4) {
    lines.push('</' + start.slice(1, -1) + '>');
  }
  lines.push('', '## After');
  return lines.join('\n') + '\n';
}

const SEEDS = 5000;
let okDocs = 0;
let firstFail = null;
for (let seed = 1; seed <= SEEDS; seed += 1) {
  const text = genDoc(seed);
  const srcLines = text.split(/\r?\n/);
  const res = parseMarkdown(text);
  if (!res.ok) continue; // 未闭合文档 fail-closed，不消费 blocks
  okDocs += 1;
  const expected = oracleFenceSet(srcLines);
  const actual = blockCoveredLines(res.blocks);
  if (!setsEqual(expected, actual) && !firstFail) {
    firstFail = { seed, expected: [...expected].sort((a, b) => a - b), actual: [...actual].sort((a, b) => a - b), text };
  }
  const lineNos = res.lines.map((l) => l.line);
  const contiguous = lineNos.length === srcLines.length
    && lineNos.every((v, idx) => v === idx + 1);
  if (!contiguous && !firstFail) firstFail = { seed, lineNos, why: 'lines not 1..N contiguous', text };
}
check('fence-set-5000-seeds', firstFail === null, firstFail ? JSON.stringify(firstFail) : '');
check('fence-set-enough-ok-docs', okDocs >= 2000, 'okDocs=' + okDocs);

// 手工最小反例：注释内的围栏标记不得建 FencedCode，注释闭合后真实 ## Files 须建 Heading。
{
  const r = parseMarkdown('<div>\n<!--\n```\n-->\n## Files\n');
  const hasHeading = r.blocks.some((b) => b.type === 'Heading' && b.line === 5);
  const fenceSwallows = r.blocks.some((b) => b.type === 'FencedCode' && b.openLine === 3);
  check('minimal-comment-fence-not-a-fence', !fenceSwallows && hasHeading,
    JSON.stringify(r.blocks.map((b) => ({ type: b.type, line: b.line ?? b.openLine }))));
}

// 结构断言：扫描态快照入口导出，供续行分类与属性测试共用同一事实源。
check('scanSourceStates-exported', typeof mod.scanSourceStates === 'function');

console.log('markdown-ir-fence-set-selftest failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
