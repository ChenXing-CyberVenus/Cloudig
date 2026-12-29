using System;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace Cloudig.Release {
    // Only used by the developer release runner (PowerShell 7). Never echo the
    // child process, its arguments or provider output, including error text.
    public static class Cli {
        const string Digest = "0A004A07DBD3FA6233B3F2CC5B7E4557BBAD02352AB060F7223540CC13434C11";
        internal static ProcessStartInfo Build(string client, string[] paths, char[] data) {
            var p = new ProcessStartInfo(client) {
                WorkingDirectory = Path.GetDirectoryName(client), UseShellExecute = false,
                CreateNoWindow = true, RedirectStandardOutput = true,
                RedirectStandardError = true, RedirectStandardInput = true
            };
            p.ArgumentList.Add("sign");
            foreach (var f in paths) p.ArgumentList.Add(f);
            p.ArgumentList.Add("--alg"); p.ArgumentList.Add("sha256");
            p.ArgumentList.Add("--timestamp"); p.ArgumentList.Add("auto");
            p.ArgumentList.Add("--key"); p.ArgumentList.Add(new string(data,0,36));
            if (data.Length>37) p.ArgumentList.Add("--password="+new string(data,37,data.Length-37));
            return p;
        }

        public static int SignCopies(string root, string[] files) {
            var client = Path.Combine(root,"manager",".cache","evsign","3.0.2","evsign_cli_v3.0.2.exe");
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (files.Length<1 || files.Length>4) throw new InvalidOperationException("CLOUDIG_EV_COUNT");
            foreach (string file in files) {
                var rel = Path.GetRelativePath(Path.Combine(root,"releases"), file).Replace('\\','/');
                if (!Path.IsPathFullyQualified(file) || !seen.Add(file) ||
                    !Regex.IsMatch(rel,@"\A(\d+\.\d+\.\d+)/(?:[a-z0-9][a-z0-9-]{0,63}/)?evsign-staging/(?:Cloudig\.exe|Cloudig(?:\.Desktop\.Core|\.Bookmarks)?\.dll|Cloudig-\1-(?:Setup|Update)\.exe)\z"))
                    throw new InvalidOperationException("CLOUDIG_EV_SCOPE");
            }
            using var pinned = File.OpenRead(client);
            if (Convert.ToHexString(SHA256.HashData(pinned))!=Digest)
                throw new InvalidOperationException("CLOUDIG_EV_CLIENT_CHANGED");
            char[] data = Vault.ReadForSigning();
            try {
                ProcessStartInfo p=Build(client,files,data);
                using var process=new Process { StartInfo = p };
                try {
                    if (!process.Start()) return -1;
                    process.StandardInput.Close();
                    var output=process.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
                    var error=process.StandardError.BaseStream.CopyToAsync(Stream.Null);
                    process.WaitForExit();
                    Task.WaitAll(output,error);
                    return process.ExitCode;
                } finally { p.ArgumentList.Clear(); }
            } catch { throw new InvalidOperationException("CLOUDIG_EV_PROCESS_ERROR"); }
            finally { Array.Clear(data,0,data.Length); }
        }
    }
}
