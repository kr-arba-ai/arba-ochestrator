# 에이전트 오피스 다시 켜기. 사용: .\restart.ps1   화면도 다시 빌드: .\restart.ps1 -Build   묻지 않기: -Force
param([switch]$Build, [switch]$Force)
& "$PSScriptRoot\stop.ps1" -Force:$Force
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& "$PSScriptRoot\start.ps1" -Build:$Build
exit $LASTEXITCODE
