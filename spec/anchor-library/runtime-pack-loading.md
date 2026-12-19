---
id: runtime-pack-loading
expects: auto
slots: []
---
四平台按需加载器从 `spec/governance-schema.json` 的 `platformLoaders`/`toolInvocation` 派生：kilocode 调 `skill(name)`，codebuddy 调 `use_skill(name)`，zcode 用 `Read` 通读 `RUNTIME_PACK` 路径，openchamber 用 `read` 通读 `RUNTIME_PACK` 路径（仓库级 `skills/` 缺 pack 时回退 `~/.config/opencode/skills/<同名 pack 相对路径>`，双路径回退禁第三路径）。ROUTINE 仅凭入口 always-on 执行，不依赖 pack；GOVERNED 在任何其它动作前必须加载唯一 canonical pack并核对入口与 pack 的 GENERATED hash。工具缺失、路径不匹配、多包、目标非生成 skill 或 hash 不一致均立即 `ESCALATE_TO_HUMAN`，不得以 bootstrap 继续。
