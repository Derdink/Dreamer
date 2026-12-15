[CmdletBinding(SupportsShouldProcess = $true)]
param(
  [ValidateSet('Desktop', 'StartMenu')]
  [string]$Scope = 'Desktop',
  [string]$ExecutablePath,
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$shortcutName = 'Dreamer.lnk'
$desktopPath = [Environment]::GetFolderPath('DesktopDirectory')
$startMenuPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$shortcutDirectory = if ($Scope -eq 'Desktop') { $desktopPath } else { $startMenuPath }
$shortcutPath = Join-Path $shortcutDirectory $shortcutName

function Get-ShortcutTarget([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  $shell = New-Object -ComObject WScript.Shell
  try { return $shell.CreateShortcut($Path).TargetPath } finally { [Runtime.InteropServices.Marshal]::ReleaseComObject($shell) | Out-Null }
}

function Find-DreamerExecutable {
  $candidates = [System.Collections.Generic.List[string]]::new()
  foreach ($key in @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\Dreamer.exe',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\Dreamer.exe',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\Dreamer.exe'
  )) {
    try { $value = (Get-Item -LiteralPath $key).GetValue(''); if ($value) { $candidates.Add([string]$value) } } catch {}
  }
  foreach ($root in @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if ($root) { $candidates.Add((Join-Path $root 'Programs\Dreamer\Dreamer.exe')); $candidates.Add((Join-Path $root 'Dreamer\Dreamer.exe')) }
  }
  # A source checkout may already contain the production, unpacked Windows build.
  # This remains a direct packaged-app target; it never falls back to Electron dev mode.
  $repositoryRoot = Split-Path -Parent $PSScriptRoot
  $candidates.Add((Join-Path $repositoryRoot 'dist\win-unpacked\Dreamer.exe'))
  foreach ($existing in @(
    (Join-Path $startMenuPath $shortcutName),
    (Join-Path $desktopPath $shortcutName)
  )) { $target = Get-ShortcutTarget $existing; if ($target) { $candidates.Add($target) } }
  return $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -Unique | Select-Object -First 1
}

if ($Remove) {
  if (Test-Path -LiteralPath $shortcutPath -PathType Leaf) {
    if ($PSCmdlet.ShouldProcess($shortcutPath, 'Remove Dreamer shortcut')) {
      Remove-Item -LiteralPath $shortcutPath
      Write-Output "Removed $Scope shortcut: $shortcutPath"
    } else { Write-Output "Would remove $Scope shortcut: $shortcutPath" }
  } else { Write-Output "No $Scope Dreamer shortcut was found." }
  return
}

$exe = if ($ExecutablePath) { (Resolve-Path -LiteralPath $ExecutablePath).Path } else { Find-DreamerExecutable }
if (-not $exe -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) {
  throw 'A packaged Dreamer.exe was not found in the installed Dreamer locations, this checkout''s dist\win-unpacked folder, or an existing Dreamer shortcut. Build the packaged app with `npm run pack -- --win --x64`, install Dreamer, or pass -ExecutablePath with the full path to a packaged Dreamer.exe. This script never falls back to the development server.'
}
$workingDirectory = Split-Path -Parent $exe
$resourceIcon = Join-Path $workingDirectory 'resources\dreamer.ico'
$icon = if (Test-Path -LiteralPath $resourceIcon -PathType Leaf) { $resourceIcon } else { $exe }
if ($PSCmdlet.ShouldProcess($shortcutPath, 'Create or repair direct packaged-app shortcut')) {
  New-Item -ItemType Directory -Path $shortcutDirectory -Force | Out-Null
  $shell = New-Object -ComObject WScript.Shell
  try {
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $exe
    $shortcut.WorkingDirectory = $workingDirectory
    $shortcut.Arguments = ''
    $shortcut.IconLocation = "$icon,0"
    $shortcut.WindowStyle = 1
    $shortcut.Description = 'Open Dreamer'
    $shortcut.Save()
  } finally { [Runtime.InteropServices.Marshal]::ReleaseComObject($shell) | Out-Null }
  Write-Output "Dreamer $Scope shortcut is ready: $shortcutPath"
} else {
  Write-Output "Would create or repair the $Scope Dreamer shortcut: $shortcutPath"
}
Write-Output "Target: $exe"
Write-Output "Working directory: $workingDirectory"
Write-Output "Icon: $icon"
