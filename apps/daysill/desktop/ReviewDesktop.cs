using System;
using System.IO;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Daysill · 晓暮")]
[assembly: AssemblyProduct("Daysill")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

namespace ReviewDesktop {
    static class Program {
        [STAThread]
        static void Main(string[] args) {
            if(args.Length==1&&(args[0]=="--seal-key"||args[0]=="--open-key")){
                KeyStorage.Transform(args[0]=="--seal-key");
                return;
            }
            bool silent = Array.IndexOf(args, "--silent") >= 0, first;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
                var root=new DataRoot();
                var instance=@"Global\Daysill."+root.Id;
                using (var wake = new EventWaitHandle(false,EventResetMode.AutoReset,instance+".Wake"))
                using (var guard = new Mutex(true,instance,out first)) {
                    if(!first) { if(!silent)wake.Set(); return; }
                    try {
                        try {
                            CoreWebView2Environment.GetAvailableBrowserVersionString();
                        } catch(WebView2RuntimeNotFoundException) {
                            if(!silent&&MessageBox.Show("Daysill 需要 Microsoft Edge WebView2 运行时。\n打开微软官方下载页吗？",
                                "Daysill",MessageBoxButtons.YesNo,MessageBoxIcon.Information)==DialogResult.Yes)
                                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(
                                    "https://developer.microsoft.com/microsoft-edge/webview2/#download-section"){UseShellExecute=true});
                            return;
                        }
                        using(var form = new ReviewForm(wake,silent,root)) {
                            form.Start();
                            Application.Run();
                        }
                    } finally { guard.ReleaseMutex(); }
                }
            } catch(Exception ex) {
                MessageBox.Show("启动失败，请确认数据目录可用。\n"+ex.Message,"Daysill",MessageBoxButtons.OK,MessageBoxIcon.Error);
            }
        }
    }

    sealed partial class ReviewForm : Form {
        [DllImport("user32.dll",SetLastError=true)] static extern bool RegisterHotKey(IntPtr window,int id,uint mods,uint key);
        [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr window,int id);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window,int command);
        const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
        readonly string RunName;
        readonly string startup="\""+Application.ExecutablePath+"\" --silent";
        readonly DesktopSession session;
        readonly ReleaseUpdates updates;
        TaskCompletionSource<string> flushed;
        int visibilityGeneration;
        readonly EventWaitHandle wake;
        readonly NotifyIcon tray=new NotifyIcon();
        readonly Icon morningIcon=ThemeIcon("Morning"),eveningIcon=ThemeIcon("Evening");
        bool clockEvening;
        static Icon ThemeIcon(string theme) {
            using(var stream=typeof(ReviewForm).Assembly.GetManifestResourceStream("Daysill."+theme+".ico"))
                return new Icon(stream,SystemInformation.IconSize);
        }
        readonly TrayMenu menu;
        readonly ToolStripMenuItem auto=new ToolStripMenuItem("登录时静默启动"){Name="startup"};
        readonly ToolStripMenuItem show=new ToolStripMenuItem("打开晓暮"){Name="open"};
        readonly Label status=new Label {Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleCenter,Text="正在连接本机工作回顾…"};
        readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer { Interval=400 };
        bool wantShow,exiting,starting,registered,closing,failed,ready,connected;
        int ticks;
        string address,profile,hotkey;
        WebView2 web;

        public ReviewForm(EventWaitHandle wakeEvent,bool silent,DataRoot root) {
            wake=wakeEvent;
            wantShow=!silent;
            RunName="Daysill-"+root.Id;
            profile=Path.Combine(root.DirectoryPath,"webview");
            session=new DesktopSession(root);
            session.TrayChanged+=delegate(string tip){
                if(!closing&&!exiting&&!failed&&!IsDisposed)tray.Text=tip;
            };
            Text="Daysill · 晓暮";
            Name="Daysill";
            BackColor=Color.FromArgb(242,239,252);
            Font=new Font("Microsoft YaHei UI",10F);
            StartPosition=FormStartPosition.CenterScreen;
            AutoScaleMode=AutoScaleMode.None;
            var screen=Screen.FromPoint(Cursor.Position).WorkingArea;
            float scale;
            using(var graphics=CreateGraphics())scale=graphics.DpiX / 96f;
            PrepareFrame(scale);
            clockEvening=eveningSky;
            Icon=eveningSky?eveningIcon:morningIcon;
            MinimumSize=new Size((int)(365*scale), (int)(455*scale));
            ClientSize=new Size(Math.Min((int)(560*scale),screen.Width-32),Math.Min((int)(718*scale),screen.Height-(int)(64*scale)));
            CenterToScreen();
            Controls.Add(status);
            menu=new TrayMenu(scale);
            menu.Closed+=delegate(object sender,ToolStripDropDownClosedEventArgs e){
                if(e.CloseReason==ToolStripDropDownCloseReason.Keyboard&&Visible&&ContainsFocus&&web!=null)
                    web.Focus();
            };
            show.Click+=delegate{if(show.Name=="hide")Conceal();else Reveal();};
            menu.Items.Add(show);
            auto.Click+=delegate{ToggleStartup();};
            menu.Items.Add(auto);
            var reconnect=menu.Items.Add("重新连接后台",null,delegate{Connect(true);});
            reconnect.Name="reconnect";
            menu.Opening+=delegate(object sender,System.ComponentModel.CancelEventArgs e){
                if(exiting||closing||!Enabled){e.Cancel=true;return;}
                bool hide=Visible&&WindowState!=FormWindowState.Minimized;
                show.Name=hide?"hide":"open";
                show.Text=hide?"隐藏晓暮":"打开晓暮";
                reconnect.Enabled=!starting;
                try{auto.Checked=IsStartup();auto.Enabled=true;}
                catch{auto.Enabled=false;}
                menu.Prepare(eveningSky);
            };
            updates=new ReleaseUpdates(root,menu,tray);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出晓暮",null,delegate{Quit();}).Name="quit";
            tray.Icon=Icon;
            tray.ContextMenuStrip=menu;
            tray.MouseClick+=delegate(object sender,MouseEventArgs e){
                if(e.Button!=MouseButtons.Left||!Enabled)return;
                if(Visible&&WindowState!=FormWindowState.Minimized)Conceal();
                else Reveal();
            };
            tray.Text="Daysill · 正在启动";
            timer.Tick+=delegate {
                if(closing||exiting)return;
                if(wake.WaitOne(0))Reveal();
                if(++ticks>=75) {
                    ticks=0;
                    // A hidden window releases its WebView. Only a period boundary
                    // should replace a manual choice while the tray stays alive.
                    int hour=DateTime.Now.Hour;
                    bool night=hour<6||hour>=18;
                    if(night!=clockEvening){
                        clockEvening=night;
                        if(!Visible||!connected)SetSky(night);
                    }
                    if(ready&&!starting&&!Alive()) Connect(false);
                    if(ready)updates.CheckIfDue();
                }
            };
        }
        public void Start() {
            var handle=Handle;
            foreach(uint mods in new uint[]{0x4003,0x4007}){
                if(RegisterHotKey(handle,1,mods,(uint)Keys.W)){
                    hotkey=mods==0x4003?"Ctrl + Alt + W":"Ctrl + Alt + Shift + W";
                    registered=true;break;
                }
            }
            show.ShortcutKeyDisplayString=registered?hotkey:"快捷键已占用";
            menu.Prepare(eveningSky);
            tray.Visible=true;
            SystemEvents.PowerModeChanged+=PowerChanged;
            timer.Start();
            if(!registered || hotkey.Contains("Shift"))Notify(registered?"常用快捷键已被占用，改用 "+hotkey:"快捷键已占用，请单击托盘图标。");
            // Explorer needs a pumping UI thread for its initial window icon request.
            BeginInvoke(new Action(delegate{
                if(wantShow)ShowFront();
                Connect(false);
            }));
        }
        void PowerChanged(object sender, PowerModeChangedEventArgs e){
            if(e.Mode!=PowerModes.Resume||exiting||!IsHandleCreated)return;
            try{BeginInvoke(new Action(delegate {
                if(!exiting&&!closing&&!starting&&ready&&session.Alive)session.Resume();
            }));}catch(InvalidOperationException){}
        }
        bool IsStartup() {
            using(var key=Registry.CurrentUser.OpenSubKey(RunKey))
                return key!=null&&String.Equals(key.GetValue(RunName) as string,startup,StringComparison.OrdinalIgnoreCase);
        }
        void ToggleStartup() {
            try {
                bool wasOn=IsStartup();
                using(var key=Registry.CurrentUser.CreateSubKey(RunKey)) {
                    if(wasOn) key.DeleteValue(RunName,false);
                    else key.SetValue(RunName,startup,RegistryValueKind.String);
                }
                auto.Checked=IsStartup();
                Notify(auto.Checked?"已启用下次登录时静默启动。":"已关闭登录启动。");
            } catch(Exception) { Notify("未能修改此用户的登录启动设置。"); }
        }
        void Notify(string message) {
            tray.ShowBalloonTip(3500,"Daysill · 晓暮",message,ToolTipIcon.Info);
        }
        bool Alive() { return session.Alive; }
        void ShowFront() {
            if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
            if(!Visible)Show();
            // 父进程指定的 SW_HIDE 可能覆盖第一次 Show；以实际窗口状态为准。
            if(!IsWindowVisible(Handle))ShowWindow(Handle,5);
            Activate(); SetForegroundWindow(Handle);
        }
        void Reveal() {
            if(closing||exiting)return;
            visibilityGeneration++;
            wantShow=true;
            ShowFront();
            if(!starting&&(failed||!Alive()||web==null))Connect(false);
            else if(web!=null)web.Focus();
        }
        async void Conceal(){
            if(closing||exiting||!wantShow)return;
            wantShow=false;
            int generation=++visibilityGeneration;
            var saved=FlushEdits(true);
            Hide();
            try {
                if(!await saved)return; // An unsaved modal or inline edit still needs the document.
                await Task.Delay(60000);
                if(generation!=visibilityGeneration||wantShow||Visible||closing||exiting||starting||web==null)return;
                var old=web;
                web=null;connected=false;
                status.Text="正在打开 Daysill…";
                status.Visible=true;
                Controls.Remove(old);
                old.Dispose();
            }catch(Exception){
                if(!exiting&&generation==visibilityGeneration)Notify("未能确认草稿已保存，已保留窗口。");
            }
        }
        protected override void WndProc(ref Message m) {
            if(m.Msg==0x0312 && m.WParam.ToInt32()==1){
                if(!Enabled)return;
                if(Visible&&WindowState!=FormWindowState.Minimized&&GetForegroundWindow()==Handle)Conceal();
                else Reveal();
                return;
            }
            if(HandleFrame(ref m))return;
            base.WndProc(ref m);
        }
        protected override void OnFormClosing(FormClosingEventArgs e) {
            if(!exiting&&e.CloseReason==CloseReason.UserClosing){
                e.Cancel=true;Conceal();return;
            }
            base.OnFormClosing(e);
        }
        protected override void OnFormClosed(FormClosedEventArgs e){
            exiting=true;Application.ExitThread();base.OnFormClosed(e);
        }
        async Task<bool> FlushEdits(bool hiding=false) {
            if(web==null||!connected)return true;
            if(web.CoreWebView2==null||!session.Alive||!ready)throw new InvalidOperationException("后台不可用，未能暂存草稿。");
            if(flushed!=null){
                var pending=flushed.Task;
                if(await Task.WhenAny(pending,Task.Delay(5000))!=pending)throw new TimeoutException("暂存草稿超时。");
                string outcome=await pending;
                if(outcome=="save-failed")throw new InvalidOperationException("草稿未能暂存。");
                return outcome=="flushed";
            }
            flushed=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            try {
                web.CoreWebView2.PostWebMessageAsString(hiding?"flush-hidden":"flush");
                if(await Task.WhenAny(flushed.Task,Task.Delay(5000))!=flushed.Task||await flushed.Task=="save-failed")
                    throw new InvalidOperationException("草稿未能确认暂存，请先保存或重试。");
                return await flushed.Task=="flushed";
            } finally { flushed=null; }
        }
        async void Connect(bool force) {
            if(starting||closing||exiting)return;
            starting=true;failed=false;
            try{
                bool restarting=!session.Alive;
                if(restarting&&web!=null){
                    connected=false;web.Dispose();web=null;
                }
                await session.StartAsync();
                if(exiting)return;
                address=session.Address;
                if(!Alive())throw new InvalidOperationException("后台服务未就绪。");
                ready=true;
                if(wantShow && web==null) {
                    var env=await CoreWebView2Environment.CreateAsync(null,profile);
                    if(exiting||!wantShow)return;
                    web=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=BackColor,AllowExternalDrop=false};
                    Controls.Add(web);
                    await web.EnsureCoreWebView2Async(env);
                    if(exiting)return;
                    var core=web.CoreWebView2;
                    core.Settings.AreHostObjectsAllowed=false;
                    // Only the active top-level document on this child server may receive the token.
                    core.Settings.IsWebMessageEnabled=true;
                    core.WebMessageReceived+=(s,e)=>{
                        if(exiting||web==null||web.CoreWebView2!=core||e.Source!=address||
                           core.Source!=address||!session.Alive||session.Address!=address)return;
                        var message=e.WebMessageAsJson;
                        if(connected&&(message=="\"sky-morning\""||message=="\"sky-evening\"")){
                            SetSky(message=="\"sky-evening\"");
                            return;
                        }
                        if(message=="\"daysill-ready\""&&!closing){
                            core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(
                                new {type="daysill-start", token=session.Token, skyFrame}));
                            connected=true;
                            return;
                        }
                        if(message=="\"flushed\""||message=="\"save-failed\""||message=="\"keep-view\""){
                            if(flushed!=null)flushed.TrySetResult(message.Trim('"'));
                            return;
                        }
                        if(message=="\"hide-window\""&&Visible&&Enabled&&!closing){
                            BeginInvoke(new Action(Conceal));
                            return;
                        }
                        if(message=="\"choose-project\""&&Visible&&!closing) {
                            BeginInvoke(new Action(delegate{
                                string selected=null;
                                bool unavailable=false;
                                try {
                                    selected=FolderPicker.Choose(this);
                                } catch(InvalidOperationException){unavailable=true;}
                                  catch(COMException){unavailable=true;}
                                  catch(System.ComponentModel.Win32Exception){unavailable=true;}
                                if(!exiting&&web!=null&&web.CoreWebView2==core&&core.Source==address&&session.Alive)
                                    core.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {type="daysill-folder",path=selected,unavailable}));
                            }));
                            return;
                        }
                        if(message!="\"review-menu\""||!Visible||closing)return;
                        BeginInvoke(new Action(delegate{
                            if(exiting||!Visible||menu.Visible)return;
                            // WebView2 owns a separate child HWND. Hand keyboard
                            // focus back to WinForms before entering menu mode.
                            ActiveControl=null;
                            Focus();
                            menu.Show(this,new Point(Math.Max(0,(ClientSize.Width-menu.Width)/2),
                                Math.Max(Padding.Top,(ClientSize.Height+Padding.Top-menu.Height)/2)));
                            if(menu.Visible)show.Select();
                        }));
                    };
                    core.Settings.AreDefaultContextMenusEnabled=false;
                    core.Settings.AreDevToolsEnabled=false;
                    core.Settings.IsStatusBarEnabled=false;
                    core.Settings.IsPasswordAutosaveEnabled=false;
                    core.Settings.IsGeneralAutofillEnabled=false;
                    core.Settings.IsZoomControlEnabled=false;
                    core.Settings.IsBuiltInErrorPageEnabled=false;
                    core.Settings.IsSwipeNavigationEnabled=false;
                    core.NavigationStarting+=(s,e)=> {
                        if(e.Uri!=address||!session.Alive||session.Address!=address)e.Cancel=true;
                        else connected=false;
                    };
                    core.NewWindowRequested+=(s,e)=>e.Handled=true;
                    core.PermissionRequested+=(s,e)=>e.State=CoreWebView2PermissionState.Deny;
                    core.DownloadStarting+=(s,e)=>e.Cancel=true;
                    core.NavigationCompleted+=(s,e)=>{
                        if(exiting||closing||web==null||web.CoreWebView2!=core)return;
                        if(!e.IsSuccess){Failure("连接中断，请从托盘重新连接。");return;}
                        status.Visible=false;web.BringToFront();
                        if(Visible)web.Focus();
                    };
                    core.ProcessFailed+=(s,e)=>{
                        if(web==null||web.CoreWebView2!=core)return;
                        if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                           e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)
                            Failure("窗口进程已停止，请从托盘重新连接。");
                    };
                    core.Navigate(address);
                }else if(web!=null&&force){
                    try{await FlushEdits();}catch(Exception err){Notify(err.Message);return;}
                    web.Reload();
                }
                tray.Text=session.TrayText??"晓暮 Daysill · 正在读取进展";
            }catch(Exception ex){
                Failure(ex is InvalidOperationException||ex is TimeoutException?ex.Message:"窗口启动失败，请检查 WebView2 运行时。");
            }finally{starting=false;}
        }
        void Failure(string message) {
            if(exiting)return;
            failed=true; ready=false; connected=false;
            status.Text=message;status.Visible=true;status.BringToFront();
            tray.Text="Daysill · 连接异常";
            if(web!=null){var previous=web;web=null;BeginInvoke(new Action(()=>previous.Dispose()));}
            if(!Visible)Notify(message);
        }
        async void Quit() {
            if(closing||exiting)return;
            if(starting){Notify("正在连接本机服务，请稍后退出。");return;}
            closing=true;
            try{
                await FlushEdits();
                await session.StopAsync();
                exiting=true;
                tray.Visible=false;
                Close();
            }catch(Exception ex){closing=false;Notify(ex.Message);}
        }
        protected override void Dispose(bool disposing) {
            if(disposing){
                if(registered&&IsHandleCreated){UnregisterHotKey(Handle,1);registered=false;}
                SystemEvents.PowerModeChanged-=PowerChanged;
                timer.Dispose();tray.Dispose();menu.Dispose();frameTips.Dispose();
                Icon=null;
                morningIcon.Dispose();eveningIcon.Dispose();
                session.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
