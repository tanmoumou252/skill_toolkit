// checks/replacement-masker-mutation-selftest.mjs — 目标文件注释掩码器「欠掩」变异域
// 承证据 3 / 建议 2：applied vs not_applied 判定承重于 rangeFullyInComments
//   （replacement-contract.mjs:130）所消费的注释掩码器。掩码器「欠掩」（注释文本没被掩掉）
//   → 全区间被当代码 → not_applied 翻成 applied —— 这是货真价实的 fail-open 面。
// 本钉不是再堆点夹具，而是对每个掩码器注入「删一处掩码分支」的欠掩变异，断言哨兵用例
//   从 fail-closed（not_applied）翻成 fail-open（applied）：能存活（不翻红）的掩码器即洞。
//   变异锚必须逐字命中源码，命中 0 次即判红（防符号漂移造成空变异假绿）——先例
//   checks/auto-fill-pr-workflow-selftest.mjs withVariant。
// 接入常驻入口：test:static → run-suite.mjs → npm run test:final-gate。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
// 依赖闭包（逐字核实：grep '\./'）：与替换契约一起复制进隔离目录，使变异体脱离 ESM 缓存、零副作用。
// registry.mjs 装载时读 ../spec/anchor-library/*.md（条款派生 fail-loud），故同步复制该目录。
const CLOSURE = ['replacement-contract.mjs', 'plan-files.mjs', 'governance-schema.mjs', 'registry.mjs', 'risk-tier-core.cjs', 'markdown-parse.cjs', 'markdown-ir-adapter.cjs', 'vendor/commonmark-0.31.2.cjs'];
const FENCE = String.fromCharCode(96).repeat(3);

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' :: ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// 哨兵：冻结块整体落在目标语言注释内，正确掩码下必须 not_applied（fail-closed）。
// 若对应掩码分支被摘除，注释文本残留 → rangeFullyInComments 判混合 → 误报 applied（fail-open）。
const SENTINELS = {
  maskJsComments: {
    target: 'src/a.js',
    content: 'KEEP\n// HELLO\n// WORLD\nKEEP2\n',
    body: ['// HELLO', '// WORLD'],
  },
  maskHashComments: {
    target: 'run.sh',
    content: '#!/bin/sh\n# HELLO\n# WORLD\n',
    body: ['#!/bin/sh', '# HELLO', '# WORLD'],
  },
  maskPs1Comments: {
    target: 'a.ps1',
    content: '$keep = 1\n<#\nHELLO\nWORLD\n#>\n$tail = 2\n',
    body: ['HELLO', 'WORLD'],
  },
  maskHtmlComments: {
    target: 'docs/a.html',
    content: 'T\n<!--\nHELLO HTML\n-->\nU\n',
    body: ['HELLO HTML'],
  },
  // 未闭合 <!-- 掩到 EOF：起始注释无 --> 直至 EOF，冻结块整体位于注释内必须 not_applied。
  maskHtmlCommentsUnclosed: {
    target: 'docs/a.html',
    content: 'T\n<!--\nHELLO HTML\nU\n',
    body: ['HELLO HTML'],
  },
  riskMaskComments: {
    target: 'docs/a.md',
    content: 'T\n<!--\nHELLO MD\n-->\nU\n',
    body: ['HELLO MD'],
  },
};

function planFor(s) {
  return [FENCE, ...s.body, FENCE,
    'REPL[a]_BEGIN target=' + s.target + ' mode=modify', ...s.body, 'REPL[a]_END'].join('\n');
}

function makeSandbox(s) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'masker-mut-'));
  const targetAbs = path.join(dir, s.target);
  fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
  fs.writeFileSync(targetAbs, s.content, 'utf8');
  return dir;
}

