---
name: coderabbit-cli
description: CodeRabbit CLI 使用规程、避坑与回归螺旋发车熔断。当要在终端用 coderabbit review 审查本地或远端变更、或收到审查意见准备修复时使用。核心＝通道能力枚举后选可行通道（长耗时耗额度命令的可用通道集合判定；受控通道对长耗时审查不适配——超时杀进程而额度已扣）、修复前闸（先取分诊 FIX_VERDICT，REFUSE_VARIANT_FIX 时禁止改业务代码）、发车前螺旋熔断（活跃生成器未升阶斩根前拒发常规复审，禁止拿全量审查当逐面找洞循环）、动手前问清审查范围与落地层、免费档文件上限（150 文件/次、硬顶 500）、捕获环境必加 --agent 防 OSC 8 超链接截断。
---

# CodeRabbit CLI 使用规程（coderabbit-cli）

CodeRabbit CLI（`coderabbit`）在本地终端对 Git 变更做 AI 审查（也可直接审远端仓库）。本技能只覆盖 CLI：**什么时候该发车、什么时候必须熔断不发车、怎么发、怎么读回执**。审查意见的缺陷类归因与熔断裁决不在本技能职责内——两边靠磁盘上的「缺陷类锁（`CLASS_LOCK`）与 `CIRCUIT_STATE` 台账」衔接，互不替代、互不绑死工具安装。

## 第零步：通道能力枚举→选可行通道（必做）

发起 `coderabbit review` 前，**枚举本次长耗时、耗额度命令的可用通道集合**，再按通道属性选定可行通道。判定对象是「可用通道集合」，不是「是否受控」；MCP 在场不构成拒绝理由，计划模式／执行模式与通道能力无关，不得作为拒绝理由。

- **通道枚举（发起前必写明）**：
  1. **代理原生终端工具**（可长等待／后台监控）：能等 2–15 分钟长进程并保留完整输出时可用；
  2. **人类宿主终端**（打印命令原文由人执行）：代理不代跑，人类执行并交回输出；
  3. **MCP 受控通道**（`exec_guarded_command` / `exec_sandboxed_command` / `copy_into_sandbox`）：对长耗时耗额度审查**不适配**——超时与捕获层中断会杀死进程，而**额度在发起时已扣**，额度掉了不回头。
- **选择规则**：
  - 原生终端工具可用 → 用它发起（`--agent --fresh`，给足超时或后台监控）；
  - 原生不可用但人类可执行 → 通过第零点五步发车熔断后，把完整命令逐字打印（含范围旗标与 `--agent`，自带前置守卫与预期回显包装），交人类在宿主原生终端（PowerShell／CMD／Git Bash）执行。**要求人类保留本次 `--agent` 审查输出原文及执行时 `HEAD` / `git status` 快照一并交回**——它是本次审查结果的直接证据。若需要**完整审查**或输出丢失/截断，重跑须加 `--fresh`（不复用上次本地检查点，强制重审；可能比增量重跑消耗更多额度）。任何重跑都须与本次**相同目录、相同分支、相同比较基线**；不得用 `coderabbit review findings` 代替本次输出；
  - 仅 MCP 受控通道可用且无人类路径 → 拒绝发起，并**逐条写明各通道不可行理由**（禁止只写「受控」一词）。
- **通道适配性是通道属性**：MCP 受控通道对长耗时耗额度审查不适配，是该通道的固有属性（超时/捕获层杀进程、额度已扣），不是「MCP 在场 → 整体拒绝」的全局禁令；同一会话里只要原生终端或人类路径存在，就应走那条路。
- **非审查命令不受此限**：`usage` / `auth status` / `stats` / `doctor` / `review findings` 等只读或低耗时命令可在受控通道尝试（超时可等）。
- **保留的硬约束不放松**：受控通道仍不得跑审查；Git 写仍恒拒（另一条规则，与本步无关）。本禁是技能级纪律，不上升为 MCP 级屏蔽——禁的只是「经受控通道发起审查」这一条路径。

## 第零点五步：螺旋熔断与发车资格闸（必做，防无效烧额度）

**核心认知**：在「同一问题生成器（如手写开放语法解析器、字符串表示复用、双写无对账、默认放行）」仍活着时，反复跑 `coderabbit review` **不是在收敛，而是在采矿**——每一轮都会挖出上一个正则/条件没堵住的新真漏洞，还会诱发新一轮 `FIX_SIDE_EFFECT` 回归。

打印或发起任何 `coderabbit review` 命令前，先只读检查目标面在 `.kilo/plans/` 下的最新分诊台账（无台账时如实向用户确认是否为首次审查）：

