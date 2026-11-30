param([int]$StartPid)

$ErrorActionPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DshWindowFocus {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@

$target = $StartPid
$handle = [IntPtr]::Zero
for ($i = 0; $i -lt 12 -and $target -gt 0; $i++) {
    $proc = Get-Process -Id $target -ErrorAction SilentlyContinue
    if ($proc -and $proc.MainWindowHandle -ne 0) {
        $handle = $proc.MainWindowHandle
        break
    }
    $row = Get-CimInstance Win32_Process -Filter "ProcessId=$target" -ErrorAction SilentlyContinue
    if (-not $row -or -not $row.ParentProcessId -or $row.ParentProcessId -eq $target) { break }
    $target = [int]$row.ParentProcessId
}

if ($handle -eq [IntPtr]::Zero) {
    $proc = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 } |
        Select-Object -First 1
    if ($proc) { $handle = $proc.MainWindowHandle }
}

if ($handle -eq [IntPtr]::Zero) { exit 1 }

[void][DshWindowFocus]::ShowWindow($handle, 9)
Start-Sleep -Milliseconds 80
[void][DshWindowFocus]::SetForegroundWindow($handle)
Start-Sleep -Milliseconds 40
if ([DshWindowFocus]::GetForegroundWindow() -ne $handle) {
    [DshWindowFocus]::SwitchToThisWindow($handle, $true)
}
exit 0
