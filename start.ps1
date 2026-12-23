# 에이전트 오피스 켜기. 사용: .\start.ps1   화면 코드를 고쳤을 때: .\start.ps1 -Build
param([switch]$Build)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$python = "$root\backend\.venv\Scripts\python.exe"

if (-not (Test-Path "$root\.env")) {
  Write-Host ".env 가 없습니다. .env.example 을 .env 로 복사하고 DATABASE_URL 을 채워 주세요."
  exit 1
}
$portLine = Select-String -Path "$root\.env" -Pattern "^PORT=(\d+)" | Select-Object -First 1
$port = if ($portLine) { [int]$portLine.Matches[0].Groups[1].Value } else { 18450 }

# 테일스케일도 자기 주소에서 같은 포트 번호를 쓰므로, 이 PC 주소에서 쓰는 것만 본다
$here = "127.0.0.1", "0.0.0.0", "::1", "::"
if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -in $here }) {
  Write-Host "포트 $port 이(가) 이미 쓰이고 있습니다. 켜져 있다면 http://127.0.0.1:$port 로 들어가세요. 다시 켜려면 재시작 스크립트(restart.ps1)를 실행하세요."
  exit 0
}
if (-not (Test-Path $python)) {
  Write-Host "파이썬 패키지를 설치합니다."
  python -m venv "$root\backend\.venv"
  & $python -m pip install -q -r "$root\backend\requirements.txt"
  if ($LASTEXITCODE -ne 0) { throw "파이썬 패키지 설치에 실패했습니다" }
}
if ($Build -or -not (Test-Path "$root\frontend\dist\index.html")) {
  Write-Host "화면을 빌드합니다."
  Push-Location "$root\frontend"
  try {
    if (-not (Test-Path "node_modules")) { npm.cmd install; if ($LASTEXITCODE -ne 0) { throw "화면 패키지 설치에 실패했습니다" } }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "화면 빌드에 실패했습니다" }
  } finally { Pop-Location }
}

New-Item -ItemType Directory -Force "$root\logs" | Out-Null
$env:PYTHONUTF8 = "1"
Start-Process $python -ArgumentList "`"$root\backend\run.py`"" -WorkingDirectory "$root\backend" -WindowStyle Hidden `
  -RedirectStandardOutput "$root\logs\server.out.log" -RedirectStandardError "$root\logs\server.log"

foreach ($i in 1..40) {
  Start-Sleep -Milliseconds 500
  try { Invoke-WebRequest "http://127.0.0.1:$port/api/health" -UseBasicParsing -TimeoutSec 2 | Out-Null; Write-Host "켜졌습니다: http://127.0.0.1:$port"; exit 0 } catch { }
}
Write-Host "20초 안에 켜지지 않았습니다. 기록을 확인하세요: $root\logs\server.log"
exit 1