1. **先定本次发车模式（二选一，必写明）**：
   - **`BLAST_RADIUS_PROBE`（一次性采样本探针）**：仅在首次摸底、或疑似进入螺旋但尚缺攻击面样本时使用。**硬约束**：同一目标面在未完成结构斩根前，探针最多发 **1 次**；其输出**严禁当作逐条修复清单**，必须整批交分诊环节归纳缺陷类。
   - **`CONVERGENCE_VERIFY`（斩根/变更验收审）**：用于验证点状改动或升阶斩根是否有效。

2. **命中任一熔断条件 → 拒绝打印 `CONVERGENCE_VERIFY` 命令（输出熔断理由＋解锁条件，不烧额度）**：
   - 最新分诊台账标记 **`CIRCUIT_STATE=LOCKED`**（或旧版台账标记 `SPIRAL_STATE=SPIRAL_LOCKED` / 存在未关闭 `CLASS_LOCK`）；
   - 最新台账 **`OSCILLATION_STATE ∈ {BAD_FIX_DETECTED, DIVERGENT}`**（`TP_FIX_INDUCED > 0`，即坏修正在制造新缺陷），且尚未切换修复范式；
   - 最新台账 **`TP_STRUCTURAL > 0`**，且自该轮以来实际改动仍停留在 `banned_tiers` 内（例如 **`T5` 单一收口/加回调/抽视图** 或 **`T6` 逐例补丁**），而非升至 `T1`–`T4`；
   - 落地层与比较基线混乱（多批未提交计划混叠、声明的 `HEAD`/`BASE_REF` 与实测不符、存在未申报分支分叉），先冻结层再审；
   - **上一轮修复产生了新面**（最新台账 `TP_FIX_INDUCED > 0` 或出现同族新变体签名）：即使 `CIRCUIT_STATE` 未标 `LOCKED`，也拒绝 `CONVERGENCE_VERIFY`——只能发 `BLAST_RADIUS_PROBE` 且限 **1 次**（采样本探针，不得当修复清单）。

3. **解锁条件（满足全部四项才恢复 `CONVERGENCE_VERIFY` 发车，或人类显式覆写）**：
   - ① 活跃 `CLASS_LOCK` 已完成严格强于 `banned_tiers` 的结构改造（`T1`–`T4`），且验证预言机升级为 **`ORACLE_CLASS ∈ {INDEPENDENT_ORACLE, PROPERTY_OR_FUZZ}`**（**`TAUTOLOGICAL` 同源自比与纯 `ENUMERATED_FIXTURES` 不得解锁**）；
   - ② 基线与落地层清晰记录（精确 `HEAD` SHA、干净/暂存/未提交清单、目标分支与上游谱系）；
   - ③ 本次命令使用 `--base <已确认基线分支> --fresh`（禁用 `--committed` / `--uncommitted` 缩面冒充全量）；
   - ④ 若使用 `-c` 或 `--context`，带入被根治缺陷类对应的不变量/契约定义，引导审查围绕「该缺陷类是否真的封闭」施压而非只挑孤立行刺。
   - **人类主权覆写**：人类知悉熔断理由后仍要求强跑的，交付说明须显式标注 `CIRCUIT_OVERRIDE=<人类理由>` 且模式强制记为 `BLAST_RADIUS_PROBE`（不计作收敛验证）。

## 第一步：动手前先问清审查范围与落地层（必做）

免费档 CLI 每小时只有 3 次审查，范围或基线搞错＝白耗额度＋制造「假已修好」。发起前把下面各项弄清；凡不能自行确定的，**问用户，不要猜**：

