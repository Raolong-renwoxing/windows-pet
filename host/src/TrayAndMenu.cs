using System;
using System.Drawing;
using System.Windows.Forms;

namespace JingjingPet
{
    internal sealed class TrayAndMenu : IDisposable
    {
        private readonly OverlayWindow _owner;
        private readonly PetSettings _settings;
        private readonly NotifyIcon _trayIcon;
        private readonly ContextMenuStrip _menu;

        public TrayAndMenu(OverlayWindow owner, PetSettings settings, Icon appIcon)
        {
            _owner = owner;
            _settings = settings;
            _menu = new ContextMenuStrip();
            _menu.ShowCheckMargin = true;
            _menu.Opening += delegate { RebuildMenu(); };

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = appIcon;
            _trayIcon.Text = "Jingjing 3D Desktop Pet";
            _trayIcon.ContextMenuStrip = _menu;
            _trayIcon.Visible = true;
            _trayIcon.MouseClick += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left)
                {
                    _owner.WakeAndUnlock();
                    ShowAtCursor();
                }
            };

            RebuildMenu();
        }

        public void ShowAtCursor()
        {
            // RebuildMenu() runs in the Opening handler — no need to build twice
            _menu.Show(Cursor.Position);
        }

        public void RebuildMenu()
        {
            bool en = _settings.IsEnglish;
            _menu.Items.Clear();

            // 1. Visibility & Click-through
            AddCheckItem(
                en ? "Show Jingjing" : "显示静静",
                _owner.Visible,
                delegate { _owner.ToggleVisible(); });

            AddCheckItem(
                en ? "Full Click-Through (Ctrl+Alt+Shift+P)" : "完全鼠标穿透 (Ctrl+Alt+Shift+P)",
                _settings.FullClickThrough,
                delegate { _owner.ToggleFullClickThrough(); });

            ToolStripMenuItem hintItem = new ToolStripMenuItem(
                en ? "Tip: Hold Alt to drag while locked" : "提示：穿透时按住 Alt 可临时拖动");
            hintItem.Enabled = false;
            _menu.Items.Add(hintItem);

            AddCheckItem(
                en ? "Always On Top" : "始终置顶",
                _settings.AlwaysOnTop,
                delegate
                {
                    _settings.AlwaysOnTop = !_settings.AlwaysOnTop;
                    _owner.ApplyTopMost();
                    _owner.SaveAndSync();
                });

            _menu.Items.Add(new ToolStripSeparator());

            // 2. Character Model Switcher
            ToolStripMenuItem modelMenu = new ToolStripMenuItem(en ? "Character Model" : "角色模型");
            ToolStripMenuItem chaoRealItem = new ToolStripMenuItem(en ? "Chaochao (Realistic)" : "超超 (写实)");
            chaoRealItem.Checked = (_settings.ActiveModel == "chao_real");
            chaoRealItem.Click += delegate
            {
                _settings.ActiveModel = "chao_real";
                _owner.ApplyScale();
                _owner.SaveAndSync();
            };
            ToolStripMenuItem tripoItem = new ToolStripMenuItem(en ? "Jingjing (Realistic New)" : "静静 (写实·新版)");
            tripoItem.Checked = (_settings.ActiveModel == "tripo");
            tripoItem.Click += delegate
            {
                _settings.ActiveModel = "tripo";
                _owner.ApplyScale();
                _owner.SaveAndSync();
            };
            ToolStripMenuItem chaoItem = new ToolStripMenuItem(en ? "Chaochao (Chibi Anime)" : "超超 (动漫Q版)");
            chaoItem.Checked = (_settings.ActiveModel == "chaochao");
            chaoItem.Click += delegate
            {
                _settings.ActiveModel = "chaochao";
                _owner.ApplyScale();
                _owner.SaveAndSync();
            };
            ToolStripMenuItem jingItem = new ToolStripMenuItem(en ? "Jingjing (Chibi Anime)" : "静静 (动漫Q版)");
            jingItem.Checked = (_settings.ActiveModel == "jingjing");
            jingItem.Click += delegate
            {
                _settings.ActiveModel = "jingjing";
                _owner.ApplyScale();
                _owner.SaveAndSync();
            };
            ToolStripMenuItem duoRealItem = new ToolStripMenuItem(en ? "Duo: Chao & Jing (Realistic)" : "👥 双人同屏：超超 & 静静 (写实)");
            duoRealItem.Checked = (_settings.ActiveModel == "duo_real");
            duoRealItem.Click += delegate
            {
                _settings.ActiveModel = "duo_real";
                _owner.ApplyScale();
                _owner.SaveAndSync();
            };
            ToolStripMenuItem duoChibiItem = new ToolStripMenuItem(en ? "Duo: Chao & Jing (Chibi Anime)" : "👥 双人同屏：超超 & 静静 (动漫Q版)");
            duoChibiItem.Checked = (_settings.ActiveModel == "duo_chibi");
            duoChibiItem.Click += delegate
            {
                _settings.ActiveModel = "duo_chibi";
                _owner.ApplyScale();
                _owner.SaveAndSync();
            };
            modelMenu.DropDownItems.Add(chaoRealItem);
            modelMenu.DropDownItems.Add(tripoItem);
            modelMenu.DropDownItems.Add(chaoItem);
            modelMenu.DropDownItems.Add(jingItem);
            modelMenu.DropDownItems.Add(new ToolStripSeparator());
            modelMenu.DropDownItems.Add(duoRealItem);
            modelMenu.DropDownItems.Add(duoChibiItem);
            _menu.Items.Add(modelMenu);

            // 3. Scale & Flip
            ToolStripMenuItem scaleMenu = new ToolStripMenuItem(en ? "Scale" : "窗口缩放");
            int[] scales = new int[] { 65, 85, 100, 125, 150 };
            for (int i = 0; i < scales.Length; i++)
            {
                int pct = scales[i];
                ToolStripMenuItem si = new ToolStripMenuItem(string.Format("{0}%", pct));
                si.Checked = (_settings.ScalePct == pct);
                si.Click += delegate
                {
                    _settings.ScalePct = pct;
                    _owner.ApplyScale();
                    _owner.SaveAndSync();
                };
                scaleMenu.DropDownItems.Add(si);
            }
            _menu.Items.Add(scaleMenu);

            // Performance (Quality)
            ToolStripMenuItem qualMenu = new ToolStripMenuItem(en ? "Performance (Quality)" : "性能画质");
            string[,] qualDefs = new string[,]
            {
                { "auto", "自动（按 GPU 选择）", "Auto (GPU detect)" },
                { "high", "高画质", "High" },
                { "medium", "中画质", "Medium" },
                { "low", "低画质（低配机）", "Low (weak GPU)" }
            };
            for (int qi = 0; qi < qualDefs.GetLength(0); qi++)
            {
                string qId = qualDefs[qi, 0];
                string qLbl = en ? qualDefs[qi, 2] : qualDefs[qi, 1];
                AddSubCheck(qualMenu, qLbl, _settings.QualityMode == qId, delegate
                {
                    _settings.QualityMode = qId;
                    _owner.SaveAndSync();
                });
            }
            _menu.Items.Add(qualMenu);

            AddCheckItem(
                en ? "Flip Horizontal" : "水平镜像翻转",
                _settings.FlipHorizontal,
                delegate
                {
                    _settings.FlipHorizontal = !_settings.FlipHorizontal;
                    _owner.SaveAndSync();
                });

            _menu.Items.Add(new ToolStripSeparator());

            // 3. Keyboard HUD & Stats Submenu
            ToolStripMenuItem kbMenu = new ToolStripMenuItem(en ? "Keyboard Visuals & Stats" : "键盘视觉与统计");
            AddSubCheck(kbMenu, en ? "Show 3D Mini Keyboard" : "显示 3D 迷你键盘", _settings.ShowKeyboard3D, delegate
            {
                _settings.ShowKeyboard3D = !_settings.ShowKeyboard3D;
                _owner.SaveAndSync();
            });
            AddSubCheck(kbMenu, en ? "Floating Key Badges" : "浮动按键徽章", _settings.ShowKeyBadges, delegate
            {
                _settings.ShowKeyBadges = !_settings.ShowKeyBadges;
                _owner.SaveAndSync();
            });
            AddSubCheck(kbMenu, en ? "Compact Key Strip" : "脚边紧凑键位条", _settings.ShowMiniKeyboard, delegate
            {
                _settings.ShowMiniKeyboard = !_settings.ShowMiniKeyboard;
                _owner.SaveAndSync();
            });
            AddSubCheck(kbMenu, en ? "Rainbow Marquee Glow" : "跑马灯彩虹流光", _settings.ShowMarquee, delegate
            {
                _settings.ShowMarquee = !_settings.ShowMarquee;
                _owner.SaveAndSync();
            });
            AddSubCheck(kbMenu, en ? "Today Keys & KPM" : "今日按键与 KPM", _settings.ShowStats, delegate
            {
                _settings.ShowStats = !_settings.ShowStats;
                _owner.SaveAndSync();
            });
            kbMenu.DropDownItems.Add(new ToolStripSeparator());
            ToolStripMenuItem resetStatsItem = new ToolStripMenuItem(
                en ? string.Format("Reset Today Count ({0})", _settings.TodayKeys)
                   : string.Format("重置今日计数 ({0})", _settings.TodayKeys));
            resetStatsItem.Click += delegate { _owner.ResetStats(); };
            kbMenu.DropDownItems.Add(resetStatsItem);
            _menu.Items.Add(kbMenu);

            // 4. Interactions Submenu
            ToolStripMenuItem fxMenu = new ToolStripMenuItem(en ? "Interactions & Easter Eggs" : "情绪与彩蛋互动");
            AddSubCheck(fxMenu, en ? "Head Petting (Hearts/Stars)" : "摸头互动（爱心/星星）", _settings.EnablePetting, delegate
            {
                _settings.EnablePetting = !_settings.EnablePetting;
                _owner.SaveAndSync();
            });
            AddSubCheck(fxMenu, en ? "Fast Mouse Shake (Excited)" : "快晃鼠标激动态", _settings.EnableHunting, delegate
            {
                _settings.EnableHunting = !_settings.EnableHunting;
                _owner.SaveAndSync();
            });
            AddSubCheck(fxMenu, en ? "Idle Sleep (Zzz)" : "闲置打瞌睡 (Zzz)", _settings.EnableSleep, delegate
            {
                _settings.EnableSleep = !_settings.EnableSleep;
                _owner.SaveAndSync();
            });
            AddSubCheck(fxMenu, en ? "Drag Dangle Physics" : "拖拽惯性晃动", _settings.EnableDragPhysics, delegate
            {
                _settings.EnableDragPhysics = !_settings.EnableDragPhysics;
                _owner.SaveAndSync();
            });
            _menu.Items.Add(fxMenu);

            // 5. Interactive Stories & 3D Action Showcase Submenu
            ToolStripMenuItem storyMenu = new ToolStripMenuItem(en ? "Interactive Stories & Actions" : "互动剧情与动作秀");
            AddSubCheck(storyMenu, en ? "Auto Story Triggers" : "开启自动随机互动", _settings.EnableStories, delegate
            {
                _settings.EnableStories = !_settings.EnableStories;
                _owner.SaveAndSync();
            });

            ToolStripMenuItem freqMenu = new ToolStripMenuItem(en ? "Random Frequency" : "随机互动频率");
            string[,] freqDefs = new string[,]
            {
                { "lively", "高频活跃 (45-110s)", "Lively (45-110s)" },
                { "normal", "标准随机 (1.5-4m)", "Normal (1.5-4m)" },
                { "quiet", "安静陪伴 (4-8m)", "Quiet (4-8m)" }
            };
            for (int fi = 0; fi < freqDefs.GetLength(0); fi++)
            {
                string fId = freqDefs[fi, 0];
                string fLbl = en ? freqDefs[fi, 2] : freqDefs[fi, 1];
                AddSubCheck(freqMenu, fLbl, _settings.StoryFrequency == fId, delegate
                {
                    _settings.StoryFrequency = fId;
                    _owner.SaveAndSync();
                });
            }
            storyMenu.DropDownItems.Add(freqMenu);

            ToolStripMenuItem randStoryItem = new ToolStripMenuItem(en ? "Trigger Random Scenario" : "🎲 随机来一段互动");
            randStoryItem.Click += delegate { _owner.TriggerStoryCommand("random", null, null); };
            storyMenu.DropDownItems.Add(randStoryItem);

            ToolStripMenuItem catalogStoryItem = new ToolStripMenuItem(en ? "Story Book & Coverage" : "📖 剧目目录 & 覆盖率");
            catalogStoryItem.Click += delegate { _owner.TriggerStoryCommand("openCatalog", null, null); };
            storyMenu.DropDownItems.Add(catalogStoryItem);

            ToolStripMenuItem duoSubMenu = new ToolStripMenuItem(en ? "Duo Choreography" : "👥 双人联动动作秀");
            string[,] duoDefs = new string[,]
            {
                { "duo_street_battle", "双人街舞 Battle", "Desk Dance Battle" },
                { "duo_court_cheer", "绝杀投篮+鼓掌", "3-Pointer & Applause" },
                { "duo_boss_panic", "老板来了双人急诊", "Boss Alert Panic" },
                { "duo_overtime_ko", "加班双双破防", "Overtime Double KO" },
                { "duo_tag_boxing", "双人组合拳打Bug", "Tag-Team Bug Boxing" },
                { "duo_greet_sync", "双搭子元气迎宾", "Double Welcome Wave" },
                { "duo_grind_sprint", "双倍搬砖狂飙", "2x Grind Sprint" },
                { "duo_banter_comedy", "静静吐槽vs超超搞怪", "Sassy Rant vs Goofy" }
            };
            for (int di = 0; di < duoDefs.GetLength(0); di++)
            {
                string duoId = duoDefs[di, 0];
                string duoTitle = en ? duoDefs[di, 2] : duoDefs[di, 1];
                ToolStripMenuItem dItem = new ToolStripMenuItem(duoTitle);
                dItem.Click += delegate { _owner.TriggerStoryCommand("playDuoChoreo", null, duoId); };
                duoSubMenu.DropDownItems.Add(dItem);
            }
            storyMenu.DropDownItems.Add(duoSubMenu);

            ToolStripMenuItem clipSubMenu = new ToolStripMenuItem(en ? "Solo 3D Action Showcase" : "🕺 单人 3D 动作秀");
            string[,] clipDefs = new string[,]
            {
                { "basketball_shot", "招牌投篮", "Jump Shot" },
                { "crossover_dribble", "胯下运球", "Crossover Dribble" },
                { "dance_01", "元气街舞", "Street Dance" },
                { "dance_03", "律动摇摆", "Groove Dance" },
                { "clap", "热烈鼓掌", "Big Applause" },
                { "greet_02", "热情挥手", "Warm Greeting" },
                { "box_01", "拳击热身", "Shadow Box" },
                { "box_02", "组合重拳", "Combo Punch" },
                { "fire", "火力全开", "Fired Up" },
                { "dig", "疯狂搬砖", "Grind Mode" },
                { "defeat_03", "加班破防", "Overtime KO" },
                { "complain_02", "叉腰吐槽", "Sassy Rant" },
                { "frustrated_02", "崩溃抓狂", "Bug Panic" },
                { "afraid", "老板来了", "Boss Alert" },
                { "cry", "委屈哭哭", "Dramatic Cry" },
                { "freaky", "放飞搞怪", "Goofy Vibe" }
            };
            for (int ci = 0; ci < clipDefs.GetLength(0); ci++)
            {
                string clipId = clipDefs[ci, 0];
                string clipTitle = en ? clipDefs[ci, 2] : clipDefs[ci, 1];
                ToolStripMenuItem cItem = new ToolStripMenuItem(clipTitle);
                cItem.Click += delegate { _owner.TriggerStoryCommand("playClip", clipId, null); };
                clipSubMenu.DropDownItems.Add(cItem);
            }
            storyMenu.DropDownItems.Add(clipSubMenu);

            storyMenu.DropDownItems.Add(new ToolStripSeparator());
            ToolStripMenuItem resetStoryItem = new ToolStripMenuItem(en ? "Reset Story Progress" : "重置剧情进度");
            resetStoryItem.Click += delegate { _owner.TriggerStoryCommand("resetProgress", null, null); };
            storyMenu.DropDownItems.Add(resetStoryItem);
            _menu.Items.Add(storyMenu);

            _menu.Items.Add(new ToolStripSeparator());

            // 5. Actions & Language
            ToolStripMenuItem demoItem = new ToolStripMenuItem(en ? "Demo Burst" : "演示连击特效");
            demoItem.Click += delegate { _owner.TriggerDemoBurst(); };
            _menu.Items.Add(demoItem);

            ToolStripMenuItem resetPosItem = new ToolStripMenuItem(en ? "Reset Position" : "重置到右下角");
            resetPosItem.Click += delegate { _owner.ResetPosition(); };
            _menu.Items.Add(resetPosItem);

            ToolStripMenuItem langMenu = new ToolStripMenuItem(en ? "Language / 语言" : "语言 / Language");
            ToolStripMenuItem zhItem = new ToolStripMenuItem("简体中文");
            zhItem.Checked = !en;
            zhItem.Click += delegate { _settings.IsEnglish = false; _owner.SaveAndSync(); };
            ToolStripMenuItem enItem = new ToolStripMenuItem("English");
            enItem.Checked = en;
            enItem.Click += delegate { _settings.IsEnglish = true; _owner.SaveAndSync(); };
            langMenu.DropDownItems.Add(zhItem);
            langMenu.DropDownItems.Add(enItem);
            _menu.Items.Add(langMenu);

            _menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem quitItem = new ToolStripMenuItem(en ? "Quit Jingjing" : "退出");
            quitItem.Click += delegate { _owner.QuitApp(); };
            _menu.Items.Add(quitItem);
        }

        private void AddCheckItem(string text, bool isChecked, EventHandler onClick)
        {
            ToolStripMenuItem item = new ToolStripMenuItem(text);
            item.Checked = isChecked;
            item.Click += onClick;
            _menu.Items.Add(item);
        }

        private static void AddSubCheck(ToolStripMenuItem parent, string text, bool isChecked, EventHandler onClick)
        {
            ToolStripMenuItem item = new ToolStripMenuItem(text);
            item.Checked = isChecked;
            item.Click += onClick;
            parent.DropDownItems.Add(item);
        }

        public void Dispose()
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _menu.Dispose();
        }
    }
}
