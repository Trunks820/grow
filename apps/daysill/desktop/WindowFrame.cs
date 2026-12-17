using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace ReviewDesktop {
    sealed partial class ReviewForm {
        const int WM_NCCALCSIZE=0x83, WM_NCHITTEST=0x84, WM_NCMOUSEMOVE=0xa0, WM_NCMOUSELEAVE=0x2a2;
        const int WM_NCLBUTTONDOWN=0xa1, WM_LBUTTONUP=0x202, WM_CAPTURECHANGED=0x215;
        const int HTCAPTION=2, HTMAXBUTTON=9, HTTOP=12, HTTOPLEFT=13, HTTOPRIGHT=14;
        [StructLayout(LayoutKind.Sequential)]
        struct Margins { public int Left,Right,Top,Bottom; }
        [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd,ref Margins margins);
        [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int width,int height,uint flags);

        bool skyFrame,eveningSky,pressingMax,restoring;
        float frameScale;
        FrameButton maximize;
        readonly ToolTip frameTips=new ToolTip();
        void PrepareFrame(float scale){
            frameScale=scale;
            eveningSky=DateTime.Now.Hour>=18 || DateTime.Now.Hour<6;
            if(SystemInformation.HighContrast)return;
            var margins=new Margins{Top=1};
            if(DwmExtendFrameIntoClientArea(Handle,ref margins)!=0)return;
            skyFrame=true;
            Padding=new Padding(0,(int)Math.Round(38*scale),0,0);
            ResizeRedraw=true;
            DoubleBuffered=true;
            // SWP_FRAMECHANGED, keeping the existing position, size, activation and Z order.
            SetWindowPos(Handle,IntPtr.Zero,0,0,0,0,0x37);
            AddFrameButton(3,"最小化",delegate{WindowState=FormWindowState.Minimized;});
            maximize=AddFrameButton(2,"最大化",delegate{
                WindowState=IsZoomed(Handle)?FormWindowState.Normal:FormWindowState.Maximized;
            });
            AddFrameButton(1,"关闭到托盘",Conceal);
        }
        FrameButton AddFrameButton(int slot,string label,Action click){
            int width=(int)Math.Round(44*frameScale);
            int edge=(int)Math.Ceiling(4*frameScale);
            var button=new FrameButton(slot){
                AccessibleName=label, AccessibleRole=AccessibleRole.PushButton, TabStop=false,
                Bounds=new Rectangle(ClientSize.Width-slot*width,edge,width,Padding.Top-edge),
                Anchor=AnchorStyles.Top|AnchorStyles.Right
            };
            button.Click+=delegate{click();};
            frameTips.SetToolTip(button,label);
            Controls.Add(button);
            return button;
        }
        protected override void OnResize(EventArgs e){
            base.OnResize(e);
            if(skyFrame&&WindowState!=FormWindowState.Normal)restoring=true;
            if(maximize==null||WindowState==FormWindowState.Minimized)return;
            var label=WindowState==FormWindowState.Maximized?"还原":"最大化";
            if(label!=maximize.AccessibleName){
                // A maximized window has no resize strip above the buttons.
                int top=WindowState==FormWindowState.Maximized?0:(int)Math.Ceiling(4*frameScale);
                foreach(Control control in Controls)if(control is FrameButton)
                    control.SetBounds(control.Left,top,control.Width,Padding.Top-top);
                maximize.AccessibleName=label;
                frameTips.SetToolTip(maximize,label);
                maximize.Invalidate();
            }
        }
        protected override void SetBoundsCore(int x,int y,int width,int height,BoundsSpecified specified){
            if(restoring&&WindowState==FormWindowState.Normal){
                // Windows restored the outer bounds. WinForms then adds the old caption
                // to the cached client size. Keep the native height on that second pass.
                restoring=false;
                if(width==Width&&height>Height&&height==SizeFromClientSize(ClientSize).Height)height=Height;
            }
            base.SetBoundsCore(x,y,width,height,specified);
        }
        sealed class FrameButton : Button {
            readonly int slot;
            bool hot;
            public FrameButton(int position){
                slot=position;
                FlatStyle=FlatStyle.Flat;
                FlatAppearance.BorderSize=0;
            }
            public void Hovered(bool value){
                if(hot==value)return;
                hot=value;
                Invalidate();
            }
            protected override void OnMouseEnter(EventArgs e){base.OnMouseEnter(e);Hovered(true);}
            protected override void OnMouseLeave(EventArgs e){base.OnMouseLeave(e);Hovered(false);}
            protected override void WndProc(ref Message m){
                // Pass pointer input to the frame for the native maximize/snap interaction.
                if(slot==2&&m.Msg==WM_NCHITTEST){m.Result=(IntPtr)(-1);return;}
                base.WndProc(ref m);
            }
            protected override void OnPaint(PaintEventArgs e){
                var g=e.Graphics;
                var form=(ReviewForm)Parent;
                form.PaintSky(g,Left);
                g.TranslateTransform(Width/2f,Height/2f);
                g.ScaleTransform(form.frameScale,form.frameScale);
                g.SmoothingMode=SmoothingMode.AntiAlias;
                if(hot){
                    using(var fill=new SolidBrush(slot==1?Color.FromArgb(213,56,73):Color.FromArgb(28,45,65,110)))
                        g.FillEllipse(fill,-14,-14,28,28);
                }
                var color=hot&&slot==1?Color.White:Color.FromArgb(53,69,100);
                using(var pen=new Pen(color,1.35f)){
                    pen.LineJoin=LineJoin.Round;
                    if(slot==1){
                        g.DrawLine(pen,-5,-5,5,5);g.DrawLine(pen,-5,5,5,-5);
                    }else if(slot==3)g.DrawLine(pen,-6,0,6,0);
                    else if(form.WindowState==FormWindowState.Maximized){
                        g.DrawRectangle(pen,-6,-3,9,9);
                        g.DrawLines(pen,new Point[]{new Point(-3,-4),new Point(-3,-6),new Point(6,-6),new Point(6,3),new Point(4,3)});
                    }else g.DrawRectangle(pen,-5,-5,10,10);
                }
            }
        }
        void SetSky(bool evening){
            if(eveningSky==evening)return;
            eveningSky=evening;
            Icon=evening?eveningIcon:morningIcon;
            tray.Icon=Icon;
            Invalidate(new Rectangle(0,0,ClientSize.Width,Padding.Top),true);
        }
        bool HandleFrame(ref Message m){
            if(!skyFrame)return false;
            if(m.Msg==WM_NCCALCSIZE && m.WParam!=IntPtr.Zero){
                // Retain Windows' invisible resize borders and maximized work area.
                // The first RECT contains the proposed window bounds on entry.
                int left=Marshal.ReadInt32(m.LParam), top=Marshal.ReadInt32(m.LParam,4);
                base.WndProc(ref m);
                int inset=IsZoomed(m.HWnd)?Marshal.ReadInt32(m.LParam)-left:0;
                Marshal.WriteInt32(m.LParam,4,top+inset);
                m.Result=IntPtr.Zero;
                return true;
            }
            if(maximize!=null&&(m.Msg==WM_NCMOUSEMOVE||m.Msg==WM_NCMOUSELEAVE))
                maximize.Hovered(m.Msg==WM_NCMOUSEMOVE&&m.WParam==(IntPtr)HTMAXBUTTON);
            if(m.Msg==WM_NCLBUTTONDOWN&&m.WParam==(IntPtr)HTMAXBUTTON&&maximize!=null){
                Capture=true;
                pressingMax=Capture;
                return true;
            }
            if(m.Msg==WM_CAPTURECHANGED)pressingMax=false;
            if(m.Msg==WM_LBUTTONUP&&pressingMax){
                pressingMax=false;
                Capture=false;
                maximize.Hovered(false);
                if(maximize.Bounds.Contains(new Point(unchecked((int)m.LParam.ToInt64()))))maximize.PerformClick();
                return true;
            }
            if(m.Msg==WM_NCHITTEST){
                var pt=PointToClient(new Point(unchecked((int)m.LParam.ToInt64())));
                if(pt.Y>=0 && pt.Y<Padding.Top){
                    int edge=(int)Math.Ceiling(frameScale*5);
                    if(pt.Y<edge&&!IsZoomed(m.HWnd)){
                        m.Result=(IntPtr)(pt.X<edge?HTTOPLEFT:pt.X>=ClientSize.Width-edge?HTTOPRIGHT:HTTOP);
                        return true;
                    }
                    if(pt.X<0||pt.X>=ClientSize.Width)return false;
                    if(maximize!=null&&maximize.Bounds.Contains(pt)){m.Result=(IntPtr)HTMAXBUTTON;return true;}
                    m.Result=(IntPtr)HTCAPTION;
                    return true;
                }
            }
            return false;
        }
        Color SkyStart {get{return eveningSky?Color.FromArgb(251,248,255):Color.FromArgb(247,251,255);}}
        void PaintSky(Graphics g,int offset){
            if(ClientSize.Width<=0)return;
            var area=new Rectangle(-offset,0,ClientSize.Width,Padding.Top);
            var right=eveningSky?Color.FromArgb(224,216,251):Color.FromArgb(216,232,255);
            using(var fill=new LinearGradientBrush(area,SkyStart,right,0f))g.FillRectangle(fill,area);
        }
        protected override void OnPaint(PaintEventArgs e){
            base.OnPaint(e);
            if(!skyFrame||ClientSize.Width<=0)return;
            var g=e.Graphics;
            PaintSky(g,0);
            var state=g.Save();
            g.ScaleTransform(frameScale,frameScale);
            g.TranslateTransform(ClientSize.Width/frameScale<500?15:22,7);
            g.SmoothingMode=SmoothingMode.AntiAlias;
            var ink=eveningSky?Color.FromArgb(96,69,154):Color.FromArgb(49,91,153);
            using(var line=new Pen(ink,1.75f)){
                line.StartCap=line.EndCap=LineCap.Round;line.LineJoin=LineJoin.Round;
                g.DrawLines(line,new PointF[]{new PointF(1,17),new PointF(7,10),new PointF(12,16),new PointF(16,12),new PointF(21,17)});
                g.DrawLine(line,5,20,17,20);
            }
            using(var light=new SolidBrush(eveningSky?Color.FromArgb(143,111,211):Color.FromArgb(240,157,54))){
                g.FillEllipse(light,12,3,7,7);
                if(eveningSky)using(var sky=new SolidBrush(SkyStart))g.FillEllipse(sky,14,1,7,7);
            }
            g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            using(var face=new Font("Segoe UI Semibold",15f,GraphicsUnit.Pixel))
            using(var brush=new SolidBrush(ink))g.DrawString("Daysill",face,brush,26,1);
            g.Restore(state);
        }
    }
}
