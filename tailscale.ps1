# 테일스케일로 열기. 사용: .\tailscale.ps1   닫기: .\tailscale.ps1 -Off
# 내 테일스케일 계정으로 로그인한 기기에서만 들어올 수 있다. 인터넷에는 공개되지 않는다.
param([switch]$Off)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$envFile = "$root\.env"
$command = Get-Command tailscale -ErrorAction SilentlyContinue
$tailscale = if ($command) { $command.Source } else { "$env:ProgramFiles\Tailscale\tailscale.exe" }
if (-not (Test-Path $tailscale)) { Write-Host "테일스케일이 설치되어 있지 않습니다."; exit 1 }

$utf8 = New-Object System.Text.UTF8Encoding($false)
$lines = [System.IO.File]::ReadAllLines($envFile, $utf8)
$portLine = $lines | Where-Object { $_ -match "^PORT=\d+" } | Select-Object -First 1
$port = if ($portLine) { $portLine.Split("=")[1].Trim() } else { "18450" }

if ($Off) {
  & $tailscale serve --http=$port off
  if ($LASTEXITCODE -ne 0) { exit 1 }
  Write-Host "테일스케일 주소를 닫았습니다."
  exit 0
}

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$status = & $tailscale status --json | Out-String | ConvertFrom-Json
if ($status.BackendState -ne "Running") { Write-Host "테일스케일이 연결되어 있지 않습니다. 로그인한 뒤 다시 실행해 주세요."; exit 1 }
$address = $status.Self.DNSName.TrimEnd(".")
$account = $status.User.("$($status.Self.UserID)").LoginName

# 이미 적어 둔 계정 목록은 그대로 둔다
$kept = $lines | Where-Object { $_ -notmatch "^TAILSCALE_HOST=" }
$kept += "TAILSCALE_HOST=$address"
if (-not ($kept | Where-Object { $_ -match "^TAILSCALE_USERS=\S" })) {
  $kept = @($kept | Where-Object { $_ -notmatch "^TAILSCALE_USERS=" }) + "TAILSCALE_USERS=$account"
}
[System.IO.File]::WriteAllLines($envFile, [string[]]$kept, $utf8)

# 테일스케일 연결 자체가 암호화되므로 http 로 연다(https 는 관리 화면에서 인증서를 켜야 한다)
& $tailscale serve --bg --http=$port "http://127.0.0.1:$port"
if ($LASTEXITCODE -ne 0) { Write-Host "테일스케일 주소를 열지 못했습니다."; exit 1 }
Write-Host "열었습니다: http://${address}:$port"
Write-Host "설정을 적용하려면 .\stop.ps1 다음에 .\start.ps1 을 실행하세요."
