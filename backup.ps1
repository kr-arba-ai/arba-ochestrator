# DB 를 통째로 백업한다. 사용: .\backup.ps1
# 업무 내용과 계정 정보가 들어 있으니 다른 곳에 올리거나 보내지 마세요. 되돌리는 방법은 README 에 있다.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$line = Select-String -Path "$root\.env" -Pattern "^DATABASE_URL=(.+)$" | Select-Object -First 1
if (-not $line) { Write-Host ".env 에 DATABASE_URL 이 없습니다."; exit 1 }
$url = [uri]$line.Matches[0].Groups[1].Value.Trim().Trim('"')
$user, $password = $url.UserInfo.Split(":", 2) | ForEach-Object { [uri]::UnescapeDataString($_) }

$tools = Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\pg_dump.exe" -ErrorAction SilentlyContinue | Sort-Object { [int]$_.Directory.Parent.Name } | Select-Object -Last 1
$dump = if ($tools) { $tools.FullName } else { (Get-Command pg_dump -ErrorAction SilentlyContinue).Source }
if (-not $dump) { Write-Host "pg_dump 를 찾지 못했습니다. PostgreSQL 을 설치해 주세요."; exit 1 }

New-Item -ItemType Directory -Force "$root\backups" | Out-Null
$file = "$root\backups\office-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
$port = if ($url.Port -gt 0) { $url.Port } else { 5432 }
$env:PGPASSWORD = $password   # 명령줄에 적으면 다른 프로그램이 볼 수 있어 환경변수로 넘긴다
try {
  & $dump -Fc --no-owner -h $url.Host -p $port -U $user -f $file $url.AbsolutePath.TrimStart("/")
  $failed = $LASTEXITCODE -ne 0
} finally { Remove-Item Env:PGPASSWORD }
if ($failed) { Write-Host "백업하지 못했습니다."; exit 1 }

& (Join-Path (Split-Path $dump) "pg_restore.exe") --list $file | Out-Null   # 읽을 수 있는 파일인지 확인
if ($LASTEXITCODE -ne 0) { Write-Host "백업 파일이 온전하지 않습니다: $file"; exit 1 }
Write-Host "백업했습니다: $file ($([math]::Round((Get-Item $file).Length / 1KB)) KB)"
