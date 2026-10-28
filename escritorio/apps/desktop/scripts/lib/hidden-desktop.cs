// Test harness of the installer smoke (task O4-IN-02.2). Runs a program on a throwaway Win32 desktop that is never
// shown, so the hardened production app (which ignores the hidden-window test switch and can pop an error or crash
// dialog) leaves nothing on the user's screen. Compiled at run time by scripts/lib/hidden-desktop.ts with Windows
// PowerShell Add-Type (the .NET Framework csc). It opens no window of its own. See that file for the contract.
//
//   run <requestJson> <resultJson>   start the command on a hidden desktop, capture output, enforce a timeout, and
//                                     report any visible window on the user's desktop that belongs to the child tree.
//   windows <imageList>              list the top-level windows on the user's desktop owned by those image names.
//
// Window titles are never read (they may carry user data); only pid, image file name, class and visibility.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class EscHiddenDesktop
{
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr devmode, int flags, uint access, IntPtr sa);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint SetErrorMode(uint mode);

    [DllImport("user32.dll")]
    static extern bool EnumWindows(EnumWindowsProc cb, IntPtr param);
    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr hwnd, StringBuilder buf, int max);
    [DllImport("user32.dll")]
    static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);

    delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr param);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string app, string cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags,
        IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr proc, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFile(string name, uint access, uint share, ref SECURITY_ATTRIBUTES sa, uint disp,
        uint flags, IntPtr template);

    [StructLayout(LayoutKind.Sequential)]
    struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle; }

    const uint GENERIC_WRITE = 0x40000000;
    const uint FILE_SHARE_READ = 1, FILE_SHARE_WRITE = 2;
    const uint CREATE_ALWAYS = 2;

    const uint GENERIC_ALL = 0x10000000;
    const uint SEM_FAILCRITICALERRORS = 0x1, SEM_NOGPFAULTERRORBOX = 0x2;
    const uint GW_OWNER = 4;
    const int STARTF_USESTDHANDLES = 0x100;
    const uint CREATE_NO_WINDOW = 0x08000000, CREATE_NEW_PROCESS_GROUP = 0x200, CREATE_UNICODE_ENVIRONMENT = 0x400;
    const uint HANDLE_FLAG_INHERIT = 0x1;
    const uint STILL_ACTIVE = 259;
    const uint WAIT_TIMEOUT = 0x102;

    // ---- JSON (tiny writer; the helper only emits objects, arrays, strings, numbers and booleans) ----------
    static string J(string s)
    {
        var b = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c == '\n') b.Append("\\n");
            else if (c == '\r') b.Append("\\r");
            else if (c == '\t') b.Append("\\t");
            else if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }

    // Minimal reader for the request object written by hidden-desktop.ts (flat; args is an array of strings).
    static Dictionary<string, string> scalars = new Dictionary<string, string>();
    static List<string> argv = new List<string>();
    static Dictionary<string, string> childEnv = null;

    static void ParseRequest(string json)
    {
        int i = 0;
        Expect(json, ref i, '{');
        while (true)
        {
            SkipWs(json, ref i);
            if (json[i] == '}') break;
            string key = ReadString(json, ref i);
            SkipWs(json, ref i); Expect(json, ref i, ':'); SkipWs(json, ref i);
            if (key == "args") { argv = ReadStringArray(json, ref i); }
            else if (key == "env")
            {
                if (json[i] == 'n') { i += 4; childEnv = null; }
                else childEnv = ReadObject(json, ref i);
            }
            else if (json[i] == '"') scalars[key] = ReadString(json, ref i);
            else scalars[key] = ReadBareValue(json, ref i);
            SkipWs(json, ref i);
            if (json[i] == ',') { i++; continue; }
        }
    }

    static void SkipWs(string s, ref int i) { while (i < s.Length && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t')) i++; }
    static void Expect(string s, ref int i, char c) { SkipWs(s, ref i); if (s[i] != c) throw new Exception("bad json at " + i); i++; }
    static string ReadBareValue(string s, ref int i)
    {
        int start = i;
        while (i < s.Length && s[i] != ',' && s[i] != '}' && s[i] != ']' && s[i] != ' ' && s[i] != '\n' && s[i] != '\r' && s[i] != '\t') i++;
        return s.Substring(start, i - start);
    }
    static string ReadString(string s, ref int i)
    {
        Expect(s, ref i, '"');
        var b = new StringBuilder();
        while (s[i] != '"')
        {
            if (s[i] == '\\')
            {
                i++;
                char e = s[i++];
                if (e == 'n') b.Append('\n');
                else if (e == 'r') b.Append('\r');
                else if (e == 't') b.Append('\t');
                else if (e == 'u') { b.Append((char)Convert.ToInt32(s.Substring(i, 4), 16)); i += 4; }
                else b.Append(e);
            }
            else b.Append(s[i++]);
        }
        i++;
        return b.ToString();
    }
    static List<string> ReadStringArray(string s, ref int i)
    {
        var list = new List<string>();
        Expect(s, ref i, '['); SkipWs(s, ref i);
        if (s[i] == ']') { i++; return list; }
        while (true)
        {
            SkipWs(s, ref i);
            list.Add(ReadString(s, ref i));
            SkipWs(s, ref i);
            if (s[i] == ',') { i++; continue; }
            if (s[i] == ']') { i++; break; }
        }
        return list;
    }
    static Dictionary<string, string> ReadObject(string s, ref int i)
    {
        var map = new Dictionary<string, string>();
        Expect(s, ref i, '{'); SkipWs(s, ref i);
        if (s[i] == '}') { i++; return map; }
        while (true)
        {
            SkipWs(s, ref i);
            string k = ReadString(s, ref i);
            SkipWs(s, ref i); Expect(s, ref i, ':'); SkipWs(s, ref i);
            map[k] = ReadString(s, ref i);
            SkipWs(s, ref i);
            if (s[i] == ',') { i++; continue; }
            if (s[i] == '}') { i++; break; }
        }
        return map;
    }

    // ---- toolhelp: descendants of a pid (for the window-ownership check and the tree kill) ------------------
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PROCESSENTRY32
    {
        public uint dwSize, cntUsage, th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID, cntThreads, th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
    }
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool Process32First(IntPtr snap, ref PROCESSENTRY32 e);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool Process32Next(IntPtr snap, ref PROCESSENTRY32 e);
    const uint TH32CS_SNAPPROCESS = 2;

    /** All processes alive: pid -> (parentPid, imageName). */
    static Dictionary<uint, KeyValuePair<uint, string>> SnapshotProcesses()
    {
        var map = new Dictionary<uint, KeyValuePair<uint, string>>();
        IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return map;
        try
        {
            var e = new PROCESSENTRY32();
            e.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
            if (Process32First(snap, ref e))
                do { map[e.th32ProcessID] = new KeyValuePair<uint, string>(e.th32ParentProcessID, e.szExeFile); }
                while (Process32Next(snap, ref e));
        }
        finally { CloseHandle(snap); }
        return map;
    }

    /** The root pid plus every process whose ancestry reaches it. */
    static HashSet<uint> DescendantsOf(uint root)
    {
        var all = SnapshotProcesses();
        var tree = new HashSet<uint>();
        tree.Add(root);
        bool grew = true;
        while (grew)
        {
            grew = false;
            foreach (var kv in all)
            {
                if (tree.Contains(kv.Key)) continue;
                if (tree.Contains(kv.Value.Key)) { tree.Add(kv.Key); grew = true; }
            }
        }
        return tree;
    }

    static string ImageOf(uint pid, Dictionary<uint, KeyValuePair<uint, string>> snap)
    {
        return snap.ContainsKey(pid) ? snap[pid].Value : "";
    }

    // ---- window enumeration on the calling (user's) desktop ------------------------------------------------
    class Win { public uint pid; public string image; public bool visible; public string cls; }

    static List<Win> EnumUserWindows(Dictionary<uint, KeyValuePair<uint, string>> snap)
    {
        var wins = new List<Win>();
        EnumWindows((hwnd, p) =>
        {
            // Top-level only: no owner window (tooltips, dialogs owned by another window are still reported if top-level).
            if (GetWindow(hwnd, GW_OWNER) != IntPtr.Zero) return true;
            uint pid; GetWindowThreadProcessId(hwnd, out pid);
            var cls = new StringBuilder(256); GetClassName(hwnd, cls, cls.Capacity);
            wins.Add(new Win { pid = pid, image = ImageOf(pid, snap), visible = IsWindowVisible(hwnd), cls = cls.ToString() });
            return true;
        }, IntPtr.Zero);
        return wins;
    }

    static string WinJson(Win w)
    {
        return "{\"pid\":" + w.pid + ",\"image\":" + J(w.image) + ",\"visible\":" + (w.visible ? "true" : "false") +
            ",\"className\":" + J(w.cls) + "}";
    }

    // Build a UTF-16 environment block (KEY=VALUE\0...\0\0). Returns IntPtr.Zero to inherit the current environment.
    static IntPtr BuildEnvBlock(out GCHandle handle)
    {
        handle = default(GCHandle);
        if (childEnv == null) return IntPtr.Zero;
        var b = new StringBuilder();
        foreach (var kv in childEnv) b.Append(kv.Key).Append('=').Append(kv.Value).Append('\0');
        b.Append('\0');
        byte[] bytes = Encoding.Unicode.GetBytes(b.ToString());
        handle = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        return handle.AddrOfPinnedObject();
    }

    // Quote one argument per the CommandLineToArgvW rules.
    static string QuoteArg(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return a;
        var b = new StringBuilder("\"");
        int backslashes = 0;
        foreach (char c in a)
        {
            if (c == '\\') { backslashes++; continue; }
            if (c == '"') { b.Append('\\', backslashes * 2 + 1); b.Append('"'); backslashes = 0; continue; }
            b.Append('\\', backslashes); backslashes = 0; b.Append(c);
        }
        b.Append('\\', backslashes * 2); b.Append('"');
        return b.ToString();
    }

    public static int Main(string[] args)
    {
        try
        {
            if (args.Length >= 1 && args[0] == "windows")
                return CmdWindows(args.Length > 1 ? args[1] : "");
            if (args.Length >= 3 && args[0] == "run")
                return CmdRun(args[1], args[2]);
            Console.Error.WriteLine("usage: esc-hidden-desktop run <request> <result> | windows <images>");
            return 2;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.ToString());
            return 1;
        }
    }

    static int CmdWindows(string imageList)
    {
        var want = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in imageList.Split(',')) if (name.Trim().Length > 0) want.Add(name.Trim());
        var snap = SnapshotProcesses();
        var b = new StringBuilder("[");
        bool first = true;
        foreach (var w in EnumUserWindows(snap))
        {
            if (want.Count > 0 && !want.Contains(w.image)) continue;
            if (!first) b.Append(',');
            b.Append(WinJson(w));
            first = false;
        }
        b.Append(']');
        Console.Out.Write(b.ToString());
        return 0;
    }

    static IntPtr OpenInheritableFile(string path)
    {
        var sa = new SECURITY_ATTRIBUTES();
        sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
        sa.bInheritHandle = 1;
        IntPtr h = CreateFile(path, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, ref sa, CREATE_ALWAYS, 0, IntPtr.Zero);
        if (h == new IntPtr(-1)) throw new Exception("could not open " + path + " (" + Marshal.GetLastWin32Error() + ")");
        return h;
    }

    static int CmdRun(string requestFile, string resultFile)
    {
        ParseRequest(File.ReadAllText(requestFile, Encoding.UTF8));
        string exe = scalars["exe"], cwd = scalars["cwd"];
        int timeoutMs = int.Parse(scalars["timeoutMs"]);
        IntPtr stdoutH = OpenInheritableFile(scalars["stdoutFile"]);
        IntPtr stderrH = OpenInheritableFile(scalars["stderrFile"]);

        // Suppress the hard-error and crash dialogs; the child inherits this error mode.
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);

        string deskName = "esc-hidden-" + Guid.NewGuid().ToString("N");
        IntPtr desk = CreateDesktop(deskName, IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero);
        if (desk == IntPtr.Zero) throw new Exception("CreateDesktop failed (" + Marshal.GetLastWin32Error() + ")");

        var cmd = new StringBuilder();
        cmd.Append(QuoteArg(exe));
        foreach (var a in argv) { cmd.Append(' '); cmd.Append(QuoteArg(a)); }

        var si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.lpDesktop = "WinSta0\\" + deskName;
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = IntPtr.Zero;
        si.hStdOutput = stdoutH;
        si.hStdError = stderrH;

        GCHandle envHandle;
        IntPtr envBlock = BuildEnvBlock(out envHandle);
        uint flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
        if (envBlock != IntPtr.Zero) flags |= CREATE_UNICODE_ENVIRONMENT;

        PROCESS_INFORMATION pi;
        bool launched = CreateProcess(null, cmd.ToString(), IntPtr.Zero, IntPtr.Zero, true, flags, envBlock, cwd, ref si, out pi);
        int launchErr = launched ? 0 : Marshal.GetLastWin32Error();
        // The child owns its copies of the std handles now; close ours so the files are not kept open by us.
        CloseHandle(stdoutH); CloseHandle(stderrH);
        if (envHandle.IsAllocated) envHandle.Free();

        var violations = new List<Win>();
        var seenPids = new Dictionary<uint, string>();
        uint exitCode = 0;
        bool timedOut = false;
        uint rootPid = launched ? (uint)pi.dwProcessId : 0;

        if (launched)
        {
            long deadline = Environment.TickCount + timeoutMs;
            while (true)
            {
                uint wait = WaitForSingleObject(pi.hProcess, 50);
                var snap = SnapshotProcesses();
                var tree = DescendantsOf(rootPid);
                foreach (var pid in tree) if (!seenPids.ContainsKey(pid)) seenPids[pid] = ImageOf(pid, snap);
                // A VISIBLE top-level window on the user's desktop owned by the child tree, or by WerFault, is a leak.
                foreach (var w in EnumUserWindows(snap))
                {
                    if (!w.visible) continue;
                    bool fromTree = tree.Contains(w.pid);
                    bool werfault = w.image.Equals("WerFault.exe", StringComparison.OrdinalIgnoreCase);
                    if ((fromTree || werfault) && !violations.Exists(v => v.pid == w.pid && v.cls == w.cls))
                        violations.Add(w);
                }
                if (wait != WAIT_TIMEOUT) break;
                if (Environment.TickCount >= deadline) { timedOut = true; break; }
            }
            if (timedOut)
            {
                try
                {
                    var p = Process.Start(new ProcessStartInfo("taskkill", "/PID " + rootPid + " /T /F")
                    { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true });
                    p.WaitForExit(15000);
                }
                catch { }
                WaitForSingleObject(pi.hProcess, 5000);
            }
            GetExitCodeProcess(pi.hProcess, out exitCode);
            if (exitCode == STILL_ACTIVE) exitCode = timedOut ? 1u : 0u;
            CloseHandle(pi.hProcess); CloseHandle(pi.hThread);
        }

        CloseDesktop(desk);

        var r = new StringBuilder();
        r.Append("{\"launched\":").Append(launched ? "true" : "false");
        r.Append(",\"pid\":").Append(launched ? rootPid.ToString() : "null");
        r.Append(",\"exitCode\":").Append(launched ? ((int)exitCode).ToString() : "null");
        r.Append(",\"timedOut\":").Append(timedOut ? "true" : "false");
        r.Append(",\"violations\":[");
        for (int k = 0; k < violations.Count; k++) { if (k > 0) r.Append(','); r.Append(WinJson(violations[k])); }
        r.Append("],\"processes\":[");
        bool firstP = true;
        foreach (var kv in seenPids)
        {
            if (!firstP) r.Append(',');
            r.Append("{\"pid\":").Append(kv.Key).Append(",\"image\":").Append(J(kv.Value)).Append('}');
            firstP = false;
        }
        r.Append(']');
        if (!launched) r.Append(",\"error\":").Append(J("CreateProcess failed (" + launchErr + ")"));
        r.Append('}');
        File.WriteAllText(resultFile, r.ToString(), new UTF8Encoding(false));
        return launched ? 0 : 1;
    }
}
