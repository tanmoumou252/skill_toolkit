# openchamber：四代理人格计划流水线

OpenChamber（基于 OpenCode 的桌面客户端）是唯一的四代理人格客户端：`build` 主代理（`mode: primary`）作为唯一派发者与执行代理负责编排与获批计划的执行，子代理 `plan-writer-sp` 负责计划起草与回灌（只起草、回灌、回报），两份复审子代理分别负责落盘计划独立复审、未提交 diff 对抗式审查，解决原生计划产物不落盘与批准即执行问题。

## 职责边界

- 负责：主会话唯一派发与执行（build 主代理）、计划起草与回灌（子代理 plan-writer-sp，由主会话派发）、落盘计划独立复审（plan-reviewer-subagent-sp）、未提交 diff 对抗式审查（pr-reviewer-subagent-sp）、探索委派纪律与三闸门分离。
- 不负责：命令黑白名单（单源维护于 `mcp/plan-governor.js`）；通用授权语义（见 `skills/plan-file-first`）。

## 核心入口

- always-on 约束与编排纪律: `AGENTS.md`
- 主代理（执行与派发）: `agents/build.md`（`mode: primary`）
- 子代理计划起草与回灌: `agents/plan-writer-sp.md`（`mode: subagent`）
- 计划复审: `agents/plan-reviewer-subagent-sp.md`
- 代码终验: `agents/pr-reviewer-subagent-sp.md`

## 消费/调用约定

- 派发工具为 `subagent`（参数 `agent`），不是 `task`；四代理人格类型名须逐字精确（`plan-writer-sp`、`plan-reviewer-subagent-sp`、`pr-reviewer-subagent-sp`），严禁近似替换；探索与独立调研由主会话派发内置 `explore` 子代理。所有子代理均由主会话（`build`）经 `subagent` 工具派发为 child session，子代理不得再派发；主人格会话内不切换人格（OpenCode 切换不重注入工具面，派发＝新会话从头注入）；计划撰写权专属 plan-writer-sp，主会话不内联撰写。主会话（`build`）不得读取 `~/.config/opencode/agents/*.md` 子代理人格文件。
- 宿主原生工具名为 `read`、`glob`、`grep`、`shell`、`edit`、`write`、`question`、`skill`；MCP 工具名为 `plan-governor-<instance>_<tool>`（主实例 `plan-governor-main_<tool>`，子实例 `plan-governor-subagent_<tool>`）。
- 四份代理的 frontmatter 使用 `permissions` 列表，每项形如 `- action: <工具名或通配>` / `resource: "*" | <代理名>` / `effect: deny|allow`。`build`：`execute`、`session.*` 均 `deny`；`shell` 默认放行（首条 `resource: "*"` 为 `allow` 基线），其后按后匹配优先挂 `deny` 黑名单——键集与 `mcp/plan-governor.js` 的 `DENY_KEYS`/`FORBIDDEN_KEYS` 同源派生（永不放行清单），并剔除生成器 `SHELL_DENY_EXCLUDE` 排除集（10 个 git 写键 `git add/commit/push/reset/checkout/stash/clean/restore/apply/switch` 回默认放行面，执行受 `build` 正文内联的四条件两道授权纪律约束；`git difftool*` 保留在黑名单），黑名单之外的终端命令放行，结构面命令（复合链、重定向、变量展开、壳包装、外部进程派生参数）仍经 `plan-governor-main_exec_guarded_command` 受控通道执行；`edit`、`write` 放行（获批执行阶段由 `build` 直接改业务源码）；`read` 允许 `*` 但在其后以最后匹配 `deny` `~/.config/opencode/agents/*` 与 `~/.config/opencode/agents/*.md`，再尾置精确 `allow` 自身 `~/.config/opencode/agents/build.md`（供 build 自检安装态）；`subagent` 先 `*` 与 `general` `deny`，再只 `allow` `explore`/`plan-writer-sp`/`plan-reviewer-subagent-sp`/`pr-reviewer-subagent-sp` 四个白名单目标；`plan-governor-main_*` 放行受控终端、受控写、租约与校验类，沙箱两件未在 frontmatter 声明（宿主 allow-by-default 故可用，断言见 `checks/build-agents-selftest.mjs` 的 `openchamber-build-permission-contract`），`plan-governor-subagent_*` 通配 `deny`。三份 `-sp` 子代理：`shell`、`edit`、`write` 逐项 `deny`，对侧实例通配 `deny`，且各以 `subagent` `resource: "*"` 显式 `deny` 封死任何子代理派发权——`plan-writer-sp` 仅保留 `subagent` 的 `resource: "*"` 与 `resource: general` 两条 `deny`，无任何 `allow`。
- 产物按目录分流：主计划 `.kilo/plans/`、独立影子对比计划 `.kilo/plans/review/`（以 `-shadow-plan.md` 命名）、代码审查报告 `.kilo/plans/pr-review/`、测试证据与前置基线证据 `.kilo/plans/test-evidence/`。

