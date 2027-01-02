[CmdletBinding()]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string] $TargetRoot = $HOME,
    # MCP 运行时部署位（建议绝对路径）：显式传入才部署 mcp 运行时 7 件
    #   （plan-governor.js、plan-governor-ast.cjs、ledger-scan-core.cjs、webui.js、webui-state.js、webui-client.html、package.json）；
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

function Assert-SpecStampSync {
    # spec@ 版本戳对账（安装面新鲜度）：仅对含 GENERATED from spec@<hash> 头的文件执行；
    # 源与宿主已装副本哈希不等 → stale 告警（列文件＋两哈希）并计入失败计数；
    # 宿主副本不存在（首次安装）→ 跳过对账不告警。返回 stale 计数。
    param(
        [Parameter(Mandatory)][string] $Source,
        [Parameter(Mandatory)][string] $Installed,
        [Parameter(Mandatory)][string] $Label
    )
    if (-not (Test-Path -LiteralPath $Installed -PathType Leaf)) { return 0 }
    $srcText = Get-Content -LiteralPath $Source -Raw
    if ($srcText -notmatch 'GENERATED from spec@([0-9a-fA-F]+)') { return 0 }
    $srcStamp = $Matches[1]
    $dstText = Get-Content -LiteralPath $Installed -Raw
    $dstStamp = if ($dstText -match 'GENERATED from spec@([0-9a-fA-F]+)') { $Matches[1] } else { '(missing)' }
    if ($dstStamp -ne $srcStamp) {
        Write-Warning ("SPEC-STALE: {0} 源 spec@{1} vs 宿主 spec@{2}（版本不一致，重装或重生成后重装）" -f $Label, $srcStamp, $dstStamp)
        return 1
    }
    return 0
}

