param([string]$Directory = "artifacts/test-results", [ValidateRange(1, 3)][int]$ExpectedFiles = 3)
$ErrorActionPreference = "Stop"
$files = @(Get-ChildItem -LiteralPath $Directory -Filter *.trx -Recurse)
if ($files.Count -ne $ExpectedFiles) { throw "Expected $ExpectedFiles backend result files, found $($files.Count)." }
foreach ($file in $files) {
    [xml]$report = Get-Content -LiteralPath $file.FullName -Raw
    $counts = $report.TestRun.ResultSummary.Counters
    if ([int]$counts.total -le 0 -or [int]$counts.executed -ne [int]$counts.total -or
        [int]$counts.passed -ne [int]$counts.total) {
        throw "Failed, skipped or empty test run: $($file.Name)"
    }
    Write-Output "$($file.Name): $($counts.passed) passed, zero skipped."
}
