using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Cloudig.Desktop.Core;

namespace Cloudig.Desktop;

internal static class DeviceTrust
{
    // No reusable authorization travels in a shared JSON. If this profile
    // cannot unseal its local key, grants only last for this engine session.
    internal static string? LocalKey(string root)
    {
        try
        {
            var scope = WindowsIdentity.GetCurrent().User?.Value + "@" + Environment.MachineName;
            var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(scope)))[..20];
            var path = Path.Combine(root, "appdata", "device", $"work-trust-{id}.bin");
            VerifiedDownloadClient.PlainPath(path);
            byte[] key;
            if (File.Exists(path))
            {
                if (new FileInfo(path).Length > 16384) return null;
                key = ProtectedData.Unprotect(File.ReadAllBytes(path), "Cloudig.WorkTrust.v1"u8.ToArray(), DataProtectionScope.CurrentUser);
            }
            else
            {
                key = RandomNumberGenerator.GetBytes(32);
                var bytes = ProtectedData.Protect(key, "Cloudig.WorkTrust.v1"u8.ToArray(), DataProtectionScope.CurrentUser);
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                VerifiedDownloadClient.PlainPath(path);
                using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                stream.Write(bytes);
                stream.Flush(true);
            }
            try { return key.Length == 32 ? Convert.ToHexString(key) : null; }
            finally { CryptographicOperations.ZeroMemory(key); }
        }
        catch (Exception error) when (error is IOException or CryptographicException or UnauthorizedAccessException)
        { return null; }
    }
}