- **当前分支与谱系**：确认 `git branch --show-current`、`git rev-parse HEAD`、`git status --short -uall`，以及当前分支相对于上游/目标分支（如 `dev` / `origin/dev`）是否落后或分叉。CLI 审的是当前分支工作区；多份实现分叉时必须向用户挑明，**不得拿单分支绿灯代表全仓一致**。`--remote` 远端审查（无本地检出）不适用本项本地 Git 检查，改按下一项「远端审查前置与验收」执行。
- **远端审查前置与验收（无本地检出）**：以远端仓库（`--remote <owner/repo>`）＋源分支引用（`--source-branch <ref>`）＋基线记录（`--base <已确认基线分支>`，比较对象须经用户确认）界定审查范围；发起前逐项记录并写入交接回执（`BRANCH_LINEAGE` 记远端仓库＋源分支＋基线）。验收与本地审查同一节执行（「审查有效性验收与螺旋信号判据」的运行成功校验＋文件覆盖校验）；远端审查不保存本地 findings（见「结果回读、额度与认证」节），本次 `--agent` 输出为结果唯一凭据。完整命令形态：`coderabbit review --remote <owner/repo> --source-branch <ref> --base <已确认基线分支> --fresh`。
- **本次审查对应哪一层？** 如实记录为 `LAYER=unstaged | staged | committed:<sha>`，严禁把未提交 diff 的审查结果当成已提交或已安装态结论。
- **要和谁比较？** 映射到旗标：
  - 未提交变更：`--uncommitted`。默认只审「已暂存＋已跟踪改动」，**新增的未跟踪文件必须显式加 `--include-untracked`**。
  - 仅已提交：`--committed`。
  - 对比基线分支：`--base <branch>`（如 `--base main`）。**比较对象必须经用户确认**，不得想当然当成 `main`/`master`。
  - 对比某个提交：`--base-commit <sha>`（须是当前分支上的基提交）。
  - 审远端仓库（无本地检出）：`--remote <owner/repo>`，且必须同时给 `--base` 与 `--source-branch <ref>`。
  - 始终显式指定范围旗标，避免默认域歧义。
- **限定目录**：`--dir <path>` 只审该目录内变更；超配额时用于切分审查（须记录未审其余目录）。
- **补只读上下文**：`--context <path...>` 把本地文件/目录作为只读上下文带入（如契约文件、架构边界、不变量说明）——不扩大审查面，但能把审查聚焦到根契约而非孤立单行。
- **深度**：`--deep [focus]` 走完整 PR 审查策略（更全面也更贵；focus 文本需 early access）。

## 审查面上限（默认按免费档 Free plan）

官方文档现行口径（`docs.coderabbit.ai/management/plans`）：

- **Files/review ＝ 150 文件/次**（PR/IDE/CLI 共用此配额列），**单次审查硬顶 500 个选中文件**。
- **CLI 审查频率 ＝ 3 次/开发者/小时**；免费档 PR 仅 1 次/小时且只出 Summary。
- 变更面超过配额时，审查会被拒或要求转用量计费（`--use-credits`／付费档）。付费按 Carrot 块计费（Essentials 25／Advanced 50／Enterprise 100 文件每块）。
- 查实际额度余量：`coderabbit usage`（不发起审查）。

## `.coderabbit.yaml`：可选，不假设它存在

- CLI **不要求**仓库里有 `.coderabbit.yaml`：有则自动读取，没有完全不影响使用；需要时可用 `coderabbit config` 创建/配置。
- 也可用 `-c, --config <files...>` 临时追加指令文件（如 `claude.md`、契约文档、`coderabbit.yaml`）。
- **有配置时**注意路径排除语义：`path_filters`／忽略规则会把命中文件排除出审查，Files/review 配额按**过滤后**文件数计（"after path filters"）。两个后果：① 被排除的文件**不会被审查**，别默认它们有覆盖；② 读结果时必须核对「实审文件数」与「原始目标文件数」差异。
- **没有配置时**：选中文件全部进审查，配额按实际 diff 文件数计；超配额用 `--dir`／`--base`／`--context` 切分，或问用户是否要加配置。

## 捕获环境必加 `--agent`（防输出截断）

前置：本次审查已选定可行通道（见第零步）。本节适用于**非受控通道但输出被捕获**的场景（后台进程、重定向到文件、外层捕获器包裹人类终端命令等）。

在输出被捕获的环境里跑人类可读模式的 `coderabbit review`，CLI 会输出 OSC 8 终端超链接（`\x1b]8;;vscode://file/...\x07`）。捕获层清洗控制字符时可能在此**卡断/丢弃后续输出**——表现为「退出码 0、进度条走到一半、结果却没了」。

- **解法**：加 `--agent`，输出变 NDJSON（每行一条 JSON，无边框/颜色/OSC 8 控制符）：`coderabbit review --agent --base <已确认基线分支> --fresh`。
- 备选：`NO_COLOR=1` 重定向到文件再读；或在本机原生 PowerShell 窗口跑人类可读模式。
- 关键认知：截断是**捕获层**问题，不是审查失败——审查仍会完整跑完并落盘本地，`--agent` 只改输出形态。

## 常用旗标速查

