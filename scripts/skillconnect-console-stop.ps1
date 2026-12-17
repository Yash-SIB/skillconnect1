param(
    [Parameter(Mandatory)][uint32]$RootProcessId,
    [Parameter(Mandatory)][long]$RootStarted,
    [Parameter(Mandatory)][ValidatePattern('^\d+(,\d+)*$')][string]$VerifiedProcessIds
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Diagnostics;

public static class SkillConnectConsoleStop
{
    [DllImport("kernel32.dll")] private static extern bool FreeConsole();
    [DllImport("kernel32.dll")] private static extern bool AttachConsole(uint processId);
    [DllImport("kernel32.dll")] private static extern uint GetConsoleProcessList([Out] uint[] ids, uint count);
    [DllImport("kernel32.dll")] private static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
    [DllImport("kernel32.dll")] private static extern bool GenerateConsoleCtrlEvent(uint type, uint group);

    public static bool Send(uint root, long started, uint self, uint[] allowed)
    {
        using (var process = Process.GetProcessById((int)root))
        {
            // Holding the handle prevents PID reuse while attaching and sending the signal.
            if (process.Handle == IntPtr.Zero || process.HasExited ||
                Math.Abs(process.StartTime.ToUniversalTime().Ticks - started) > 10) return false;
            return SendToVerifiedConsole(root, self, allowed);
        }
    }

    private static bool SendToVerifiedConsole(uint root, uint self, uint[] allowed)
    {
        FreeConsole();
        if (!AttachConsole(root)) return false;
        try
        {
            var ids = new uint[128];
            uint count = GetConsoleProcessList(ids, (uint)ids.Length);
            if (count == 0 || count > ids.Length) return false;
            bool rootIsAttached = false;
            for (int i = 0; i < count; i++)
            {
                if (ids[i] == root) rootIsAttached = true;
                if (ids[i] != self && Array.IndexOf(allowed, ids[i]) < 0) return false;
            }
            // Group zero signals the entire console. Refuse a console with unrelated processes.
            return rootIsAttached && SetConsoleCtrlHandler(IntPtr.Zero, true) && GenerateConsoleCtrlEvent(0, 0);
        }
        finally { FreeConsole(); }
    }
}
'@
$allowed = [uint32[]]($VerifiedProcessIds -split ',')
if ([SkillConnectConsoleStop]::Send($RootProcessId, $RootStarted, $PID, $allowed)) { exit 0 }
exit 1
