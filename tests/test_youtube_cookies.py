"""Tests for YouTube cookies auth: validation, encrypted storage, fallback, API, Spotify fallback."""
import io
import time
import uuid

import pytest

import app as app_module
from config import Config
from conftest import sign_in
from models.settings import SettingsModel
from models.user import UserModel
from utils import youtube_cookies as yc
from utils import ytdlp_manager as ytm
from utils.import_jobs import download_best_spotify_match
from utils.youtube import YouTubeDownloader


FUTURE_EXP = int(time.time()) + 86400 * 30
PAST_EXP = int(time.time()) - 3600

VALID_COOKIES = (
    "# Netscape HTTP Cookie File\n"
    f".youtube.com\tTRUE\t/\tTRUE\t{FUTURE_EXP}\tLOGIN_INFO\tAFmmF2swRQIhFAKE\n"
    f".youtube.com\tTRUE\t/\tTRUE\t{FUTURE_EXP}\tSAPISID\tFAKE_SAPISID_VALUE\n"
    f"#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t{FUTURE_EXP}\t__Secure-3PSID\tFAKE_3PSID\n"
    f".google.com\tTRUE\t/\tTRUE\t{FUTURE_EXP}\tSID\tFAKE_GOOGLE_SID\n"
    f".unrelated-bank.example\tTRUE\t/\tTRUE\t{FUTURE_EXP}\tSESSION\tSECRET_BANK_TOKEN\n"
)


@pytest.fixture(autouse=True)
def isolate_cookies(monkeypatch):
    monkeypatch.delenv(yc.ENV_VAR, raising=False)
    for flag in ('_import_worker_started', '_enrichment_worker_started', '_sync_worker_started',
                 '_lightshow_worker_started', '_lyrics_worker_started', '_ytdlp_worker_started'):
        monkeypatch.setattr(app_module, flag, True)

    prev_cookies = SettingsModel.get_setting(yc.SETTING_COOKIES)
    prev_meta = SettingsModel.get_setting(yc.SETTING_META)
    SettingsModel.delete_setting(yc.SETTING_COOKIES)
    SettingsModel.delete_setting(yc.SETTING_META)
    yc._invalidate_caches()
    monkeypatch.setattr(yc, '_LAST_SUCCESS_WRITE', 0.0)
    yield
    if prev_cookies is not None:
        SettingsModel.set_setting(yc.SETTING_COOKIES, prev_cookies)
    else:
        SettingsModel.delete_setting(yc.SETTING_COOKIES)
    if prev_meta is not None:
        SettingsModel.set_setting(yc.SETTING_META, prev_meta)
    else:
        SettingsModel.delete_setting(yc.SETTING_META)
    yc._invalidate_caches()


def _make_user(role='user'):
    tag = uuid.uuid4().hex[:8]
    uid = UserModel.create_user(f'ytc-{tag}', f'ytc-{tag}@example.invalid', 'password123', role=role)
    return uid


# ------------------------------------------------------------------ parser

def test_parse_filters_unrelated_domains_and_keeps_httponly():
    parsed = yc.parse_and_filter_cookies('\ufeff' + VALID_COOKIES.replace('\n', '\r\n'))
    assert parsed['cookie_count'] == 4
    assert parsed['dropped_count'] == 1
    assert 'unrelated-bank.example' not in parsed['text']
    assert 'SECRET_BANK_TOKEN' not in parsed['text']
    assert '#HttpOnly_.youtube.com' in parsed['text']
    assert 'LOGIN_INFO' in parsed['text']


def test_parse_rejects_logged_out_or_malformed_or_expired():
    with pytest.raises(ValueError, match='empty'):
        yc.parse_and_filter_cookies('   \n  ')

    with pytest.raises(ValueError, match='Netscape'):
        yc.parse_and_filter_cookies('not a netscape file\njust random text')

    logged_out = (
        "# Netscape HTTP Cookie File\n"
        f".youtube.com\tTRUE\t/\tTRUE\t{FUTURE_EXP}\tVISITOR_INFO1_LIVE\tABC\n"
    )
    with pytest.raises(ValueError, match='LOGIN_INFO'):
        yc.parse_and_filter_cookies(logged_out)

    expired = (
        "# Netscape HTTP Cookie File\n"
        f".youtube.com\tTRUE\t/\tTRUE\t{PAST_EXP}\tLOGIN_INFO\tOLD\n"
        f".youtube.com\tTRUE\t/\tTRUE\t{PAST_EXP}\tSAPISID\tOLD\n"
    )
    with pytest.raises(ValueError, match='expired'):
        yc.parse_and_filter_cookies(expired)


