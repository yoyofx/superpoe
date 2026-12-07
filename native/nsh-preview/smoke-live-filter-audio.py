"""Windows real-window sound preview with WASAPI process loopback."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import wave

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ("full", "quarter", "other", "stopped", "muted")
LOCAL_FILES = {"local-wav": "local-drop.wav", "local-mp3": "local-drop.mp3", "local-ogg": "local-drop.ogg"}
RATE = 44100
CHANNELS = 2


def wait_for_marker(path, process):
    deadline = time.monotonic() + 45
    while not path.is_file():
        if process.poll() is not None:
            raise RuntimeError(f"Windows smoke exited before {path.name} ({process.returncode})")
        if time.monotonic() > deadline:
            raise TimeoutError(f"Windows smoke did not create {path}")
        time.sleep(0.05)


def mark_audible(raw, loopback):
    # A stop control is available while Sound.load is pending. Wait for rendered PCM
    # so an early-stop case actually starts playback before the harness interrupts it.
    deadline = time.monotonic() + 10
    with raw.open("rb") as recording:
        while time.monotonic() < deadline and loopback.poll() is None:
            pcm = np.frombuffer(recording.read(), dtype="<i2")
            if np.count_nonzero((pcm > 164) | (pcm < -164)) >= 100:
                raw.with_suffix(".audible").touch()
                return
            time.sleep(0.025)
    raise RuntimeError(f"No audible PCM before interrupting {raw.stem}")


def build_capture(root):
    vswhere = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft Visual Studio/Installer/vswhere.exe"
    install = subprocess.check_output([
        str(vswhere), "-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
        "-property", "installationPath", "-utf8",
    ]).decode("utf-8").strip()
    if not install:
        raise RuntimeError("Visual Studio C++ build tools are required for the audio smoke test")
    vcvars = Path(install) / "VC/Auxiliary/Build/vcvars64.bat"
    source = ROOT / "native/nsh-preview/smoke-audio-capture.cpp"
    command = root / "build-capture.cmd"
    command.write_text(f'@call "{vcvars}" >nul\n@if errorlevel 1 exit /b 1\n'
                       f'@cl /nologo /std:c++17 /EHsc "{source}" /Fe:capture.exe ole32.lib mmdevapi.lib\n',
                       encoding="utf-8")
    subprocess.run(["cmd.exe", "/d", "/c", "build-capture.cmd"], cwd=root, check=True)
    return root / "capture.exe"


def capture(root, custom=False):
    recorder = build_capture(root)
    command = ["powershell.exe", "-NoProfile", "-Sta", "-ExecutionPolicy", "Bypass", "-File",
               str(ROOT / "native/nsh-preview/smoke.ps1"), "-LiveFilterSoundPreviewData", str(root)]
    sample_names = SAMPLES
    if custom:
        command.append("-LiveFilterCustomSoundPreview")
        sample_names = (*LOCAL_FILES, "local-stopped", "local-rule-change")
    return capture_marked(root, recorder, command, "preview.pid", sample_names, ("stopped", "local-stopped", "local-rule-change"))


def capture_marked(root, recorder, command, pid_file, sample_names, interrupt_samples=()):
    samples = {}
    with subprocess.Popen(command, cwd=ROOT) as process:
        wait_for_marker(root / pid_file, process)
        pid = (root / pid_file).read_text(encoding="utf-8").strip()
        for name in sample_names:
            wait_for_marker(root / f"{name}.record", process)
            raw = root / f"{name}.pcm"
            with subprocess.Popen([str(recorder), pid, str(raw)], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as loopback:
                if loopback.stdout.readline().strip() != b"ready":
                    raise RuntimeError(f"WASAPI process capture failed to start for {name}")
                (root / f"{name}.ready").touch()
                try:
                    if name in interrupt_samples:
                        mark_audible(raw, loopback)
                    wait_for_marker(root / f"{name}.done", process)
                finally:
                    loopback.communicate(input=b"stop\n", timeout=10)
                if loopback.returncode:
                    raise RuntimeError(f"WASAPI process capture failed for {name}")
            recording = raw.read_bytes()
            pcm = np.frombuffer(recording, dtype="<i2").reshape(-1, CHANNELS)
            if len(pcm) < RATE // 2:
                raise RuntimeError(f"Too few WASAPI frames for {name}")
            with wave.open(str(root / f"{name}.wav"), "wb") as output:
                output.setparams((CHANNELS, 2, RATE, 0, "NONE", "not compressed"))
                output.writeframes(recording)
            raw.unlink()
            samples[name] = pcm.mean(axis=1, dtype=np.float64) / 32768
        if process.wait(timeout=30) != 0:
            raise RuntimeError(f"Windows smoke failed with {process.returncode}")
    return samples, pid


def verify_market_alert(root, samples):
    frames = np.arange(round(RATE * 0.35))
    reference = np.zeros(len(frames))
    for frequency, start, duration in ((660, 0, 0.14), (990, 0.11, 0.24)):
        time_in_tone = frames / RATE - start
        mask = (time_in_tone >= 0) & (time_in_tone < duration)
        t = time_in_tone[mask]
        progress = np.where(t < 0.012, t / 0.012, (duration - t) / (duration - 0.012))
        reference[mask] += 0.38 * (0.0001 * 7800 ** progress) * (2 / np.pi * np.arcsin(np.sin(2 * np.pi * frequency * t)))
    report = {}
    for name, recording in samples.items():
        block = RATE // 100
        rms = np.sqrt(np.mean(recording[:len(recording) // block * block].reshape(-1, block) ** 2, axis=1))
        audible = np.flatnonzero(rms > 0.001)
        starts = int(len(audible) > 0) + int(np.count_nonzero(np.diff(audible) > 10))
        report[name] = {"audibleEvents": starts, "peak": float(np.max(np.abs(recording))), "durationSeconds": len(recording) / RATE}
        if name in ("market-success", "market-preview"):
            matched = match(recording, reference)
            report[name].update(matched)
            assert starts == 1 and matched["spectralSimilarity"] > 0.9, f"{name}: expected one chime, got {report[name]}"
        else:
            assert starts == 0 and report[name]["peak"] < 0.003, f"{name}: expected silence, got {report[name]}"
    return report


def source_audio(sound_id, rate):
    return decode_audio(ROOT / f"public/sounds/alert-sound-{sound_id}.ogg", rate)


def decode_audio(path, rate):
    pcm = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "2", "-ar", str(rate), "-f", "f32le", "-"])
    return np.frombuffer(pcm, dtype="<f4").reshape(-1, 2).mean(axis=1, dtype=np.float64)


def match(recording, reference):
    if len(recording) < len(reference):
        raise RuntimeError("Output capture shorter than its reference sound")
    size = 1 << (len(recording) + len(reference) - 1).bit_length()
    products = np.fft.rfft(recording, size) * np.fft.rfft(reference, size).conj()
    starts = np.fft.irfft(products, size)[:len(recording) - len(reference) + 1]
    offset = int(starts.argmax())
    segment = recording[offset:offset + len(reference)]
    dot = float(np.dot(segment, reference))
    gain = dot / float(np.dot(reference, reference))
    norm = float(np.linalg.norm(segment) * np.linalg.norm(reference))
    # Compare the aligned spectrogram as well: device stereo processing can change phase.
    def spectrogram(samples):
        windows = np.lib.stride_tricks.sliding_window_view(samples, 1024)[::512] * np.hanning(1024)
        return (np.abs(np.fft.rfft(windows))[:, 1:180] ** 0.6).ravel()

    rendered, expected = spectrogram(segment), spectrogram(reference)
    spectral_norm = float(np.linalg.norm(rendered) * np.linalg.norm(expected))
    similarity = float(np.dot(rendered, expected)) / spectral_norm if spectral_norm else 0
    return {"correlation": dot / norm if norm else 0, "spectralSimilarity": similarity, "gain": gain, "offsetFrames": offset}


def verify(root, samples, pid):
    references = {sound_id: source_audio(sound_id, RATE) for sound_id in (6, 16)}
    report = {"capture": "WASAPI process loopback", "pid": int(pid), "sampleRate": RATE, "channels": CHANNELS, "samples": {}}
    for name, sound_id, volume in (("full", 6, 100), ("quarter", 6, 25), ("other", 16, 100)):
        recording = samples[name]
        matched = match(recording, references[sound_id])
        alternate = references[16 if sound_id == 6 else 6]
        # Use equal-length prefixes when the other alert runs longer than this capture.
        length = min(len(alternate), len(references[sound_id]))
        wrong = match(recording, alternate[:length])
        report["samples"][name] = {"soundId": sound_id, "volume": volume, **matched, "otherSoundSimilarity": wrong["spectralSimilarity"]}
    stopped = match(samples["stopped"], references[16][:RATE // 3])
    stopped_tail = float(np.max(np.abs(samples["stopped"][-RATE // 2:])))
    muted_peak = float(np.max(np.abs(samples["muted"])))
    output_peak = float(np.max(np.abs(samples["other"])))
    ratio = report["samples"]["quarter"]["gain"] / report["samples"]["full"]["gain"]
    report.update(quarterToFullGain=ratio, stopped={**stopped, "tailPeak": stopped_tail}, mutedPeak=muted_peak,
                  referenceSha256={str(sound_id): hashlib.sha256((ROOT / f"public/sounds/alert-sound-{sound_id}.ogg").read_bytes()).hexdigest()
                                   for sound_id in references})
    (root / "sound-preview-audio-verification.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    for name, metrics in report["samples"].items():
        assert metrics["spectralSimilarity"] > 0.90 and metrics["spectralSimilarity"] > metrics["otherSoundSimilarity"] + 0.10, f"{name}: wrong PCM waveform"
    assert 0.22 <= ratio <= 0.28, f"Expected 25/100 gain, got {ratio:.3f}"
    assert stopped["spectralSimilarity"] > 0.90 and stopped_tail < output_peak * 0.01, "Stop did not cut off the remaining audio"
    assert muted_peak < output_peak * 0.01, "Volume 0 was not silent"
    print(f"PASS WASAPI waveform IDs 6 and 16; 25/100 gain {ratio:.3f}; silence at volume 0 and after Stop")


def prepare_local(root):
    sounds = ROOT / "public/sounds"
    for sound_id, name in ((16, "local-wav"), (5, "local-mp3")):
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(sounds / f"alert-sound-{sound_id}.ogg"),
                        "-ac", "2", "-ar", str(RATE), str(root / LOCAL_FILES[name])], check=True)
    shutil.copyfile(sounds / "alert-sound-6.ogg", root / LOCAL_FILES["local-ogg"])
    (root / "invalid-drop.ogg").write_bytes(b"Not an audio file.")


def verify_local(root, samples, pid):
    report = {"capture": "WASAPI process loopback", "pid": int(pid), "sampleRate": RATE, "channels": CHANNELS,
              "files": {}, "interrupted": {}}
    for name, filename in LOCAL_FILES.items():
        path = root / filename
        report["files"][name] = {"file": filename, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                                 **match(samples[name], decode_audio(path, RATE))}
    reference = decode_audio(root / LOCAL_FILES["local-wav"], RATE)
    for name in ("local-stopped", "local-rule-change"):
        pcm = samples[name]
        matched = match(pcm, reference[:RATE // 4])
        played = pcm[matched["offsetFrames"]:]
        audible = np.flatnonzero(np.abs(played) > np.max(np.abs(played)) * 0.01)
        report["interrupted"][name] = {**matched, "lastAudibleSeconds": float(audible[-1] / RATE) if len(audible) else 0,
                                       "tailPeak": float(np.max(np.abs(played[-RATE // 2:])))}
    (root / "custom-sound-audio-verification.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    for name, metrics in report["files"].items():
        assert metrics["correlation"] > 0.98 and 0.9 < metrics["gain"] < 1.1, f"{name}: selected file did not play at unity gain: {metrics}"
    for name, metrics in report["interrupted"].items():
        assert metrics["correlation"] > 0.98, f"{name}: playback did not start"
        assert 0.25 < metrics["lastAudibleSeconds"] < 1.5 and metrics["tailPeak"] < 0.001, f"{name}: playback did not stop early: {metrics}"
    print("PASS selected WAV, MP3 and Ogg Vorbis PCM; manual stop and rule change interrupted playback")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--custom", action="store_true", help="Verify local sound file selection and playback")
    args = parser.parse_args()
    directory = Path(tempfile.mkdtemp(prefix="superpoe-nsh-filter-audio-"))
    print(f"Evidence: {directory}", flush=True)
    if args.custom:
        prepare_local(directory)
        verify_local(directory, *capture(directory, custom=True))
    else:
        verify(directory, *capture(directory))
