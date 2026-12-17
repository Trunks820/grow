# Offline build: extracted Microsoft.Web.WebView2 1.0.3650.58, Node.js 24 x64 and its LICENSE.
param([Parameter(Mandatory)][string]$SdkPath,[Parameter(Mandatory)][string]$OutDir,
      [string]$NodeLicense,[string]$BuildDir,[string]$ReleaseRepo='')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$sdk=(Resolve-Path -LiteralPath $SdkPath).Path
$homeDir=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version=(Get-Content -LiteralPath (Join-Path $homeDir 'VERSION') -Raw).Trim()
if ($version -notmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}\z'){throw 'Invalid VERSION. Use major.minor.patch.'}
if ($ReleaseRepo -and ($ReleaseRepo -cnotmatch '\A[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\z' -or $ReleaseRepo -match '\.git$')){
  throw 'Use a GitHub owner/repository, without URL, credentials or .git suffix.'
}
$out=[IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)).FullName
if (Get-ChildItem -LiteralPath $out -Force | Select-Object -First 1) {throw 'Choose an empty output directory.'}
if (!$BuildDir) { $BuildDir=Join-Path (Split-Path -Parent $out) 'daysill-build' }
$bin=[IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BuildDir)).FullName
if($bin -eq $out -or $bin.StartsWith($out+'\',[StringComparison]::OrdinalIgnoreCase)){
  throw 'Keep intermediate files outside the application directory.'
}
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$signature=Get-AuthenticodeSignature -LiteralPath $node
if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo(0,$false) -ne 'OpenJS Foundation'){
  throw 'Use the official signed Node.js distribution.'
}
if ((& $node -p "process.versions.node.split('.')[0]+':'+process.arch") -ne '24:x64'){throw 'Node.js 24 x64 required.'}
if (!$NodeLicense){$NodeLicense=Join-Path (Split-Path -Parent $node) 'LICENSE'}
if (!(Test-Path -LiteralPath $NodeLicense -PathType Leaf)) {throw 'Supply -NodeLicense for the installed Node version.'}
$files=@('lib\net462\Microsoft.Web.WebView2.Core.dll','lib\net462\Microsoft.Web.WebView2.WinForms.dll','runtimes\win-x64\native\WebView2Loader.dll')
foreach($dll in $files){
  $source=Join-Path $sdk $dll
  if ((Get-Item -LiteralPath $source).VersionInfo.FileVersion -ne '1.0.3650.58') {throw 'Use Microsoft.Web.WebView2 1.0.3650.58.'}
  $sig=Get-AuthenticodeSignature -LiteralPath $source
  if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.GetNameInfo(0,$false) -ne 'Microsoft Corporation'){ throw "无法验证微软签名 $dll" }
  Copy-Item -LiteralPath $source -Destination $out -Force
}
foreach($doc in 'LICENSE.txt','NOTICE.txt'){Copy-Item -LiteralPath (Join-Path $sdk $doc) -Destination (Join-Path $out "WebView2-$doc") -Force}
# Copy only application inputs. No developer settings, snapshots or absolute paths.
foreach ($doc in 'LICENSE','PRIVACY.md','THIRD_PARTY_NOTICES.md'){
  Copy-Item -LiteralPath (Join-Path $homeDir $doc) -Destination $out
}
$runtime=[IO.Directory]::CreateDirectory((Join-Path $out 'runtime')).FullName
$app=[IO.Directory]::CreateDirectory((Join-Path $out 'app')).FullName
$sources=[IO.Directory]::CreateDirectory((Join-Path $out 'sources')).FullName
$loop=[IO.Directory]::CreateDirectory((Join-Path $out 'vendor\grow-loop')).FullName
foreach($file in 'cli.mjs','catalog.mjs','discovery.mjs','registry.mjs','acp.mjs','run-agent.mjs','text-drivers.mjs','LICENSE'){
  Copy-Item -LiteralPath (Join-Path $homeDir "vendor\grow-loop\$file") -Destination $loop
}
foreach($adapter in 'common','codex','claude_code','antigravity','dsh','grok','gemini','database','cursor','desktop'){
  Copy-Item -LiteralPath (Join-Path $homeDir "sources\$adapter.mjs") -Destination $sources
}
Copy-Item -LiteralPath $node -Destination (Join-Path $runtime 'node.exe')
Copy-Item -LiteralPath $NodeLicense -Destination (Join-Path $runtime 'LICENSE')
foreach ($file in 'settings.mjs','local-ai.mjs','work-record-reader.mjs','session-stream.mjs','project-activity-sync.mjs','project-scope.mjs') {
  Copy-Item -LiteralPath (Join-Path $homeDir $file) -Destination $out
}
foreach ($file in 'server.mjs','agenda.mjs','app.js','platform.js','closing.js','setup.js','setup.mjs','ai.js','evidence.js','evidence.mjs','transport.mjs','clues.mjs','index.html','style.css','review-engine.mjs','review-safety.mjs',
    'daily-brief.mjs','rhythm.mjs','task-availability.mjs','continuity.mjs','git-check.mjs','brief-instructions.txt','review-instructions.txt'){
  Copy-Item -LiteralPath (Join-Path $homeDir "app\$file") -Destination $app
}
# Keep the launcher stable. The running window and tray use these two resources.
function Write-DaysillThemeIcon([string]$Destination,[bool]$Morning){
$sizes=16,24,32,48,64,128,256
$images=@()
foreach($n in $sizes){
  $bmp=[Drawing.Bitmap]::new($n,$n)
  $g=[Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode='AntiAlias'
  $g.ScaleTransform(($n/128.0),($n/128.0))
  $path=[Drawing.Drawing2D.GraphicsPath]::new()
  $path.AddArc(4,4,54,54,180,90);$path.AddArc(70,4,54,54,270,90);$path.AddArc(70,70,54,54,0,90);$path.AddArc(4,70,54,54,90,90);$path.CloseFigure()
  $start=if($Morning){[Drawing.Color]::FromArgb(17,82,190)}else{[Drawing.Color]::FromArgb(85,64,164)}
  $end=if($Morning){[Drawing.Color]::FromArgb(46,154,253)}else{[Drawing.Color]::FromArgb(160,125,233)}
  $brush=[Drawing.Drawing2D.LinearGradientBrush]::new([Drawing.Rectangle]::new(0,0,128,128),$start,$end,60.0)
  $g.FillPath($brush,$path)
  if($Morning){
    $g.FillEllipse([Drawing.Brushes]::Orange,66,22,36,36)
  }else{
    $moon=[Drawing.Drawing2D.GraphicsPath]::new()
    $moon.AddEllipse(66,21,38,38)
    $crescent=[Drawing.Region]::new($moon)
    $cut=[Drawing.Drawing2D.GraphicsPath]::new();$cut.AddEllipse(76,13,36,36);$crescent.Exclude($cut)
    $g.FillRegion([Drawing.Brushes]::LemonChiffon,$crescent)
    foreach($obj in $cut,$crescent,$moon){$obj.Dispose()}
  }
  $pen=[Drawing.Pen]::new([Drawing.Color]::White,10.0)
  $pen.StartCap='Round';$pen.EndCap='Round';$pen.LineJoin='Round'
  $g.DrawLines($pen,[Drawing.Point[]]@([Drawing.Point]::new(23,64),[Drawing.Point]::new(49,90),[Drawing.Point]::new(65,74),[Drawing.Point]::new(78,87),[Drawing.Point]::new(105,64)))
  $mem=[IO.MemoryStream]::new();$bmp.Save($mem,[Drawing.Imaging.ImageFormat]::Png);$images+=,$mem.ToArray()
  foreach($obj in $mem,$pen,$brush,$path,$g,$bmp){$obj.Dispose()}
}
$bw=[IO.BinaryWriter]::new([IO.File]::Create($Destination))
try{
  $bw.Write([uint16]0);$bw.Write([uint16]1);$bw.Write([uint16]$sizes.Count);$off=6+16*$sizes.Count
  for($i=0;$i -lt $sizes.Count;$i++){
    $dim=[byte]($sizes[$i]%256);$bw.Write($dim);$bw.Write($dim);$bw.Write([uint16]0);$bw.Write([uint16]1);$bw.Write([uint16]32)
    $bw.Write([uint32]$images[$i].Length);$bw.Write([uint32]$off);$off+=$images[$i].Length
  }
  foreach($im in $images){$bw.Write([byte[]]$im)}
}finally{$bw.Dispose()}
}
$icon=Join-Path $bin 'Daysill.ico'
$morningIcon=Join-Path $bin 'Morning.ico'
Write-DaysillThemeIcon $icon $false
Write-DaysillThemeIcon $morningIcon $true
$exe=Join-Path $out 'Daysill.exe'
$metadata=Join-Path $bin 'ReleaseInfo.cs'
$manifest=Join-Path $bin 'Daysill.manifest'
$attributes=@"
[assembly: System.Reflection.AssemblyVersion("$version.0")]
[assembly: System.Reflection.AssemblyFileVersion("$version.0")]
namespace ReviewDesktop {
    internal static class ReleaseInfo { internal static readonly string Repository="$ReleaseRepo"; }
}
"@
[IO.File]::WriteAllText($metadata,$attributes)
[IO.File]::WriteAllText($manifest,[IO.File]::ReadAllText("$PSScriptRoot\desktop.manifest").Replace('@VERSION@',"$version.0"))
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$refs=@('/r:System.Security.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll',"/r:$out\Microsoft.Web.WebView2.Core.dll","/r:$out\Microsoft.Web.WebView2.WinForms.dll")
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /utf8output "/win32manifest:$manifest" "/win32icon:$icon" "/resource:$morningIcon,Daysill.Morning.ico" "/resource:$icon,Daysill.Evening.ico" "/out:$exe" @refs "$PSScriptRoot\ReviewDesktop.cs" "$PSScriptRoot\TrayMenu.cs" "$PSScriptRoot\WindowFrame.cs" "$PSScriptRoot\DesktopSession.cs" "$PSScriptRoot\ReleaseUpdates.cs" "$PSScriptRoot\FolderPicker.cs" $metadata
if($LASTEXITCODE -ne 0){throw '未生成可用版本。'}
Get-Item -LiteralPath $exe|Select-Object FullName,Length,@{Name='Version';Expression={$_.VersionInfo.FileVersion}}|Format-List
