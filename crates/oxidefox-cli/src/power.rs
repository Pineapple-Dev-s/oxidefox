//! Whether the computer runs on battery, for the HUD's battery mode.
//!
//! A web extension cannot know it (Firefox turned `navigator.getBattery`
//! off for privacy), so the launcher reads it from the system and serves it
//! as `browser.power.get`: on Windows one `GetSystemPowerStatus` call (which
//! also tells whether Windows' own *Battery saver* is on), on Linux the
//! files of `/sys/class/power_supply`. Elsewhere it is unknown.

use oxidefox_protocol::Json;

/// The power state as far as the system tells it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Power {
    /// Whether the state is known at all (a desktop without a battery is
    /// known: plugged in).
    pub known: bool,
    /// Running on battery right now.
    pub on_battery: bool,
    /// Charge left, 0–100, when there is a battery.
    pub percent: Option<u8>,
    /// Windows' Battery saver (or energy saver) is on.
    pub saver: bool,
}

impl Power {
    /// `{known, onBattery, percent, saver}` for the daemon.
    pub fn to_json(self) -> Json {
        Json::obj(vec![
            ("known", Json::Bool(self.known)),
            ("onBattery", Json::Bool(self.on_battery)),
            (
                "percent",
                self.percent
                    .map_or(Json::Null, |p| Json::Number(f64::from(p))),
            ),
            ("saver", Json::Bool(self.saver)),
        ])
    }
}

/// Windows' `SYSTEM_POWER_STATUS` fields made sense of: `ac` 0 is battery,
/// 1 plugged in, 255 unknown; `flag` 128 means no battery; `percent` 255 is
/// unknown; `status` bit 0 is Battery saver.
pub fn from_win32(ac: u8, flag: u8, percent: u8, status: u8) -> Power {
    let no_battery = flag == 128;
    Power {
        known: ac != 255 || no_battery,
        on_battery: ac == 0 && !no_battery,
        percent: if no_battery || percent > 100 {
            None
        } else {
            Some(percent)
        },
        saver: status & 1 == 1,
    }
}

/// One entry of `/sys/class/power_supply`: its `type`, `online`, `status`
/// and `capacity` files (missing ones are empty).
#[derive(Debug, Clone, Default)]
pub struct Supply {
    /// `Mains`, `Battery`, `USB`…
    pub kind: String,
    /// `1` when a mains or USB supply is connected.
    pub online: String,
    /// A battery's `Charging`, `Discharging`, `Full`, `Not charging`.
    pub status: String,
    /// A battery's charge, 0–100.
    pub capacity: String,
}

/// The power state out of the supplies Linux lists. On battery when a
/// battery discharges and no mains or USB supply is online; peripherals'
/// batteries (a mouse, scope `Device`) are not in this list's `Battery`
/// type with a `Discharging` status when the laptop is plugged in, and a
/// plugged supply wins anyway.
pub fn from_supplies(supplies: &[Supply]) -> Power {
    let plugged = supplies
        .iter()
        .any(|s| matches!(s.kind.trim(), "Mains" | "USB" | "USB_C") && s.online.trim() == "1");
    let batteries: Vec<&Supply> = supplies
        .iter()
        .filter(|s| s.kind.trim() == "Battery")
        .collect();
    let discharging = batteries.iter().any(|b| b.status.trim() == "Discharging");
    let percent = batteries
        .iter()
        .find_map(|b| b.capacity.trim().parse::<u8>().ok())
        .filter(|p| *p <= 100);
    Power {
        known: !supplies.is_empty(),
        on_battery: discharging && !plugged,
        percent,
        saver: false,
    }
}

/// The current power state.
#[cfg_attr(windows, allow(unsafe_code))] // one Win32 call, see SAFETY below
pub fn current() -> Power {
    #[cfg(windows)]
    {
        #[repr(C)]
        #[derive(Default)]
        #[allow(dead_code)] // the layout needs every field; the times are unused
        struct SystemPowerStatus {
            ac_line_status: u8,
            battery_flag: u8,
            battery_life_percent: u8,
            system_status_flag: u8,
            battery_life_time: u32,
            battery_full_life_time: u32,
        }
        extern "system" {
            fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
        }
        let mut status = SystemPowerStatus::default();
        // SAFETY: `status` is a SYSTEM_POWER_STATUS (four bytes, two DWORDs,
        // C layout) that the call only writes into.
        if unsafe { GetSystemPowerStatus(&mut status) } == 0 {
            return Power::default();
        }
        from_win32(
            status.ac_line_status,
            status.battery_flag,
            status.battery_life_percent,
            status.system_status_flag,
        )
    }
    #[cfg(target_os = "linux")]
    {
        let read = |dir: &std::path::Path, name: &str| {
            std::fs::read_to_string(dir.join(name)).unwrap_or_default()
        };
        let supplies: Vec<Supply> = std::fs::read_dir("/sys/class/power_supply")
            .map(|entries| {
                entries
                    .flatten()
                    .take(16)
                    .map(|e| {
                        let dir = e.path();
                        Supply {
                            kind: read(&dir, "type"),
                            online: read(&dir, "online"),
                            status: read(&dir, "status"),
                            capacity: read(&dir, "capacity"),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        from_supplies(&supplies)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        Power::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn supply(kind: &str, online: &str, status: &str, capacity: &str) -> Supply {
        Supply {
            kind: format!("{kind}\n"),
            online: online.into(),
            status: format!("{status}\n"),
            capacity: capacity.into(),
        }
    }

    #[test]
    fn windows_power_status_is_read_right() {
        assert_eq!(
            from_win32(0, 1, 64, 0),
            Power {
                known: true,
                on_battery: true,
                percent: Some(64),
                saver: false
            }
        );
        assert_eq!(
            from_win32(1, 8, 100, 0),
            Power {
                known: true,
                on_battery: false,
                percent: Some(100),
                saver: false
            }
        );
        // A desktop: no battery, and ACLineStatus may even say unknown.
        assert_eq!(
            from_win32(255, 128, 255, 0),
            Power {
                known: true,
                on_battery: false,
                percent: None,
                saver: false
            }
        );
        assert_eq!(from_win32(255, 255, 255, 0), Power::default());
        assert!(from_win32(0, 2, 15, 1).saver, "Battery saver on");
    }

    #[test]
    fn linux_power_supplies_are_read_right() {
        let laptop_unplugged = [
            supply("Mains", "0\n", "", ""),
            supply("Battery", "", "Discharging", "57\n"),
        ];
        assert_eq!(
            from_supplies(&laptop_unplugged),
            Power {
                known: true,
                on_battery: true,
                percent: Some(57),
                saver: false
            }
        );
        let laptop_plugged = [
            supply("Mains", "1\n", "", ""),
            supply("Battery", "", "Charging", "80"),
        ];
        assert!(!from_supplies(&laptop_plugged).on_battery);
        // Plugged in through USB-C while the battery still reports draining.
        let usb_c = [
            supply("USB", "1", "", ""),
            supply("Battery", "", "Discharging", "30"),
        ];
        assert!(!from_supplies(&usb_c).on_battery);
        assert_eq!(
            from_supplies(&[]),
            Power::default(),
            "a desktop or a VM: unknown"
        );
        let json = from_supplies(&laptop_unplugged).to_json().to_string();
        assert!(json.contains("\"onBattery\":true"), "{json}");
        assert!(json.contains("\"percent\":57"), "{json}");
    }
}
