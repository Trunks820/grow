# Run in PowerShell 7 on Windows x64. Build one payload and package only that allowlist.
# Generated files stay outside the source tree. No signing, publishing or installation.
#requires -Version 7.0
param(
  [Parameter(Mandatory)][string]$SdkPath,
  [Parameter(Mandatory)][string]$OutDir,
  [Parameter(Mandatory)][string]$WorkDir,
  [string]$NodeLicense,
  [string]$MakeNSIS='makensis.exe',
  [string]$ReleaseRepo=''
)
$ErrorActionPreference='Stop'
$nsis=(Get-Command $MakeNSIS -CommandType Application | Select-Object -First 1).Source
function New-EmptyBuildDirectory([string]$Path) {
  $dir=[IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)).FullName
  if (Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1){throw "Choose an empty directory: $dir"}
  return $dir
}
$out=New-EmptyBuildDirectory $OutDir
$work=New-EmptyBuildDirectory $WorkDir
if ($out -eq $work -or $work.StartsWith($out+'\',[StringComparison]::OrdinalIgnoreCase)) {
  throw 'Keep working files outside the distribution directory.'
}
$payload=Join-Path $work 'payload'
$build=Join-Path $work 'build'
& "$PSScriptRoot\publish-desktop.ps1" -SdkPath $SdkPath -NodeLicense $NodeLicense -ReleaseRepo $ReleaseRepo -OutDir $payload -BuildDir $build
$version=(Get-Item -LiteralPath "$payload\Daysill.exe").VersionInfo.FileVersionRaw.ToString(3)
$stem="Daysill-$version-win-x64"
$setup=Join-Path $out "$stem-Setup.exe"
$zip=Join-Path $out "$stem.zip"

# Derive matching install and uninstall lists from the clean, explicitly copied input files.
$install=@()
$uninstall=@()
$files=Get-ChildItem -LiteralPath $payload -Recurse -File | Sort-Object FullName
foreach($file in $files){
  $name=[IO.Path]::GetRelativePath($payload,$file.FullName)
  if ($name -notmatch '\A[A-Za-z0-9._\\-]+\z' -or $name.Contains('..')){throw "Unexpected payload path $name"}
  $folder=Split-Path -Parent $name
  $target=if ($folder){'$INSTDIR\'+$folder}else{'$INSTDIR'}
  $install+=('SetOutPath "'+$target+'"')
  $install+=('File "${PAYLOAD}\'+$name+'"')
  $uninstall+=('Delete "$INSTDIR\'+$name+'"')
}
foreach($folder in (Get-ChildItem -LiteralPath $payload -Recurse -Directory | Sort-Object FullName -Descending)){
  $name=[IO.Path]::GetRelativePath($payload,$folder.FullName)
  if ($name -notmatch '\A[A-Za-z0-9._\\-]+\z' -or $name.Contains('..')){throw 'Unexpected folder'}
  $uninstall+=('RMDir "$INSTDIR\'+$name+'"')
}
$install | Set-Content -LiteralPath "$build\install.nsh" -Encoding utf8BOM
$uninstall | Set-Content -LiteralPath "$build\uninstall.nsh" -Encoding utf8BOM
$size=[math]::Ceiling(($files | Measure-Object -Property Length -Sum).Sum/1KB)
& $nsis /V2 /INPUTCHARSET UTF8 "/DVERSION=$version" "/DSIZEKB=$size" "/DBUILD=$build" "/DPAYLOAD=$payload" "/DOUTPUT=$setup" "$PSScriptRoot\setup.nsi"
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $setup -PathType Leaf)){throw 'Failed to create the installer.'}
[IO.Compression.ZipFile]::CreateFromDirectory($payload,$zip,[IO.Compression.CompressionLevel]::Optimal,$false)
if ($ReleaseRepo) {
  & "$PSScriptRoot\winget.ps1" -Installer $setup -ReleaseRepo $ReleaseRepo -OutDir "$out\winget"
}
Get-FileHash -LiteralPath $setup,$zip -Algorithm SHA256 | ForEach-Object {
  $_.Hash.ToLowerInvariant()+'  '+[IO.Path]::GetFileName($_.Path)
} | Set-Content -LiteralPath "$out\SHA256SUMS.txt" -Encoding ascii
Get-ChildItem -LiteralPath $out -File | Select-Object Name,Length
