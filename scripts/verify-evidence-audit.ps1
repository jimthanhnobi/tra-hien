<#
.SYNOPSIS
  Fail-closed G4 Evidence Audit for Trà Hiên V2 (DEC-CHORE-01 = A2).
.DESCRIPTION
  Read-only verification of a frozen candidate manifest and its G3 verify-linux log + TRX artifacts:
  1) Runs scripts/candidate-manifest.ps1 -Verify against the live worktree.
  2) Independently computes manifest SHA-256, candidate Git tree hash via a throwaway temp index,
     and required scope (full|backend|frontend|docs|tooling) matching scripts/ci-fastpath.py fail-closed rules.
  3) Verifies verify.log contains exact CANDIDATE MATCH (manifest sha256 + tree), matching
     infra/Dockerfile.tools sha256, zero lock-override=TEST_ONLY lines, valid unfiltered (mode, coverage)
     pair, and coverage sufficient for the candidate scope:
       full -> FULL_ALL | backend -> FULL_BACKEND|FULL_ALL | frontend -> FRONTEND|FULL_ALL | docs -> DOCS|FULL_BACKEND|FULL_ALL
       tooling -> TOOLING (the app suites do not run the tooling self-tests)
  4) For FULL_ALL / FULL_BACKEND, validates all 3 sibling test-results/*.trx files (total>0,
     executed==total, passed==total, failed==0). FRONTEND, DOCS and TOOLING do not require backend TRX files.
  5) Checks manifest paths against fail-closed escalation triggers (governance/verifier/harness/CI/tools).
  Exit codes: 0=PASS, 1=FAIL, 2=invalid args, 3=ESCALATE (mandatory local rerun: -Mode tooling for scope=tooling, otherwise -Mode full).
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Manifest,
    [Parameter(Mandatory)][string]$VerifyLog
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot

function Fail-Audit([string]$Reason, [int]$Code = 1) {
    Write-Output "EVIDENCE_AUDIT=FAIL reason=$Reason"
    exit $Code
}

function Test-SafePosixRelPath([string]$Path) {
    if ([string]::IsNullOrEmpty($Path) -or $Path.Contains('\') -or $Path.StartsWith('/') -or $Path -match '^[A-Za-z]:' -or $Path -match '[\x00-\x1F\x7F]') { return $false }
    foreach ($part in ($Path -split '/')) { if ($part -eq '' -or $part -eq '.' -or $part -eq '..') { return $false } }
    return $true
}

function Test-SecretLikePath([string]$Path) {
    $parts = @($Path.Replace('\', '/') -split '/' | Where-Object { $_ -ne '' })
    if ($parts.Count -eq 0) { return $false }
    $leaf = $parts[-1].ToLowerInvariant()
    if (($leaf -eq '.env' -or $leaf.StartsWith('.env.')) -and -not $leaf.EndsWith('.example')) { return $true }
    if ($leaf -match '\.(pfx|p12|pem|key|secret)$') { return $true }
    for ($i = 0; $i -lt ($parts.Count - 1); $i++) { if ($parts[$i].ToLowerInvariant() -eq 'secrets') { return $true } }
    return $false
}

function Test-DocsOnlyPath([string]$Path) {
    return (Test-SafePosixRelPath $Path) -and (-not (Test-SecretLikePath $Path)) -and (
        $Path -ceq 'README.md' -or ($Path.StartsWith('docs/', [StringComparison]::Ordinal) -and $Path.EndsWith('.md', [StringComparison]::Ordinal))
    )
}

function Get-RequiredCandidateScope([object[]]$Entries) {
    if ($Entries.Count -eq 0) { return 'full' }
    foreach ($e in $Entries) {
        if (-not (Test-SafePosixRelPath $e.Path) -or (Test-SecretLikePath $e.Path)) { return 'full' }
        if ($e.Blob -ne 'DELETED' -and ($e.Mode -notin '100644', '100755')) { return 'full' }
    }
    $code = @($Entries | Where-Object { -not (Test-DocsOnlyPath $_.Path) } | ForEach-Object { $_.Path })
    if ($code.Count -eq 0) { return 'docs' }
    if (@($code | Where-Object { $_ -cnotmatch '^apps/(admin|store)/(src|tests|public)/.+$' }).Count -eq 0) { return 'frontend' }
    if (@($code | Where-Object { $_ -cnotmatch '^backend/(src|tests)/.+\.cs$' }).Count -eq 0) { return 'backend' }
    # Keep in sync with _TOOLING_PATH in scripts/ci-fastpath.py.
    $toolingPattern = '^(AGENTS\.md|\.(agents|codex|claude)/.+|scripts/(candidate-manifest|new-task-worktree|prepare-g4-handoff|task-integrate|test-agent-tooling|verify-evidence-audit)\.ps1|scripts/test-ci-fastpath\.py)$'
    if (@($code | Where-Object { $_ -cnotmatch $toolingPattern }).Count -eq 0) { return 'tooling' }
    return 'full'
}

if ([string]::IsNullOrWhiteSpace($Manifest) -or [string]::IsNullOrWhiteSpace($VerifyLog)) {
    Fail-Audit 'Manifest and VerifyLog are required.' 2
}

$manifestPath = if ([IO.Path]::IsPathRooted($Manifest)) { $Manifest } else { Join-Path $root $Manifest }
$logPath = if ([IO.Path]::IsPathRooted($VerifyLog)) { $VerifyLog } else { Join-Path $root $VerifyLog }
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { Fail-Audit "manifest not found: $manifestPath" 1 }
if (-not (Test-Path -LiteralPath $logPath -PathType Leaf)) { Fail-Audit "verify log not found: $logPath" 1 }

# 1. Live worktree check via candidate-manifest.ps1 -Verify
$manifestScript = Join-Path $PSScriptRoot 'candidate-manifest.ps1'
$verifyOut = & powershell -NoProfile -ExecutionPolicy Bypass -File $manifestScript -Verify $manifestPath 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $verifyOut -notmatch 'CANDIDATE MATCH') {
    Fail-Audit 'live worktree does not match candidate manifest' 1
}

# 2. Independently hash manifest bytes, classify required scope, and compute expected candidate tree
$manifestBytes = [IO.File]::ReadAllBytes($manifestPath)
$sha = [Security.Cryptography.SHA256]::Create()
try { $manifestSha = ([BitConverter]::ToString($sha.ComputeHash($manifestBytes)) -replace '-', '').ToLowerInvariant() }
finally { $sha.Dispose() }

$headerPrefix = '# candidate-manifest v2 base='
$lines = @(([Text.Encoding]::UTF8.GetString($manifestBytes) -split "\r?\n") | Where-Object { $_ -ne '' })
if ($lines.Count -lt 2 -or -not $lines[0].StartsWith($headerPrefix)) { Fail-Audit 'invalid candidate-manifest v2 header' 1 }
$baseSha = $lines[0].Substring($headerPrefix.Length).Trim()
if ($baseSha -cnotmatch '^[0-9a-f]{40,64}$') { Fail-Audit "invalid base SHA in manifest: $baseSha" 1 }

$entries = @()
foreach ($line in $lines[1..($lines.Count - 1)]) {
    $parts = $line.Split(' ', 3)
    if ($parts.Count -ne 3) { Fail-Audit "malformed manifest entry: $line" 1 }
    $entries += [pscustomobject]@{ Mode = $parts[0]; Blob = $parts[1]; Path = $parts[2] }
}
$requiredScope = Get-RequiredCandidateScope -Entries $entries

$tmpIndex = Join-Path ([IO.Path]::GetTempPath()) ("tra-hien-audit-idx-" + [guid]::NewGuid().ToString('N'))
$prevIndex = $env:GIT_INDEX_FILE
$env:GIT_INDEX_FILE = $tmpIndex
$expectedTree = ''
try {
    & git -C $root read-tree $baseSha 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail-Audit "git read-tree $baseSha failed" 1 }
    $present = @($entries | Where-Object { $_.Blob -ne 'DELETED' })
    $deleted = @($entries | Where-Object { $_.Blob -eq 'DELETED' } | ForEach-Object { $_.Path })
    for ($i = 0; $i -lt $present.Count; $i += 40) {
        $batch = @('update-index', '--add')
        foreach ($e in $present[$i..([Math]::Min($i + 39, $present.Count - 1))]) { $batch += @('--cacheinfo', "$($e.Mode),$($e.Blob),$($e.Path)") }
        & git -C $root @batch 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { Fail-Audit 'git update-index --cacheinfo failed' 1 }
    }
    for ($i = 0; $i -lt $deleted.Count; $i += 40) {
        $delBatch = @($deleted[$i..([Math]::Min($i + 39, $deleted.Count - 1))])
        & git -C $root update-index --force-remove -- @delBatch 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { Fail-Audit 'git update-index --force-remove failed' 1 }
    }
    $treeOut = @(& git -C $root write-tree 2>$null)
    if ($LASTEXITCODE -ne 0 -or $treeOut.Count -eq 0) { Fail-Audit 'git write-tree failed' 1 }
    $expectedTree = "$($treeOut[0])".Trim()
} finally {
    if ($null -eq $prevIndex) { Remove-Item env:GIT_INDEX_FILE -ErrorAction SilentlyContinue } else { $env:GIT_INDEX_FILE = $prevIndex }
    Remove-Item -LiteralPath $tmpIndex -ErrorAction SilentlyContinue
}

# 3. Audit verify.log lines (CANDIDATE MATCH + tree + dockerfile sha256 + no lock override + valid scope coverage)
$logText = [IO.File]::ReadAllText($logPath, [Text.Encoding]::UTF8)
$matchPattern = "manifest-check: CANDIDATE MATCH: working tree & materialized snapshot == manifest sha256 $([regex]::Escape($manifestSha)) tree $([regex]::Escape($expectedTree))\b"
if ($logText -notmatch $matchPattern) { Fail-Audit "verify.log missing exact CANDIDATE MATCH for sha256=$manifestSha tree=$expectedTree" 1 }
if ($logText -match 'lock-override=TEST_ONLY') { Fail-Audit 'verify.log contains forbidden lock-override=TEST_ONLY' 1 }

$psi = [Diagnostics.ProcessStartInfo]::new('git')
$psi.WorkingDirectory = $root
$psi.Arguments = "cat-file blob ${expectedTree}:infra/Dockerfile.tools"
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$gitProc = [Diagnostics.Process]::Start($psi)
$ms = [IO.MemoryStream]::new()
try {
    $gitProc.StandardOutput.BaseStream.CopyTo($ms)
    $gitProc.WaitForExit()
    if ($gitProc.ExitCode -ne 0 -or $ms.Length -eq 0) { Fail-Audit 'infra/Dockerfile.tools missing in candidate tree' 1 }
    $dfSha = [Security.Cryptography.SHA256]::Create()
    try { $dockerfileSha = ([BitConverter]::ToString($dfSha.ComputeHash($ms.ToArray())) -replace '-', '').ToLowerInvariant() }
    finally { $dfSha.Dispose() }
} finally {
    $ms.Dispose()
    $gitProc.Dispose()
}
$passMatch = [regex]::Match($logText, "(?m)^verify-linux RESULT=PASS mode=(full|backend|frontend|docs|tooling) coverage=(FULL_ALL|FULL_BACKEND|FRONTEND|DOCS|TOOLING) manifest_sha256=$([regex]::Escape($manifestSha)) exit_code=0\b")
if (-not $passMatch.Success) {
    Fail-Audit 'verify.log missing unfiltered RESULT=PASS (FULL_ALL|FULL_BACKEND|FRONTEND|DOCS|TOOLING) for exact manifest_sha256' 1
}
$mode = $passMatch.Groups[1].Value
$coverage = $passMatch.Groups[2].Value
$expectedCovByMode = @{ full = 'FULL_ALL'; backend = 'FULL_BACKEND'; frontend = 'FRONTEND'; docs = 'DOCS'; tooling = 'TOOLING' }
if ($expectedCovByMode[$mode] -cne $coverage) {
    Fail-Audit "mismatched mode/coverage pair in verify.log (mode=$mode coverage=$coverage)" 1
}
$allowedCoverages = switch ($requiredScope) {
    'full'     { @('FULL_ALL') }
    'backend'  { @('FULL_BACKEND', 'FULL_ALL') }
    'frontend' { @('FRONTEND', 'FULL_ALL') }
    'docs'     { @('DOCS', 'FULL_BACKEND', 'FULL_ALL') }
    'tooling'  { @('TOOLING') }
    default    { @('FULL_ALL') }
}
if ($coverage -notin $allowedCoverages) {
    Fail-Audit "insufficient coverage '$coverage' (mode=$mode) for candidate scope '$requiredScope' (required: $($allowedCoverages -join '|'))" 1
}
# TOOLING runs on the host without the tools image, so there is no image recipe to bind.
if ($coverage -cne 'TOOLING' -and $logText -notmatch "dockerfile-sha256=$([regex]::Escape($dockerfileSha))\b") {
    Fail-Audit "verify.log dockerfile-sha256 does not match candidate tree infra/Dockerfile.tools ($dockerfileSha)" 1
}

# 4. Validate sibling TRX files strictly when backend tests are part of coverage
$trxPassedTotal = 0
if ($coverage -in 'FULL_ALL', 'FULL_BACKEND') {
    $trxDir = Join-Path (Split-Path -Parent $logPath) 'test-results'
    if (-not (Test-Path -LiteralPath $trxDir -PathType Container)) { Fail-Audit "missing test-results directory: $trxDir" 1 }
    $trxFiles = @(Get-ChildItem -LiteralPath $trxDir -Filter '*.trx' -File)
    if ($trxFiles.Count -ne 3) { Fail-Audit "expected 3 TRX files, found $($trxFiles.Count)" 1 }
    foreach ($trx in $trxFiles) {
        try {
            [xml]$xml = [IO.File]::ReadAllText($trx.FullName, [Text.Encoding]::UTF8)
            $c = $xml.TestRun.ResultSummary.Counters
            $total = [int]$c.total; $executed = [int]$c.executed; $passed = [int]$c.passed; $failed = [int]$c.failed
            if ($total -le 0 -or $executed -ne $total -or $passed -ne $total -or $failed -ne 0) {
                Fail-Audit "TRX failure/skip in $($trx.Name) (total=$total executed=$executed passed=$passed failed=$failed)" 1
            }
            $trxPassedTotal += $passed
        } catch { Fail-Audit "cannot parse TRX $($trx.Name): $($_.Exception.Message)" 1 }
    }
}

# 5. Fail-closed escalation check for governance / verifier / harness / CI / build / dependency changes
$escalationPatterns = @(
    '^AGENTS\.md$',
    '^\.agents/',
    '^\.codex/',
    '^\.claude/',
    '^\.github/workflows/',
    '^scripts/',
    '^infra/Dockerfile',
    '^\.dockerignore$',
    '^apps/[^/]+/playwright\.config\..+$',
    '^package\.json$',
    '^pnpm-lock\.yaml$',
    '^apps/[^/]+/package\.json$',
    '^packages/api-client/package\.json$',
    '^packages/api-client/generate\.mjs$',
    '^backend/TeaPremium\.sln$',
    '^backend/Directory\.[^/]+\.props$',
    '^backend/tests/.+\.csproj$',
    '^backend/tests/TeaPremium\.IntegrationTests/(SharedTestAppHost|SharedPostgresServer|P009Harness|PlatformDatabaseTests|ExpectedMigrationHistory)\.cs$',
    '^backend/tests/TeaPremium\.IntegrationTests/OpenApi/OpenApiContractFixture\.cs$'
)
$escalationHits = @()
foreach ($entry in $entries) {
    foreach ($pat in $escalationPatterns) { if ($entry.Path -match $pat) { $escalationHits += $entry.Path; break } }
}
if ($escalationHits.Count -gt 0) {
    $reasons = ($escalationHits | Sort-Object -Unique) -join ','
    Write-Output "EVIDENCE_AUDIT=ESCALATE manifest_sha256=$manifestSha tree=$expectedTree scope=$requiredScope coverage=$coverage trx_passed=$trxPassedTotal reasons=$reasons"
    exit 3
}

Write-Output "EVIDENCE_AUDIT=PASS manifest_sha256=$manifestSha tree=$expectedTree scope=$requiredScope coverage=$coverage trx_passed=$trxPassedTotal"
exit 0
