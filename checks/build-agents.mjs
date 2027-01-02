// checks/build-agents.mjs — 四端产物生成器与新鲜度闸（编译产物模型第二期）。
// 分层：build/diffProducts/unknownPlatformDirs/specHash 纯函数不读盘（selftest 合成 golden 驱动）；loadSpec/checkFreshness/CLI 读盘。
// 红线（build-output-path-locked）：输出路径锁死 PLATFORMS 四平台目录内相对路径，manifest 文件名映射不得逃逸；
//   反斜杠分隔符先归一为正斜杠再判定，杜绝 Windows fs 层按反斜杠解析逃逸平台目录。
// 红线（build-no-anchor-swallow）：插槽替换后逐条校验 expect 命中该路径的条款锚文本仍在，吞锚即抛错拒产。
//   校验域仅 CLAUSES；GATES（无 text 字段，见 registry 的 GATES 登记表）由 run.mjs 既有 gate 闸承担，
//   DERIVED_CLAUSES（无 expect，见 registry 的 DERIVED_CLAUSES 登记表）由 run.mjs 派生载体闸（dispatch-carrier-derived）承担第二网，
//   build 不重复计数、不重复推导，避免生成器复制闸门/派生逻辑形成第二事实源。
//   clauses 形参（默认 CLAUSES）供 selftest 注入合成条款，测试夹具不与 registry expect 域碰撞。
// 红线（build-freshness-check）：spec 变更而产物未重生成 ⇒ run.mjs 判 generated-product-stale；比对前行尾 CRLF 归一防 autocrlf 假红。
// 版本戳（GENERATED from spec@<hash>）：生成标记含 spec 内容哈希，由 CLI/checkFreshness 构建前经
//   specHash 计算注入（确定性/敏感性/纯度/新鲜度自洽/安装态对账）；安装态用户报问题
//   可凭哈希对账 spec 版本（重放 git 历史中 spec 提交并重算哈希即可定位），不引入任何遥测/网络。
// 红线（未知平台目录 fail-loud）：spec/platform/ 下非 PLATFORMS 目录含 manifest.json 即拒产，不静默忽略。
// 严禁 import child_process 等执行面；spec/manifest 内容仅作文本渲染。
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CLAUSES, PLATFORMS, parseCodebuddyFrontmatter, codebuddyToolAllowed, isCodebuddyReviewerPath, CODEBUDDY_REVIEWER_MCP_TOOL } from './registry.mjs';
import { parseFrontmatter, scanFences, fenceAllClosedFailures, finalNewlineFailures, headingNoSkipFailures, riskVisibleLines, riskBodyUnparsable } from './invariants.mjs';
import { loadGovernanceSchema, runtimePackName, runtimePackPath, schemaSlots } from './governance-schema.mjs';
import { DELIVERABLES } from './publish-products.mjs';
import { extractKeyArray } from './command-boundary-parity.mjs';

