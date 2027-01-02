<!-- GENERATED from spec@1eeb46bcf18e; do not edit -->

# Runtime Bootstrap

RUNTIME_PROFILE=execution
RUNTIME_PACK=skills/runtime-openchamber-execution-governance/SKILL.md

先判计划/执行/Git三闸并服从宿主 AGENTS 作用域

## OpenChamber 平台独有约束（always-on）

- **主会话唯一派发**：`build` 是唯一派发者，起草/复审/终验/探索一律由主会话经 `subagent` 派发；子代理不得再派发，严禁经 `session.*`、`workflow`、`schedule`、`squad.*` 等其他派发面派发；主会话不得读取 `~/.config/opencode/agents/` 下三份 `-sp` 子代理人格文件（自身 `build.md` 仅限自检安装态精确读取）。
- **计划起草派发**：主会话不内联撰写计划——起草经 `subagent` 工具派发 `plan-writer-sp`（类型名逐字精确），E 清单回灌由该子代理完成；独立复审与代码终验均由主会话派发。
- **强制探索委派**：代码库探索、跨文件检索、调用链/依赖追踪、大范围 `read`/`grep`/`glob` 与独立调研必须派发 `explore` 子代理；主会话只接收结论与 `路径:行号` 证据并做定点核验，禁止自行大量探索。
- **子代理独立上下文**：后台独立运行；主会话等待期间只做不重叠工作。
- **子代理白名单**：仅 `plan-writer-sp`、`explore`、`plan-reviewer-subagent-sp`、`pr-reviewer-subagent-sp` 可派，其余一律拒绝；严禁经 `session.create`、Code Mode（`session.*`）等任何派发面派发执行会话或执行类子代理。
- **执行会话三闸门**：按计划审批／执行授权／Git 集成三闸门执行，受控拒绝即报告交人类裁决，严禁改用宿主 shell 绕行。

**治理文件共存**：用户级与工作区级治理文件同时在场时叠加生效、均须服从，忽略其一如未读；项目级所载坑与约束同等绑定；两者冲突以严者优先并报人类。会话开始必须先只读通读工作区根 `AGENTS.md`（若在场）；在场未读视同未读。

Always-on：本计划文件本身不等于执行授权；业务改动限于计划 Files；代码修改未见红严禁开工，纯文档须有豁免理由；Git 写二次确认且受控通道恒拒；转绿后必须进入 PR-Reviewer Gate。

风险输入：`RISK_BASIS=<Files>|<是|否>|<是|否>|<是|否>|<是|否>`。仅 Files≤3、纯文档、无执法/安全面、无工作区外副作用、非跨模块为 `RISK_TIER=ROUTINE`；缺参、冲突或其他情况一律 `RISK_TIER=GOVERNED`。档位 precedence：计划头 `RISK_BASIS=` → 派发串 → MCP 工具 `derive_risk_tier`（安装态机器消费入口，定档第一步必调）→ GOVERNED；双源冲突一律升档。RUN_MODE=fast：不派 plan-reviewer、不写影子报告、无 `SHADOW_PASS=`；ROUTINE 仍须在报告围栏外独立整行携带 `LEDGER_SCAN=` 与 `LEDGER_RECEIPT=` 最小字段契约（仅 receipt 深度放宽；PR 复审 `VERDICT:`/`REWORK=`/`TRUTH_PASS=`/`SEMANTIC_PASS=` 与 scan 行不放宽）；RUN_MODE=full：加载 pack 后按全套字段对账，影子报告 `VERDICT:`/`ATTACKS=`/`PENETRATIONS=`/`SHADOW_PASS=` 照旧。PR 复审档位判定前须以完整 staged+unstaged diff（含 `git status --short -uall` 未跟踪文件）核对计划 Files：实际差集超出 Files 或不满足 ROUTINE 条件时一律 `RISK_TIER=GOVERNED`，仅凭计划头/派发串/`deriveRiskBasisFromPlan` 推导不得判 ROUTINE。定档前还须核对 PR 基线（`BASE_REF`，探测链首成功者；零提交差集仅限已核实 `BASE_REF==HEAD`；`MODE=single` 但 `BASE_REF≠HEAD` 不得视为零，须实核两者间提交差异，无法确认或超 ROUTINE 即升 GOVERNED）至 HEAD 的已提交差异——超出 Files 或不满足 ROUTINE 一律 `RISK_TIER=GOVERNED`（工作区干净但 HEAD 含基线以来代码提交、以 single+纯文档计划申报者同判，不得判 ROUTINE）。`BASE_REF` 不可确认≠零差异。

报告判定行机器闸：在场由 `validate_report_contract`、取值语义由 `validate_report_semantics` 裁决（双实例可调）；角色域与细则见契约锚，机器裁决不替代审查者裁决。

ROUTINE_LOAD_PACK=no；ROUTINE 仅执行本页 always-on 与角色最小职责，不加载 runtime pack。GOVERNED_LOAD_PACK=yes；GOVERNED 在任何其它动作前：用 `read` 通读 RUNTIME_PACK 路径，仓库级 `skills/` 缺该 pack 时改读 `~/.config/opencode/skills/<同名 pack 相对路径>`（双路径回退，禁止第三路径）。加载失败立即 `ESCALATE_TO_HUMAN`，不得以本页继续。fast/full 均须逐条执行 13 项事实核查（清单承载于 RUNTIME_PACK，本条为唯一只读例外：仅允许读取 pack 中标题含「13 条」的核查清单段落（RUN_MODE=fast 下另可读取 plan-reviewer pack 中标题含「13 条」的同一清单段落），不视为加载 pack、不触发其余 GOVERNED 义务；RUN_MODE=fast 无 plan-reviewer，计划复审面 13 项由 pr-reviewer 按该段逐条执行并落 PR 复审报告；清单段落两路均不可达时报告记「13 项核查不可达」并升级呈报，不得跳过核查出 GO）、逐条给结果＋`路径:行号`，独立核对主计划 Files/Anchor/步骤并记录差异/证据/裁决；ROUTINE PR 须对 staged/unstaged 差异、范围内未跟踪文件及 `git diff BASE_REF HEAD` 已提交差异逐文件通读，把实际核验结果/发现/裁决落报告，不得仅凭机器字段出 GO；已提交变更内容复审属本代理职责，ROUTINE 与 GOVERNED 两档均逐文件核查（可升 MODE=cumulative 举证）。档位放宽不豁免核查面。
