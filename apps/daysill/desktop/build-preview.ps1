#requires -Version 7.0
# Windows build used by Actions. Dependencies are private to this build.
param(
    [Parameter(Mandatory)][string]$WorkDir,
    [Parameter(Mandatory)][string]$OutDir
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
if(!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64'){ throw 'Windows x64 required' }
$dir=[IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($WorkDir)).FullName
if(Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1){throw 'Choose an empty work directory.'}
function Get-DaysillDependency([string]$Name,[string]$Url,[string]$Digest) {
    $file=Join-Path $dir $Name
    Invoke-WebRequest -Uri $Url -OutFile $file -MaximumRetryCount 2 -TimeoutSec 180
    if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Digest){throw "Unexpected SHA-256: $Name"}
    return $file
}
$node=Get-DaysillDependency 'node.zip' 'https://nodejs.org/dist/v24.19.0/node-v24.19.0-win-x64.zip' '57f71ab3652e797d84acddc79c81cc9ff1c6ddb2a1974cdb83f00fee9bff4c73'
$sdk=Get-DaysillDependency 'webview.zip' 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3650.58/microsoft.web.webview2.1.0.3650.58.nupkg' '911a472128c82ac8baa0c486c23342cc9dd6e7dc50d754e676726642ca065c60'
$nsis=Get-DaysillDependency 'nsis.tar.gz' 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%401.2.1/nsis-bundle-3.12.tar.gz' '56997fdefe25e7928a1a68b4583d08b240b66cf660234053b20131a74cc082f4'
$runtime="$dir\node-v24.19.0-win-x64"
tar.exe -xf $node -C $dir node-v24.19.0-win-x64/node.exe node-v24.19.0-win-x64/LICENSE
if($LASTEXITCODE){throw 'Cannot extract Node.js.'}
[IO.Compression.ZipFile]::ExtractToDirectory($sdk,"$dir\sdk")
tar.exe -xzf $nsis -C $dir nsis-bundle/windows
if($LASTEXITCODE){throw 'Cannot extract NSIS.'}
$originalPath=$env:PATH
try {
    $env:PATH="$runtime;$originalPath"
    & "$PSScriptRoot\package.ps1" -SdkPath "$dir\sdk" -MakeNSIS "$dir\nsis-bundle\windows\makensis.exe" -NodeLicense "$runtime\LICENSE" -OutDir $OutDir -WorkDir "$dir\package"
} finally {
    $env:PATH=$originalPath
}
