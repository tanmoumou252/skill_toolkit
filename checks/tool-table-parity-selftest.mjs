// tool-table-parity-selftest.mjs — tool-table-parity 纯函数夹具（零依赖）。
// 断言名与 tool-table-parity 台账登记同源；期望值由对账契约推导，不抄当前 server 工具集。
import { parseAgentToolSurface, parseAgentToolSurfaceByRole, checkParity, buildSurfaces, loadParity, extractToolsList } from './tool-table-parity.mjs';

let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}

// clean：server 注册三工具，两平台 surface 全含，retired 集在场且 server 仍注册 → 零违规。
const serverTools = ['exec_guarded_command', 'exec_sandboxed_command', 'copy_into_sandbox', 'verify_commit_closure'];
const clean = checkParity({
  serverTools,
  kilocodeSurface: parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-main_exec_sandboxed_command: deny\n  plan-governor-main_copy_into_sandbox: deny\n  plan-governor-main_verify_commit_closure: deny'),
  zcodeSurface: parseAgentToolSurface('tools: [mcp__plan-governor-main__exec_guarded_command, mcp__plan-governor-main__exec_sandboxed_command, mcp__plan-governor-main__copy_into_sandbox, mcp__plan-governor-main__verify_commit_closure]', 'zcode'),
  retired: ['exec_sandboxed_command', 'copy_into_sandbox'],
});
check('tool-parity-clean-zero-violations', clean.violations.length === 0, JSON.stringify(clean.violations));

// 缺 kilocode key：Kilo surface 缺 verify_commit_closure → tool-parity-kilocode-missing。
const missKilo = checkParity({
  serverTools,
  kilocodeSurface: parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-main_exec_sandboxed_command: deny\n  plan-governor-main_copy_into_sandbox: deny'),
  zcodeSurface: parseAgentToolSurface('tools: [mcp__plan-governor-main__exec_guarded_command, mcp__plan-governor-main__exec_sandboxed_command, mcp__plan-governor-main__copy_into_sandbox, mcp__plan-governor-main__verify_commit_closure]', 'zcode'),
  retired: ['exec_sandboxed_command', 'copy_into_sandbox'],
});
check('tool-parity-missing-kilocode-key', missKilo.violations.some((v) => v.id === 'tool-parity-kilocode-missing' && v.tool === 'verify_commit_closure'), JSON.stringify(missKilo.violations));

// 缺 zcode mount：ZCode tools: 缺 verify_commit_closure → tool-parity-zcode-missing。
const missZcode = checkParity({
  serverTools,
  kilocodeSurface: parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-main_exec_sandboxed_command: deny\n  plan-governor-main_copy_into_sandbox: deny\n  plan-governor-main_verify_commit_closure: deny'),
  zcodeSurface: parseAgentToolSurface('tools: [mcp__plan-governor-main__exec_guarded_command, mcp__plan-governor-main__exec_sandboxed_command, mcp__plan-governor-main__copy_into_sandbox]', 'zcode'),
  retired: ['exec_sandboxed_command', 'copy_into_sandbox'],
});
check('tool-parity-missing-zcode-mount', missZcode.violations.some((v) => v.id === 'tool-parity-zcode-missing' && v.tool === 'verify_commit_closure'), JSON.stringify(missZcode.violations));

// retired-set drift：retired 含 server 已不注册的工具 → tool-parity-retired-drift。
const drift = checkParity({
  serverTools: ['exec_guarded_command', 'verify_commit_closure'],
  kilocodeSurface: parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-main_verify_commit_closure: deny'),
  zcodeSurface: parseAgentToolSurface('tools: [mcp__plan-governor-main__exec_guarded_command, mcp__plan-governor-main__verify_commit_closure]', 'zcode'),
  retired: ['ghost_tool'],
});
check('tool-parity-retired-set-drift', drift.violations.some((v) => v.id === 'tool-parity-retired-drift' && v.tool === 'ghost_tool'), JSON.stringify(drift.violations));

// 探针工具 debug_identity_echo 与 retired 工具不参与 missing 判定（不该触发域）。
const probeExempt = checkParity({
  serverTools: ['exec_guarded_command', 'debug_identity_echo', 'exec_sandboxed_command'],
  kilocodeSurface: parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny'),
  zcodeSurface: parseAgentToolSurface('tools: [mcp__plan-governor-main__exec_guarded_command]', 'zcode'),
  retired: ['exec_sandboxed_command'],
});
check('tool-parity-probe-and-retired-exempt', probeExempt.violations.length === 0, JSON.stringify(probeExempt.violations));

// 跨方言 token 不得污染对方面。Kilo frontmatter 中提及 mcp__plan-governor-main__foo
//   不应让 Kilo 面误认为已声明 foo（旧双正则全文匹配会误计数）。
const crossDialect = parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny\n  # note: mcp__plan-governor-main__ghost_tool appears in prose\n', 'kilocode');
check('tool-parity-no-cross-dialect-pollution', crossDialect.has('exec_guarded_command') && !crossDialect.has('ghost_tool'), JSON.stringify([...crossDialect]));

// 生产 checkParity 走 surfaces 分支（loadParity:82），旧负向夹具走 kilocodeSurface/zcodeSurface 分支；
//   补 surfaces 分支双向负向夹具，守护未来误删单面检查导致假阴性。
const surfKiloFull = parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-main_exec_sandboxed_command: deny\n  plan-governor-main_copy_into_sandbox: deny\n  plan-governor-main_verify_commit_closure: deny', 'kilocode');
const surfZcodeFull = parseAgentToolSurface('tools: [mcp__plan-governor-main__exec_guarded_command, mcp__plan-governor-main__exec_sandboxed_command, mcp__plan-governor-main__copy_into_sandbox, mcp__plan-governor-main__verify_commit_closure]', 'zcode');
const surfMissKilo = checkParity({
  serverTools,
  surfaces: { kilocode: new Set([...surfKiloFull].filter((t) => t !== 'verify_commit_closure')), zcode: surfZcodeFull },
  retired: ['exec_sandboxed_command', 'copy_into_sandbox'],
});
check('tool-parity-surfaces-branch-missing-kilocode', surfMissKilo.violations.some((v) => v.id === 'tool-parity-kilocode-missing' && v.tool === 'verify_commit_closure'), JSON.stringify(surfMissKilo.violations));
const surfMissZcode = checkParity({
  serverTools,
  surfaces: { kilocode: surfKiloFull, zcode: new Set([...surfZcodeFull].filter((t) => t !== 'verify_commit_closure')) },
  retired: ['exec_sandboxed_command', 'copy_into_sandbox'],
});
check('tool-parity-surfaces-branch-missing-zcode', surfMissZcode.violations.some((v) => v.id === 'tool-parity-zcode-missing' && v.tool === 'verify_commit_closure'), JSON.stringify(surfMissZcode.violations));