# ------------------------------------------------------------------ storage & encryption

def test_save_encrypts_at_rest_and_round_trips(monkeypatch):
    monkeypatch.setattr(Config, 'FLASK_SECRET_KEY', 'a' * 64)
    res = yc.save_cookies(VALID_COOKIES)
    assert res['cookie_count'] == 4
    assert res['dropped_count'] == 1

    raw_db = SettingsModel.get_setting(yc.SETTING_COOKIES)
    assert raw_db.startswith('enc:v1:')
    assert 'FAKE_SAPISID_VALUE' not in raw_db
    assert 'SECRET_BANK_TOKEN' not in raw_db

    buf = yc.cookiefile_buffer()
    assert isinstance(buf, io.StringIO)
    assert 'FAKE_SAPISID_VALUE' in buf.getvalue()

    # Secret key rotation is handled gracefully without crashing.
    monkeypatch.setattr(Config, 'FLASK_SECRET_KEY', 'b' * 64)
    yc._invalidate_caches()
    st = yc.status()
    assert st['configured'] is False
    assert st['state'] == 'error'
    assert 'decrypted' in (st['last_error'] or '').lower()


def test_env_var_cookies_override_and_protect_db(monkeypatch, tmp_path):
    cookie_file = tmp_path / 'yt.txt'
    cookie_file.write_text(VALID_COOKIES, encoding='utf-8')
    monkeypatch.setenv(yc.ENV_VAR, str(cookie_file))
    yc._invalidate_caches()

    st = yc.status()
    assert st['configured'] is True
    assert st['source'] == 'env'
    assert st['cookie_count'] == 4

    with pytest.raises(ValueError, match=yc.ENV_VAR):
        yc.save_cookies(VALID_COOKIES)
    with pytest.raises(ValueError, match=yc.ENV_VAR):
        yc.delete_cookies()


# ------------------------------------------------------------------ classification & ytdlp integration

def test_error_classification():
    age_err = 'ERROR: [youtube] xyz: Sign in to confirm your age. This video may be inappropriate for some users.'
    eu_err = 'ERROR: [youtube] xyz: This video is age-restricted and YouTube is requiring account age-verification'
    bot_err = "ERROR: [youtube] xyz: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies"
    priv_err = 'ERROR: [youtube] xyz: Private video. Sign in if you have access to this video'

    assert yc.is_age_restricted_error(age_err)
    assert yc.should_retry_with_cookies(age_err)
    assert not ytm.looks_outdated(age_err)

    assert yc.is_age_restricted_error(eu_err)
    assert yc.is_age_unverified_error(eu_err)
    assert not ytm.looks_outdated(eu_err)

    assert yc.is_bot_check_error(bot_err)
    assert yc.should_retry_with_cookies(bot_err)
    assert ytm.looks_outdated(bot_err)

    assert yc.is_private_video_error(priv_err)
    assert not yc.should_retry_with_cookies(priv_err)


def test_youtubedl_attaches_cookies_only_in_always_mode(monkeypatch):
    seen = []

    class FakeYDL:
        def __init__(self, opts):
            seen.append(opts)

    class FakeMod:
        YoutubeDL = FakeYDL

    monkeypatch.setattr(ytm, '_fresh_module', lambda: FakeMod)
    monkeypatch.setattr(ytm, 'js_runtime', lambda: None)
    yc.save_cookies(VALID_COOKIES, mode='fallback')

    ytm.YoutubeDL({'quiet': True})
    assert 'cookiefile' not in seen[-1]

    yc.set_mode('always')
    ytm.YoutubeDL({'quiet': True})
    assert isinstance(seen[-1]['cookiefile'], io.StringIO)

    # Caller-supplied cookiefile wins
    ytm.YoutubeDL({'cookiefile': None})
    assert seen[-1]['cookiefile'] is None


# ------------------------------------------------------------------ download & preview fallback

