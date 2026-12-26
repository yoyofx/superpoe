use super::{Realm, detection, directory_file, read_folder, save_folder};
use crate::{preferences::Language, price_hotkey};
use std::{
    os::windows::process::CommandExt,
    path::{Component, Path, PathBuf, Prefix},
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

fn program(folder: &Path) -> Option<PathBuf> {
    let mut parts = folder.components();
    if !matches!(parts.next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        || parts.any(|part| part == Component::ParentDir)
    {
        return None;
    }
    let exe = detection::executable(folder, Realm::Global)?;
    // Do not follow a link into another installation or an unrelated program.
    let resolved = exe.canonicalize().ok()?;
    let root = folder.canonicalize().ok()?;
    if resolved.parent() != Some(&root)
        || !resolved.file_name()?.eq_ignore_ascii_case(exe.file_name()?)
        || !detection::valid(&root, Realm::Global)
    {
        return None;
    }
    Some(exe)
}

fn launch_command(
    data: &Path,
    language: Language,
    detect: impl FnOnce() -> Option<PathBuf>,
) -> Result<Command, String> {
    let file = directory_file(data, Realm::Global);
    let exe = match read_folder(&file)?.as_deref().and_then(program) {
        Some(exe) => exe,
        None => {
            let folder = detect().ok_or("desktop-not-found")?;
            let exe = program(&folder).ok_or("desktop-not-found")?;
            save_folder(&file, Some(&folder))?;
            exe
        }
    };
    let argument = match language {
        Language::SimplifiedChinese | Language::TraditionalChinese => "zh-TW",
        Language::English => "en",
        Language::Korean => "ko-KR",
    };
    let mut command = Command::new(&exe);
    command
        .current_dir(exe.parent().ok_or("desktop-not-found")?)
        .args(["--language", argument])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    Ok(command)
}

#[derive(Default)]
pub(super) struct Launcher {
    pending: Option<(Child, Instant)>,
}

impl Launcher {
    pub(super) fn status(&mut self, realm: Option<Realm>, focus: bool) -> &'static str {
        let client = price_hotkey::game_windows()
            .into_iter()
            .filter(|(_, path, _)| {
                realm.is_none_or(|r| detection::realm_hint(path).is_none_or(|hint| hint == r))
            })
            .max_by_key(|(_, _, foreground)| *foreground);
        if let Some((game, path, foreground)) = client {
            if detection::realm_hint(&path) != Some(Realm::Cn) {
                self.pending = None;
            }
            return if foreground || (focus && price_hotkey::focus_game_window(&game)) {
                "foreground"
            } else {
                "background"
            };
        }
        if let Some((child, started)) = &mut self.pending {
            // A patcher can exit before the game window appears.
            if started.elapsed() < Duration::from_secs(10) || matches!(child.try_wait(), Ok(None)) {
                if realm != Some(Realm::Cn) {
                    return "starting";
                }
            } else {
                self.pending = None;
            }
        }
        "stopped"
    }

    pub(super) fn start(
        &mut self,
        data: &Path,
        language: Language,
    ) -> Result<&'static str, String> {
        let status = self.status(Some(Realm::Global), true);
        if status != "stopped" {
            return Ok(status);
        }
        let mut command = launch_command(data, language, || {
            detection::find_local(Realm::Global).map(|(folder, _)| folder)
        })?;
        use windows_sys::Win32::System::Threading::{
            CREATE_BREAKAWAY_FROM_JOB, CREATE_NEW_PROCESS_GROUP, DETACHED_PROCESS,
        };
        let detached = CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS;
        let child = command
            .creation_flags(detached | CREATE_BREAKAWAY_FROM_JOB)
            .spawn()
            .or_else(|error| {
                // Some Windows jobs do not allow child processes to break away.
                if error.kind() == std::io::ErrorKind::PermissionDenied {
                    command.creation_flags(detached).spawn()
                } else {
                    Err(error)
                }
            })
            .map_err(|_| "desktop-launch-failed")?;
        self.pending = Some((child, Instant::now()));
        Ok("starting")
    }
}

#[cfg(test)]
mod tests;
