-- Is Xbox Game Bar open?
--
-- Game Bar shows itself over Big Picture, but Steam still reads the
-- controller in the background (Windows lists steam.exe under GameInput
-- BackgroundInput), so without help both would move at once. The frontend
-- asks here on a short timer and ignores the controller in Big Picture while
-- this says yes.
--
-- Game Bar's UI is a full-screen ApplicationFrameWindow of explorer.exe whose
-- app id (AppUserModelID, kept in the window's property store) is
-- Microsoft.XboxGamingOverlay_...!App. The window stays around when Game Bar
-- closes; Windows then only cloaks it (DWM "cloaked by the shell"). Measured
-- on Ali's PC (2026-12-28): open = not cloaked, closed = cloaked. Opened
-- without the focus, the open window keeps WS_EX_NOACTIVATE and z-band 4,
-- the same as the closed one, so neither tells open from closed. Being the
-- window in front is not a usable signal: in Xbox mode Game Bar can stay open
-- while the focus goes back to Big Picture or the game.
local win32 = require("win32")

local M = {}

local GAME_BAR_PREFIX = "microsoft.xboxgamingoverlay_"
local VT_LPWSTR = 31
local COINIT_MULTITHREADED = 0x0
local DWMWA_CLOAKED = 14
local RESCAN_MS = 2000 -- how often to look for the window while it is missing

local ffi = win32.ffi
local IID_IPropertyStore, PKEY_AppUserModel_ID, FRAME_CLASS
if win32.available then
    IID_IPropertyStore = ffi.new("COUCH_GUID", { 0x886D8EEB, 0x8CF2, 0x4446, { 0x8D, 0x02, 0xCD, 0xBA, 0x1D, 0xBD, 0xCF, 0x99 } })
    PKEY_AppUserModel_ID = ffi.new("COUCH_PROPERTYKEY", { { 0x9F4C2855, 0x9F79, 0x4B39, { 0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3 } }, 5 })
    FRAME_CLASS = win32.wide("ApplicationFrameWindow")
end

-- The app id of a window, lower case, or "" when it has none. Needs COM.
local function app_id(window)
    local store = ffi.new("COUCH_IPropertyStore*[1]")
    if win32.shell32.SHGetPropertyStoreForWindow(window, IID_IPropertyStore, ffi.cast("void**", store)) < 0
        or store[0] == nil then
        return ""
    end
    local s = store[0]
    local value = ffi.new("COUCH_PROPVARIANT")
    local id = ""
    if s.lpVtbl.GetValue(s, PKEY_AppUserModel_ID, value) >= 0 then
        if value.vt == VT_LPWSTR and value.pwszVal ~= nil then
            id = win32.narrow(value.pwszVal, 256):lower()
        end
        win32.ole32.PropVariantClear(value)
    end
    s.lpVtbl.Release(s)
    return id
end
M.app_id = app_id

-- Looks through the top-level ApplicationFrameWindows for Game Bar's.
local function find_window()
    local hr = win32.ole32.CoInitializeEx(nil, COINIT_MULTITHREADED)
    local ok, found = pcall(function()
        local window = win32.user32.FindWindowExW(nil, nil, FRAME_CLASS, nil)
        while window ~= nil do
            if app_id(window):sub(1, #GAME_BAR_PREFIX) == GAME_BAR_PREFIX then return window end
            window = win32.user32.FindWindowExW(nil, window, FRAME_CLASS, nil)
        end
        return nil
    end)
    if hr >= 0 then win32.ole32.CoUninitialize() end
    if not ok then error(found, 0) end
    return found
end
M.find_window = find_window

local function shown(window)
    if win32.user32.IsWindowVisible(window) == 0 then return false end
    local cloaked = ffi.new("uint32_t[1]")
    if win32.dwmapi.DwmGetWindowAttribute(window, DWMWA_CLOAKED, cloaked, 4) < 0 then return false end
    return cloaked[0] == 0
end
M.shown = shown

-- Windows' on-screen keyboard (opened from Game Bar, or the touch keyboard,
-- emoji and clipboard panels) is a CoreWindow of TextInputHost.exe titled
-- "Windows Input Experience", also cloaked while hidden. While it shows,
-- the controller drives the keyboard, so Big Picture ignores it too. The
-- keys it types still reach Steam, as keyboard input.
local PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
local CORE_CLASS = win32.available and win32.wide("Windows.UI.Core.CoreWindow") or nil

local function exe_of(window)
    local pid = ffi.new("uint32_t[1]")
    win32.user32.GetWindowThreadProcessId(window, pid)
    if pid[0] == 0 then return "" end
    local process = win32.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid[0])
    if process == nil then return "" end
    local path = ffi.new("uint16_t[1024]")
    local size = ffi.new("uint32_t[1]", 1024)
    local ok = win32.kernel32.QueryFullProcessImageNameW(process, 0, path, size)
    win32.kernel32.CloseHandle(process)
    if ok == 0 then return "" end
    return (win32.narrow(path, size[0]):match("([^\\]+)$") or ""):lower()
end

local function find_keyboard()
    local window = win32.user32.FindWindowExW(nil, nil, CORE_CLASS, nil)
    while window ~= nil do
        if exe_of(window) == "textinputhost.exe" then return window end
        window = win32.user32.FindWindowExW(nil, window, CORE_CLASS, nil)
    end
    return nil
end
M.find_keyboard = find_keyboard

-- Keeps one window found by `find`, looking again (at most every
-- RESCAN_MS) while it is missing or gone.
local function tracker(find)
    local window, next_scan = nil, 0
    return function()
        if window ~= nil and win32.user32.IsWindow(window) == 0 then window = nil end
        if window == nil then
            local now = tonumber(win32.kernel32.GetTickCount64())
            if now < next_scan then return nil end
            next_scan = now + RESCAN_MS
            window = find()
        end
        return window
    end
end

local game_bar = tracker(find_window)
local keyboard = tracker(find_keyboard)

-- "gamebar", "keyboard" or nil: what is showing over Big Picture.
function M.showing()
    local bar = game_bar()
    if bar ~= nil and shown(bar) then return "gamebar" end
    local keys = keyboard()
    if keys ~= nil and shown(keys) then return "keyboard" end
    return nil
end

return M