// 生产级夹具：buildSurfaces 按来源方言隔离，Kilo prose 中的 ZCode token 不得进入 zcode 面，
//   ZCode tools 中的 Kilo 方言 token 不得进入 kilocode 面；main/sub 仍在同一平台面集合内合并，
//   按角色键数由 checks/selftest.mjs 另断言（旧注释「main/sub 不再被强制合并」与实现不符）。
const built = buildSurfaces(
  { files: [{ frontmatter: 'permission:\n  plan-governor-main_exec_guarded_command: deny\n  # prose: mcp__plan-governor-main__ghost_tool' }] },
  { files: [{ tools: 'tools: [mcp__plan-governor-subagent__ledger_scan, plan-governor-main_fake_kilo: deny]' }] },
);
check('tool-parity-build-surfaces-source-isolated',
  built.kilocode.has('exec_guarded_command') && !built.kilocode.has('ghost_tool') && !built.kilocode.has('fake_kilo')
  && built.zcode.has('ledger_scan') && !built.zcode.has('ghost_tool') && !built.zcode.has('fake_kilo'),
  JSON.stringify({ kilo: [...built.kilocode], zcode: [...built.zcode] }));

// Kilo 方言仅取 permission 对象键——description 中的同名伪键不得入面。
const ttp = parseAgentToolSurface('description: "use plan-governor-main_fake: here"\npermission:\n  plan-governor-main_exec_guarded_command: deny\n', 'kilocode');
check('tool-parity-kilocode-permission-only', ttp.has('exec_guarded_command') && !ttp.has('fake'), JSON.stringify([...ttp]));

// Kilo 方言缺 permission 块必须 fail-loud（全文回退通道已移除；伪键不得经无块文本混入对账面）。
const noPermissionThrew = (() => {
  try { parseAgentToolSurface('plan-governor-main_ghost_tool: deny', 'kilocode'); return false; }
  catch (e) { return String(e && e.message || e).includes('tool-parity-kilocode-no-permission-block'); }
})();
check('tool-parity-kilocode-no-permission-fail-loud', noPermissionThrew);

// 红夹具：两方言解析前剔除整行 YAML 注释——注释内伪声明/伪键不得计入能力面
//（缺声明检测可被伪键「满足」＝假阴性；反向检测可被伪声明误报＝假阳性）。行尾注释口径不处理（YAML 行尾 # 语义依赖上下文，本项行级最小口径）。
{
  const kiloComment = parseAgentToolSurfaceByRole('permission:\n  plan-governor-main_exec_guarded_command: deny\n  # plan-governor-main_ghost_tool: allow\n  #plan-governor-subagent_phantom2: deny\n', 'kilocode');
  check('tool-parity-comment-pseudo-key-ignored-kilo', kiloComment.main.has('exec_guarded_command') && !kiloComment.main.has('ghost_tool') && !kiloComment.subagent.has('phantom2'), JSON.stringify({ main: [...kiloComment.main], subagent: [...kiloComment.subagent] }));
  const zcodeComment = parseAgentToolSurfaceByRole('tools:\n  - mcp__plan-governor-main__exec_guarded_command\n  # mcp__plan-governor-main__phantom_tool\n', 'zcode');
  check('tool-parity-comment-pseudo-mount-ignored-zcode', zcodeComment.main.has('exec_guarded_command') && !zcodeComment.main.has('phantom_tool'), JSON.stringify([...zcodeComment.main]));
  // 对照护栏：正常声明与空数组语义（tools: [] 行非注释）零变化。
  const cleanFacets = parseAgentToolSurfaceByRole('tools:\n  - mcp__plan-governor-main__lease_acquire\n', 'zcode');
  check('tool-parity-comment-strip-keeps-declarations', cleanFacets.main.has('lease_acquire'), JSON.stringify([...cleanFacets.main]));
  // 行尾注释中的权限键不得计入（键须行首锚定；整行注释剔除口径保留）。
  const trailing = parseAgentToolSurfaceByRole('permission:\n  plan-governor-main_exec_guarded_command: deny # plan-governor-main_write_scoped_file: deny\n', 'kilocode');
  check('tool-parity-trailing-comment-key-ignored', trailing.main.has('exec_guarded_command') && !trailing.main.has('write_scoped_file'), JSON.stringify([...trailing.main]));
}

// ZCode 声明区作用域：行尾注释与块外散文 token 不计入挂载面（只计 tools: 声明区内的实际元素）；
// 无 tools: 键（历史裸清单/散文）→ 空面：「只将 YAML tools 序列中的实际元素计入」，无关文本永不改变集合。
{
  const scoped = parseAgentToolSurfaceByRole('tools:\n  - mcp__plan-governor-main__exec_guarded_command  # 行尾注释 mcp__plan-governor-main__trailing_ghost\nprose: uses mcp__plan-governor-main__prose_ghost\n', 'zcode');
  check('tool-parity-zcode-scoped-comment-prose-excluded', scoped.main.has('exec_guarded_command') && !scoped.main.has('trailing_ghost') && !scoped.main.has('prose_ghost'), JSON.stringify([...scoped.main]));
  const legacy = parseAgentToolSurfaceByRole('mcp__plan-governor-main__lease_acquire, mcp__plan-governor-main__ledger_scan', 'zcode');
  check('tool-parity-zcode-bare-list-not-counted', legacy.main.size === 0 && legacy.subagent.size === 0, JSON.stringify({ main: [...legacy.main], sub: [...legacy.subagent] }));
}

