using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace JingjingPet
{
    internal sealed class InputEngine : IDisposable
    {
        public struct QueuedKeyEvent
        {
            public KeyInfo Key;
            public bool IsDown;
        }

        public struct QueuedMouseEvent
        {
            public string Button;
            public bool IsDown;
        }

        private readonly object _lock = new object();
        private readonly HashSet<string> _activeCodes = new HashSet<string>();
        private readonly Queue<QueuedKeyEvent> _keyQueue = new Queue<QueuedKeyEvent>();
        private readonly Queue<QueuedMouseEvent> _mouseQueue = new Queue<QueuedMouseEvent>();

        private int _rawDeltaX;
        private int _rawDeltaY;
        private bool _rawInputRegistered;

        private Thread _hookThread;
        private uint _hookThreadId;
        private IntPtr _hookHandle = IntPtr.Zero;
        private NativeMethods.LowLevelKeyboardProc _hookDelegate;
        private volatile bool _disposed;

        public int ActiveKeyCount
        {
            get
            {
                lock (_lock)
                {
                    return _activeCodes.Count;
                }
            }
        }

        public bool RegisterRawInput(IntPtr hwnd)
        {
            if (_rawInputRegistered) return true;
            int size = Marshal.SizeOf(typeof(NativeMethods.RAWINPUTDEVICE));
            NativeMethods.RAWINPUTDEVICE[] devices = new NativeMethods.RAWINPUTDEVICE[2];

            // Keyboard
            devices[0].usUsagePage = 0x01;
            devices[0].usUsage = 0x06;
            devices[0].dwFlags = NativeMethods.RIDEV_INPUTSINK;
            devices[0].hwndTarget = hwnd;

            // Mouse
            devices[1].usUsagePage = 0x01;
            devices[1].usUsage = 0x02;
            devices[1].dwFlags = NativeMethods.RIDEV_INPUTSINK;
            devices[1].hwndTarget = hwnd;

            _rawInputRegistered = NativeMethods.RegisterRawInputDevices(devices, 2, (uint)size);
            return _rawInputRegistered;
        }

        public void StartFallbackHook()
        {
            if (_hookThread != null) return;
            _hookDelegate = HookCallback;
            _hookThread = new Thread(HookThreadMain);
            _hookThread.IsBackground = true;
            _hookThread.Priority = ThreadPriority.AboveNormal;
            _hookThread.Start();
        }

        private void HookThreadMain()
        {
            NativeMethods.MSG msg;
            NativeMethods.PeekMessageW(out msg, IntPtr.Zero, 0, 0, 0);
            _hookThreadId = NativeMethods.GetCurrentThreadId();
            IntPtr hMod = NativeMethods.GetModuleHandleW(null);
            _hookHandle = NativeMethods.SetWindowsHookExW(NativeMethods.WH_KEYBOARD_LL, _hookDelegate, hMod, 0);
            if (_hookHandle == IntPtr.Zero)
            {
                // Hook unavailable — RawInput still works, so just skip the message loop
                return;
            }

            while (!_disposed && NativeMethods.GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
            {
            }

            if (_hookHandle != IntPtr.Zero)
            {
                NativeMethods.UnhookWindowsHookEx(_hookHandle);
                _hookHandle = IntPtr.Zero;
            }
        }

        private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && lParam != IntPtr.Zero)
            {
                int msg = wParam.ToInt32();
                bool isDown = (msg == NativeMethods.WM_KEYDOWN || msg == NativeMethods.WM_SYSKEYDOWN);
                bool isUp = (msg == NativeMethods.WM_KEYUP || msg == NativeMethods.WM_SYSKEYUP);
                if (isDown || isUp)
                {
                    NativeMethods.KBDLLHOOKSTRUCT kb = (NativeMethods.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(
                        lParam, typeof(NativeMethods.KBDLLHOOKSTRUCT));
                    bool isE0 = (kb.flags & NativeMethods.LLKHF_EXTENDED) != 0;
                    KeyInfo info = KeyMap.Resolve((ushort)kb.scanCode, isE0, (ushort)kb.vkCode);
                    if (info != null)
                    {
                        EnqueueKey(info, isDown);
                    }
                }
            }
            return NativeMethods.CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
        }

        public void ProcessRawInput(IntPtr hRawInput)
        {
            uint size = 0;
            uint headerSize = (uint)Marshal.SizeOf(typeof(NativeMethods.RAWINPUTHEADER));
            NativeMethods.GetRawInputData(hRawInput, NativeMethods.RID_INPUT, IntPtr.Zero, ref size, headerSize);
            if (size == 0 || size > 4096) return;

            IntPtr buffer = Marshal.AllocHGlobal((int)size);
            try
            {
                if (NativeMethods.GetRawInputData(hRawInput, NativeMethods.RID_INPUT, buffer, ref size, headerSize) != size)
                {
                    return;
                }
                NativeMethods.RAWINPUT raw = (NativeMethods.RAWINPUT)Marshal.PtrToStructure(
                    buffer, typeof(NativeMethods.RAWINPUT));

                if (raw.header.dwType == NativeMethods.RIM_TYPEKEYBOARD)
                {
                    bool isUp = (raw.keyboard.Flags & NativeMethods.RI_KEY_BREAK) != 0;
                    bool isE0 = (raw.keyboard.Flags & NativeMethods.RI_KEY_E0) != 0;
                    KeyInfo info = KeyMap.Resolve(raw.keyboard.MakeCode, isE0, raw.keyboard.VKey);
                    if (info != null)
                    {
                        EnqueueKey(info, !isUp);
                    }
                }
                else if (raw.header.dwType == NativeMethods.RIM_TYPEMOUSE)
                {
                    ushort flags = raw.mouse.usButtonFlags;
                    lock (_lock)
                    {
                        _rawDeltaX += raw.mouse.lLastX;
                        _rawDeltaY += raw.mouse.lLastY;
                        if ((flags & NativeMethods.RI_MOUSE_LEFT_BUTTON_DOWN) != 0) EnqueueMouseLocked("left", true);
                        if ((flags & NativeMethods.RI_MOUSE_LEFT_BUTTON_UP) != 0) EnqueueMouseLocked("left", false);
                        if ((flags & NativeMethods.RI_MOUSE_RIGHT_BUTTON_DOWN) != 0) EnqueueMouseLocked("right", true);
                        if ((flags & NativeMethods.RI_MOUSE_RIGHT_BUTTON_UP) != 0) EnqueueMouseLocked("right", false);
                        if ((flags & NativeMethods.RI_MOUSE_MIDDLE_BUTTON_DOWN) != 0) EnqueueMouseLocked("middle", true);
                        if ((flags & NativeMethods.RI_MOUSE_MIDDLE_BUTTON_UP) != 0) EnqueueMouseLocked("middle", false);
                    }
                }
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }

        private void EnqueueKey(KeyInfo info, bool isDown)
        {
            lock (_lock)
            {
                if (isDown)
                {
                    if (!_activeCodes.Add(info.Code)) return;
                }
                else
                {
                    if (!_activeCodes.Remove(info.Code)) return;
                }
                _keyQueue.Enqueue(new QueuedKeyEvent { Key = info, IsDown = isDown });
            }
        }

        private void EnqueueMouseLocked(string button, bool isDown)
        {
            _mouseQueue.Enqueue(new QueuedMouseEvent { Button = button, IsDown = isDown });
        }

        public void Drain(
            List<QueuedKeyEvent> keysOut,
            List<QueuedMouseEvent> mouseOut,
            out int rawDx,
            out int rawDy)
        {
            lock (_lock)
            {
                while (_keyQueue.Count > 0) keysOut.Add(_keyQueue.Dequeue());
                while (_mouseQueue.Count > 0) mouseOut.Add(_mouseQueue.Dequeue());
                rawDx = _rawDeltaX;
                rawDy = _rawDeltaY;
                _rawDeltaX = 0;
                _rawDeltaY = 0;
            }
        }

        public void Dispose()
        {
            _disposed = true;
            if (_hookThreadId != 0)
            {
                NativeMethods.PostThreadMessageW(_hookThreadId, 0x0012 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero);
            }
        }
    }
}
