[CmdletBinding()]
param(
    [string]$ImagePrefix = 'tra-hien-p3-10',
    [string]$Version = 'candidate',
    [ValidateRange(0, 3600)][int]$LockWaitSeconds = 0
)
$ErrorActionPreference = 'Stop'
if ($ImagePrefix -notmatch '^tra-hien-p3-10(?:-[a-z0-9-]+)?$' -or $Version -notmatch '^[a-zA-Z0-9_.-]+$') {
    throw 'Use locally built P3-10 images.'
}

$root = Split-Path (Split-Path $PSScriptRoot)
$run = [Guid]::NewGuid().ToString('N').Substring(0, 12)
$project = "p310-$run"
$restoreProject = "$project-restore"
$artifacts = Join-Path $root "artifacts/p3-10/drill-$run"
$envFile = Join-Path $artifacts '.env.compose'
$backupDir = Join-Path $artifacts 'backups'
$encoding = [Text.UTF8Encoding]::new($false)

function Docker {
    & docker.exe @args
    if ($LASTEXITCODE -ne 0) { throw "Docker command failed (exit $LASTEXITCODE)." }
}
function Compose {
    Docker compose --env-file $envFile -p $project -f "$root/infra/compose.prod.yml" @args
}
function RestoreCompose {
    Docker compose --env-file $envFile -p $restoreProject -f "$root/infra/compose.restore.yml" @args
}
function Set-EnvFile($file, $lines) {
    [IO.File]::WriteAllLines((Join-Path $artifacts $file), [string[]]$lines, $encoding)
}
function New-Credential {
    $bytes = New-Object byte[] 24
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}
function Free-Port {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    try { $listener.LocalEndpoint.Port } finally { $listener.Stop() }
}
function Probe([string]$path, [int]$expected) {
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        $status = & curl.exe --silent --noproxy '*' --max-time 5 --ssl-revoke-best-effort --cacert $ca --output NUL --write-out '%{http_code}' "$shopUrl$path"
        if ($LASTEXITCODE -eq 0 -and $status -eq [string]$expected) {
            Write-Output "HTTP $status $path"
            return
        }
        Start-Sleep -Seconds 2
    }
    throw "Expected HTTP $expected for $path. Last status was $status."
}

New-Item -ItemType Directory -Force -Path $artifacts,$backupDir,(Join-Path $artifacts 'caddy') | Out-Null
Write-Output "Drill evidence directory $artifacts"

