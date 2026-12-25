using System;
using System.Runtime.InteropServices;
using System.Security;
using System.Text;

namespace Cloudig.Release {
    // The interactive entry point and CLI use the same per-user Windows credential.
    // No API for returning plaintext to PowerShell.
    public static class Vault {
        internal const string Target = "Cloudig.Release/EvSign/v1";
        const uint Generic = 1, LocalMachine = 2;
        const int NotFound = 1168;
        [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
        struct Credential {
            public uint Flags, Type;
            public string TargetName, Comment;
            public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
            public uint BlobSize;
            public IntPtr Blob;
            public uint Persist, AttributeCount;
            public IntPtr Attributes;
            public string TargetAlias, UserName;
        }

        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool CredReadW(string target, uint type, uint flags, out IntPtr ptr);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool CredWriteW(ref Credential value, uint flags);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool CredDeleteW(string target, uint type, uint flags);
        [DllImport("advapi32.dll")]
        static extern void CredFree(IntPtr ptr);

        static Exception Error() {
            return new InvalidOperationException("CLOUDIG_VAULT_WIN32_" + Marshal.GetLastWin32Error());
        }
        public static bool Exists() {
            IntPtr p;
            if (CredReadW(Target, Generic, 0, out p)) { CredFree(p); return true; }
            if (Marshal.GetLastWin32Error() == NotFound) return false;
            throw Error();
        }
        public static void Forget() {
            if (!CredDeleteW(Target, Generic, 0) && Marshal.GetLastWin32Error() != NotFound)
                throw Error();
        }
        static void Copy(SecureString s, char[] into, int at) {
            IntPtr p = Marshal.SecureStringToGlobalAllocUnicode(s);
            try { Marshal.Copy(p, into, at, s.Length); }
            finally { Marshal.ZeroFreeGlobalAllocUnicode(p); }
        }
        static void Validate(char[] value) {
            Guid id;
            if (value.Length < 37 || value[36] != '\n' ||
                !Guid.TryParseExact(new string(value, 0, 36), "D", out id) || id == Guid.Empty)
                throw new ArgumentException("CLOUDIG_EV_KEY_FORMAT");
            if (value.Length > 1280 || Array.Exists(value, c => c == '\0' || c == '\r')
                || Array.IndexOf(value, '\n', 37) >= 0)
                throw new ArgumentException("CLOUDIG_EV_PASSWORD_FORMAT");
        }
        public static void Store(SecureString key, SecureString password) {
            if (key.Length != 36) throw new ArgumentException("CLOUDIG_EV_KEY_FORMAT");
            char[] data = new char[37 + password.Length];
            var pin = GCHandle.Alloc(data, GCHandleType.Pinned);
            try {
                Copy(key, data, 0); data[36] = '\n'; Copy(password, data, 37);
                Validate(data);
                Credential entry = new Credential {
                    Type = Generic, TargetName = Target, UserName = "Cloudig Release",
                    Persist = LocalMachine, Blob = pin.AddrOfPinnedObject(),
                    BlobSize = (uint)(data.Length * 2)
                };
                if (!CredWriteW(ref entry, 0)) throw Error();
            } finally { Array.Clear(data, 0, data.Length); pin.Free(); }
        }
        internal static char[] ReadForSigning() {
            IntPtr p;
            if (!CredReadW(Target, Generic, 0, out p)) throw Error();
            try {
                var entry = (Credential)Marshal.PtrToStructure(p, typeof(Credential));
                if (entry.BlobSize < 74 || entry.BlobSize > 2560 || (entry.BlobSize & 1) != 0)
                    throw new InvalidOperationException("CLOUDIG_EV_CREDENTIAL_FORMAT");
                var data = new char[entry.BlobSize / 2];
                try {
                    Marshal.Copy(entry.Blob, data, 0, data.Length);
                    Validate(data);
                    return data;
                } catch { Array.Clear(data,0,data.Length); throw; }
            } finally { CredFree(p); }
        }
    }
}
