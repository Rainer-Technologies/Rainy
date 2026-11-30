"""Light show analyser on a synthetic, fully known track.

120 BPM, 4/4 (bar = 2 s):
  0-16 s   intro:  hats + soft pad only
  16-32 s  groove: kick on every beat, snare on 2 & 4, hats
  32-39.5  build:  kick + snare roll getting denser + noise riser
  39.5-40  silence (the pre-drop breath)
  40-64 s  drop:   loud kick/snare/sub bass + hats
  64-72 s  outro:  pad only
"""
import base64
import json
import os
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

sf = pytest.importorskip('soundfile')
pytest.importorskip('librosa')

from utils import lightshow_analyzer as A  # noqa: E402

SR = 22050
BPM = 120.0
BEAT = 60.0 / BPM
DUR = 72.0
DROP_T = 40.0
STOP_T = 39.5


def _kick(n, amp):
    t = np.arange(n) / SR
    f = 50 + 90 * np.exp(-t * 30)
    return amp * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)


def _noise_hit(n, amp, decay, rng, hp=False):
    x = rng.standard_normal(n)
    if hp:
        x = np.diff(x, prepend=0.0)
    return amp * x * np.exp(-np.arange(n) / SR * decay)


def _add(buf, t, sig):
    i = int(t * SR)
    j = min(buf.size, i + sig.size)
    if 0 <= i < buf.size:
        buf[i:j] += sig[:j - i]


def _render():
    rng = np.random.default_rng(7)
    y = np.zeros(int(DUR * SR))
    tt = np.arange(y.size) / SR
    pad = 0.05 * (np.sin(2 * np.pi * 220 * tt) + 0.6 * np.sin(2 * np.pi * 277 * tt))
    y += pad * ((tt < 32) | (tt >= 64))
    nb = int(DUR / BEAT)
    for b in range(nb):
        t = b * BEAT
        in_groove = 16 <= t < 32
        in_build = 32 <= t < STOP_T
        in_drop = DROP_T <= t < 64
        # hats on 8ths everywhere except silence/outro
        if t < STOP_T or in_drop:
            for h in (0.0, 0.5):
                _add(y, t + h * BEAT, _noise_hit(1500, 0.12 if not in_drop else 0.2, 60, rng, hp=True))
        if in_groove or in_build or in_drop:
            _add(y, t, _kick(int(0.3 * SR), 0.6 if not in_drop else 0.95))
            if b % 2 == 1:
                _add(y, t, _noise_hit(4000, 0.35 if not in_drop else 0.55, 25, rng))
        if in_build:
            prog = (t - 32) / (STOP_T - 32)
            sub = 2 if prog < 0.5 else 4
            for k in range(1, sub):
                _add(y, t + k * BEAT / sub, _noise_hit(2500, 0.2 + 0.25 * prog, 30, rng))
        if in_drop:
            _add(y, t, 0.35 * np.sin(2 * np.pi * 55 * np.arange(int(BEAT * SR)) / SR))
    # riser noise in the build
    m = (tt >= 32) & (tt < STOP_T)
    y[m] += 0.08 * ((tt[m] - 32) / (STOP_T - 32)) * np.diff(rng.standard_normal(m.sum()), prepend=0)
    y[(tt >= STOP_T) & (tt < DROP_T)] = 0.0
    return (y / np.max(np.abs(y)) * 0.9).astype(np.float32)


@pytest.fixture(scope='module')
def score(tmp_path_factory):
    path = tmp_path_factory.mktemp('ls') / 'synthetic.wav'
    sf.write(str(path), _render(), SR)
    return A.analyze_file(str(path))


def test_format(score):
    assert score['v'] == A.ANALYZER_VERSION
    assert score['fps'] == 50
    assert score['meter'] == 4
    assert abs(score['duration'] - DUR) < 0.1
    frames = int(score['duration'] * score['fps'])
    for key in ('sub', 'bass', 'mid', 'high', 'air', 'rms', 'harm', 'pan', 'vocal', 'bright'):
        raw = base64.b64decode(score['env'][key])
        assert abs(len(raw) - frames) <= 2, key
    assert set(score['onsets']) == {'k', 's', 'h'}
    assert all(s['label'] in A.SECTION_LABELS for s in score['sections'])
    assert all('group' in s and 'rep' in s for s in score['sections'])
    assert len(json.dumps(score)) < 65_000  # ~72 s of audio (v3: 10 envelopes)