// serverTools 提取绑定注册表形态：行首 name: 字段行才是注册事实；注释掉的注册名
// （// 与 /* */ 前缀）不得计入（否则注释可掩盖平台残留声明或制造幻影注册）。
check('tool-parity-extract-ignores-commented-names', (() => {
  const src = [
    'tools: [',
    '  {',
    "    name: 'real_tool',",
    '  },',
    "  // name: 'ghost_tool',",
    "  /* name: 'block_ghost' */",
    ']',
  ].join('\n');
  const names = extractToolsList(src);
  return names.includes('real_tool') && !names.includes('ghost_tool') && !names.includes('block_ghost');
})());

// 反向检测：面声明 server 未注册的工具 → tool-parity-kilocode-unknown / tool-parity-zcode-unknown。
const reverseKilo = checkParity({
  serverTools: ['exec_guarded_command'],
  kilocodeSurface: new Set(['exec_guarded_command', 'ghost_tool']),
  zcodeSurface: new Set(['exec_guarded_command']),
});
check('tool-parity-reverse-kilocode-unknown', reverseKilo.violations.some((v) => v.id === 'tool-parity-kilocode-unknown' && v.tool === 'ghost_tool'), JSON.stringify(reverseKilo.violations));
const reverseZcode = checkParity({
  serverTools: ['exec_guarded_command'],
  kilocodeSurface: new Set(['exec_guarded_command']),
  zcodeSurface: new Set(['exec_guarded_command', 'phantom_tool']),
});
check('tool-parity-reverse-zcode-unknown', reverseZcode.violations.some((v) => v.id === 'tool-parity-zcode-unknown' && v.tool === 'phantom_tool'), JSON.stringify(reverseZcode.violations));
// 反向 retired 豁免（反例，出生即绿）：面声明 retired 且 server 已不注册的工具不判 unknown。
const reverseRetiredExempt = checkParity({
  serverTools: ['exec_guarded_command'],
  kilocodeSurface: new Set(['exec_guarded_command', 'exec_sandboxed_command']),
  zcodeSurface: new Set(['exec_guarded_command']),
  retired: ['exec_sandboxed_command'],
});
check('tool-parity-reverse-retired-exempt', !reverseRetiredExempt.violations.some((v) => v.id === 'tool-parity-kilocode-unknown') && !reverseRetiredExempt.violations.some((v) => v.id === 'tool-parity-zcode-unknown'), JSON.stringify(reverseRetiredExempt.violations));

// 负向扩面（反例，出生即绿）：surfaces 分支缺声明按多工具逐条反例（此前仅 verify_commit_closure 一例）。
const surfMissExecKilo = checkParity({
  serverTools,
  surfaces: { kilocode: new Set([...surfKiloFull].filter((t) => t !== 'exec_guarded_command')), zcode: surfZcodeFull },
  retired: ['exec_sandboxed_command', 'copy_into_sandbox'],
});
check('tool-parity-surfaces-branch-missing-exec-guarded-kilocode', surfMissExecKilo.violations.some((v) => v.id === 'tool-parity-kilocode-missing' && v.tool === 'exec_guarded_command'), JSON.stringify(surfMissExecKilo.violations));
const surfMissAppendZcode = checkParity({
  serverTools: [...serverTools, 'append_scoped_file'],
  surfaces: { kilocode: surfKiloFull, zcode: new Set([...surfZcodeFull].filter((t) => t !== 'append_scoped_file')) },
  retired: ['exec_sandboxed_command', 'copy_into_sandbox'],
});
check('tool-parity-surfaces-branch-missing-append-zcode', surfMissAppendZcode.violations.some((v) => v.id === 'tool-parity-zcode-missing' && v.tool === 'append_scoped_file'), JSON.stringify(surfMissAppendZcode.violations));

// 分面：buildSurfaces 增量返回按角色分面集合；合并面＝两分面并集（单源等价）。
const facetBuilt = buildSurfaces(
  { files: [{ frontmatter: 'permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-main_write_scoped_file: deny\n  plan-governor-subagent_exec_guarded_command: ask\n  plan-governor-subagent_write_scoped_file: ask' }] },
  { files: [{ tools: 'tools: [mcp__plan-governor-main__exec_guarded_command, mcp__plan-governor-subagent__exec_guarded_command]' }] },
);
const kiloFacets = (facetBuilt.facets && facetBuilt.facets.kilocode) || { main: new Set(), subagent: new Set() };
const zcodeFacets = (facetBuilt.facets && facetBuilt.facets.zcode) || { main: new Set(), subagent: new Set() };
check('tool-parity-build-surfaces-role-facets',
  kiloFacets.main.size === 2 && kiloFacets.subagent.size === 2
  && zcodeFacets.main.size === 1 && zcodeFacets.subagent.size === 1
  && [...facetBuilt.kilocode].every((t) => kiloFacets.main.has(t) || kiloFacets.subagent.has(t))
  && [...facetBuilt.zcode].every((t) => zcodeFacets.main.has(t) || zcodeFacets.subagent.has(t)),
  JSON.stringify({ kiloMain: [...kiloFacets.main], zcodeMain: [...zcodeFacets.main] }));

// 守卫：parseAgentToolSurface ≡ parseAgentToolSurfaceByRole 两分面并集（委托单源等价）。
const roleUnion = parseAgentToolSurfaceByRole('permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-subagent_ledger_scan: ask', 'kilocode');
check('tool-parity-role-parse-union-equivalence',
  roleUnion.main.has('exec_guarded_command') && roleUnion.subagent.has('ledger_scan')
  && parseAgentToolSurface('permission:\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-subagent_ledger_scan: ask', 'kilocode').size === 2,
  JSON.stringify({ main: [...roleUnion.main], sub: [...roleUnion.subagent] }));

