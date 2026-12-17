using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace ReviewDesktop {
    internal static class FolderPicker {
        const uint FOS_NOCHANGEDIR=0x8, FOS_PICKFOLDERS=0x20, FOS_FORCEFILESYSTEM=0x40,
                   FOS_PATHMUSTEXIST=0x800, FOS_DONTADDTORECENT=0x02000000;
        const uint SIGDN_FILESYSPATH=0x80058000;
        const int Cancelled=unchecked((int)0x800704C7);

        [ComImport,Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        class FileOpenDialog {}

        // Keep IModalWindow and IFileDialog vtable positions through GetResult.
        [ComImport,Guid("D57C7288-D4AD-4768-BE02-9D969532D960"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFileOpenDialog {
            [PreserveSig] int Show(IntPtr owner);
            void SetFileTypes(uint count,IntPtr types);
            void SetFileTypeIndex(uint index);
            void GetFileTypeIndex(out uint index);
            void Advise(IntPtr events,out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint options);
            void GetOptions(out uint options);
            void SetDefaultFolder(IShellItem folder);
            void SetFolder(IShellItem folder);
            void GetFolder(out IShellItem folder);
            void GetCurrentSelection(out IShellItem item);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)]string name);
            void GetFileName(out IntPtr name);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)]string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)]string label);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)]string label);
            void GetResult(out IShellItem item);
        }

        [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem {
            void BindToHandler(IntPtr context,ref Guid handler,ref Guid iid,out IntPtr result);
            void GetParent(out IShellItem parent);
            void GetDisplayName(uint mode,out IntPtr text);
        }

        static string Modern(IWin32Window owner) {
            var dialog=(IFileOpenDialog)new FileOpenDialog();
            IShellItem result=null;
            IntPtr text=IntPtr.Zero;
            try {
                uint options;
                dialog.GetOptions(out options);
                dialog.SetOptions(options|FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST|FOS_NOCHANGEDIR|FOS_DONTADDTORECENT);
                dialog.SetTitle("选择要纳入 Daysill 的项目目录");
                dialog.SetOkButtonLabel("选择此目录");
                int hr=dialog.Show(owner.Handle);
                if(hr==Cancelled)return null;
                Marshal.ThrowExceptionForHR(hr);
                dialog.GetResult(out result);
                result.GetDisplayName(SIGDN_FILESYSPATH,out text);
                return Marshal.PtrToStringUni(text);
            } finally {
                if(text!=IntPtr.Zero)Marshal.FreeCoTaskMem(text);
                if(result!=null)Marshal.ReleaseComObject(result);
                Marshal.ReleaseComObject(dialog);
            }
        }

        internal static string Choose(IWin32Window owner) {
            try { return Modern(owner); }
            catch(COMException) {}
            catch(InvalidCastException) {}
            catch(NotSupportedException) {}
            catch(InvalidOperationException) {}
            catch(UnauthorizedAccessException) {}
            using(var picker=new FolderBrowserDialog {
                RootFolder=Environment.SpecialFolder.MyComputer,
                Description="选择要纳入本机回顾的项目目录",ShowNewFolderButton=false
            })return picker.ShowDialog(owner)==DialogResult.OK?picker.SelectedPath:null;
        }
    }
}