function Remove-JsoncComments {
    # JSONC 注释剥除（逐字符等长替换，换行保留）：串外 // 行注释与 /* */ 块注释替换为空格；
    #   字符串字面量内的 // 与 /* 不剥——注释中的 allow 不得计入放行残留，等长替换保住行号对齐。
    param(
        [Parameter(Mandatory)][string] $Text
    )
    $sb = [System.Text.StringBuilder]::new($Text.Length)
    $i = 0
    $len = $Text.Length
    $inString = $false
    while ($i -lt $len) {
        $c = $Text[$i]
        if ($inString) {
            if ($c -eq '\' -and $i + 1 -lt $len) { [void]$sb.Append($c); [void]$sb.Append($Text[$i + 1]); $i += 2; continue }
            if ($c -eq '"') { $inString = $false }
            [void]$sb.Append($c)
            $i++
            continue
        }
        if ($c -eq '"') { $inString = $true; [void]$sb.Append($c); $i++; continue }
        if ($c -eq '/' -and $i + 1 -lt $len -and $Text[$i + 1] -eq '/') {
            while ($i -lt $len -and $Text[$i] -ne "`n") { [void]$sb.Append(' '); $i++ }
            continue
        }
        if ($c -eq '/' -and $i + 1 -lt $len -and $Text[$i + 1] -eq '*') {
            [void]$sb.Append('  ')
            $i += 2
            while ($i -lt $len) {
                if ($Text[$i] -eq '*' -and $i + 1 -lt $len -and $Text[$i + 1] -eq '/') { [void]$sb.Append('  '); $i += 2; break }
                if ($Text[$i] -eq "`n") { [void]$sb.Append("`n") } else { [void]$sb.Append(' ') }
                $i++
            }
            continue
        }
        [void]$sb.Append($c)
        $i++
    }
    return $sb.ToString()
}

function Get-BalancedJsonObject {
    # 从 '{'（StartIndex 位）起取平衡花括号闭合体（字符串感知：串内 { } 不计入深度）；
    #   未闭合返回 $null。对象边界由结构决定——固定长度文本窗口会越过对象闭合，
    #   把相邻字段的放行值误计入（E-fix 前的 {0,200} 窗口缺陷）。
    param(
        [Parameter(Mandatory)][string] $Text,
        [Parameter(Mandatory)][int] $StartIndex
    )
    $depth = 0
    $i = $StartIndex
    $len = $Text.Length
    $inString = $false
    while ($i -lt $len) {
        $c = $Text[$i]
        if ($inString) {
            if ($c -eq '\' -and $i + 1 -lt $len) { $i += 2; continue }
            if ($c -eq '"') { $inString = $false }
            $i++
            continue
        }
        if ($c -eq '"') { $inString = $true; $i++; continue }
        if ($c -eq '{') { $depth++; $i++; continue }
        if ($c -eq '}') {
            $depth--
            $i++
            if ($depth -eq 0) { return $Text.Substring($StartIndex, $i - $StartIndex) }
            continue
        }
        $i++
    }
    return $null
}

function Get-JsoncPermissionResidualHits {
    # 结构化 jsonc 放行残留检测：先剥注释（注释中的 allow 不计入），再按对象结构取
    #   edit/write/bash 的值——标量放行值（"allow"/"yes"/"true"/true）直判；对象值经平衡花括号
    #   闭合体提取后仅在对象内部扫描键值放行（递归覆盖嵌套对象；键名恰为 allow 等而值为拒绝
    #   语义的不计，值驱动）。返回 @{ Index; Value; Tool } 列表（Index 为剥注释后文本内的偏移；
    #   注释剥除等长保换行，Index 直接对齐原文行号；Tool=命中的 edit|write|bash 键名，供 M8
    #   状态感知判据归因）。大小写敏感（与既有检测口径一致）。
    param(
        [Parameter(Mandatory)][string] $Text
    )
    $clean = Remove-JsoncComments -Text $Text
    $hits = @()
    foreach ($km in [regex]::Matches($clean, '"(edit|write|bash)"\s*:')) {
        $hitText = $null
        $vStart = $km.Index + $km.Length
        while ($vStart -lt $clean.Length -and [char]::IsWhiteSpace($clean[$vStart])) { $vStart++ }
        if ($vStart -ge $clean.Length) { continue }
        $vChar = $clean[$vStart]
        if ($vChar -eq '"') {
            $sv = [regex]::Match($clean.Substring($vStart), '^"([^"\\]|\\.)*"')
            # 令牌即完整字符串字面量（match 止于首个未转义闭引号）：直接对整令牌做精确值判定，
            #   不经捕获组——(group)* 循环只保留最后一次迭代的捕获（"allow" 会捕成 "w"，漏报标量放行）。
            if ($sv.Success -and $sv.Value -cmatch '^"(?:allow|yes|true)"$') { $hitText = $sv.Value }
        }
        elseif ($vChar -eq 't' -and ($clean.Substring($vStart) -cmatch '^true(?![A-Za-z0-9_])')) { $hitText = 'true' }
        elseif ($vChar -eq '{') {
            $objText = Get-BalancedJsonObject -Text $clean -StartIndex $vStart
            if ($null -ne $objText) {
                $innerHits = [regex]::Matches($objText, '"(?:[^"\\]|\\.)*"\s*:\s*(?:"(?:allow|yes|true)"|true(?![A-Za-z0-9_]))')
                if ($innerHits.Count -gt 0) { $hitText = (($innerHits | ForEach-Object { $_.Value.Trim() }) -join ' ') }
            }
        }
        if ($hitText) { $hits += @{ Index = $km.Index; Value = $hitText; Tool = $km.Groups[1].Value } }
    }
    return $hits
}

function Get-AgentToolGrantState {
    # M8/M1 状态感知判据（语义单源＝kilocode/permission-template.md §二 公理 M1/M2/M7/M8 实测定案）：
    #   读随装 agent frontmatter，判 jsonc 层某原生工具 allow 的活性（分层语义各归其公理）。
    #   'neutralized'：frontmatter 已声明该工具且非标量 allow——
    #     edit/write map → M2 整工具裁剪（工具级惯性）；标量 deny/ask → M1 优先级
    #     （agent MD > jsonc 内联）覆盖运行值（键级惯性）；bash map → 工具保留（M7 恰为
    #     保留形态），jsonc bash allow 由 M1 同域键级覆盖。三态下 jsonc allow 均为惯性漂移
    #     （不拦安装，仅告警建议清理）。
    #   'live'：frontmatter 未声明该工具（jsonc 层为决定层，M1/M8），或仅标量 allow
    #     （frontmatter 已放行、jsonc 条目属冗余活授权）——后者分类保守（语义上非新增
    #     通道），统一计 fail-loud。
    param(
        [Parameter(Mandatory)][string] $FrontmatterText,
        [Parameter(Mandatory)][ValidateSet('edit', 'write', 'bash')][string] $Tool
    )
    $km = [regex]::Match($FrontmatterText, ('(?m)^\s*' + $Tool + '\s*:\s*(.*)$'))
    if (-not $km.Success) { return 'live' }
    $inline = $km.Groups[1].Value.Trim()
    if ($inline -eq '') { return 'neutralized' }   # map/嵌套形态（M2：MD 中 edit map 一律裁剪；M7：bash map 接管运行期）
    if ($inline -cmatch '^"allow"$' -or $inline -cmatch '^allow$') { return 'live' }  # 标量 allow：jsonc allow 为冗余活授权
    return 'neutralized'                           # 标量 deny/ask：M1 优先级覆盖，jsonc allow 惯性
}

function Get-ManualAgentPluginVersion {
    param(
        [Parameter(Mandatory)][string] $AgentMdPath,
        [Parameter(Mandatory)][string] $Description
    )
    $fileHash = (Get-FileHash -LiteralPath $AgentMdPath -Algorithm SHA256).Hash
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($fileHash + '|' + $Description)
        $digest = $sha.ComputeHash($bytes)
    }
    finally {
        $sha.Dispose()
    }
    $hex = ([System.BitConverter]::ToString($digest) -replace '-', '')
    $number = [Convert]::ToUInt32($hex.Substring(0, 8), 16)
    return ('1.0.{0}' -f $number)
}

function Get-AgentFrontmatterValue {
    param(
        [Parameter(Mandatory)][string] $Text,
        [Parameter(Mandatory)][string] $Key
    )
    $fm = [regex]::Match($Text, '(?ms)\A---\r?\n(.*?)\r?\n---(?:\r?\n|$)')
    if (-not $fm.Success) { return $null }
    $km = [regex]::Match($fm.Groups[1].Value, ('(?m)^' + [regex]::Escape($Key) + '\s*:\s*(.+?)\s*$'))
    if (-not $km.Success) { return $null }
    $value = $km.Groups[1].Value.Trim()
    if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
        $value = $value.Substring(1, $value.Length - 2)
    }
    return $value
}