// 角色键数单源化：真实四端 manifest 分面键数由 buildSurfaces 推导（与 selftest 的模板
//   文本十/八断言并行双岗；任一漂移即红，迫使有意同步更新期望值并登记理由）。
//   zcode 两份 Reviewer 的写工具由 main 实例改绑 subagent 实例（write/edit/append），
//   subagent 分面由 1（仅 exec_guarded_command）增至 4，main 分面维持 10——服务端复审面闸收窄，
//   期望值由 manifest 新契约推导，非抄录实现输出。
//   zcode 两份 Reviewer 的 lease_acquire/lease_release 由 main 实例改绑 subagent 实例
//   （对齐 kilocode deny-main/allow-subagent 与 codebuddy 仅连 subagent 模式），subagent 分面
//   由 4 增至 6，main 分面维持 10——期望值由 manifest 新契约推导。
//   zcode 两份 Reviewer 的 ledger_scan/verify_commit_closure 由 main 实例改绑 subagent 实例
//   （复审面工具全量归 subagent 实例；实证 mcp/tests/plan-governor-regress.mjs verify-commit-
//   closure-listed-subagent），subagent 分面由 6 增至 8，main 分面维持 10——由 manifest 新契约推导。
//   validate_report_contract 只读工具两实例均可调（W5；spec 三 manifest
//   声明面各增 main+subagent 两键）；derive_risk_tier 风险档位推导只读工具两实例均可调
//   （RISK_BASIS 安装态机器消费入口；spec 三 manifest 声明面各增 main+subagent 两键），
//   main 分面由 11 增至 12、subagent 分面由 9 增至 10——由 manifest 新契约推导。
//   validate_report_semantics 报告值语义裁决只读工具两实例均可调（W6；spec 三 manifest
//   声明面各增 main+subagent 两键），main 分面由 12 增至 13、subagent 分面由 10 增至 11——
//   由 manifest 新契约推导。
const realSurfaces = loadParity();
const realFacets = realSurfaces.surfaces && realSurfaces.surfaces.facets;
check('tool-parity-role-facets-real-manifest',
  !!realFacets && realFacets.kilocode.main.size === 13 && realFacets.kilocode.subagent.size === 11
  && realFacets.zcode.main.size === 13 && realFacets.zcode.subagent.size === 11
  && realFacets.openchamber.main.size === 13 && realFacets.openchamber.subagent.size === 11,
  JSON.stringify({
    kiloMain: realFacets ? realFacets.kilocode.main.size : -1,
    kiloSub: realFacets ? realFacets.kilocode.subagent.size : -1,
    zcodeMain: realFacets ? realFacets.zcode.main.size : -1,
    zcodeSub: realFacets ? realFacets.zcode.subagent.size : -1,
    openchamberMain: realFacets ? realFacets.openchamber.main.size : -1,
    openchamberSub: realFacets ? realFacets.openchamber.subagent.size : -1,
  }));

// —— 新夹具（期望值由行为契约推导，不抄录实现；红五项＋出生绿守卫两项） ——

// ① 区域限定提取：注册数组外的行首 name: 幻影（真实行直行首形态）、区域外散文与区域内模板幽灵均不计入
{
  const src = [
    "const OTHER = {",
    "  name: 'outside_ghost',",
    "};",
    "const PROSE = 'inline name: \\'prose_ghost\\'';",
    "if (method === 'tools/list') {",
    '  send({',
    '    result: {',
    '      tools: [',
    '        {',
    "          name: 'real_tool',",
    '          description: `multi',
    "name: 'template_ghost'",
    '`;',
    '        },',
    '      ],',
    '    },',
    '  });',
    '}',
  ].join('\n');
  let names = null;
  let err = null;
  try { names = extractToolsList(src); } catch (e) { err = e; }
  check('tool-parity-extract-region-scoped-ghosts-excluded',
    !err && names.includes('real_tool') && !names.includes('outside_ghost') && !names.includes('prose_ghost') && !names.includes('template_ghost'),
    JSON.stringify({ names, err: err && String(err.message) }));
}

// ② 无注册数组 fail-loud：全文无 tools: [ 时拒绝提取（旧行为＝静默返回空集/幻影）
{
  let threw = null;
  try { extractToolsList("const X = 1;\n// name: 'ghost_from_comment'\n"); } catch (e) { threw = e; }
  check('tool-parity-extract-no-registry-fails-loud',
    !!threw && /tool-parity-registry-missing/.test(String(threw && threw.message)), String(threw && threw.message));
}

// ③ ZCode 无声明键空面：散文输入（无 tools: 键）不产生任何挂载面——无关文本永不改变集合（旧行为＝全文静默计入）
{
  const surf = parseAgentToolSurfaceByRole('prose uses mcp__plan-governor-main__ghost_tool in description text', 'zcode');
  check('tool-parity-zcode-bare-prose-not-counted', surf.main.size === 0 && surf.subagent.size === 0, JSON.stringify({ main: [...surf.main], sub: [...surf.subagent] }));
}

// ④ 真实注册面稳定守卫（出生绿）：loadParity 对真实 plan-governor.js 的提取含稳定核心工具
{
  const real = loadParity();
  check('tool-parity-extract-real-registry-stable',
    real.serverTools.includes('exec_guarded_command') && real.serverTools.includes('verify_commit_closure')
    && real.serverTools.includes('debug_identity_echo') && real.serverTools.length >= 10,
    JSON.stringify(real.serverTools));
}

// ⑤ 多锚歧义拒绝猜测（红）：>1 个 tools: [ 锚即 fail-loud（旧行为＝无锚概念全文提取）
{
  let threw = null;
  try { extractToolsList('tools: [\n  { name: \'a\', },\n]\ntools: [\n  { name: \'b\', },\n]'); } catch (e) { threw = e; }
  check('tool-parity-extract-ambiguous-anchor-fails-loud',
    !!threw && /tool-parity-registry-anchor-ambiguous/.test(String(threw && threw.message)), String(threw && threw.message));
}

