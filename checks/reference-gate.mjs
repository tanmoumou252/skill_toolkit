import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
// 围栏剥除单源＝唯一解析器 markdown-parse.cjs 的 commentBlind 策略（reference-gate
// 被 invariants 引载，故不走 invariants 中转以免成环）。
const require = createRequire(import.meta.url);
const { parseMarkdown } = require('./markdown-parse.cjs');

// 引用存在性闸：
//   扫描集文件的围栏外内容中，checks|mcp|skills|.github 前缀的脚本/文件路径 token 与
//   npm scripts 值二跳文件引用逐条 existsSync 核验，缺失判红并登记 id；
//   历史叙述经围栏剥除＋豁免登记制豁免（登记需逐条附理由）。
export const REFERENCE_GATE_IDS = ['reference-target-missing', 'reference-gate-load-fault'];

// 扫描集（围栏外内容）：根文档＋checks/README＋四端文档＋包脚本＋workflows。
const SCAN_DOC_FILES = [
  'README.md',
  'AGENTS.md',
  'BRANCH-MODEL.md',
  'checks/README.md',
];
for (const dir of ['kilocode', 'codebuddy', 'zcode', 'openchamber']) {
  SCAN_DOC_FILES.push(dir + '/README.md', dir + '/AGENTS.md');
}

// 引用形态①：反引号或裸文本中的路径 token（node 调用前缀可选，仅捕获需要）；
//   扩展名带前视断言（?![A-Za-z0-9._/-]）——贪婪回溯不得把 package.json 截断成 package.js。
const REF_TOKEN_RE = /(?:node\s+)?((?:checks|mcp|skills|\.github)[A-Za-z0-9._/-]+\.(?:mjs|cjs|json|js|ps1|sh|yaml|yml|md)(?![A-Za-z0-9._/-]))/g;

// 显式豁免登记（历史叙述逐条登记，{path, needle, reason}）。
const EXEMPTIONS = [
];

function stripFenced(text) {
  // 围栏剥除单源＝唯一解析器的 commentBlind 策略参数（CommonMark ≤3 空格口径；
  //   Tab/4+ 空格缩进「围栏」不算围栏，缩进内容照常扫描，方向=过严）。未闭合围栏＝
  //   其后全部视为围栏内（保守少报）。注释不掩蔽（本闸契约=一切非围栏文本，
  //   较渲染可见性更严，属契约差异非漂移）。
  return parseMarkdown(String(text), { commentBlind: true }).lines
    .filter((lv) => lv.kind !== 'fence-open' && lv.kind !== 'fence' && lv.kind !== 'fence-close')
    .map((lv) => lv.source)
    .join('\n');
}

function findRefs(line) {
  // https?:// URL 不计：先把整段 URL 从行内剥除再匹配 token。
  const cleaned = line.replace(/https?:\/\/\S+/g, '');
  const refs = [];
  REF_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = REF_TOKEN_RE.exec(cleaned)) !== null) refs.push(m[1]);
  return refs;
}

// npm scripts 专用入口提取：文档 token 正则只收带目录前缀路径，裸文件名入口
//   （如 checks/package.json 的 "node selftest.mjs"）须单独提取，按包清单所在目录解析；
//   `node --test <file>` 的显式文件入口（含裸文件名与带目录名）同样纳入。
const SCRIPT_ENTRY_RE = /(?:^|[;&|]\s*|\bnpm\s+\w+\s+)\bnode\s+(?:--test\s+)?((?:[A-Za-z0-9_.-]+[/\\])*[A-Za-z0-9_.-]+\.(?:mjs|cjs|js))\b/g;
function findScriptRefs(value) {
  const cleaned = value.replace(/https?:\/\/\S+/g, '');
  const refs = [];
  SCRIPT_ENTRY_RE.lastIndex = 0;
  let m;
  while ((m = SCRIPT_ENTRY_RE.exec(cleaned)) !== null) refs.push(m[1]);
  // 与文档 token 正则取并集（带目录前缀的 npm 调用已由 findRefs 覆盖，去重保序）。
  for (const ref of findRefs(cleaned)) if (!refs.includes(ref)) refs.push(ref);
  return refs;
}

function collectDocRefs(root, relFile, violations, exemptions) {
  const abs = path.join(root, relFile);
  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch { return; } // 扫描集文件缺席即跳过
  const body = stripFenced(text);
  for (const line of body.split('\n')) {
    for (const ref of findRefs(line)) {
      if (exemptions.some((e) => e.path === relFile && line.includes(e.needle))) continue;
      const target = path.join(root, ref);
      if (!fs.existsSync(target)) {
        violations.push({
          id: 'reference-target-missing',
          path: relFile,
          msg: '引用目标不存在: ' + ref + '（解析路径 ' + target + '）',
        });
      }
    }
  }
}

function collectScriptRefs(root, relFile, violations, exemptions) {
  const abs = path.join(root, relFile);
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { return; }
  const scripts = pkg && pkg.scripts;
  if (!scripts || typeof scripts !== 'object') return;
  for (const [name, value] of Object.entries(scripts)) {
    if (typeof value !== 'string') continue;
    for (const ref of findScriptRefs(value)) {
      if (exemptions.some((e) => e.path === relFile && value.includes(e.needle))) continue;
      // npm scripts 入口相对包清单所在目录解析（根包 = root；mcp/、checks/ 包 = 各自目录）——
      //   裸文件名入口（如 checks/package.json 的 selftest.mjs）不得误判为仓库根缺失。
      const target = path.join(path.dirname(abs), ref);
      if (!fs.existsSync(target)) {
        violations.push({
          id: 'reference-target-missing',
          path: relFile,
          msg: 'npm scripts 二跳引用目标不存在: ' + ref + '（script ' + name + '，解析路径 ' + target + '）',
        });
      }
    }
  }
}

export function checkReferenceExistence(root, options) {
  // options.exemptions：合成夹具注入通道（与模块级 EXEMPTIONS 合并；生产调用不传、单源不变）。
  const exemptions = [...EXEMPTIONS, ...(options && Array.isArray(options.exemptions) ? options.exemptions : [])];
  const violations = [];
  const docFiles = [...SCAN_DOC_FILES];
  const wfDir = path.join(root, '.github', 'workflows');
  try {
    for (const name of fs.readdirSync(wfDir)) {
      if (/\.yml$/.test(name)) docFiles.push('.github/workflows/' + name);
    }
  } catch { /* 无 workflows 目录即跳过 */ }
  for (const relFile of docFiles) collectDocRefs(root, relFile, violations, exemptions);
  collectScriptRefs(root, 'package.json', violations, exemptions);
  collectScriptRefs(root, 'mcp/package.json', violations, exemptions);
  collectScriptRefs(root, 'checks/package.json', violations, exemptions);
  return { violations };
}
