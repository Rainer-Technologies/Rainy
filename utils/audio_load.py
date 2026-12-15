"""Decode an audio file to a mono float32 waveform for the analysers.

librosa reads through libsndfile, which has no AAC decoder: .m4a files (the
song radio downloads YouTube's native AAC) fail with "Format not recognised".
Its own fallback for those, audioread, is deprecated and goes away in librosa
1.0, so anything libsndfile can't open is decoded with the ffmpeg CLI — the
same binary yt-dlp and the lyrics aligner already need.
"""
import os
import subprocess

import numpy as np

# Containers libsndfile has no decoder for; these skip straight to ffmpeg.
_FFMPEG_ONLY = {'.m4a', '.mp4', '.aac', '.wma', '.mkv', '.webm'}
FFMPEG_TIMEOUT = 120
MAX_DECODE_SECONDS = int(os.environ.get('RAINY_MAX_ANALYSIS_SECONDS', '900'))


def _ffmpeg_load(file_path, sr, channels=1):
    cmd = ['ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-i', file_path]
    if MAX_DECODE_SECONDS > 0:
        cmd.extend(['-t', str(MAX_DECODE_SECONDS)])
    cmd.extend(['-vn', '-f', 'f32le', '-acodec', 'pcm_f32le',
                '-ac', str(channels), '-ar', str(sr), '-'])
    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False,
            timeout=FFMPEG_TIMEOUT)
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(
            f"ffmpeg timed out after {FFMPEG_TIMEOUT}s decoding {os.path.basename(file_path)}"
        ) from exc
    if proc.returncode != 0 or not proc.stdout:
        detail = proc.stderr.decode('utf-8', 'replace').strip().splitlines()
        raise RuntimeError(f"ffmpeg could not decode {os.path.basename(file_path)}: "
                           f"{detail[-1] if detail else 'no audio'}")
    if channels == 2:
        view = np.frombuffer(proc.stdout, dtype=np.float32)
        n = (view.size // 2) * 2
        st = view[:n].reshape(-1, 2).T.copy()
        del view, proc
        return st
    raw = np.frombuffer(proc.stdout, dtype=np.float32).copy()
    del proc
    return raw


def load_audio(file_path, sr):
    """(samples, sr): the file as mono float32 at `sr` Hz. Raises if it
    can't be decoded."""
    if os.path.splitext(file_path)[1].lower() in _FFMPEG_ONLY:
        return _ffmpeg_load(file_path, sr, channels=1), sr
    import soundfile
    import librosa
    try:
        with soundfile.SoundFile(file_path) as sf_in:
            native = sf_in.samplerate
            max_frames = int(MAX_DECODE_SECONDS * native) if MAX_DECODE_SECONDS > 0 else -1
            data = sf_in.read(frames=max_frames, dtype='float32', always_2d=True)
    except Exception as e:  # noqa: BLE001
        try:
            return _ffmpeg_load(file_path, sr, channels=1), sr
        except Exception:  # noqa: BLE001
            raise e
    y = np.ascontiguousarray(data.mean(axis=1))
    del data
    if native != sr:
        y = librosa.resample(y, orig_sr=native, target_sr=sr)
    return y, sr


def load_audio_stereo(file_path, sr):
    """(mono, stereo_or_none, sr): mono float32 (N,) plus stereo (2, N) when the
    source carries distinct L/R channels (None for mono files)."""
    if os.path.splitext(file_path)[1].lower() in _FFMPEG_ONLY:
        st = _ffmpeg_load(file_path, sr, channels=2)
        mono = np.ascontiguousarray(st.mean(axis=0))
        is_stereo = st.shape[1] > 0 and float(np.max(np.abs(st[0] - st[1]))) > 1e-5
        return mono, (st if is_stereo else None), sr
    import soundfile
    import librosa
    try:
        with soundfile.SoundFile(file_path) as sf_in:
            native = sf_in.samplerate
            max_frames = int(MAX_DECODE_SECONDS * native) if MAX_DECODE_SECONDS > 0 else -1
            data = sf_in.read(frames=max_frames, dtype='float32', always_2d=True)
    except Exception as e:  # noqa: BLE001
        try:
            st = _ffmpeg_load(file_path, sr, channels=2)
            mono = np.ascontiguousarray(st.mean(axis=0))
            is_stereo = st.shape[1] > 0 and float(np.max(np.abs(st[0] - st[1]))) > 1e-5
            return mono, (st if is_stereo else None), sr
        except Exception:  # noqa: BLE001
            raise e
    if data.shape[1] >= 2:
        st = np.ascontiguousarray(data[:, :2].T)
        del data
        if native != sr:
            st = librosa.resample(st, orig_sr=native, target_sr=sr)
        mono = np.ascontiguousarray(st.mean(axis=0))
        is_stereo = st.shape[1] > 0 and float(np.max(np.abs(st[0] - st[1]))) > 1e-5
        return mono, (st if is_stereo else None), sr
    y = np.ascontiguousarray(data[:, 0])
    del data
    if native != sr:
        y = librosa.resample(y, orig_sr=native, target_sr=sr)
    return y, None, sr
