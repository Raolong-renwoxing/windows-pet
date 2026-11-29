using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace JingjingPet
{
    internal static class Program
    {
        public const string WindowTitle = "JingjingPetOverlay";

        [STAThread]
        private static void Main(string[] args)
        {
            bool createdNew;
            using (Mutex mutex = new Mutex(true, @"Local\JingjingPetSingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    IntPtr existing = NativeMethods.FindWindowW(null, WindowTitle);
                    if (existing != IntPtr.Zero)
                    {
                        NativeMethods.PostMessageW(existing, NativeMethods.WM_WAKE_EXISTING, IntPtr.Zero, IntPtr.Zero);
                    }
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                bool debugMode = false;
                if (args != null)
                {
                    for (int i = 0; i < args.Length; i++)
                    {
                        if (string.Equals(args[i], "--debug", StringComparison.OrdinalIgnoreCase))
                        {
                            debugMode = true;
                        }
                    }
                }

                DebugMode = debugMode;

                try
                {
                    using (OverlayWindow win = new OverlayWindow(debugMode))
                    {
                        Application.Run(win);
                    }
                }
                catch (Exception ex)
                {
                    LogFatal(ex);
                    MessageBox.Show(
                        "JingjingPet failed to start:\n" + ex.Message,
                        "JingjingPet",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
            }
        }

        public static void LogFatal(Exception ex)
        {
            try
            {
                string dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "JingjingPet");
                Directory.CreateDirectory(dir);
                string logPath = Path.Combine(dir, "startup.log");
                File.AppendAllText(
                    logPath,
                    string.Format("[{0:yyyy-MM-dd HH:mm:ss}] {1}{2}", DateTime.Now, ex, Environment.NewLine));
            }
            catch
            {
            }
        }

        public static bool DebugMode;

        public static void LogDebug(string context, Exception ex)
        {
            if (!DebugMode) return;
            try
            {
                string dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "JingjingPet");
                Directory.CreateDirectory(dir);
                string logPath = Path.Combine(dir, "startup.log");
                File.AppendAllText(
                    logPath,
                    string.Format("[{0:yyyy-MM-dd HH:mm:ss}] [{1}] {2}{3}", DateTime.Now, context, ex, Environment.NewLine));
            }
            catch
            {
            }
        }
    }
}