// ⑥ 行内数组行尾注释专夹具（出生绿守卫）：行尾注释幽灵不入面（stripTrailing 既有行为钉死）
{
  const scoped = parseAgentToolSurfaceByRole('tools: [mcp__plan-governor-main__exec_guarded_command, mcp__plan-governor-main__ledger_scan]  # mcp__plan-governor-main__trailing_ghost\n', 'zcode');
  check('tool-parity-zcode-inline-trailing-comment-excluded', scoped.main.has('exec_guarded_command') && scoped.main.has('ledger_scan') && !scoped.main.has('trailing_ghost'), JSON.stringify([...scoped.main]));
}

check('tool-parity-zcode-name-with-dash-not-truncated', (() => {
  const facets = parseAgentToolSurfaceByRole('tools: [mcp__plan-governor-subagent__write-v2]', 'zcode');
  return facets.subagent.has('write-v2') && !facets.subagent.has('write');
})(), 'C2.10c: dash-bearing tool name must enter facet whole, not truncated at dash');

// —— 红夹具：候选 token 提取必须锚定元素起始边界，越界借子串命中的畸形元素整体 fail-loud ——
//   旧实现 /mcp__plan-governor-(main|subagent)__([^\s,\]#'"]+)/g 无左边界：
//   `bad_mcp__…write_scoped_file` 从子串 mcp__ 起匹配、合法名静默入面；`see mcp__…` 说明文字前缀同样误计。
const zcodeThrowsMalformed = (text) => {
  try { parseAgentToolSurfaceByRole(text, 'zcode'); return null; }
  catch (e) { return String(e && e.message || e); }
};
// (a) 前缀污染：bad_ 粘连前缀使 mcp__ 不再是元素起点 → 该元素畸形，必须抛而非取合法前缀入面。
check('tool-parity-zcode-prefix-pollution-fail-loud', (() => {
  const err = zcodeThrowsMalformed('tools: [bad_mcp__plan-governor-main__write_scoped_file]');
  return !!err && err.includes('tool-parity-zcode-malformed-token');
})(), 'E5(a): bad_mcp__… 前缀污染元素必须 fail-loud，不得静默计入 write_scoped_file');
// (b) 说明文字前缀：`see mcp__…` 与合法 token 同处一个 plain scalar 元素 → 按畸形诊断 fail-loud
//   （契约允许口径二选一：不误计 或 畸形诊断；元素级语义下整元素非法即拒）。
check('tool-parity-zcode-prose-prefix-in-element-fail-loud', (() => {
  const err = zcodeThrowsMalformed('tools: [see mcp__plan-governor-main__write_scoped_file]');
  return !!err && err.includes('tool-parity-zcode-malformed-token');
})(), 'E5(b): 元素内说明文字前缀必须按畸形诊断，不得借子串入面');
// (c) 尾随非法字符：`write-` 尾部悬空 `-` → 畸形（既有诊断保持）。
check('tool-parity-zcode-trailing-dash-fail-loud', (() => {
  const err = zcodeThrowsMalformed('tools: [mcp__plan-governor-main__write-]');
  return !!err && err.includes('tool-parity-zcode-malformed-token');
})(), 'E5(c): 尾随非法字符元素必须 fail-loud');
// (d) 回归对照：合法多段名 write-v2、行内数组混排非 mcp 元素、块序列均照常通过。
check('tool-parity-zcode-legal-forms-still-parse', (() => {
  const dash = parseAgentToolSurfaceByRole('tools: [mcp__plan-governor-subagent__write-v2]', 'zcode');
  const flowMixed = parseAgentToolSurfaceByRole('tools: [Read, Grep, mcp__plan-governor-main__exec_guarded_command, TodoWrite]', 'zcode');
  const blockSeq = parseAgentToolSurfaceByRole('tools:\n  - mcp__plan-governor-main__ledger_scan\n  - mcp__plan-governor-subagent__append_scoped_file\n', 'zcode');
  return dash.subagent.has('write-v2') && !dash.subagent.has('write')
    && flowMixed.main.has('exec_guarded_command') && flowMixed.main.size === 1
    && blockSeq.main.has('ledger_scan') && blockSeq.subagent.has('append_scoped_file');
})(), 'E5(d): 合法多段名/行内数组/块序列回归对照必须照常入面');

// 锚探测在注释/字符串掩码域进行——注释/字符串内 `tools: [` 字面量
//   不得制造假锚（旧全文 matchAll 会计入诱饵锚 → 假 ambiguous 拒判或错误区域提取）。
{
  const bc10aSrc = [
    '// tools: [decoy_registry_anchor]',
    "const note = 'tools: [string decoy]';",
    'const def = {',
    '  tools: [',
    '    {',
    "      name: 'exec_guarded_command',",
    '    },',
    '    {',
    "      name: 'ledger_scan',",
    '    },',
    '  ],',
    '};',
  ].join('\n');
  let bc10aNames = null;
  let bc10aThrew = '';
  try { bc10aNames = extractToolsList(bc10aSrc); } catch (e) { bc10aThrew = String(e && e.message || e); }
  check('tool-parity-extract-comment-string-anchor-masked',
    bc10aThrew === '' && Array.isArray(bc10aNames) && bc10aNames.includes('exec_guarded_command') && bc10aNames.includes('ledger_scan'),
    'C2.10a: ' + JSON.stringify({ threw: bc10aThrew, names: bc10aNames }));
}

// permission 块内整行注释不得提前终结块（顶格 # 行后接工具键，
//   旧实现 /^\S/ 判顶格新键 → 块截断 → 真实声明漏面＝假阴性）。
check('tool-parity-permission-block-comment-not-terminating', (() => {
  const facets = parseAgentToolSurfaceByRole('permission:\n# 顶格注释行\n  plan-governor-main_exec_guarded_command: deny\n  plan-governor-main_ledger_scan: deny\n', 'kilocode');
  return facets.main.has('exec_guarded_command') && facets.main.has('ledger_scan');
})(), 'C2.10b: top-level comment inside permission block must not break the block');