// OpenChamber build 主代理 shell 黑名单渲染单源：键集＝mcp/plan-governor.js 的 DENY_KEYS ∪ FORBIDDEN_KEYS
//   减 SHELL_DENY_EXCLUDE（git 写十键回宿主默认放行面，执行纪律由 body-openchamber-build 的两道授权条承载），
//   由 loadSpec 在装载期注入 manifest frontmatter 的 {{openchamber_shell_deny_entries}}
//   插槽；渲染按 governor 声明序、去重保序，resource 用双引号并按 YAML 双引号串转义 \ 与 "。
export const SHELL_DENY_SLOT = 'openchamber_shell_deny_entries';
// 排除集：十个 git 写键（add/commit/push/reset/checkout/stash/clean/restore/apply/switch）不进宿主黑名单——
//   它们语义明确、可由四条件授权门约束，封锁会使已授权的 git 写无法履行；键形须与 DENY_KEYS 逐字一致。
//   git difftool* 不在排除集（保留黑名单：外部差异/合并工具属任意程序派生面）。MCP 面与受控通道语义不受影响。
export const SHELL_DENY_EXCLUDE = [
  'git add*', 'git commit*', 'git push*', 'git reset*', 'git checkout*', 'git stash*',
  'git clean*', 'git restore*', 'git apply*', 'git switch*',
];
// 纯函数：键集−排除集；任一排除键未命中键集（键形漂移/剔多）或剔后为空均 fail-loud。
export function applyShellDenyExclusion(keys) {
  const unique = [...new Set((keys || []).map(String))];
  const unmatched = SHELL_DENY_EXCLUDE.filter((k) => !unique.includes(k));
  if (unmatched.length > 0) throw new Error('build: shell-deny-exclude-unmatched: ' + unmatched.join(', '));
  const filtered = unique.filter((k) => !SHELL_DENY_EXCLUDE.includes(k));
  if (filtered.length === 0) throw new Error('build: shell-deny-exclude-empty');
  return filtered;
}
export function renderShellDenyEntries(keys) {
  const seen = new Set();
  const out = [];
  for (const raw of keys || []) {
    const k = String(raw);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push('  - action: shell\n    resource: "' + k.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"\n    effect: deny');
  }
  return out.join('\n');
}

export function assertCodebuddyFrontmatter(fmText, outPath) {
  const { tools, scalars } = parseCodebuddyFrontmatter(fmText);
  const manual = scalars.agentMode === 'manual';
  for (const t of tools) {
    if (!codebuddyToolAllowed(t, scalars.agentMode, outPath)) {
      throw new Error('build-codebuddy-tool-alignment: 非法工具名或越权 MCP 项 ' + t + ' @ ' + outPath);
    }
  }
  if (manual && (Object.prototype.hasOwnProperty.call(scalars, 'mcpServers')
      || tools.some((t) => t.startsWith('mcp__')))) {
    throw new Error('build-codebuddy-manual-mcp-isolation: manual agent 禁止 mcpServers/mcp__* @ ' + outPath);
  }
  if (isCodebuddyReviewerPath(outPath) && !manual) {
    if (scalars.mcpServers !== 'plan-governor-subagent'
        || !tools.includes(CODEBUDDY_REVIEWER_MCP_TOOL)) {
      throw new Error('build-codebuddy-reviewer-mcp-binding: reviewer 须仅绑 subagent 实例 @ ' + outPath);
    }
  }
}

// 版本戳模板：hash 由 CLI 层传入；build 保持纯函数（不读盘、不依赖环境），selftest 注入固定 mark 断言 golden 确定性。
export const GENERATED_MARK = '<!-- GENERATED from spec@<hash>; do not edit -->';
// 残留扫描域与 renderBlock 替换域对齐：renderBlock 对任意 manifest 字符串键做 split('{{k}}').join，
//   故任何 {{<非空内容>}} 未替换都是漏渲染插槽（含 -/./:非ASCII）。空/纯空白（{{}}、{{ }}）无键可提，排除。
export const SLOT_RESIDUE_RE = /\{\{([^{}]*)\}\}/g;

// 纯函数：spec/profiles 内容哈希（确定性/敏感性）。
// canonical 序列化块按 id 排序（块库文件读取序不影响），sha256 前 12 位十六进制，零新依赖（node:crypto 为 Node 内置）。
// canonical-key-order-only 闸：profiles 递归按对象键排序后再序列化——manifest 的键序/排版属非语义视图，
//   不得进入哈希（否则重排键即误报全量 STALE，探针 probe-m1-keyorder 实测 hashA≠hashB）；
//   数组序（files/blocks/slots 值序）是 build 消费的语义序，绝不重排（触发域/不该触发域见行为契约）。
// canonical-null-proto-merge 闸：null-原型累加器（Object.create(null)）保证 __proto__ 等危险键按自有
//   数据键保留入哈希，而非触发原型 setter 被静默丢弃致哈希分叉（探针 probe-proto 已证伪"全局污染"、
//   改证"自有键丢失"，故护栏目标是键保留而非防污染）。
export function canonicalizeValue(v) {
  if (Array.isArray(v)) return v.map(canonicalizeValue);
  if (v && typeof v === 'object') {
    const out = Object.create(null);
    for (const k of Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) out[k] = canonicalizeValue(v[k]);
    return out;
  }
  return v;
}
export function specHash(spec, profiles, governance = null) {
  const canonical = JSON.stringify({
    blocks: [...((spec || {}).blocks || [])].map(({ id, text }) => ({ id, text })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    profiles: canonicalizeValue(profiles),
    ...(governance === null || governance === undefined ? {} : { governance: canonicalizeValue(governance) }),
  });
  return createHash('sha256').update(canonical).digest('hex').slice(0, 12);
}

function resolveOutputPath(platform, output) {
  if (typeof output !== 'string' || output.length === 0) {
    throw new Error('build-output-path-locked: output 必须为非空字符串: ' + String(output));
  }
  const norm = path.posix.normalize(output.replace(/\\/g, '/'));
  if (path.posix.isAbsolute(norm) || norm.split('/').includes('..')) {
    throw new Error('build-output-path-locked: 输出路径逃逸平台目录: ' + output);
  }
  if (norm === '.' || norm.endsWith('/')) {
    throw new Error('build-output-path-locked: 输出路径须指向平台目录内的文件（不得为目录）: ' + output);
  }
  return platform + '/' + norm;
}

function renderBlock(text, slots) {
  const src = slots || {};
  const resolvedValues = new Map();
  // 值级依赖解析：槽值内的 {{槽}} 引用先递归解析为终值、再参与正文替换——替换结果
  //   不再依赖槽声明顺序；循环与自引用显式拒绝（不再依赖残留闸兜底）。
  //   值内引用的键不在 slots 中时原样保留（残留闸照旧兜底，口径不变）。
  const resolveValue = (key, stack) => {
    if (resolvedValues.has(key)) return resolvedValues.get(key);
    if (stack.includes(key)) throw new Error('build-slot-cycle: 槽依赖循环: ' + stack.concat(key).join('->'));
    const value = String(src[key]).replace(/\{\{([^{}]+)\}\}/g, (whole, dep) => (Object.hasOwn(src, dep) ? resolveValue(dep, stack.concat(key)) : whole));
    resolvedValues.set(key, value);
    return value;
  };
  let out = text;
  for (const k of Object.keys(src)) out = out.split('{{' + k + '}}').join(resolveValue(k, []));
  return out;
}

// Runtime pack 只收紧正文段距，不重写代码或非空行。
function compactRuntimePackBody(text) {
  const { pairs, unclosed } = scanFences(text);
  if (unclosed.length > 0) return text;
  const lines = text.split('\n');
  const fenced = new Set();
  for (const { openLine, closeLine } of pairs) {
    for (let n = openLine - 1; n < closeLine; n += 1) fenced.add(n);
  }
  if (lines.some((line, i) => !fenced.has(i) && /<(?:pre|textarea|script|style)\b/i.test(line))) return text;

  const indented = /^(?: {4}| {0,3}\t)/;
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (fenced.has(i) || lines[i].trim() !== '') {
      out.push(lines[i]);
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !fenced.has(end) && lines[end].trim() === '') end += 1;
    if (i > 0 && end < lines.length) {
      const keep = indented.test(lines[i - 1]) && indented.test(lines[end]) ? end : i + 1;
      for (let n = i; n < keep; n += 1) out.push(lines[n]);
    }
    i = end;
  }
  return out.join('\n');
}

// 产物拼装契约：在【拼装后的整篇产物】上断言 fence/final-newline/heading-no-skip（堵缝隙病），
// 违例经 segments（块 id→行区间）源映射归因「产物位置+前一片段+后一片段」，build 期 fail-fast。
function productStructureFailures(text, outPath, segments) {
  const rows = [];
  for (const s of fenceAllClosedFailures([{ path: outPath, text }])) rows.push({ ...s, fileEnd: false });
  for (const s of finalNewlineFailures([{ path: outPath, text }])) rows.push({ ...s, fileEnd: true });
  for (const s of headingNoSkipFailures([{ path: outPath, text }])) rows.push({ ...s, fileEnd: false });
  return rows.map((r) => ({ ...r, attribution: attributeLine(r.msg, segments, r.fileEnd) }));
}
// 源映射：按 headerLines（产物中首个块内容前的完整行数）逐块累加行数得 [{id,start,end}]；headerLines 用 indexOf 行计数求得（禁字符数冒充行数）。
function segmentMap(blockIds, renderedParts, headerLines) {
  const segs = [];
  let cursor = headerLines + 1;
  for (let i = 0; i < (blockIds || []).length; i += 1) {
    const n = String((renderedParts || [])[i] || '').split('\n').length;
    segs.push({ id: blockIds[i], start: cursor, end: cursor + n - 1 });
    cursor += n + 1;
  }
  return segs;
}
function attributeLine(msg, segments, isFileEnd) {
  const arr = Array.isArray(segments) ? segments : [];
  // 兼容两种诊断格式——fence 系「行: N」（冒号），heading 系「行 N」（空格）；多值取首个（首处未闭合围栏为归因主目标）。
  const m = /行:?\s*(\d+)/.exec(String(msg || ''));
  let ln = m ? Number(m[1]) : null;
  // final-newline 的 msg 无「行 N」，按文件尾语义归到末片段；其余无行号 → 声明归因不可用。
  if (ln === null) {
    if (isFileEnd && arr.length > 0) ln = arr[arr.length - 1].end;
    else return ' [归因不可用：诊断无行号]';
  }
  if (arr.length === 0) return ' [归因不可用]';
  let idx = arr.findIndex((s) => ln >= s.start && ln <= s.end);
  if (idx < 0) idx = arr.findIndex((s) => ln < s.start);
  // 失配不静默降级到末段，声明「归因不可用」。
  if (idx < 0) return ' [归因不可用：行 ' + ln + ' 超出所有源片段区间]';
  const cur = arr[idx];
  const prev = idx > 0 ? arr[idx - 1] : null;
  const next = idx < arr.length - 1 ? arr[idx + 1] : null;
  return ' [产物行 ' + ln + ' → 源片段 ' + cur.id + '，前一片段 ' + (prev ? prev.id : '∅') + '，后一片段 ' + (next ? next.id : '∅') + ']';
}
function assertProductStructure(text, outPath, segments) {
  const rows = productStructureFailures(text, outPath, segments);
  if (rows.length > 0) {
    throw new Error('build-product-structure: ' + outPath + ' 拼装违例: ' + rows.map((r) => '[' + r.id + ']' + r.msg + r.attribution).join('; '));
  }
}

// 主值形态锁定不变；新增 zcode / openchamber 用户级回退段（~/.zcode/skills/... 仅 zcode、~/.config/opencode/skills/... 仅 openchamber，双路径回退禁第三路径）。
// 收紧该白名单须同步 build-runtime-pack-path-locked 断言与 runtime-pack-path-mismatch 不变式期望。
// 核对结论：codebuddy 用户级回退串（~/.codebuddy/skills/）仅存在于 platformLoaders 文案（loader/toolTable 正文），
// 不是产物路径——runtimePackPath 对 codebuddy 仍恒返仓库级 skills/runtime-codebuddy-*，故本正则无需增段。
const RUNTIME_PACK_PATH_RE = /^(?:skills\/runtime-(kilocode|codebuddy|zcode|openchamber)-(execution|plan-writer|plan-reviewer|pr-reviewer)-governance\/SKILL\.md|~\/\.zcode\/skills\/runtime-zcode-(execution|plan-writer|plan-reviewer|pr-reviewer)-governance\/SKILL\.md|~\/\.config\/opencode\/skills\/runtime-openchamber-(execution|plan-writer|plan-reviewer|pr-reviewer)-governance\/SKILL\.md)$/;
export function resolveRuntimePackPath(platform, profile) {
  let p;
  try { p = runtimePackPath(platform, profile); }
  catch (e) { throw new Error('build-runtime-pack-path-locked: ' + String((e && e.message) || e), { cause: e }); }
  if (!RUNTIME_PACK_PATH_RE.test(p)) throw new Error('build-runtime-pack-path-locked: ' + p);
  return p;
}

const ROLE_CONTRACTS = {
  execution: '先判计划/执行/Git三闸并服从宿主 AGENTS 作用域',
  'plan-writer': '只写计划/证据/租约并完成影子复审对账补写（仅 full 路径），不执行计划；所有 Reviewer 派发必须含报告路径：',
  'plan-reviewer': '只写报告路径：指定的 shadow 报告，不改主计划/源码',
  'pr-reviewer': '只写报告路径：指定的当次 PR 报告，不改业务文件/Git',
};

// 纯函数：spec = { blocks: [{ id, text }] }；profiles = { [platform]: { files: [{ output, frontmatter?, blocks, slots? }] } }；
// clauses = 吞锚校验域（默认 CLAUSES，selftest 可注入合成条款）；generatedMark = 生成标记
//（默认 GENERATED_MARK 模板形态，CLI/checkFreshness 经 specHash 注入真实哈希后传入）。
// 返回 [{ path, text }]；frontmatter 为 null/缺省的输出不得以 --- 开头（AGENTS.md 形态）。
export function build(spec, profiles, clauses = CLAUSES, generatedMark = GENERATED_MARK, governance = null) {
  const platformSet = new Set(PLATFORMS);
  for (const key of Object.keys(profiles || {})) {
    if (!platformSet.has(key)) throw new Error('build: 未知平台 profile: ' + key);
  }
  // build-duplicate-block-id：重复块 id 拒绝装配（fail-closed）。触发域：spec.blocks 任意两块 id 相同
  //   ——映射后写覆盖前写且磁盘枚举序非跨平台契约，重复 id 使装配结果随枚举序漂移。
  //   不该触发域：id 全唯一；空 blocks（编译未启用域）。命中即抛错报出重复 id，严禁静默覆盖；
  //   错误前缀 build: 由 freshnessFailures 翻译闸承接为结构化 FAIL。
  const blockById = new Map();
  for (const b of spec.blocks || []) {
    if (blockById.has(b.id)) {
      throw new Error('build: 重复块 id ' + String(b.id) + '（build-duplicate-block-id）：后写将覆盖前写，拒绝装配');
    }
    blockById.set(b.id, b.text);
  }
  const products = [];
  const seenPaths = new Set();
  for (const platform of PLATFORMS) {
    const profile = (profiles || {})[platform];
    if (!profile) continue;
    for (const f of profile.files || []) {
      const outPath = resolveOutputPath(platform, f.output);
      // 大小写不敏感去重键：仅大小写不同的产物路径在不区分大小写的文件系统（Windows/macOS）
      //   上写同一目录项——精确等值放行第二件即覆盖冲突，按重复产物拒绝。
      const seenKey = outPath.toLowerCase();
      if (seenPaths.has(seenKey)) throw new Error('build: 重复产物路径 ' + outPath + '（build-duplicate-product-path）');
      // `a.md` 与 `a.md/b.md` 任一方向父子冲突——在大小写折叠口径下互为文件/目录争用
      //   同一目录项，写出必覆盖/失败；fail-closed 拒绝，不等到实际落盘才崩。
      for (const prev of seenPaths) {
        if (prev.startsWith(seenKey + '/') || seenKey.startsWith(prev + '/')) {
          throw new Error('build: 产物路径祖先冲突 ' + prev + ' / ' + outPath + '（build-product-path-ancestor-collision）');
        }
      }
      seenPaths.add(seenKey);
      if (platform === 'codebuddy' && f.frontmatter) {
        assertCodebuddyFrontmatter(String(f.frontmatter), outPath);
      }
      const missing = (f.blocks || []).filter((id) => !blockById.has(id));
      if (missing.length > 0) throw new Error('build: manifest 引用缺失块: ' + missing.join(','));
      if (!f.runtimeProfile) {
        const parts = [];
        if (f.frontmatter) parts.push('---\n' + renderBlock(String(f.frontmatter), f.slots).trimEnd() + '\n---\n');
        parts.push(generatedMark, '');
        const renderedParts = (f.blocks || []).map((id) => renderBlock(blockById.get(id), f.slots));
        const rendered = renderedParts.join('\n\n');
        parts.push(rendered);
        const text = parts.join('\n').trimEnd() + '\n';
        const rStart = text.indexOf(rendered);
        const headerLines = rStart < 0 ? 0 : text.slice(0, rStart).split('\n').length - 1;
        assertProductStructure(text, outPath, segmentMap(f.blocks, renderedParts, headerLines));
        assertNoSlotResidue(text, outPath);
        for (const c of clauses) {
          if ((c.expect || []).some((re) => re.test(outPath)) && !rendered.includes(c.text)) {
            throw new Error('build-no-anchor-swallow: ' + outPath + ' 丢失锚文本 [' + c.id + ']: ' + c.text);
          }
        }
        products.push({ path: outPath, text });
        continue;
      }
      const profileId = f.runtimeProfile;
      // 角色↔profile 绑定：由输出名推导入口角色，与 runtimeProfile 不符即拒装配（防 profile 互换仍装配）。
      const impliedRole = (() => {
        const out = path.posix.basename(outPath);
        if (/(?:^|\/)AGENTS\.md$/.test(out)) return 'execution';
        if (/plan-writer/.test(out)) return 'plan-writer';
        if (/plan-reviewer/.test(out)) return 'plan-reviewer';
        if (/pr-reviewer/.test(out)) return 'pr-reviewer';
        return null;
      })();
      if (impliedRole && impliedRole !== profileId) throw new Error('build: 入口角色 ' + impliedRole + ' 与 runtimeProfile ' + profileId + ' 不一致（build-role-profile-mismatch）: ' + f.output);
      const packPath = resolveRuntimePackPath(platform, profileId);
      if (seenPaths.has(packPath)) throw new Error('build: 重复产物路径 ' + packPath + '（build-duplicate-product-path）');
      seenPaths.add(packPath);
      if (!governance) throw new Error('build: runtimeProfile 产物缺 governance，须由目标 root 经 loadSpec 补齐，禁读工具仓 schema');
      const schema = governance;
      const slots = schemaSlots(schema);
      const mergedSlots = { ...slots };
      for (const [k, v] of Object.entries(f.slots || {})) mergedSlots[k] = renderBlock(String(v), slots);
      const packParts = (f.blocks || []).map((id) => renderBlock(blockById.get(id), mergedSlots));
      const detailRendered = compactRuntimePackBody(packParts.join('\n\n'));
      // 锚校验仍以逻辑入口 outPath 对渲染详情正文执行：pack 承载同一详情，避免迁移 60+ 条 expect。
      for (const c of clauses) {
        if ((c.expect || []).some((re) => re.test(outPath)) && !detailRendered.includes(c.text)) {
          throw new Error('build-no-anchor-swallow: ' + outPath + ' 丢失锚文本 [' + c.id + ']: ' + c.text);
        }
      }
      const packName = runtimePackName(platform, profileId);
      // 回退串按平台输出——仅列当前平台的 loader 与 capability 映射，
      // 杜绝跨平台回退串混拼（如 ~/.zcode/skills/ 混入 codebuddy/kilocode pack 造成路径歧义）。
      const toolTable = '平台工具方言映射（当前平台 ' + platform + ' 合法方言，不做全局重命名）：'
        + schema.platformLoaders[platform] + '；capability 形态：' + schema.toolInvocation[platform];
      const packText = [
        '---',
        'name: ' + packName,
        'description: Generated governed runtime pack for ' + platform + '/' + profileId + '. Load only when RISK_TIER=GOVERNED.',
        '---',
        '',
        generatedMark,
        '',
        ...(detailRendered ? [detailRendered, ''] : []),
        toolTable,
      ].join('\n').trimEnd() + '\n';
      const pStart = packText.indexOf(detailRendered);
      const packHeader = pStart < 0 ? 0 : packText.slice(0, pStart).split('\n').length - 1;
      assertProductStructure(packText, packPath, segmentMap(f.blocks, packParts, packHeader));
      const bootstrapBlock = (spec.blocks || []).find((b) => b.id === 'body-runtime-bootstrap');
      if (!bootstrapBlock) throw new Error('build: 缺失 body-runtime-bootstrap 块');
      const loader = schema.platformLoaders[platform];
      if (!loader) throw new Error('build: 缺平台加载器 ' + platform);
      const bootstrapSlots = {
        runtime_profile: profileId,
        runtime_pack_path: packPath,
        runtime_pack_name: packName,
        platform_loader: loader,
        role_contract: ROLE_CONTRACTS[profileId] || '',
        platform_constraints: (f.slots && typeof f.slots.platform_constraints === 'string') ? f.slots.platform_constraints : '',
        schema_risk_basis: slots['schema.risk.basisFormat'],
        checklist_count: String(schema.runtimeProfiles[profileId].checklistCount),
      };
      const entryParts = [];
      if (f.frontmatter) entryParts.push('---\n' + String(f.frontmatter).trimEnd() + '\n---\n');
      const bootstrapText = renderBlock(bootstrapBlock.text, bootstrapSlots);
      assertBootstrapTokens(bootstrapText, profileId, packPath, outPath);
      entryParts.push(generatedMark, '');
      entryParts.push(bootstrapText);
      const entryText = entryParts.join('\n').trimEnd() + '\n';
      const eStart = entryText.indexOf(bootstrapText);
      const entryHeader = eStart < 0 ? 0 : entryText.slice(0, eStart).split('\n').length - 1;
      assertProductStructure(entryText, outPath, segmentMap(['body-runtime-bootstrap'], [bootstrapText], entryHeader));
      assertNoSlotResidue(entryText, outPath);
      assertNoSlotResidue(packText, packPath);
      products.push({ path: outPath, text: entryText });
      products.push({ path: packPath, text: packText });
    }
  }
  return products;
}

// 仅导出供夹具与变异域调用，函数体、生成物与 --check 新鲜度结论零变化。
export function assertBootstrapTokens(text, profileId, packPath, outPath) {
  // A2 不可解析通道：正文含跨行跨度退化标记 → 拒收（fail-closed），不采信 bootstrap token。
  if (riskBodyUnparsable(String(text || ''))) {
    throw new Error('build: bootstrapText body-unparsable（fail-closed 拒收）: ' + outPath);
  }
  const outside = riskVisibleLines(String(text || ''));
  const check = (key, want) => {
    const hits = outside.map((l) => l.trim().match(new RegExp('^' + key + '=(\\S+)$'))).filter(Boolean);
    if (hits.length !== 1 || hits[0][1] !== want) {
      throw new Error('build: bootstrap token ' + key + ' 必须恰一条且值=' + want + '（命中 ' + hits.length + '）: ' + outPath);
    }
  };
  check('RUNTIME_PROFILE', profileId);
  check('RUNTIME_PACK', packPath);
}
function assertNoSlotResidue(text, outPath) {
  // build-unrendered-slot：渲染后残留插槽扫描（fail-closed）。触发域：产物文本含插槽形态（扫描域与
  //   renderBlock 替换域对齐——任何 {{<非空内容>}} 均判，含 -/./:非ASCII 与空白容忍形 {{ g16 }}）；
  //   判定不看键是否已声明——slots 少写/错写键、槽值内嵌未解析占位符同判残留。不该触发域：slots 齐备零
  //   残留、空串槽值（split/join 已消解）、无键可提形（{{}}、{{ }}，内层 trim 后为空即排除）。
  //   报错保真：仅剥包裹花括号并 trim 首尾空白，键内空白原样保留。
  const residueKeys = [...new Set([...text.matchAll(SLOT_RESIDUE_RE)].map((m) => m[1].trim()).filter((k) => k.length > 0))];
  if (residueKeys.length > 0) {
    throw new Error('build: 产物残留未渲染插槽 ' + residueKeys.map((k) => '{{' + k + '}}').join(', ') + '（build-unrendered-slot）: ' + outPath);
  }
}

// 纯函数：期望产物 vs 磁盘读取函数；磁盘缺失（null）计 stale，与「内容恰等」可区分；
// 两侧比对前各行尾归一 replace(/\r\n/g, '\n')，autocrlf checkout 的行尾漂移不判 stale（语义差异仍判 stale）。
export function diffProducts(expected, diskGet) {
  const norm = (s) => (s === null ? null : String(s).replace(/\r\n/g, '\n'));
  const stale = [];
  for (const p of expected) {
    if (norm(diskGet(p.path)) !== norm(p.text)) stale.push(p.path);
  }
  return stale;
}

// 纯函数：spec/platform/ 下非 PLATFORMS 的目录名清单；loadSpec 对其中含 manifest.json 者报错拒产（fail-loud）。
export function unknownPlatformDirs(dirNames) {
  const set = new Set(PLATFORMS);
  return (dirNames || []).filter((n) => !set.has(n));
}

export function loadSpec(root) {
  const platformRoot = path.join(root, 'spec', 'platform');
  if (fs.existsSync(platformRoot)) {
    const unknown = unknownPlatformDirs(
      fs.readdirSync(platformRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name),
    );
    const offenders = unknown.filter((n) => fs.existsSync(path.join(platformRoot, n, 'manifest.json')));
    if (offenders.length > 0) {
      throw new Error('loadSpec: spec/platform/ 下存在未登记平台的 manifest，拒绝静默忽略（fail-loud）: '
        + offenders.map((n) => 'spec/platform/' + n + '/manifest.json').join(', '));
    }
  }
  const blocksDir = path.join(root, 'spec', 'blocks');
  // 悬空符号链接与真缺失同为 ENOENT，但前者是解析基准被链接假象欺骗——治理块全部静默丢失。
  //   先 lstat 区分目录项是否存在；有目录项却 readdir 失败即 fail-closed，不折叠为空规格。
  let dirStat = null;
  try { dirStat = fs.lstatSync(blocksDir); }
  catch (e) { if (!e || e.code !== 'ENOENT') throw new Error('loadSpec: spec-blocks-lstat-failed: ' + String((e && e.code) || e), { cause: e }); }
  // 1298：存在性判定改 readdirSync 直读——仅「目录确实不存在」走「编译未启用」空规格；
  //   EACCES 等其余读错误不得被 existsSync 折叠为「不存在」静默放行（fail-loud；loadSpec:
  //   前缀经 freshnessFailures 翻译闸承接为结构化 specError，不裸栈）。
  let blockEntries;
  try { blockEntries = fs.readdirSync(blocksDir); }
  catch (e) {
    if (e && e.code === 'ENOENT' && dirStat === null) {
      // 1310：空根早退前先探测平台 manifest——四份 spec/platform/*/manifest.json 在场而 spec/blocks
      //   缺失＝spec 树不完整（早退先于下方 manifest 存在性循环，旧行为假绿）→ loadSpec: 前缀拒产；
      //   manifest 也不在场才是「生成流程未启用」，保持空根行为。
      const mfPresent = PLATFORMS.filter((p) => fs.existsSync(path.join(root, 'spec', 'platform', p, 'manifest.json')));
      if (mfPresent.length > 0) {
        throw new Error('loadSpec: spec/blocks 缺失但平台 manifest 在场（spec-blocks-missing-fail-loud）: '
          + mfPresent.map((p) => 'spec/platform/' + p + '/manifest.json').join(', '), { cause: e });
      }
      return { spec: { blocks: [] }, profiles: {} };
    }
    if (e && e.code === 'ENOENT' && dirStat && dirStat.isSymbolicLink()) {
      throw new Error('loadSpec: spec-blocks-dangling-symlink: spec/blocks', { cause: e });
    }
    throw new Error('loadSpec: spec-blocks-unreadable: ' + String((e && e.code) || (e && e.message) || e) + ': spec/blocks', { cause: e });
  }
  const blocks = blockEntries.filter((f) => f.endsWith('.md')).map((f) => {
    let raw;
    try { raw = fs.readFileSync(path.join(blocksDir, f), 'utf8'); }
    catch (e) { throw new Error('loadSpec: spec-block-read-failed: ' + String((e && e.code) || (e && e.message) || e) + ': spec/blocks/' + f, { cause: e }); }
    const fm = parseFrontmatter(raw);
    if (!fm.present || !fm.terminated || !fm.tree.id) {
      throw new Error('loadSpec: 块文件缺 frontmatter id: spec/blocks/' + f);
    }
    const bodyLines = raw.split(/\r?\n/).slice(fm.endLine);
    return { id: String(fm.tree.id), text: bodyLines.join('\n').replace(/^\r?\n/, '').trimEnd() };
  });
  const profiles = {};
  for (const platform of PLATFORMS) {
    const mf = path.join(root, 'spec', 'platform', platform, 'manifest.json');
    // fail-loud 选型理由：与"未登记配置在场即拒产"（上方 unknownPlatformDirs 闸）对称——已登记配置
    // 缺席更须响；`loadSpec:` 前缀错误被 freshnessFailures 翻译闸承接为结构化 specError（run.mjs 统一
    // FAIL 行），不裸栈。"编译未启用"豁免域收窄为 spec/blocks 整树不存在（见豁免判定处），单平台 manifest 缺失
    // 与"未启用"自此可区分（前者红、后者绿）。
    if (!fs.existsSync(mf)) {
      throw new Error('loadSpec: 已登记平台缺 manifest.json，拒绝静默降级（manifest-missing-fail-loud）: spec/platform/' + platform + '/manifest.json');
    }
    profiles[platform] = JSON.parse(fs.readFileSync(mf, 'utf8'));
  }
  // 1310：生产加载路径校验角色覆盖——每平台 manifest 必须覆盖 ROLE_CONTRACTS 必需角色集
  //   （execution/plan-writer/plan-reviewer/pr-reviewer，以 runtimeProfile 声明为准）；缺失即拒产。
  //   校验域排在全部 manifest 存在性检查之后（manifest 缺席仍先报 manifest-missing-fail-loud）。
  //   build() 纯函数保留对部分清单的支持以兼容合成测试夹具（校验只落磁盘加载路径）。
  for (const platform of PLATFORMS) {
    const coveredRoles = new Set((profiles[platform].files || []).map((f) => f && f.runtimeProfile).filter(Boolean));
    const missingRoles = Object.keys(ROLE_CONTRACTS).filter((r) => !coveredRoles.has(r));
    if (missingRoles.length > 0) {
      throw new Error('loadSpec: 平台 ' + platform + ' manifest 未覆盖必需角色（manifest-role-coverage）: ' + missingRoles.join(', '));
    }
  }
  // OpenChamber build 主代理 shell 黑名单与 MCP 永不放行清单同源：manifest frontmatter 只声明插槽，
  //   键集在装载期从 mcp/plan-governor.js 的 DENY_KEYS ∪ FORBIDDEN_KEYS 派生（禁第二份手写字面量），
  //   派生＝键集 − SHELL_DENY_EXCLUDE（git 写十键回宿主默认放行面，执行纪律走四条件授权门）。
  //   仅当某 manifest frontmatter 声明了插槽时才读 governor——合成夹具根无插槽，行为逐字节不变。
  const shellDenyMarker = '{{' + SHELL_DENY_SLOT + '}}';
  for (const platform of PLATFORMS) {
    for (const f of profiles[platform].files || []) {
      if (!f || typeof f.frontmatter !== 'string' || !f.frontmatter.includes(shellDenyMarker)) continue;
      const governorPath = path.join(root, 'mcp', 'plan-governor.js');
      let governorSrc;
      try { governorSrc = fs.readFileSync(governorPath, 'utf8'); }
      catch (e) { throw new Error('loadSpec: openchamber-shell-deny-source-missing: ' + governorPath, { cause: e }); }
      let keys;
      try { keys = extractKeyArray(governorSrc, 'DENY_KEYS').concat(extractKeyArray(governorSrc, 'FORBIDDEN_KEYS')); }
      catch (e) { throw new Error('loadSpec: openchamber-shell-deny-source-invalid: ' + String((e && e.message) || e), { cause: e }); }
      if (keys.length === 0) throw new Error('loadSpec: openchamber-shell-deny-source-invalid: 永不放行清单为空: ' + governorPath);
      let filtered;
      try { filtered = applyShellDenyExclusion(keys); }
      catch (e) { throw new Error('loadSpec: openchamber-shell-deny-exclude-invalid: ' + String((e && e.message) || e), { cause: e }); }
      f.slots = Object.assign({}, f.slots || {}, { [SHELL_DENY_SLOT]: renderShellDenyEntries(filtered) });
    }
  }
  // Schema 为真实装配的强制单源；缺盘/坏 JSON/未知键一律 fail-loud，并经 loadSpec: 前缀进入
  // freshnessFailures 翻译闸，同时保留 governance-schema-invalid 机读前缀。
  let governance;
  try { governance = loadGovernanceSchema(root); }
  catch (e) { throw new Error('loadSpec: ' + String((e && e.message) || e), { cause: e }); }
  return { spec: { blocks }, profiles, governance };
}

// —— 风险档位 canonical core 拼接与新鲜度（唯一拼接锚 + CRLF 归一）——
// core 为 CJS 零 import 自包含工厂；MCP 中风险推导区由 BEGIN/END 标记界定，生成器以
// core 正文替换该区（标记不计入正文）。切换后 mcp 的风险块与 dev 的 core 消费同源。
// AST 分层（计划 20261226221215）：风险拼接区＝轻量权限核心，零解析器正文；重型 AST
// （vendor CommonMark + markdown-ir-adapter）由 buildAstModule 生成独立模块
// mcp/plan-governor-ast.cjs，风险区经 lazy deps.mdParse（getter 懒加载）在调用时才 require，
// 快速模式（ROUTINE）加载 plan-governor.js 不触达 CommonMark/IR。
export const RISK_BLOCK_BEGIN = '// RISK-TIER-CORE:BEGIN';
export const RISK_BLOCK_END = '// RISK-TIER-CORE:END';
export const SKELETON_BLOCK_BEGIN = '// ARTIFACT-SKELETONS:BEGIN';
export const SKELETON_BLOCK_END = '// ARTIFACT-SKELETONS:END';
export let RISK_BLOCK_SCANFENCES_SOURCE = null;
const normLf = (text) => String(text).replace(/\r\n/g, '\n');
function coreBody(coreSrc) {
  const text = normLf(coreSrc);
  const begin = text.indexOf(RISK_BLOCK_BEGIN);
  const end = text.indexOf(RISK_BLOCK_END, begin);
  if (begin < 0 || end < 0 || end <= begin) throw new Error('build: generated-risk-block-core-markers');
  const body = text.slice(begin + RISK_BLOCK_BEGIN.length, end).trim();
  if (body.includes(RISK_BLOCK_BEGIN) || body.includes(RISK_BLOCK_END)) throw new Error('build: generated-risk-block-core-marker-in-body');
  return body;
}
// 重型 AST 模块生成（mcp/plan-governor-ast.cjs 唯一生成入口）：冻结 CommonMark vendor 以
//   IIFE 隔离注入（本地 exports/module 影子参数使 UMD 落入 CJS 分支），适配层正文（剥 require
//   与 module.exports 行）随之注入，以固定 exports 行收尾。缺省从本仓根读取；显式 null/缺源
//   fail-loud（不静默产出半成品模块）。生成物不手改，新鲜度归 checkAstModuleFreshness。
export function buildAstModule(parseSrc, vendorSrc) {
  if (parseSrc === undefined) {
    try { parseSrc = safeReadRegularFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'checks/markdown-ir-adapter.cjs'); } catch { parseSrc = null; }
  }
  if (vendorSrc === undefined) {
    try { vendorSrc = safeReadRegularFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'checks/vendor/commonmark-0.31.2.cjs'); } catch { vendorSrc = null; }
  }
  if (typeof parseSrc !== 'string' || typeof vendorSrc !== 'string') throw new Error('build: generated-ast-module-source-missing');
  const idx = parseSrc.indexOf('module.exports');
  const raw = normLf(idx >= 0 ? parseSrc.slice(0, idx) : parseSrc).trim()
    .replace(/^const commonmark = require\('[^']+'\);\n?/m, 'const commonmark = CM_IMPL;\n');
  if (!raw.includes('function parseMarkdown(') || !raw.includes('function splitTableCells(') || !raw.includes('const commonmark = CM_IMPL;')) {
    throw new Error('build: generated-ast-module-parser-shape');
  }
  // vendor 为第三方冻结构建（BSD-3），注入段整体豁免 lint（源文件 checks/vendor/** 已忽略）。
  return '// GENERATED heavy AST module (vendor CommonMark 0.31.2 + checks/markdown-ir-adapter.cjs) — do not edit by hand.\n'
    + '// 由 node checks/build-agents.mjs 生成；plan-governor.js 经 lazy getAstModule() 在首次重型消费时加载本模块。\n'
    + '/* eslint-disable */\nvar CM_IMPL = (function (exports, module) {\n' + normLf(vendorSrc).trim() + '\nreturn exports;\n})({}, { exports: {} });\n/* eslint-enable */\n'
    + 'var MD_PARSE_IMPL = (function () {\n' + raw + '\nreturn { parseMarkdown, splitTableCells };\n})();\n'
    + 'var parseMarkdown = MD_PARSE_IMPL.parseMarkdown;\n'
    + 'var splitTableCells = MD_PARSE_IMPL.splitTableCells;\n'
    + 'module.exports = { parseMarkdown, splitTableCells };\n';
}
export function buildRiskBlock(coreSrc, mcpSrc, governance) {
  // AST 分层：本区不再拼接解析器正文（vendor/适配层已迁往 buildAstModule 生成的重型模块）；
  //   deps.mdParse 为 getter 懒加载代理——core 初始化只读 deps.mdParse 引用（真值短路回退分支），
  //   首次属性访问（parseMarkdown/splitTableCells）才 require('./plan-governor-ast.cjs')。
  const body = coreBody(coreSrc);
  const lines = body.split('\n');
  if (!/^module\.exports = function createRiskCore\(deps\) \{$/.test(lines[0])) throw new Error('build: generated-risk-block-core-shape');
  if (lines[lines.length - 1] !== '};') throw new Error('build: generated-risk-block-core-shape');
  // MCP 消费裸函数体（CJS 服务入口不可覆盖 module.exports）；core 工厂壳仅 dev 端 require 使用。
  let inner = lines.slice(1, -1).join('\n');
  // 工厂尾部 `return { … };` 仅 dev 消费；MCP 裸区块禁止顶层 return。
  const lastReturn = inner.lastIndexOf('\nreturn {');
  if (lastReturn < 0) throw new Error('build: generated-risk-block-core-shape');
  inner = inner.slice(0, lastReturn);
  // deps.routine 单源于已加载的 spec/governance-schema.json risk.routine（替代硬编码 3）；
  //   新鲜度检查与生成路径传同一 schema 来源，schema 变动即 stale。
  const gov = governance || loadGovernanceSchema(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const routine = gov && gov.risk && gov.risk.routine;
  if (!routine || !Number.isInteger(routine.maxFiles)) throw new Error('build: generated-risk-block-schema-routine-missing');
  const routineLiteral = JSON.stringify(routine);
  // runModes 与 routine 同源同 fail-loud：schema 缺 runModes 即拒产（缺省落 fast 不可接受）。
  const runModes = gov && gov.runModes;
  if (!runModes || !runModes.tierMap) throw new Error('build: generated-risk-block-schema-runmodes-missing');
  const runModesLiteral = JSON.stringify(runModes);
  const depsScaffold = 'var AST_MOD_CACHE = null;\n'
    + "function getAstModule() { if (AST_MOD_CACHE === null) AST_MOD_CACHE = require('./plan-governor-ast.cjs'); return AST_MOD_CACHE; }\n"
    + 'var deps = { routine: ' + routineLiteral + ', runModes: ' + runModesLiteral + ', mdParse: { get parseMarkdown() { return getAstModule().parseMarkdown; }, get splitTableCells() { return getAstModule().splitTableCells; } } };\n';
  const text = normLf(mcpSrc);
  const begin = text.indexOf(RISK_BLOCK_BEGIN);
  const end = text.indexOf(RISK_BLOCK_END, begin);
  if (begin < 0 || end < 0 || end <= begin) throw new Error('build: generated-risk-block-missing-anchor');
  return RISK_BLOCK_BEGIN + '\n' + depsScaffold + inner + '\n' + RISK_BLOCK_END;
}
// 产物/风险文件安全读取（单一事实源）：先逐段路径守卫（拒符号链接段 + 末段非常规文件），
//   再以 O_NONBLOCK|O_NOFOLLOW 打开并经同 fd fstat 复核普通文件后读取（防 FIFO/设备占据
//   导致 readFileSync 永久阻塞，含守卫与读取之间的竞态窗）；ENOENT 回退 null。
export function safeReadRegularFile(root, rel) {
  try { assertSafeProductOutput(root, rel); }
  catch (e) { throw new Error('build: product-read-guard: ' + String((e && e.message) || e), { cause: e }); }
  const f = path.join(root, ...rel.split('/'));
  const NONBLOCK = typeof fs.constants.O_NONBLOCK === 'number' ? fs.constants.O_NONBLOCK : 0;
  const NOFOLLOW = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
  let fd;
  try { fd = fs.openSync(f, fs.constants.O_RDONLY | NONBLOCK | NOFOLLOW); }
  catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
  try {
    if (!fs.fstatSync(fd).isFile()) {
      throw new Error('build: product-read-guard: 产物路径存在但非普通文件（' + f + '）');
    }
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}
export function checkRiskBlockFreshness(root, governance) {
  const coreSrc = safeReadRegularFile(root, 'checks/risk-tier-core.cjs');
  const mcpSrc = safeReadRegularFile(root, 'mcp/plan-governor.js');
  if (coreSrc === null || mcpSrc === null) throw new Error('build: generated-risk-block-missing-anchor');
  const text = normLf(mcpSrc);
  const begin = text.indexOf(RISK_BLOCK_BEGIN);
  const end = text.indexOf(RISK_BLOCK_END, begin);
  if (begin < 0 || end < 0 || end <= begin) throw new Error('build: generated-risk-block-missing-anchor');
  if (text.indexOf(RISK_BLOCK_BEGIN, begin + RISK_BLOCK_BEGIN.length) >= 0
    || text.indexOf(RISK_BLOCK_END, end + RISK_BLOCK_END.length) >= 0) {
    throw new Error('build: generated-risk-block-anchor-not-unique');
  }
  const expected = buildRiskBlock(coreSrc, mcpSrc, governance);
  const actual = text.slice(begin, end + RISK_BLOCK_END.length);
  return expected !== actual;
}
export function buildSkeletonBlock(skeletonSrc, mcpSrc) {
  const text = normLf(skeletonSrc);
  const begin = text.indexOf(SKELETON_BLOCK_BEGIN);
  const end = text.indexOf(SKELETON_BLOCK_END, begin);
  if (begin < 0 || end < 0 || end <= begin) throw new Error('build: generated-skeleton-block-core-markers');
  const body = text.slice(begin + SKELETON_BLOCK_BEGIN.length, end).trim();
  if (body.includes(SKELETON_BLOCK_BEGIN) || body.includes(SKELETON_BLOCK_END)) throw new Error('build: generated-skeleton-block-marker-in-body');
  const lines = body.split('\n');
  if (!/^module\.exports = function createArtifactSkeletons\(deps\) \{$/.test(lines[0])) throw new Error('build: generated-skeleton-block-core-shape');
  if (lines[lines.length - 1] !== '};') throw new Error('build: generated-skeleton-block-core-shape');
  let inner = lines.slice(1, -1).join('\n');
  const lastReturn = inner.lastIndexOf('\nreturn {');
  if (lastReturn < 0) throw new Error('build: generated-skeleton-block-core-shape');
  inner = inner.slice(0, lastReturn);
  const mcpText = normLf(mcpSrc);
  const mBegin = mcpText.indexOf(SKELETON_BLOCK_BEGIN);
  const mEnd = mcpText.indexOf(SKELETON_BLOCK_END, mBegin);
  if (mBegin < 0 || mEnd < 0 || mEnd <= mBegin) throw new Error('build: generated-skeleton-block-missing-anchor');
  return SKELETON_BLOCK_BEGIN + '\n' + inner + '\n' + SKELETON_BLOCK_END;
}
export function checkSkeletonBlockFreshness(root) {
  const skelSrc = safeReadRegularFile(root, 'checks/artifact-skeletons.cjs');
  const mcpSrc = safeReadRegularFile(root, 'mcp/plan-governor.js');
  if (skelSrc === null || mcpSrc === null) throw new Error('build: generated-skeleton-block-missing-anchor');
  const text = normLf(mcpSrc);
  const begin = text.indexOf(SKELETON_BLOCK_BEGIN);
  const end = text.indexOf(SKELETON_BLOCK_END, begin);
  if (begin < 0 || end < 0 || end <= begin) throw new Error('build: generated-skeleton-block-missing-anchor');
  if (text.indexOf(SKELETON_BLOCK_BEGIN, begin + SKELETON_BLOCK_BEGIN.length) >= 0
    || text.indexOf(SKELETON_BLOCK_END, end + SKELETON_BLOCK_END.length) >= 0) {
    throw new Error('build: generated-skeleton-block-anchor-not-unique');
  }
  const expected = buildSkeletonBlock(skelSrc, mcpSrc);
  const actual = text.slice(begin, end + SKELETON_BLOCK_END.length);
  return expected !== actual;
}
// 重型 AST 模块新鲜度（mcp/plan-governor-ast.cjs）：缺失/陈旧 → true（并入 stale 数组，不 throw）；
//   恰等 → false。源（adapter/vendor）缺失属结构性错误，fail-loud throw（与风险块缺锚同口径）。
export function checkAstModuleFreshness(root) {
  const parseSrc = safeReadRegularFile(root, 'checks/markdown-ir-adapter.cjs');
  const vendorSrc = safeReadRegularFile(root, 'checks/vendor/commonmark-0.31.2.cjs');
  if (parseSrc === null || vendorSrc === null) throw new Error('build: generated-ast-module-source-missing');
  const expected = normLf(buildAstModule(parseSrc, vendorSrc));
  const actual = safeReadRegularFile(root, 'mcp/plan-governor-ast.cjs');
  if (actual === null) return true;
  return normLf(actual) !== expected;
}

export function checkFreshness(root, preloaded) {
  const { spec, profiles, governance: rawGov } = preloaded || loadSpec(root);
  // 仅当存在 runtimeProfile 产物时才强制加载 governance；「spec/blocks 整树不存在」= 编译未启用，跳过。
  const hasRuntimeProducts = Object.values(profiles || {}).some((p) => (p.files || []).some((f) => f.runtimeProfile));
  let governance = rawGov;
  if (!governance && hasRuntimeProducts) { try { governance = loadGovernanceSchema(root); } catch (e) { throw new Error('loadSpec: ' + String((e && e.message) || e), { cause: e }); } }
  // 版本戳自洽：期望产物标记与 CLI 写盘标记由同一 spec 重算哈希生成，
  // 哈希随 spec 变化 ⇒ 旧产物立即 stale；两侧同构注入，无假红、无漏报。
  const generatedMark = '<!-- GENERATED from spec@' + specHash(spec, profiles, governance) + '; do not edit -->';
  const expected = build(spec, profiles, CLAUSES, generatedMark, governance);
  // 1310：托管目录残留检测——diffProducts 只遍历 expected、writeProducts 只写不删：托管目录
  //   （内含期望产物的交付目录，如 kilocode/agents/ 与 skills/runtime-*/）内不在期望集的残留
  //   文件不被任何闸发现，会被 publish 整目录投影带入产物支。判定域按目录段边界界定：只要任一
  //   期望产物落在交付目录内（含产物迁移后的更深子层），该目录即判托管域，扫描仍从交付目录根
  //   开始——产物迁移后目录根的旧残留不会被漏检（dirname 精确相等判定恰漏此形态）；扫描面仍
  //   仅限 DELIVERABLES 目录条目，条目外手写项不误伤（kilocode/ 下 README.md、pic/ 等不在
  //   目录条目中）；逐目录展开实际文件集，任一文件不在期望集即以 build: 前缀报错拒产（列明
  //   残留路径；经 freshnessFailures 翻译闸承接为结构化 FAIL）。
  {
    const expectedPaths = new Set(expected.map((p) => p.path));
    const residues = [];
    const walkResidues = (relDir) => {
      let entries;
      try { entries = fs.readdirSync(path.join(root, ...relDir.split('/')), { withFileTypes: true }); }
      catch { return; } // 目录不存在＝无残留可查
      for (const e of entries) {
        const childRel = relDir + '/' + e.name;
        if (e.isDirectory()) walkResidues(childRel);
        else if (!expectedPaths.has(childRel)) residues.push(childRel);
      }
    };
    for (const d of DELIVERABLES) {
      if (typeof d !== 'string' || !d.endsWith('/')) continue;
      const norm = d.replace(/\/+$/, '');
      // 1310a：段边界包含判定——norm + '/' 前缀保证目录段边界，同形前缀目录（skills/runtime-a
      //   与 skills/runtime-ab）不误命中；期望产物恰位于 norm 内或其更深子层均判托管域。
      const managed = expected.some((p) => p.path === norm || p.path.startsWith(norm + '/'));
      if (!managed) continue; // build 不向该目录投影：非托管域
      walkResidues(norm);
    }
    if (residues.length > 0) {
      throw new Error('build: 托管目录残留不在期望产物集的文件（build-managed-dir-residue）: ' + residues.join(', '));
    }
  }
  // 风险块拼接区新鲜度并入 --check 同一口径：内容陈旧返回 true 并入 stale 数组，
  // 结构性错误（缺标记/重复标记）仍 throw 经 freshnessFailures 翻译为 specError。
  // 合成夹具根（无风险推导面）跳过本闸；生产根缺任一文件即 fail-loud。
  // AST 分层后重型模块 mcp/plan-governor-ast.cjs 同口径纳入（缺失/陈旧 → stale；源缺失 → throw）。
  const coreAbs = path.join(root, 'checks', 'risk-tier-core.cjs');
  const mcpAbs = path.join(root, 'mcp', 'plan-governor.js');
  const riskSurfacePresent = fs.existsSync(coreAbs) || fs.existsSync(mcpAbs);
  const riskStale = riskSurfacePresent ? checkRiskBlockFreshness(root, governance) : false;
  const skeletonStale = riskSurfacePresent ? checkSkeletonBlockFreshness(root) : false;
  const astStale = riskSurfacePresent ? checkAstModuleFreshness(root) : false;
  const stale = diffProducts(expected, (p) => safeReadRegularFile(root, p));
  if (riskStale) stale.push('mcp/plan-governor.js (risk-block-stale)');
  if (skeletonStale) stale.push('mcp/plan-governor.js (skeleton-block-stale)');
  if (astStale) stale.push('mcp/plan-governor-ast.cjs (ast-module-stale)');
  return stale;
}

// 守卫基础件：生成产物存在性探测（不判新鲜度——新鲜度仍归 checkFreshness/--check，不复制职责）。
// 清单以 build() 输出为单源（无第二份字面量清单）；返回磁盘缺失的相对路径，保持入参顺序。
// 判据 = statSync 成功且 isFile()：目录占据产物路径、悬空链接、EACCES 一律判缺失（fail-closed）。
export function findMissingProducts(root, products) {
  const missing = [];
  const isRegularFile = (target) => {
    try { return fs.statSync(target).isFile(); } catch { return false; }
  };
  for (const p of products || []) {
    if (!isRegularFile(path.join(root, ...String(p.path).split('/')))) missing.push(p.path);
  }
  return missing;
}

// freshness-gate-error-translated 闸：把 checkFreshness 的 loadSpec fail-loud 抛错翻译为结构化结果，
//   供 run.mjs 以统一 FAIL 行报告——坏配置不再以裸堆栈击穿常驻不变式检查（报错风格归一，探针
//   probe-m2-config-throw 实测裸抛）。纯函数（checkFreshnessFn 作参注入），selftest 可驱动抛错/正常
//   两路，不读盘。返回 { payload: 回调原样返回值, specError: string|null }；抛错时 payload=[] 且 specError=消息。
//   spec-load-fault-family 谓词：转译域仅限配置装载失效族——显式 fail-loud Error（消息前缀
//   loadSpec:/build:；throw 站点以符号锚计＝resolveOutputPath 两处、build 的未知平台 profile 与
//   manifest 引用缺失块、build-no-anchor-swallow 拒产、loadSpec 的未登记平台 manifest、块文件缺
//   frontmatter id、已登记平台缺 manifest；JSON.parse 位于 loadSpec 读 manifest 处。行号锚随
//   插入漂移，故以符号锚为准）；
//   TypeError/ReferenceError 等＝检查器自身编码缺陷，原样上抛保留堆栈诊断，严禁被翻译层吞没。
//   specError≠null（装载失败族）由 run.mjs 以独立 id `generated-product-spec-error` 报告（与产物陈旧
//   `generated-product-stale` 可区分，登记见 invariants.mjs FRESHNESS_GATE_IDS）——双失效模式经独立 id 分流。
//   前缀谓词与消息文案的耦合是明示退化设计：文案变更致谓词失配时行为回落为原样上抛（= 修复前
//   形态，fail-noisy 不减损），不产生静默放行。
export function freshnessFailures(checkFreshnessFn, root) {
  try {
    return { payload: checkFreshnessFn(root), specError: null };
  } catch (err) {
    const isSpecLoadFault = (err instanceof SyntaxError)
      || (err instanceof Error && /^(loadSpec|build)/.test(err.message));
    if (!isSpecLoadFault) throw err;
    return { payload: [], specError: (err && err.message) ? String(err.message) : String(err) };
  }
}

// CLI 装载 Outcome：checkFreshness + loadSpec + build 整体经 freshnessFailures 翻译闸，
// 装载失效族（loadSpec:/build: 前缀与 JSON SyntaxError）不再以裸堆栈击穿 --check/写盘路径；
// isMain 分支消费本函数：specError 非 null → 结构化 FAIL 行 + exit 1（fail-closed 不变，报错形态归一）。
export function cliLoadOutcome(root) {
  return freshnessFailures((r) => {
    const { spec, profiles, governance } = loadSpec(r);
    const stale = checkFreshness(r, { spec, profiles, governance });
    const generatedMark = '<!-- GENERATED from spec@' + specHash(spec, profiles, governance) + '; do not edit -->';
    const products = build(spec, profiles, CLAUSES, generatedMark, governance);
    return { stale, spec, profiles, governance, generatedMark, products };
  }, root);
}

// 产物写盘 symlink 逃逸守卫（写盘前逐段 lstat）：outBaseRejected 式字面路径闸挡不住既有符号链接段——
//   recursive mkdir 会穿越链接把产物写到仓库根之外。从 root 起逐段拼接相对路径（正斜杠切段），对每个
//   **已存在**段 lstat，任一为符号链接即 fail-closed 拒写（不存在段 break，链断即深段无既有链接，交 mkdir）。
//   检查覆盖目标文件自身及其所有父目录（末段即文件名）。闸门标识 output-symlink-segment-guard。
export function assertSafeProductOutput(root, rel) {
  const abs = path.join(root, ...rel.split('/'));
  let cur = root;
  const segs = path.relative(root, abs).split(path.sep);
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i];
    if (seg === '' || seg === '.') continue;
    cur = path.join(cur, seg);
    let st;
    try { st = fs.lstatSync(cur); } catch { break; }
    if (st.isSymbolicLink()) {
      throw new Error('BUILD output-symlink-segment-guard 拒绝：输出路径段为既有符号链接（' + cur + '），拒绝经链接写盘');
    }
    // 末段存在即必须为普通文件——FIFO/设备占据产物路径时 readFileSync/open 永久阻塞
    //   （fail-open 挂死面）；lstat 不阻塞故可在此判据先拒。目录占据产物路径同属病态
    //   （写路径本就由 rename 拒），一并对齐 fail-closed。不存在段放行创建路径（ENOENT 回退语义不变）。
    if (i === segs.length - 1 && !st.isFile()) {
      throw new Error('BUILD output-nonregular-segment-guard 拒绝：产物路径存在但非普通文件（' + cur + '），拒绝读写致阻塞');
    }
  }
  return abs;
}

// 收容域校验（mkdir 之后 realpath）：输出父目录 realpath 必须落在解析后的仓库根之内（=== rootReal 或以
//   rootReal + path.sep 为前缀），否则即为经链接逃逸。须在 mkdirSync 之后调用（新建父目录否则 realpath ENOENT）。
//   闸门标识 output-realpath-root-containment。
export function assertProductDirWithinRoot(root, dir) {
  const rootReal = fs.realpathSync(root);
  const real = fs.realpathSync(dir);
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
    throw new Error('BUILD output-realpath-root-containment 拒绝：输出父目录 realpath 越出仓库根（' + dir + ' -> ' + real + '），拒绝写盘');
  }
}

// 原子写盘（先完整落盘临时件再换名，最终组件软链原子拒）：先把全文写入同目录唯一命名临时件
//   （O_CREAT|O_EXCL 独占创建，目标路径本身永不被就地截断），fsync+close 后再复核「父目录收容 +
//   目标当前非符号链接」，末以 renameSync 原子换名替换目标——校验或写入失败时既有目标逐字节不变、
//   失败路径 unlink 临时件不残留（修复旧实现先 ftruncate/writeFileSync 就地截断、中途失败即毁旧产物）。
//   换名前的两次 isSymlinkNow 复核（临时件打开前 + rename 前）承担软链拒写（gate output-atomic-open-nofollow）。
//   已知平台限制：isSymlinkNow 与 renameSync 之间为单线程残窗；若残窗内目标被换为软链，
//   Windows 端 MoveFileEx(REPLACE_EXISTING) 与 POSIX 端 rename(2) 均替换链接本身（指向其目标的真实
//   victim 不受触碰），与旧「不带 O_TRUNC 的 O_NOFOLLOW 就地打开」在原子打开瞬间由内核 ELOOP 拒开属同族防护。
//   退出语义：try 内任一异常向上传播；finally 仅在未换名（moved=false）时清理临时件、close 尽力而为。
// 路径当前是否为符号链接：仅 ENOENT（确实不存在）视为「否」；其它元数据错误（如 EACCES）fail-closed 上抛。
function isSymlinkNow(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch (e) {
    if (e && e.code === 'ENOENT') return false;
    throw e;
  }
}
// 保留同目录 temp+rename 事务；mode 从原目标 lstat 的 0o7777 位复制，临时文件完成写入后 best-effort chmod。
// POSIX O_NOFOLLOW 复核：仅在目标已存在时以 O_RDONLY|O_NOFOLLOW 打开/关闭（无 O_TRUNC，不改旧内容）；
//   ENOENT 表示创建新产物，继续；ELOOP/其它错误 fail-closed。win32 缺 O_NOFOLLOW 时跳过该额外打开，
//   仍依赖换名前 lstat+rename；这个 lstat→rename 残窗无法由缺失的平台旗标消除。rename 本身替换末组件，
//   不跟随被换入的最终软链，不触碰其 victim；注释不得再声称该平台有内核级拒跟随。
export function writeFileAtomicNoFollow(root, p, text) {
  const dir = path.dirname(p);
  const tmp = path.join(dir, '.' + path.basename(p) + '.' + process.pid + '.' + Date.now().toString(36) + '.' + randomUUID() + '.tmp');
  let tmpFd = null;
  let moved = false;
  let inheritedMode = null;
  try {
    assertProductDirWithinRoot(root, dir);
    // 捕获已解析父目录：换名前重核解析结果仍等于捕获值——父目录在临时件写入后被替换为
    //   外指链接时，rename 会按新路径落到仓库外。此为窗口缩小缓解而非内核级闭合。
    const realDirAtEntry = fs.realpathSync(dir);
    try {
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) {
        throw new Error('BUILD output-atomic-open-nofollow 拒绝：目标为既有符号链接（' + p + '），拒绝经链接换名');
      }
      inheritedMode = st.mode & 0o7777;
    } catch (e) {
      if (e && e.code !== 'ENOENT') throw e;
    }
    if (isSymlinkNow(p)) {
      throw new Error('BUILD output-atomic-open-nofollow 拒绝：目标为既有符号链接（' + p + '），拒绝经链接换名');
    }
    const NOFOLLOW = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
    // 探测加 O_NONBLOCK——FIFO 占据产物路径时 O_RDONLY 打开在无写端在场下永久阻塞
    //   （POSIX 语义），非阻塞打开对 FIFO 立即返回可读态/错误，杜绝挂死；win32 缺失时降级 0，
    //   对普通文件无副作用。assertSafeProductOutput 末段 isFile 判据已在先，此处闭合探测竞态窗。
    const NONBLOCK = typeof fs.constants.O_NONBLOCK === 'number' ? fs.constants.O_NONBLOCK : 0;
    if (NOFOLLOW && fs.existsSync(p)) {
      // 非截断只读探测：无 O_CREAT/O_TRUNC，仅取内核 ELOOP 拒跟随语义；ENOENT（探测窗口内目标消失）
      //   回退创建路径，其它码一律 fail-closed。
      try {
        const targetFd = fs.openSync(p, fs.constants.O_RDONLY | NOFOLLOW | NONBLOCK);
        if (!fs.fstatSync(targetFd).isFile()) {
          fs.closeSync(targetFd);
          throw new Error('BUILD output-atomic-open-nofollow 拒绝：产物路径存在但非普通文件（' + p + '），拒绝写盘');
        }
        fs.closeSync(targetFd);
      } catch (e) {
        if (e && e.code === 'ENOENT') { inheritedMode = null; /* 目标消失，走创建：不得继承已消失旧目标的 mode */ } else throw e;
      }
    }
    tmpFd = fs.openSync(tmp, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | NOFOLLOW, 0o666);
    const buf = Buffer.from(text, 'utf8');
    let off = 0;
    while (off < buf.length) {
      const n = fs.writeSync(tmpFd, buf, off, buf.length - off);
      if (n <= 0) throw new Error('BUILD output-atomic-open-nofollow 写入零进展（writeSync 返回 ' + n + '），拒绝死循环并以失败退出');
      off += n;
    }
    if (inheritedMode !== null) {
      try { fs.fchmodSync(tmpFd, inheritedMode); } catch { /* mode 继承尽力而为，不阻断安全换名 */ }
    }
    fs.fsyncSync(tmpFd);
    fs.closeSync(tmpFd);
    tmpFd = null;
    if (isSymlinkNow(p)) {
      throw new Error('BUILD output-atomic-open-nofollow 拒绝：换名前路径为符号链接（' + p + '），拒绝替换');
    }
    // 换名前父目录重核：收容复跑 + 解析结果必须仍等于入口捕获值，否则拒绝换名。
    assertProductDirWithinRoot(root, dir);
    if (fs.realpathSync(dir) !== realDirAtEntry) {
      throw new Error('BUILD output-atomic-open-nofollow 拒绝：输出父目录在写入窗口内解析漂移（' + dir + '），拒绝换名');
    }
    fs.renameSync(tmp, p);
    moved = true;
  } finally {
    if (tmpFd !== null) { try { fs.closeSync(tmpFd); } catch { /* 尽力 */ } }
    if (!moved) { try { fs.unlinkSync(tmp); } catch { /* 清理尽力而为：失败路径不得残留临时件 */ } }
  }
}

