# spec/agents-md — AGENTS.md 模板说明

四份平台 AGENTS.md 与 13 份平台代理（kilocode/codebuddy/zcode 各 3 份、openchamber 4 份）由 `checks/build-agents.mjs` 从 `spec/blocks/` 块库（本目录仅含本说明文件，无块实体）、四平台 `spec/platform/*/manifest.json` 与 `spec/governance-schema.json` 生成共 17 件入口；16 个带 `runtimeProfile` 的输出另各生成一件 `skills/runtime-<platform>-<profile>-governance/SKILL.md` runtime pack（共 16 件 pack，openchamber 的 `build` 为无 `runtimeProfile` 单件、复用 execution pack），总计 33 件生成产物。本文件只作装配口径说明，不参与构建。

## 推导口径（反推）

以四端现存手写 AGENTS.md 为蓝本多方对勘：**逐字相同者入共享块，不同者原封不动做成平台插槽值或平台独有块**。验收标准：生成产物与各端原稿逐字一致（允许差异 = 头部版本戳行与末行换行归一——build 以 trimEnd 后补单个换行收尾，原稿「文件末尾无换行」形态被归一）。正本取 kilocode 端（A 类修齐正本），kilocode/codebuddy 的 AGENTS.md 与原稿逐字等价；zcode 的平台差（EXECUTING 措辞、租约载体条款、直连派发参数头节、写作权五条）全部经插槽与独有块承载；openchamber 以 zcode 式子代理编排拓扑为骨架（plan-writer 为 `mode: subagent` 子代理，父会话派发起草；agent 文件名沿用 `plan-writer-sp.md` 不随方言改名），差异经插槽与独有块承载（派发工具 `subagent`、加载器 `read`、`permissions` 列表、MCP 工具名 `plan-governor-<instance>_<tool>`、`MCP_WRITE_MODE=all` 实例身份闸、平台独有 always-on 探索委派约束）。

## 块与插槽

| 块 | 四端 | 插槽 |
| --- | --- | --- |
| `agents-md-shell-policy` | 共享（四端逐字同） | — |
| `agents-md-plan-authorship` | 共享骨架（标题四端同） | `plan_authorship_rules`（kilo 3 条 / codebuddy 2 条 / zcode 5 条 / openchamber 6 条，各端原文） |
| `agents-md-execution-iron-laws` | 共享骨架（铁律 1/2/4 四端逐字同） | `iron_laws_title`、`iron_laws_preamble`、`exec_stage_noun`、`rework_reporter`、`terminate_lead`、`delivery_gate_lead`、`law3_tracks`（轨道 A/B，zcode/openchamber 含租约载体条款）、`carrier_note` |
| `direct-dispatch-header` | zcode 独有 | — |
| `agents-md-hygiene-supplements` | 共享（四端除复审者类型名与派发工具名外逐字同） | `pr_reviewer_type`、`dispatch_tool`（kilocode/codebuddy/zcode 为 `task`，openchamber 为 `subagent`） |

agents 十三文件中十二份 body 块为**槽位骨架**（`openchamber/agents/build.md` 为字面正文块）（`{{gN}}` 占位符序列），装配时逐槽位替换，并非整块逐字保真；agents 面的平台差异（如派发工具名 `subagent_type`/`subagent_name`/`agent`）由各端 manifest 中该 agents 条目的 `slots` 值承载（例如 kilocode/codebuddy plan-writer 条目的 `g8`/`g15` 槽与 zcode/openchamber 对应槽位，`subagent_type` 在四端 AGENTS.md 层零出现、仅存在于 agents 文件），改某端散文＝改该端 manifest 的对应 slots 值，改四端共享面＝改 body 块槽位之外的字面行；插槽键以四份 `spec/platform/*/manifest.json` 的 `slots` 字段为准。

OpenChamber 是唯一的四人格客户端：四人格为 `build` 主代理（`mode: primary`）+ 三份 `-sp` 子代理（`plan-writer-sp`、`plan-reviewer-subagent-sp`、`pr-reviewer-subagent-sp`，均 `mode: subagent`）；主会话（`build`）唯一派发——只经 `subagent` 派发白名单目标，不读取 `~/.config/opencode/agents/*.md` 子代理人格文件；子代理不再派发（`plan-writer-sp` 与两份 reviewer 的 `subagent` 均 `deny`）。其他三平台保持现有 3 子代理形态，不得出现 `build` 代理产物。

openchamber 平台方言：agent frontmatter 使用 `mode`、`color` 与 `permissions` 列表（每项 `action`/`resource`/`effect`，`effect` 仅 `allow`／`deny`，无 `ask`）；`deny` 表示宿主层工具不可见（注册期过滤、零服务端往返），未显式 `deny` 的 MCP 工具默认放行（allow-by-default）。宿主过滤是 UX 层收敛而非信任边界，服务端实例身份闸、路径锁、黑名单与最严档终端执法独立生效（双保险）；被宿主 `deny` 的尝试不会出现在服务端审计日志中（审计盲区）。

## agents 十三文件 body 块

十三份 agents 产物中十二份由槽位骨架块承载，`openchamber/agents/build.md` 由 `body-openchamber-build.md` 字面正文块承载（块体无插槽；其 frontmatter 另有 `{{openchamber_shell_deny_entries}}` 插槽，由 `checks/build-agents.mjs` 的 `loadSpec` 在装载期按 `mcp/plan-governor.js` 的 `DENY_KEYS`/`FORBIDDEN_KEYS` 注入）；块库相关块为 6 块：`body-shared-plan-writer.md`、`body-shared-plan-reviewer.md`、`body-shared-pr-reviewer.md`（四端共享角色）、`body-zcode-plan-writer.md`（zcode plan-writer 独有）、`body-openchamber-plan-writer.md`（openchamber plan-writer 独有，去 ZCode 方言并改 openchamber 工具名与 all 档实例身份闸；定位 `mode: subagent` 子代理计划撰写，不含派发权）与 `body-openchamber-build.md`（openchamber `build` 主代理独有，`mode: primary`）；块体内 `{{gN}}` 槽位由各端 manifest 的 `slots` 逐值替换，槽位之外的字面行为四端共享面（逐字相同）。改某端散文＝改该端 manifest 对应 slots 值，改四端共享面＝改块体槽位之外字面行；改完运行 `node checks/build-agents.mjs` 重生成。

## 预留块（已迁往 spec/anchor-library/）

- `agents-md-platform-intro`、`agents-md-carrier-note`：早期模板化草案的插槽块，反推对勘确认各端原稿均无对应章节后退出装配面，已迁往 `spec/anchor-library/` 作死块归档，不再留在活跃块库。

## 版本戳

产物头部 `<!-- GENERATED from spec@<12位sha256内容哈希>; do not edit -->`；手改产物会被新鲜度闸（generated-product-stale / build --check STALE）判红，改 spec（含治理 Schema）后运行 `node checks/build-agents.mjs` 重生成 33 件。入口只保留 always-on 与加载指令；GOVERNED 任务必须先加载同 hash 的 runtime pack，加载失败 `ESCALATE_TO_HUMAN`。
