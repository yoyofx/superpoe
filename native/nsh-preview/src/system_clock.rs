use nsh_engine::HostChannel;
use serde_json::{Value, json};

#[cfg(test)]
mod headless;

pub const COMMAND: &str = "clock.read";

pub fn register(host: &HostChannel) {
    host.handle(COMMAND, |call| call.reply(read()));
}

fn sample(hour: i32, minute: i32, second: i32, milliseconds: i32) -> Value {
    json!({
        "text": format!("{hour:02}:{minute:02}:{second:02}"),
        "nextTickMs": 1000 - milliseconds,
    })
}

#[cfg(windows)]
fn read() -> Result<Value, String> {
    use windows_sys::Win32::Foundation::SYSTEMTIME;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLocalTime(time: *mut SYSTEMTIME);
    }
    let mut time = SYSTEMTIME::default();
    unsafe { GetLocalTime(&mut time) };
    Ok(sample(
        time.wHour.into(),
        time.wMinute.into(),
        time.wSecond.into(),
        time.wMilliseconds.into(),
    ))
}

#[cfg(target_os = "macos")]
fn read() -> Result<Value, String> {
    use std::{io, mem::MaybeUninit};

    let mut now = MaybeUninit::uninit();
    if unsafe { libc::clock_gettime(libc::CLOCK_REALTIME, now.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error().to_string());
    }
    let now = unsafe { now.assume_init() };
    let mut local = MaybeUninit::uninit();
    if unsafe { libc::localtime_r(&now.tv_sec, local.as_mut_ptr()) }.is_null() {
        return Err(io::Error::last_os_error().to_string());
    }
    let local = unsafe { local.assume_init() };
    Ok(sample(
        local.tm_hour,
        local.tm_min,
        local.tm_sec,
        (now.tv_nsec / 1_000_000) as i32,
    ))
}
