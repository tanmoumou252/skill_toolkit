[CmdletBinding()]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string] $TargetRoot = $HOME,
    # MCP 运行时部署位（建议绝对路径）：显式传入才部署 mcp/plan-governor.js＋mcp/ledger-scan-core.cjs；
    # 宿主 MCP 注册位不由本脚本自动改写（各宿主配置回写行为不一），落盘后由用户对齐注册并重启宿主。
    [Parameter()]
    [string] $McpTargetDir = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ⚠️ 运行行为警告：本脚本一次运行会**同时安装四个客户端**（ZCode / Kilo Code / CodeBuddy / OpenChamber），
#    各自写入 $TargetRoot 下的 .zcode\、.config\kilo\、.codebuddy\、.config\opencode\。即使你只想装其中一个，
#    也会四端全部落盘。脚本面向本地仓库检出后的开发/测试场景，不是生产安装器；
#    生产安装请按 README 的「安装」段只复制目标平台的产物（OpenChamber 以 openchamber/README.md 为唯一权威）。
# 安装语义：每客户端只装本平台 runtime pack 与通用技能；他平台 pack 不落盘。
# 入口守卫：本机 Windows PowerShell 5.1 在混装 PSModulePath 下无法解析 Get-FileHash 等内建命令
# （pwsh7 的 Core 版 Utility 模块目录被 5.1 先行发现但不兼容），必须用 PowerShell 7（pwsh）运行。
if ($PSVersionTable.PSVersion.Major -lt 6) {
    [Console]::Error.WriteLine("需要 PowerShell 7 (pwsh) 运行本脚本：Windows PowerShell 5.1 在本机混装 PSModulePath 下无法解析 Get-FileHash。运行方式：pwsh -NoProfile -File <本脚本路径>")
    Read-Host "按回车键退出..."
    exit 1
}

function Get-FullPath {
    param(
        [Parameter(Mandatory)]
        [string] $Path
    )

    # 按 PowerShell 当前位置（Set-Location 后的 $PWD）解析相对路径，而非进程 CWD；
    # 目标尚不存在时仍可解析（安装目标目录通常稍后才创建）。
    $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    # 确认目标属于文件系统：须在 GetFullPath 归一之前判定——非 FileSystem 提供器路径
    # （如注册表）返回无盘符的提供器相对形态，若先经 GetFullPath 会被静默重锚到进程 CWD。
    if ($resolved -notmatch '^[A-Za-z]:[\\/]' -and $resolved -notmatch '^\\\\') {
        throw "Target path is not on the file system: $Path (resolved to $resolved)"
    }
    $full = [System.IO.Path]::GetFullPath($resolved)
    # 盘符须指向存在的 FileSystem 驱动器（UNC 路径无盘符，跳过此项）。
    $root = [System.IO.Path]::GetPathRoot($full)
    if ($root -match '^([A-Za-z]):[\\/]?$') {
        $drive = Get-PSDrive -Name $Matches[1] -ErrorAction SilentlyContinue
        if ($null -eq $drive -or $drive.Provider.Name -ne 'FileSystem') {
            throw "Target drive is not an existing FileSystem drive: $Path (resolved to $full)"
        }
    }
    return $full
}

function Assert-SourcePath {
    param(
        [Parameter(Mandatory)]
        [string] $Path,
        [Parameter(Mandatory)]
        [ValidateSet('File', 'Directory')]
        [string] $Kind
    )

    $item = Get-Item -LiteralPath $Path -ErrorAction SilentlyContinue
    if ($null -eq $item) {
        throw "Required source $Kind is missing: $Path"
    }

    if ($Kind -eq 'File' -and -not $item.PSIsContainer) {
        return
    }

    if ($Kind -eq 'Directory' -and $item.PSIsContainer) {
        return
    }

    throw "Required source path has the wrong type (expected $Kind): $Path"
}