# Same machine lock as the mandatory verifier. Fail closed on contention or a residual labelled verifier.
$lockDir = Join-Path ([IO.Path]::GetTempPath()) 'tra-hien-locks'
[IO.Directory]::CreateDirectory($lockDir) | Out-Null
$lockPath = [IO.Path]::GetFullPath((Join-Path $lockDir 'heavy-pg-verify.lock'))
$lock = $null
$lockWait = [Diagnostics.Stopwatch]::StartNew()
while ($null -eq $lock) {
    try {
        $lock = [IO.FileStream]::new($lockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read)
    } catch {
        if ($_.Exception.GetBaseException().HResult -notin @(-2147024864, -2147024863) -or $lockWait.Elapsed.TotalSeconds -ge $LockWaitSeconds) {
            throw
        }
        Start-Sleep -Milliseconds 250
    }
}
$canClean = $false
$restoreCanClean = $false
$processEnv = [EnvironmentVariableTarget]::Process
$drillEnvironment = '^(TP_|COMPOSE_)|^(APP_VERSION|DOCKER_CONTEXT|DOCKER_HOST|DOCKER_TLS_VERIFY|DOCKER_CERT_PATH|NO_PROXY)$'
$savedEnvironment = @(Get-ChildItem Env: | Where-Object Name -Match $drillEnvironment)
try {
    # Compose gives inherited environment precedence over --env-file. Clear the
    # inherited project and deployment inputs before creating the disposable stack.
    foreach ($entry in $savedEnvironment) {
        [Environment]::SetEnvironmentVariable($entry.Name, $null, $processEnv)
    }
    $env:DOCKER_CONTEXT = 'desktop-linux'
    $endpoint = Docker context inspect desktop-linux --format '{{.Endpoints.docker.Host}}'
    if ($endpoint -ne 'npipe:////./pipe/dockerDesktopLinuxEngine') {
        throw 'Local drill requires the Docker Desktop Linux named pipe.'
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $scope = ([BitConverter]::ToString($sha.ComputeHash($encoding.GetBytes($lockPath.ToLowerInvariant()))) -replace '-', '').ToLowerInvariant().Substring(0, 16)
    } finally { $sha.Dispose() }
    if (Docker ps -q --filter "label=org.tra-hien.verify-lock=$scope") {
        throw 'Residual verifier workload detected.'
    }
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $branch = (& git -C $root rev-parse --abbrev-ref HEAD 2>$null)
        $branchExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($branchExit -ne 0 -or [string]::IsNullOrWhiteSpace($branch)) { $branch = 'unknown' } else { $branch = $branch.Trim() }
    $metadata = $encoding.GetBytes((@{ pid=$PID; mode='p3-10-drill'; run_id=$run; container_name=$project; branch=$branch; worktree=$root; started_utc=[DateTime]::UtcNow.ToString('o') } | ConvertTo-Json -Compress))
    $lock.SetLength(0)
    $lock.Write($metadata, 0, $metadata.Length)
    $lock.Flush($true)
    Write-Output 'Acquired host PG lock.'

    $postgresPassword = New-Credential
    $ownerPassword = New-Credential
    $appPassword = New-Credential
    $backupPassword = New-Credential
    $certPassword = New-Credential
    $restorePassword = New-Credential
    $restoreAppPassword = New-Credential
    $revalidateSecret = New-Credential
    $storeInternalSecret = New-Credential
    $name = "teapremium_drill_$run"
    $restoreName = "teapremium_restore_$run"
    $prefix = $artifacts.Replace('\', '/')
    $infraPath = (Join-Path $root 'infra').Replace('\', '/')
    $httpPort = Free-Port
    $httpsPort = Free-Port
    $octet = Get-Random -Minimum 32 -Maximum 224
    $shopUrl = "https://shop.localhost:$httpsPort"
    $adminUrl = "https://admin.localhost:$httpsPort"
    $ca = Join-Path $artifacts 'root.crt'

    $certDir = Join-Path $artifacts 'iam'
    $oldCertDir = Join-Path $certDir 'previous/cert-a'
    $candidateRecord = Join-Path $artifacts 'release.txt'
    $stateDir = Join-Path $artifacts 'release-state'

    function New-Certificate($path, $label) {
        $rsa = [Security.Cryptography.RSA]::Create(2048)
        try {
            $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
                "CN=Disposable P3-10 $label", $rsa, [Security.Cryptography.HashAlgorithmName]::SHA256,
                [Security.Cryptography.RSASignaturePadding]::Pkcs1)
            $cert = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-10), [DateTimeOffset]::UtcNow.AddDays(1))
            try {
                [IO.File]::WriteAllBytes($path, $cert.Export('Pfx', $certPassword))
                Write-Output "Synthetic certificate $label fingerprint: $($cert.Thumbprint)"
            } finally { $cert.Dispose() }
        } finally { $rsa.Dispose() }
    }

    function Use-Api([string]$role, [string]$password, [string]$previous = '') {
        $lines = @(
            "ConnectionStrings__Default=Host=postgres;Port=5432;Database=$name;Username=$role;Password=$password;Timeout=3;Command Timeout=3",
            "REVALIDATE_SECRET=$revalidateSecret",
            "STORE_INTERNAL_SECRET=$storeInternalSecret"
        )
        if ($previous) { $lines += "Iam__PreviousKeyCertificates__0=$previous" }
        Set-EnvFile '.env.api' $lines
    }

    function Release-Image([string]$service, [string]$tag) {
        $image = "${ImagePrefix}-${service}:$tag"
        $digests = Docker image inspect --format '{{json .RepoDigests}}' $image | ConvertFrom-Json
        $ref = $digests | Where-Object { $_ -match "^$ImagePrefix-$service@sha256:[0-9a-f]{64}$" } | Select-Object -First 1
        if (!$ref) { throw "Local digest unavailable for $service." }
        $id = Docker image inspect --format '{{.Id}}' $ref
        Write-Host "$service $ref $id"
        $ref
    }

    function Write-Release([string]$apiTag, [string]$schemaOverride = '', [string]$migrateTag = $Version) {
        $plan = Docker run --rm --network none "${ImagePrefix}-migrate:$migrateTag" plan
        if ($schemaOverride) { $plan = $schemaOverride }
        $commitId = [Guid]::NewGuid().ToString('N') + $run.Substring(0, 8)
        $lines = @('format=1',"commit=$commitId",'verification=local',"schema=$plan")
        foreach ($service in 'api','store','admin','migrate','backup') {
            $tag = if ($service -eq 'api') { $apiTag } elseif ($service -eq 'migrate') { $migrateTag } else { $Version }
            $lines += "$service=$(Release-Image $service $tag)"
        }
        [IO.File]::WriteAllText($candidateRecord, ($lines -join "`n") + "`n", $encoding)
    }

    function Invoke-Deployment([int]$expected, [string]$mode = 'deploy') {
        if ($mode -eq 'deploy') { & $bash "$root/infra/release/deploy.sh" } else { & $bash "$root/infra/release/deploy.sh" $mode }
        if ($LASTEXITCODE -ne $expected) { throw "Unexpected deployment exit: $LASTEXITCODE instead of $expected." }
    }

    function Assert-Csrf([string]$jar, [string]$token) {
        $loginBody = Join-Path $artifacts 'csrf-login.json'
        [IO.File]::WriteAllText($loginBody, '{"email":"missing@example.test","password":"synthetic-only"}', $encoding)
        $result = & curl.exe --silent --noproxy '*' --max-time 10 --ssl-revoke-best-effort --cacert $ca -b $jar -H "X-CSRF-TOKEN: $token" -H 'Content-Type: application/json' --data-binary "@$loginBody" --output NUL --write-out '%{http_code}' "$adminUrl/api/v1/admin/auth/login"
        if ($LASTEXITCODE -or $result -ne '401') { throw "Retained CSRF token failed validation (got HTTP $result)." }
    }

    New-Item -ItemType Directory -Force -Path $certDir,$oldCertDir,$stateDir | Out-Null
    New-Certificate (Join-Path $certDir 'active.pfx') A
    [IO.File]::WriteAllText((Join-Path $certDir 'active.password'), $certPassword, $encoding)

    Docker run --rm --network none --mount "type=bind,source=$artifacts,target=/keys" --entrypoint age-keygen "${ImagePrefix}-backup:$Version" -o /keys/identity.key
    $recipient = Docker run --rm --network none --mount "type=bind,source=$artifacts,target=/keys,readonly" --entrypoint age-keygen "${ImagePrefix}-backup:$Version" -y /keys/identity.key
    Set-EnvFile '.env.compose' @(
        "TP_IMAGE_PREFIX=$ImagePrefix", "APP_VERSION=$Version", "TP_CONFIG_DIR=$prefix", "TP_IAM_CERT_DIR=$prefix/iam",
        "TP_DATABASE=$name", "TP_RESTORE_DATABASE=$restoreName", "TP_RESTORE_KEY_FILE=$prefix/identity.key", "TP_BACKUP_DIR=$prefix/backups",
        "TP_CADDY_TLS_FILE=$infraPath/caddy/local-tls.caddy", "TP_CADDY_SERVERS_FILE=$infraPath/caddy/local-servers.caddy",
        "TP_CADDY_STATE_DIR=$prefix/caddy", 'TP_BIND_ADDRESS=127.0.0.1', "TP_HTTP_PORT=$httpPort", "TP_HTTPS_PORT=$httpsPort",
        'TP_SHOP_HOST=shop.localhost', 'TP_ADMIN_HOST=admin.localhost', "TP_CADDY_IP=172.30.$octet.10", "TP_EDGE_SUBNET=172.30.$octet.0/24"
    )
    $roles = @("TP_OWNER_PASSWORD=$ownerPassword", "TP_APP_PASSWORD=$appPassword", "TP_READONLY_PASSWORD=$backupPassword")
    Set-EnvFile '.env.postgres' (@("POSTGRES_PASSWORD=$postgresPassword") + $roles)
    Set-EnvFile '.env.restore-postgres' @("POSTGRES_PASSWORD=$restorePassword", "TP_OWNER_PASSWORD=$(New-Credential)", "TP_APP_PASSWORD=$restoreAppPassword", "TP_READONLY_PASSWORD=$(New-Credential)")
    Set-EnvFile '.env.migrate' @("PGPASSWORD=$ownerPassword")
    Set-EnvFile '.env.backup' @("PGPASSWORD=$backupPassword", "AGE_RECIPIENT=$recipient", "TP_BACKUP_LOCAL_ONLY=1")
    Set-EnvFile '.env.restore' @("PGPASSWORD=$restorePassword")
    Set-EnvFile '.env.store' @(
        "REVALIDATE_SECRET=$revalidateSecret",
        "STORE_INTERNAL_SECRET=$storeInternalSecret",
        'GA4_MEASUREMENT_ID=G-DRILL00001',
        'MEDIA_PUBLIC_BASE_URL=https://media.localhost'
    )
    Use-Api 'tp_app' $appPassword

    Compose config --quiet
    RestoreCompose config --quiet
    $canClean = $true
    Compose up -d --wait --wait-timeout 90 postgres
    Compose up -d api store admin caddy
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & docker.exe compose --env-file $envFile -p $project -f "$root/infra/compose.prod.yml" cp caddy:/state/data/caddy/pki/authorities/local/root.crt $ca 2>$null
            $cpExit = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevEap
        }
        if ($cpExit -eq 0 -and (Test-Path -LiteralPath $ca)) { break }
        Start-Sleep -Seconds 2
    }
    if (!(Test-Path -LiteralPath $ca)) {
        Compose ps --all
        Compose logs --tail 25 caddy
        throw 'Caddy CA was not available.'
    }
    Probe '/health/ready' 503
    Compose exec -T api curl -fsS http://127.0.0.1:8080/health/live
    $git = (Get-Command git.exe).Source
    $bash = Join-Path (Split-Path (Split-Path $git)) 'bin/bash.exe'
    if (!(Test-Path -LiteralPath $bash)) { throw 'Git for Windows Bash is required for the smoke and deploy scripts.' }
    $env:TP_SHOP_URL = $shopUrl
    $env:TP_ADMIN_URL = $adminUrl
    $env:TP_SMOKE_CA_FILE = $ca
    $env:NO_PROXY = '*'
    $env:COMPOSE_PROJECT_NAME = $project
    $env:TP_COMPOSE_ENV = $envFile.Replace('\', '/')
    $env:TP_LOCAL_RELEASE = '1'
    $env:TP_RELEASE_REPOSITORY = $ImagePrefix
    $env:TP_RELEASE_FILE = $candidateRecord.Replace('\', '/')
    $env:TP_RELEASE_STATE_DIR = $stateDir.Replace('\', '/')
    $env:TP_RELEASE_WAIT_SECONDS = '25'
    Write-Release $Version
    Invoke-Deployment 1 # Missing previous release outside bootstrap.
    $env:TP_BOOTSTRAP = '1'
    Invoke-Deployment 0
    Remove-Item Env:TP_BOOTSTRAP
    $stateFile = Join-Path $stateDir 'known-good'
    $originalRelease = (Get-FileHash -LiteralPath $stateFile -Algorithm SHA256).Hash
    Probe '/health/ready' 200
    Write-Output 'Production readiness accepted the provisioned tp_app connection.'
    Compose --profile tools run --rm --no-deps migrate
    & $bash "$root/infra/release/smoke.sh"
    if ($LASTEXITCODE) { throw 'Smoke tests failed.' }
    Compose --profile tools run --rm --no-deps caddy-check
    $headers = & curl.exe --silent --noproxy '*' --ssl-revoke-best-effort --cacert $ca --head "$shopUrl/"
    if ($LASTEXITCODE -or !($headers -match '^X-Robots-Tag: noindex, nofollow')) { throw 'Shop noindex header missing.' }
    $spoofBody = Join-Path $artifacts 'not-found-spoof.json'
    [IO.File]::WriteAllText($spoofBody, '{"path":"/drill-spoof","isBot":false}', $encoding)
    $spoofStatus = & curl.exe --silent --noproxy '*' --max-time 10 --ssl-revoke-best-effort --cacert $ca -X POST -H 'Content-Type: application/json' -H "X-Store-Internal-Secret: $storeInternalSecret" --data-binary "@$spoofBody" --output NUL --write-out '%{http_code}' "$shopUrl/api/v1/store/not-found"
    if ($LASTEXITCODE -ne 0 -or $spoofStatus -notin @('401', '403')) { throw "External X-Store-Internal-Secret spoof probe was not rejected (expected 401/403, got HTTP $spoofStatus)." }
    $spoofCount = Compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U tp_app -d $name -c "SELECT count(*) FROM content.not_found_logs WHERE path = '/drill-spoof'"
    if ($spoofCount -ne '0') { throw "External 404 spoof probe wrote to content.not_found_logs (count=$spoofCount)." }
    Write-Output "Caddy stripped external X-Store-Internal-Secret header (HTTP $spoofStatus, 0 rows persisted)."

    Compose stop postgres
    Probe '/health/ready' 503
    Compose exec -T api curl -fsS http://127.0.0.1:8080/health/live
    Compose up -d --wait --wait-timeout 90 postgres
    Probe '/health/ready' 200

    foreach ($choice in @(@('tp_owner',$ownerPassword),@('tp_readonly',$backupPassword))) {
        Use-Api $choice[0] $choice[1]
        Compose up -d --no-deps --force-recreate api
        Probe '/health/ready' 503
        Probe '/api/v1/store/settings' 503
        Compose exec -T api curl -fsS http://127.0.0.1:8080/health/live
        Write-Output "Production HTTP rejected database role $($choice[0])."
    }
    Use-Api 'tp_app' $appPassword
    Compose up -d --no-deps --force-recreate api
    Probe '/health/ready' 200

    $jar = Join-Path $artifacts 'cookies-a'
    $csrf = & curl.exe --fail --silent --noproxy '*' --ssl-revoke-best-effort --cacert $ca -c $jar "$adminUrl/api/v1/admin/auth/csrf"
    if ($LASTEXITCODE) { throw 'Initial CSRF request failed.' }
    $token = ($csrf | ConvertFrom-Json).token
    Assert-Csrf $jar $token
    Compose up -d --no-deps --force-recreate api
    Probe '/health/ready' 200
    Assert-Csrf $jar $token

    Compose stop api
    Copy-Item -LiteralPath (Join-Path $certDir 'active.pfx') -Destination (Join-Path $oldCertDir 'certificate.pfx')
    Copy-Item -LiteralPath (Join-Path $certDir 'active.password') -Destination (Join-Path $oldCertDir 'password')
    New-Certificate (Join-Path $certDir 'active.pfx') B
    Compose up -d --no-deps --force-recreate api
    Probe '/health/ready' 503
    Probe '/api/v1/store/settings' 503
    $previousCert = Join-Path $oldCertDir 'certificate.pfx'
    $correctPrevious = [IO.File]::ReadAllBytes($previousCert)
    Copy-Item -LiteralPath (Join-Path $certDir 'active.pfx') -Destination $previousCert -Force
    Use-Api 'tp_app' $appPassword 'cert-a'
    Compose up -d --no-deps --force-recreate api
    Probe '/health/ready' 503
    [IO.File]::WriteAllBytes($previousCert, $correctPrevious)
    Compose up -d --no-deps --force-recreate api
    Probe '/health/ready' 200
    Assert-Csrf $jar $token
    Compose run --rm --no-deps api rotate-data-protection-key
    Compose up -d --no-deps --force-recreate api
    Probe '/health/ready' 200
    Assert-Csrf $jar $token
    $newJar = Join-Path $artifacts 'cookies-b'
    $fresh = & curl.exe --fail --silent --noproxy '*' --ssl-revoke-best-effort --cacert $ca -c $newJar "$adminUrl/api/v1/admin/auth/csrf"
    if ($LASTEXITCODE) { throw 'New CSRF request failed.' }
    Assert-Csrf $newJar (($fresh | ConvertFrom-Json).token)
    Write-Output 'Certificate A replacement and A-to-B rotation preserved old CSRF and issued new protected data.'

    $seed = "INSERT INTO crm.customers(id,code,full_name,zalo_name,origin) VALUES ('5f84d512-2d6e-4e3e-a425-91018eece955','KH900001','Synthetic restore marker','Synthetic contact','admin')"
    Compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U tp_owner -d $name -c $seed
    $metricsSql = Get-Content -LiteralPath (Join-Path $root 'infra/release/verify-restore.sql') -Raw
    $sourceMetrics = Compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U tp_readonly -d $name -c $metricsSql
    Compose --profile tools run --rm --no-deps backup
    $backup = Get-ChildItem -LiteralPath $backupDir -Directory | Sort-Object Name -Descending | Select-Object -First 1
    $archive = Join-Path $backup.FullName 'database.dump.age'
    $sidecar = "$archive.sha256"
    $digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ((Get-Content -LiteralPath $sidecar -Raw).Trim() -ne "$digest  database.dump.age") { throw 'Backup checksum differs.' }

    $restoreCanClean = $true
    RestoreCompose up -d --wait --wait-timeout 90 restore-db
    [IO.File]::AppendAllText($archive, 'tamper')
    & docker.exe compose --env-file $envFile -p $restoreProject -f "$root/infra/compose.restore.yml" --profile tools run --rm --no-deps restore $backup.Name
    if ($LASTEXITCODE -ne 1) { throw 'Corrupt backup did not fail with the expected error.' }
    $stream = [IO.File]::OpenWrite($archive)
    try { $stream.SetLength($stream.Length - 6) } finally { $stream.Dispose() }
    RestoreCompose --profile tools run --rm --no-deps restore $backup.Name
    $query = 'SELECT count(*) FROM crm.customers WHERE code = ''KH900001'''
    $restoredCount = RestoreCompose exec -T restore-db psql -XAt -v ON_ERROR_STOP=1 -U tp_app -d $restoreName -c $query
    if ($restoredCount -ne '1') { throw 'Synthetic customer was not restored and readable by tp_app.' }
    $restoredMetrics = RestoreCompose exec -T restore-db psql -XAt -v ON_ERROR_STOP=1 -U tp_readonly -d $restoreName -c $metricsSql
    if ($restoredMetrics -ne $sourceMetrics) { throw 'Restored metrics differ from the source.' }
    Write-Output "Restore metrics matched (orders|customers|stock): $restoredMetrics"
    Write-Output 'Restored synthetic data verified using tp_app.'

    Set-EnvFile '.env.restore-api' @(
        'ASPNETCORE_ENVIRONMENT=Production', 'Iam__AdminHost=admin.localhost',
        'Iam__KeyCertificatePath=/run/teapremium/iam/active.pfx',
        'Iam__KeyCertificatePasswordFile=/run/teapremium/iam/active.password',
        'Iam__PreviousKeyCertificates__0=cert-a',
        "ConnectionStrings__Default=Host=restore-db;Port=5432;Database=$restoreName;Username=tp_app;Password=$restoreAppPassword;Timeout=3"
    )
    Docker run --rm --network "${restoreProject}_restore" --env-file (Join-Path $artifacts '.env.restore-api')         --mount "type=bind,source=$certDir,target=/run/teapremium/iam,readonly" "${ImagePrefix}-api:$Version" check-data-protection-keys

    $brokenVersion = "broken-$run"
    $brokenDockerfile = "FROM ${ImagePrefix}-api:$Version" + [char]10 + 'ENTRYPOINT ["sh", "-c", "exit 1"]'
    $brokenDockerfile | docker.exe build -q -t "${ImagePrefix}-api:$brokenVersion" -
    if ($LASTEXITCODE) { throw 'Failed to build the deliberately broken release image.' }
    Write-Release $brokenVersion (('0' * 64) + ':' + ('1' * 64))
    Invoke-Deployment 1 # Claimed migration plan differs from the actual bundle.
    Write-Release $brokenVersion
    $env:TP_PREVIOUS_VERSION = 'arbitrary'
    Invoke-Deployment 2
    Remove-Item Env:TP_PREVIOUS_VERSION
    $valid = [IO.File]::ReadAllText($candidateRecord)
    [IO.File]::WriteAllText($candidateRecord, $valid.Replace('format=1','format=2'), $encoding)
    Invoke-Deployment 1
    $digestLine = ($valid -split "`n" | Where-Object { $_ -like 'api=*' })
    [IO.File]::WriteAllText($candidateRecord, $valid.Replace($digestLine, "api=$ImagePrefix-api@sha256:" + ('0' * 64)), $encoding)
    Invoke-Deployment 1
    [IO.File]::WriteAllText($candidateRecord, $valid, $encoding)
    Compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U tp_owner -d $name -c 'CREATE TABLE platform.p310_schema_probe (id integer PRIMARY KEY)'
    Invoke-Deployment 1 # A real schema difference must stop the release.
    Compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U tp_owner -d $name -c 'DROP TABLE platform.p310_schema_probe'

    $knownApi = Release-Image 'api' $Version
    $retainedTag = "${ImagePrefix}-api:retain-$run"
    Docker tag $knownApi $retainedTag
    try {
        # Keep the old content addressable on Docker Desktop while moving its mutable tag.
        Docker tag "${ImagePrefix}-api:$brokenVersion" "${ImagePrefix}-api:$Version"
        Invoke-Deployment 1 # Bad runtime image must roll back without promoting the record.
        if ((Get-FileHash -LiteralPath $stateFile -Algorithm SHA256).Hash -ne $originalRelease) { throw 'Failed candidate changed known-good state.' }
        Probe '/health/ready' 200
        $apiId = Compose ps -q api
        $image = Docker inspect --format '{{.Config.Image}}' $apiId
        if ($image -ne $knownApi) { throw 'Recorded API digest was not restored after tag replacement.' }
    } finally {
        Docker tag $retainedTag "${ImagePrefix}-api:$Version"
        Docker image rm $retainedTag | Out-Null
    }
    Write-Release $Version
    Invoke-Deployment 0
    $ledger = Get-Content -LiteralPath $stateFile
    if ($ledger.Count -ne 20 -or $ledger[11] -eq $ledger[1]) { throw 'Release promotion did not retain previous metadata.' }

    # A release that appends one migration, on the real database and roles.
    $nextVersion = "next-$run"
    $nextDockerfile = @'
FROM __BASE__
USER root
RUN set -eu; \
    printf '999912310000_DrillNext %064d\n' 7 >> migration-list; \
    printf '%s:%s\n' "$(sha256sum migration-list | cut -d ' ' -f 1)" "$(printf '%s' "$(cut -d ' ' -f 1 migration-list)" | sha256sum | cut -d ' ' -f 1)" > schema-plan; \
    mv efbundle efbundle.real; \
    printf '%s\n' '#!/bin/sh' 'set -e' '/app/efbundle.real' 'exec psql -X -v ON_ERROR_STOP=1 -1 -f /app/next.sql' > efbundle; \
    printf '%s\n' 'CREATE TABLE IF NOT EXISTS platform.p310_next (id integer PRIMARY KEY);' "INSERT INTO public.\"__EFMigrationsHistory\" VALUES ('999912310000_DrillNext', '10.0.0') ON CONFLICT DO NOTHING;" > next.sql; \
    chmod 0755 efbundle; chmod 0644 next.sql migration-list schema-plan
USER 1654
'@
    $nextDockerfile.Replace('__BASE__', "${ImagePrefix}-migrate:$Version").Replace("`r", '') | docker.exe build -q -t "${ImagePrefix}-migrate:$nextVersion" -
    if ($LASTEXITCODE) { throw 'Failed to build the synthetic next migration image.' }
    $nextQuery = "SELECT count(*) FROM pg_tables WHERE schemaname = 'platform' AND tablename = 'p310_next'"
    $beforeNext = (Get-FileHash -LiteralPath $stateFile -Algorithm SHA256).Hash
    Write-Release $brokenVersion '' $nextVersion
    Invoke-Deployment 1 # The migration is applied, the unhealthy application rolls back.
    if ((Get-FileHash -LiteralPath $stateFile -Algorithm SHA256).Hash -ne $beforeNext) { throw 'Failed migration release changed known-good state.' }
    $nextTables = Compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U tp_owner -d $name -c $nextQuery
    if ($nextTables -ne '1') { throw 'The additive migration was not applied.' }
    Probe '/health/ready' 200
    Invoke-Deployment 0 'reapply'
    Write-Release $Version '' $nextVersion
    Invoke-Deployment 0 # The next healthy release continues from the migrated database.
    Write-Release $Version
    Invoke-Deployment 1 # A release without the applied migration must be refused.
    Write-Output 'Additive migration release: rollback, retry and older-release refusal PASS.'

    $originalCount = Compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U tp_app -d $name -c $query
    if ($originalCount -ne '1') { throw 'Source database changed during rollback.' }
    Write-Output 'P3-10 local drill PASS.'
} catch {
    if ($canClean) {
        try {
            Compose ps --all
            Compose logs --tail 25 postgres api caddy | ForEach-Object {
                $line = $_
                foreach ($value in @($postgresPassword, $ownerPassword, $appPassword, $backupPassword, $certPassword, $restorePassword, $revalidateSecret, $storeInternalSecret)) {
                    $line = $line.Replace($value, '[redacted]')
                }
                $line
            }
        } catch {
            Write-Output 'Could not collect disposable Compose diagnostics.'
        }
    }
    throw
} finally {
    $env:APP_VERSION = $Version
    try {
        if ($restoreCanClean) { RestoreCompose --profile tools down --volumes --remove-orphans }
    } finally {
        try {
            if ($canClean) { Compose --profile tools down --volumes --remove-orphans }
        } finally {
            $lock.Dispose()
            foreach ($entry in @(Get-ChildItem Env: | Where-Object Name -Match $drillEnvironment)) {
                [Environment]::SetEnvironmentVariable($entry.Name, $null, $processEnv)
            }
            foreach ($entry in $savedEnvironment) {
                [Environment]::SetEnvironmentVariable($entry.Name, $entry.Value, $processEnv)
            }
        }
    }
}