def test_downloader_retries_with_cookies_on_age_restricted_error(monkeypatch, tmp_path):
    yc.save_cookies(VALID_COOKIES, mode='fallback')
    calls = []

    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_info(self, url, download=False):
            has_cookie = 'cookiefile' in self.opts
            calls.append(has_cookie)
            if not has_cookie:
                raise RuntimeError('Sign in to confirm your age. This video may be inappropriate for some users.')
            return {'title': 'Explicit Song', 'artist': 'Artist'}

    monkeypatch.setattr(ytm, 'YoutubeDL', FakeYDL)
    dl = YouTubeDownloader(str(tmp_path))
    info, err = dl._retry_extract_info('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    assert err is None
    assert info['title'] == 'Explicit Song'
    assert calls == [False, True]
    assert dl._last_op_used_cookies is True
    assert yc.status()['state'] == 'active'
    assert yc.status()['last_used_at'] is not None


def test_downloader_marks_cookies_expired_or_unverified_and_fails_fast(monkeypatch, tmp_path):
    yc.save_cookies(VALID_COOKIES, mode='fallback')
    attempts = []

    class FakeExpiredYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_info(self, url, download=False):
            attempts.append('cookiefile' in self.opts)
            raise RuntimeError('Sign in to confirm your age. This video may be inappropriate for some users.')

    monkeypatch.setattr(ytm, 'YoutubeDL', FakeExpiredYDL)
    dl = YouTubeDownloader(str(tmp_path))
    info, err = dl._retry_extract_info('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    assert info is None
    assert 'confirm your age' in err
    assert attempts == [False, True]  # anonymous -> cookies -> fail fast
    assert yc.status()['state'] == 'expired'

    # Now verify account age-verification marks 'unverified'
    yc.save_cookies(VALID_COOKIES, mode='fallback')
    attempts.clear()

    class FakeUnverifiedYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_info(self, url, download=False):
            attempts.append('cookiefile' in self.opts)
            if 'cookiefile' not in self.opts:
                raise RuntimeError('Sign in to confirm your age.')
            raise RuntimeError('This video is age-restricted and YouTube is requiring account age-verification')

    monkeypatch.setattr(ytm, 'YoutubeDL', FakeUnverifiedYDL)
    info, err = dl._retry_extract_info('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    assert info is None
    assert attempts == [False, True]
    assert yc.status()['state'] == 'unverified'


def test_downloader_without_cookies_fails_fast_on_age_restricted(monkeypatch, tmp_path):
    attempts = []

    class FakeYDL:
        def __init__(self, opts):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_info(self, url, download=False):
            attempts.append(1)
            raise RuntimeError('Sign in to confirm your age.')

    monkeypatch.setattr(ytm, 'YoutubeDL', FakeYDL)
    dl = YouTubeDownloader(str(tmp_path))
    info, err = dl._retry_extract_info('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    assert info is None
    assert len(attempts) == 1
    assert 'YouTube cookies' in err


def test_preview_retries_with_cookies(monkeypatch):
    from routes import music as rm
    yc.save_cookies(VALID_COOKIES, mode='fallback')
    calls = []

    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_info(self, url, download=False):
            has_cookie = 'cookiefile' in self.opts
            calls.append(has_cookie)
            if not has_cookie:
                raise RuntimeError('Sign in to confirm your age.')
            return {'url': 'https://googlevideo.test/audio'}

    monkeypatch.setattr(ytm, 'YoutubeDL', FakeYDL)
    url, err = rm._extract_preview_stream_url('abc12345678')
    assert err is None
    assert url == 'https://googlevideo.test/audio'
    assert calls == [False, True]


# ------------------------------------------------------------------ Spotify candidate fallback

def test_spotify_match_falls_back_to_close_candidate_only():
    tried = []

    class FakeDownloader:
        def download(self, url):
            vid = url.split('v=')[1]
            tried.append(vid)
            if vid == 'age_restricted_mv':
                return {'success': False, 'error': 'Sign in to confirm your age'}
            return {'success': True, 'file_path': f'/music/{vid}.mp3'}

    results = [
        {'videoId': 'age_restricted_mv', 'title': 'Song Name', 'artist': 'Great Artist'},
        {'videoId': 'topic_audio', 'title': 'Song Name', 'artist': 'Great Artist'},
        {'videoId': 'unrelated', 'title': 'Completely Different', 'artist': 'Other'},
    ]
    vid, res = download_best_spotify_match(FakeDownloader(), 'Song Name', 'Great Artist', results)
    assert vid == 'topic_audio'
    assert res['success'] is True
    assert tried == ['age_restricted_mv', 'topic_audio']

    # Does NOT fall back to an unrelated track when the close match fails
    tried.clear()
    only_bad_fallback = [
        {'videoId': 'age_restricted_mv', 'title': 'Song Name', 'artist': 'Great Artist'},
        {'videoId': 'unrelated', 'title': 'Completely Different', 'artist': 'Other'},
    ]
    vid, res = download_best_spotify_match(FakeDownloader(), 'Song Name', 'Great Artist', only_bad_fallback)
    assert vid == 'age_restricted_mv'
    assert res['success'] is False
    assert tried == ['age_restricted_mv']


# ------------------------------------------------------------------ HTTP API routes

def test_routes_require_sysadmin(app, anon_client):
    assert anon_client.get('/api/music/youtube-cookies').status_code == 401
    assert anon_client.post('/api/music/youtube-cookies', json={'cookies': VALID_COOKIES}).status_code == 401

    regular_id = _make_user(role='user')
    try:
        c = app.test_client()
        sign_in(c, regular_id)
        assert c.get('/api/music/youtube-cookies').status_code == 403
        assert c.post('/api/music/youtube-cookies', json={'cookies': VALID_COOKIES}).status_code == 403
        assert c.patch('/api/music/youtube-cookies', json={'mode': 'always'}).status_code == 403
        assert c.delete('/api/music/youtube-cookies').status_code == 403
        assert c.post('/api/music/youtube-cookies/test', json={}).status_code == 403
    finally:
        UserModel.delete_user(regular_id)


def test_routes_sysadmin_lifecycle_and_test_endpoint(app, monkeypatch):
    admin_id = _make_user(role='sysadmin')
    try:
        c = app.test_client()
        sign_in(c, admin_id)

        # Initially unconfigured
        r = c.get('/api/music/youtube-cookies')
        assert r.status_code == 200
        body = r.get_json()
        assert body['cookies']['configured'] is False
        assert body['cookies']['mode'] == 'fallback'

        # Upload via multipart file
        r = c.post(
            '/api/music/youtube-cookies',
            data={'file': (io.BytesIO(VALID_COOKIES.encode('utf-8')), 'cookies.txt'), 'mode': 'fallback'},
            content_type='multipart/form-data',
        )
        assert r.status_code == 200
        body = r.get_json()
        assert body['cookie_count'] == 4
        assert body['dropped_count'] == 1
        assert body['cookies']['configured'] is True
        assert 'FAKE_SAPISID_VALUE' not in r.get_data(as_text=True)

        # Switch mode
        r = c.patch('/api/music/youtube-cookies', json={'mode': 'always'})
        assert r.status_code == 200
        assert r.get_json()['cookies']['mode'] == 'always'

        assert c.patch('/api/music/youtube-cookies', json={'mode': 'bogus'}).status_code == 400

        # Test session via mocked Innertube account_menu
        import requests

        class FakeResp:
            def __init__(self, data):
                self._data = data

            def raise_for_status(self):
                pass

            def json(self):
                return self._data

        monkeypatch.setattr(
            requests, 'post',
            lambda *a, **kw: FakeResp({
                'responseContext': {'serviceTrackingParams': [{'params': [{'key': 'logged_in', 'value': '1'}]}]},
                'actions': [{'activeAccountHeaderRenderer': {'channelHandle': {'simpleText': '@rainy_burner'}}}],
            }),
        )
        r = c.post('/api/music/youtube-cookies/test', json={})
        assert r.status_code == 200
        body = r.get_json()
        assert body['success'] is True
        assert body['account'] == '@rainy_burner'
        assert body['cookies']['account_hint'] == '@rainy_burner'

        # Test expired session detection
        monkeypatch.setattr(
            requests, 'post',
            lambda *a, **kw: FakeResp({
                'responseContext': {'serviceTrackingParams': [{'params': [{'key': 'logged_in', 'value': '0'}]}]},
            }),
        )
        r = c.post('/api/music/youtube-cookies/test', json={})
        assert r.status_code == 400
        assert r.get_json()['cookies']['state'] == 'expired'

        # Reject non-YouTube URLs in test endpoint (SSRF protection)
        r = c.post('/api/music/youtube-cookies/test', json={'url': 'http://127.0.0.1:6969/internal'})
        assert r.status_code == 400
        assert 'valid YouTube' in r.get_json()['error']

        # Delete
        r = c.delete('/api/music/youtube-cookies')
        assert r.status_code == 200
        assert r.get_json()['cookies']['configured'] is False
    finally:
        UserModel.delete_user(admin_id)
