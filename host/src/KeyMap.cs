using System.Collections.Generic;

namespace JingjingPet
{
    internal sealed class KeyInfo
    {
        public string Code;
        public string Label;
        public string Hand;

        public KeyInfo(string code, string label, string hand)
        {
            Code = code;
            Label = label;
            Hand = hand;
        }
    }

    internal static class KeyMap
    {
        private static readonly Dictionary<ushort, KeyInfo> BaseScanMap = new Dictionary<ushort, KeyInfo>
        {
            { 0x01, new KeyInfo("Escape", "Esc", "left") },
            { 0x02, new KeyInfo("Digit1", "1", "left") },
            { 0x03, new KeyInfo("Digit2", "2", "left") },
            { 0x04, new KeyInfo("Digit3", "3", "left") },
            { 0x05, new KeyInfo("Digit4", "4", "left") },
            { 0x06, new KeyInfo("Digit5", "5", "left") },
            { 0x07, new KeyInfo("Digit6", "6", "right") },
            { 0x08, new KeyInfo("Digit7", "7", "right") },
            { 0x09, new KeyInfo("Digit8", "8", "right") },
            { 0x0A, new KeyInfo("Digit9", "9", "right") },
            { 0x0B, new KeyInfo("Digit0", "0", "right") },
            { 0x0C, new KeyInfo("Minus", "-", "right") },
            { 0x0D, new KeyInfo("Equal", "=", "right") },
            { 0x0E, new KeyInfo("Backspace", "⌫", "right") },
            { 0x0F, new KeyInfo("Tab", "Tab", "left") },
            { 0x10, new KeyInfo("KeyQ", "Q", "left") },
            { 0x11, new KeyInfo("KeyW", "W", "left") },
            { 0x12, new KeyInfo("KeyE", "E", "left") },
            { 0x13, new KeyInfo("KeyR", "R", "left") },
            { 0x14, new KeyInfo("KeyT", "T", "left") },
            { 0x15, new KeyInfo("KeyY", "Y", "right") },
            { 0x16, new KeyInfo("KeyU", "U", "right") },
            { 0x17, new KeyInfo("KeyI", "I", "right") },
            { 0x18, new KeyInfo("KeyO", "O", "right") },
            { 0x19, new KeyInfo("KeyP", "P", "right") },
            { 0x1A, new KeyInfo("BracketLeft", "[", "right") },
            { 0x1B, new KeyInfo("BracketRight", "]", "right") },
            { 0x1C, new KeyInfo("Enter", "Enter", "right") },
            { 0x1D, new KeyInfo("ControlLeft", "Ctrl", "left") },
            { 0x1E, new KeyInfo("KeyA", "A", "left") },
            { 0x1F, new KeyInfo("KeyS", "S", "left") },
            { 0x20, new KeyInfo("KeyD", "D", "left") },
            { 0x21, new KeyInfo("KeyF", "F", "left") },
            { 0x22, new KeyInfo("KeyG", "G", "left") },
            { 0x23, new KeyInfo("KeyH", "H", "right") },
            { 0x24, new KeyInfo("KeyJ", "J", "right") },
            { 0x25, new KeyInfo("KeyK", "K", "right") },
            { 0x26, new KeyInfo("KeyL", "L", "right") },
            { 0x27, new KeyInfo("Semicolon", ";", "right") },
            { 0x28, new KeyInfo("Quote", "'", "right") },
            { 0x29, new KeyInfo("Backquote", "`", "left") },
            { 0x2A, new KeyInfo("ShiftLeft", "⇧ L", "left") },
            { 0x2B, new KeyInfo("Backslash", "\\", "right") },
            { 0x2C, new KeyInfo("KeyZ", "Z", "left") },
            { 0x2D, new KeyInfo("KeyX", "X", "left") },
            { 0x2E, new KeyInfo("KeyC", "C", "left") },
            { 0x2F, new KeyInfo("KeyV", "V", "left") },
            { 0x30, new KeyInfo("KeyB", "B", "left") },
            { 0x31, new KeyInfo("KeyN", "N", "right") },
            { 0x32, new KeyInfo("KeyM", "M", "right") },
            { 0x33, new KeyInfo("Comma", ",", "right") },
            { 0x34, new KeyInfo("Period", ".", "right") },
            { 0x35, new KeyInfo("Slash", "/", "right") },
            { 0x36, new KeyInfo("ShiftRight", "⇧ R", "right") },
            { 0x38, new KeyInfo("AltLeft", "Alt", "left") },
            { 0x39, new KeyInfo("Space", "Space", "center") },
            { 0x3A, new KeyInfo("CapsLock", "Caps", "left") },
            { 0x3B, new KeyInfo("F1", "F1", "left") },
            { 0x3C, new KeyInfo("F2", "F2", "left") },
            { 0x3D, new KeyInfo("F3", "F3", "left") },
            { 0x3E, new KeyInfo("F4", "F4", "left") },
            { 0x3F, new KeyInfo("F5", "F5", "left") },
            { 0x40, new KeyInfo("F6", "F6", "left") },
            { 0x41, new KeyInfo("F7", "F7", "right") },
            { 0x42, new KeyInfo("F8", "F8", "right") },
            { 0x43, new KeyInfo("F9", "F9", "right") },
            { 0x44, new KeyInfo("F10", "F10", "right") },
            { 0x57, new KeyInfo("F11", "F11", "right") },
            { 0x58, new KeyInfo("F12", "F12", "right") },
        };

