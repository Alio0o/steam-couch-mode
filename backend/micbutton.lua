-- Press the DualSense mic button in a game to take a Steam screenshot.
--
-- Steam Input has no layout that applies to every game, so the plugin reads
-- the controller itself. Windows lets several programs read a HID controller
-- at once, so Steam and the game keep working as before. Reads use
-- overlapped I/O and never wait: each poll() takes the reports that arrived
-- since the last one. On a press, the screenshot keys from Steam's settings
-- (F12 unless changed) are sent like a keyboard press.
--
-- Over Bluetooth the DualSense starts in a short report without the mic
-- button. Reading its calibration (feature report 0x05) switches it to the
-- full report, the same thing Steam and SDL do; it stays that way until the
-- controller disconnects.
local win32 = require("win32")
local settings = require("settings")
local logger = require("logger")
local shortcut = require("shortcut")

local M = {}

-- DualSense and DualSense Edge, over Bluetooth and over USB.
local MATCHES = { "vid&0002054c_pid&0ce6", "vid&0002054c_pid&0df2", "vid_054c&pid_0ce6", "vid_054c&pid_0df2" }
local HID_INTERFACE = "4D1E55B2-F16F-11CF-88CB-001111000030"
local BLUETOOTH_SERVICE = "00001124-0000-1000-8000-00805f9b34fb"

local REPORT_SIZE = { bluetooth = 78, usb = 64 }
local FULL_REPORT_BT, REPORT_USB = 0x31, 0x01
local PS_BIT, MIC_BIT = 0x01, 0x04 -- third button byte: PS 0x01, touchpad 0x02, mic 0x04
local CALIBRATION_REPORT, CALIBRATION_SIZE = 0x05, 41

local GENERIC_READ, GENERIC_WRITE = 0x80000000, 0x40000000
local FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING = 1, 2, 3
local FILE_FLAG_OVERLAPPED = 0x40000000
local STATUS_PENDING = 0x103
local CR_SUCCESS = 0
local INPUT_BUFFERS = 64       -- about 130 ms of reports, more than one poll apart
local MAX_READS_PER_POLL = 256
local FIND_RETRY_MS = 2000
local FULL_RETRY_MS = 5000

local device = nil   -- the open controller, see open()
local retired = {}   -- read buffers of closed handles, kept until Windows is done with them
local find_at = 0

local function invalid(handle)
    return handle == nil or win32.ffi.cast("intptr_t", handle) == -1
end

