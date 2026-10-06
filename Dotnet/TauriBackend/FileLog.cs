using System.Text;
using System.Text.RegularExpressions;

namespace VRCX.TauriBackend;

/// <summary>
/// Session-scoped application log: one file per app run (the sidecar process
/// lifetime defines the session) under %AppData%\VRCX\logs. The Rust shell
/// generates the session stamp at startup, passes it via `--log-session=`
/// and appends its own rare shell events to the same file, so webview,
/// sidecar and shell lines all land in `app-&lt;stamp&gt;(.N).log`.
///
/// Line format (one entry per line, newlines inside a message are escaped by
/// the producer): `2026-10-06T12:00:00.123+08:00 [error] [source] message`.
/// The frontend sends pre-formatted lines through WriteAppLogs; sidecar- and
/// shell-side writers go through Write/Error which format here.
/// </summary>
internal static class FileLog
{
    private static readonly object Lock = new();
    private static readonly Regex SessionFilePattern = new(@"^app-(\d{8}-\d{6})(?:\.(\d+))?\.log$", RegexOptions.Compiled);

    private static StreamWriter? Writer;
    private static string LogDirectoryPath = string.Empty;
    private static string SessionStamp = string.Empty;
    private static long MaxFileBytes = 10 * 1024 * 1024;
    private static int RetentionDays = 7;
    private static long CurrentSize;
    private static int RotationIndex;

    public static string LogDirectory => LogDirectoryPath;