def test_tempo_and_beats(score):
    assert abs(score['tempo'] - BPM) < 2.0
    beats = np.array(score['beats'])
    groove = beats[(beats > 17) & (beats < 31)]
    assert groove.size >= 20
    err = np.abs(((groove + BEAT / 2) % BEAT) - BEAT / 2)
    assert np.median(err) < 0.03


def test_downbeats_on_bar_starts(score):
    bar = 4 * BEAT
    db = np.array(score['downbeats'])
    db = db[(db > 17) & (db < 63)]
    assert db.size >= 8
    err = np.abs(((db + bar / 2) % bar) - bar / 2)
    assert np.median(err) < 0.06


def test_drop_and_stop_detected(score):
    drops = [e['t'] for e in score['events'] if e['type'] == 'drop']
    stops = [e['t'] for e in score['events'] if e['type'] == 'stop']
    # Score v3 refines drop start to the impact frame (±120 ms instead of ±2.1 s).
    assert any(abs(t - DROP_T) <= 0.12 for t in drops), score['sections']
    assert any(abs(t - STOP_T) <= 0.12 for t in stops), score['events']


def test_kicks_follow_the_beat(score):
    kicks = np.array([k[0] for k in score['onsets']['k']])
    in_drop = kicks[(kicks > DROP_T + 0.5) & (kicks < 63.5)]
    assert in_drop.size >= 40
    err = np.abs(((in_drop + BEAT / 2) % BEAT) - BEAT / 2)
    assert np.median(err) < 0.03


def test_structural_clustering_groups_matching_intro_and_outro(score):
    intro = score['sections'][0]
    outro = score['sections'][-1]
    assert intro['group'] == outro['group']
    assert outro['rep'] >= 1


