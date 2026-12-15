Add-Type -AssemblyName System.Drawing
$fontPath = Join-Path $PSScriptRoot '..\assets\fonts\Syne\static\Syne-Medium.ttf'
$fontPath = [System.IO.Path]::GetFullPath($fontPath)
$fonts = [System.Drawing.Text.PrivateFontCollection]::new()
$fonts.AddFontFile($fontPath)
$family = $fonts.Families | Where-Object Name -eq 'Syne Medium' | Select-Object -First 1
if (-not $family) { throw "Syne font family was not found in $fontPath" }
$out = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\assets\identity\lockups'))
[System.IO.Directory]::CreateDirectory($out) | Out-Null

function Fmt([single]$n) { return ([Math]::Round($n, 3)).ToString('0.###', [Globalization.CultureInfo]::InvariantCulture) }
function PathData($path) {
  $points = $path.PathPoints
  $types = $path.PathTypes
  $parts = [System.Collections.Generic.List[string]]::new()
  $i = 0
  while ($i -lt $points.Length) {
    $kind = [int]$types[$i] -band 7
    $close = ([int]$types[$i] -band 128) -ne 0
    if ($kind -eq 0) { $parts.Add("M$(Fmt $points[$i].X) $(Fmt $points[$i].Y)"); $i++; continue }
    if ($kind -eq 1) { $parts.Add("L$(Fmt $points[$i].X) $(Fmt $points[$i].Y)"); $i++; if ($close) { $parts.Add('Z') }; continue }
    if ($kind -eq 3) {
      if ($i + 2 -ge $points.Length) { throw 'Incomplete cubic font outline.' }
      $parts.Add("C$(Fmt $points[$i].X) $(Fmt $points[$i].Y) $(Fmt $points[$i+1].X) $(Fmt $points[$i+1].Y) $(Fmt $points[$i+2].X) $(Fmt $points[$i+2].Y)")
      $close = ([int]$types[$i+2] -band 128) -ne 0
      $i += 3
      if ($close) { $parts.Add('Z') }
      continue
    }
    throw "Unsupported GDI font outline command $kind at $i"
  }
  return ($parts -join ' ')
}
function WordPath([single]$size) {
  $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $p.AddString('Dreamer', $family, [int][System.Drawing.FontStyle]::Regular, $size, [System.Drawing.PointF]::new(0,0), [System.Drawing.StringFormat]::GenericTypographic)
  return $p
}
function Mark([string]$fill, [single]$x, [single]$y) {
  $dots = @(@(17,13),@(38,13),@(27.5,32),@(48.5,32),@(38,51))
  $circles = foreach ($dot in $dots) { '<circle cx="{0}" cy="{1}" r="9.2" fill="{2}"/>' -f (Fmt ($x+$dot[0])), (Fmt ($y+$dot[1])), $fill }
  return '<g>' + ($circles -join '') + '</g>'
}
foreach ($theme in @(@{ name='dark'; fill='#f2f1ef' }, @{ name='light'; fill='#151515' })) {
  $p = WordPath 40
  $bounds = $p.GetBounds()
  $path = PathData $p
  $x = 92 - $bounds.X
  $y = 35 - ($bounds.Y + $bounds.Height / 2)
  $width = [Math]::Ceiling([Math]::Max(64, $x+$bounds.Width+12))
  $horizontal = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {0} 70" width="{0}" height="70"><title>Dreamer horizontal lockup - {1} theme</title>{2}<path transform="translate({3} {4})" fill="{1}" fill-rule="nonzero" d="{5}"/></svg>' -f $width,$theme.fill,(Mark $theme.fill 0 3),(Fmt $x),(Fmt $y),$path
  [System.IO.File]::WriteAllText((Join-Path $out "dreamer-horizontal-$($theme.name).svg"), $horizontal, [System.Text.UTF8Encoding]::new($false))
  $p.Dispose()

  $p = WordPath 40
  $bounds = $p.GetBounds()
  $path = PathData $p
  $x = 170 - ($bounds.X + $bounds.Width/2)
  $y = 118 - ($bounds.Y + $bounds.Height/2)
  $stacked = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 154" width="340" height="154"><title>Dreamer stacked lockup - {0} theme</title>{1}<path transform="translate({2} {3})" fill="{0}" fill-rule="nonzero" d="{4}"/></svg>' -f $theme.fill,(Mark $theme.fill 137.25 8),(Fmt $x),(Fmt $y),$path
  [System.IO.File]::WriteAllText((Join-Path $out "dreamer-stacked-$($theme.name).svg"), $stacked, [System.Text.UTF8Encoding]::new($false))
  $p.Dispose()
}
$family.Dispose()
$fonts.Dispose()
Write-Output "Outlined lockups generated from $fontPath into $out"
