# Generate local WinGet manifest files from the final installer. No upload or PR.
#requires -Version 7.0
param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][string]$ReleaseRepo,
  [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference='Stop'
if ($ReleaseRepo -cnotmatch '\A[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\z' -or $ReleaseRepo -match '\.git$'){
  throw 'Use the public GitHub owner/repository name.'
}
$file=Get-Item -LiteralPath $Installer
$version=$file.VersionInfo.FileVersionRaw.ToString(3)
if ($file.VersionInfo.ProductName -ne 'Daysill' -or $file.Name -cne "Daysill-$version-win-x64-Setup.exe"){
  throw 'Expected the Daysill installer and matching versioned file name.'
}
$out=[IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)).FullName
if (Get-ChildItem -LiteralPath $out -Force | Select-Object -First 1){throw 'Choose an empty manifest directory.'}
$sha=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
$url="https://github.com/$ReleaseRepo"
$common="PackageIdentifier: Daysill.Daysill`nPackageVersion: $version"
@"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.version.1.12.0.schema.json

$common
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.12.0
"@ | Set-Content -LiteralPath "$out\Daysill.Daysill.yaml" -Encoding utf8NoBOM
@"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.defaultLocale.1.12.0.schema.json

$common
PackageLocale: en-US
Publisher: Daysill contributors
PackageName: Daysill
PackageUrl: $url
License: MIT
LicenseUrl: $url/blob/v$version/LICENSE
PrivacyUrl: $url/blob/v$version/PRIVACY.md
ShortDescription: A Windows tray app for developers to review local AI sessions and Git changes.
ReleaseNotesUrl: $url/releases/tag/v$version
ManifestType: defaultLocale
ManifestVersion: 1.12.0
"@ | Set-Content -LiteralPath "$out\Daysill.Daysill.locale.en-US.yaml" -Encoding utf8NoBOM
@"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.locale.1.12.0.schema.json

$common
PackageLocale: zh-CN
Publisher: Daysill contributors
PackageName: Daysill
ShortDescription: 晓暮是一款面向开发者的 Windows 托盘工具，方便早晚查看本机编程对话和 Git 改动。
ManifestType: locale
ManifestVersion: 1.12.0
"@ | Set-Content -LiteralPath "$out\Daysill.Daysill.locale.zh-CN.yaml" -Encoding utf8NoBOM
@"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.installer.1.12.0.schema.json

$common
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
UpgradeBehavior: install
Installers:
- Architecture: x64
  InstallerUrl: $url/releases/download/v$version/$($file.Name)
  InstallerSha256: $sha
ManifestType: installer
ManifestVersion: 1.12.0
"@ | Set-Content -LiteralPath "$out\Daysill.Daysill.installer.yaml" -Encoding utf8NoBOM
