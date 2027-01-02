// checks/install-toolkit-selftest.mjs — install-toolkit.ps1 按平台分装的静态结构契约测试。
// .ps1 无 Node 可移植执行面（先例 set-agnes-config-selftest.mjs），以顺序敏感源码结构断言编码契约。
// 期望值由「每客户端只装本平台 runtime pack + 通用技能」契约推导，不抄录当前实现。
// 被测脚本落在被跟踪的 .github/scripts/（与 set-agnes-config.ps1 同目录），夹具才具备仓库级回归意义。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let failures = 0;
function check(name, ok, detail) {
  if (ok) console.log('OK   ' + name + (detail ? ' ' + detail : ''));
  else { failures += 1; console.log('FAIL ' + name + (detail ? ' ' + detail : '')); }
}
const src = fs.readFileSync(path.join(root, '.github', 'scripts', 'install-toolkit.ps1'), 'utf8');

// 0) 头部警告：脚本一次运行会装四个客户端（防「只想装一个也会装四个」的误用）
check('installer-four-clients-warning',
  /同时安装四个客户端/.test(src) && /即使你只想装其中一个/.test(src));

// 1) 白名单复制函数在场（整目录复制路径退役的分装载体）
check('installer-whitelist-copy-function-present', /function\s+Copy-WhitelistedSkill\b/.test(src));

// 2) 四平台 runtime pack 清单逐字在场（目录名对齐 build-agents resolveRuntimePackPath 产物形态）
check('installer-runtime-pack-manifest-kilocode',
  /runtime-kilocode-(execution|plan-writer|plan-reviewer|pr-reviewer)-governance/.test(src));
check('installer-runtime-pack-manifest-zcode',
  /runtime-zcode-(execution|plan-writer|plan-reviewer|pr-reviewer)-governance/.test(src));
check('installer-runtime-pack-manifest-codebuddy',
  /runtime-codebuddy-(execution|plan-writer|plan-reviewer|pr-reviewer)-governance/.test(src));
check('installer-runtime-pack-manifest-openchamber',
  /runtime-openchamber-(execution|plan-writer|plan-reviewer|pr-reviewer)-governance/.test(src));

// 2b) OpenChamber 客户端接入（四端分装：源 openchamber、目标 .config\opencode）
check('installer-openchamber-client-wired',
  /OpenChamberAgents\s*=\s*Join-Path \$repoRoot 'openchamber\\agents'/.test(src)
  && /OpenChamberAgentsFile\s*=\s*Join-Path \$repoRoot 'openchamber\\AGENTS\.md'/.test(src)
  && /OpenChamberRoot\s*=\s*Join-Path \$targetRoot '\.config\\opencode'/.test(src)
  && /Name = 'OpenChamber'/.test(src));

// 3) review-triage-archaeology 在清单（修前缺席＝本断言红）
check('installer-expected-skills-includes-review-triage',
  /'review-triage-archaeology'/.test(src));

// 3b) coderabbit-cli 在清单（新增通用技能登记同步；缺席＝本断言红）
check('installer-expected-skills-includes-coderabbit-cli',
  /'coderabbit-cli'/.test(src));

// 4) 残留处理为精确集合比对且计失败退出（契约 B：未知目录不得静默 exit 0）
//    （E-r2-4 修正：正则匹配实现真实变量名/注释字面，不匹配即恒红失效）
const residualIdx = src.search(/\$foreignDirs|\$residualFailures|预期集之外/);
check('installer-residual-scan-present', residualIdx !== -1);
check('installer-residual-fails-not-warn-only',
  residualIdx !== -1 && /throw|\$residualFailures/.test(src.slice(residualIdx)));

// 5) 清单↔磁盘双向核对（E-10）：磁盘手写目录不在清单即 fail-loud
//    （E-r2-5 修正：收紧到 4f 具体字面「清单外手写技能目录」，排除原脚本既有 13 处 throw 的假绿面）
check('installer-disk-manifest-reverse-check',
  /清单外手写技能目录/.test(src) && /Get-ChildItem[^)]*Skills/.test(src));