## 平台方言与权限语义（宿主实核）

- **配置通路**：全局配置为 `~/.config/opencode/opencode.json`；agent 人格落位 `~/.config/opencode/agents/`；技能落位 `~/.config/opencode/skills/`；工作区根 `AGENTS.md` 会被 OpenChamber 自动注入会话，用户级回退为 `~/.config/opencode/AGENTS.md`。
- **工具面分界**：`mcp.servers` 条目进入原生工具面（每工具一张独立调用卡）；`codemode: false` 排除出 Code Mode 目录；旧平铺键仅进入 Code Mode 目录。WebUI 面板对每个 MCP 有单独开关，关了再开等效重启（无需重启应用），切换后工具面秒级热重载。
- **终端 shell 列表**：OpenChamber 的 终端 Shell 按系统已安装的 shell 显示——Windows 下至少出现 Windows PowerShell、PowerShell、Git bash、sh、cmd、dash 等条目；「Windows PowerShell」条目对应 PowerShell 5.1 而非 7，选用时按条目名确认版本。
- **权限语义**：`permissions` 的 `effect` 常用 `allow|deny`；宿主 UI 另有「询问」选项，其对应的 effect 语义未经实核，本仓配置不使用。`deny` 是宿主层工具不可见（注册期过滤，调用无法构造、零服务端往返），不是报错式拦截；agent 未显式 `deny` 的 MCP 工具默认放行（allow-by-default），显式 `allow` 冗余但无害。
- **Code Mode 封死**：`execute` 是 Code Mode 总闸动作，官方语义 `deny` 即移除 Code Mode 并直接列出其工具；四份代理一律 `execute` deny，封死 `session.*` 等不可见会话派发面。`edit` deny 已覆盖 `edit/write/patch` 三工具；列表中宿主未定义的其他 action 条目为无害 no-op。
- **双保险（宿主过滤是 UX 层收敛，不是信任边界）**：agent frontmatter 工具白名单负责收敛宿主可见面；服务端实例身份闸、路径锁、黑名单与恒定最严档终端执法独立于宿主权限面仍生效。`allow ≠ 无限权`：宿主暴露之后服务端仍按策略执法（只读放行 / 写面身份闸 / 黑名单），两层各自独立生效。
- **审计盲区**：被宿主 `deny` 的尝试在服务端审计日志中不可见（从未到达服务端），不能把服务端审计日志当作宿主层拦截的全量证据；安装态验收须实测工具不可见。

## 生效方式（唯一权威安装说明）