    /// <summary>
    /// Opens the session file (creating the logs directory and the file if
    /// missing) and removes files older than the retention window. Safe to
    /// call before the RPC loop starts; a failure here must never take the
    /// sidecar down, so every I/O error is swallowed.
    /// </summary>
    public static void Init(string sessionStamp, string appVersion)
    {
        lock (Lock)
        {
            try
            {
                SessionStamp = SanitizeStamp(sessionStamp);
                var dataDirectory = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "VRCX");
                LogDirectoryPath = Path.Combine(dataDirectory, "logs");
                Directory.CreateDirectory(LogDirectoryPath);
                OpenWriter();
                Write("info", "session", $"{appVersion} session started");
                Cleanup();
            }
            catch
            {
                // Logging must never break the sidecar; without a file the
                // Write* helpers become no-ops.
            }
        }
    }

    /// <summary>
    /// Applies user-configured limits (设置 &gt; 通用). Clamps to the same
    /// ranges the settings UI enforces and prunes expired files immediately
    /// so shrinking the retention window takes effect without a restart.
    /// </summary>
    public static void Configure(int maxFileSizeMb, int retentionDays)
    {
        lock (Lock)
        {
            MaxFileBytes = Math.Clamp(maxFileSizeMb, 1, 100) * 1024L * 1024L;
            RetentionDays = Math.Clamp(retentionDays, 1, 90);
            try { Cleanup(); } catch { }
        }
    }

    /// <summary>Sidecar-internal error: mirrors to stderr and appends to the file.</summary>
    public static void Error(string source, string message)
    {
        try { Console.Error.WriteLine(message); } catch { }
        Write("error", source, message);
    }

    /// <summary>Sidecar-internal entry with a UTC-agnostic local timestamp.</summary>
    public static void Write(string level, string source, string message)
    {
        lock (Lock)
        {
            try
            {
                WriteRaw(FormatLine(level, source, message));
            }
            catch
            {
                // never propagate logging failures into RPC handling
            }
        }
    }

    /// <summary>
    /// Persists pre-formatted frontend lines verbatim. Each entry is flattened
    /// to a single line and length-capped so one oversized stack trace cannot
    /// bloat or corrupt the file.
    /// </summary>
    public static void WriteAppLines(IEnumerable<string> lines)
    {
        lock (Lock)
        {
            try
            {
                foreach (var line in lines)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    var single = line.Length > 8000 ? line[..8000] : line;
                    single = single.Replace("\r", string.Empty).Replace("\n", "\\n");
                    WriteRaw(single);
                }
            }
            catch
            {
            }
        }
    }

    /// <summary>Closes the session with a final marker; called once at stdin EOF.</summary>
    public static void SessionEnd()
    {
        lock (Lock)
        {
            try
            {
                Write("info", "session", "session ended");
                Writer?.Dispose();
            }
            catch { }
            Writer = null;
        }
    }

    /// <summary>All log files of every session, oldest stamp first.</summary>
    public static List<object> ListFiles()
    {
        var files = new List<(string Name, long Size, string LastWrite)>();
        try
        {
            foreach (var path in Directory.GetFiles(LogDirectoryPath, "app-*.log"))
            {
                var info = new FileInfo(path);
                files.Add((info.Name, info.Length, info.LastWriteTimeUtc.ToString("o")));
            }
        }
        catch { }
        files.Sort((a, b) => string.CompareOrdinal(a.Name, b.Name));
        return files
            .Select(f => (object)new { name = f.Name, sizeBytes = f.Size, lastWriteTimeUtc = f.LastWrite })
            .ToList();
    }

    /// <summary>
    /// Reads a log file by name (name only — never a path) capped at
    /// <paramref name="maxBytes"/> from the end so a huge session cannot
    /// stall the IPC read loop. The leading partial line of a tail read is
    /// dropped so the viewer only ever sees complete entries.
    /// </summary>
    public static string ReadFile(string fileName, long maxBytes)
    {
        if (string.IsNullOrWhiteSpace(fileName) || maxBytes <= 0) return string.Empty;
        if (SessionFilePattern.IsMatch(fileName) is false) return string.Empty;
        var path = Path.Combine(LogDirectoryPath, fileName);
        if (!File.Exists(path)) return string.Empty;
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (stream.Length <= maxBytes)
            {
                using var reader = new StreamReader(stream, Encoding.UTF8);
                return reader.ReadToEnd();
            }
            stream.Seek(-maxBytes, SeekOrigin.End);
            using var tailReader = new StreamReader(stream, Encoding.UTF8);
            tailReader.ReadLine(); // drop the partial line at the cut point
            return tailReader.ReadToEnd();
        }
        catch
        {
            return string.Empty;
        }
    }

    private static void OpenWriter()
    {
        Writer?.Dispose();
        var fileName = RotationIndex == 0
            ? $"app-{SessionStamp}.log"
            : $"app-{SessionStamp}.{RotationIndex}.log";
        var path = Path.Combine(LogDirectoryPath, fileName);
        // FileShare.ReadWrite keeps the file openable by the shell process and
        // by a user's editor while the sidecar keeps appending.
        var stream = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
        Writer = new StreamWriter(stream, Encoding.UTF8) { AutoFlush = true };
        try { CurrentSize = new FileInfo(path).Length; } catch { CurrentSize = 0; }
    }

    private static void WriteRaw(string line)
    {
        if (Writer is null || string.IsNullOrEmpty(SessionStamp)) return;
        var lineBytes = Encoding.UTF8.GetByteCount(line) + 2;
        if (CurrentSize + lineBytes > MaxFileBytes)
        {
            RotationIndex++;
            OpenWriter();
            Write("info", "session", $"log rotated (max size reached), part {RotationIndex}");
        }
        Writer.WriteLine(line);
        CurrentSize += lineBytes;
    }

    private static string FormatLine(string level, string source, string message)
    {
        var timestamp = DateTimeOffset.Now.ToString("yyyy-MM-dd'T'HH:mm:ss.fffzzz");
        var single = message.Replace("\r", string.Empty).Replace("\n", "\\n");
        return $"{timestamp} [{level}] [{source}] {single}";
    }

    private static void Cleanup()
    {
        var cutoff = DateTime.Now.AddDays(-RetentionDays);
        foreach (var path in Directory.GetFiles(LogDirectoryPath, "app-*.log"))
        {
            var match = SessionFilePattern.Match(Path.GetFileName(path));
            if (!match.Success) continue;
            if (!DateTime.TryParseExact(
                    match.Groups[1].Value, "yyyyMMdd-HHmmss",
                    System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.None,
                    out var stamp)) continue;
            if (stamp < cutoff)
            {
                try { File.Delete(path); } catch { }
            }
        }
    }

    private static string SanitizeStamp(string stamp)
    {
        var trimmed = stamp.Trim();
        return Regex.IsMatch(trimmed, @"^\d{8}-\d{6}$")
            ? trimmed
            : DateTime.Now.ToString("yyyyMMdd-HHmmss");
    }
}
