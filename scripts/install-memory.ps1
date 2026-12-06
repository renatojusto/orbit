param([string]$Version = 'v3.7.3')
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$destination = Join-Path $projectRoot '.local\tools\ai-memory'
$downloadDirectory = Join-Path $projectRoot '.local\downloads'
if (Test-Path -LiteralPath (Join-Path $destination 'ai-memory.exe')) {
    & (Join-Path $destination 'ai-memory.exe') --version
    exit $LASTEXITCODE
}
if ($Version -notmatch '^v\d+\.\d+\.\d+$') { throw 'Versão inválida.' }
New-Item -ItemType Directory -Force -Path $downloadDirectory | Out-Null
$archive = Join-Path $downloadDirectory "ai-memory-$Version.zip"
$releaseUrl = "https://github.com/akitaonrails/ai-memory/releases/download/$Version"
Invoke-WebRequest -UseBasicParsing -Uri "$releaseUrl/ai-memory-windows-x86_64.zip" -OutFile $archive
$checksum = (Invoke-WebRequest -UseBasicParsing -Uri "$releaseUrl/ai-memory-windows-x86_64.zip.sha256").Content
if ($checksum -is [byte[]]) { $checksum = [System.Text.Encoding]::UTF8.GetString($checksum) }
$expected = ($checksum.Trim() -split '\s+')[0].ToLowerInvariant()
$actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($expected -notmatch '^[a-f0-9]{64}$' -or $expected -ne $actual) { throw 'Checksum do ai-memory não confere. Instalação cancelada.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($archive)
try {
    $allowedRoot = [System.IO.Path]::GetFullPath($destination) + [System.IO.Path]::DirectorySeparatorChar
    foreach ($entry in $zip.Entries) {
        $target = [System.IO.Path]::GetFullPath((Join-Path $destination $entry.FullName))
        if (-not $target.StartsWith($allowedRoot, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Arquivo ZIP contém um caminho inseguro.' }
    }
} finally { $zip.Dispose() }
Expand-Archive -LiteralPath $archive -DestinationPath $destination
$binary = Join-Path $destination 'ai-memory.exe'
if (-not (Test-Path -LiteralPath $binary)) { throw 'Executável não encontrado no pacote.' }
& $binary --version
if ($LASTEXITCODE -ne 0) { throw 'Não foi possível validar o executável.' }
Write-Host 'ai-memory instalado somente neste projeto. PATH, hooks e inicialização do Windows não foram alterados.'
