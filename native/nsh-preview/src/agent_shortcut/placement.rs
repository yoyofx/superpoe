use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Point {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Size {
    width: f64,
    height: f64,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Bounds {
    origin: Point,
    size: Size,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Display {
    id: String,
    bounds: Bounds,
    visible_bounds: Bounds,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    displays: Vec<Display>,
}

#[derive(Serialize)]
pub(super) struct Placement {
    display: String,
    position: Point,
    size: Size,
}

enum Cursor {
    #[cfg(any(windows, test))]
    Display(String),
    #[cfg(any(target_os = "macos", test))]
    Point(Point),
}

impl Bounds {
    fn valid(self) -> bool {
        let Point { x, y } = self.origin;
        let Size { width, height } = self.size;
        [x, y, width, height].into_iter().all(f64::is_finite)
            && x.abs() <= 1_000_000.0
            && y.abs() <= 1_000_000.0
            && width > 0.0
            && height > 0.0
            && width <= 1_000_000.0
            && height <= 1_000_000.0
    }

    #[cfg(any(target_os = "macos", test))]
    fn contains(self, point: Point) -> bool {
        point.x >= self.origin.x
            && point.x < self.origin.x + self.size.width
            && point.y >= self.origin.y
            && point.y < self.origin.y + self.size.height
    }

    fn contains_bounds(self, other: Bounds) -> bool {
        const EPSILON: f64 = 0.01;
        other.origin.x >= self.origin.x - EPSILON
            && other.origin.y >= self.origin.y - EPSILON
            && other.origin.x + other.size.width <= self.origin.x + self.size.width + EPSILON
            && other.origin.y + other.size.height <= self.origin.y + self.size.height + EPSILON
    }
}

fn place(displays: &[Display], cursor: Option<Cursor>) -> Option<Placement> {
    if displays.len() > 32 {
        return None;
    }
    let cursor = cursor?;
    let display = displays.iter().find(|display| {
        if display.id.len() != 16
            || !display.id.bytes().all(|c| c.is_ascii_hexdigit())
            || !display.bounds.valid()
            || !display.visible_bounds.valid()
            || !display.bounds.contains_bounds(display.visible_bounds)
        {
            return false;
        }
        match &cursor {
            #[cfg(any(windows, test))]
            Cursor::Display(id) => display.id == *id,
            #[cfg(any(target_os = "macos", test))]
            Cursor::Point(point) => display.bounds.contains(*point),
        }
    })?;
    let area = display.visible_bounds;
    let size = Size {
        width: area.size.width.min(520.0),
        height: area.size.height.min(320.0),
    };
    Some(Placement {
        display: display.id.clone(),
        position: Point {
            x: area.origin.x + ((area.size.width - size.width) / 2.0).round(),
            y: area.origin.y + ((area.size.height - size.height) * 0.22).round(),
        },
        size,
    })
}

pub(super) fn resolve(args: serde_json::Value) -> Result<serde_json::Value, String> {
    let request: Request = serde_json::from_value(args).map_err(|_| "Invalid placement request")?;
    serde_json::to_value(place(&request.displays, cursor())).map_err(|_| "Invalid placement".into())
}

#[cfg(windows)]
fn cursor() -> Option<Cursor> {
    use nsh_core::desktop::DisplayId;
    use std::mem::size_of;
    use windows_sys::Win32::{
        Foundation::POINT,
        Graphics::Gdi::{
            DISPLAY_DEVICEW, EnumDisplayDevicesW, GetMonitorInfoW, MONITOR_DEFAULTTONEAREST,
            MONITORINFO, MONITORINFOEXW, MonitorFromPoint,
        },
        UI::WindowsAndMessaging::{EDD_GET_DEVICE_INTERFACE_NAME, GetCursorPos},
    };
    let mut point = POINT::default();
    if unsafe { GetCursorPos(&mut point) } == 0 {
        return None;
    }
    let monitor = unsafe { MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST) };
    if monitor.is_null() {
        return None;
    }
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
    if unsafe {
        GetMonitorInfoW(
            monitor,
            (&mut info as *mut MONITORINFOEXW).cast::<MONITORINFO>(),
        )
    } == 0
    {
        return None;
    }
    let mut device = DISPLAY_DEVICEW {
        cb: size_of::<DISPLAY_DEVICEW>() as u32,
        ..Default::default()
    };
    let identified = unsafe {
        EnumDisplayDevicesW(
            info.szDevice.as_ptr(),
            0,
            &mut device,
            EDD_GET_DEVICE_INTERFACE_NAME,
        )
    } != 0
        && device.DeviceID[0] != 0;
    let units: &[u16] = if identified {
        &device.DeviceID
    } else {
        &info.szDevice
    };
    let end = units.iter().position(|c| *c == 0).unwrap_or(units.len());
    if end == 0 {
        return None;
    }
    let name = String::from_utf16_lossy(&units[..end]);
    let id = DisplayId::from_name(name.as_bytes());
    Some(Cursor::Display(format!("{:016x}", id.0)))
}

#[cfg(target_os = "macos")]
fn cursor() -> Option<Cursor> {
    use objc2_core_graphics::CGEvent;
    let event = CGEvent::new(None)?;
    let point = CGEvent::location(Some(&event));
    if !point.x.is_finite() || !point.y.is_finite() {
        return None;
    }
    Some(Cursor::Point(Point {
        x: point.x,
        y: point.y,
    }))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn cursor() -> Option<Cursor> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn display(id: &str, x: f64, y: f64, width: f64, height: f64, work_height: f64) -> Display {
        Display {
            id: id.into(),
            bounds: Bounds {
                origin: Point { x, y },
                size: Size { width, height },
            },
            visible_bounds: Bounds {
                origin: Point { x, y },
                size: Size {
                    width,
                    height: work_height,
                },
            },
        }
    }
    fn id() -> String {
        "0000000000000001".into()
    }

    #[test]
    fn uses_work_area_and_electron_top_offset() {
        let p = place(
            &[display(&id(), 0.0, 0.0, 1920.0, 1080.0, 1040.0)],
            Some(Cursor::Display(id())),
        )
        .unwrap();
        assert_eq!((p.position.x, p.position.y), (700.0, 158.0));
        assert_eq!((p.size.width, p.size.height), (520.0, 320.0));
    }

    #[test]
    fn uses_taskbar_adjusted_left_and_top_edges() {
        let mut screen = display(&id(), 0.0, 0.0, 1920.0, 1080.0, 1080.0);
        screen.visible_bounds = Bounds {
            origin: Point { x: 48.0, y: 32.0 },
            size: Size {
                width: 1872.0,
                height: 1008.0,
            },
        };
        let p = place(&[screen], Some(Cursor::Display(id()))).unwrap();
        assert_eq!((p.position.x, p.position.y), (724.0, 183.0));
    }

    #[test]
    fn accepts_the_nsh_display_shape_but_rejects_extra_fields() {
        let display = serde_json::json!({
            "id": id(),
            "bounds": {"origin": {"x": 0.0, "y": 0.0}, "size": {"width": 1920.0, "height": 1080.0}},
            "visibleBounds": {"origin": {"x": 0.0, "y": 0.0}, "size": {"width": 1920.0, "height": 1040.0}}
        });
        let valid = serde_json::json!({"displays": [display.clone()]});
        let request: Request = serde_json::from_value(valid).unwrap();
        assert!(place(&request.displays, Some(Cursor::Display(id()))).is_some());
        assert!(
            serde_json::from_value::<Request>(
                serde_json::json!({"displays": [display], "cursor": [1, 1]})
            )
            .is_err()
        );
    }

    #[test]
    fn selects_cursor_monitor_in_nsh_points_without_double_scaling() {
        let screens = [
            display("0000000000000000", 0.0, 0.0, 1920.0, 1080.0, 1080.0),
            display(&id(), -1280.0, 0.0, 1280.0, 720.0, 693.0),
        ];
        let p = place(&screens, Some(Cursor::Display(id()))).unwrap();
        assert_eq!((p.position.x, p.position.y), (-900.0, 82.0));
        assert_eq!(p.display, id());
        let mac = place(
            &screens,
            Some(Cursor::Point(Point {
                x: -1279.0,
                y: 60.0,
            })),
        )
        .unwrap();
        assert_eq!(mac.display, id());
        assert_eq!((mac.position.x, mac.position.y), (-900.0, 82.0));
    }

    #[test]
    fn fits_small_work_area_and_preserves_nonzero_origin() {
        let p = place(
            &[display(&id(), 1920.0, -200.0, 300.0, 170.0, 160.0)],
            Some(Cursor::Display(id())),
        )
        .unwrap();
        assert_eq!((p.position.x, p.position.y), (1920.0, -200.0));
        assert_eq!((p.size.width, p.size.height), (300.0, 160.0));
    }

    #[test]
    fn invalid_or_missing_display_falls_back_instead_of_guessing() {
        let screens = [display(&id(), 0.0, 0.0, 800.0, 600.0, 600.0)];
        assert!(place(&screens, None).is_none());
        assert!(place(&screens, Some(Cursor::Display("0000000000000002".into()))).is_none());
        assert!(place(&screens, Some(Cursor::Point(Point { x: 800.0, y: 0.0 }))).is_none());
        assert!(
            place(
                &[display(&id(), f64::NAN, 0.0, 800.0, 600.0, 600.0)],
                Some(Cursor::Display(id()))
            )
            .is_none()
        );
        assert!(
            place(
                &[display(&id(), 0.0, 0.0, 800.0, 600.0, 601.0)],
                Some(Cursor::Display(id()))
            )
            .is_none()
        );
    }
}
