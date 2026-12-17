param(
    [Parameter(Mandatory=$true)][string]$PackagePath,
    [string]$DiagnosticsDir = 'qa-diagnostics'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$qaIdentity = 'SevenMail.CI'
$qaPublisher = 'CN=SevenMail.CI'
$packagePath = (Resolve-Path -LiteralPath $PackagePath).Path
if ([System.IO.Path]::GetFileName($packagePath) -notlike '*-QA-NAO-ENVIAR.msix') {
    throw 'Smoke test accepts only the QA package. Never sign a Store submission artifact.'
}
$diagnostics = [System.IO.Path]::GetFullPath($DiagnosticsDir)
New-Item -ItemType Directory -Path $diagnostics -Force | Out-Null
$log = Join-Path $diagnostics 'activation.txt'
function Record([string]$Message) {
    $line = "$(Get-Date -Format o) $Message"
    Write-Host $line
    Add-Content -LiteralPath $log -Encoding UTF8 -Value $line
}
$started = Get-Date
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("seven-mail-msix-smoke-"+[guid]::NewGuid())
$cert = $null
$package = $null
$appProcess = $null
$appPid = 0
$legacyRoot = Join-Path $env:APPDATA 'Seven Mail'
$legacyMarker = Join-Path $legacyRoot '.encrypted-v1'
$legacyFixtureCreated = $false
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
    if ((Get-Process -Id $PID).SessionId -eq 0) { throw 'MSIX activation requires an interactive Windows user session.' }
    if (Get-AppxPackage -Name $qaIdentity) { throw 'Existing QA package detected; refusing to overwrite prior data.' }
    if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
        throw 'AppData isolation fixture requires a fresh GitHub-hosted runner.'
    }
    if (Test-Path -LiteralPath $legacyRoot) { throw 'Standalone AppData already exists; refusing to touch it.' }
    New-Item -ItemType Directory -Path $legacyRoot | Out-Null
    $legacyFixtureCreated = $true
    [System.IO.File]::WriteAllText($legacyMarker, 'standalone-fixture-do-not-import')
    $legacyHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $legacyMarker).Hash
    Record 'Created synthetic standalone AppData outside package (no account data)'
    $sdkRoot = Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Windows Kits/10/bin'
    $sdk = Get-ChildItem -LiteralPath $sdkRoot -Directory |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending |
        Where-Object { (Test-Path (Join-Path $_.FullName 'x64/MakeAppx.exe')) -and (Test-Path (Join-Path $_.FullName 'x64/SignTool.exe')) } |
        Select-Object -First 1
    if (-not $sdk) { throw 'Windows SDK MakeAppx/SignTool not found.' }
    $makeAppx = Join-Path $sdk.FullName 'x64/MakeAppx.exe'
    $signTool = Join-Path $sdk.FullName 'x64/SignTool.exe'
    # Validate identity before touching/signing a copy.
    $inspection = Join-Path $work 'inspect'
    & $makeAppx unpack /p $packagePath /d $inspection /o
    if ($LASTEXITCODE -ne 0) { throw 'QA MSIX could not be inspected.' }
    [xml]$manifest = Get-Content (Join-Path $inspection 'AppxManifest.xml') -Raw
    if ($manifest.Package.Identity.Name -cne $qaIdentity -or $manifest.Package.Identity.Publisher -cne $qaPublisher) {
        throw 'QA package identity does not match the temporary test certificate.'
    }
    $signed = Join-Path $work 'qa-signed.msix'
    Copy-Item -LiteralPath $packagePath -Destination $signed
    $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $qaPublisher -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddDays(2)
    $certificatePath = Join-Path $work 'qa.cer'
    Export-Certificate -Cert $cert -FilePath $certificatePath | Out-Null
    Import-Certificate -FilePath $certificatePath -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
    & $signTool sign /fd SHA256 /sha1 $cert.Thumbprint /s My $signed
    if ($LASTEXITCODE -ne 0) { throw "QA package signing failed: $LASTEXITCODE" }
    Record 'Installing signed QA copy'
    Add-AppxPackage -Path $signed -ErrorAction Stop
    $package = Get-AppxPackage -Name $qaIdentity
    if (-not $package -or $package.Status -ne 'Ok') { throw 'QA package installation did not produce a healthy package.' }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISevenMailActivation {
    [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appId, [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint processId);
}
public static class SevenMailQaActivation {
    public static uint Start(string appId) {
        var activation = (ISevenMailActivation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")));
        try {
            uint processId;
            Marshal.ThrowExceptionForHR(activation.ActivateApplication(appId, "", 2u, out processId));
            return processId;
        } finally { Marshal.FinalReleaseComObject(activation); }
    }
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
}
'@
    $appId = "$($package.PackageFamilyName)!SevenMail"
    $startupPaths = @(
        (Join-Path $env:LOCALAPPDATA 'Seven Mail/Diagnostics/startup.log'),
        (Join-Path $env:LOCALAPPDATA ("Packages/"+$package.PackageFamilyName+"/LocalCache/Local/Seven Mail/Diagnostics/startup.log"))
    )
    $packageMarker = Join-Path $env:LOCALAPPDATA ("Packages/"+$package.PackageFamilyName+"/LocalCache/Roaming/Seven Mail/.encrypted-v1")
    function Confirm-AppReady([string]$Scenario) {
        Record "Activating $appId ($Scenario)"
        $script:appPid = [int][SevenMailQaActivation]::Start($appId)
        Record "Activation returned PID $appPid"
        if ($appPid -le 0) { throw 'Packaged activation did not return a valid process ID.' }
        $script:appProcess = [System.Diagnostics.Process]::GetProcessById($appPid)
        $null = $appProcess.Handle
        $deadline = (Get-Date).AddSeconds(60)
        $visibleSince = $null
        $setupReady = $false
        $passed = $false
        while ((Get-Date) -lt $deadline -or $visibleSince) {
            $appProcess.Refresh()
            if ($appProcess.HasExited) { throw "Seven Mail exited ($Scenario): $($appProcess.ExitCode)" }
            if (-not $setupReady) {
                foreach ($path in $startupPaths) {
                    if (Test-Path -LiteralPath $path -PathType Leaf) {
                        $found = Select-String -LiteralPath $path -Pattern "pid=$appPid\s+version=\S+\s+stage=setup_complete\s+status=reached" -Quiet
                        if ($found) { $setupReady = $true; Record 'Native storage, recovery and tray setup completed'; break }
                    }
                }
            }
            $window = $appProcess.MainWindowHandle
            $visible = $window -ne [IntPtr]::Zero -and [SevenMailQaActivation]::IsWindowVisible($window)
            # A visible recovery/loading screen is not sufficient to pass.
            if ($visible -and $setupReady) {
                if (-not $visibleSince) { $visibleSince = Get-Date; Record 'Main window visible after native setup' }
                if (((Get-Date)-$visibleSince).TotalSeconds -ge 20) {
                    Record "Passed [$Scenario]: visible window remained active for 20 seconds"
                    $passed = $true
                    break
                }
            } elseif ($visibleSince) {
                throw "Main window disappeared during $Scenario."
            }
            Start-Sleep -Milliseconds 500
        }
        if (-not $passed) { throw "Timed out waiting for native setup and visible window ($Scenario)." }
    }
    Confirm-AppReady 'first launch with pre-existing standalone AppData'
    if (-not (Test-Path -LiteralPath $packageMarker -PathType Leaf)) { throw 'No authenticated package-private AppData marker found.' }
    $packageHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $packageMarker).Hash
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $legacyMarker).Hash -ne $legacyHash) { throw 'MSIX altered standalone AppData.' }
    # Relaunch exactly the same package with its existing storage and vault key.
    $appProcess.Kill()
    if (-not $appProcess.WaitForExit(10000)) { throw 'QA process did not exit before relaunch.' }
    $appProcess.Dispose()
    $appProcess = $null
    Start-Sleep -Seconds 1
    Confirm-AppReady 'relaunch with existing private and standalone AppData'
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $packageMarker).Hash -ne $packageHash) { throw 'MSIX changed its authenticated marker on restart.' }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $legacyMarker).Hash -ne $legacyHash) { throw 'MSIX altered standalone AppData.' }
    Record 'Passed both AppData isolation and restart without resetting local encryption state'
} catch {
    Record "FAIL: $($_.Exception.Message)"
    try {
        foreach ($channel in @('Application','Microsoft-Windows-AppModel-Runtime/Admin','Microsoft-Windows-AppXDeploymentServer/Operational')) {
            try {
                $events = @(Get-WinEvent -FilterHashtable @{LogName=$channel;StartTime=$started} -ErrorAction Stop |
                    Where-Object { $_.Message -match 'SevenMail\.CI|seven-mail\.exe|Seven Mail' } |
                    Select-Object -First 20 TimeCreated,Id,ProviderName,Message)
                $events | Format-List | Out-String | Add-Content -LiteralPath $log -Encoding UTF8
            } catch { Record "No matching accessible events for $channel" }
        }
    } catch { Record 'Event collection failed' }
    throw
} finally {
    try {
        $paths = @((Join-Path $env:LOCALAPPDATA 'Seven Mail/Diagnostics/startup.log'))
        if ($package) {
            $paths += Join-Path $env:LOCALAPPDATA ("Packages/"+$package.PackageFamilyName+"/LocalCache/Local/Seven Mail/Diagnostics/startup.log")
        }
        $index = 0
        foreach ($path in $paths) {
            if (Test-Path -LiteralPath $path -PathType Leaf) {
                $index += 1
                Copy-Item -LiteralPath $path -Destination (Join-Path $diagnostics "startup-$index.log") -ErrorAction SilentlyContinue
            }
        }
    } catch { Record 'Startup log collection failed' }
    if ($appProcess) {
        try { if (-not $appProcess.HasExited) { $appProcess.Kill(); $null=$appProcess.WaitForExit(10000) } } catch { Record 'QA process cleanup failed' }
        $appProcess.Dispose()
    }
    if ($package) { Remove-AppxPackage -Package $package.PackageFullName -ErrorAction SilentlyContinue }
    if ($cert) {
        Remove-Item -LiteralPath ("Cert:\LocalMachine\TrustedPeople\"+$cert.Thumbprint) -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath ("Cert:\CurrentUser\My\"+$cert.Thumbprint) -ErrorAction SilentlyContinue
    }
    if ($legacyFixtureCreated) {
        Remove-Item -LiteralPath $legacyMarker -ErrorAction SilentlyContinue
        try {
            # Only remove the empty fixture directory created by this script.
            if (@(Get-ChildItem -LiteralPath $legacyRoot -Force).Count -eq 0) {
                Remove-Item -LiteralPath $legacyRoot -ErrorAction Stop
            }
        } catch { Record 'Standalone fixture cleanup failed' }
    }
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