| 旗标 | 作用 |
| --- | --- |
| `--uncommitted` | 审未提交变更（已暂存＋已跟踪改动） |
| `--include-untracked` | 连未跟踪的新文件一起审 |
| `--committed` | 只审已提交变更 |
| `--base <branch>` | 对比基线分支（须经用户确认） |
| `--base-commit <sha>` | 对比基提交（须是当前分支上的提交） |
| `--remote <owner/repo>` | 审远端 GitHub 仓库（无本地检出） |
| `--source-branch <ref>` | 与 `--remote` 同用的源分支 |
| `--dir <path>` | 只审某目录内变更 |
| `--context <path...>` | 带入本地文件/目录作只读上下文（可重复，适合带入不变量/契约） |
| `--deep [focus]` | 完整 PR 审查策略 |
| `--gate <severity>` | ≥该严重度则退出码 2（`critical`/`major`/`minor`/`trivial`/`info`） |
| `-c, --config <files...>` | 追加指令文件（如 `claude.md`、`coderabbit.yaml`） |
| `--agent` | NDJSON 结构化输出（捕获环境必加；通道选择见第零步） |
| `--use-credits` | 超额度时用用量积分继续 |
| `--usage` | 看含几次审查＋计费周期用量 |
| `--fresh` | 不复用上次本地检查点，强制完整重审；完整审查/螺旋判定/恢复丢失结果必加，可能比增量重跑消耗更多额度 |
| `--show-prompts` | 打印 AI 提示词（不发起审查） |
| `--review-card` | 本地存审查卡片并在 `--agent` 结果中带其 ID |

## 结果回读、额度与认证

- **增量 vs 完整结果**：不加 `--fresh` 时 CLI 可能复用上次本地检查点，只给增量结果；要做完整审查、螺旋核查或恢复丢失/截断输出，必须加 `--fresh`。
- `coderabbit review findings`：只读回读**本地已存的历史 findings**（不重跑、不耗额度）；`--clear` 清除该范围已存 findings。**不能证明本次审查结果**——本次结果以当次 `--agent` 输出为准；`--remote` 审查不保存本地 findings。辅助核对时必须确认与本次**同目录、同分支、同比较基线**。
- `coderabbit usage` / `coderabbit doctor` / `coderabbit stats`：均只读、不发起审查。
- 认证：优先 `coderabbit auth login`（浏览器 OAuth；加 `--agent` 走代理式 OAuth）；`coderabbit auth status` 查登录态。`--api-key <key>`（配 `--region us|eu`）为内联密钥，**有既知暴露面**：密钥会进入 shell 历史、进程列表（argv）与代理输出/日志（含「第零步」捕获层与「捕获环境必加 `--agent`」节的落盘输出）；仅在确知上述暴露面的一次性场景使用，不作默认推荐。

## 修复前闸：先取分诊 `FIX_VERDICT`，再谈编辑（必做）

收到审查意见回读后、**任何编辑动作前**，必须先取分诊环节（review-triage-archaeology 变体识别闸）的 `FIX_VERDICT`：

- **`REFUSE_VARIANT_FIX`**：**禁止改业务代码**，禁止降级点修、禁止「先堵住这个」。只允许产出制造者攻击包（生成器陈述 / 可证伪 kill-criterion / 独立预言机方案 / 未修同族输入证明）或升级人类。
  - **解耦例外**：若台账显式登记 `DECOUPLED_POINT_FIX=ALLOWED`（人类已裁决残余 `ACCEPTED_RESIDUAL` 且条目为孤立 `POINT_FIX`，见分诊技能 0.5 节残余裁决与 0.6 节解耦契约），该孤立点修可按分诊裁决进入点修批次；变体修复与结构改造仍禁止。解耦仅放行孤立点修，不解除审查熔断、不放行常规复审发车。
- **`STRUCTURAL_ONLY`**：只允许 `T1`–`T4` 改造生成器；`T5`/`T6` 一律禁止。
- **`POINT_FIX_ALLOWED`**：唯一允许逐例点修的形态（仅 `ISOLATED` 且未命中任何变体信号）。
- 未取 `FIX_VERDICT` 的审查意见，视为未分诊——不得凭「看起来是小问题」自行降级为点修。

## 审查有效性验收与螺旋信号判据

先分清两件完全不同的事：**「审查本身有效完成」 ≠ 「问题正在收敛」**。

### 1. 审查范围与有效性（缺一即标「未定」，不得交去判收敛）

