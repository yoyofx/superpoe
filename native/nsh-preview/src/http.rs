//! Bounded, credential-free WinHTTP requests.
use std::{
    ffi::c_void,
    ptr,
    time::{Duration, Instant},
};
use windows_sys::Win32::Networking::WinHttp::*;

struct Handle(*mut c_void);

impl Handle {
    fn new(value: *mut c_void) -> Result<Self, &'static str> {
        if value.is_null() {
            Err("Network request failed")
        } else {
            Ok(Self(value))
        }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            WinHttpCloseHandle(self.0);
        }
    }
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain([0]).collect()
}

pub(crate) fn get_bytes(
    host: &str,
    path: &str,
    fixture_port: Option<u16>,
    accept: &str,
    limit: usize,
    timeout: Duration,
) -> Result<Vec<u8>, &'static str> {
    let mut bytes = Vec::new();
    get(host, path, fixture_port, accept, limit, timeout, |chunk| {
        bytes.extend_from_slice(chunk);
        Ok(())
    })?;
    Ok(bytes)
}

pub(crate) fn get(
    host: &str,
    path: &str,
    fixture_port: Option<u16>,
    accept: &str,
    limit: usize,
    timeout: Duration,
    receive: impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    get_once(
        host,
        path,
        fixture_port,
        accept,
        limit,
        Instant::now() + timeout,
        false,
        receive,
    )?;
    Ok(())
}

pub(crate) fn get_once(
    host: &str,
    path: &str,
    fixture_port: Option<u16>,
    accept: &str,
    limit: usize,
    deadline: Instant,
    allow_redirect: bool,
    mut receive: impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<Option<String>, &'static str> {
    read_until(
        host,
        path,
        fixture_port,
        accept,
        limit,
        deadline,
        allow_redirect,
        |chunk| receive(chunk).map(|()| false),
    )
}

pub(crate) const NOT_FOUND: &str = "HTTP 404";

pub(crate) fn get_events(
    host: &str,
    path: &str,
    fixture_port: Option<u16>,
    limit: usize,
    timeout: Duration,
    mut done: impl FnMut(&[u8]) -> bool,
) -> Result<(), &'static str> {
    read_until(
        host,
        path,
        fixture_port,
        "text/event-stream",
        limit,
        Instant::now() + timeout,
        false,
        |chunk| Ok(done(chunk)),
    )?;
    Ok(())
}

fn read_until(
    host: &str,
    path: &str,
    fixture_port: Option<u16>,
    accept: &str,
    limit: usize,
    deadline: Instant,
    allow_redirect: bool,
    mut done: impl FnMut(&[u8]) -> Result<bool, &'static str>,
) -> Result<Option<String>, &'static str> {
    let (host, port, access, flags) = match fixture_port {
        Some(port) => ("127.0.0.1", port, WINHTTP_ACCESS_TYPE_NO_PROXY, 0),
        None => (
            host,
            443,
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            WINHTTP_FLAG_SECURE,
        ),
    };
    let session = Handle::new(unsafe {
        WinHttpOpen(
            windows_sys::w!("SuperPoE2 NSH"),
            access,
            ptr::null(),
            ptr::null(),
            0,
        )
    })?;
    if unsafe { WinHttpSetTimeouts(session.0, 5000, 5000, 5000, 12000) } == 0 {
        return Err("Could not set network request timeouts");
    }
    let connection =
        Handle::new(unsafe { WinHttpConnect(session.0, wide(host).as_ptr(), port, 0) })?;
    let request = Handle::new(unsafe {
        WinHttpOpenRequest(
            connection.0,
            windows_sys::w!("GET"),
            wide(path).as_ptr(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            flags,
        )
    })?;
    let disable =
        WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_AUTHENTICATION;
    if unsafe {
        WinHttpSetOption(
            request.0,
            WINHTTP_OPTION_DISABLE_FEATURE,
            ptr::from_ref(&disable).cast(),
            size_of::<u32>() as u32,
        )
    } == 0
    {
        return Err("Could not configure network request");
    }
    let headers = wide(&format!("Accept: {accept}\r\n"));
    if Instant::now() > deadline
        || unsafe {
            WinHttpSendRequest(request.0, headers.as_ptr(), u32::MAX, ptr::null(), 0, 0, 0)
        } == 0
        || unsafe { WinHttpReceiveResponse(request.0, ptr::null_mut()) } == 0
    {
        return Err("Network request failed");
    }
    let mut status = 0u32;
    let mut size = size_of::<u32>() as u32;
    if unsafe {
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            ptr::null(),
            ptr::from_mut(&mut status).cast(),
            &mut size,
            ptr::null_mut(),
        )
    } == 0
    {
        return Err("Server returned an error");
    }
    if allow_redirect && matches!(status, 301 | 302 | 303 | 307 | 308) {
        let mut location = [0u16; 8193];
        let mut size = size_of_val(&location) as u32;
        if unsafe {
            WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_LOCATION,
                ptr::null(),
                location.as_mut_ptr().cast(),
                &mut size,
                ptr::null_mut(),
            )
        } == 0
            || size as usize > 8192 * size_of::<u16>()
            || size % 2 != 0
        {
            return Err("Untrusted GitHub release redirect");
        }
        return String::from_utf16(&location[..size as usize / size_of::<u16>()])
            .map(Some)
            .map_err(|_| "Untrusted GitHub release redirect");
    }
    if status == 404 && accept == "text/event-stream" {
        return Err(NOT_FOUND);
    }
    if status != 200 {
        return Err("Server returned an error");
    }
    let mut received = 0;
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let failure = "Could not read the network response";
        if Instant::now() > deadline {
            return Err(failure);
        }
        let mut size = chunk.len() as u32;
        if accept == "text/event-stream" {
            // Do not wait for a full buffer on an open-ended event stream.
            let mut available = 0;
            if unsafe { WinHttpQueryDataAvailable(request.0, &mut available) } == 0 {
                return Err(failure);
            }
            if available == 0 {
                break;
            }
            size = size.min(available);
        }
        let mut count = 0;
        if unsafe { WinHttpReadData(request.0, chunk.as_mut_ptr().cast(), size, &mut count) } == 0 {
            return Err(failure);
        }
        if count == 0 {
            break;
        }
        let count = count as usize;
        received += count;
        if received > limit {
            return Err("Network response exceeded the size limit");
        }
        if done(&chunk[..count])? {
            break;
        }
    }
    Ok(None)
}
