<#
.SYNOPSIS
  Generate a model-independent Blind-First G4 Launch Card (DEC-CHORE-02 = P1).
.DESCRIPTION
  Read-only helper that validates G3 evidence via scripts/verify-evidence-audit.ps1 and writes a
  concise launch card (default: artifacts/<Task>/g4-launch.md) with absolute worktree paths and a
  copy-pasteable 5-line Blind-First G4 prompt. Never embeds model or vendor names.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Task,
    [ValidateSet('A', 'B')][string]$Tier = 'A',
    [Parameter(Mandatory)][string]$Manifest,
    [Parameter(Mandatory)][string]$VerifyLog,
    [string]$Out = ''
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$canonicalRoot = [IO.Path]::GetFullPath($root).TrimEnd('\', '/')
$utf8NoBom = [Text.UTF8Encoding]::new($false)

if ([string]::IsNullOrWhiteSpace($Task) -or $Task -notmatch '^[a-z0-9][a-z0-9._-]{0,63}$') {
    Write-Error "Invalid -Task slug: '$Task'"
    exit 2
}

$manifestRaw = if ([IO.Path]::IsPathRooted($Manifest)) { $Manifest } else { Join-Path $root $Manifest }
$logRaw = if ([IO.Path]::IsPathRooted($VerifyLog)) { $VerifyLog } else { Join-Path $root $VerifyLog }
$outRaw = if ([string]::IsNullOrWhiteSpace($Out)) { Join-Path $root "artifacts/$Task/g4-launch.md" } elseif ([IO.Path]::IsPathRooted($Out)) { $Out } else { Join-Path $root $Out }
$manifestFull = [IO.Path]::GetFullPath($manifestRaw)
$logFull = [IO.Path]::GetFullPath($logRaw)
$outFull = [IO.Path]::GetFullPath($outRaw)

$auditScript = Join-Path $PSScriptRoot 'verify-evidence-audit.ps1'
$auditOut = & powershell -NoProfile -ExecutionPolicy Bypass -File $auditScript -Manifest $manifestFull -VerifyLog $logFull 2>&1 | Out-String
$auditRc = $LASTEXITCODE
if ($auditRc -notin 0, 3) {
    Write-Output $auditOut.Trim()
    Write-Error "Refusing to generate G4 launch card because verify-evidence-audit.ps1 failed (exit $auditRc)."
    exit 1
}

$auditMatch = [regex]::Match($auditOut, 'EVIDENCE_AUDIT=(PASS|ESCALATE)\s+manifest_sha256=([0-9a-f]{64})\s+tree=([0-9a-f]{40,64})\s+scope=([a-z]+)\s+coverage=([A-Z_]+)\s+trx_passed=(\d+)(?:\s+reasons=(\S+))?')
if (-not $auditMatch.Success) {
    Write-Error "Cannot parse verify-evidence-audit.ps1 output: $auditOut"
    exit 1
}

$auditStatus = $auditMatch.Groups[1].Value
$manifestSha = $auditMatch.Groups[2].Value
$treeSha = $auditMatch.Groups[3].Value
$scope = $auditMatch.Groups[4].Value
$coverage = $auditMatch.Groups[5].Value
$trxPassed = $auditMatch.Groups[6].Value
$reasons = $auditMatch.Groups[7].Value

$branch = "$(& git -C $root rev-parse --abbrev-ref HEAD)".Trim()
$manifestFirstLine = ([IO.File]::ReadLines($manifestFull) | Select-Object -First 1)
$baseSha = $manifestFirstLine.Substring('# candidate-manifest v2 base='.Length).Trim()

$bt = [char]96
$rerunArgs = if ($scope -eq 'tooling') { "-Mode tooling -Manifest $manifestFull" } else { "-Mode full -Manifest $manifestFull -LockWaitSeconds 300" }
$verifyDirective = if ($auditStatus -eq 'ESCALATE') {
    "Do candidate sửa verifier/harness/CI ($reasons), BẮT BUỘC leo thang chạy lại local ${bt}.\scripts\verify-linux.ps1 $rerunArgs${bt}."
} else {
    "Chạy ${bt}.\scripts\verify-evidence-audit.ps1 -Manifest $manifestFull -VerifyLog $logFull${bt} (ghi nhãn ${bt}AUDITED_G3_LOG${bt}) cộng thêm tối thiểu 1 Targeted Probe độc lập cho phạm vi rủi ro nhất."
}

$reasonsSuffix = if ($reasons) { " (${bt}reasons=$reasons${bt})" } else { '' }
$fence = "$bt$bt$bt"
$trxSummary = if ($coverage -in 'FULL_ALL', 'FULL_BACKEND') { "trx_passed=$trxPassed" } else { "trx_passed=N/A" }
$card = @"
# G4 Blind-First Launch Card — $Task (Tier $Tier)

- **Worktree (absolute):** ${bt}$canonicalRoot${bt}
- **Branch / Base SHA:** ${bt}$branch${bt} / ${bt}$baseSha${bt}
- **Manifest:** ${bt}$manifestFull${bt}
- **Manifest SHA-256:** ${bt}$manifestSha${bt}
- **Candidate Tree:** ${bt}$treeSha${bt}
- **G3 Verify Log:** ${bt}$logFull${bt} (${bt}scope=$scope${bt}, ${bt}coverage=$coverage${bt}, ${bt}$trxSummary${bt})
- **Evidence Audit Status:** ${bt}$auditStatus${bt}$reasonsSuffix

## Copy-Paste 5-Line Blind-First Prompt (Independent Tab)

${fence}text
1. Chạy Blind-First G4 (${bt}`$review-gate${bt}, Tier $Tier, 100% READ-ONLY) cho ${bt}$Task${bt} trực tiếp tại worktree tuyệt đối ${bt}$canonicalRoot${bt} (branch ${bt}$branch${bt}, base ${bt}$baseSha${bt}).
2. Xác nhận ${bt}candidate-manifest.ps1 -Verify $manifestFull${bt} khớp cứng ${bt}manifest_sha256=$manifestSha${bt} (${bt}tree=$treeSha${bt}) và đọc full change-set (committed + staged + unstaged + untracked) trước khi xem ghi chú G3.
3. $verifyDirective
4. Đối chiếu toàn bộ thay đổi với ${bt}AGENTS.md${bt}, ${bt}docs/WORKFLOW.md${bt}, ${bt}docs/TOOLING.md${bt} và các spec/decision liên quan; phân loại severity ${bt}P0${bt}–${bt}P3${bt} kèm ${bt}path:line${bt}, hậu quả và hướng sửa tối thiểu.
5. Không sửa bất kỳ file nào trong repo và không tự commit/push/PR; chốt verdict ${bt}PASS${bt}/${bt}CONDITIONAL${bt}/${bt}BLOCK${bt} gắn cứng ${bt}manifest_sha256=$manifestSha${bt} bằng tiếng Việt.
${fence}
"@

[IO.Directory]::CreateDirectory((Split-Path -Parent $outFull)) | Out-Null
[IO.File]::WriteAllText($outFull, $card.TrimEnd() + "`n", $utf8NoBom)
Write-Output "G4_LAUNCH_CARD=OK status=$auditStatus manifest_sha256=$manifestSha tree=$treeSha out=$outFull"
exit 0