// 逐字变异锚：每处锚对应掩码器的一处欠掩分支（删该分支＝把该注释形态视作普通代码）。
// 锚从当前源码逐字摘取；若锚不命中即空变异假绿，直接判红。
const MUTATIONS = [
  {
    name: 'maskJsComments:drop-line-comment-mask',
    masker: 'maskJsComments',
    anchor: "    if (ch === '/' && src[i + 1] === '/') {\n      while (i < src.length && src[i] !== '\\n') { out.push(' '); i += 1; }\n      continue;\n    }",
    repl: '',
  },
  {
    name: 'maskHashComments:drop-hash-comment-mask',
    masker: 'maskHashComments',
    anchor: "    if (ch === '#' && (atLineStart || /\\s/.test(src[i - 1] || '\\n'))) {\n      while (i < src.length && src[i] !== '\\n') { out.push(' '); i += 1; }\n      atLineStart = true;\n      continue;\n    }",
    repl: '',
  },
  {
    name: 'maskPs1Comments:drop-block-comment-mask',
    masker: 'maskPs1Comments',
    anchor: "    if (ch === '<' && src[i + 1] === '#') { out.push(' ', ' '); i += 2; inBlock = true; continue; }",
    repl: '',
  },
  {
    // 整段替换恒等：同时摘除已闭合掩码与未闭合尾掩（尾掩残留会把已闭合注释误掩到 EOF，
    //   哨兵不翻），证明整函数承重。
    name: 'maskHtmlComments:drop-html-comment-mask',
    masker: 'maskHtmlComments',
    anchor: "  const src = String(source || '');\n  const masked = src.replace(/<!--[\\s\\S]*?-->/g, (m) => m.replace(/[^\\n]/g, ' '));\n  // 未闭合 <!-- 掩到 EOF：已闭合注释掩完后残留的 `<!--` 只可能是未闭合起始；HTML 无\n  //   markdown 代码 span（反引号是字面文本），故不用 riskLexPlan。保持行结构与等长空白；\n  //   误掩只使区间更易被判「完全位于注释内」＝更严，不产生 fail-open。\n  const open = masked.indexOf('<!--');\n  if (open < 0) return masked;\n  return masked.slice(0, open) + masked.slice(open).replace(/[^\\n]/g, ' ');",
    repl: "  return String(source || '');",
  },
  {
    name: 'maskHtmlComments:drop-unclosed-tail-mask',
    masker: 'maskHtmlCommentsUnclosed',
    anchor: "  const open = masked.indexOf('<!--');\n  if (open < 0) return masked;\n  return masked.slice(0, open) + masked.slice(open).replace(/[^\\n]/g, ' ');",
    repl: '  return masked;',
  },
  {
    name: 'riskMaskComments:identity-mask',
    masker: 'riskMaskComments',
    targetFile: 'risk-tier-core.cjs',
    anchor: "  return MD_PARSE.parseMarkdown(String(text || '')).lines\n    .map((lv) => (lv.kind === 'fence-open' || lv.kind === 'fence' || lv.kind === 'fence-close' ? lv.source : lv.view))\n    .join('\\n');",
    repl: '  return String(text || \'\');',
  },
];

const sources = {};
for (const f of CLOSURE) sources[f] = fs.readFileSync(path.join(here, f), 'utf8');

let variantCounter = 0;
async function runAgainstSource(overrides, s) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'masker-var-' + process.pid + '-'));
  try {
    // registry.mjs 的 REGISTRY_ROOT = new URL('..', import.meta.url)，故闭包放 dir/checks/
    // 让 '..' 指向 dir，锚库复制在 dir/spec/anchor-library。
    const cdir = path.join(dir, 'checks');
    fs.mkdirSync(cdir, { recursive: true });
    for (const f of CLOSURE) {
      const dest = path.join(cdir, f);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, overrides[f] !== undefined ? overrides[f] : sources[f], 'utf8');
    }
    // registry.mjs 从 ../spec/anchor-library 逐条读条款锚（相对自身路径）→ 复制到 dir/spec/anchor-library。
    const srcAnchors = path.join(root, 'spec', 'anchor-library');
    const dstAnchors = path.join(dir, 'spec', 'anchor-library');
    fs.mkdirSync(dstAnchors, { recursive: true });
    for (const e of fs.readdirSync(srcAnchors, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith('.md')) {
        fs.copyFileSync(path.join(srcAnchors, e.name), path.join(dstAnchors, e.name));
      }
    }
    const mod = await import(pathToFileURL(path.join(cdir, 'replacement-contract.mjs')).href + '?v=' + (++variantCounter));
    const sandbox = makeSandbox(s);
    try {
      return mod.verifyReplacementFidelity({ planText: planFor(s), workspace: sandbox });
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  // 前置：未变异源码下，每个哨兵必须 fail-closed（not_applied）——空哨兵/错哨兵直接判红。
  for (const m of MUTATIONS) {
    const s = SENTINELS[m.masker];
    const base = await runAgainstSource({}, s);
    check('baseline-fail-closed:' + m.masker,
      /status=not_applied/.test(base.rows[0] || ''),
      JSON.stringify(base.rows));
  }
  // 变异：锚必须命中，且摘除后哨兵必须翻成 fail-open（applied）——否则掩码分支不承重或变异空转。
  for (const m of MUTATIONS) {
    const file = m.targetFile || 'replacement-contract.mjs';
    const text = sources[file];
    if (!text.includes(m.anchor)) {
      check('mut-' + m.name, false, '变异锚未命中 ' + file + '（空变异禁用）');
      continue;
    }
    const mutated = text.replace(m.anchor, m.repl);
    if (mutated === text) {
      check('mut-' + m.name, false, '变异未改变源码（空变异禁用）');
      continue;
    }
    const s = SENTINELS[m.masker];
    const res = await runAgainstSource({ [file]: mutated }, s);
    const flipped = /status=applied/.test(res.rows[0] || '');
    check('mut-' + m.name, flipped,
      flipped ? '欠掩变异翻 applied＝该掩码分支承重（fail-closed 成立）' : ('未翻 fail-open：' + (res.rows[0] || '')));
  }
  console.log(failures === 0 ? 'MASKER-MUTATION SELFTEST ALL OK' : 'MASKER-MUTATION SELFTEST FAILURES=' + failures);
  process.exit(failures === 0 ? 0 : 1);
}
await main();
