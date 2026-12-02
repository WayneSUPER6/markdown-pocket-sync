[CmdletBinding()]
param(
    [string]$OutputDirectory = './dist',
    [string]$RuntimeZip,
    [string]$RuntimeSha256
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$manifest = Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json
if ($manifest.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version in package.json.' }
if ([bool]$RuntimeZip -ne [bool]$RuntimeSha256) { throw 'Specify both -RuntimeZip and -RuntimeSha256.' }

$sourceEntries = @(
    '.gitignore', 'LICENSE', 'README.md', 'package.json', 'start-publisher.cmd',
    'publisher/desktop.mjs', 'publisher/files.mjs', 'publisher/index.html', 'publisher/server.mjs', 'publisher/storage.mjs',
    'docs/.nojekyll', 'docs/app.js', 'docs/github.js', 'docs/icon-192.png', 'docs/icon-512.png', 'docs/index.html',
    'docs/manifest.webmanifest', 'docs/markdown.js', 'docs/protocol.js', 'docs/store.js', 'docs/styles.css', 'docs/worker.js',
    'guides/01-setup.md', 'guides/02-use.md', 'guides/03-release.md', 'guides/04-privacy.md',
    'examples/Sample Notes/Trips/Weekend walk.md', 'examples/Sample Notes/Welcome.md',
    'scripts/package.ps1', 'tests/fixture.mjs', 'tests/smoke.mjs'
)

$source = [ordered]@{}
foreach ($relative in $sourceEntries) {
    $item = Get-Item -LiteralPath $project -Force
    foreach ($part in $relative.Split('/')) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw ('Release source points to a link: ' + $relative)
        }
        $item = Get-Item -LiteralPath (Join-Path $item.FullName $part) -Force
    }
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw ('Release source must be an ordinary file: ' + $relative)
    }
    $source[$relative] = $item.FullName
}

$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
[void][IO.Directory]::CreateDirectory($output)
$epoch = [DateTimeOffset]::Parse('2025-01-01T00:00:00+00:00')

function Copy-ZipEntry {
    param([IO.Compression.ZipArchive]$Zip, [string]$Name, [IO.Stream]$Content)
    $entry = $Zip.CreateEntry($Name, [IO.Compression.CompressionLevel]::Optimal)
    $entry.LastWriteTime = $epoch
    $target = $entry.Open()
    try { $Content.CopyTo($target) } finally { $target.Dispose() }
}

function Write-Release {
    param([string]$Name, [System.Collections.IDictionary]$RuntimeFiles)
    $destination = Join-Path $output $Name
    $pending = $destination + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        $archive = [IO.Compression.ZipFile]::Open($pending, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($file in $source.GetEnumerator()) {
                $sourceStream = [IO.File]::OpenRead($file.Value)
                try { Copy-ZipEntry -Zip $archive -Name $file.Key -Content $sourceStream } finally { $sourceStream.Dispose() }
            }
            if ($RuntimeFiles) {
                foreach ($file in $RuntimeFiles.GetEnumerator()) {
                    $runtimeStream = $file.Value.Open()
                    try { Copy-ZipEntry -Zip $archive -Name $file.Key -Content $runtimeStream } finally { $runtimeStream.Dispose() }
                }
            }
        } finally { $archive.Dispose() }
        if (Test-Path -LiteralPath $destination) {
            throw ('Output file already exists: ' + $Name + '. Use a new output directory or release version.')
        }
        Move-Item -LiteralPath $pending -Destination $destination
        return $destination
    } finally {
        if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending -Force }
    }
}

$stem = 'markdown-pocket-sync-' + $manifest.version
$paths = @()
$runtime = $null
try {
    $runtimeFiles = $null
    if ($RuntimeZip) {
        if ($RuntimeSha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Enter the official SHA-256 value for the Node.js ZIP.' }
        $runtimePath = (Resolve-Path -LiteralPath $RuntimeZip).Path
        $actual = (Get-FileHash -LiteralPath $runtimePath -Algorithm SHA256).Hash
        if ($actual -ine $RuntimeSha256) { throw 'The Node.js archive does not match the supplied SHA-256.' }
        $runtime = [IO.Compression.ZipFile]::OpenRead($runtimePath)
        $exe = @($runtime.Entries | Where-Object FullName -Match '^node-v(?:2[2-9]|[3-9][0-9])\.\d+\.\d+-win-x64/node\.exe$')
        if ($exe.Count -ne 1) { throw 'Use the official Node.js Windows x64 ZIP (v22 or newer).' }
        $licenseName = $exe[0].FullName -replace 'node\.exe$', 'LICENSE'
        $license = $runtime.GetEntry($licenseName)
        if (!$license) { throw 'The Node.js ZIP is missing its license.' }
        $runtimeFiles = [ordered]@{ 'runtime/node.exe' = $exe[0]; 'runtime/LICENSE' = $license }
    }
    $paths += Write-Release -Name ($stem + '-source.zip')
    if ($runtimeFiles) { $paths += Write-Release -Name ($stem + '-windows-x64.zip') -RuntimeFiles $runtimeFiles }
    $sums = foreach ($path in $paths) {
        $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
        $hash + '  ' + [IO.Path]::GetFileName($path)
    }
    [IO.File]::WriteAllLines((Join-Path $output 'SHA256SUMS.txt'), [string[]]$sums, [Text.Encoding]::ASCII)
    $paths
} finally {
    if ($runtime) { $runtime.Dispose() }
}
