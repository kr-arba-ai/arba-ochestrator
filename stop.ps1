# 에이전트 오피스 끄기. 이 폴더의 서버만 끈다. 사용: .\stop.ps1   묻지 않고 끄기: .\stop.ps1 -Force
# 진행 중이던 업무는 '중단됨' 으로 남고, 다음에 켠 뒤 이어서 할 수 있다. 취소하면 종료 코드 2 를 돌려준다.
param([switch]$Force)
$root = $PSScriptRoot
$run = "$root\backend\run.py"

function Get-Servers {
  @(Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($run) })
}

$servers = Get-Servers
if (-not $servers) { Write-Host "켜져 있는 서버가 없습니다."; exit 0 }

if (-not $Force) {
  $portLine = Select-String -Path "$root\.env" -Pattern "^PORT=(\d+)" | Select-Object -First 1
  $port = if ($portLine) { $portLine.Matches[0].Groups[1].Value } else { "18450" }
  # 서버가 답하지 않으면 묻지 않고 끈다
  try { $active = @((Invoke-RestMethod "http://127.0.0.1:$port/api/office" -TimeoutSec 5).active).Count } catch { $active = 0 }
  if ($active -gt 0) {
    $answer = Read-Host "진행 중인 업무가 $active 건 있습니다. 끄면 중단됩니다. 그래도 끌까요? (y/n)"
    if ($answer -ne "y") { Write-Host "그대로 두었습니다."; exit 2 }
  }
}

foreach ($s in $servers) { Stop-Process -Id $s.ProcessId -Force -ErrorAction SilentlyContinue }
foreach ($i in 1..20) { if (-not (Get-Servers)) { Write-Host "껐습니다."; exit 0 }; Start-Sleep -Milliseconds 250 }
Write-Host "서버가 꺼지지 않았습니다. 관리자 권한으로 켠 서버라면 관리자 권한으로 꺼 주세요."
exit 1
