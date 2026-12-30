# Generate the companion release asset next to the compiled Windows binary.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Get-Item -LiteralPath (Join-Path $root 'src-tauri/target/release/ruri-explorer.exe')
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
if ($exe.VersionInfo.ProductVersion -ne $version -or $version -notmatch '^\d+\.\d+\.\d+$') {
    throw 'Build a release matching the current package version first.'
}
$sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe.FullName).Hash.ToLowerInvariant()
$manifest = [ordered]@{
    tag_name = "v$version"
    draft = $false
    prerelease = $false
    assets = @([ordered]@{ name = 'RuriExplorer.exe'; size = $exe.Length; digest = "sha256:$sha256" })
}
$destination = Join-Path $exe.DirectoryName 'update.json'
[IO.File]::WriteAllText($destination, ($manifest | ConvertTo-Json -Depth 3), [Text.UTF8Encoding]::new($false))
Write-Output $destination
