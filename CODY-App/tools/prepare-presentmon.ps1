$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$destination = Join-Path $root 'run\current\Tools\PresentMon'
$executable = Join-Path $destination 'PresentMon.exe'
$expected = '809c339627136cb618b1c702a330045614d90bed42a9a4c74f0d817d8142845a'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
if (!(Test-Path -LiteralPath $executable) -or (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash -ne $expected) {
    $download = Join-Path $destination 'PresentMon.download'
    Invoke-WebRequest 'https://github.com/GameTechDev/PresentMon/releases/download/v2.6.1/PresentMon-2.6.1-x64.exe' -OutFile $download
    if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $expected) { throw 'PresentMon download checksum mismatch.' }
    Move-Item -LiteralPath $download -Destination $executable -Force
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'licenses\PresentMon-LICENSE.txt') -Destination (Join-Path $destination 'LICENSE.txt') -Force
Write-Host 'PresentMon 2.6.1 frame tracker verified.'
