using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

namespace ReviewDesktop {
    // No secret in arguments, environment, browser storage or console diagnostics.
    // Node invokes this path using redirected anonymous pipes, before creating the tray.
    static class KeyStorage {
        internal static void Transform(bool protect) {
            try {
                if(!Console.IsInputRedirected||!Console.IsOutputRedirected)throw new InvalidOperationException();
                var bytes=Convert.FromBase64String(Console.ReadLine());
                if(bytes.Length>8192)throw new InvalidOperationException();
                var entropy=Encoding.UTF8.GetBytes("Daysill/HTTP/v1");
                var result=protect?ProtectedData.Protect(bytes,entropy,DataProtectionScope.CurrentUser):
                    ProtectedData.Unprotect(bytes,entropy,DataProtectionScope.CurrentUser);
                Console.WriteLine(Convert.ToBase64String(result));
            } catch { Environment.ExitCode=1; }
        }
    }
    // Resolve once, before taking the mutex. Junctions, short names and case variants
    // pointing to the same directory must not start two writers.
    internal sealed class DataRoot {
        public readonly string DirectoryPath;
        public readonly string Id;

        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern SafeFileHandle CreateFile(string path, uint access, uint share,
            IntPtr security, uint mode, uint flags, IntPtr template);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint length, uint flags);

        public DataRoot() {
            string root=Environment.GetEnvironmentVariable("DAYSILL_DATA_DIR");
            if(String.IsNullOrWhiteSpace(root)) {
                root=File.Exists(Path.Combine(Application.StartupPath,"portable"))
                    ? Path.Combine(Application.StartupPath,"data")
                    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Daysill");
            }
            root=Path.GetFullPath(Path.Combine(Application.StartupPath,root));
            Directory.CreateDirectory(root);
            const uint OpenExisting=3, BackupSemantics=0x02000000;
            using(var handle=CreateFile(root,0,7,IntPtr.Zero,OpenExisting,BackupSemantics,IntPtr.Zero)) {
                if(handle.IsInvalid)throw new Win32Exception();
                var buffer=new StringBuilder(32768);
                uint size=GetFinalPathNameByHandle(handle,buffer,(uint)buffer.Capacity,0);
                if(size==0||size>=buffer.Capacity)throw new Win32Exception();
                root=buffer.ToString();
            }
            if(root.StartsWith(@"\\?\UNC\",StringComparison.OrdinalIgnoreCase))root=@"\\"+root.Substring(8);
            else if(root.StartsWith(@"\\?\",StringComparison.Ordinal))root=root.Substring(4);
            DirectoryPath=root;
            string canonical=root.TrimEnd('\\','/').ToUpperInvariant();
            using(var sha=SHA256.Create())
                Id=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(canonical))).Replace("-","");
        }
    }

    // Node is a child of this tray process. Only the private stdin pipe carries
    // the fresh token. Losing the pipe also ends the service if the shell exits.
    internal sealed class DesktopSession : IDisposable {
        readonly DataRoot root;
        Process child;
        TaskCompletionSource<string> stopReply;
        public event Action<string> TrayChanged;
        public string TrayText { get; private set; }
        public string Address { get; private set; }
        public string Token { get; private set; }
        public bool Alive { get { return child!=null && !child.HasExited; } }

        public DesktopSession(DataRoot data) { root=data; }

        public async Task StartAsync() {
            if(Alive)return;
            Dispose();
            string home=Path.Combine(Application.StartupPath,"app");
            string node=Path.Combine(Application.StartupPath,"runtime","node.exe");
            if(!File.Exists(node)||!File.Exists(Path.Combine(home,"server.mjs")))
                throw new InvalidOperationException("缺少 Daysill 运行文件，请检查程序目录。");
            byte[] bytes=new byte[32];
            using(var rng=RandomNumberGenerator.Create())rng.GetBytes(bytes);
            Token=BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant();
            var info=new ProcessStartInfo(node,"--disable-warning=ExperimentalWarning server.mjs --desktop"){
                WorkingDirectory=home,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
            };
            info.EnvironmentVariables["DAYSILL_DATA_DIR"]=root.DirectoryPath;
            info.EnvironmentVariables["DAYSILL_TRAY"]="1";
            info.EnvironmentVariables["DAYSILL_VERSION"]=typeof(Program).Assembly.GetName().Version.ToString(3);
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            info.EnvironmentVariables.Remove("NODE_PATH");
            try {
                child=Process.Start(info);
                child.BeginErrorReadLine();
                child.StandardInput.WriteLine(Token);
                child.StandardInput.Flush();
                var line=child.StandardOutput.ReadLineAsync();
                if(await Task.WhenAny(line,Task.Delay(15000))!=line)
                    throw new TimeoutException("本机服务启动超时。");
                int port;
                if(!Int32.TryParse(await line,out port)||port<1||port>65535||!Alive)
                    throw new InvalidOperationException("本机服务启动失败，请检查数据目录和项目设置。");
                Address="http://127.0.0.1:"+port+"/";
                ReadStatus(child);
            } catch { Dispose(); throw; }
        }

        // Keep a single reader for the private pipe after the port handshake.
        // A progress update must never be mistaken for the stop acknowledgement.
        async void ReadStatus(Process source) {
            var json=new JavaScriptSerializer();
            try {
                while(child==source) {
                    var line=await source.StandardOutput.ReadLineAsync();
                    if(child!=source||line==null)break;
                    if(line=="busy"||line=="stopping"){
                        if(stopReply!=null)stopReply.TrySetResult(line);
                        continue;
                    }
                    if(line.Length>512||!line.StartsWith("tray ",StringComparison.Ordinal))continue;
                    string tip;
                    try{tip=json.Deserialize<string>(line.Substring(5));}
                    catch(ArgumentException){continue;}
                    if(String.IsNullOrWhiteSpace(tip)||tip.Length>63||tip.IndexOf('\0')>=0)continue;
                    TrayText=tip;
                    if(TrayChanged!=null)TrayChanged(tip);
                }
            } catch(IOException){} catch(InvalidOperationException){}
            finally {
                if(child==source&&stopReply!=null)stopReply.TrySetResult("closed");
            }
        }

        public void Resume() {
            try { if(Alive)child.StandardInput.WriteLine("resume"); }
            catch(IOException){} catch(InvalidOperationException){}
        }
        public async Task StopAsync() {
            if(!Alive)return;
            stopReply=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            try{
                var reply=stopReply.Task;
                child.StandardInput.WriteLine("stop");
                child.StandardInput.Flush();
                if(await Task.WhenAny(reply,Task.Delay(5000))!=reply)
                    throw new TimeoutException("后台仍在收尾，请稍后重试。");
                if(await reply=="busy")throw new InvalidOperationException("正在整理工作记录，请稍后再退出。");
            }finally{stopReply=null;}
            child.StandardInput.Close();
            if(!await Task.Run(()=>child.WaitForExit(35000)))throw new TimeoutException("等待后台退出超时。");
        }

        public void Dispose() {
            Address=null; Token=null; TrayText=null;
            if(child==null)return;
            try {
                child.StandardInput.Close();
                if(!child.HasExited&&!child.WaitForExit(2000))child.Kill();
            } catch(InvalidOperationException) { }
              catch(IOException) { }
            finally { child.Dispose(); child=null; }
        }
    }
}