        private static readonly Dictionary<ushort, KeyInfo> ExtendedScanMap = new Dictionary<ushort, KeyInfo>
        {
            { 0x1C, new KeyInfo("NumpadEnter", "Enter", "right") },
            { 0x1D, new KeyInfo("ControlRight", "Ctrl R", "right") },
            { 0x38, new KeyInfo("AltRight", "Alt R", "right") },
            { 0x47, new KeyInfo("Home", "Home", "right") },
            { 0x48, new KeyInfo("ArrowUp", "↑", "right") },
            { 0x49, new KeyInfo("PageUp", "PgUp", "right") },
            { 0x4B, new KeyInfo("ArrowLeft", "←", "right") },
            { 0x4D, new KeyInfo("ArrowRight", "→", "right") },
            { 0x4F, new KeyInfo("End", "End", "right") },
            { 0x50, new KeyInfo("ArrowDown", "↓", "right") },
            { 0x51, new KeyInfo("PageDown", "PgDn", "right") },
            { 0x52, new KeyInfo("Insert", "Ins", "right") },
            { 0x53, new KeyInfo("Delete", "Del", "right") },
            { 0x5B, new KeyInfo("MetaLeft", "Win", "left") },
            { 0x5C, new KeyInfo("MetaRight", "Win R", "right") },
        };

        public static KeyInfo Resolve(ushort makeCode, bool isE0, ushort vkey)
        {
            KeyInfo info;
            if (isE0 && ExtendedScanMap.TryGetValue(makeCode, out info))
            {
                return info;
            }
            if (!isE0 && BaseScanMap.TryGetValue(makeCode, out info))
            {
                return info;
            }
            if (vkey >= 0x41 && vkey <= 0x5A)
            {
                string ch = ((char)vkey).ToString();
                return new KeyInfo("Key" + ch, ch, "center");
            }
            if (vkey >= 0x30 && vkey <= 0x39)
            {
                string d = ((char)vkey).ToString();
                return new KeyInfo("Digit" + d, d, "center");
            }
            if (vkey == 0x20) return new KeyInfo("Space", "Space", "center");
            if (vkey == 0x0D) return new KeyInfo("Enter", "Enter", "right");
            if (vkey == 0x08) return new KeyInfo("Backspace", "⌫", "right");
            return null;
        }
    }
}