function Install-ManualAgentPlugin {
    param(
        [Parameter(Mandatory)][string] $Source,
        [Parameter(Mandatory)][string] $ManualRoot
    )
    $name = [System.IO.Path]::GetFileNameWithoutExtension($Source)
    $pluginsRoot = Join-Path $ManualRoot 'plugins'
    $pluginDir = Join-Path $pluginsRoot $name
    $agentDir = Join-Path $pluginDir 'agents'
    $metaDir = Join-Path $pluginDir '.codebuddy-plugin'
    foreach ($dir in @($agentDir, $metaDir)) {
        if (-not (Test-Path -LiteralPath $dir -PathType Container)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
    }
    $agentDest = Join-Path $agentDir ($name + '.md')
    Copy-FileChecked -Source $Source -Destination $agentDest
    $srcHash = (Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash
    $dstHash = (Get-FileHash -LiteralPath $agentDest -Algorithm SHA256).Hash
    if ($srcHash -ne $dstHash) { throw "Copied manual agent content differs from source: $name" }
    $raw = Get-Content -LiteralPath $agentDest -Raw
    $description = Get-AgentFrontmatterValue -Text $raw -Key 'description'
    if (-not $description) { $description = "CodeBuddy custom manual agent: $name" }
    $version = Get-ManualAgentPluginVersion -AgentMdPath $agentDest -Description $description
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $pluginJsonPath = Join-Path $metaDir 'plugin.json'
    $pluginJson = [ordered]@{
        name = $name
        version = $version
        description = $description
        author = [ordered]@{ name = 'CodeBuddy Custom Agent' }
        agents = @('./agents/' + $name + '.md')
        keywords = @('custom-manual-agent')
    } | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($pluginJsonPath, $pluginJson + "`n", $utf8)
    $settingsPath = Join-Path $pluginDir 'settings.json'
    $settingsJson = ([ordered]@{ agent = $name } | ConvertTo-Json -Depth 3)
    [System.IO.File]::WriteAllText($settingsPath, $settingsJson + "`n", $utf8)
    return [pscustomobject]@{
        Name = $name
        PluginDir = $pluginDir
        Version = $version
        Description = $description
    }
}

function Sync-ManualAgentMarketplace {
    param(
        [Parameter(Mandatory)][string] $ManualRoot,
        [Parameter(Mandatory)][object[]] $Plugins
    )
    $metaDir = Join-Path $ManualRoot '.codebuddy-plugin'
    if (-not (Test-Path -LiteralPath $metaDir -PathType Container)) {
        New-Item -ItemType Directory -Path $metaDir -Force | Out-Null
    }
    $manifestPath = Join-Path $metaDir 'marketplace.json'
    $entries = @()
    if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
        $parsed = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
        if ($null -ne $parsed -and $null -ne $parsed.PSObject.Properties['plugins']) {
            $existing = $parsed.plugins
            if ($null -ne $existing) { $entries = @($existing) }
        }
    }
    $managed = @($Plugins | ForEach-Object { $_.Name })
    $kept = @($entries | Where-Object { $managed -notcontains $_.name })
    $added = @($Plugins | ForEach-Object {
        [ordered]@{ name = $_.Name; source = './plugins/' + $_.Name; description = $_.Description }
    })
    $manifest = [ordered]@{
        name = 'manual-agents'
        description = 'Manual agents marketplace (local)'
        plugins = @(@($kept) + $added)
    } | ConvertTo-Json -Depth 8
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($manifestPath, $manifest + "`n", $utf8)
}

function Remove-StaleManualAgentCache {
    param(
        [Parameter(Mandatory)][string] $TargetRoot,
        [Parameter(Mandatory)][string[]] $ManagedNames
    )
    $codeBuddyRoot = Join-Path $TargetRoot '.codebuddy'
    $cacheRoot = Join-Path (Join-Path (Join-Path $codeBuddyRoot 'plugins') 'cache') 'manual-agents'
    if (-not (Test-Path -LiteralPath $cacheRoot -PathType Container)) { return 0 }
    $keepPaths = @{}
    $ledgerOk = $false
    $installedPath = Join-Path (Join-Path $codeBuddyRoot 'plugins') 'installed_plugins.json'
    if (Test-Path -LiteralPath $installedPath -PathType Leaf) {
        try {
            $installed = Get-Content -LiteralPath $installedPath -Raw | ConvertFrom-Json
            $ledgerOk = $true
            if ($null -ne $installed -and $null -ne $installed.PSObject.Properties['plugins']) {
                foreach ($entry in $installed.plugins.PSObject.Properties) {
                    foreach ($record in @($entry.Value)) {
                        if ($null -ne $record -and $null -ne $record.PSObject.Properties['installPath']) {
                            $full = [System.IO.Path]::GetFullPath([string]$record.installPath)
                            $keepPaths[$full.ToLowerInvariant()] = $true
                        }
                    }
                }
            }
        }
        catch {
            throw "installed_plugins.json 无法解析，拒绝清理 manual-agent 缓存：$installedPath"
        }
    }
    else {
        Write-Warning ("installed_plugins.json 缺失，跳过管理插件旧版本清理（仅清理 .orphaned_at 孤儿版本）：{0}" -f $installedPath)
    }
    $removed = 0
    foreach ($pluginDir in @(Get-ChildItem -LiteralPath $cacheRoot -Directory -Force)) {
        foreach ($versionDir in @(Get-ChildItem -LiteralPath $pluginDir.FullName -Directory -Force)) {
            $full = [System.IO.Path]::GetFullPath($versionDir.FullName)
            # T1 删除面收窄（账本登记版本目录零误删）：删除授权＝非账本登记 ∧ 宿主显式 .orphaned_at 孤儿标记。
            #   宿主仅在卸载后打孤儿标记，与安装事务并发交错的新登记目录不带标记，
            #   天然免疫「账本快照—删除」竞争；不再以 $keepPaths 快照单独授权删除（TOCTOU 已消除）。
            if ($ledgerOk -and $keepPaths.ContainsKey($full.ToLowerInvariant())) { continue }
            $orphanMarker = Join-Path $versionDir.FullName '.orphaned_at'
            if (-not (Test-Path -LiteralPath $orphanMarker -PathType Leaf)) { continue }
            Remove-Item -LiteralPath $versionDir.FullName -Recurse -Force
            $removed += 1
        }
        $remaining = @(Get-ChildItem -LiteralPath $pluginDir.FullName -Force)
        if ($remaining.Count -eq 0) { Remove-Item -LiteralPath $pluginDir.FullName -Force }
    }
    return $removed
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
        'coderabbit-cli',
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
        $manualAgentPlugins = @()
        foreach ($agentFile in @(Get-ChildItem -LiteralPath $operation.SourceAgents -File -Force)) {
            $isManualAgent = $false
            if ($operation.Name -eq 'CodeBuddy') {
                $agentRaw = Get-Content -LiteralPath $agentFile.FullName -Raw
                $isManualAgent = [regex]::Match($agentRaw, '(?m)^agentMode:\s*manual\s*$').Success
            }
            if ($isManualAgent) {
                $manualRoot = Join-Path $operation.TargetRoot 'manual-agents'
                $manualAgentPlugins += (Install-ManualAgentPlugin -Source $agentFile.FullName -ManualRoot $manualRoot)
                $staleAgentFile = Join-Path $targetAgents $agentFile.Name
                if (Test-Path -LiteralPath $staleAgentFile -PathType Leaf) {
                    $staleRaw = Get-Content -LiteralPath $staleAgentFile -Raw
                    if ($staleRaw -match '(?m)^<!-- GENERATED from spec@') {
                        Remove-Item -LiteralPath $staleAgentFile -Force
                        Write-Output ("CodeBuddy: removed auto-subagent shadow of manual agent: {0}" -f $staleAgentFile)
                    }
                    else {
                        Write-Warning ("CodeBuddy: skip non-toolkit file without spec stamp: {0}" -f $staleAgentFile)
                    }
                }
            }
            else {
                Copy-FileChecked -Source $agentFile.FullName -Destination (Join-Path $targetAgents $agentFile.Name)
            }
        }
        if ($operation.Name -eq 'CodeBuddy' -and $manualAgentPlugins.Count -gt 0) {
            $manualRoot = Join-Path $operation.TargetRoot 'manual-agents'
            Sync-ManualAgentMarketplace -ManualRoot $manualRoot -Plugins $manualAgentPlugins
            $removedStale = Remove-StaleManualAgentCache -TargetRoot $targetRoot -ManagedNames @($manualAgentPlugins | ForEach-Object { $_.Name })
            Write-Output ("CodeBuddy: manual agents = {0}; removed stale manual-agent cache dirs = {1}" -f (($manualAgentPlugins | ForEach-Object { $_.Name + '@' + $_.Version }) -join ', '), $removedStale)
        }
        # 每平台技能面 = 本平台 runtime pack（4）+ 通用技能（12 或 11）+ ZCode 专属 zcode-plan-first（仅 ZCode）。
        $genericSkills = @($expectedSkills | Where-Object { $_ -ne 'zcode-plan-first' })
        $skillSet = @($operation.RuntimePacks) + $genericSkills
        if ($operation.IncludeZcodePlanFirst) { $skillSet += 'zcode-plan-first' }
        Copy-WhitelistedSkill -SkillsRoot $sources.Skills -Destination $targetSkills -SkillNames $skillSet

        # agents 目录逐文件哈希对账（Assert-DirectoryContents 已退役）。
        if (-not (Test-Path -LiteralPath $targetAgents -PathType Container)) {
            throw "Expected agents directory is missing: $targetAgents"
        }
        foreach ($item in @(Get-ChildItem -LiteralPath $operation.SourceAgents -File -Force)) {
            if ($operation.Name -eq 'CodeBuddy' -and ([regex]::Match((Get-Content -LiteralPath $item.FullName -Raw), '(?m)^agentMode:\s*manual\s*$').Success)) { continue }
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

        # spec@ 对账：AGENTS.md、agents 目录文件与 runtime pack SKILL.md（含戳文件才入对账域）。
        $residualFailures += (Assert-SpecStampSync -Source $operation.SourceAgentsFile -Installed $targetAgentsFile -Label ($operation.Name + ':AGENTS.md'))
        foreach ($item in @(Get-ChildItem -LiteralPath $operation.SourceAgents -File -Force)) {
            $installedAgent = Join-Path $targetAgents $item.Name
            if ($operation.Name -eq 'CodeBuddy' -and ([regex]::Match((Get-Content -LiteralPath $item.FullName -Raw), '(?m)^agentMode:\s*manual\s*$').Success)) {
                $installedAgent = Join-Path $targetRoot ('.codebuddy\manual-agents\plugins\' + $item.BaseName + '\agents\' + $item.Name)
            }
            $residualFailures += (Assert-SpecStampSync -Source $item.FullName -Installed $installedAgent -Label ($operation.Name + ':agents/' + $item.Name))
        }
        foreach ($pack in $operation.RuntimePacks) {
            $residualFailures += (Assert-SpecStampSync -Source (Join-Path $sources.Skills (Join-Path $pack 'SKILL.md')) -Installed (Join-Path $targetSkills (Join-Path $pack 'SKILL.md')) -Label ($operation.Name + ':' + $pack))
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
    # MCP 运行时面：7 件运行时复制集（plan-governor.js 常驻权限核心＋ledger-scan-core.cjs 运行时硬加载同目录
    #   core＋plan-governor-ast.cjs 重型 AST 模块懒加载须同目录；webui.js/webui-state.js/webui-client.html/package.json 为 WebUI 与包清单交付面）。
    # 仅在显式传入 -McpTargetDir 时部署；未传入时打印同步提示（注册位不由本脚本自动改写）。
    if ($McpTargetDir) {
        $mcpDir = Get-FullPath -Path $McpTargetDir
        foreach ($mcpFile in @('plan-governor.js', 'plan-governor-ast.cjs', 'ledger-scan-core.cjs', 'webui.js', 'webui-state.js', 'webui-client.html', 'package.json')) {
            $srcFile = Join-Path $repoRoot (Join-Path 'mcp' $mcpFile)
            Assert-SourcePath -Path $srcFile -Kind File
            Copy-FileChecked -Source $srcFile -Destination (Join-Path $mcpDir $mcpFile)
            $srcHash = (Get-FileHash -LiteralPath $srcFile -Algorithm SHA256).Hash
            $dstHash = (Get-FileHash -LiteralPath (Join-Path $mcpDir $mcpFile) -Algorithm SHA256).Hash
            if ($srcHash -ne $dstHash) { throw "Copied MCP runtime content differs from source: $mcpFile" }
        }
        Write-Output ("MCP runtime: copied 7 runtime files (plan-governor.js, plan-governor-ast.cjs, ledger-scan-core.cjs, webui.js, webui-state.js, webui-client.html, package.json) to {0}" -f $mcpDir)
    }
    else {
        Write-Output "MCP runtime: 未传入 -McpTargetDir，跳过 mcp 运行时 7 件部署；宿主 MCP 注册位请人工保持与仓库版本同步。"
    }

    # jsonc 残留检测（执法域边界版；命中计失败退出，不静默 exit 0——契约 B 收窄后语义不变）。
    #   执法域=会话级：治理经「我方 AGENTS.md 注入＋plan-governor MCP 注册＋我方 agent」在我方
    #   工作流内生效；我方 agent 的执法由其 manifest 权限块（自带 bash deny 等）自承载，宿主
    #   全局放行不漏入。故以下均不在我方执法域、扫描即越界审查，一律剔除：
    #   ① opencode.json/opencode.jsonc——OpenCode 系全部套壳产品共用的用户级配置（跨产品波及
    #     面），其中与我方工作流无关的客户端权限姿态不由本脚本裁决；
    #   ② kilo.jsonc 全局 permission 节与第三方 agent 块——用户自有安全姿态。
    #   fail-loud 面（M8 状态感知）＝我方安装 agent（kilocode/agents 基名集）在 kilo.jsonc 的
    #   注册 permission 块内出现原生 edit/write/bash 放行，且随装 frontmatter 未接管该工具
    #   （未声明＝jsonc 层为决定层；标量 allow＝frontmatter 已放行、jsonc 条目冗余）——
    #   两支统一保守计失败（公理 M1/M8）。
    #   随装 frontmatter 已声明该工具（标量 deny/ask 或 map 形态）⇒ allow 判惯性漂移
    #   （JSONC-RESIDUAL(inert) 警告，不计失败、不拦安装——如旧流程遗留的 .kilo/plans/*.md
    #   原生写 allow 在现役 frontmatter edit deny 下即为惯性）。语义单源＝
    #   kilocode/permission-template.md §二 公理 M1/M2/M7/M8。
    #   agent 未注册/缺 permission 块 → 跳过（注册面完整性属另一契约，不在本检测域）；
    #   配置文件不存在 → 跳过。检测子面仍为结构化语义：注释剥除＋平衡花括号闭合体＋值驱动。
    $kiloCfgCandidates = @(
        (Join-Path $targets.KiloRoot 'kilo.jsonc'),
        (Join-Path $targetRoot 'kilo.jsonc')
    )
    $ownKiloAgentIds = @(Get-ChildItem -LiteralPath $sources.KiloAgents -File -Force |
        ForEach-Object { [System.IO.Path]::GetFileNameWithoutExtension($_.Name) })
    foreach ($cfg in $kiloCfgCandidates) {
        if (-not (Test-Path -LiteralPath $cfg -PathType Leaf)) { continue }
        $cfgRaw = Get-Content -LiteralPath $cfg -Raw
        $cfgClean = Remove-JsoncComments -Text $cfgRaw
        foreach ($agentId in $ownKiloAgentIds) {
            # M8 状态感知判据源＝随装 frontmatter（我方交付物 kilocode/agents/<id>.md，装前即读仓内源）。
            $agentFmText = $null
            $agentMdPath = Join-Path $sources.KiloAgents ($agentId + '.md')
            if (Test-Path -LiteralPath $agentMdPath -PathType Leaf) {
                $agentMdRaw = Get-Content -LiteralPath $agentMdPath -Raw
                $fmm = [regex]::Match($agentMdRaw, '(?s)^---\r?\n(.*?)\r?\n---')
                if ($fmm.Success) { $agentFmText = $fmm.Groups[1].Value }
            }
            foreach ($am in [regex]::Matches($cfgClean, ('"' + [regex]::Escape($agentId) + '"\s*:\s*\{'))) {
                $agentObjStart = $am.Index + $am.Length - 1
                $agentObj = Get-BalancedJsonObject -Text $cfgClean -StartIndex $agentObjStart
                if ($null -eq $agentObj) { continue }
                $pm = [regex]::Match($agentObj, '"permission"\s*:\s*\{')
                if (-not $pm.Success) { continue }
                $permObjStart = $agentObjStart + $pm.Index
                $permObj = Get-BalancedJsonObject -Text $cfgClean -StartIndex $permObjStart
                if ($null -eq $permObj) { continue }
                foreach ($hit in (Get-JsoncPermissionResidualHits -Text $permObj)) {
                    $absIdx = $permObjStart + $hit.Index
                    $lineNo = 1 + ([regex]::Matches($cfgRaw.Substring(0, $absIdx), "`n")).Count
                    $grantState = 'live'
                    if ($null -ne $agentFmText) {
                        $grantState = Get-AgentToolGrantState -FrontmatterText $agentFmText -Tool $hit.Tool
                    }
                    if ($grantState -eq 'neutralized') {
                        Write-Warning ("JSONC-RESIDUAL(inert): {0}:{1} 我方 agent '{2}' 注册块内 {3} 放行判惯性漂移（随装 frontmatter 已声明该工具——M8 裁剪注入/M1 优先级覆盖；不拦安装，建议清理对齐受控写）：{4}" -f $cfg, $lineNo, $agentId, $hit.Tool, ($hit.Value -replace '\s+', ' '))
                    }
                    else {
                        $residualFailures += 1
                        Write-Warning ("JSONC-RESIDUAL: {0}:{1} 我方 agent '{2}' 注册块内 {3} 注入级活授权（随装 frontmatter 未接管该工具——未声明＝jsonc 层为决定层；标量 allow＝frontmatter 已放行、jsonc 条目冗余，统一保守计失败；fail-loud）：{4}" -f $cfg, $lineNo, $agentId, $hit.Tool, ($hit.Value -replace '\s+', ' '))
                    }
                }
            }
        }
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
