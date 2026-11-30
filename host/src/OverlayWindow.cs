using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace JingjingPet
{
    internal sealed class OverlayWindow : Form
    {
        private const int BaseWidth = 360;
        private const int DuoBaseWidth = 540;
        private const int BaseHeight = 440;
        private const int HotkeyClickThroughId = 101;

        private sealed class HitCircleData
        {
            public double x;
            public double y;
            public double r;
            public string zone;
        }

        private sealed class HitRectData
        {
            public double x;
            public double y;
            public double w;
            public double h;
            public string zone;
        }

        private readonly bool _debugMode;
        private readonly PetSettings _settings = new PetSettings();
        private readonly InputEngine _input = new InputEngine();
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly Timer _tickTimer = new Timer();

        private TrayAndMenu _tray;
        private Icon _appIcon;

        // DirectComposition + WebView2 strong references (kept alive for lifetime of window)
        private IDCompositionDevice _dcompDevice;
        private IDCompositionTarget _dcompTarget;
        private IDCompositionVisual _dcompRootVisual;
        private CoreWebView2Environment _webEnv;
        private CoreWebView2CompositionController _compositionController;
        private CoreWebView2 _webView;
        private bool _webReady = false;

        // Hit mask & click-through state
        private readonly List<HitCircleData> _hitCircles = new List<HitCircleData>();
        private readonly List<HitRectData> _hitRects = new List<HitRectData>();
        private bool _isClickThroughApplied = false;

        // Drag & story click routing state
        private bool _mouseDownPending = false;
        private bool _isDragging = false;
        private bool _mouseDownOnStory = false;
        private string _mouseDownZone = null;
        private bool _wasStoryHover = false;
        private Point _dragDownScreen;
        private Point _dragLastScreen;
        private Point _dragStartWin;

        // Cursor sampling state
        private NativeMethods.POINT _lastCursorPos;
        private DateTime _lastTickUtc = DateTime.UtcNow;
        private DateTime _lastCursorSendUtc = DateTime.MinValue;
        private bool _wasHeadHover = false;
        private DateTime _lastDayCheck = DateTime.MinValue;
        private bool _statsDirty = false;
        private DateTime _lastStatsFlushUtc = DateTime.UtcNow;
        private bool _storyDirty = false;
        private DateTime _lastStoryFlushUtc = DateTime.UtcNow;

        // Pre-allocated input drain lists
        private readonly List<InputEngine.QueuedKeyEvent> _drainKeys = new List<InputEngine.QueuedKeyEvent>();
        private readonly List<InputEngine.QueuedMouseEvent> _drainMouse = new List<InputEngine.QueuedMouseEvent>();
        private static readonly List<object> EmptyEvents = new List<object>();

        public OverlayWindow(bool debugMode)
        {
            _debugMode = debugMode;
            _settings.Load();

            Text = Program.WindowTitle;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            TopMost = _settings.AlwaysOnTop;
            BackColor = Color.Black;

            string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "jingjing.ico");
            if (File.Exists(iconPath))
            {
                _appIcon = new Icon(iconPath);
                Icon = _appIcon;
            }
            else
            {
                _appIcon = SystemIcons.Application;
            }

            ApplyScaleAndBounds(true);

            // Default fallback hit mask before WebView2 reports exact projected model circles
            _hitCircles.Add(new HitCircleData { x = 0.5, y = 0.34, r = 0.25, zone = "head" });
            _hitCircles.Add(new HitCircleData { x = 0.5, y = 0.62, r = 0.22, zone = "body" });

            _tray = new TrayAndMenu(this, _settings, _appIcon);

            _tickTimer.Interval = 16; // ~60 Hz
            _tickTimer.Tick += OnTick;
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.Style = NativeMethods.WS_POPUP | NativeMethods.WS_VISIBLE;
                cp.ExStyle =
                    NativeMethods.WS_EX_TOOLWINDOW |
                    NativeMethods.WS_EX_NOACTIVATE |
                    NativeMethods.WS_EX_NOREDIRECTIONBITMAP;
                if (_settings != null && _settings.AlwaysOnTop)
                {
                    cp.ExStyle |= NativeMethods.WS_EX_TOPMOST;
                }
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.RegisterHotKey(
                Handle,
                HotkeyClickThroughId,
                NativeMethods.MOD_CONTROL | NativeMethods.MOD_ALT | NativeMethods.MOD_SHIFT,
                NativeMethods.VK_P);

            _input.RegisterRawInput(Handle);
            _input.StartFallbackHook();
            NativeMethods.GetCursorPos(out _lastCursorPos);
            _tickTimer.Start();

            InitializeWebViewAsync();
        }

        private async void InitializeWebViewAsync()
        {
            try
            {
                Guid devIid = DCompInterop.IID_IDCompositionDevice;
                int hr = DCompInterop.DCompositionCreateDevice(IntPtr.Zero, ref devIid, out _dcompDevice);
                if (hr != 0 || _dcompDevice == null)
                {
                    throw new COMException("DCompositionCreateDevice failed", hr);
                }
                Marshal.ThrowExceptionForHR(_dcompDevice.CreateTargetForHwnd(Handle, true, out _dcompTarget));
                Marshal.ThrowExceptionForHR(_dcompDevice.CreateVisual(out _dcompRootVisual));
                Marshal.ThrowExceptionForHR(_dcompTarget.SetRoot(_dcompRootVisual));
                Marshal.ThrowExceptionForHR(_dcompDevice.Commit());

                string userDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "JingjingPet",
                    "WebView2");
                Directory.CreateDirectory(userDataDir);

                // Trim background services a desktop pet never needs (idle CPU/network/memory)
                CoreWebView2EnvironmentOptions envOptions = new CoreWebView2EnvironmentOptions();
                envOptions.Language = "zh-CN";
                envOptions.EnableTrackingPrevention = false;
                envOptions.AdditionalBrowserArguments =
                    "--disable-component-update --disable-background-networking --disable-sync " +
                    "--disable-features=TranslateUI";
                _webEnv = await CoreWebView2Environment.CreateAsync(null, userDataDir, envOptions);
                _compositionController = await _webEnv.CreateCoreWebView2CompositionControllerAsync(Handle);
                _compositionController.DefaultBackgroundColor = Color.Transparent;
                _compositionController.RootVisualTarget = _dcompRootVisual;
                _compositionController.Bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);
                _compositionController.IsVisible = true;
                Marshal.ThrowExceptionForHR(_dcompDevice.Commit());

                _webView = _compositionController.CoreWebView2;
                _webView.Settings.AreDefaultContextMenusEnabled = false;
                _webView.Settings.IsZoomControlEnabled = false;
                _webView.Settings.IsStatusBarEnabled = false;
                _webView.Settings.AreDevToolsEnabled = _debugMode;
                _webView.Settings.IsSwipeNavigationEnabled = false;
                _webView.Settings.IsReputationCheckingRequired = false;
                if (!_debugMode) _webView.Settings.AreBrowserAcceleratorKeysEnabled = false;

                _webView.WebMessageReceived += OnWebMessageReceived;

                string webDir = ResolveWebDir();
                _webView.SetVirtualHostNameToFolderMapping(
                    "pet.local",
                    webDir,
                    CoreWebView2HostResourceAccessKind.Allow);
                string quality = _settings.QualityMode;
                if (quality != "high" && quality != "medium" && quality != "low") quality = "auto";
                _webView.Navigate("https://pet.local/index.html?quality=" + Uri.EscapeDataString(quality));
            }
            catch (Exception ex)
            {
                Program.LogFatal(ex);
                MessageBox.Show(
                    "WebView2 initialization failed:\n" + ex.Message,
                    "JingjingPet",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                Close();
            }
        }

        private static string ResolveWebDir()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string prodWeb = Path.Combine(baseDir, "web");
            if (File.Exists(Path.Combine(prodWeb, "index.html")))
            {
                return prodWeb;
            }
            string devWeb = Path.GetFullPath(Path.Combine(baseDir, "..", "web", "dist"));
            if (File.Exists(Path.Combine(devWeb, "index.html")))
            {
                return devWeb;
            }
            throw new DirectoryNotFoundException("Could not locate web/index.html in " + prodWeb);
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.TryGetWebMessageAsString();
                if (string.IsNullOrEmpty(raw)) return;
                Dictionary<string, object> msg = _json.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null || !msg.ContainsKey("type")) return;
                string type = Convert.ToString(msg["type"]);

                if (type == "pet:ready")
                {
                    _webReady = true;
                    PushSettingsToWeb();
                    PostJson(new { type = "host:visibility", visible = Visible });
                }
                else if (type == "pet:hitMask" && msg.ContainsKey("mask"))
                {
                    UpdateHitMask(msg["mask"] as Dictionary<string, object>);
                }
                else if (type == "pet:statsSync")
                {
                    if (msg.ContainsKey("todayKeys"))
                    {
                        _settings.TodayKeys = Math.Max(_settings.TodayKeys, Convert.ToInt32(msg["todayKeys"]));
                    }
                    if (msg.ContainsKey("petCount"))
                    {
                        _settings.PetCount = Math.Max(_settings.PetCount, Convert.ToInt32(msg["petCount"]));
                    }
                    _statsDirty = true;
                }
                else if (type == "pet:storySave")
                {
                    if (msg.ContainsKey("stateJson"))
                    {
                        _settings.StoryStateJson = Convert.ToString(msg["stateJson"]);
                        _storyDirty = true;
                    }
                }
                else if (type == "pet:setFrequency" && msg.ContainsKey("frequency"))
                {
                    string freq = Convert.ToString(msg["frequency"]);
                    if (freq == "lively" || freq == "normal" || freq == "quiet")
                    {
                        _settings.StoryFrequency = freq;
                        SaveAndSync();
                    }
                }
                else if (type == "pet:setModel" && msg.ContainsKey("model"))
                {
                    string mod = Convert.ToString(msg["model"]);
                    if (mod == "chao_real" || mod == "chaochao" || mod == "jingjing" || mod == "tripo" || mod == "duo_real" || mod == "duo_chibi")
                    {
                        _settings.ActiveModel = mod;
                        ApplyScale();
                        SaveAndSync();
                    }
                }
            }
            catch (Exception ex)
            {
                Program.LogDebug("OnWebMessageReceived", ex);
            }
        }

        private void UpdateHitMask(Dictionary<string, object> mask)
        {
            if (mask == null) return;
            _hitCircles.Clear();
            _hitRects.Clear();

            object circlesObj;
            if (mask.TryGetValue("circles", out circlesObj) && circlesObj is System.Collections.ArrayList)
            {
                System.Collections.ArrayList arr = (System.Collections.ArrayList)circlesObj;
                for (int i = 0; i < arr.Count; i++)
                {
                    Dictionary<string, object> c = arr[i] as Dictionary<string, object>;
                    if (c == null) continue;
                    _hitCircles.Add(new HitCircleData
                    {
                        x = Convert.ToDouble(c["x"]),
                        y = Convert.ToDouble(c["y"]),
                        r = Convert.ToDouble(c["r"]),
                        zone = Convert.ToString(c["zone"])
                    });
                }
            }

            object rectsObj;
            if (mask.TryGetValue("rects", out rectsObj) && rectsObj is System.Collections.ArrayList)
            {
                System.Collections.ArrayList arr = (System.Collections.ArrayList)rectsObj;
                for (int i = 0; i < arr.Count; i++)
                {
                    Dictionary<string, object> r = arr[i] as Dictionary<string, object>;
                    if (r == null) continue;
                    _hitRects.Add(new HitRectData
                    {
                        x = Convert.ToDouble(r["x"]),
                        y = Convert.ToDouble(r["y"]),
                        w = Convert.ToDouble(r["w"]),
                        h = Convert.ToDouble(r["h"]),
                        zone = Convert.ToString(r["zone"])
                    });
                }
            }
        }

        private void OnTick(object sender, EventArgs e)
        {
            DateTime now = DateTime.UtcNow;
            double dt = Math.Max(0.004, Math.Min(0.1, (now - _lastTickUtc).TotalSeconds));
            _lastTickUtc = now;

            // 1. Drain hardware RawInput + Hook queues
            _drainKeys.Clear();
            _drainMouse.Clear();
            int rawDx, rawDy;
            _input.Drain(_drainKeys, _drainMouse, out rawDx, out rawDy);

            // Day rollover (format the date string only when the date changes)
            if (DateTime.Now.Date != _lastDayCheck)
            {
                _lastDayCheck = DateTime.Now.Date;
                string today = _lastDayCheck.ToString("yyyy-MM-dd");
                if (_settings.StatsDay != today)
                {
                    _settings.StatsDay = today;
                    _settings.TodayKeys = 0;
                }
            }

            // Debounced registry flushes (Save() on exit still covers everything)
            if (_statsDirty && (now - _lastStatsFlushUtc).TotalSeconds > 30)
            {
                _settings.SaveStats();
                _statsDirty = false;
                _lastStatsFlushUtc = now;
            }
            if (_storyDirty && (now - _lastStoryFlushUtc).TotalSeconds > 2)
            {
                _settings.SaveStoryState();
                _storyDirty = false;
                _lastStoryFlushUtc = now;
            }

            // Batch key/mouse events into a single web message per tick
            List<object> batch = null;
            if (_webReady && (_drainKeys.Count > 0 || _drainMouse.Count > 0))
            {
                batch = new List<object>();
            }

            for (int i = 0; i < _drainKeys.Count; i++)
            {
                InputEngine.QueuedKeyEvent kev = _drainKeys[i];
                if (kev.IsDown) _settings.TodayKeys += 1;
                if (batch != null)
                {
                    batch.Add(new
                    {
                        type = "input:key",
                        code = kev.Key.Code,
                        label = kev.Key.Label,
                        down = kev.IsDown,
                        hand = kev.Key.Hand,
                        activeCount = _input.ActiveKeyCount,
                        todayKeys = _settings.TodayKeys
                    });
                }
            }

            for (int i = 0; i < _drainMouse.Count; i++)
            {
                InputEngine.QueuedMouseEvent mev = _drainMouse[i];
                if (batch != null)
                {
                    batch.Add(new
                    {
                        type = "input:mouse",
                        button = mev.Button,
                        down = mev.IsDown
                    });
                }
            }

            // 2. Cursor velocity, head hover petting, and pixel-level click-through
            object cursorPayload = null;
            NativeMethods.POINT cur;
            if (Visible && NativeMethods.GetCursorPos(out cur))
            {
                int dx = cur.X - _lastCursorPos.X;
                int dy = cur.Y - _lastCursorPos.Y;
                _lastCursorPos = cur;

                double effDx = Math.Abs(rawDx) > Math.Abs(dx) ? rawDx : dx;
                double effDy = Math.Abs(rawDy) > Math.Abs(dy) ? rawDy : dy;
                double vx = effDx / dt;
                double vy = effDy / dt;

                bool moved = (dx != 0 || dy != 0 || rawDx != 0 || rawDy != 0);
                if (moved || (now - _lastCursorSendUtc).TotalMilliseconds > 80)
                {
                    _lastCursorSendUtc = now;
                    cursorPayload = new
                    {
                        screenX = cur.X,
                        screenY = cur.Y,
                        winX = Left,
                        winY = Top,
                        winW = Width,
                        winH = Height,
                        vx = vx,
                        vy = vy
                    };
                }

                // Dynamic click-through & petting hover
                double nx = Width > 0 ? (double)(cur.X - Left) / Width : -1;
                double ny = Height > 0 ? (double)(cur.Y - Top) / Height : -1;
                bool insideWindow = nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1;

                string hitZone = insideWindow ? HitTestNormalized(nx, ny) : null;
                bool altDown = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_MENU) & 0x8000) != 0;

                bool shouldClickThrough = !Visible || (_settings.FullClickThrough && !altDown) || (hitZone == null && !_isDragging && !_mouseDownOnStory);
                SetClickThrough(shouldClickThrough);

                bool inStory = (hitZone == "story") && !(_settings.FullClickThrough && !altDown) && !_isDragging;
                if (inStory)
                {
                    _wasStoryHover = true;
                    Point clientPt = PointToClient(new Point(cur.X, cur.Y));
                    CoreWebView2MouseEventVirtualKeys vkeys = _mouseDownOnStory
                        ? CoreWebView2MouseEventVirtualKeys.LeftButton
                        : CoreWebView2MouseEventVirtualKeys.None;
                    ForwardMouseToWeb(CoreWebView2MouseEventKind.Move, vkeys, 0, clientPt);
                }
                else if (_wasStoryHover)
                {
                    _wasStoryHover = false;
                    ForwardMouseToWeb(CoreWebView2MouseEventKind.Leave, CoreWebView2MouseEventVirtualKeys.None, 0, new Point(0, 0));
                }

                bool inHead = (hitZone == "head") && !inStory && !(_settings.FullClickThrough && !altDown);
                if (_webReady && (inHead || _wasHeadHover))
                {
                    _wasHeadHover = inHead;
                    PostJson(new
                    {
                        type = "host:petHover",
                        localX = nx,
                        localY = ny,
                        inside = inHead
                    });
                }
            }

            // Single host→web message per tick (batched input + optional cursor sample)
            if (_webReady && (batch != null || cursorPayload != null))
            {
                PostJson(new
                {
                    type = "input:tick",
                    events = batch != null ? batch : EmptyEvents,
                    cursor = cursorPayload
                });
            }
        }

        private string HitTestNormalized(double nx, double ny)
        {
            for (int i = 0; i < _hitRects.Count; i++)
            {
                HitRectData r = _hitRects[i];
                if (r.zone == "story" && nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h)
                {
                    return r.zone;
                }
            }
            for (int i = 0; i < _hitCircles.Count; i++)
            {
                HitCircleData c = _hitCircles[i];
                double dx = nx - c.x;
                double dy = (ny - c.y) * ((double)Height / Math.Max(1, Width));
                if (dx * dx + dy * dy <= c.r * c.r)
                {
                    return c.zone;
                }
            }
            for (int i = 0; i < _hitRects.Count; i++)
            {
                HitRectData r = _hitRects[i];
                if (r.zone != "story" && nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h)
                {
                    return r.zone;
                }
            }
            return null;
        }

        private void ForwardMouseToWeb(
            CoreWebView2MouseEventKind kind,
            CoreWebView2MouseEventVirtualKeys vkeys,
            uint mouseData,
            Point clientPt)
        {
            if (_compositionController == null || !_webReady) return;
            try
            {
                _compositionController.SendMouseInput(kind, vkeys, mouseData, clientPt);
            }
            catch (Exception ex)
            {
                Program.LogDebug("ForwardMouseToWeb", ex);
            }
        }

        private void SetClickThrough(bool enable)
        {
            if (_isClickThroughApplied == enable || !IsHandleCreated) return;
            _isClickThroughApplied = enable;

            long ex = NativeMethods.GetWindowLongPtr(Handle, NativeMethods.GWL_EXSTYLE).ToInt64();
            if (enable)
            {
                ex |= NativeMethods.WS_EX_TRANSPARENT;
            }
            else
            {
                ex &= ~((long)NativeMethods.WS_EX_TRANSPARENT);
            }
            NativeMethods.SetWindowLongPtr(Handle, NativeMethods.GWL_EXSTYLE, new IntPtr(ex));
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left)
            {
                double nx = Width > 0 ? (double)e.X / Width : -1;
                double ny = Height > 0 ? (double)e.Y / Height : -1;
                string zone = HitTestNormalized(nx, ny);
                if (zone == "story")
                {
                    _mouseDownOnStory = true;
                    _mouseDownPending = false;
                    Capture = true;
                    ForwardMouseToWeb(
                        CoreWebView2MouseEventKind.LeftButtonDown,
                        CoreWebView2MouseEventVirtualKeys.LeftButton,
                        0,
                        e.Location);
                    return;
                }
                _mouseDownZone = zone;
                _mouseDownPending = true;
                _isDragging = false;
                _dragDownScreen = Cursor.Position;
                _dragLastScreen = _dragDownScreen;
                _dragStartWin = Location;
                Capture = true;
            }
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (_mouseDownOnStory)
            {
                ForwardMouseToWeb(
                    CoreWebView2MouseEventKind.Move,
                    CoreWebView2MouseEventVirtualKeys.LeftButton,
                    0,
                    e.Location);
                return;
            }
            if (!_mouseDownPending) return;

            Point cur = Cursor.Position;
            if (!_isDragging)
            {
                if (Math.Abs(cur.X - _dragDownScreen.X) >= 6 || Math.Abs(cur.Y - _dragDownScreen.Y) >= 6)
                {
                    _isDragging = true;
                }
                else
                {
                    return;
                }
            }

            int totalDx = cur.X - _dragDownScreen.X;
            int totalDy = cur.Y - _dragDownScreen.Y;
            int stepDx = cur.X - _dragLastScreen.X;
            int stepDy = cur.Y - _dragLastScreen.Y;
            _dragLastScreen = cur;

            Rectangle vBounds = SystemInformation.VirtualScreen;
            int nx = Math.Max(vBounds.Left - Width / 2, Math.Min(vBounds.Right - Width / 2, _dragStartWin.X + totalDx));
            int ny = Math.Max(vBounds.Top - Height / 3, Math.Min(vBounds.Bottom - Height / 3, _dragStartWin.Y + totalDy));
            Location = new Point(nx, ny);

            if (_webReady)
            {
                PostJson(new { type = "host:drag", dragging = true, dx = stepDx, dy = stepDy });
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button == MouseButtons.Left && _mouseDownOnStory)
            {
                _mouseDownOnStory = false;
                Capture = false;
                ForwardMouseToWeb(
                    CoreWebView2MouseEventKind.LeftButtonUp,
                    CoreWebView2MouseEventVirtualKeys.None,
                    0,
                    e.Location);
                return;
            }
            if (e.Button == MouseButtons.Left && _mouseDownPending)
            {
                _mouseDownPending = false;
                Capture = false;
                if (_isDragging)
                {
                    _isDragging = false;
                    _settings.HasPos = true;
                    _settings.PosX = Left;
                    _settings.PosY = Top;
                    _settings.Save();
                    if (_webReady)
                    {
                        PostJson(new { type = "host:drag", dragging = false, dx = 0, dy = 0 });
                    }
                }
                else if (_webReady)
                {
                    double nx = Width > 0 ? (double)e.X / Width : 0.5;
                    double ny = Height > 0 ? (double)e.Y / Height : 0.5;
                    string clickZone = _mouseDownZone != null ? _mouseDownZone : "body";
                    PostJson(new { type = "host:petClick", zone = clickZone, localX = nx, localY = ny });
                }
            }
            else if (e.Button == MouseButtons.Right)
            {
                _tray.ShowAtCursor();
            }
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            base.OnMouseWheel(e);
            double nx = Width > 0 ? (double)e.X / Width : -1;
            double ny = Height > 0 ? (double)e.Y / Height : -1;
            if (HitTestNormalized(nx, ny) == "story")
            {
                ForwardMouseToWeb(
                    CoreWebView2MouseEventKind.Wheel,
                    CoreWebView2MouseEventVirtualKeys.None,
                    unchecked((uint)e.Delta),
                    e.Location);
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (_compositionController != null)
            {
                _compositionController.Bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);
            }
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            if (_compositionController != null)
            {
                _compositionController.IsVisible = Visible;
            }
            // Slow the host tick while hidden — only key counting and debounced
            // saves need to run (the web rAF loop is paused via host:visibility)
            _tickTimer.Interval = Visible ? 16 : 200;
            if (Visible)
            {
                // Reset cursor baseline so the first tick after re-show doesn't see a huge stale delta
                NativeMethods.GetCursorPos(out _lastCursorPos);
            }
            if (_webReady)
            {
                PostJson(new { type = "host:visibility", visible = Visible });
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeMethods.WM_INPUT)
            {
                _input.ProcessRawInput(m.LParam);
            }
            else if (m.Msg == NativeMethods.WM_HOTKEY && m.WParam.ToInt32() == HotkeyClickThroughId)
            {
                ToggleFullClickThrough();
                return;
            }
            else if (m.Msg == NativeMethods.WM_WAKE_EXISTING)
            {
                WakeAndUnlock();
                _tray.ShowAtCursor();
                return;
            }
            base.WndProc(ref m);
        }

        private static bool IsDuoModel(string model)
        {
            return model == "duo_real" || model == "duo_chibi";
        }

        public void ApplyScale()
        {
            ApplyScaleAndBounds(false);
        }

        private void ApplyScaleAndBounds(bool initial)
        {
            double factor = _settings.ScalePct / 100.0;
            int baseW = IsDuoModel(_settings.ActiveModel) ? DuoBaseWidth : BaseWidth;
            int newW = Math.Max(180, (int)Math.Round(baseW * factor));
            int newH = Math.Max(220, (int)Math.Round(BaseHeight * factor));

            if (!initial && IsHandleCreated && newW != Width)
            {
                Rectangle vBounds = SystemInformation.VirtualScreen;
                int rightEdge = Left + Width;
                int newLeft = Math.Max(vBounds.Left, Math.Min(vBounds.Right - newW, rightEdge - newW));
                Left = newLeft;
                Size = new Size(newW, newH);
                _settings.HasPos = true;
                _settings.PosX = Left;
                _settings.PosY = Top;
                return;
            }

            Size = new Size(newW, newH);

            if (initial)
            {
                if (_settings.HasPos)
                {
                    Rectangle vBounds = SystemInformation.VirtualScreen;
                    int x = Math.Max(vBounds.Left - newW / 2, Math.Min(vBounds.Right - newW / 2, _settings.PosX));
                    int y = Math.Max(vBounds.Top, Math.Min(vBounds.Bottom - newH / 2, _settings.PosY));
                    Location = new Point(x, y);
                }
                else
                {
                    ResetPositionInternal(false);
                }
            }
        }

        public void ResetPosition()
        {
            ResetPositionInternal(true);
        }

        private void ResetPositionInternal(bool save)
        {
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(wa.Right - Width - 20, wa.Bottom - Height - 10);
            _settings.HasPos = true;
            _settings.PosX = Left;
            _settings.PosY = Top;
            if (save) _settings.Save();
        }

        public void ApplyTopMost()
        {
            TopMost = _settings.AlwaysOnTop;
            if (IsHandleCreated)
            {
                NativeMethods.SetWindowPos(
                    Handle,
                    _settings.AlwaysOnTop ? NativeMethods.HWND_TOPMOST : NativeMethods.HWND_NOTOPMOST,
                    0, 0, 0, 0,
                    NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE);
            }
        }

        public void ToggleVisible()
        {
            if (Visible) Hide();
            else Show();
        }

        public void ToggleFullClickThrough()
        {
            _settings.FullClickThrough = !_settings.FullClickThrough;
            SaveAndSync();
        }

        public void WakeAndUnlock()
        {
            if (!Visible) Show();
            if (_settings.FullClickThrough)
            {
                _settings.FullClickThrough = false;
                SaveAndSync();
            }
            ApplyTopMost();
        }

        public void TriggerDemoBurst()
        {
            if (_webReady) PostJson(new { type = "host:demoBurst" });
        }

        public void TriggerStoryCommand(string action, string clipId, string duoId)
        {
            if (_webReady)
            {
                PostJson(new { type = "host:storyCommand", action = action, clipId = clipId, duoId = duoId });
            }
        }

        public void ResetStats()
        {
            _settings.TodayKeys = 0;
            _settings.SaveStats();
            if (_webReady) PostJson(new { type = "host:resetStats" });
        }

        public void SaveAndSync()
        {
            _settings.Save();
            PushSettingsToWeb();
        }

        public void PushSettingsToWeb()
        {
            if (!_webReady) return;
            PostJson(new
            {
                type = "host:settings",
                todayKeys = _settings.TodayKeys,
                petCount = _settings.PetCount,
                storyStateJson = _settings.StoryStateJson,
                settings = new
                {
                    activeModel = _settings.ActiveModel,
                    scale = _settings.ScalePct / 100.0,
                    flipHorizontal = _settings.FlipHorizontal,
                    alwaysOnTop = _settings.AlwaysOnTop,
                    fullClickThrough = _settings.FullClickThrough,
                    showKeyboard3d = _settings.ShowKeyboard3D,
                    showKeyBadges = _settings.ShowKeyBadges,
                    showMiniKeyboard = _settings.ShowMiniKeyboard,
                    showMarquee = _settings.ShowMarquee,
                    showStats = _settings.ShowStats,
                    enablePetting = _settings.EnablePetting,
                    enableHunting = _settings.EnableHunting,
                    enableSleep = _settings.EnableSleep,
                    enableDragPhysics = _settings.EnableDragPhysics,
                    enableStories = _settings.EnableStories,
                    storyFrequency = _settings.StoryFrequency,
                    isEnglish = _settings.IsEnglish,
                    quality = _settings.QualityMode
                }
            });
        }

        private void PostJson(object payload)
        {
            if (_webView == null) return;
            _webView.PostWebMessageAsJson(_json.Serialize(payload));
        }

        public void QuitApp()
        {
            _settings.Save();
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            _tickTimer.Stop();
            if (IsHandleCreated)
            {
                NativeMethods.UnregisterHotKey(Handle, HotkeyClickThroughId);
            }
            _settings.Save();
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _tickTimer.Dispose();
                _input.Dispose();
                if (_tray != null) _tray.Dispose();
                if (_compositionController != null) _compositionController.Close();
                if (_appIcon != null) _appIcon.Dispose();
            }
            if (_dcompRootVisual != null) { Marshal.ReleaseComObject(_dcompRootVisual); _dcompRootVisual = null; }
            if (_dcompTarget != null) { Marshal.ReleaseComObject(_dcompTarget); _dcompTarget = null; }
            if (_dcompDevice != null) { Marshal.ReleaseComObject(_dcompDevice); _dcompDevice = null; }
            base.Dispose(disposing);
        }
    }
}
