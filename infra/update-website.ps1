param([string]$Message = '')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if ((& git branch --show-current).Trim() -ne 'main') { throw 'Switch to main before deployment.' }

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)." }
}

Invoke-Checked npm.cmd @('run', 'check')
Invoke-Checked npm.cmd @('test')
Invoke-Checked npm.cmd @('run', 'build')

if ($Message) {
    Invoke-Checked git @('add', '-A')
    & git diff --cached --quiet
    if ($LASTEXITCODE -eq 1) { Invoke-Checked git @('commit', '-m', $Message) }
    elseif ($LASTEXITCODE -ne 0) { throw 'Git diff failed.' }
}
if (& git status --porcelain) { throw 'Commit the remaining changes or use -Message before deploying.' }
Invoke-Checked git @('push', 'origin', 'main')
$commit = (& git rev-parse --short HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Git commit lookup failed.' }
$archive = Join-Path $env:TEMP "travel360-$commit.tar.gz"
$remote = "/tmp/travel360-$commit.tar.gz"
$compose = 'docker compose --env-file .env -f infra/compose.yml -f infra/compose.appwrite.yml'
Invoke-Checked tar.exe @('-czf', $archive, 'dist/web')
try {
    Invoke-Checked scp @($archive, "gijs@192.168.2.55:$remote")
    $command = "cd /root/travel360 && git pull --ff-only origin main && test `"`$(git rev-parse --short HEAD)`" = $commit && tar -xzf $remote && $compose build api web && $compose up -d --no-build && $compose ps"
    Invoke-Checked ssh @('-t', 'gijs@192.168.2.55', "su - root -c '$command'")
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        try {
            $health = Invoke-RestMethod 'https://travel360.gijsoverweel.nl/api/v1/health/ready' -TimeoutSec 10
            if ($health.state -eq 'ready') { Write-Host "Travel360 $commit is online."; exit 0 }
        } catch { Start-Sleep -Seconds 2 }
    }
    throw 'The public API did not become ready.'
} finally {
    Remove-Item -LiteralPath $archive -ErrorAction SilentlyContinue
}
