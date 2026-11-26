# Pack ONE skill per zip, flat: SKILL.md at archive root (platform rule:
# "能力包在 Skill 根目录外包含文件" means the zip root IS the skill root).
param(
  [string]$Src,
  [string]$Out
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (-not (Test-Path -LiteralPath $Src)) { throw "missing source: $Src" }

$items = [System.Collections.Generic.List[object]]::new()
$stack = [System.Collections.Generic.Stack[string]]::new(); $stack.Push($Src)
while ($stack.Count -gt 0) {
  $cur = $stack.Pop()
  foreach ($f in (Get-ChildItem -LiteralPath $cur -File -Force)) {
    if ($f.Name.StartsWith('.')) { continue }
    $rel = $f.FullName.Substring($Src.Length).TrimStart('\', '/').Replace('\', '/')
    $skip = $false; foreach ($s in $rel.Split('/')) { if ($s.StartsWith('.')) { $skip = $true } }
    if ($skip) { continue }
    $items.Add([pscustomobject]@{ Entry = $rel; Path = $f.FullName }) | Out-Null
  }
  foreach ($d in (Get-ChildItem -LiteralPath $cur -Directory -Force)) {
    if ($d.Name.StartsWith('.')) { continue }
    $stack.Push($d.FullName)
  }
}
$allowed = '^[A-Za-z0-9._\-]+(/[A-Za-z0-9._\-]+)*$'
$bad = @($items | Where-Object { $_.Entry -notmatch $allowed })
if ($bad.Count) { $bad | ForEach-Object { Write-Host ("ILLEGAL: " + $_.Entry) }; throw "illegal entries" }
if (-not ($items | Where-Object { $_.Entry -eq 'SKILL.md' })) { throw "root SKILL.md missing in $Src" }

if (Test-Path $Out) { Remove-Item $Out -Force }
$fs = [System.IO.File]::Open($Out, 'CreateNew')
$zip = [System.IO.Compression.ZipArchive]::new($fs, [System.IO.Compression.ZipArchiveMode]::Create, $false, [System.Text.UTF8Encoding]::new($false))
foreach ($it in ($items | Sort-Object Entry)) {
  $e = $zip.CreateEntry($it.Entry, [System.IO.Compression.CompressionLevel]::Optimal)
  $os = $e.Open(); $is = [System.IO.File]::OpenRead($it.Path); $is.CopyTo($os); $is.Dispose(); $os.Dispose()
}
$zip.Dispose(); $fs.Dispose()

$z = [System.IO.Compression.ZipFile]::OpenRead($Out)
$names = @($z.Entries | ForEach-Object { $_.FullName })
$total = ($z.Entries | Measure-Object Length -Sum).Sum
$max = ($z.Entries | Measure-Object Length -Maximum).Maximum
$z.Dispose()
Write-Host ("{0}: entries={1} rootSKILL={2} nestedSKILL={3} unzipped={4:N1}KB max={5:N1}KB zip={6:N1}KB" -f `
  (Split-Path $Out -Leaf), $names.Count, @($names | Where-Object { $_ -eq 'SKILL.md' }).Count,
  @($names | Where-Object { $_ -match '/SKILL\.md$' }).Count, ($total / 1KB), ($max / 1KB), ((Get-Item $Out).Length / 1KB))
