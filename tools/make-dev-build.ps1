<#
.SYNOPSIS
  Builds a loadable dev copy of the extension under C:\dev\builds\.

.DESCRIPTION
  Copies the current source tree to a separate output folder (the source
  tree is never modified), excluding .git, docs, tools, tests,
  node_modules, *.patch files, and any file/folder whose name starts
  with "_". Only the copy's manifest.json is patched: a dev name, a
  version_name, optional icons, and optionally only the content_scripts
  entries for the requested platforms. Load the output folder unpacked
  as a separate extension next to the main one while testing a platform.

.PARAMETER Label
  Short label such as "x" or "youtube". Used in the dev name, the
  version_name, and the default output folder name.

.PARAMETER Platforms
  Optional platform ids (folder names under platforms/) whose content
  scripts to keep. Default: keep all content_scripts entries.

.PARAMETER IconDir
  Optional folder containing icon16.png, icon32.png, icon48.png and
  icon128.png. The files are only copied (to dev-icons\); no artwork is
  created or edited. If the folder or any file is missing, a warning is
  printed and no icon keys are added.

.PARAMETER OutDir
  Output folder. Default: C:\dev\builds\vqc-dev-<Label>. Must resolve
  under C:\dev\builds\ and must not equal or contain the source root.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$Label,

  [string[]]$Platforms,

  [string]$IconDir,

  [string]$OutDir
)

$ErrorActionPreference = 'Stop'

# --- Locate and verify the source root -------------------------------------
$repoRoot = Split-Path -Parent $PSScriptRoot
$sourceManifestPath = Join-Path $repoRoot 'manifest.json'
if (-not (Test-Path -LiteralPath $sourceManifestPath -PathType Leaf)) {
  throw "make-dev-build: manifest.json not found at '$repoRoot' (script must live in <repo>\tools)."
}
$sourceRootFull = [System.IO.Path]::GetFullPath($repoRoot).TrimEnd('\')

if ($Label -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') {
  throw "make-dev-build: invalid -Label '$Label'. Use letters, digits, '.', '_' or '-' and start with a letter or digit."
}

if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = "C:\dev\builds\vqc-dev-$Label"
}

# --- Safety: output must stay under C:\dev\builds and outside the source ---
$buildsRoot = [System.IO.Path]::GetFullPath('C:\dev\builds').TrimEnd('\')
$outFull = [System.IO.Path]::GetFullPath($OutDir).TrimEnd('\')
$buildsPrefix = $buildsRoot + '\'
if (-not $outFull.StartsWith($buildsPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "make-dev-build: refusing OutDir '$outFull'. It must be a path under $buildsRoot."
}
if ($sourceRootFull.Equals($outFull, [System.StringComparison]::OrdinalIgnoreCase) -or
    $sourceRootFull.StartsWith($outFull + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "make-dev-build: refusing OutDir '$outFull'. It equals or contains the source root '$sourceRootFull'."
}

# --- Read and validate the source manifest BEFORE touching OutDir ----------
$manifestText = [System.IO.File]::ReadAllText($sourceManifestPath)
try {
  $manifest = $manifestText | ConvertFrom-Json
} catch {
  throw "make-dev-build: source manifest.json does not parse: $($_.Exception.Message)"
}
$originalName = [string]$manifest.name
$originalVersion = [string]$manifest.version

$keepAllPlatforms = -not $PSBoundParameters.ContainsKey('Platforms')
$keptEntries = @()
if ($manifest.content_scripts) {
  $keptEntries = @($manifest.content_scripts)
}
if (-not $keepAllPlatforms) {
  if ($Platforms.Count -eq 0) {
    throw 'make-dev-build: -Platforms was given but is empty. Omit it to keep all platforms.'
  }
  $platformsRoot = Join-Path $repoRoot 'platforms'
  foreach ($id in $Platforms) {
    if ($id -notmatch '^[A-Za-z0-9._-]+$' -or $id.Contains('..')) {
      throw "make-dev-build: invalid platform id '$id'."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $platformsRoot $id) -PathType Container)) {
      throw "make-dev-build: unknown platform id '$id' (no platforms\$id folder). Nothing was written."
    }
  }
  $filtered = @()
  foreach ($entry in $keptEntries) {
    $jsFiles = @($entry.js)
    if ($jsFiles.Count -eq 0) {
      continue
    }
    $allUnderKept = $true
    foreach ($jsPath in $jsFiles) {
      $match = [regex]::Match([string]$jsPath, '^platforms/([^/]+)/')
      if (-not $match.Success -or $Platforms -notcontains $match.Groups[1].Value) {
        $allUnderKept = $false
        break
      }
    }
    if ($allUnderKept) {
      $filtered += $entry
    }
  }
  if ($filtered.Count -eq 0) {
    throw 'make-dev-build: no content_scripts entries remain for the requested platforms. Nothing was written.'
  }
  $keptEntries = $filtered
}

# --- Icons: validate source folder, warn (never fail) when invalid ---------
$iconFiles = @('icon16.png', 'icon32.png', 'icon48.png', 'icon128.png')
$useIcons = $false
if ($PSBoundParameters.ContainsKey('IconDir') -and -not [string]::IsNullOrWhiteSpace($IconDir)) {
  $missing = @()
  foreach ($iconFile in $iconFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $IconDir $iconFile) -PathType Leaf)) {
      $missing += $iconFile
    }
  }
  if ($missing.Count -gt 0) {
    Write-Warning "make-dev-build: IconDir '$IconDir' does not contain a usable icon set (missing: $($missing -join ', ')); continuing without icons."
  } else {
    $useIcons = $true
  }
}

