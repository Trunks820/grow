using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace ReviewDesktop {
    // Only a repository supplied at build time can receive update checks.
    // Never open a URL returned by the server or download an installer here.
    internal sealed class ReleaseUpdates {
        public sealed class Preferences {
            public bool disabled;
            public string checkedOn, repository, latest;
        }
        readonly string repository=ReleaseInfo.Repository;
        readonly string path;
        readonly NotifyIcon tray;
        readonly ToolStripMenuItem check=new ToolStripMenuItem();
        readonly ToolStripMenuItem automatic=new ToolStripMenuItem("每天自动检查更新");
        readonly Version current=typeof(Program).Assembly.GetName().Version;
        readonly JavaScriptSerializer json=new JavaScriptSerializer();
        Preferences prefs=new Preferences();
        bool busy;
        string today { get { return DateTime.Today.ToString("yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture); } }

        public ReleaseUpdates(DataRoot data,ContextMenuStrip menu,NotifyIcon icon) {
            tray=icon;
            path=Path.Combine(data.DirectoryPath,"runtime","updates.json");
            if(String.IsNullOrEmpty(repository))return;
            check.Name="update";
            automatic.Name="automatic";
            menu.Items.Add(check);
            try {
                if(File.Exists(path))prefs=json.Deserialize<Preferences>(File.ReadAllText(path))??prefs;
            }catch { prefs.disabled=true; }
            if(prefs.repository!=repository){
                prefs.repository=repository;prefs.latest=null;prefs.checkedOn=null;
            }
            automatic.Checked=!prefs.disabled;
            automatic.Click+=delegate{
                prefs.disabled=!prefs.disabled;
                if(!Save()){
                    prefs.disabled=!prefs.disabled;
                    Notice("无法保存更新设置，请检查数据目录。");
                    return;
                }
                automatic.Checked=!prefs.disabled;
                CheckIfDue();
            };
            check.Click+=delegate{if(Newer())Offer();else Check(true);};
            menu.Items.Add(automatic);
            RefreshLabel();
        }
        bool Save(){
            try{
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllText(path,json.Serialize(prefs),new UTF8Encoding(false));
                return true;
            }catch{return false;}
        }
        static Version ParseVersion(string tag){
            Version value;
            if(tag==null||!Regex.IsMatch(tag,@"^v?\d{1,5}\.\d{1,5}\.\d{1,5}$")||
               !Version.TryParse(tag.TrimStart('v'),out value))return null;
            return value;
        }
        bool Newer(){
            var v=ParseVersion(prefs.latest);
            return v!=null&&v>current;
        }
        void RefreshLabel(){
            check.Text=Newer()?"查看新版 "+prefs.latest:"检查更新";
        }
        void Notice(string text){tray.ShowBalloonTip(3500,"Daysill · 晓暮",text,ToolTipIcon.Info);}
        void Offer(){
            if(MessageBox.Show("发现 Daysill "+prefs.latest+"，打开 GitHub 发布页查看吗？\n请自行选择是否下载安装。",
                "Daysill",MessageBoxButtons.YesNo,MessageBoxIcon.Information)!=DialogResult.Yes)return;
            try { Process.Start(new ProcessStartInfo("https://github.com/"+repository+"/releases/latest"){UseShellExecute=true}); }
            catch { Notice("未能打开默认浏览器。"); }
        }
        public void CheckIfDue(){
            if(!String.IsNullOrEmpty(repository)&&!prefs.disabled&&prefs.checkedOn!=today)Check(false);
        }
        string Latest(){
            var req=(HttpWebRequest)WebRequest.Create("https://api.github.com/repos/"+repository+"/releases/latest");
            req.UserAgent="Daysill";
            req.Accept="application/vnd.github+json";
            req.AllowAutoRedirect=false;
            req.Timeout=10000;req.ReadWriteTimeout=10000;
            using(var res=(HttpWebResponse)req.GetResponse())
            using(var reader=new StreamReader(res.GetResponseStream(),Encoding.UTF8)){
                if(res.StatusCode!=HttpStatusCode.OK||res.ContentLength>524288)throw new InvalidDataException();
                var buf=new char[524289];
                var count=reader.ReadBlock(buf,0,buf.Length);
                if(count>=buf.Length)throw new InvalidDataException();
                var item=new JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(new string(buf,0,count));
                var v=ParseVersion(item["tag_name"] as string);
                if(v==null||!false.Equals(item["draft"])||!false.Equals(item["prerelease"]))throw new InvalidDataException();
                return v.ToString(3);
            }
        }
        async void Check(bool manual){
            if(busy||String.IsNullOrEmpty(repository))return;
            busy=true;check.Enabled=false;
            prefs.checkedOn=today;
            Save();
            try{
                string latest=await Task.Run(()=>Latest());
                if(check.IsDisposed||!manual&&prefs.disabled)return;
                bool fresh=prefs.latest!=latest;
                prefs.latest=latest;Save();RefreshLabel();
                if(manual){
                    if(Newer())Offer();else Notice("当前已是最新正式版。");
                }else if(fresh&&Newer())Notice("发现新版 "+latest+"，可从托盘菜单查看。");
            } catch { if(manual&&!check.IsDisposed)Notice("暂时无法检查更新，可稍后重试。"); }
            finally { busy=false;if(!check.IsDisposed)check.Enabled=true; }
        }
    }
}
