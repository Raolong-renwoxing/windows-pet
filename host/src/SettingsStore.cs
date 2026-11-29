using System;
using Microsoft.Win32;

namespace JingjingPet
{
    internal sealed class PetSettings
    {
        public int PosX = -99999;
        public int PosY = -99999;
        public bool HasPos = false;
        public int ScalePct = 100;
        public string ActiveModel = "chao_real";
        public bool AlwaysOnTop = true;
        public bool FullClickThrough = false;
        public bool FlipHorizontal = false;
        public bool ShowKeyboard3D = true;
        public bool ShowKeyBadges = true;
        public bool ShowMiniKeyboard = true;
        public bool ShowMarquee = true;
        public bool ShowStats = true;
        public bool EnablePetting = true;
        public bool EnableHunting = true;
        public bool EnableSleep = true;
        public bool EnableDragPhysics = true;
        public bool EnableStories = true;
        public string StoryFrequency = "normal";
        public bool IsEnglish = false;
        public string QualityMode = "auto";

        public string StatsDay = DateTime.Now.ToString("yyyy-MM-dd");
        public int TodayKeys = 0;
        public int PetCount = 0;
        public string StoryStateJson = "";

        private const string RegSubKey = @"Software\JingjingPet";

        public void Load()
        {
            RegistryKey key = Registry.CurrentUser.OpenSubKey(RegSubKey, false);
            if (key == null) return;
            try
            {
                HasPos = ReadInt(key, "HasPos", 0) != 0;
                if (HasPos)
                {
                    PosX = ReadInt(key, "PosX", -99999);
                    PosY = ReadInt(key, "PosY", -99999);
                }
                ScalePct = Clamp(ReadInt(key, "ScalePct", 100), 50, 200);
                object modelObj = key.GetValue("ActiveModel", "chao_real");
                string modelStr = modelObj != null ? modelObj.ToString() : "chao_real";
                ActiveModel = (
                    modelStr == "chao_real" ||
                    modelStr == "chaochao" ||
                    modelStr == "jingjing" ||
                    modelStr == "tripo" ||
                    modelStr == "duo_real" ||
                    modelStr == "duo_chibi"
                ) ? modelStr : "chao_real";
                AlwaysOnTop = ReadInt(key, "AlwaysOnTop", 1) != 0;
                FullClickThrough = ReadInt(key, "FullClickThrough", 0) != 0;
                FlipHorizontal = ReadInt(key, "FlipHorizontal", 0) != 0;
                ShowKeyboard3D = ReadInt(key, "ShowKeyboard3D", 1) != 0;
                ShowKeyBadges = ReadInt(key, "ShowKeyBadges", 1) != 0;
                ShowMiniKeyboard = ReadInt(key, "ShowMiniKeyboard", 1) != 0;
                ShowMarquee = ReadInt(key, "ShowMarquee", 1) != 0;
                ShowStats = ReadInt(key, "ShowStats", 1) != 0;
                EnablePetting = ReadInt(key, "EnablePetting", 1) != 0;
                EnableHunting = ReadInt(key, "EnableHunting", 1) != 0;
                EnableSleep = ReadInt(key, "EnableSleep", 1) != 0;
                EnableDragPhysics = ReadInt(key, "EnableDragPhysics", 1) != 0;
                EnableStories = ReadInt(key, "EnableStories", 1) != 0;
                object freqObj = key.GetValue("StoryFrequency", "normal");
                string freqStr = freqObj != null ? freqObj.ToString() : "normal";
                StoryFrequency = (freqStr == "lively" || freqStr == "normal" || freqStr == "quiet") ? freqStr : "normal";
                IsEnglish = ReadInt(key, "IsEnglish", 0) != 0;
                object qObj = key.GetValue("QualityMode", "auto");
                string qStr = qObj != null ? qObj.ToString() : "auto";
                QualityMode = (qStr == "auto" || qStr == "high" || qStr == "medium" || qStr == "low") ? qStr : "auto";

                object storyObj = key.GetValue("StoryStateJson", "");
                StoryStateJson = storyObj != null ? storyObj.ToString() : "";

                string today = DateTime.Now.ToString("yyyy-MM-dd");
                object savedDayObj = key.GetValue("StatsDay", "");
                string savedDay = savedDayObj != null ? savedDayObj.ToString() : "";
                PetCount = Math.Max(0, ReadInt(key, "PetCount", 0));
                if (savedDay == today)
                {
                    TodayKeys = Math.Max(0, ReadInt(key, "TodayKeys", 0));
                }
                else
                {
                    TodayKeys = 0;
                }
                StatsDay = today;
            }
            finally
            {
                key.Close();
            }
        }

