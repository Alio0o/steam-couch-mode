-- Is Xbox Game Bar the window in front?
--
-- Game Bar opens as its own window in front of Big Picture. Steam still
-- reads the controller in the background (Windows lists steam.exe under
-- GameInput BackgroundInput), so without help both would move at once.
-- The frontend asks here on a short timer and ignores the controller in
-- Big Picture while this says yes.
--
-- Game Bar comes up in one of two ways (both seen on Ali's PC, 2026-12-28):
-- * a window of explorer.exe whose app id (AppUserModelID, kept in the
--   window's property store) is Microsoft.XboxGamingOverlay_...!App;
-- * in Windows' Xbox mode, a full-screen window of ShellHost.exe, the
--   Windows shell's own UI host. Its other screens (quick settings,
--   notifications) are also used with the controller, so they count too.
local win32 = require("win32")
local shortcut = require("shortcut")

local M = {}

local GAME_BAR_PREFIX = "microsoft.xboxgamingoverlay_"
local VT_LPWSTR = 31
local COINIT_MULTITHREADED = 0x0

local ffi = win32.ffi
local IID_IPropertyStore, PKEY_AppUserModel_ID
if win32.available then
    IID_IPropertyStore = ffi.new("COUCH_GUID", { 0x886D8EEB, 0x8CF2, 0x4446, { 0x8D, 0x02, 0xCD, 0xBA, 0x1D, 0xBD, 0xCF, 0x99 } })
    PKEY_AppUserModel_ID = ffi.new("COUCH_PROPERTYKEY", { { 0x9F4C2855, 0x9F79, 0x4B39, { 0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3 } }, 5 })
end

-- The app id of a window, lower case, or "" when it has none.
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

-- The answer only changes when another window comes to the front.
local last_window, last_answer = nil, false

function M.in_front()
    local window = win32.user32.GetForegroundWindow()
    if window == nil then
        last_window, last_answer = nil, false
        return false
    end
    local key = tonumber(ffi.cast("uintptr_t", window))
    if key ~= last_window then
        last_window = key
        -- The property store is a COM object, so COM is set up for the call.
        local hr = win32.ole32.CoInitializeEx(nil, COINIT_MULTITHREADED)
        local ok, id = pcall(app_id, window)
        if hr >= 0 then win32.ole32.CoUninitialize() end
        if not ok then
            last_window = nil -- try again next time
            error(id, 0)
        end
        last_answer = id:sub(1, #GAME_BAR_PREFIX) == GAME_BAR_PREFIX
            or shortcut.foreground_exe() == "shellhost.exe"
    end
    return last_answer
end

return M
