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

console.log(failures === 0 ? 'INSTALL-TOOLKIT-SELFTEST ALL OK' : 'INSTALL-TOOLKIT-SELFTEST FAILURES=' + failures);
process.exit(failures === 0 ? 0 : 1);