function Copy-FileChecked {
    param(
        [Parameter(Mandatory)]
        [string] $Source,
        [Parameter(Mandatory)]
        [string] $Destination
    )

    $parent = Split-Path -Parent $Destination
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }

    Copy-Item -LiteralPath $Source -Destination $Destination -Force
    if (-not (Test-Path -LiteralPath $Destination -PathType Leaf)) {
        throw "File copy did not produce the expected destination: $Destination"
    }
}

function Copy-WhitelistedSkill {
    param(
        [Parameter(Mandatory)][string] $SkillsRoot,
        [Parameter(Mandatory)][string] $Destination,
        [Parameter(Mandatory)][string[]] $SkillNames
    )
    foreach ($name in $SkillNames) {
        $src = Join-Path $SkillsRoot (Join-Path $name 'SKILL.md')
        Assert-SourcePath -Path (Split-Path -Parent $src) -Kind Directory
        $dstDir = Join-Path $Destination $name
        if (-not (Test-Path -LiteralPath $dstDir -PathType Container)) {
            New-Item -ItemType Directory -Path $dstDir -Force | Out-Null
        }
        Copy-FileChecked -Source $src -Destination (Join-Path $dstDir 'SKILL.md')
        $sh = (Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash
        $dh = (Get-FileHash -LiteralPath (Join-Path $dstDir 'SKILL.md') -Algorithm SHA256).Hash
        if ($sh -ne $dh) { throw "Copied skill content differs from source: $name" }
    }
}

try {
    $scriptRoot = Get-FullPath -Path $PSScriptRoot
    $residualFailures = 0
    # 仓根向上探测（脚本在 .github/scripts/ 或更深子目录均可运行）：以 skills/ 与 spec/ 双标志定位（跟踪源）。
    $repoRoot = $null
    $probe = $scriptRoot
    for ($i = 0; $i -lt 4; $i++) {
        $probe = Get-FullPath -Path (Join-Path $probe '..')
        if ((Test-Path -LiteralPath (Join-Path $probe 'skills') -PathType Container) -and
            (Test-Path -LiteralPath (Join-Path $probe 'spec') -PathType Container)) {
            $repoRoot = $probe
            break
        }
    }
    if ($null -eq $repoRoot) {
        throw "Repository root not found above script location (expected skills/ and spec/): $scriptRoot"
    }
    $targetRoot = Get-FullPath -Path $TargetRoot

    if (-not (Test-Path -LiteralPath $repoRoot -PathType Container)) {
        throw "Repository root is missing: $repoRoot"
    }

    $sources = [ordered]@{
        ZcodeAgents = Join-Path $repoRoot 'zcode\agents'
        ZcodeAgentsFile = Join-Path $repoRoot 'zcode\AGENTS.md'
        KiloAgents = Join-Path $repoRoot 'kilocode\agents'
        KiloAgentsFile = Join-Path $repoRoot 'kilocode\AGENTS.md'
        CodeBuddyAgents = Join-Path $repoRoot 'codebuddy\agents'
        CodeBuddyAgentsFile = Join-Path $repoRoot 'codebuddy\AGENTS.md'
        OpenChamberAgents = Join-Path $repoRoot 'openchamber\agents'
        OpenChamberAgentsFile = Join-Path $repoRoot 'openchamber\AGENTS.md'
        Skills = Join-Path $repoRoot 'skills'
    }

    Assert-SourcePath -Path $sources.ZcodeAgents -Kind Directory
    Assert-SourcePath -Path $sources.ZcodeAgentsFile -Kind File
    Assert-SourcePath -Path $sources.KiloAgents -Kind Directory
    Assert-SourcePath -Path $sources.KiloAgentsFile -Kind File
    Assert-SourcePath -Path $sources.CodeBuddyAgents -Kind Directory
    Assert-SourcePath -Path $sources.CodeBuddyAgentsFile -Kind File
    Assert-SourcePath -Path $sources.OpenChamberAgents -Kind Directory
    Assert-SourcePath -Path $sources.OpenChamberAgentsFile -Kind File
    Assert-SourcePath -Path $sources.Skills -Kind Directory

    # 预期 skill 清单（fail-loud：漏提交/漏拷任一 SKILL.md 即中止，不静默跳过）。
    $expectedSkills = @(
        'baseline-redlist',
        'branch-surgery',
        'command-delivery',
        'git-commit-msg',
        'lean-readme',
        'plan-file-first',
        'process-ledger-cleanup',
        'pwsh-gnu-bridge',
        'review-triage-archaeology',
        'rework-human-clean',
        'zcode-plan-first'
    )

    foreach ($skillName in $expectedSkills) {
        Assert-SourcePath -Path (Join-Path $sources.Skills (Join-Path $skillName 'SKILL.md')) -Kind File
    }
    # 反向核对（E-10）：磁盘手写技能目录必须 ⊆ 清单，发现清单外手写技能目录即 fail-loud。
    $diskGeneric = @(Get-ChildItem -LiteralPath $sources.Skills -Directory -Force |
        Where-Object { $_.Name -notlike 'runtime-*' } | ForEach-Object { $_.Name })
    $unlisted = @($diskGeneric | Where-Object { $expectedSkills -notcontains $_ })
    if ($unlisted.Count -gt 0) {
        throw "磁盘存在清单外手写技能目录（须先登记 $expectedSkills）：$($unlisted -join ', ')"
    }

    $targets = [ordered]@{
        ZcodeRoot = Join-Path $targetRoot '.zcode'
        KiloRoot = Join-Path $targetRoot '.config\kilo'
        CodeBuddyRoot = Join-Path $targetRoot '.codebuddy'
        OpenChamberRoot = Join-Path $targetRoot '.config\opencode'
    }

    # 每平台专属 runtime pack 清单（目录名逐字对齐 build-agents resolveRuntimePackPath 产物形态）。
    $runtimePacks = [ordered]@{
        Zcode       = @('runtime-zcode-execution-governance', 'runtime-zcode-plan-writer-governance', 'runtime-zcode-plan-reviewer-governance', 'runtime-zcode-pr-reviewer-governance')
        Kilo        = @('runtime-kilocode-execution-governance', 'runtime-kilocode-plan-writer-governance', 'runtime-kilocode-plan-reviewer-governance', 'runtime-kilocode-pr-reviewer-governance')
        CodeBuddy   = @('runtime-codebuddy-execution-governance', 'runtime-codebuddy-plan-writer-governance', 'runtime-codebuddy-plan-reviewer-governance', 'runtime-codebuddy-pr-reviewer-governance')
        OpenChamber = @('runtime-openchamber-execution-governance', 'runtime-openchamber-plan-writer-governance', 'runtime-openchamber-plan-reviewer-governance', 'runtime-openchamber-pr-reviewer-governance')
    }

    $operations = @(
        @{ Name = 'ZCode'; SourceAgents = $sources.ZcodeAgents; SourceAgentsFile = $sources.ZcodeAgentsFile; TargetRoot = $targets.ZcodeRoot; RuntimePacks = $runtimePacks.Zcode; IncludeZcodePlanFirst = $true },
        @{ Name = 'Kilo'; SourceAgents = $sources.KiloAgents; SourceAgentsFile = $sources.KiloAgentsFile; TargetRoot = $targets.KiloRoot; RuntimePacks = $runtimePacks.Kilo; IncludeZcodePlanFirst = $false },
        @{ Name = 'CodeBuddy'; SourceAgents = $sources.CodeBuddyAgents; SourceAgentsFile = $sources.CodeBuddyAgentsFile; TargetRoot = $targets.CodeBuddyRoot; RuntimePacks = $runtimePacks.CodeBuddy; IncludeZcodePlanFirst = $false },
        @{ Name = 'OpenChamber'; SourceAgents = $sources.OpenChamberAgents; SourceAgentsFile = $sources.OpenChamberAgentsFile; TargetRoot = $targets.OpenChamberRoot; RuntimePacks = $runtimePacks.OpenChamber; IncludeZcodePlanFirst = $false }
    )

    foreach ($operation in $operations) {
        $targetAgents = Join-Path $operation.TargetRoot 'agents'
        $targetSkills = Join-Path $operation.TargetRoot 'skills'
        # OpenChamber 的 AGENTS.md 目标位是用户级回退 ~/.config/opencode/AGENTS.md（工作区根 AGENTS.md 自动注入，见 openchamber/README.md）。
        $targetAgentsFile = Join-Path $operation.TargetRoot 'AGENTS.md'

        Copy-FileChecked -Source $operation.SourceAgentsFile -Destination $targetAgentsFile
        # agents 目录整复制（与原 Copy-DirectoryContents 职能等价，仅作用于 agents 文件面）。
        if (-not (Test-Path -LiteralPath $targetAgents -PathType Container)) {
            New-Item -ItemType Directory -Path $targetAgents -Force | Out-Null
        }
        foreach ($agentFile in @(Get-ChildItem -LiteralPath $operation.SourceAgents -File -Force)) {
            Copy-FileChecked -Source $agentFile.FullName -Destination (Join-Path $targetAgents $agentFile.Name)
        }
        # 每平台技能面 = 本平台 runtime pack（4）+ 通用技能（11 或 10）+ ZCode 专属 zcode-plan-first（仅 ZCode）。
        $genericSkills = @($expectedSkills | Where-Object { $_ -ne 'zcode-plan-first' })
        $skillSet = @($operation.RuntimePacks) + $genericSkills
        if ($operation.IncludeZcodePlanFirst) { $skillSet += 'zcode-plan-first' }
        Copy-WhitelistedSkill -SkillsRoot $sources.Skills -Destination $targetSkills -SkillNames $skillSet

        # agents 目录逐文件哈希对账（Assert-DirectoryContents 已退役）。
        if (-not (Test-Path -LiteralPath $targetAgents -PathType Container)) {
            throw "Expected agents directory is missing: $targetAgents"
        }
        foreach ($item in @(Get-ChildItem -LiteralPath $operation.SourceAgents -File -Force)) {
            $destFile = Join-Path $targetAgents $item.Name
            if (-not (Test-Path -LiteralPath $destFile -PathType Leaf)) {
                throw "Expected copied file is missing: $destFile"
            }
            $srcHash = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
            $dstHash = (Get-FileHash -LiteralPath $destFile -Algorithm SHA256).Hash
            if ($srcHash -ne $dstHash) { throw "Copied file content differs from source: $destFile" }
        }

        $sourceAgentsHash = (Get-FileHash -LiteralPath $operation.SourceAgentsFile -Algorithm SHA256).Hash
        $targetAgentsHash = (Get-FileHash -LiteralPath $targetAgentsFile -Algorithm SHA256).Hash
        if ($sourceAgentsHash -ne $targetAgentsHash) {
            throw "Copied AGENTS.md content differs from source: $targetAgentsFile"
        }

        if (-not (Test-Path -LiteralPath $targetSkills -PathType Container)) {
            throw "Expected skills directory is missing: $targetSkills"
        }
        foreach ($name in $skillSet) {
            $targetSkillFile = Join-Path $targetSkills (Join-Path $name 'SKILL.md')
            if (-not (Test-Path -LiteralPath $targetSkillFile -PathType Leaf)) {
                throw "Expected skill manifest is missing: $targetSkillFile"
            }
            $srcSkill = Join-Path $sources.Skills (Join-Path $name 'SKILL.md')
            $srcHash = (Get-FileHash -LiteralPath $srcSkill -Algorithm SHA256).Hash
            $dstHash = (Get-FileHash -LiteralPath $targetSkillFile -Algorithm SHA256).Hash
            if ($srcHash -ne $dstHash) { throw "Copied skill content differs from source: $name" }
        }

        # 精确集合断言（契约 B，分诊版）：目标 skills\ 出现预期集之外目录时分两路——
        # ① 本 toolkit 家族残留（他平台 runtime pack、清单内但非本平台的通用技能名，如 zcode-plan-first
        #    落在 Kilo/CodeBuddy 目标）计失败：这些是本分装器的产物，残留即错装，须人工确认后删除；
        # ② 无法归属的第三方技能目录（用户经其他途径安装，如 SuperPower 系）仅警告不计失败——
        #    本分装器只管辖自己投影的技能面，无权也无据判定第三方安装的去留。
        $foreignDirs = @(Get-ChildItem -LiteralPath $targetSkills -Directory -Force |
            Where-Object { $skillSet -notcontains $_.Name } |
            ForEach-Object { $_.Name })
        if ($foreignDirs.Count -gt 0) {
            $toolkitFamily = @('zcode-plan-first') + $expectedSkills
            $staleToolkit = @($foreignDirs | Where-Object { $_ -like 'runtime-*' -or $toolkitFamily -contains $_ })
            $thirdParty = @($foreignDirs | Where-Object { $staleToolkit -notcontains $_ })
            if ($thirdParty.Count -gt 0) {
                Write-Warning ("{0}: 目标 skills\ 存在非本 toolkit 的第三方技能目录（不属本脚本管辖，保留不动）：{1}" -f $operation.Name, ($thirdParty -join ', '))
            }
            if ($staleToolkit.Count -gt 0) {
                $residualFailures += $staleToolkit.Count
                Write-Warning ("{0}: 目标 skills\ 存在本 toolkit 预期集之外的残留（他平台 pack 或已退役技能，本脚本不清理，请人工确认后删除）：{1}" -f $operation.Name, ($staleToolkit -join ', '))
            }
        }

        Write-Output ("{0}: copied AGENTS.md, agents, and {1} skills to {2}" -f $operation.Name, $skillSet.Count, $operation.TargetRoot)
        Write-Output ("{0}: skills = {1}" -f $operation.Name, ($skillSet -join ', '))
    }
    # MCP 运行时面：plan-governor.js＋ledger-scan-core.cjs 同目录双文件（运行时硬加载同目录 core）。
    # 仅在显式传入 -McpTargetDir 时部署；未传入时打印同步提示（注册位不由本脚本自动改写）。
    if ($McpTargetDir) {
        $mcpDir = Get-FullPath -Path $McpTargetDir
        foreach ($mcpFile in @('plan-governor.js', 'ledger-scan-core.cjs')) {
            $srcFile = Join-Path $repoRoot (Join-Path 'mcp' $mcpFile)
            Assert-SourcePath -Path $srcFile -Kind File
            Copy-FileChecked -Source $srcFile -Destination (Join-Path $mcpDir $mcpFile)
            $srcHash = (Get-FileHash -LiteralPath $srcFile -Algorithm SHA256).Hash
            $dstHash = (Get-FileHash -LiteralPath (Join-Path $mcpDir $mcpFile) -Algorithm SHA256).Hash
            if ($srcHash -ne $dstHash) { throw "Copied MCP runtime content differs from source: $mcpFile" }
        }
        Write-Output ("MCP runtime: copied plan-governor.js + ledger-scan-core.cjs to {0}" -f $mcpDir)
    }
    else {
        Write-Output "MCP runtime: 未传入 -McpTargetDir，跳过 mcp/plan-governor.js＋mcp/ledger-scan-core.cjs 部署；宿主 MCP 注册位请人工保持与仓库版本同步。"
    }

    if ($residualFailures -gt 0) {
        throw "残留预期集之外目录 $residualFailures 项，分装未达精确集合契约（详见上方警告）"
    }

    Write-Output "Toolkit installation completed successfully."
    Read-Host "执行完成，按回车键退出..."
    exit 0
}
catch {
    [Console]::Error.WriteLine("Toolkit installation failed: {0}" -f $_.Exception.Message)
    Read-Host "执行出错，按回车键退出..."
    exit 1
}