def test_waltz_3_4_meter(tmp_path):
    dur = 48.0
    beat = 60.0 / 108.0
    y = np.zeros(int(dur * SR), dtype=np.float32)
    rng = np.random.default_rng(11)
    chords = [(220, 261.6, 329.6), (174.6, 220, 261.6), (196, 246.9, 293.7), (164.8, 207.6, 246.9)]
    for b in range(int(dur / beat)):
        t = b * beat
        f1, f2, f3 = chords[(b // 3) % len(chords)]
        tt = np.arange(int(beat * SR)) / SR
        amp = 0.22 if b % 3 == 0 else 0.08
        _add(y, t, amp * (np.sin(2 * np.pi * f1 * tt) + 0.7 * np.sin(2 * np.pi * f2 * tt) + 0.5 * np.sin(2 * np.pi * f3 * tt)) * np.exp(-tt * 3.5))
        if b % 3 == 0:
            _add(y, t, _kick(int(0.32 * SR), 0.9))
        else:
            _add(y, t, _noise_hit(2000, 0.22, 35, rng))
    path = tmp_path / 'waltz.wav'
    sf.write(str(path), y / np.max(np.abs(y)) * 0.9, SR)
    s = A.analyze_file(str(path))
    assert s['meter'] == 3
    db = np.array(s['downbeats'])
    assert abs(float(np.median(np.diff(db))) / beat - 3.0) < 0.1


def test_viterbi_downbeat_recovers_after_2_beat_bar_drop(tmp_path):
    dur = 48.0
    beat = 0.5
    rng = np.random.default_rng(42)
    y = np.zeros(int(dur * SR), dtype=np.float32)
    chords = [(130.8, 164.8, 196.0), (174.6, 220.0, 261.6), (196.0, 246.9, 293.7), (146.8, 174.6, 220.0)]
    t = 0.0
    bar = 0
    expected_part2 = []
    while t < dur - 0.5:
        n_beats = 2 if bar == 12 else 4
        if bar >= 14:
            expected_part2.append(t)
        f1, f2, f3 = chords[bar % len(chords)]
        for p in range(n_beats):
            bt = t + p * beat
            tt = np.arange(int(beat * SR)) / SR
            amp = 0.25 if p == 0 else 0.12
            _add(y, bt, amp * (np.sin(2 * np.pi * f1 * tt) + 0.7 * np.sin(2 * np.pi * f2 * tt) + 0.6 * np.sin(2 * np.pi * f3 * tt)))
            if p == 0:
                _add(y, bt, _kick(int(0.3 * SR), 0.95))
            elif p == 2:
                _add(y, bt, _kick(int(0.3 * SR), 0.55))
            else:
                _add(y, bt, _noise_hit(3500, 0.5, 28, rng))
        t += n_beats * beat
        bar += 1
    path = tmp_path / 'bardrop.wav'
    sf.write(str(path), y / np.max(np.abs(y)) * 0.9, SR)
    s = A.analyze_file(str(path))
    assert s['meter'] == 4
    db = np.array(s['downbeats'])
    errs = [float(np.min(np.abs(db - e))) for e in expected_part2]
    assert np.median(errs) < 0.06


def test_stereo_pan_vocal_bright_and_808_kicks(tmp_path):
    # Stereo L -> R pan + centered syllabic vocal
    dur = 20.0
    tt = np.arange(int(dur * SR)) / SR
    st = np.zeros((tt.size, 2), dtype=np.float32)
    synth = 0.25 * (np.sin(2 * np.pi * 1200 * tt) + 0.6 * np.sin(2 * np.pi * 2400 * tt))
    st[tt < 10, 0] += synth[tt < 10]
    st[tt >= 10, 1] += synth[tt >= 10]
    m_voc = (tt >= 12) & (tt < 18)
    syll = 0.5 + 0.5 * np.sin(2 * np.pi * 4.5 * tt[m_voc])
    voc = 0.55 * syll * (np.sin(2 * np.pi * 440 * tt[m_voc]) + 0.8 * np.sin(2 * np.pi * 880 * tt[m_voc]) + 0.6 * np.sin(2 * np.pi * 1760 * tt[m_voc]))
    st[m_voc, 0] += voc
    st[m_voc, 1] += voc
    p_st = tmp_path / 'stereo.wav'
    sf.write(str(p_st), st / np.max(np.abs(st)) * 0.9, SR)
    s_st = A.analyze_file(str(p_st))
    pan = np.frombuffer(base64.b64decode(s_st['env']['pan']), dtype=np.uint8) / 255.0
    vocal = np.frombuffer(base64.b64decode(s_st['env']['vocal']), dtype=np.uint8) / 255.0
    assert pan[100:400].mean() < 0.15
    assert pan[500:600].mean() > 0.85
    assert vocal[100:400].mean() < 0.25
    assert vocal[650:850].mean() > 0.65

    # Brightness on equal-amplitude low -> high tone
    ttb = np.arange(int(12 * SR)) / SR
    yb = np.where(ttb < 6, np.sin(2 * np.pi * 180 * ttb), np.sin(2 * np.pi * 3500 * ttb)).astype(np.float32) * 0.6
    p_br = tmp_path / 'bright.wav'
    sf.write(str(p_br), yb, SR)
    s_br = A.analyze_file(str(p_br))
    br = np.frombuffer(base64.b64decode(s_br['env']['bright']), dtype=np.uint8) / 255.0
    assert br[50:250].mean() < 0.15
    assert br[350:550].mean() > 0.85

    # Sustained 808 sub-kicks
    dur8 = 24.0
    y8 = np.zeros(int(dur8 * SR), dtype=np.float32)
    beat8 = 60.0 / 90.0
    for b in range(int(dur8 / beat8)):
        tt8 = np.arange(int(0.6 * SR)) / SR
        f8 = 48 + 45 * np.exp(-tt8 * 35)
        _add(y8, b * beat8, 0.9 * np.sin(2 * np.pi * np.cumsum(f8) / SR) * np.exp(-tt8 * 2.2))
    p_808 = tmp_path / 'trap808.wav'
    sf.write(str(p_808), y8 / np.max(np.abs(y8)) * 0.9, SR)
    s_808 = A.analyze_file(str(p_808))
    assert len(s_808['onsets']['k']) >= 30