// 红夹具：kilo 面仅认 permission 直接子键层级——同一键直接层级计入、bash 嵌套映射层级排除。
{
  const directKey = parseAgentToolSurfaceByRole('permission:\n  plan-governor-main_exec_guarded_command: deny\n', 'kilocode');
  const bashNestedSameKey = parseAgentToolSurfaceByRole('permission:\n  bash:\n    plan-governor-main_exec_guarded_command: deny\n', 'kilocode');
  check('tool-parity-kilocode-permission-direct-child-level-only',
    directKey.main.has('exec_guarded_command') && !bashNestedSameKey.main.has('exec_guarded_command') && bashNestedSameKey.main.size === 0,
    JSON.stringify({ direct: [...directKey.main], bashNested: [...bashNestedSameKey.main] }));
}

// 红夹具：name 提取支持双引号/连字符/属性换行位置；顶层对象元素数与提取名数不齐时抛装载错误。
{
  const src = [
    'tools: [',
    '  { name: "double_tool", },',
    "  { name : 'hyphen-tool', },",
    '  {',
    "    description: 'x',",
    '    name:',
    "      'multiline_tool',",
    '  },',
    ']',
  ].join('\n');
  let names = null;
  let err = null;
  try { names = extractToolsList(src); } catch (e) { err = e; }
  check('tool-parity-extract-relaxed-name-forms',
    !err && Array.isArray(names) && names.length === 3
    && names.includes('double_tool') && names.includes('hyphen-tool') && names.includes('multiline_tool'),
    JSON.stringify({ names, err: err && String(err.message) }));
}
{
  const src = [
    'tools: [',
    "  { name: 'known_tool', },",
    "  { description: 'unrecognized descriptor without name' },",
    ']',
  ].join('\n');
  let threw = null;
  try { extractToolsList(src); } catch (e) { threw = e; }
  check('tool-parity-extract-unrecognized-descriptor-fails-loud',
    !!threw && /tool-parity-registry/.test(String(threw && threw.message)), String(threw && threw.message));
}

// 注册名逐元素解析：元素内字符串正文、数组展开、嵌套 name 均不得影响注册集。
// 期望来自注册契约：只有元素自身静态 name 字段是注册事实，其余形态必须拒绝或忽略。
{
  const ghostInDescription = [
    'tools: [',
    '  {',
    "    description: \"name: 'ghost' in text\",",
    "    name: 'real_tool',",
    '  },',
    ']',
  ].join('\n');
  let names = null;
  let err = null;
  try { names = extractToolsList(ghostInDescription); } catch (e) { err = e; }
  check('tool-parity-extract-name-in-description-ignored',
    !err && Array.isArray(names) && names.length === 1 && names.includes('real_tool') && !names.includes('ghost'),
    JSON.stringify({ names, err: err && String(err.message || err) }));

  const spreadSrc = [
    'tools: [',
    '  ...registryTools,',
    "  { name: 'real_tool' },",
    ']',
  ].join('\n');
  let spreadErr = null;
  try { extractToolsList(spreadSrc); } catch (e) { spreadErr = e; }
  check('tool-parity-extract-spread-element-fails-loud',
    !!spreadErr && /tool-parity-registry/.test(String(spreadErr.message)),
    String(spreadErr && spreadErr.message));

  const nestedSrc = [
    'tools: [',
    '  {',
    "    name: 'real_tool',",
    '    metadata: {',
    "      name: 'nested_ghost',",
    '    },',
    '  },',
    ']',
  ].join('\n');
  let nestedNames = null;
  let nestedErr = null;
  try { nestedNames = extractToolsList(nestedSrc); } catch (e) { nestedErr = e; }
  check('tool-parity-extract-nested-name-not-counted',
    !nestedErr && Array.isArray(nestedNames) && nestedNames.length === 1
    && nestedNames.includes('real_tool') && !nestedNames.includes('nested_ghost'),
    JSON.stringify({ names: nestedNames, err: nestedErr && String(nestedErr.message || nestedErr) }));

  const computedSrc = [
    'tools: [',
    '  {',
    '    ["name"]: \'computed_tool\',',
    '  },',
    ']',
  ].join('\n');
  let computedErr = null;
  try { extractToolsList(computedSrc); } catch (e) { computedErr = e; }
  check('tool-parity-extract-computed-name-key-fails-loud',
    !!computedErr && /tool-parity-registry/.test(String(computedErr.message)),
    String(computedErr && computedErr.message));
}

// 控制头括号后的正则必须被识别，不能把字符类中的 /* 当块注释吞掉真实注册锚。
{
  const controlHeadRegex = [
    'if (x) /[/*]+/.test(s)',
    'const registry = {',
    '  tools: [',
    "    { name: 'real_tool' },",
    '  ],',
    '};',
  ].join('\n');
  let names = null;
  let err = null;
  try { names = extractToolsList(controlHeadRegex); } catch (e) { err = e; }
  check('tool-parity-extract-control-head-regex-not-block-comment',
    !err && Array.isArray(names) && names.length === 1 && names.includes('real_tool'),
    JSON.stringify({ names, err: err && String(err.message || err) }));

  const divisionSrc = [
    'const q = a / b;',
    'const registry = {',
    '  tools: [',
    "    { name: 'real_tool' },",
    '  ],',
    '};',
  ].join('\n');
  let divNames = null;
  let divErr = null;
  try { divNames = extractToolsList(divisionSrc); } catch (e) { divErr = e; }
  check('tool-parity-extract-division-not-regex',
    !divErr && Array.isArray(divNames) && divNames.length === 1 && divNames.includes('real_tool'),
    JSON.stringify({ names: divNames, err: divErr && String(divErr.message || divErr) }));
}

