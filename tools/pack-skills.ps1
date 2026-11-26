# Pack skills into an upload zip with strict POSIX entry paths.
# Rules enforced: "/" separators only, no backslash, no absolute path, no "..", no "//",
# no dot-prefixed segments (.git / .gitignore / .env ...), ASCII-only entry names.
param(
  [string]$Out = "D:\DSH\achun\out\skills-upload-20261126-v2.zip",
  [string[]]$SrcDirs = @(
    "D:\DSH\achun\skills\dual-agent-self-evolving-loop",
    "D:\DSH\achun\skills\fentiao-video-remake",
    "D:\DSH\achun\skills\xianyu-reanchor",
    "C:\Users\43462\.dsh\skills\windows-lag-triage",
    "C:\Users\43462\.dsh\skills\workbuddy-delegation",
    "D:\DSH\achun\github-to-video\skills\github-to-video"
  )
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$items = [System.Collections.Generic.List[object]]::new()
foreach ($dir in $SrcDirs) {
  if (-not (Test-Path -LiteralPath $dir)) { throw "missing source: $dir" }
  $slug = Split-Path $dir -Leaf
  $stack = [System.Collections.Generic.Stack[string]]::new()
  $stack.Push($dir)
  while ($stack.Count -gt 0) {
    $cur = $stack.Pop()
    foreach ($f in (Get-ChildItem -LiteralPath $cur -File -Force)) {
      if ($f.Name.StartsWith('.')) { continue }
      $rel = $f.FullName.Substring($dir.Length).TrimStart('\', '/').Replace('\', '/')
      $skip = $false
      foreach ($s in $rel.Split('/')) { if ($s.StartsWith('.')) { $skip = $true } }
      if ($skip) { continue }
      $items.Add([pscustomobject]@{ Entry = "$slug/$rel"; Path = $f.FullName }) | Out-Null
    }
    foreach ($d in (Get-ChildItem -LiteralPath $cur -Directory -Force)) {
      if ($d.Name.StartsWith('.')) { continue }
      $stack.Push($d.FullName)
    }
  }
}

$allowed = '^[A-Za-z0-9._\-]+(/[A-Za-z0-9._\-]+)*$'
$bad = @($items | Where-Object { $_.Entry -notmatch $allowed -or $_.Entry -match '\\|\.\.|^/|//' })
if ($bad.Count -gt 0) {
  $bad | ForEach-Object { Write-Host ("ILLEGAL: " + $_.Entry) }
  throw "illegal entries, aborted"
}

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
$skillMd = @($names | Where-Object { $_ -match '(^|/)SKILL\.md$' })
$total = ($z.Entries | Measure-Object Length -Sum).Sum
$max = ($z.Entries | Measure-Object Length -Maximum).Maximum
$z.Dispose()
$viol = @($names | Where-Object { $_ -notmatch $allowed -or $_ -match '\\|\.\.|^/|//|[^\x20-\x7E]' })

Write-Host ("entries   = {0}" -f $names.Count)
Write-Host ("SKILL.md  = {0} / 200      {1}" -f $skillMd.Count, $(if ($skillMd.Count -le 200) { 'PASS' } else { 'FAIL' }))
Write-Host ("unzipped  = {0:N1} KB / 3072 KB  {1}" -f ($total / 1KB), $(if ($total -le 3MB) { 'PASS' } else { 'FAIL' }))
Write-Host ("max file  = {0:N1} KB / 512 KB   {1}" -f ($max / 1KB), $(if ($max -le 512KB) { 'PASS' } else { 'FAIL' }))
Write-Host ("bad paths = {0}                 {1}" -f $viol.Count, $(if ($viol.Count -eq 0) { 'PASS' } else { 'FAIL' }))
Write-Host ("zip size  = {0:N1} KB" -f ((Get-Item $Out).Length / 1KB))