// 产物批量写盘入口（导出，供 selftest 以隔离根端到端驱动真实写链；CLI 与此函数共用同一入口，消除
//   helper 单测绿而写盘循环漏接守卫的接线空洞）：逐件 assertSafeProductOutput 逐段 lstat 预检 →
//   mkdirSync → assertProductDirWithinRoot realpath 收容 → writeFileAtomicNoFollow（同目录临时件完整写入 +
//   换名前复核 + renameSync 原子换名）。WROTE 输出行为逐字不变。
export function writeProducts(root, products) {
  for (const p of products) {
    const f = assertSafeProductOutput(root, p.path);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    assertProductDirWithinRoot(root, path.dirname(f));
    writeFileAtomicNoFollow(root, f, p.text);
    console.log('WROTE ' + p.path);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, '..');
  const checkOnly = process.argv.includes('--check');
  // stale 判定单一真相源 = checkFreshness（与 run.mjs 消费同一函数，杜绝 --check 绿而 run.mjs 红的双口径）；
  // 装载与构建整体经 cliLoadOutcome 翻译闸：坏配置归一为结构化 FAIL 行，不再裸栈击穿；
  // loadSpec 单次读盘，同一 {spec, profiles} 注入 checkFreshness 与构建路径（读盘去重，结果同源一致）。
  const outcome = cliLoadOutcome(root);
  if (outcome.specError !== null) {
    console.log('FAIL ' + outcome.specError);
    process.exit(1);
  }
  // 键名注记：payload = freshnessFailures 回调原样返回值（CLI 路径下为
  // { stale: 路径数组, spec, profiles, generatedMark, products } 载荷整体）；失败路径仅
  // specError 非 null（此时 payload=[]，不消费载荷键）。
  const { stale, products } = outcome.payload;
  if (checkOnly) {
    if (stale.length > 0) {
      console.log('STALE ' + stale.length + ' 件产物与 spec 不一致，运行 node checks/build-agents.mjs 重生成');
      for (const p of stale) console.log('STALE ' + p);
      process.exit(1);
    }
    console.log('BUILD-CHECK OK ' + products.length + ' 件产物与 spec 一致');
    process.exit(0);
  }
  writeProducts(root, products);
  // CLI 默认落盘路径：生成器以 canonical core 重写 MCP 风险拼接区（原子写，失败不改旧文件）。
  const coreSrc = safeReadRegularFile(root, 'checks/risk-tier-core.cjs');
  const mcpAbs = path.join(root, 'mcp', 'plan-governor.js');
  const mcpCurrent = safeReadRegularFile(root, 'mcp/plan-governor.js');
  if (coreSrc === null || mcpCurrent === null) throw new Error('build: generated-risk-block-missing-anchor');
  const next = buildRiskBlock(coreSrc, mcpCurrent, outcome.payload.governance);
  const text = normLf(mcpCurrent);
  const begin = text.indexOf(RISK_BLOCK_BEGIN);
  const end = text.indexOf(RISK_BLOCK_END, begin);
  if (begin < 0 || end < 0 || end <= begin) throw new Error('build: generated-risk-block-missing-anchor');
  // 仅在内容不同时写盘（字节级保持行尾风格：仓库现有文件为 LF）。
  if (next !== text.slice(begin, end + RISK_BLOCK_END.length)) {
    writeFileAtomicNoFollow(root, mcpAbs, text.slice(0, begin) + next + text.slice(end + RISK_BLOCK_END.length));
  }
  // 骨架拼接区重写（与 buildSkeletonBlock/checkSkeletonBlockFreshness 同源；仅内容不同时写盘）。
  const skelSrc = safeReadRegularFile(root, 'checks/artifact-skeletons.cjs');
  const mcpAfterRisk = safeReadRegularFile(root, 'mcp/plan-governor.js');
  if (skelSrc === null || mcpAfterRisk === null) throw new Error('build: generated-skeleton-block-missing-anchor');
  {
    const nextSkel = buildSkeletonBlock(skelSrc, mcpAfterRisk);
    const text2 = normLf(mcpAfterRisk);
    const sb = text2.indexOf(SKELETON_BLOCK_BEGIN);
    const se = text2.indexOf(SKELETON_BLOCK_END, sb);
    if (sb < 0 || se < 0 || se <= sb) throw new Error('build: generated-skeleton-block-missing-anchor');
    if (nextSkel !== text2.slice(sb, se + SKELETON_BLOCK_END.length)) {
      writeFileAtomicNoFollow(root, mcpAbs, text2.slice(0, sb) + nextSkel + text2.slice(se + SKELETON_BLOCK_END.length));
      console.log('WROTE mcp/plan-governor.js (skeleton-block)');
    }
  }
  // 重型 AST 模块落盘（AST 分层）：与 checkAstModuleFreshness 同源生成，仅内容不同时写盘。
  const astParseSrc = safeReadRegularFile(root, 'checks/markdown-ir-adapter.cjs');
  const astVendorSrc = safeReadRegularFile(root, 'checks/vendor/commonmark-0.31.2.cjs');
  if (astParseSrc !== null && astVendorSrc !== null) {
    const nextAst = buildAstModule(astParseSrc, astVendorSrc);
    const astCurrent = safeReadRegularFile(root, 'mcp/plan-governor-ast.cjs');
    if (astCurrent === null || normLf(astCurrent) !== normLf(nextAst)) {
      writeFileAtomicNoFollow(root, path.join(root, 'mcp', 'plan-governor-ast.cjs'), nextAst);
      console.log('WROTE mcp/plan-governor-ast.cjs');
    }
  }
  console.log('BUILD OK ' + products.length + ' 件产物已生成');
}
