using System;
using System.Runtime.InteropServices;

namespace JingjingPet
{
    [ComImport]
    [Guid("C37EA93A-E7AA-450D-B16F-9746CB0407F3")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDCompositionDevice
    {
        [PreserveSig]
        int Commit();

        [PreserveSig]
        int WaitForCommitCompletion();

        [PreserveSig]
        int GetFrameStatistics(IntPtr statistics);

        [PreserveSig]
        int CreateTargetForHwnd(
            IntPtr hwnd,
            [MarshalAs(UnmanagedType.Bool)] bool topmost,
            [MarshalAs(UnmanagedType.Interface)] out IDCompositionTarget target);

        [PreserveSig]
        int CreateVisual([MarshalAs(UnmanagedType.Interface)] out IDCompositionVisual visual);
    }

    [ComImport]
    [Guid("EACDD04C-117E-4E17-88F4-D1B12B0E3D89")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDCompositionTarget
    {
        [PreserveSig]
        int SetRoot([MarshalAs(UnmanagedType.Interface)] IDCompositionVisual visual);
    }

    [ComImport]
    [Guid("4D93059D-097B-4651-9A60-F0F25116E2F3")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDCompositionVisual
    {
        [PreserveSig]
        int SetOffsetX(float offsetX);

        [PreserveSig]
        int SetOffsetXAnim(IntPtr animation);

        [PreserveSig]
        int SetOffsetY(float offsetY);

        [PreserveSig]
        int SetOffsetYAnim(IntPtr animation);
    }

    internal static class DCompInterop
    {
        public static readonly Guid IID_IDCompositionDevice = new Guid("C37EA93A-E7AA-450D-B16F-9746CB0407F3");

        [DllImport("dcomp.dll", PreserveSig = true)]
        public static extern int DCompositionCreateDevice(
            IntPtr dxgiDevice,
            ref Guid iid,
            [MarshalAs(UnmanagedType.Interface)] out IDCompositionDevice dcompositionDevice);
    }
}
