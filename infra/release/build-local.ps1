[CmdletBinding()]
param(
    [string]$ImagePrefix = 'tra-hien-p3-10',
    [string]$Version = 'candidate',
    [string]$MediaPublicBaseUrl = 'https://media.localhost'
)

$ErrorActionPreference = 'Stop'
if ($ImagePrefix -notmatch '^tra-hien-p3-10(?:-[a-z0-9-]+)?$' -or $Version -notmatch '^[a-zA-Z0-9_.-]+$') {
    throw 'Use only local P3-10 image names.'
}
[Uri]$mediaUri = $null
if (
    [string]::IsNullOrEmpty($MediaPublicBaseUrl) -or
    $MediaPublicBaseUrl -match '\s' -or
    $MediaPublicBaseUrl -cnotmatch '^https://[^/\s@*?#"''\\]+' -or
    $MediaPublicBaseUrl.IndexOfAny([char[]]@('*', '?', '#', '\')) -ge 0 -or
    ($MediaPublicBaseUrl.Substring(8).Split('/')[0]).Contains('@') -or
    ![Uri]::TryCreate($MediaPublicBaseUrl, [UriKind]::Absolute, [ref]$mediaUri) -or
    $mediaUri.Scheme -ne 'https' -or
    [string]::IsNullOrEmpty($mediaUri.Host) -or
    $mediaUri.Host.Contains('*') -or
    $mediaUri.UserInfo.Length -ne 0 -or
    $mediaUri.Query.Length -ne 0 -or
    $mediaUri.Fragment.Length -ne 0
) {
    throw 'MediaPublicBaseUrl must be a strict https:// URL without whitespace, wildcards, userinfo, query, or fragment.'
}
$root = Split-Path (Split-Path $PSScriptRoot)
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$context = Join-Path $temp ("p310-context-" + [Guid]::NewGuid().ToString('N'))
$encoding = [Text.UTF8Encoding]::new($false)
[IO.Directory]::CreateDirectory($context) | Out-Null

function Build([string]$name, [string]$recipe, [string[]]$options = @()) {
    $tag = "${ImagePrefix}-${name}:$Version"
    docker --context desktop-linux build --progress plain -f $recipe @options -t $tag $context
    if ($LASTEXITCODE) { throw "Docker build failed for $name (exit $LASTEXITCODE)." }
    docker --context desktop-linux image inspect --format '{{.Id}} {{json .RepoDigests}}' $tag
    if ($LASTEXITCODE) { throw "Docker inspect failed for $name." }
}

try {
    $pipe = docker context inspect desktop-linux --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -or $pipe -ne 'npipe:////./pipe/dockerDesktopLinuxEngine') { throw 'Local Docker Desktop is required.' }
    $paths = @(git -C $root -c core.quotePath=false ls-files --cached --others --exclude-standard | Sort-Object -Unique)
    if ($LASTEXITCODE) { throw 'Could not enumerate the candidate context.' }
    foreach ($path in $paths) {
        $source = Join-Path $root $path
        if (!(Test-Path -LiteralPath $source -PathType Leaf)) { continue }
        $target = Join-Path $context $path
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
        Copy-Item -LiteralPath $source -Destination $target
    }

    # No real values. The temporary tree stays outside the worktree and is removed.
    $canaries = @(
        '.env', 'infra/sub/.env.local', 'backend/src/TeaPremium.Api/deep/.env',
        'apps/store/src/sub/canary.env', 'apps/admin/src/sub/canary.pfx',
        'packages/api-client/src/deep/canary.p12', 'infra/sub/canary.pkcs12',
        'backend/src/TeaPremium.Api/sub/canary.pem', 'apps/store/src/sub/canary.key',
        'backend/sub/secrets/marker.txt', 'infra/deep/iam/marker.txt',
        'apps/admin/deep/backups/marker.txt', 'packages/deep/artifacts/marker.txt',
        'infra/deep/canary.dump.age', 'apps/store/deep/backup-canary.sql'
    )
    foreach ($path in $canaries) {
        $target = Join-Path $context $path
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
        [IO.File]::WriteAllText($target, 'synthetic fixture', $encoding)
    }

    $probe = Join-Path $context 'p310-context-probe.Dockerfile'
    $files = ($canaries | ForEach-Object { "'/context/$_'" }) -join ' '
    $recipe = @(
        'FROM postgres:17-alpine AS context-probe',
        'COPY . /context',
        "RUN set -eu; for file in $files; do test ! -e `"`$file`"; done; test -f /context/infra/.env.example"
    ) -join "`n"
    [IO.File]::WriteAllText($probe, "$recipe`n", $encoding)
    Build 'context-probe' $probe
    Write-Output "Docker COPY excluded $($canaries.Count) synthetic paths and retained infra/.env.example."
    Build 'api' (Join-Path $context 'infra/Dockerfile.release-api') @('--target','api')
    Build 'migrate' (Join-Path $context 'infra/Dockerfile.release-api') @('--target','migrate')
    Build 'store' (Join-Path $context 'infra/Dockerfile.release-web') @('--build-arg','APP=store','--build-arg',"MEDIA_PUBLIC_BASE_URL=$MediaPublicBaseUrl")
    Build 'admin' (Join-Path $context 'infra/Dockerfile.release-web') @('--build-arg','APP=admin')
    Build 'backup' (Join-Path $context 'infra/Dockerfile.release-backup')
} finally {
    $actual = (Get-Item -LiteralPath $context).FullName
    if ([IO.Path]::GetDirectoryName($actual) -ne $temp.TrimEnd('\', '/') -or [IO.Path]::GetFileName($actual) -notmatch '^p310-context-[a-f0-9]{32}$') {
        throw 'Unexpected temporary context path.'
    }
    Remove-Item -LiteralPath $actual -Recurse -Force
}
