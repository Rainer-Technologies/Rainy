"""Choosing between several NVIDIA GPUs, with PyTorch and Whisper faked."""
import os
import sys
import types

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from utils import lightshow_accel as accel  # noqa: E402
from utils import lyrics_align as la  # noqa: E402
from utils.mem_utils import gpus_by_free_memory  # noqa: E402

GB = 1 << 30
OOM = 'CUDA failed with error out of memory'      # CTranslate2's wording


@pytest.fixture
def gpus(monkeypatch):
    """Install a fake torch with one GPU per entry of free memory (None: unreadable)."""
    def install(*free):
        def mem_get_info(i):
            if free[i] is None:
                raise RuntimeError('CUDA error: out of memory')
            return free[i], 16 * GB
        cuda = types.SimpleNamespace(
            is_available=lambda: True, device_count=lambda: len(free),
            mem_get_info=mem_get_info, empty_cache=lambda: None)
        fake = types.ModuleType('torch')
        fake.cuda = cuda
        monkeypatch.setitem(sys.modules, 'torch', fake)
        ct2 = types.ModuleType('ctranslate2')
        ct2.get_cuda_device_count = lambda: len(free)
        monkeypatch.setitem(sys.modules, 'ctranslate2', ct2)
    return install


def test_order_by_free_memory(gpus):
    gpus(1 * GB, 12 * GB, None, 12 * GB)
    assert gpus_by_free_memory(range(4)) == [1, 3, 0, 2]   # ties keep their order


def test_order_is_unchanged_without_cuda_torch(monkeypatch):
    monkeypatch.setitem(sys.modules, 'torch', None)
    assert gpus_by_free_memory([0, 1]) == [0, 1]


# --------------------------------------------------------------- light show

@pytest.fixture
def lightshow(monkeypatch):
    """Fake the GPU work; returns the devices used and the indices that are full."""
    used, full, unusable = [], set(), set()

    def hpss_gpu(S, win_harm, win_perc, device):
        used.append(device)
        if int(device[5:]) in full:
            raise RuntimeError('CUDA out of memory. Tried to allocate 2.00 GiB')
        return 'gpu', device

    monkeypatch.setattr(accel, '_backend', None)
    monkeypatch.setattr(accel, '_torch', None)
    monkeypatch.setattr(accel, '_hpss_gpu', hpss_gpu)
    monkeypatch.setattr(accel, '_hpss_cpu', lambda *a: ('cpu', 'cpu'))
    monkeypatch.setattr(accel, '_probe_gpu', lambda i: (i not in unusable, f'GPU {i}'))
    monkeypatch.delenv('RAINY_LIGHTSHOW_DEVICE', raising=False)
    return types.SimpleNamespace(used=used, full=full, unusable=unusable)


S = np.ones((64, 64), dtype=np.float32)


def test_lightshow_uses_the_gpu_with_most_free_memory(gpus, lightshow):
    gpus(14 * GB, 1 * GB)
    assert accel.hpss(S) == ('gpu', 'cuda:0')


def test_lightshow_skips_an_unusable_gpu(gpus, lightshow):
    gpus(14 * GB, 1 * GB)
    lightshow.unusable.add(0)
    assert accel.hpss(S) == ('gpu', 'cuda:1')


def test_lightshow_moves_to_another_gpu_when_one_fills_up(gpus, lightshow):
    gpus(8 * GB, 14 * GB)
    lightshow.full.add(1)
    assert accel.hpss(S) == ('gpu', 'cuda:0')
    assert accel.hpss(S) == ('gpu', 'cuda:0')
    assert lightshow.used == ['cuda:1', 'cuda:0', 'cuda:0']   # the next track stays there


def test_lightshow_uses_cpu_for_the_track_when_all_gpus_are_full(gpus, lightshow):
    gpus(8 * GB, 14 * GB)
    lightshow.full.update({0, 1})
    assert accel.hpss(S) == ('cpu', 'cpu')
    assert lightshow.used == ['cuda:1', 'cuda:0']
    lightshow.full.clear()
    assert accel.hpss(S)[0] == 'gpu'                          # only that track used the CPU


def test_lightshow_keeps_to_an_explicit_gpu(gpus, lightshow, monkeypatch):
    monkeypatch.setenv('RAINY_LIGHTSHOW_DEVICE', 'cuda:0')
    gpus(1 * GB, 14 * GB)
    lightshow.full.add(0)
    assert accel.hpss(S) == ('cpu', 'cpu')
    assert lightshow.used == ['cuda:0']


# ------------------------------------------------------------------- lyrics

class Model:
    def __init__(self, where, full):
        self.where, self.full = where, full

    def detect_language(self, audio):
        return 'en', 0.9, [('en', 0.9)]

    def align(self, audio, text, **kw):
        if self.where in self.full:
            raise RuntimeError(OOM)
        return None


@pytest.fixture
def whisper(monkeypatch):
    """Fake Whisper; returns the load attempts and the GPUs full at load / mid-song."""
    state = types.SimpleNamespace(loads=[], full_at_load=set(), full_in_song=set())

    def load(name, device, compute_type, device_index=None, **kw):
        state.loads.append((device, device_index, compute_type))
        if device_index in state.full_at_load:
            raise RuntimeError(OOM)
        return Model(device_index, state.full_in_song)

    fake = types.ModuleType('stable_whisper')
    fake.load_faster_whisper = load
    monkeypatch.setitem(sys.modules, 'stable_whisper', fake)
    monkeypatch.setattr(la, '_register_cuda_dlls', lambda: None)
    monkeypatch.setattr(la, '_model', None)
    monkeypatch.setattr(la, '_model_gpu', None)
    monkeypatch.setattr(la, '_full_gpus', set())
    return state


def test_lyrics_use_the_gpu_with_most_free_memory(gpus, whisper):
    gpus(1 * GB, 14 * GB)
    la._get_model()
    assert whisper.loads == [('cuda', 1, 'float16')]
    assert la._model_gpu == 1


def test_lyrics_try_the_other_gpu_then_the_cpu(gpus, whisper):
    gpus(8 * GB, 14 * GB)
    whisper.full_at_load.update({0, 1})
    la._get_model()
    assert whisper.loads == [('cuda', 1, 'float16'), ('cuda', 0, 'float16'), ('cpu', None, 'int8')]
    assert la._model_gpu is None


@pytest.mark.parametrize('full, devices', [({1}, [1, 0]), ({0, 1}, [1, 0, None])])
def test_lyrics_restart_the_song_elsewhere_when_the_gpu_fills_up(
        gpus, whisper, monkeypatch, tmp_path, full, devices):
    gpus(8 * GB, 14 * GB)
    whisper.full_in_song.update(full)
    audio = tmp_path / 'a.mp3'
    audio.write_bytes(b'x')
    monkeypatch.setattr(la, '_decode_waveform', lambda path: np.zeros(la.SR * 40, dtype=np.float32))
    monkeypatch.setattr(la, '_LANG_OVERRIDE', None)
    monkeypatch.setattr(la, 'FAIL_RATIO', 1.0)   # the fake places nothing; only the device matters
    out = la.align_synced_lyrics(str(audio), [{'time': 5.0, 'text': 'la la'}, {'time': 9.0, 'text': 'le le'}])
    assert len(out['words']) == 2
    assert [d for _, d, _ in whisper.loads] == devices
    la.unload_model()
    assert la._full_gpus == set()                # a later load may try every GPU again