1. **工作区入口**：将本目录的 `AGENTS.md` 放到目标工作区根目录（OpenChamber 会把它作为工作区级 `AGENTS.md` 自动注入主会话）。若不按工作区放置，可复制到用户级回退路径 `~/.config/opencode/AGENTS.md`。本目录的 `AGENTS.md` 与 `agents/` 下文件为编译产物（由 `node checks/build-agents.mjs` 从 `spec/blocks/` 与 `spec/platform/openchamber/manifest.json` 生成，头部带 GENERATED 版本戳）；修改必须改 `spec/` 后重生成，不得直改本仓产物。
2. **代理**：将 `agents/` 下四份文件（`build.md`、`plan-writer-sp.md`、`plan-reviewer-subagent-sp.md`、`pr-reviewer-subagent-sp.md`）复制到用户级目录 `~/.config/opencode/agents/`（保留文件名）。`build.md` 为 `mode: primary` 主代理，其余三份为 `mode: subagent` 子代理；所有派发由 `build` 主会话经 `subagent` 工具完成。`~/.config/opencode/opencode.json` 的 `"experimental": { "subagent_depth": 1 }` 即可满足主会话单层派发（无深度 2 链路，子代理不再派发）；若宿主默认已为 1 则无需改。宿主 `default_agent` 可指向本包 `build`（不要把 `default_agent` 指向 plan-writer-sp）。**覆盖提醒**：同名 `~/.config/opencode/agents/build.md` 会覆盖宿主原生 `build` 代理，本包的 `build` 是受限执行代理——`edit`/`write` 放行（获批执行阶段改业务源码），`shell` 默认放行并挂永不放行黑名单、`execute` 不可见（结构面命令走受控命令通道），不可读子代理人格文件、不可经 `session.*` 派发、不可派 `general`；如需原生全开 `build` 的用途，请勿把本包 `build.md` 覆盖到同名路径。
3. **技能与运行包**：将仓库根 `skills/` 下四个 `runtime-openchamber-*` 运行包目录完整复制到 `~/.config/opencode/skills/`（保留各包内的 `SKILL.md`）；其他通用技能按需复制到 `~/.config/opencode/skills/`。`GOVERNED` 档加载器先按 `RUNTIME_PACK=skills/runtime-openchamber-<role>-governance/SKILL.md` 读取仓库级路径；仓库级 `skills/` 缺失该 pack 时回退读取 `~/.config/opencode/skills/runtime-openchamber-<role>-governance/SKILL.md`（双路径回退，禁止第三路径）。
4. **MCP 双实例注册**：在 `~/.config/opencode/opencode.json` 写入以下配置。把 `<node.exe 路径>`、`<repo>`、`<bash 路径>`、`<pwsh 路径>` 替换为实机绝对路径；`command` 为数组（第一项为 node 可执行文件绝对路径，第二项为 `mcp/plan-governor.js` 绝对路径），环境变量键名为 `environment`，两实例均使用 `MCP_WRITE_MODE: "all"`。片段逐字可执行：

```json
{
  "mcp": {
    "servers": {
      "plan-governor-main": {
        "type": "local",
        "command": ["<node.exe 路径>", "<repo>/mcp/plan-governor.js"],
        "environment": {
          "MCP_ROLE": "main",
          "MCP_WRITE_MODE": "all",
          "MCP_GIT_BASH": "<bash 路径>/bin/bash.exe",
          "MCP_PWSH": "<pwsh 路径>/pwsh.exe"
        },
        "disabled": false,
        "codemode": false,
        "timeout": {
          "catalog": 600000,
          "execution": 600000
        }
      },
      "plan-governor-subagent": {
        "type": "local",
        "command": ["<node.exe 路径>", "<repo>/mcp/plan-governor.js"],
        "environment": {
          "MCP_ROLE": "subagent",
          "MCP_WRITE_MODE": "all",
          "MCP_GIT_BASH": "<bash 路径>/bin/bash.exe",
          "MCP_PWSH": "<pwsh 路径>/pwsh.exe"
        },
        "disabled": false,
        "codemode": false,
        "timeout": {
          "catalog": 600000,
          "execution": 600000
        }
      }
    }
  }
}
```

同一 `opencode.json` 的子代理深度配置：主会话单层派发即可，`subagent_depth` 无需设为 2（若已显式设为 2 也可保留，三份 `-sp` 子代理的 `subagent` 权限仍全部为 `deny`，不会真的发生二次派发）：

```jsonc
{
  "experimental": {
    // OpenCode 2.5.x 默认即为 1（单层派发）；四人格拓扑不要求深度 2 链路
    "subagent_depth": 1,
  },
}
```

写入后重启宿主或 WebUI 开关关了再开等效生效。

5. **使配置生效**：保存 `~/.config/opencode/opencode.json` 与 agent/skill 文件后重启 OpenChamber（或在 WebUI 面板把对应 MCP 开关关了再开，等效重启），确认两实例 MCP 与四份代理产物（`build` 为 `mode: primary`，三份 `-sp` 为 `mode: subagent`）实际加载。

### 部署参数坑

- **非标准安装位须钉三条路径**：git/pwsh/node 不在标准安装位时，信任闸只认标准安装位——不钉 `MCP_GIT_BASH` 会回落 COMSPEC，不钉 `MCP_PWSH` 会静默降级 PowerShell 5.1；`command` 第一项应写 node 绝对路径以免疫 PATH 漂移。三项均钉定后回执「调度 Shell」应实证命中 PortableGit bash 与 pwsh 7，零降级。
- **MCP 请求超时默认仅 5 秒**：受控终端 `timeoutSeconds` 上限为 600 秒，`timeout` 必须显式抬到 `600000`，否则长测试命令会死在客户端侧。