// （红夹具）：锚探测须按 JS 词法边界排除多行模板正文与正则字面量中的 `tools: [` 诱饵。
//   期望值由契约推导：真实注册锚唯一（registry.tools），区域内 name 只有 real_tool；
//   模板/正则诱饵若被计为锚 → 假 ambiguous 抛错（不可接受），若被当区域提取 → ghost 名入集（不可接受）。
{
  const e6src = [
    'const PROSE = `示例文本',
    "tools: [ { name: 'template_ghost' } ]",
    '结束`;',
    'const re = /tools: \\[.*\\]/;',
    'const registry = {',
    '  tools: [',
    "    { name: 'real_tool' },",
    '  ],',
    '};',
  ].join('\n');
  let names = null; let err = null;
  try { names = extractToolsList(e6src); } catch (e) { err = e; }
  check('tool-parity-extract-multiline-template-and-regex-decoys-masked',
    !err && Array.isArray(names) && names.length === 1 && names.includes('real_tool'),
    JSON.stringify({ names, err: err && String(err.message || err) }));
}
// 对照（出生绿守卫）：正则字符类内的 /* 不得误判为块注释而吞掉其后的真实锚——
//   `/[/*]+/` 后跟真实 tools: [ 注册面，提取仍须成功且拿到 real_tool。
{
  const slashInClassSrc = [
    'const pattern = /[/*]+/;',
    'const registry = {',
    '  tools: [',
    "    { name: 'real_tool' },",
    '  ],',
    '};',
  ].join('\n');
  let names = null; let err = null;
  try { names = extractToolsList(slashInClassSrc); } catch (e) { err = e; }
  check('tool-parity-extract-regex-char-class-not-block-comment',
    !err && Array.isArray(names) && names.includes('real_tool'),
    JSON.stringify({ names, err: err && String(err.message || err) }));
}
// 守卫：关键字后跨空白的正则字面量须被识别为正则并掩码（`return /tools: [decoy]/` 的诱饵锚
//   不得计入）——空白重置 prevWord 的实现会让关键字分支成死代码、正则被当除号放行，原文 `tools: [`
//   裸露成第二锚 → 假 ambiguous（修复前红）。字符类 [decoy] 同时复验扫描器的类内不终止语义。
{
  const kwRegexSrc = [
    'function pick() {',
    '  return /tools: [decoy]/.test(x);',
    '}',
    'const registry = {',
    '  tools: [',
    "    { name: 'real_tool' },",
    '  ],',
    '};',
  ].join('\n');
  let names = null; let err = null;
  try { names = extractToolsList(kwRegexSrc); } catch (e) { err = e; }
  check('tool-parity-extract-keyword-led-regex-masked',
    !err && Array.isArray(names) && names.length === 1 && names.includes('real_tool'),
    JSON.stringify({ names, err: err && String(err.message || err) }));
}

// —— 修复1 红夹具：无花括号元素不得静默跳过（旧 :204 `continue` = 注册表静默缩水假绿）——
//   常量引用元素（标识符）：既非对象描述符也非静态名数组，必须走 unrecognized-descriptor fail-loud。
{
  const constRefSrc = [
    'tools: [',
    "  { name: 'real_tool' },",
    "  TOOL_CONST,",
    ']',
  ].join('\n');
  let names = null;
  let err = null;
  try { names = extractToolsList(constRefSrc); } catch (e) { err = e; }
  check('tool-parity-extract-const-ref-element-fails-loud',
    !!err && /tool-parity-registry-unrecognized-descriptor/.test(String(err && err.message)),
    JSON.stringify({ names, err: err && String(err.message || err) }));

  // 静态名数组字面量：可静态求值为工具名数组 → 解析入面（real_tool + helper_a + helper_b）。
  const arrSrc = [
    'tools: [',
    "  { name: 'real_tool' },",
    "  ['helper_a', 'helper_b'],",
    ']',
  ].join('\n');
  let arrNames = null;
  let arrErr = null;
  try { arrNames = extractToolsList(arrSrc); } catch (e) { arrErr = e; }
  check('tool-parity-extract-static-name-array-parsed',
    !arrErr && Array.isArray(arrNames) && arrNames.includes('real_tool')
    && arrNames.includes('helper_a') && arrNames.includes('helper_b'),
    JSON.stringify({ names: arrNames, err: arrErr && String(arrErr.message || arrErr) }));

  // 对照（守护）：纯注释元素与合法尾随逗号仍照常跳过，不误报。
  const skipOkSrc = [
    'tools: [',
    '  // just a note',
    "  { name: 'real_tool', },",
    ']',
  ].join('\n');
  let skipNames = null;
  let skipErr = null;
  try { skipNames = extractToolsList(skipOkSrc); } catch (e) { skipErr = e; }
  check('tool-parity-extract-comment-trailing-comma-still-skipped',
    !skipErr && Array.isArray(skipNames) && skipNames.length === 1 && skipNames.includes('real_tool'),
    JSON.stringify({ names: skipNames, err: skipErr && String(skipErr.message || skipErr) }));
}

// —— 修复2 红夹具：注册数组内正则字面量的 `]` 不得提前终结闭合扫描 ——
//   旧闭合扫描为独立手写循环（无正则掩码）：正则内 `]` 即判数组终点 → 后续描述符静默丢失（假绿）。
//   断言＝闭合判定不早于真终点：截断点之后的 second_tool 必须仍入面。
{
  const regexBracketSrc = [
    'tools: [',
    '  {',
    "    name: 'first_tool',",
    '    pattern: /[\\]]/,',
    '  },',
    '  {',
    "    name: 'second_tool',",
    '  },',
    ']',
  ].join('\n');
  let names = null;
  let err = null;
  try { names = extractToolsList(regexBracketSrc); } catch (e) { err = e; }
  check('tool-parity-extract-regex-bracket-closing-not-early',
    !err && Array.isArray(names) && names.includes('first_tool') && names.includes('second_tool'),
    JSON.stringify({ names, err: err && String(err.message || err) }));
}

