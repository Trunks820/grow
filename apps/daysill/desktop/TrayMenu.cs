using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace ReviewDesktop {
    // Keep WinForms' focus handling, keyboard navigation and menu accessibility.
    internal sealed class TrayMenu : ContextMenuStrip {
        readonly TrayRenderer art;
        readonly string version = "v" + typeof(Program).Assembly.GetName().Version.ToString(3);
        readonly Font face;
        readonly bool custom;
        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

        internal TrayMenu(float scale) {
            AccessibleName = "晓暮桌面菜单";
            AccessibleRole = AccessibleRole.MenuPopup;
            ShowItemToolTips = false;
            DropShadowEnabled = true;
            face = new Font("Microsoft YaHei UI", 10f);
            Font = face;
            art = new TrayRenderer(scale, version);
            Items.Add(new ToolStripMenuItem("晓暮 Daysill    " + version){ Name="brand", Enabled=false });
            custom = !SystemInformation.HighContrast;
            if (custom) {
                Renderer = art;
                ShowImageMargin = false;
                ShowCheckMargin = false;
            }
        }

        internal void Prepare(bool evening) {
            if (!custom) return;
            art.Evening = evening;
            int width=art.Px(276);
            foreach (ToolStripItem item in Items) {
                var action=item as ToolStripMenuItem;
                if (action==null || action.Name=="brand") continue;
                int text=TextRenderer.MeasureText(action.Text, Font).Width;
                int hint=String.IsNullOrEmpty(action.ShortcutKeyDisplayString)?0:
                    TextRenderer.MeasureText(action.ShortcutKeyDisplayString, Font).Width;
                width=Math.Max(width, text+hint+art.Px(86));
            }
            SuspendLayout();
            AutoSize=false;
            int pad=art.Px(7);
            Padding=new Padding(pad);
            int height=2*pad;
            foreach (ToolStripItem item in Items) {
                item.AutoSize=false;
                item.Padding=Padding.Empty;
                item.Margin=Padding.Empty;
                int row=art.Px(item.Name=="brand"?46:item is ToolStripSeparator?11:38);
                // ToolStripDropDownMenu always anchors rows at its left edge.
                // The renderer insets the highlight on both sides.
                item.Size=new Size(width,row);
                height+=row;
            }
            Size=new Size(width,height);
            ResumeLayout(true);
            Invalidate();
        }

        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            if(!custom)return;
            int corners=2; // DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND
            if(DwmSetWindowAttribute(Handle,33,ref corners,sizeof(int))!=0) ClipCorners();
        }
        void ClipCorners() {
            if(Width<art.Px(24)||Height<art.Px(24))return;
            using(var path=TrayRenderer.Round(0,0,Width,Height,art.Px(11))) Region=new Region(path);
        }
        protected override void OnSizeChanged(EventArgs e) {
            base.OnSizeChanged(e);
            if(custom&&Region!=null)ClipCorners();
        }
        protected override void Dispose(bool disposing) {
            base.Dispose(disposing);
            if(disposing)face.Dispose();
        }
    }

    internal sealed class TrayRenderer : ToolStripRenderer {
        readonly float scale;
        readonly string version;
        internal bool Evening;
        Color Accent {get{return Evening?Color.FromArgb(99,60,179):Color.FromArgb(37,100,185);}}
        Color Tint {get{return Evening?Color.FromArgb(240,233,255):Color.FromArgb(229,241,255);}}
        static readonly Color Ink=Color.FromArgb(34,42,63), Muted=Color.FromArgb(92,102,125);
        static readonly Color Line=Color.FromArgb(227,231,240);
        internal TrayRenderer(float dpi,string tag){scale=dpi;version=tag;}
        internal int Px(int value){return (int)Math.Round(scale*value);}

        internal static GraphicsPath Round(float x,float y,float width,float height,float radius) {
            var path=new GraphicsPath();
            float d=radius*2;
            path.AddArc(x,y,d,d,180,90);
            path.AddArc(x+width-d,y,d,d,270,90);
            path.AddArc(x+width-d,y+height-d,d,d,0,90);
            path.AddArc(x,y+height-d,d,d,90,90);
            path.CloseFigure();
            return path;
        }
        static void Fill(Graphics g,Color color,float x,float y,float w,float h,float r){
            using(var p=Round(x,y,w,h,r))
            using(var brush=new SolidBrush(color))g.FillPath(brush,p);
        }
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) {
            e.Graphics.Clear(Color.White);
            var area=new Rectangle(0,0,e.ToolStrip.Width,Px(64));
            using(var sky=new LinearGradientBrush(area,Tint,Color.White,90f))
                e.Graphics.FillRectangle(sky,area);
        }
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {
            if(e.ToolStrip.Width<Px(24)||e.ToolStrip.Height<Px(24))return;
            e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;
            using(var edge=Round(.5f,.5f,e.ToolStrip.Width-1,e.ToolStrip.Height-1,Px(10)))
            using(var pen=new Pen(Color.FromArgb(204,211,227)))e.Graphics.DrawPath(pen,edge);
        }
        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
            using(var pen=new Pen(Line))e.Graphics.DrawLine(pen,Px(10),e.Item.Height/2,e.Item.Width-Px(10),e.Item.Height/2);
        }
        // A single pass positions the shortcut, status and glyph independently
        // of the WinForms image gutter. The native item retains its actual text.
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e){}
        protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e){}
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
            var item=(ToolStripMenuItem)e.Item;
            var g=e.Graphics;
            int width=item.Width, height=item.Height;
            bool hot=item.Selected&&item.Enabled;
            bool quit=item.Name=="quit";
            Color active=quit?Color.FromArgb(179,53,67):Accent;
            Color ink=!item.Enabled?Muted:hot?active:Ink;
            var saved=g.Save();
            g.SmoothingMode=SmoothingMode.AntiAlias;
            if(item.Name=="brand"){
                DrawBrand(g,width,height);
                g.Restore(saved);
                return;
            }
            if(hot)Fill(g,quit?Color.FromArgb(255,239,239):Tint,Px(7),Px(1),width-2*Px(7),height-2*Px(1),Px(8));
            g.TranslateTransform(Px(24),height/2f);
            g.ScaleTransform(scale,scale);
            DrawIcon(g,item.Name,item.Enabled?(quit&&!hot?Muted:active):Muted);
            g.Restore(saved);
            var flags=TextFormatFlags.VerticalCenter|TextFormatFlags.NoPrefix|
                TextFormatFlags.NoPadding|TextFormatFlags.SingleLine;
            int right=width-Px(17);
            if(item.Name=="startup"||item.Name=="automatic"){
                g.SmoothingMode=SmoothingMode.AntiAlias;
                int left=right-Px(30),top=(height-Px(17))/2;
                Fill(g,item.Checked?Accent:Color.FromArgb(183,192,209),left,top,Px(30),Px(17),Px(8));
                g.FillEllipse(Brushes.White,left+Px(item.Checked?15:2),top+Px(2),Px(13),Px(13));
                right=left-Px(8);
            }else if(!String.IsNullOrEmpty(item.ShortcutKeyDisplayString)){
                string shortcut=item.ShortcutKeyDisplayString;
                using(var font=new Font("Segoe UI",9f)){
                    int w=TextRenderer.MeasureText(g,shortcut,font,Size.Empty,flags).Width;
                    TextRenderer.DrawText(g,shortcut,font,new Rectangle(right-w,0,w,height),hot?Accent:Muted,flags);
                    right-=w+Px(12);
                }
            }
            TextRenderer.DrawText(g,item.Text,item.Font,new Rectangle(Px(44),0,right-Px(44),height),
                ink,flags|TextFormatFlags.EndEllipsis);
        }
        void DrawBrand(Graphics g,int width,int height) {
            var state=g.Save();
            g.TranslateTransform(Px(24),height/2f);
            g.ScaleTransform(scale,scale);
            using(var light=new SolidBrush(Evening?Color.FromArgb(147,100,225):Color.FromArgb(244,152,46))){
                g.FillEllipse(light,1,-10,8,8);
                if(Evening)using(var cut=new SolidBrush(Color.FromArgb(247,243,255)))g.FillEllipse(cut,4,-12,7,7);
            }
            using(var pen=new Pen(Accent,1.9f){LineJoin=LineJoin.Round,StartCap=LineCap.Round,EndCap=LineCap.Round}){
                g.DrawLines(pen,new Point[]{new Point(-10,5),new Point(-4,-3),new Point(1,3),new Point(5,0),new Point(10,5)});
                g.DrawLine(pen,-6,9,6,9);
            }
            g.Restore(state);
            var flags=TextFormatFlags.NoPadding|TextFormatFlags.SingleLine|TextFormatFlags.VerticalCenter;
            using(var name=new Font("Microsoft YaHei UI",11f,FontStyle.Bold))
            using(var english=new Font("Segoe UI Semibold",10f))
            using(var number=new Font("Segoe UI Semibold",9f)){
                TextRenderer.DrawText(g,"晓暮",name,new Rectangle(Px(44),0,Px(40),height),Ink,flags);
                TextRenderer.DrawText(g,"Daysill",english,new Rectangle(Px(83),0,Px(81),height),Accent,flags);
                int w=TextRenderer.MeasureText(g,version,number,Size.Empty,flags).Width+Px(18);
                int x=width-Px(16)-w;
                Fill(g,Color.FromArgb(200,255,255,255),x,(height-Px(22))/2,w,Px(22),Px(10));
                TextRenderer.DrawText(g,version,number,new Rectangle(x,0,w,height),Muted,flags|TextFormatFlags.HorizontalCenter);
            }
        }
        static void DrawIcon(Graphics g,string name,Color color) {
            using(var p=new Pen(color,1.55f){StartCap=LineCap.Round,EndCap=LineCap.Round,LineJoin=LineJoin.Round}){
                switch(name){
                    case "hide":
                        g.DrawLine(p,-7,7,7,7);
                        g.DrawLine(p,0,-7,0,2);
                        g.DrawLines(p,new Point[]{new Point(-4,-1),new Point(0,3),new Point(4,-1)});
                        break;
                    case "open":
                        using(var frame=Round(-8,-6,16,13,2))g.DrawPath(p,frame);
                        g.DrawLine(p,-8,-2,8,-2);
                        break;
                    case "startup":
                        g.DrawArc(p,-5,-4,10,10,180,180);
                        g.DrawLine(p,0,-9,0,-7);
                        g.DrawLine(p,-7,-5,-6,-4);g.DrawLine(p,7,-5,6,-4);
                        g.DrawLine(p,-8,2,8,2);g.DrawLine(p,-5,6,5,6);
                        break;
                    case "quit":
                        g.DrawArc(p,-7,-6,14,14,-55,290);
                        g.DrawLine(p,0,-8,0,0);
                        break;
                    case "automatic":
                        g.DrawEllipse(p,-7,-7,14,14);
                        g.DrawLine(p,0,-4,0,0);g.DrawLine(p,0,0,3,2);
                        break;
                    case "update":
                        g.DrawLine(p,-7,6,-7,8);g.DrawLine(p,-7,8,7,8);g.DrawLine(p,7,8,7,6);
                        g.DrawLine(p,0,-7,0,3);g.DrawLine(p,-4,-1,0,3);g.DrawLine(p,0,3,4,-1);
                        break;
                    default:
                        g.DrawArc(p,-7,-7,14,14,-30,148);
                        g.DrawArc(p,-7,-7,14,14,150,148);
                        g.DrawLine(p,6,-7,6,-3);g.DrawLine(p,6,-3,2,-3);
                        g.DrawLine(p,-6,7,-6,3);g.DrawLine(p,-6,3,-2,3);
                        break;
                }
            }
        }
    }
}
