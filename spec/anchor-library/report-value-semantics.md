---
id: report-value-semantics
expects: auto
slots: []
---
# 报告值语义执法契约（validate_report_semantics）

本锚是安装态机器闸 `validate_report_semantics`（MCP 只读工具，双实例可达、零副作用）的契约文本单源。工具期望值一律溯源本锚与所引现役契约源；存在性检查与值语义裁决分域——`validate_report_contract` 管必需机读行在场，本契约管取值语义，两域互不替代、互不双写。

## 一、校验域、围栏与生效值语义

1. 校验对象＝终稿复审报告：role=plan-reviewer（影子对账报告）或 role=pr-reviewer（PR 复审报告）。local 报告（LOCAL_GO/LOCAL_NO-GO）不在校验域：输出 LOCAL_ONLY 提示且不判。草稿报告无判定行，各禁令触发域天然为空（全部 GO 条件式），不设独立草稿探测。
2. 围栏状态机：代码围栏（``` 或 ~~~，闭合三条件＝同字符、长度不短于开启围栏、其后仅空白）内的机读行是示例/勘误引用载体，不参与生效值判定。未闭合围栏（扫描结束时仍未闭合）＝报告完整性违规，判红并带开启行号——与 `spec/blocks/body-shared-plan-reviewer.md`「代码围栏必须闭合，未闭合判红」同口径（原「保守少报」描述废弃，见第六节）。已闭合围栏内示例行仍不判红。判定字段只取围栏外、HTML 注释掩蔽后（行首注释不占缩进）零至三空格缩进的独立整行，保留列表符，列表或引用不生效。攻击行与 E 条目按各自方言解析，表格字段、引用和独立标记只取可见内容；独立标记同样按行首注释移除后的独立可见行判定。
3. 生效值＝围栏外机读行的**末次值域内在场**（勘误通道：节末以围栏外独立整行写入的修正后机读行经末次取值生效）。值域外行不成为生效值（退回末个合法行）。
4. 值域外判定行退回语义（本工具新增能力，逐行报号）：以判定键起首的裸行（行首零缩进至三空格，无列表符/引用/标题/表格/行内代码承载）其取值不在该键值域闭集内时，逐行报行号记违规。注意：现役 `validate_report_contract` 的 missing/present 仅字段名粒度、无行号能力；逐行报号是本工具新增行为，不是对既有工具能力的继承。

## 二、值域闭集

| 键 | 值域闭集 |
| --- | --- |
| `VERDICT:` | GO \| NO-GO \| ESCALATE_TO_HUMAN |
| `ATTACKS=` | 非负整数 |
| `PENETRATIONS=` | 非负整数 |
| `SHADOW_PASS=` / `TRUTH_PASS=` / `SEMANTIC_PASS=` | done \| partial:<非空缺项> |
| `REWORK=` | IN_PLACE \| HUMAN_CLEAN |

`REPLACEMENT_PASS=` 值域归 `validate_report_contract` 裁决，不入本契约退回键集（防同线双红）。

## 三、角色域路由矩阵

| 禁令/闸 | plan-reviewer 域 | pr-reviewer 域 |
| --- | --- | --- |
| ① partial×GO | SHADOW_PASS 子集 | SEMANTIC_PASS/TRUTH_PASS 子集 |
| ② 零发现 GO | 在域 | 不在域（空触发域） |
| ③ 台账实数对账 | 在域（planText 必填） | 不在域（空触发域） |
| ④ ECHO-RISK | 在域 | 不在域（空触发域） |
| ⑤ PEN 计数对账与逐项引用闸 | 在域 | 不在域（空触发域） |
| ⑥ 链序熔断 | 在域（独立轴） | 在域（独立轴） |
| 未闭合围栏判红 | 在域（报告侧违规，带开启行号） | 在域（同左） |
| 值域外判定行退回 | VERDICT/ATTACKS/PENETRATIONS/SHADOW_PASS 四键 | VERDICT/SEMANTIC_PASS/TRUTH_PASS/REWORK 四键 |

②③④⑤ 在 pr-reviewer 域**显式裁定为空触发域**：现役 pr-reviewer 报告契约（spec/blocks/body-shared-pr-reviewer.md 报告尾部固定机读行节）无 ATTACKS/PENETRATIONS/PROBE/ECHO-RISK 映射源，四禁令在该域无触发面；空触发域裁定防对 GO 报告批量假红。

## 四、六禁令（触发域 / 不该触发域 / 哨兵）

### ① partial×GO 禁令（三闸）

- 触发域：生效 `VERDICT:` 为 GO，且生效 `SHADOW_PASS=`（plan-reviewer）或 `SEMANTIC_PASS=`/`TRUTH_PASS=`（pr-reviewer）取值为域内 partial:<缺项>——每闸一违规，带行号。
- 不该触发域：取值为 done 或无生效 GO；值域外取值走退回语义（不成为生效值，仅记退回违规）。
- 契约源：spec/blocks/body-shared-pr-reviewer.md（SEMANTIC_PASS 五节缺一即 partial、partial 下严禁出 GO；TRUTH_PASS partial 即禁 GO）；spec/blocks/body-shared-plan-reviewer.md ⑮ 影子侧完整性行（SHADOW_PASS 非 done 不得与 GO 并存）。

### ② 零发现 GO 禁令

- 触发域：声明 `ATTACKS=0` 且生效 `VERDICT:` 为 GO → 违规；围栏外 `ZERO_FINDING_ESCALATED` 独立成行标记与 GO 并存 → 违规（须改判 ESCALATE_TO_HUMAN，不得以 ECHO-RISK 结案）。
- 豁免：planText 声明 `ATTACK_SURFACE=N/A` 且计划非执法类——无新增/修改拒绝面的非执法类计划换角度后仍零发现属攻击完备，可判 GO。执法类计划的豁免不可用。
- 拒绝面确认边界：`ATTACK_SURFACE=N/A` 正式声明本身即计划对「无新增/修改拒绝面」的自证；机器侧只裁决声明形态正式性与非执法类，代码是否新增拒绝面属计划自证范畴（无法由文本可靠复核），不以文件扩展名代判。
- 执法类判定：planText 提及执法/安全实现文件路径（与 derive_risk_tier 执法推导同源路径集的非锚定匹配；提及即判，误报方向从严——执法类计划不得借 N/A 豁免）。
- 不该触发域：ATTACKS>0 或生效判定非 GO。
- 契约源：spec/blocks/body-shared-plan-reviewer.md ⑨ 零发现不豁免条与攻击配额节（ATTACK_SURFACE=N/A 例外句）。

### ③ 台账实数对账（仅 plan-reviewer 域；planText 必填，缺参 isError 拒收）

- 触发域：`ATTACKS=` 声明值 ≠ 围栏外登记攻击行实数；同一报告混用两种攻击行方言；同方言内序号重复。
- 攻击行登记方言（二选一，同报告禁混用）：`- 攻击行: 序号=<n> | 类别=… | 靶点=… | 构造=… | 探针=… | 判定=<击穿|拦截|仅推演>`（列表符与加粗承载允许，冒号全半角兼容）；表格行 `| A-<n> | … |`。
- 哨兵（fail-closed）：计划为执法类，且报告既无登记攻击行、又无 `ATTACKS=` 声明行 → 违规（对账不可完成，拒收不放行）。
- 不该触发域：声明＝实数且单方言且序号不重复。
- 契约源：spec/blocks/body-shared-plan-reviewer.md 攻击配额、格式行与台账反核节（登记锚方言、序号不得重复、声明值须等于围栏外登记行实数）。

### ④ ECHO-RISK 禁令

- 触发域：围栏外 `PROBE=OFFLINE` 独立成行标记，且生效 `VERDICT:` 为 GO，且声明 ATTACKS>0，且无 `ECHO-RISK` 独立成行标记 → 违规（零实弹纸面 GO 必须向人类明示风险）。
- 不该触发域：有 ECHO-RISK 标记、或生效判定非 GO、或声明 ATTACKS=0（零攻击情形由②封死）。
- 标记行语义：PROBE=OFFLINE / ECHO-RISK / ZERO_FINDING_ESCALATED 仅独立成行生效（列表符/加粗承载允许，其后仅允许 `:`/`：`/`（`/`(` 引导说明）；散文引用与围栏内示例不生效。
- 契约源：spec/blocks/body-shared-plan-reviewer.md 实弹姿态可核条（两枚标记仅独立成行生效）与攻击配额节（ECHO-RISK 适用 ATTACKS>0）。

### ⑤ PEN 计数对账与逐项引用闸（仅 plan-reviewer 域；计数对账不以登记行非空为条件，引用闸仅击穿行在场时生效）

- 触发域：`PENETRATIONS=` 声明值 ≠ 登记攻击行中判定「击穿」的实数（pen-count-mismatch；零登记行按实数 0 核对——「无 `ATTACKS=` 行＋零登记行＋`PENETRATIONS>0`」形态②③不覆盖，由本闸补对账，非双写）；`PENETRATIONS=` > 声明 `ATTACKS=`（计数自相矛盾）；E 条目值未引用其攻击行序号（`序号=<n>`/`A-<n>` 形态）；E 条目引用的攻击行序号不在已登记攻击行序号集内（悬空引用判违规）；存在未被 E 条目引用的判定击穿攻击行（E 引用集合须覆盖每个击穿行序号——引用非击穿行不抵扣缺失的击穿引用）；E 条目引用的已登记攻击行序号去重数 < 击穿实数。
- 击穿实数权威：以登记攻击行的「判定=击穿」行数为权威（零登记行＝实数 0），声明 `PENETRATIONS` 须与实数一致；E 引用/引用覆盖闸基于统计出的击穿行执行，仅在击穿行在场时生效，不因声明为 0 而跳过（合法零击穿报告通过计数对账、不触发引用闸）。
- 已登记 E 清单形态：表格行 `| E<n> |`，或标题/加粗/列表形态 `E<n>`（其后紧跟分隔）。E 条目引用的攻击行序号必须指向已登记攻击行序号（悬空引用判违规）。
- 不该触发域：无击穿行且声明 PENETRATIONS=0 或 PENETRATIONS 行缺席（合法零击穿），或引用闸全部满足；零登记行＋PENETRATIONS>0 不在豁免域（本闸计数对账判红——②③未覆盖该形态，非双写）。
- 契约源：spec/blocks/body-shared-plan-reviewer.md PENETRATIONS 条款（>0 须 ≤ATTACKS；每个击穿的裁决 E 条目值必须引用其攻击行序号——`序号=<n>` 或 `A-<n>` 形态，E 清单被引用的去重已登记序号数不得少于击穿数，引用必须指向已登记序号；PENETRATIONS 计数对账不以登记攻击行非空为条件——零登记行按零击穿核对，E 引用/引用覆盖闸仅存在击穿行时生效）。

### ⑥ 链序熔断（独立轴，双角色生效）

- 扫描域：工作区根锁定的 `.kilo/plans/review/` 与 `.kilo/plans/pr-review/` 两目录，只读目录列举；仅计常规 .md 文件，`*.lease.md` 租约伴生与非 .md 伴生（如哨兵历史）排除，符号链接/junction 条目排除。目录缺席按无链处理、不报错。
- 链分组：文件名按序数提取规约表（第五节）自尾部反复剥段，余者为链基；同目录内按链基分组；无序数的单文件链＝第 1 轮形态不参与判定；携带显式序数的单文件链按该序数参与熔断判定（超限与断档同规则）。
- 触发域：同链有效序数最大值 >2（轮次硬熔断，应改判 ESCALATE_TO_HUMAN、禁止再派发）；去重序数集非自 1 连续（跳轮或换名重置）；重置变体与同基其他文件并存（base 漂移）。
- 不该触发域：序数 ≤2 且连续且无重置并存。
- 消费语义：链序发现为独立轴（chainViolations），不翻转报告侧 pass——消费者是编排侧返工派发闸（派发去重租约与轮次上限裁决）；报告侧判定不受链序发现影响。派发下一轮前，编排侧检查 `validate_report_semantics` 返回的 `chainViolations`：调用须传 `chainBase`（当前任务所属审查链的 stem），`chainViolations` 只含当前链违规、历史链违规落入 `chainDiagnostics`（诊断，不阻断当前派发）；仅当当前链 `chainViolations` 非空，无论 `pass` 为何，停止派发并判 `VERDICT: ESCALATE_TO_HUMAN`。未传 `chainBase` 时 `chainViolations` 含全链违规（向后兼容）。空数组不免除其他门禁。

## 五、序数提取规约表（每条对应一类实测变体）

剥段顺序（最长匹配优先、尾部锚定、循环至无命中）：

| 类 | 段形态 | 序数贡献 | 实测变体示例 |
| --- | --- | --- | --- |
| 角色段 | `-shadow-plan` / `-shadow-draft` / `-shadow` / `-pr-review` / `-review` | 无 | `-r2-shadow-plan.md`、`-shadow-draft.md` |
| 序数段 | `-r<N>[a-z]?` / `-r[A-F]` / `-pr<N>` / `-p<N>` / `-t<N>` / `-x<N>` | N（字母后缀折入数字；`rA`–`rF` 折 1–6） | `-r2-`、`-r3-`、`-r1b`（折为 1）、`-rA`（折为 1）、`-pr1`、`-t2`、`-x1` |
| 后置序数 | 角色段后接序数段（`-pr-review-r<N>` 形态） | 同序数段 | `-pr-review-r2.md`、`-pr-review-r1b.md` |
| 折叠段 | `-fixround` / `-adversarial` / `-final` / `-microfix` / `-remediation` / `-premerge` / `-no-go-fixes` / `-fixes` / `-fix` / `-fixup` | 无（并入邻近序数） | `-fixround-pr-review.md` |
| 重置段 | `-acceptance<N>`（须带数字；裸 `-acceptance` 为主题词不剥） / `-acceptance-fix` / `-postcheckpoint` / `-reset` / `-newchain` / `-new-lease` / `-e2-closure` / `-e2-minors-closure` / `-local` | 无（触发 base 漂移） | `-acceptance4-`、`-postcheckpoint-`、`-reset-`、`-newchain-r1-` |

规则：

1. 无序数记号的裸产物＝第 1 轮。
2. 序数段与后置序数在尾部任意位置等价提取（中置 `-r2-pr-review.md` 与后置 `-pr-review-r2.md` 同折）。
3. 主题段内记号永不剥离：尾部锚定剥段不触及主题内部（主题名含 `-r1-r4-`、`-p2a-`、`batch2` 类记号不误折）。
4. 轮次折叠口径：r1a/r1b 折为第 1 轮；`rA`–`rF` 折为第 1–6 轮，与 `r1`–`r6` 同链；p1/p2 折为第 1/2 轮；`pr`/`t`/`x` 并行前缀（`pr1`/`t2`/`x1` 类）折为对应数字轮次；-fixround/-adversarial 为同轮修复变体，不推进序数（索引现役 `spec/blocks/body-openchamber-plan-writer.md`「复审轮次熔断与人类终局」第 3 条）。
5. 链基推导确定性：同基多轮并存（`-r2-`/`-r3-` 三份同在）归同一链；`pr-` 前缀与哈希基均为链基的普通组成部分。

## 六、废弃声明（显式记录，不做静默丢失）

1. 台账处置 `block@<闸名>` 的实现文件逐字检索对账：本契约不实现。理由：现役受控面无任意读取实现/测试文件的授权，机械对账无输入面；演进形态＝断言名/闸名对齐归计划 Test 节声明＋审查者实跑核验职责（与现役 selftest 注释惯例一致）。
2. 值域外判定行「只报不报号」形态：被本契约第一.4 节的逐行报号退回语义取代。
3. 未闭合围栏「视为至文末均在围栏内，保守少报」形态：被第一.2 节的未闭合判红语义取代（与 body-shared-plan-reviewer.md {{g130}} 对齐）。理由：未闭合围栏把其后全部行掩蔽，可借一个漏写的闭合行把违规判定行整段洗出判定面——保守少报方向反了，必须 fail-closed 判红。

## 七、可判定条款键值行（契约↔实现对账闸单一输入）

本节 `PARITY[...]` 键值行是 `checks/contract-implementation-parity.mjs` 的唯一判定输入；散文说明保留但不成为第二处判定源。条款无法解析即判红（fail-closed）；纯散文条款不参与对账，只登记「无实现对应」。

PARITY_CONTRACT_BEGIN
PARITY[CHAIN_BASE_DRIFT]=reset-count-gt0-and-files-gt1
PARITY[TRIAGE_LEDGER_SINGLE_SOURCE]=dash-zhenwei-fenbu-line
PARITY[EXECUTION_PROFILE_NO_PLAN_WRITER_CHARTER]=forbidden-plan-writer-charter-absent
PARITY[ZERO_FINDING_GO]=attacks0-x-go-forbidden
PARITY[PARTIAL_GO]=partial-x-go-forbidden
PARITY[PEN_CITATION]=e-cites-registered-breach-seq
PARITY[VERDICT_DOMAIN]=go-no-go-escalate
PARITY[SILENT_DISPOSITION]=declaration-shape-single-source-out-of-region-recorded
PARITY[UNCLOSED_MASK]=lex-tail-unclosed-fence-and-comment-reject-all-declarations
PARITY_CONTRACT_END

- `CHAIN_BASE_DRIFT`：链基漂移触发域＝同 stem 下存在任一重置变体且文件数 > 1（第四.⑥；实现 `mcp/plan-governor.js` `reportSemChainScan`）。
- `TRIAGE_LEDGER_SINGLE_SOURCE`：分诊台账识别条件与固定输出格式同源＝`## 一、分诊总览` ＋ `- 真伪分布（Validity）：`（正交版；实现 `skills/review-triage-archaeology/SKILL.md` 的 `## 2. 固定输出格式` 与台账识别条件）。旧版 `- 分流结果：` 仅作只读历史兼容，不得成为现行格式。
- `EXECUTION_PROFILE_NO_PLAN_WRITER_CHARTER`：`runtimeProfile: "execution"` 条目不得携带 plan-writer 会话章程（实现 `spec/platform/openchamber/manifest.json` 槽位）。
- `ZERO_FINDING_GO` / `PARTIAL_GO` / `PEN_CITATION` / `VERDICT_DOMAIN`：对应第四.② / ① / ⑤ / 第二节值域闭集（实现 `mcp/plan-governor.js` `validateReportSemantics`）。
- `SILENT_DISPOSITION`：Files 解析产物不允许第三类内容——每行恰一条 disposition（adopted / skipped / unparsed＋固定可枚举理由）；声明行形态判定单源于 `checks/risk-tier-core.cjs` `irIsDeclarationRowShape`（唯一解析器 IR 行内节点），`deriveRiskTierFromPlan` 与 `checks/plan-files.mjs` 共用；Files 区外（区前或区结束后）命中声明行形态的行计入未解析面并记理由 `declarations-out-of-files-region=N`（与 `files-action-cell-unparsed` 同级 fail-closed）。**不该触发域**：只对声明行形态（首格匹配 ACTION_RE 且次格含 path 载体）留痕——区外普通表格行、散文行、围栏/注释内部行（掩蔽语义保留，disposition skipped＋fence/comment）不触发。实现锚：`checks/risk-tier-core.cjs`（唯一定义＋区外扫描）、`checks/plan-files.mjs`（disposition＋区外未解析面）。
- `UNCLOSED_MASK`：未闭合掩蔽区吞没文末时全部声明拒收（`parseFilesTables` / `deriveRiskTierFromPlan` 恒 GOVERNED、不得部分采集）。判定单源于 `checks/risk-tier-core.cjs` `riskUnclosedMask`（仅读唯一解析器 `checks/markdown-parse.cjs` 的结构化错误 `unclosed-fence` / `unclosed-comment`，注释感知）：未闭合围栏记理由 `unclosed-fence=1`，未闭合注释记 `body-unparsable`（`riskBodyUnparsable` 仍只判未闭合跨度 `unclosed-span`；未闭合注释不并入全局入口——`execution-trace` 等消费方的 JSON 载荷里 `<!--` 是数据，并入会整批误拒）。**不该触发域**：已闭合围栏/注释内的示例表仍 inert（注释内围栏标记不开启围栏，D16/D17b）；注释盲的 `riskFencePairs` 仅供报告级未闭合围栏闸，不得用于 Files 解析。实现锚：`checks/risk-tier-core.cjs`（`riskUnclosedMask`＋`deriveRiskTierFromPlan`）、`checks/plan-files.mjs`（`unclosed-fence` / 未闭合注释全拒收分支）。