// —— OpenChamber permissions 方言 ——
{
  const ocText = [
    'description: x',
    'mode: subagent',
    'permissions:',
    '  - action: shell',
    '    resource: "*"',
    '    effect: deny',
    '  - action: plan-governor-main_exec_guarded_command',
    '    resource: "*"',
    '    effect: allow',
    '  - action: plan-governor-subagent_ledger_scan',
    '    resource: "*"',
    '    effect: allow',
    '  - action: plan-governor-subagent_*',
    '    resource: "*"',
    '    effect: deny',
  ].join('\n');
  const oc = parseAgentToolSurfaceByRole(ocText, 'openchamber');
  check('tool-parity-openchamber-exact-actions-parsed',
    oc.main.has('exec_guarded_command') && oc.subagent.has('ledger_scan') && oc.main.size === 1 && oc.subagent.size === 1,
    JSON.stringify({ main: [...oc.main], sub: [...oc.subagent] }));
  check('tool-parity-openchamber-wildcard-not-counted', !oc.main.has('*') && !oc.subagent.has('*'));
  const ocEmpty = parseAgentToolSurfaceByRole('description: no permissions block\n', 'openchamber');
  check('tool-parity-openchamber-missing-block-empty-surface', ocEmpty.main.size === 0 && ocEmpty.subagent.size === 0);
  const ocProse = parseAgentToolSurfaceByRole('description: "plan-governor-main_ghost_tool"\npermissions:\n  - action: plan-governor-main_exec_guarded_command\n    resource: "*"\n    effect: allow\n', 'openchamber');
  check('tool-parity-openchamber-description-prose-not-counted', ocProse.main.has('exec_guarded_command') && !ocProse.main.has('ghost_tool'));
  const ocThrows = (text) => { try { parseAgentToolSurfaceByRole(text, 'openchamber'); return null; } catch (e) { return String((e && e.message) || e); } };
  const badPrefix = ocThrows('permissions:\n  - action: bad_plan-governor-main_write_scoped_file\n    effect: allow\n');
  const badEmpty = ocThrows('permissions:\n  - action: plan-governor-main_\n    effect: allow\n');
  const badWildcard = ocThrows('permissions:\n  - action: plan-governor-main_*_ghost\n    effect: allow\n');
  check('tool-parity-openchamber-malformed-token-fail-loud',
    [badPrefix, badEmpty, badWildcard].every((e) => e && e.includes('tool-parity-openchamber-malformed-token')),
    JSON.stringify([badPrefix, badEmpty, badWildcard]));
  const ocBuilt = buildSurfaces(
    { files: [{ frontmatter: 'permission:\n  plan-governor-main_exec_guarded_command: deny\n' }] },
    { files: [{ tools: 'tools: [mcp__plan-governor-subagent__ledger_scan]' }] },
    { files: [
      { output: 'AGENTS.md' },
      { frontmatter: 'description: x\npermissions:\n  - action: plan-governor-main_exec_guarded_command\n    resource: "*"\n    effect: allow\n' },
      { frontmatter: 'description: y\npermissions:\n  - action: plan-governor-subagent_write_scoped_file\n    resource: "*"\n    effect: allow\n  - action: plan-governor-main_*\n    resource: "*"\n    effect: deny\n' },
    ] },
  );
  check('tool-parity-build-surfaces-openchamber-source-isolated',
    ocBuilt.openchamber.has('exec_guarded_command') && ocBuilt.openchamber.has('write_scoped_file')
      && !ocBuilt.openchamber.has('ledger_scan')
      && ocBuilt.facets.openchamber.main.size === 1 && ocBuilt.facets.openchamber.subagent.size === 1
      && !ocBuilt.kilocode.has('write_scoped_file') && !ocBuilt.zcode.has('write_scoped_file'));
  const ocServer = ['exec_guarded_command', 'write_scoped_file'];
  const ocMiss = checkParity({ serverTools: ocServer, surfaces: { kilocode: new Set(ocServer), zcode: new Set(ocServer), openchamber: new Set(['exec_guarded_command']) } });
  check('tool-parity-surfaces-branch-missing-openchamber',
    ocMiss.violations.some((v) => v.id === 'tool-parity-openchamber-missing' && v.tool === 'write_scoped_file'), JSON.stringify(ocMiss.violations));
  const ocUnknown = checkParity({ serverTools: ocServer, surfaces: { kilocode: new Set(ocServer), zcode: new Set(ocServer), openchamber: new Set([...ocServer, 'ghost_tool']) } });
  check('tool-parity-surfaces-branch-unknown-openchamber',
    ocUnknown.violations.some((v) => v.id === 'tool-parity-openchamber-unknown' && v.tool === 'ghost_tool'), JSON.stringify(ocUnknown.violations));
  const ocAbsent = checkParity({ serverTools: ocServer, surfaces: { kilocode: new Set(ocServer), zcode: new Set(ocServer) } });
  check('tool-parity-surfaces-branch-openchamber-key-absent-not-red', ocAbsent.violations.length === 0, JSON.stringify(ocAbsent.violations));
  const ocLegacyAbsent = checkParity({ serverTools: ocServer, kilocodeSurface: new Set(ocServer), zcodeSurface: new Set(ocServer) });
  check('tool-parity-legacy-openchamber-surface-optional', ocLegacyAbsent.violations.length === 0, JSON.stringify(ocLegacyAbsent.violations));
  const ocLegacyPresent = checkParity({ serverTools: ocServer, kilocodeSurface: new Set(ocServer), zcodeSurface: new Set(ocServer), openchamberSurface: new Set(['exec_guarded_command']) });
  check('tool-parity-legacy-openchamber-surface-checked-when-present',
    ocLegacyPresent.violations.some((v) => v.id === 'tool-parity-openchamber-missing' && v.tool === 'write_scoped_file'), JSON.stringify(ocLegacyPresent.violations));
  const realParity = loadParity();
  const realViolations = checkParity(realParity).violations;
  check('tool-parity-real-four-platform-zero-violations', realViolations.length === 0, JSON.stringify(realViolations));
}

console.log(failures === 0 ? 'TOOL-TABLE-PARITY-SELFTEST ALL OK' : 'TOOL-TABLE-PARITY-SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