# --- All validation passed: prepare the output folder -----------------------
if (-not (Test-Path -LiteralPath $buildsRoot -PathType Container)) {
  New-Item -ItemType Directory -Path $buildsRoot | Out-Null
}
if (Test-Path -LiteralPath $outFull) {
  Remove-Item -LiteralPath $outFull -Recurse -Force
}
New-Item -ItemType Directory -Path $outFull | Out-Null

# --- Copy the source tree (excluding tooling/test/vcs artifacts) ------------
$excludedDirs = @('.git', 'docs', 'tools', 'tests', 'node_modules')
$copiedCount = 0
$allFiles = Get-ChildItem -LiteralPath $repoRoot -Recurse -File -Force
foreach ($file in $allFiles) {
  $relative = $file.FullName.Substring($repoRoot.Length).TrimStart('\')
  $segments = $relative -split '\\'
  $skip = $false
  foreach ($segment in $segments) {
    if ($excludedDirs -contains $segment -or $segment.StartsWith('_')) {
      $skip = $true
      break
    }
  }
  if ($skip -or $file.Name -like '*.patch') {
    continue
  }
  $destination = Join-Path $outFull $relative
  $destinationDir = Split-Path -Parent $destination
  if (-not (Test-Path -LiteralPath $destinationDir -PathType Container)) {
    New-Item -ItemType Directory -Path $destinationDir -Force | Out-Null
  }
  Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
  $copiedCount += 1
}

# --- Icons (copies only) ------------------------------------------------------
if ($useIcons) {
  $iconOutDir = Join-Path $outFull 'dev-icons'
  New-Item -ItemType Directory -Path $iconOutDir | Out-Null
  foreach ($iconFile in $iconFiles) {
    Copy-Item -LiteralPath (Join-Path $IconDir $iconFile) -Destination (Join-Path $iconOutDir $iconFile) -Force
  }
}

# --- Patch ONLY the copy's manifest ------------------------------------------
$manifest.name = "$originalName (dev: $Label)"
$manifest | Add-Member -NotePropertyName 'version_name' -NotePropertyValue "$originalVersion-dev-$Label" -Force

# Keep arrays as arrays in PowerShell 5.1 JSON output (ArrayList instances
# are not collapsed to scalars for single-element arrays).
$currentPermissions = @($manifest.permissions)
$manifest.permissions = New-Object System.Collections.ArrayList
foreach ($permission in $currentPermissions) {
  [void]$manifest.permissions.Add([string]$permission)
}
$manifest.content_scripts = New-Object System.Collections.ArrayList
foreach ($entry in $keptEntries) {
  $entryMatches = New-Object System.Collections.ArrayList
  foreach ($matchPattern in @($entry.matches)) {
    [void]$entryMatches.Add([string]$matchPattern)
  }
  $entryJs = New-Object System.Collections.ArrayList
  foreach ($jsPath in @($entry.js)) {
    [void]$entryJs.Add([string]$jsPath)
  }
  $entry.matches = $entryMatches
  $entry.js = $entryJs
  [void]$manifest.content_scripts.Add($entry)
}

if ($useIcons) {
  $manifest | Add-Member -NotePropertyName 'icons' -NotePropertyValue ([PSCustomObject][ordered]@{
    '16'  = 'dev-icons/icon16.png'
    '32'  = 'dev-icons/icon32.png'
    '48'  = 'dev-icons/icon48.png'
    '128' = 'dev-icons/icon128.png'
  }) -Force
  if ($manifest.action) {
    $manifest.action | Add-Member -NotePropertyName 'default_icon' -NotePropertyValue ([PSCustomObject][ordered]@{
      '16'  = 'dev-icons/icon16.png'
      '32'  = 'dev-icons/icon32.png'
      '48'  = 'dev-icons/icon48.png'
      '128' = 'dev-icons/icon128.png'
    }) -Force
  }
}

$json = $manifest | ConvertTo-Json -Depth 10
$outManifestPath = Join-Path $outFull 'manifest.json'
[System.IO.File]::WriteAllText($outManifestPath, $json + "`n", (New-Object System.Text.UTF8Encoding($false)))

# --- Summary -------------------------------------------------------------------
$outputFileCount = (Get-ChildItem -LiteralPath $outFull -Recurse -File -Force | Measure-Object).Count
Write-Output "Dev build written to: $outFull"
Write-Output "name: $($manifest.name)"
Write-Output "version: $originalVersion"
Write-Output "version_name: $($manifest.version_name)"
Write-Output 'content_scripts matches kept:'
foreach ($entry in $keptEntries) {
  Write-Output "  - $($entry.matches -join ', ')"
}
Write-Output "files in output: $outputFileCount"
Write-Output 'Load unpacked from this folder, then use Reload on its card after re-running the script'
