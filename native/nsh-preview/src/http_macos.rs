//! Bounded HTTPS reads for public imports, using the macOS system curl.
use std::{
    io::{self, Read, Write},
    process::{Child, Command, Stdio},
    time::Duration,
};
use url::Url;

pub(crate) fn get_bytes(
    host: &str,
    path: &str,
    fixture_port: Option<u16>,
    accept: &str,
    limit: usize,
    timeout: Duration,
) -> Result<Vec<u8>, &'static str> {
    let failure = "Network request failed";
    if !path.starts_with('/') {
        return Err(failure);
    }
    let origin = match fixture_port {
        Some(port) => format!("http://127.0.0.1:{port}"),
        None => format!("https://{host}"),
    };
    let url = Url::parse(&format!("{origin}{path}")).map_err(|_| failure)?;
    if url.origin().ascii_serialization() != origin || url.fragment().is_some() {
        return Err(failure);
    }
    get_bytes_at(&url, accept, limit, timeout)
}

pub(crate) fn get_bytes_at(
    url: &Url,
    accept: &str,
    limit: usize,
    timeout: Duration,
) -> Result<Vec<u8>, &'static str> {
    let failure = "Network request failed";
    let mut child = start_curl(url, accept, limit as u64, timeout)?;
    // At most the requested body, a four-byte HTTP status suffix and an overflow byte.
    let mut bytes = Vec::new();
    let read = child
        .stdout
        .take()
        .expect("piped curl output")
        .take(limit as u64 + 5)
        .read_to_end(&mut bytes);
    if read.is_err() || bytes.len() > limit + 4 {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|_| failure)?;
    read.map_err(|_| failure)?;
    if !status.success() || bytes.len() > limit + 4 || !bytes.ends_with(b"\n200") {
        return Err(failure);
    }
    bytes.truncate(bytes.len() - 4);
    Ok(bytes)
}

pub(crate) fn download_exact(
    url: &Url,
    size: u64,
    output: &mut impl Write,
    timeout: Duration,
) -> Result<(), &'static str> {
    let failure = "Preview update archive download failed";
    let mut child = start_curl(url, "application/zip", size, timeout)?;
    let mut stdout = child.stdout.take().expect("piped curl output");
    let read = (|| -> io::Result<bool> {
        if io::copy(&mut (&mut stdout).take(size), output)? != size {
            return Ok(false);
        }
        let mut suffix = Vec::new();
        stdout.take(5).read_to_end(&mut suffix)?;
        Ok(suffix == b"\n200")
    })();
    if !matches!(read, Ok(true)) {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|_| failure)?;
    if status.success() && matches!(read, Ok(true)) {
        Ok(())
    } else {
        Err(failure)
    }
}

fn start_curl(
    url: &Url,
    accept: &str,
    limit: u64,
    timeout: Duration,
) -> Result<Child, &'static str> {
    let failure = "Network request failed";
    let protocol = match url.scheme() {
        "https" => "=https",
        "http" if url.host_str() == Some("127.0.0.1") && url.port().is_some() => "=http",
        _ => return Err(failure),
    };
    let mut command = Command::new("/usr/bin/curl");
    // --disable must be first: do not load per-user flags, cookie files or netrc settings.
    command.args([
        "--disable",
        "--silent",
        "--globoff",
        "--proto",
        protocol,
        "--max-redirs",
        "0",
        "--max-time",
        &timeout.as_secs_f64().to_string(),
        "--max-filesize",
        &limit.to_string(),
        "--header",
        &format!("Accept: {accept}"),
        "--user-agent",
        "SuperPoE2 NSH",
        "--write-out",
        "\n%{http_code}",
    ]);
    if protocol == "=http" {
        command.args(["--noproxy", "*"]);
    }
    command
        .args(["--url", url.as_str()])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| failure)
}
