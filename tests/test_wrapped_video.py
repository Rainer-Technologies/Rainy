"""Unit tests for Rainy Wrapped Remotion video compiler, scene director & routes."""
from utils import wrapped_compiler


def test_build_scenes_includes_and_skips_optional_sections():
    full = wrapped_compiler._build_scenes('kinetic', seed=42, has_genres=True,
                                          has_artists=True, has_songs=True, has_wildcard=True)
    kinds = [s['kind'] for s in full]
    assert kinds == ['intro', 'scale', 'rhythm', 'genres', 'artists', 'top_song', 'top_songs', 'wildcard', 'outro']
    assert full[-1]['transitionFrames'] == 0
    # Comfortable pacing: total duration ~42-55s @ 30fps
    total_frames = sum(s['durationInFrames'] for s in full)
    assert 1300 <= total_frames <= 1800

    minimal = wrapped_compiler._build_scenes('vinyl', seed=7, has_genres=False,
                                             has_artists=True, has_songs=True, has_wildcard=False)
    min_kinds = [s['kind'] for s in minimal]
    assert 'genres' not in min_kinds
    assert 'wildcard' not in min_kinds
    assert min_kinds[0] == 'intro' and min_kinds[-1] == 'outro'


def test_build_scenes_varies_transitions_by_theme():
    vinyl = wrapped_compiler._build_scenes('vinyl', seed=10, has_genres=True,
                                           has_artists=True, has_songs=True, has_wildcard=True)
    kinetic = wrapped_compiler._build_scenes('kinetic', seed=10, has_genres=True,
                                             has_artists=True, has_songs=True, has_wildcard=True)
    assert any(s['transition'] == 'light-leak' for s in vinyl)
    assert all(s['transition'] != 'light-leak' for s in kinetic)


def test_palette_extraction_fallback_returns_complete_tokens():
    pal = wrapped_compiler._extract_palette(None, 'glass', seed=3)
    for key in ('bg', 'bgAlt', 'surface', 'accent', 'accentSoft', 'secondary',
                'text', 'textMuted', 'onAccent', 'lightLeakHue'):
        assert key in pal
    assert pal['accent'].startswith('#') and len(pal['accent']) == 7
    assert pal['bg'].startswith('#')


def test_chronotype_and_archetype_classification():
    assert wrapped_compiler._pick_chronotype(8) == 'early_bird'
    assert wrapped_compiler._pick_chronotype(14) == 'day_drifter'
    assert wrapped_compiler._pick_chronotype(19) == 'golden_hour'
    assert wrapped_compiler._pick_chronotype(22) == 'night_owl'
    assert wrapped_compiler._pick_chronotype(2) == 'after_hours'

    assert wrapped_compiler._pick_archetype(
        {'varietyPct': 50, 'longestStreakInPeriod': 16, 'totalPlays': 100}, 22, []
    ) == 'streak_machine'
    assert wrapped_compiler._pick_archetype(
        {'varietyPct': 18, 'longestStreakInPeriod': 3, 'totalPlays': 80}, 15, []
    ) == 'devoted_looper'
    assert wrapped_compiler._pick_archetype(
        {'varietyPct': 85, 'longestStreakInPeriod': 3, 'totalPlays': 40}, 15, []
    ) == 'sonic_explorer'


def test_find_hook_start_clamps_safely(monkeypatch):
    monkeypatch.setattr(wrapped_compiler.Database, 'execute_query', lambda *a, **kw: None)
    assert wrapped_compiler._find_hook_start(1, 200) == 60.0
    assert wrapped_compiler._find_hook_start(1, 20) == 0.0
    assert wrapped_compiler._find_hook_start(1, 30) == 12.0


def test_wrapped_routes_require_auth(anon_client):
    assert anon_client.get('/api/insights/wrapped/periods').status_code == 401
    assert anon_client.post('/api/insights/wrapped/render', json={'period_type': 'month', 'year': 2026, 'month': 11}).status_code == 401
    assert anon_client.get('/api/insights/wrapped/jobs').status_code == 401


def test_outro_styles_exclude_monolith_dark():
    assert 'monolith_dark' not in wrapped_compiler.OUTRO_STYLES
    assert set(wrapped_compiler.OUTRO_STYLES) == {
        'obsidian_replay',
        'velvet_spotlight',
        'cover_flow_noir',
    }


def test_worker_stderr_summary_surfaces_root_cause():
    from utils import wrapped_worker

    stderr = (
        "Downloading Chrome Headless Shell - 131.1 Mb\n"
        "Error: Failed to launch the browser process! libnss3.so: cannot open shared object file\n"
        "    at launch (/app/wrapped-video/node_modules/@remotion/renderer/dist/index.js:12:3)\n"
    )
    msg = wrapped_worker._summarize_stderr(stderr)
    assert 'libnss3.so' in msg


def test_worker_ensure_remotion_ready_errors_cleanly_without_node(monkeypatch):
    import pytest
    from utils import wrapped_worker

    monkeypatch.setattr(wrapped_worker.shutil, 'which', lambda name: None)
    with pytest.raises(RuntimeError, match='Node.js 18\\+'):
        wrapped_worker.ensure_remotion_ready()