- **两种盲区都要封**：`--committed` 或复用检查点会把已提交部分当作「免审基线」；`--uncommitted` 会在有人中途提交后缩小审查面。**完整交付审查与螺旋核查必须跑** `coderabbit review --agent --base <已确认基线分支> --fresh`（不要用 `--committed` 或 `--uncommitted` 作判据）。
- **未跟踪文件先入面**：`--base` 审的是 Git 差异，未跟踪新文件不在差异内——审查前先 `git add` 暂存（只暂存、不提交；Git 写由人类在宿主终端执行），并把 `LAYER` 如实标为含 staged 改动。
- **运行成功校验**：检查本次 `--agent` 输出的 `outcome`、`message` 与审查完成事件（review completed）。`unreviewedFileCount` 为可选字段：**在场时**必须 `=== 0`；**缺席时**不单独据此标「未定」，改以退出码＋完成事件＋文件覆盖校验（下条）判定。失败、缺完成事件、或存在未审文件（字段在场且非 0，或覆盖校验发现缺失文件）时，一律标「**未定**」。交接回执的 `UNREVIEWED_COUNT` 按文件覆盖校验结果填记，与分诊技能 0.5 节收敛判据第 4 项（`UNREVIEWED_COUNT=0`）同口径。
- **文件覆盖校验**：核对实审文件集是否覆盖全部目标文件（基线差异＋暂存改动＋刚补暂存的未跟踪）。被 `path_filters` 或配额截断漏掉的缺失文件，须 `--dir` 切分补审或保持「未定」。文件覆盖检查与运行成功检查**缺一不可**。

### 2. 反螺旋铁律（废除「每轮收敛一部分」）

- **findings 数量递减在开放输入空间下毫无收敛意义**。8 条 → 6 条 → 5 条，只要每轮还在冒同一问题生成器的新面，真实状态就是**不彻底修复循环（Incomplete Remediation Loop）或缺陷振荡（Defect Oscillation）**，绝不是「正在收敛一部分」。
- **仅当同族复发、坏修或结构性缺陷时停止发车并上锁**：`VARIANT_RECURRENCE`（同族复发）/ `FIX_INDUCED>0`（坏修）/ `TP_STRUCTURAL>0`（结构性缺陷）任一成立，才是**当前架构/修法无法封闭该输入空间**的硬证据——立即停止继续发起审查，把本次原始 `--agent` 输出连同下述交接元数据整包移交分诊环节做缺陷类归因并上锁。**`DISTINCT_ISOLATED`（非同一族的新孤立真缺陷：无 `FIX_INDUCED`、无 `VARIANT_RECURRENCE`、未触发 `DIVERGENT`）走常规分诊/点修/验收，不因「每轮都冒新真缺陷」自动停派上锁**（`decideOscillationState` 真值表单源）。
- **最小交接回执（随原始 `--agent` 输出一并留存）**：
  - `RUN_MODE`：`BLAST_RADIUS_PROBE` | `CONVERGENCE_VERIFY`（若有覆写附 `CIRCUIT_OVERRIDE`）
  - `BASE_REF` / `HEAD_SHA` / `LAYER`（`unstaged` | `staged` | `committed:<sha>`）
  - `BRANCH_LINEAGE`（当前分支及与上游/目标分支的关系）
  - `TARGET_FILES` / `REVIEWED_FILES` / `UNREVIEWED_COUNT` / `RUN_OUTCOME`
  - `PREV_REMEDIATED_COUNT=<上轮实际修复项数，供下一轮计算 BAD_FIX_RATE>`（若为纯初次探针填 `0`）
  - 若 `CONVERGENCE_VERIFY` 宣称验证了某 `DefectClass` 的根治，附本次对应的 `T1`–`T4` 改动范围。
- **闸门前置**：一旦分诊环节判出 `CIRCUIT_STATE=LOCKED`（或旧版 `SPIRAL_STATE=SPIRAL_LOCKED`），在人类确认斩根方案并落地前，回到「第零点五步」锁死审查发车——不要用「再跑一次看看还有没有」消耗额度与耐心。分诊残余裁决的点修解耦（`DECOUPLED_POINT_FIX=ALLOWED`）只放行已登记的孤立点修，不解除审查熔断：`CIRCUIT_STATE=LOCKED` 仍不放行常规复审发车。

## 边界

- 本技能＝**发车资格熔断 ＋ 操作 `coderabbit` CLI ＋ 验收回执完整性**。
- 生成器解剖、漏网反诘、分流隔离、斩根阶梯与缺陷类锁（`CLASS_LOCK`）与 `CIRCUIT_STATE` 台账＝分诊职责；查看单个已被审查的 PR 用 `coderabbit pullrequest <number-or-url>`。
- 本技能只提供规程约束，不构成运行时硬拦截；未配套 CI/脚本硬门前，不得据此宣称已自动根绝螺旋。
- GitHub 侧 bot 行为（PR 评论触发审查等）与仓库 CI 配置不在本技能范围。