// 6) 旧整目录复制语义退役：ExcludeZcodePlanFirst 开关不得残留（分装由白名单驱动；
//    E-r2-2 修正后该字面在 4d 两函数退役 + 4e-2 尾部块重写后全仓清零）
check('installer-exclude-switch-retired', !/ExcludeZcodePlanFirst/.test(src));

// 7) zcode-plan-first 仅 ZCode 目标（IncludeZcodePlanFirst 分支断言在场）
check('installer-zcode-plan-first-conditional', /IncludeZcodePlanFirst/.test(src));

// 8) MCP 运行时部署契约：-McpTargetDir 参数化部署位＋双文件清单＋复制哈希对账（fail-loud）
check('installer-mcp-target-param-present', /\$McpTargetDir/.test(src));
check('installer-mcp-two-file-manifest', /'plan-governor\.js'[\s\S]{0,80}'ledger-scan-core\.cjs'/.test(src));
check('installer-mcp-deploy-hash-verified', /Copied MCP runtime content differs from source/.test(src));

// 9) MCP 全量部署契约（W4）：-McpTargetDir 部署 7 件运行时复制集
//    （DELIVERABLES mcp/* 8 项差集仅 mcp/README.md 文档交付件），不再仅限两文件。
//    AST 分层后 plan-governor-ast.cjs（重型懒加载模块）与 plan-governor.js 同目录部署。
check('installer-mcp-full-deliverables',
  /'plan-governor\.js',\s*'plan-governor-ast\.cjs',\s*'ledger-scan-core\.cjs',\s*'webui\.js',\s*'webui-state\.js',\s*'webui-client\.html',\s*'package\.json'/.test(src));

// 10) spec@ 对账契约（W4）：含 GENERATED from spec@<hash> 头的平台文件源↔宿主已装副本
//     哈希对账逻辑在场（不一致 → stale 告警并计失败；首次安装副本不存在 → 跳过）。
check('installer-spec-hash-verify-present',
  /GENERATED from spec@/.test(src) && /SPEC-STALE/.test(src));

// 11) jsonc 残留检测契约（W4·执法域边界版）：只查我方安装 agent（kilocode/agents 基名集）在
//     宿主 kilo.jsonc 的注册 permission 块内原生 edit/write/bash 放行（与 manifest 权限声明
//     矛盾＝我方交付物注册面真漂移，命中计失败退出不静默）。执法域=会话级：opencode.json 为
//     OpenCode 系套壳产品共用配置（跨产品波及面）、kilo.jsonc 全局节与第三方 agent 块为用户
//     自有安全姿态（我方 agent 执法由 manifest 权限块自承载，全局放行不漏入）——均不在我方
//     执法域，扫描即越界审查，必须剔除（负断言锁死退役）。结构化检测契约（E-fix）不变：
//     注释剥除＋平衡花括号对象闭合体提取＋对象内部键值放行扫描（覆盖嵌套形态）；
//     不得残留固定长度文本窗口。
check('installer-jsonc-residual-scan-present',
  /JSONC-RESIDUAL/.test(src) && /kilo\.jsonc/.test(src) && /ownKiloAgentIds/.test(src));