        public void Save()
        {
            RegistryKey key = Registry.CurrentUser.CreateSubKey(RegSubKey);
            if (key == null) return;
            try
            {
                key.SetValue("HasPos", HasPos ? 1 : 0, RegistryValueKind.DWord);
                if (HasPos)
                {
                    key.SetValue("PosX", PosX, RegistryValueKind.DWord);
                    key.SetValue("PosY", PosY, RegistryValueKind.DWord);
                }
                key.SetValue("ScalePct", ScalePct, RegistryValueKind.DWord);
                key.SetValue("ActiveModel", ActiveModel, RegistryValueKind.String);
                key.SetValue("AlwaysOnTop", AlwaysOnTop ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("FullClickThrough", FullClickThrough ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("FlipHorizontal", FlipHorizontal ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("ShowKeyboard3D", ShowKeyboard3D ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("ShowKeyBadges", ShowKeyBadges ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("ShowMiniKeyboard", ShowMiniKeyboard ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("ShowMarquee", ShowMarquee ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("ShowStats", ShowStats ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("EnablePetting", EnablePetting ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("EnableHunting", EnableHunting ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("EnableSleep", EnableSleep ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("EnableDragPhysics", EnableDragPhysics ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("EnableStories", EnableStories ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("StoryFrequency", StoryFrequency != null ? StoryFrequency : "normal", RegistryValueKind.String);
                key.SetValue("IsEnglish", IsEnglish ? 1 : 0, RegistryValueKind.DWord);
                key.SetValue("QualityMode", QualityMode != null ? QualityMode : "auto", RegistryValueKind.String);
                key.SetValue("StoryStateJson", StoryStateJson != null ? StoryStateJson : "", RegistryValueKind.String);
                SaveStatsOnly(key);
            }
            finally
            {
                key.Close();
            }
        }

        public void SaveStats()
        {
            RegistryKey key = Registry.CurrentUser.CreateSubKey(RegSubKey);
            if (key == null) return;
            try
            {
                SaveStatsOnly(key);
            }
            finally
            {
                key.Close();
            }
        }

        public void SaveStoryState()
        {
            RegistryKey key = Registry.CurrentUser.CreateSubKey(RegSubKey);
            if (key == null) return;
            try
            {
                key.SetValue("StoryStateJson", StoryStateJson != null ? StoryStateJson : "", RegistryValueKind.String);
            }
            finally
            {
                key.Close();
            }
        }

        private void SaveStatsOnly(RegistryKey key)
        {
            string today = DateTime.Now.ToString("yyyy-MM-dd");
            if (StatsDay != today)
            {
                StatsDay = today;
                TodayKeys = 0;
            }
            key.SetValue("StatsDay", StatsDay, RegistryValueKind.String);
            key.SetValue("TodayKeys", Math.Max(0, TodayKeys), RegistryValueKind.DWord);
            key.SetValue("PetCount", Math.Max(0, PetCount), RegistryValueKind.DWord);
        }

        private static int ReadInt(RegistryKey key, string name, int defVal)
        {
            object val = key.GetValue(name);
            if (val == null) return defVal;
            try { return Convert.ToInt32(val); } catch { return defVal; }
        }

        private static int Clamp(int v, int min, int max)
        {
            return v < min ? min : (v > max ? max : v);
        }
    }
}