### 为什么必须用 `MCP_WRITE_MODE=all`

OpenChamber 的请求级不携带 `runtime_scope` 载体（`com.zcode/request-context` 为 zcode 专属键名），`sub` 档依赖该载体区分主/子身份，无法可靠落地，且 `sub` 档下主实例受控写会被全拒；`all` 档以服务端实例身份为唯一锚（`main` 实例写计划与证据、不写 `review/` 或 `pr-review/`；`subagent` 实例仅写 `review/` 与 `pr-review/` 复审报告面，根级计划与 `test-evidence/` 一律拒绝），且服务端实例身份闸在 `all` 档仍执法。因此 `MCP_WRITE_MODE=all` 是 OpenChamber 唯一可行档；该键逐字敏感，非逐字 `all` 会回落 `sub` 导致身份判定失配。

### 安全边界与策略叠加面

- 宿主 `permissions` 的 `deny` 只作用于该代理的工具注入面；未显式 `deny` 的 MCP 工具默认放行，宿主权限层不能替代服务端执法。服务端实例身份闸、路径锁与受控终端最严档执法独立于宿主权限面，二者叠加生效；三份 `-sp` 子代理的宿主原生 `shell`/`edit`/`write` 逐项 `deny`，`build` 的 `edit`/`write` 放行、`shell` 为默认放行加永不放行黑名单再减生成器 `SHELL_DENY_EXCLUDE` 排除集（十个 git 写键回默认放行面，执行受 `build` 正文内联的四条件两道授权纪律约束；`git difftool*` 保留在黑名单；黑名单只覆盖命令前缀形态，复合命令在宿主层不被拦，宿主层不是信任边界），但该盲区依赖宿主正确执行 frontmatter，安装态验收须实测工具不可见。
- 写面身份闸（`all` 档）双向生效：`main` 实例写 `review/` 被服务端拒（`[main-report-surface-denied]`），`subagent` 实例写根级计划与 `test-evidence/` 被拒（`[受控写拦截]`），均在写盘前拒绝、零文件产生。
- **跨宿主策略叠加面**：MCP 策略文件固定在用户级 `~/.config/kilo/governor-policy.json`（与 `~/.config/kilo/policy-key` 配对 HMAC 签名），同机所有宿主（含 OpenChamber）拉起的同一 MCP 进程都会加载它。该文件是机器级叠加面：`customAllow` 中写入 `"*"` 会匹配所有非 Git 命令（`echo`/`node --version`/`ver`/`dir` 等非 Git 灰区实测放行），实质改变「灰区恒拒」契约；subagent 的 `[子代理越权阻断]` 仅对策略未覆盖命令生效；Git 面不受策略扩张（`git remote -v` 仍被 `[Git只读闸拦截]`）。禁止写入 `"*"` 通配规则，也不要混入仅针对 Kilo 的规则。

### 安装态端到端验收（预写，不作本仓开发门禁）

以下验收在完成安装并由宿主实际加载后单独执行；未执行时标记「安装态未验证」，不得用本仓开发态 selftest 冒充安装态通过。