-- Device paths of the connected DualSense controllers.
function M.find()
    local ffi, cfgmgr = win32.ffi, win32.cfgmgr
    local guid = win32.guid(HID_INTERFACE)
    local length = ffi.new("uint32_t[1]")
    if cfgmgr.CM_Get_Device_Interface_List_SizeW(length, guid, nil, 0) ~= CR_SUCCESS then return {} end
    local list = ffi.new("uint16_t[?]", length[0] + 1)
    if cfgmgr.CM_Get_Device_Interface_ListW(guid, nil, list, length[0], 0) ~= CR_SUCCESS then return {} end

    local paths, i = {}, 0
    while i < length[0] and list[i] ~= 0 do
        local start = i
        while list[i] ~= 0 do i = i + 1 end
        local path = win32.narrow(list + start, i - start)
        local lower = path:lower()
        for _, match in ipairs(MATCHES) do
            if lower:find(match, 1, true) then paths[#paths + 1] = path; break end
        end
        i = i + 1
    end
    return paths
end

local function open(path)
    local ffi, k32 = win32.ffi, win32.kernel32
    local share = FILE_SHARE_READ + FILE_SHARE_WRITE
    local wide = win32.wide(path)
    -- Write access is only needed to ask for the full report.
    local handle = k32.CreateFileW(wide, GENERIC_READ + GENERIC_WRITE, share, nil, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nil)
    if invalid(handle) then
        handle = k32.CreateFileW(wide, GENERIC_READ, share, nil, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nil)
    end
    if invalid(handle) then return nil end
    win32.hid.HidD_SetNumInputBuffers(handle, INPUT_BUFFERS)
    local bluetooth = path:lower():find(BLUETOOTH_SERVICE, 1, true) ~= nil
    local size = bluetooth and REPORT_SIZE.bluetooth or REPORT_SIZE.usb
    return {
        handle = handle,
        path = path,
        bluetooth = bluetooth,
        size = size,
        buffer = ffi.new("uint8_t[?]", size),
        overlapped = ffi.new("COUCH_OVERLAPPED"),
        got = ffi.new("uint32_t[1]"),
        pending = false,
        full_asked_at = nil,
        down = false,
        pressed = false,
    }
end

local function close(reason)
    if not device then return end
    local k32 = win32.kernel32
    if device.pending then
        k32.CancelIoEx(device.handle, device.overlapped)
        -- Waits for the cancelled read to finish, which is immediate.
        k32.GetOverlappedResult(device.handle, device.overlapped, device.got, 1)
        retired[#retired + 1] = device
    end
    k32.CloseHandle(device.handle)
    if reason then logger:info("DualSense closed: " .. reason) end
    device = nil
    find_at = win32.now_ms() + FIND_RETRY_MS
end
M.close = close

-- Over Bluetooth: ask for the full report (see the top of this file).
local function ask_full_report(now)
    if device.full_asked_at and now - device.full_asked_at < FULL_RETRY_MS then return end
    device.full_asked_at = now
    local report = win32.ffi.new("uint8_t[?]", CALIBRATION_SIZE)
    report[0] = CALIBRATION_REPORT
    local ok = win32.hid.HidD_GetFeature(device.handle, report, CALIBRATION_SIZE) ~= 0
    logger:info("DualSense asked for the full report: " .. (ok and "ok" or "failed"))
end

-- The mic button state from one report, or nil when the report has none.
-- With PS held it counts as up: PS + mic is Steam's own chord (the Guide
-- Button Chord layout), so the plugin stays out of it.
function M.mic_down(bluetooth, report, length)
    local id, buttons = report[0], nil
    if bluetooth then
        if id == FULL_REPORT_BT and length >= 12 then buttons = report[11] end
    elseif id == REPORT_USB and length >= 11 then
        buttons = report[10]
    end
    if not buttons then return nil end
    return bit.band(buttons, MIC_BIT) ~= 0 and bit.band(buttons, PS_BIT) == 0
end

local function on_report(now, length)
    local down = M.mic_down(device.bluetooth, device.buffer, length)
    if down == nil then
        if device.bluetooth and device.buffer[0] == 0x01 then ask_full_report(now) end
        return
    end
    if down and not device.down then device.pressed = true end
    device.down = down
end

-- Takes every report that has arrived. False when the controller is gone.
local function drain(now)
    local k32 = win32.kernel32
    local ov = device.overlapped
    for _ = 1, MAX_READS_PER_POLL do
        if device.pending then
            if k32.GetOverlappedResult(device.handle, ov, device.got, 0) == 0 then
                return tonumber(ov.Internal) == STATUS_PENDING
            end
            device.pending = false
            on_report(now, device.got[0])
        end
        ov.Internal, ov.InternalHigh, ov.Offset, ov.OffsetHigh = 0, 0, 0, 0
        if k32.ReadFile(device.handle, device.buffer, device.size, device.got, ov) ~= 0 then
            on_report(now, device.got[0])
        elseif tonumber(ov.Internal) == STATUS_PENDING then
            device.pending = true
        else
            return false
        end
    end
    return true
end

local function screenshot(config)
    local keys = settings.parse_keys(config.screenshot_keys)
    local sent = shortcut.send_keys(keys)
    if sent == #keys * 2 then
        logger:info("Screenshot keys sent: " .. config.screenshot_keys)
        return "screenshot"
    end
    logger:warn("Screenshot keys blocked by Windows (" .. sent .. " of " .. (#keys * 2) .. " key events)")
    return "blocked"
end

-- Returns "off", "idle" (no DualSense), "ok", or the result of a screenshot.
function M.poll()
    local config = settings.get()
    if not config.mic_screenshot or not win32.available then
        close()
        return "off"
    end
    local now = win32.now_ms()
    if not device then
        if now < find_at then return "idle" end
        find_at = now + FIND_RETRY_MS
        for _, path in ipairs(M.find()) do
            device = open(path)
            if device then
                logger:info("DualSense opened" .. (device.bluetooth and " (Bluetooth)" or " (USB)"))
                break
            end
        end
        if not device then return "idle" end
    end

    if not drain(now) then
        close("the controller stopped answering")
        return "idle"
    end
    if device.pressed then
        device.pressed = false
        return screenshot(config)
    end
    return "ok"
end

return M
