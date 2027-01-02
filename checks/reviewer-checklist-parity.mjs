// reviewer-checklist-parity.mjs — reviewer 清单条目数双写漂移对账闸（零依赖，ESM）。
// 单一事实源：agent 页 bootstrap 句「逐条执行 N 项事实核查」来自共享 bootstrap 令牌（schema checklistCount），
//   pack 清单头「N 条…核查（」来自平台 manifest g20/g12 文案；两者由不同源写入，须机械对账防漂移。
// 触发域：四端 × {plan-reviewer, pr-reviewer} 共 8 组；execution/plan-writer 无清单头，不在域内。
// 不该触发域：清单头声明数 vs 实际枚举项数一致性（另一不变量，本闸不判）；agent==pack 但同错不判。
// 退化语义：任一侧计数抽取不到（产物损坏）→ violation，不可静默通过；装载失败抛错由 run.mjs 归 load-fault。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runtimePackPath } from './governance-schema.mjs';
import { PLATFORMS } from './registry.mjs';
import { parseMarkdownDoc } from './invariants.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REVIEWER_PROFILES = ['plan-reviewer', 'pr-reviewer'];

// agent 页计数锚：共享 bootstrap 唯一形态「逐条执行 N 项事实核查」。
const AGENT_COUNT_RE = /逐条执行\s*(\d+)\s*项事实核查/;
// pack 清单头计数锚：plan「13 条核查（」/「### 13 条事实与设计核查（」、
//   pr「12 条 diff 审查核查（」/「### 12 条 diff 审查核查（」。
//   允许行首 markdown 标题前缀（### 等），仍锚定「行首（允许标题标记）N 条…核查（」清单头行；
//   不清单头形态一律抽不到 → fail-loud（不抓正文里孤立的条数，如「共 8 条义务」）。
const PACK_HEAD_RE = /^[ \t]*(?:#{1,6}[ \t]+)?(\d+)\s*条[^\n（]*核查（/m;

export function extractChecklistCount(text, side) {
  // 计数锚提取消费唯一解析器的逐行视图（围栏行 view 为空、注释掩蔽为等长空白；
  //   保留逐行结构与行首锚）。
  const re = side === 'agent' ? AGENT_COUNT_RE : side === 'pack' ? PACK_HEAD_RE : null;
  if (!re) return null;
  for (const lv of parseMarkdownDoc(text == null ? '' : text).lines) {
    const m = re.exec(lv.view);
    if (m) return Number(m[1]);
  }
  return null;
}

function agentPath(platform, profile) {
  // 文件名方言由 manifest 的 file.output 派生（与 build 同源，防 sp / subagent-sp 漂移）。
  return platform + '/agents/' + profile + (platform === 'zcode' || platform === 'openchamber' ? '-subagent' : '') + '-sp.md';
}

function packPathFor(platform, profile) {
  return runtimePackPath(platform, profile);
}

// entries: [{ platform, profile, agentCount?, packCount?, agentText?, packText? }]
// 返回 { violations: [{ id, path, msg }] }。计数可直接给（合成夹具）或从文本抽（真实装载/selftest 文本形态）。
export function checkReviewerChecklistParity(entries) {
  const violations = [];
  for (const raw of Array.isArray(entries) ? entries : []) {
    const platform = String(raw && raw.platform || '');
    const profile = String(raw && raw.profile || '');
    const aPath = raw && raw.path ? String(raw.path) : agentPath(platform, profile);
    const pPath = raw && raw.packPath ? String(raw.packPath) : packPathFor(platform, profile);
    const agentCount = raw && raw.agentCount !== undefined ? raw.agentCount : extractChecklistCount(raw && raw.agentText, 'agent');
    const packCount = raw && raw.packCount !== undefined ? raw.packCount : extractChecklistCount(raw && raw.packText, 'pack');
    if (agentCount === null || !Number.isInteger(agentCount)) {
      violations.push({ id: 'reviewer-checklist-parity-mismatch', path: aPath, msg: 'agent 页缺「逐条执行 N 项事实核查」引用（产物损坏，无法抽取条目数）' });
      continue;
    }
    if (packCount === null || !Number.isInteger(packCount)) {
      violations.push({ id: 'reviewer-checklist-parity-mismatch', path: pPath, msg: 'pack 缺「N 条…核查（」清单头（产物损坏，无法抽取条目数）' });
      continue;
    }
    if (agentCount !== packCount) {
      violations.push({
        id: 'reviewer-checklist-parity-mismatch',
        path: aPath,
        msg: 'agent 引用 ' + agentCount + ' 项与 pack 清单头 ' + packCount + ' 条漂移（' + platform + '/' + profile + '）',
      });
    }
  }
  return { violations };
}

// 读盘装载：按平台 manifest 的 file.output 派生 agent 页路径，runtimePackPath 派生 pack 路径。
// 缺 manifest、缺产物、非法 JSON、非 reviewer profile 均抛错（由 run.mjs 归 load-fault）。
export function loadReviewerChecklistParity(root = ROOT) {
  const entries = [];
  for (const platform of PLATFORMS) {
    const manifestPath = path.join(root, 'spec', 'platform', platform, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const files = Array.isArray(manifest && manifest.files) ? manifest.files : [];
    for (const profile of REVIEWER_PROFILES) {
      const f = files.find((x) => x && x.runtimeProfile === profile);
      if (!f || !f.output) throw new Error('reviewer-checklist-parity-load-fault: ' + platform + ' manifest 缺 ' + profile + ' 入口');
      const agentRel = platform + '/' + String(f.output).replace(/\\/g, '/');
      const packRel = runtimePackPath(platform, profile);
      const agentText = fs.readFileSync(path.join(root, agentRel), 'utf8');
      const packText = fs.readFileSync(path.join(root, packRel), 'utf8');
      entries.push({ platform, profile, path: agentRel, packPath: packRel, agentText, packText });
    }
  }
  return entries;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try {
    const entries = loadReviewerChecklistParity();
    const result = checkReviewerChecklistParity(entries);
    for (const v of result.violations) console.log(`FAIL ${v.id} :: ${v.path} :: ${v.msg}`);
    if (result.violations.length === 0) console.log('REVIEWER-CHECKLIST-PARITY ALL OK (' + entries.length + ' entries)');
    else console.log('REVIEWER-CHECKLIST-PARITY FAILURES=' + result.violations.length);
    process.exit(result.violations.length === 0 ? 0 : 1);
  } catch (err) {
    console.log('REVIEWER-CHECKLIST-PARITY LOAD-FAULT: ' + (err && err.message ? err.message : String(err)));
    process.exit(2);
  }
}
