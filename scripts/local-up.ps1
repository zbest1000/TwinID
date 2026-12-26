# Starts the local TwinID test stack (see docker-compose.local.yml). Needs Docker Desktop.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
function New-Secret([int]$bytes, [switch]$Base64) {
  $b = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  if ($Base64) { return [Convert]::ToBase64String($b) }
  return -join ($b | ForEach-Object { $_.ToString('x2') })
}
if (-not (Test-Path '.env.local')) {
  @(
    "SESSION_SECRET=$(New-Secret 32)"
    "AUDIT_HMAC_KEY=$(New-Secret 32)"
    "INBOUND_WEBHOOK_SECRET=$(New-Secret 32)"
    "FIELD_ENCRYPTION_KEY=$(New-Secret 32 -Base64)"
    'SEARCH_PROVIDER=duckduckgo'
    'BREACH_PROVIDER=leakcheck'
    'ACCOUNT_PROVIDER=emailrep'
  ) | Set-Content -Path '.env.local' -Encoding ascii
  Write-Host 'Created .env.local with fresh local secrets.'
}
docker compose -f docker-compose.local.yml up --build -d
Write-Host ''
Write-Host 'TwinID is starting. Open http://localhost:3000 in about a minute.'
Write-Host 'Logs:  docker compose -f docker-compose.local.yml logs -f api'
Write-Host 'Stop:  docker compose -f docker-compose.local.yml down      (add -v to wipe the data)'
