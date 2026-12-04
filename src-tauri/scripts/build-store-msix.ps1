param(
    [Parameter(Mandatory=$true)][string]$IdentityName,
    [Parameter(Mandatory=$true)][string]$Publisher,
    [Parameter(Mandatory=$true)][string]$PublisherDisplayName,
    [switch]$TestOnly
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($IdentityName -notmatch '^[A-Za-z0-9.-]{3,50}$') { throw 'Invalid package identity name.' }
if ($Publisher -notmatch '^CN=' -or [string]::IsNullOrWhiteSpace($PublisherDisplayName)) { throw 'Use exact Partner Center publisher values.' }
if (-not $TestOnly -and ($IdentityName -cne 'SevenDesk.SevenMail' -or $Publisher -cne 'CN=6B8DFB35-F87D-48B5-9C8E-BFC04CE93A20' -or $PublisherDisplayName -cne 'Seven Desk')) { throw 'Package identity must match Seven Mail in Partner Center.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$config = Get-Content (Join-Path $root 'src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
$version = [string]$config.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version.' }
$components = $version.Split('.') | ForEach-Object { [int]$_ }
if ($components[0] -eq 0 -or @($components | Where-Object { $_ -gt 65535 }).Count -gt 0) { throw 'Invalid MSIX version.' }
$version4 = "$version.0"
$sdkRoot = Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Windows Kits/10/bin'
$makeAppx = Get-ChildItem -LiteralPath $sdkRoot -Directory | Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | ForEach-Object { Join-Path $_.FullName 'x64/MakeAppx.exe' } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $makeAppx) { throw 'Windows SDK MakeAppx.exe not found.' }
$exe = Join-Path $root 'src-tauri/target/release/seven-mail.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Store executable missing.' }
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("seven-mail-msix-" + [guid]::NewGuid())
$stage = Join-Path $work 'payload'
$assets = Join-Path $stage 'Assets'
$out = Join-Path $root 'dist-store'
New-Item -ItemType Directory -Path $assets,$out -Force | Out-Null
try {
    Copy-Item -LiteralPath $exe -Destination (Join-Path $stage 'seven-mail.exe')
    Add-Type -AssemblyName System.Drawing
    $source = [System.Drawing.Image]::FromFile((Join-Path $root 'src-tauri/icons/icon.png'))
    try {
        foreach ($item in @(@{Name='Square44x44Logo.png';Size=44},@{Name='Square150x150Logo.png';Size=150},@{Name='StoreLogo.png';Size=50})) {
            $bitmap = [System.Drawing.Bitmap]::new([int]$item.Size,[int]$item.Size,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
            try {
                $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
                try {
                    $graphics.Clear([System.Drawing.Color]::Transparent)
                    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                    $graphics.DrawImage($source,0,0,[int]$item.Size,[int]$item.Size)
                } finally { $graphics.Dispose() }
                $bitmap.Save((Join-Path $assets $item.Name),[System.Drawing.Imaging.ImageFormat]::Png)
            } finally { $bitmap.Dispose() }
        }
    } finally { $source.Dispose() }
    $name = [System.Security.SecurityElement]::Escape($IdentityName)
    $pub = [System.Security.SecurityElement]::Escape($Publisher)
    $display = [System.Security.SecurityElement]::Escape($PublisherDisplayName)
    $manifest = @"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10" xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities" IgnorableNamespaces="uap rescap">
  <Identity Name="$name" Publisher="$pub" Version="$version4" ProcessorArchitecture="x64" />
  <Properties><DisplayName>Seven Mail</DisplayName><PublisherDisplayName>$display</PublisherDisplayName><Logo>Assets\StoreLogo.png</Logo></Properties>
  <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" /></Dependencies>
  <Resources><Resource Language="pt-BR" /></Resources>
  <Applications>
    <Application Id="SevenMail" Executable="seven-mail.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="Seven Mail" Description="Cliente de e-mail e produtividade" BackgroundColor="transparent" Square150x150Logo="Assets\Square150x150Logo.png" Square44x44Logo="Assets\Square44x44Logo.png" />
      <Extensions>
        <uap:Extension Category="windows.protocol"><uap:Protocol Name="mailto" /></uap:Extension>
        <uap:Extension Category="windows.protocol"><uap:Protocol Name="seven-mail" /></uap:Extension>
        <uap:Extension Category="windows.fileTypeAssociation"><uap:FileTypeAssociation Name="sevenmailfiles"><uap:SupportedFileTypes><uap:FileType>.eml</uap:FileType><uap:FileType>.msg</uap:FileType><uap:FileType>.ics</uap:FileType><uap:FileType>.oft</uap:FileType></uap:SupportedFileTypes></uap:FileTypeAssociation></uap:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
</Package>
"@
    [System.IO.File]::WriteAllText((Join-Path $stage 'AppxManifest.xml'),$manifest,[System.Text.UTF8Encoding]::new($false))
    $suffix = if ($TestOnly) { '-QA-NAO-ENVIAR' } else { '' }
    $package = Join-Path $out ('Seven.Mail_{0}_x64{1}.msix' -f $version4,$suffix)
    & $makeAppx pack /d $stage /p $package /o
    if ($LASTEXITCODE -ne 0) { throw "MakeAppx pack failed: $LASTEXITCODE" }
    $unpack = Join-Path $work 'verify'
    & $makeAppx unpack /p $package /d $unpack /o
    if ($LASTEXITCODE -ne 0) { throw "MakeAppx unpack failed: $LASTEXITCODE" }
    [xml]$verified = Get-Content (Join-Path $unpack 'AppxManifest.xml') -Raw
    if ($verified.Package.Identity.Name -cne $IdentityName -or $verified.Package.Identity.Publisher -cne $Publisher -or $verified.Package.Identity.Version -cne $version4) { throw 'Manifest identity validation failed.' }
    if ((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash -LiteralPath (Join-Path $unpack 'seven-mail.exe')).Hash) { throw 'Payload integrity verification failed.' }
    Get-FileHash -Algorithm SHA256 -LiteralPath $package | ForEach-Object { "$($_.Hash.ToLowerInvariant())  $([System.IO.Path]::GetFileName($package))" } | Set-Content -Encoding ascii "$package.sha256"
    Write-Host "MSIX generated: $package"
} finally { Remove-Item -LiteralPath $work -Recurse -Force }
