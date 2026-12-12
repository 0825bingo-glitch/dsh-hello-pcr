param([string]$Hwnd)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class AmethTop {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
}
"@
$h = [IntPtr][int64]$Hwnd
$r = [AmethTop]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0003)
Write-Output ("SetWindowPos=" + $r + " hwnd=" + $Hwnd)