check('installer-jsonc-opencode-scan-retired', !/OpenChamberRoot\s+'opencode\.json/.test(src));

// 12) 残留检测 M8 状态感知契约（执法域收窄 r2）：随装 frontmatter 已声明该工具（标量 deny/ask
//     或 map 形态）⇒ jsonc allow 判惯性（JSONC-RESIDUAL(inert) 警告，不计失败、不拦安装——
//     公理 M8 裁剪注入/M1 优先级覆盖）；frontmatter 未声明或标量 allow ⇒ jsonc 层为决定层
//     （公理 M1/M8）⇒ 注入级活授权 fail-loud。判据函数 Get-AgentToolGrantState 与命中 Tool
//     归因在场（语义单源＝permission-template.md §二 M1/M2/M7/M8 实测定案）。
check('installer-jsonc-m8-grant-state-aware',
  /function\s+Get-AgentToolGrantState\b/.test(src) && /JSONC-RESIDUAL\(inert\)/.test(src)
  && /Tool = \$km\.Groups\[1\]\.Value/.test(src) && /Get-AgentToolGrantState -FrontmatterText/.test(src));

// 13) 公理语义单源↔判据函数双向绑定（第 4 波）：permission-template.md §二 的 M1/M2/M7/M8
//     实测定案是安装器 M8 状态感知判据（Get-AgentToolGrantState）的语义单源——单源锚短语
//     缺席或判据映射漂移任一发生即红，防「文档措辞改了、执法判据还锚在旧语义上」的静默分叉。
//     锚短语选择＝各公理的承重句（改措辞即触发复审），非全量文本哈希（防脆断言）。
const templatePath = path.join(root, 'kilocode', 'permission-template.md');
let templateSrc;
try { templateSrc = fs.readFileSync(templatePath, 'utf8'); } catch { templateSrc = null; }
check('axiom-template-readable', templateSrc !== null, templateSrc === null ? 'missing: ' + templatePath : '');
// §二 区块切片收窄：M1/M2/M7/M8 语义单源位于 §二「编写规范与防踩坑说明」——单源位置本身成为
//   被钉契约（防锚短语漂移到文档他处仍判绿）。切片先例与断言 14 gate 块／断言 15 SP 陷阱块同型
//   （起点→下一 h2 标题终点）；^## 多行锚防 h3 误切（'### 二、' 含 '## 二、' 子串，多行 ^ 锚定排除）。
const sec2Match = templateSrc ? /^## 二、/m.exec(templateSrc) : null;
const sec2Start = sec2Match ? sec2Match.index : -1;
const sec2End = sec2Start >= 0 ? templateSrc.indexOf('\n## ', sec2Start + 5) : -1;
const sec2Block = sec2Start < 0 ? '' : (sec2End > sec2Start ? templateSrc.slice(sec2Start, sec2End) : templateSrc.slice(sec2Start));
check('axiom-template-sec2-slice-located', sec2Block.length > 0);
check('axiom-m2-anchor-present', sec2Block.length > 0 && /严禁将 `edit` 声明为 map\/对象/.test(sec2Block));
check('axiom-m7-anchor-present', sec2Block.length > 0 && /触发工具整体裁剪/.test(sec2Block));
check('axiom-m8-anchor-present', sec2Block.length > 0 && /任一 `deny` 即不注入/.test(sec2Block));
check('axiom-m1-anchor-present', sec2Block.length > 0 && /agent MD > agent jsonc 内联/.test(sec2Block));

// 14) 判据函数双向引用锁：Get-AgentToolGrantState 区块必须引用语义单源（permission-template.md
//     公理集），且三分支注释逐支锚定对应公理（M2 工具级惯性 / M1 键级惯性 / M7 保留形态）；
//     工具域与裁决词表（neutralized/live）一并锁定。
const gateStart = src.indexOf('function Get-AgentToolGrantState');
const gateEnd = gateStart >= 0 ? src.indexOf('try {', gateStart) : -1;
const gateBlock = gateStart >= 0 && gateEnd > gateStart ? src.slice(gateStart, gateEnd) : '';
check('gate-block-located', gateBlock.length > 0);
check('gate-cites-semantic-source', /permission-template\.md §二 公理 M1\/M2\/M7\/M8/.test(gateBlock));
check('gate-tool-domain-matches-axioms', /\[ValidateSet\('edit',\s*'write',\s*'bash'\)\]/.test(gateBlock));
check('gate-m2-tool-level-inertia', /M2 整工具裁剪/.test(gateBlock));
check('gate-m1-key-level-inertia', /M1 优先级|同域键级覆盖/.test(gateBlock));
check('gate-m7-retention-form', /M7 恰为|保留形态/.test(gateBlock));
check('gate-verdict-vocabulary', /'neutralized'/.test(gateBlock) && /'live'/.test(gateBlock));

// 15) 模板陷阱标注分层锁（r2 E1 修复固化）：SP 示范位陷阱表述必须限定层——MD frontmatter 层
//     （M2 裁剪）与 jsonc 层（公理 ② 不裁剪）分开表述，防层歧义复发（r1 层歧义＝本断言红）。
const spMark = templateSrc ? templateSrc.indexOf('三个 SP 块为形态示范位') : -1;
const spEnd = spMark >= 0 ? templateSrc.indexOf('```', spMark) : -1;
const spBlock = spMark >= 0 && spEnd > spMark ? templateSrc.slice(spMark, spEnd) : '';
check('sp-annotation-block-located', spBlock.length > 0);
check('sp-trap-layer-qualified', /MD frontmatter 层/.test(spBlock) && /jsonc 层/.test(spBlock) && /公理 ②/.test(spBlock));
check('installer-jsonc-comment-strip-present', /function\s+Remove-JsoncComments\b/.test(src));
check('installer-jsonc-balanced-object-extraction', /function\s+Get-BalancedJsonObject\b/.test(src));
check('installer-jsonc-structured-hit-fn', /function\s+Get-JsoncPermissionResidualHits\b/.test(src));
check('installer-jsonc-no-fixed-length-window', !/\[\\s\\S\]\{0,200\}/.test(src));

// 16) CodeBuddy 手动智能体插件源、内容哈希版本与旧版本缓存清理
check('installer-manual-agent-functions-present',
  /function\s+Install-ManualAgentPlugin\b/.test(src) &&
  /function\s+Sync-ManualAgentMarketplace\b/.test(src) &&
  /function\s+Remove-StaleManualAgentCache\b/.test(src) &&
  /function\s+Get-ManualAgentPluginVersion\b/.test(src));
check('installer-manual-agent-plugin-package-shape',
  /custom-manual-agent/.test(src) && /\.codebuddy-plugin/.test(src) && /plugin\.json/.test(src) &&
  /settings\.json/.test(src) && /marketplace\.json/.test(src) && /settingsJson[\s\S]{0,200}agent\s*=\s*\$name/.test(src));
check('installer-manual-agent-content-hash-version',
  /Get-ManualAgentPluginVersion/.test(src) && /Get-FileHash[\s\S]{0,200}SHA256/.test(src) && /ToUInt32/.test(src));
check('installer-manual-agent-routes-by-agentmode',
  /agentMode:/.test(src) && /manual/.test(src) && /Install-ManualAgentPlugin -Source/.test(src));
check('installer-manual-agent-shadow-file-removed',
  /staleAgentFile/.test(src) && /Remove-Item -LiteralPath \$staleAgentFile -Force/.test(src) &&
  /GENERATED from spec@/.test(src) && /Write-Warning/.test(src));
check('installer-manual-agent-stale-cache-cleanup',
  /Remove-StaleManualAgentCache -TargetRoot/.test(src) && /installed_plugins\.json/.test(src) &&
  /\.orphaned_at/.test(src) && /keepPaths/.test(src) && /ledgerOk/.test(src));
check('installer-manual-agent-cache-orphan-only',
  /if \(-not \(Test-Path -LiteralPath \$orphanMarker -PathType Leaf\)\) \{ continue \}/.test(src) &&
  /keepPaths\.ContainsKey\(\$full\.ToLowerInvariant\(\)\)\) \{ continue \}[\s\S]{0,240}Remove-Item -LiteralPath \$versionDir\.FullName -Recurse -Force/.test(src) &&
  !/\$isManaged -and -not \$ledgerOk/.test(src));

console.log(failures === 0 ? 'INSTALL-TOOLKIT-SELFTEST ALL OK' : 'INSTALL-TOOLKIT-SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