1. 核对 `~/.config/opencode/agents/` 四份代理（`build.md` 与三份 `-sp`）、`~/.config/opencode/skills/runtime-openchamber-*` 四个运行包与 `~/.config/opencode/opencode.json` 双实例注册在场；重启宿主或经 WebUI 开关等效重启后确认 MCP 工具面秒级热重载、两实例工具可见。
2. 以 `build` 主代理开启会话，实测 `build` 不可见 `~/.config/opencode/agents/*.md`（尝试读取任一人格文件被宿主拒绝/不可见），且 `build` 具备 `subagent` 白名单派发权与 `edit`/`write`、`shell` 默认放行加永不放行黑名单再减生成器 `SHELL_DENY_EXCLUDE` 排除集（实测 `git status` 与普通命令可用，黑名单命令如 `git difftool`/`rm` 被宿主拒绝；`git add` 等 git 写键放行，执行受 build 正文内联的四条件授权纪律约束，验收记录授权口径；同时记录未列黑名单命令的终局决策是放行还是询问）、无 `execute`/`session.*`，结构面命令经 `plan-governor-main_exec_guarded_command` 受控通道执行；再以 `build` 分别实测可派 `plan-writer-sp`、`plan-reviewer-subagent-sp`、`pr-reviewer-subagent-sp` 与 `explore` 四目标。
3. 主会话派发 `plan-writer-sp`，确认 child session 内 `plan-governor-main_*` 可见可用（受控写落盘成功）、`plan-governor-subagent_*` 不可见；实测三份 `-sp` 子代理均无 `subagent` 派发权（`plan-writer-sp` 不可再派复审或 `explore`，两份复审子代理亦无派发权），且仅可见本角色实例工具、`shell`/`edit`/`write` 不可见。
4. 由 plan-writer-sp 子代理经 `plan-governor-main_write_scoped_file` 将计划物理落盘到 `.kilo/plans/`（child session 内 main 实例可见性即本单核心验收点），确认受控写成功；验证主实例写 `review/` 被服务端拒绝、子实例写根级计划与 `test-evidence/` 被拒，并核对被拒后盘面零文件产生。
5. 分别跑一次 ROUTINE 与一次 GOVERNED 流程，核对 `RUNTIME_PACK` 双路径加载、报告必填字段与闸门裁决；核对策略叠加面下 `git remote -v` 仍被拒，并记录宿主是否在服务端审计日志中缺失被宿主 `deny` 的尝试（审计盲区）。
6. 如实记录宿主版本、实际命令、退出码与关键输出（证据八类字段）；跑不动标「未验证」，不得伪造 Exit 0。

## 计划呈报后即停止

plan-writer-sp 子代理完成起草或回灌后即向父会话回报（计划路径＋一句话目标＋分批摘要＋三闸门声明＋交接要点：执行顺序约束、已知坑、已验证结论——写在呈报消息里，不落盘交接文档）；复审与回灌轮次由主会话（`build`）派发推进。终稿复审 GO 后，主会话向用户呈报终稿并随即停止本轮；执行方式由用户在宿主侧自行决定（如以 `build` 人格新开会话发送「执行此计划」，由 `build` 经受控通道执行）。

本平台不派发执行会话、不设审批提问菜单：API 派发的会话在用户主面板不可见，弱模型执行代理有越权与治理脱缰风险；宿主亦无 kilocode 式「退出计划自动交接」工具，如需要由用户自行开发。

## 注意事项与暗坑

- `build` 的 `shell` 默认放行并以 `mcp/plan-governor.js` 的 `DENY_KEYS`/`FORBIDDEN_KEYS` 减生成器 `SHELL_DENY_EXCLUDE` 排除集（十个 git 写键回默认放行面，执行受 `build` 正文内联的四条件两道授权纪律约束；`git difftool*` 保留在黑名单）为黑名单、`execute` 已 `deny`，结构面命令一律经 `plan-governor-main_exec_guarded_command` / `plan-governor-subagent_exec_guarded_command`；`build` 的 `edit`/`write` 放行，获批执行阶段由 `build` 直接改业务源码，计划与报告落盘走受控写工具；三份 `-sp` 的 `edit`/`write`/`shell` 仍逐项 `deny`。
- 四份代理均无宿主计划模式退出工具：经 OpenCode 2.5.1 实核，宿主未注册任何 `plan_exit`/`exit_plan` 类工具；官方 `plan` 代理为只读规划代理（仅可写 `~/.opencode/plan`），退出计划模式只能由宿主切换会话代理（OpenChamber UI：Tab 循环 `cycle_agent` 或代理选择器，底层为 `session.switchAgent`）。本平台计划撰写权归 `plan-writer-sp` 子代理（`mode: subagent`、由主会话派发；可写计划、不派发复审，区别于官方只读 plan 代理），交付方式为口头呈报加计划文件路径。
- 主会话 `AGENTS.md` 的 `law3_tracks` 承载派发去重租约四项义务：派发去重租约、写后立即回读核验首行、严禁复用固定字面量、全局 guard 与目标租约取得受同一 guard 锁保护；派发前调用 `plan-governor-main_lease_acquire`，释放调用 `plan-governor-main_lease_release`。
- 修改 `~/.config/opencode/opencode.json` 前先备份（曾观察到 `.openchamber.backup` 形态的备份文件，产生方未定案）；外部脚本改后须回读核验原文。
- 产物目录注意定期归档，勿把租约或临时报告当作长期状态。
