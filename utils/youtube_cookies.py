"""Optional YouTube authentication (cookies.txt) for age-restricted tracks.

YouTube blocks age-restricted and content-warning videos/tracks unless yt-dlp
sends cookies from a signed-in 18+ Google/YouTube account. This module:

  - validates and filters uploaded/pasted Netscape ``cookies.txt`` input so
    only YouTube/Google session cookies are retained (unrelated site cookies
    are discarded immediately);
  - stores them encrypted in the ``settings`` table (so they survive Docker
    rebuilds in both MySQL and SQLite), or reads a file path from
    ``RAINY_YOUTUBE_COOKIES`` when managed via environment/Docker secrets;
  - supplies a fresh, thread-safe ``io.StringIO`` buffer to ``yt-dlp`` per
    request (never writing plaintext cookies to temp files on disk, and never
    letting ``yt-dlp`` overwrite a mounted read-only secret);
  - classifies age-restriction / login errors vs outdated yt-dlp errors, and
    tracks active / expired / unverified status for the admin Settings UI.

Raw cookie contents are never logged or returned by any API helper.
"""
import base64
import hashlib
import io
import json
import os
import re
import threading
import time

from config import Config

ENV_VAR = 'RAINY_YOUTUBE_COOKIES'
SETTING_COOKIES = 'youtube_cookies'
SETTING_META = 'youtube_cookies_meta'

VALID_MODES = ('fallback', 'always')
DEFAULT_MODE = 'fallback'

MAX_RAW_BYTES = 5 * 1024 * 1024       # accept full-browser exports up to 5 MB
MAX_FILTERED_BYTES = 36 * 1024        # keeps Fernet payload well below MySQL TEXT (64 KB)

_ALLOWED_DOMAIN_SUFFIXES = (
    'youtube.com',
    'google.com',
    'youtu.be',
    'googlevideo.com',
    'googleusercontent.com',
    'gstatic.com',
)

# Same cookies yt-dlp's YoutubeBaseInfoExtractor._has_auth_cookies requires.
_YT_SAPISID_COOKIES = {'SAPISID', '__Secure-1PAPISID', '__Secure-3PAPISID'}
_YT_LOGIN_COOKIE = 'LOGIN_INFO'

_WEAK_SECRETS = {
    '', 'dev-secret-key-change-in-production',
    'change-this-to-a-long-random-value',
}

_AGE_RESTRICTED_RE = re.compile(
    r'confirm your age|age-?restricted|account age-?verification|'
    r'verify your age|inappropriate for some users|'
    r'inappropriate or offensive to some audiences|content warning|'
    r'confirm you are old enough',
    re.IGNORECASE,
)

_AGE_UNVERIFIED_RE = re.compile(
    r'account age-?verification|'
    r'(?:your account|account).{0,60}(?:verify your age|age-?verif)',
    re.IGNORECASE,
)

_BOT_CHECK_RE = re.compile(
    r"sign in to confirm you['’]re not a bot",
    re.IGNORECASE,
)

_PRIVATE_OR_MEMBERS_RE = re.compile(
    r'private video|members-only|join this channel to get access',
    re.IGNORECASE,
)

_GENERIC_AUTH_RE = re.compile(
    r'use --cookies(?:-from-browser)?|please sign in',
    re.IGNORECASE,
)

_USER_AGENT = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
    'AppleWebKit/537.36 (KHTML, like Gecko) '
    'Chrome/131.0.0.0 Safari/537.36'
)

_cache_lock = threading.Lock()
_db_cache = {'ts': 0.0, 'text': None, 'unreadable': False}
_env_cache = {'path': None, 'mtime': None, 'text': None, 'error': None, 'count': 0}
_meta_cache = {'ts': 0.0, 'meta': None}
_CACHE_TTL = 5.0
_LAST_SUCCESS_WRITE = 0.0


# ------------------------------------------------------------------ error classification

def is_age_restricted_error(error):
    """True when yt-dlp failed because YouTube requires 18+ age confirmation."""
    return bool(error and _AGE_RESTRICTED_RE.search(str(error)))


def is_age_unverified_error(error):
    """True when the signed-in Google account itself needs 18+ verification."""
    return bool(error and _AGE_UNVERIFIED_RE.search(str(error)))


def is_bot_check_error(error):
    """True when YouTube challenged the request with a bot sign-in gate."""
    return bool(error and _BOT_CHECK_RE.search(str(error)))


def is_private_video_error(error):
    """True for private / members-only videos (not an indicator of expired cookies)."""
    return bool(error and _PRIVATE_OR_MEMBERS_RE.search(str(error)))


def should_retry_with_cookies(error):
    """True when retrying with YouTube session cookies can unlock this error."""
    if not error:
        return False
    msg = str(error)
    if is_age_restricted_error(msg) or is_bot_check_error(msg):
        return True
    if _GENERIC_AUTH_RE.search(msg) and not is_private_video_error(msg):
        return True
    return False


def _sanitize_error(error, limit=220):
    text = re.sub(r'\s+', ' ', str(error or '')).strip()
    # Strip ANSI escape sequences if yt-dlp emitted them.
    text = re.sub(r'\x1b\[[0-9;]*m', '', text)
    return text[:limit]


# ------------------------------------------------------------------ Netscape parser

def _domain_allowed(raw_domain):
    dom = raw_domain
    if dom.startswith('#HttpOnly_'):
        dom = dom[len('#HttpOnly_'):]
    host = dom.lstrip('.').lower()
    if not host or any(c.isspace() for c in host):
        return False, ''
    for suffix in _ALLOWED_DOMAIN_SUFFIXES:
        if host == suffix or host.endswith('.' + suffix):
            return True, host
    return False, host


def parse_and_filter_cookies(raw_text):
    """Validate Netscape ``cookies.txt`` input and keep only YouTube/Google cookies.

    Raises ``ValueError`` with a user-facing message when the input is empty,
    malformed, oversized, or lacks signed-in YouTube session cookies.
    """
    if not isinstance(raw_text, str):
        raise ValueError('Cookie content must be text.')
    raw_bytes = raw_text.encode('utf-8', errors='replace')
    if len(raw_bytes) > MAX_RAW_BYTES:
        raise ValueError('Cookie file is too large (maximum 5 MB).')

    cleaned = raw_text.lstrip('\ufeff').strip()
    if not cleaned:
        raise ValueError('Cookie content is empty.')

    kept_lines = ['# Netscape HTTP Cookie File']
    kept_domains = set()
    yt_cookie_names = set()
    cookie_count = 0
    dropped_other_domains = 0
    malformed_lines = 0
    now = int(time.time())
    expired_auth_only = False
    active_auth_seen = False

    for raw_line in cleaned.splitlines():
        line = raw_line.strip('\r\n')
        stripped = line.strip()
        if not stripped:
            continue
        # Netscape comments start with '#', except '#HttpOnly_' cookie rows.
        if stripped.startswith('#') and not stripped.startswith('#HttpOnly_'):
            continue

        parts = line.split('\t')
        if len(parts) != 7:
            malformed_lines += 1
            continue

        domain, flag, path, secure, expires, name, value = parts
        if not domain or not name or '\x00' in line:
            malformed_lines += 1
            continue

        flag_up = flag.strip().upper()
        secure_up = secure.strip().upper()
        if flag_up not in ('TRUE', 'FALSE') or secure_up not in ('TRUE', 'FALSE'):
            malformed_lines += 1
            continue

        exp_str = expires.strip() or '0'
        try:
            exp_val = int(float(exp_str))
            if exp_val < 0:
                exp_val = 0
        except ValueError:
            malformed_lines += 1
            continue

        allowed, host = _domain_allowed(domain.strip())
        if not allowed:
            dropped_other_domains += 1
            continue

        is_yt_domain = host == 'youtube.com' or host.endswith('.youtube.com')
        if is_yt_domain:
            if exp_val and exp_val < now:
                if name == _YT_LOGIN_COOKIE or name in _YT_SAPISID_COOKIES:
                    expired_auth_only = True
                continue
            yt_cookie_names.add(name)
            if name == _YT_LOGIN_COOKIE or name in _YT_SAPISID_COOKIES:
                active_auth_seen = True
        elif exp_val and exp_val < now:
            continue

        kept_domains.add(host)
        kept_lines.append('\t'.join((
            domain.strip(),
            flag_up,
            path.strip() or '/',
            secure_up,
            str(exp_val),
            name.strip(),
            value,
        )))
        cookie_count += 1

    if cookie_count == 0:
        if expired_auth_only and not active_auth_seen:
            raise ValueError('These YouTube cookies have already expired. Export fresh cookies from a signed-in session.')
        if dropped_other_domains > 0:
            raise ValueError('No YouTube or Google cookies found in this file.')
        if malformed_lines > 0:
            raise ValueError('Invalid cookies.txt format. Export cookies in Netscape format (tab-separated).')
        raise ValueError('No valid cookies found.')

    has_login = _YT_LOGIN_COOKIE in yt_cookie_names
    has_sapisid = bool(yt_cookie_names & _YT_SAPISID_COOKIES)
    if not (has_login and has_sapisid):
        raise ValueError(
            'Missing signed-in YouTube session cookies (LOGIN_INFO / SAPISID). '
            'Sign in to youtube.com before exporting cookies.'
        )

    output = '\n'.join(kept_lines) + '\n'
    if len(output.encode('utf-8')) > MAX_FILTERED_BYTES:
        raise ValueError('Filtered YouTube/Google cookies exceed the storage limit.')

    # Confirm the cookie jar parses cleanly before saving.
    _build_cookiejar(output)

    return {
        'text': output,
        'cookie_count': cookie_count,
        'dropped_count': dropped_other_domains,
        'domains': sorted(kept_domains),
    }


def _build_cookiejar(cookies_text):
    """Parse Netscape cookie text into a CookieJar (yt-dlp's jar when available)."""
    try:
        from yt_dlp.cookies import YoutubeDLCookieJar
        jar = YoutubeDLCookieJar(io.StringIO(cookies_text))
        jar.load()
        return jar
    except ImportError:
        import http.cookiejar
        jar = http.cookiejar.MozillaCookieJar()
        jar._really_load(io.StringIO(cookies_text), '<memory>', ignore_discard=True, ignore_expires=False)
        return jar


# ------------------------------------------------------------------ encryption

def _fernet():
    key = (Config.FLASK_SECRET_KEY or '').strip()
    if key in _WEAK_SECRETS or len(key) < 32:
        return None
    from cryptography.fernet import Fernet
    derived = hashlib.sha256(b'rainy-youtube-cookies-v1:' + key.encode('utf-8')).digest()
    return Fernet(base64.urlsafe_b64encode(derived))


def _encrypt(plaintext):
    f = _fernet()
    if f is None:
        # Only reachable under RAINY_DEV=1 with no FLASK_SECRET_KEY configured.
        return 'plain:v1:' + plaintext
    token = f.encrypt(plaintext.encode('utf-8')).decode('ascii')
    return 'enc:v1:' + token


def _decrypt(stored):
    """Return (plaintext | None, unreadable: bool)."""
    if not stored:
        return None, False
    if stored.startswith('enc:v1:'):
        f = _fernet()
        if f is None:
            return None, True
        try:
            raw = f.decrypt(stored[len('enc:v1:'):].encode('ascii')).decode('utf-8')
            return raw, False
        except Exception:
            return None, True
    if stored.startswith('plain:v1:'):
        return stored[len('plain:v1:'):], False
    return None, True


# ------------------------------------------------------------------ storage & metadata

def _invalidate_caches():
    with _cache_lock:
        _db_cache['ts'] = 0.0
        _meta_cache['ts'] = 0.0


def _read_meta():
    now = time.time()
    with _cache_lock:
        if _meta_cache['meta'] is not None and now - _meta_cache['ts'] < _CACHE_TTL:
            return dict(_meta_cache['meta'])
    try:
        from models.settings import SettingsModel
        raw = SettingsModel.get_setting(SETTING_META)
        data = json.loads(raw) if raw else {}
        if not isinstance(data, dict):
            data = {}
    except Exception:
        data = {}
    with _cache_lock:
        _meta_cache['ts'] = now
        _meta_cache['meta'] = dict(data)
    return data


def _write_meta(meta):
    from models.settings import SettingsModel
    payload = json.dumps(meta, separators=(',', ':'))
    SettingsModel.set_setting(SETTING_META, payload)
    with _cache_lock:
        _meta_cache['ts'] = time.time()
        _meta_cache['meta'] = dict(meta)


def env_cookies_path():
    return (os.environ.get(ENV_VAR) or '').strip()


def _read_env_cookies():
    """Return (text | None, count: int, error | None) when RAINY_YOUTUBE_COOKIES is set."""
    path = env_cookies_path()
    if not path:
        return None, 0, None
    if not os.path.isfile(path):
        return None, 0, f'{ENV_VAR} points to a file that does not exist.'
    try:
        mtime = os.path.getmtime(path)
    except OSError as e:
        return None, 0, f'Cannot read {ENV_VAR}: {e}'
    with _cache_lock:
        if _env_cache['path'] == path and _env_cache['mtime'] == mtime:
            return _env_cache['text'], _env_cache['count'], _env_cache['error']
    try:
        with open(path, 'r', encoding='utf-8', errors='replace') as fh:
            parsed = parse_and_filter_cookies(fh.read())
        text, count, err = parsed['text'], parsed['cookie_count'], None
    except Exception as e:
        text, count, err = None, 0, _sanitize_error(e)
    with _cache_lock:
        _env_cache.update({'path': path, 'mtime': mtime, 'text': text, 'count': count, 'error': err})
    return text, count, err


def _read_db_cookies():
    """Return (text | None, unreadable: bool)."""
    now = time.time()
    with _cache_lock:
        if now - _db_cache['ts'] < _CACHE_TTL:
            return _db_cache['text'], _db_cache['unreadable']
    try:
        from models.settings import SettingsModel
        stored = SettingsModel.get_setting(SETTING_COOKIES)
    except Exception:
        return None, False
    text, unreadable = _decrypt(stored)
    with _cache_lock:
        _db_cache['ts'] = now
        _db_cache['text'] = text
        _db_cache['unreadable'] = unreadable
    return text, unreadable


def get_cookies_text():
    """Active Netscape cookie text (env file wins over DB), or None."""
    if env_cookies_path():
        text, _count, _err = _read_env_cookies()
        return text
    text, _unreadable = _read_db_cookies()
    return text


def cookiefile_buffer():
    """A fresh, thread-safe ``io.StringIO`` for ``yt_dlp.YoutubeDL({'cookiefile': ...})``, or None."""
    text = get_cookies_text()
    if not text:
        return None
    return io.StringIO(text)


def has_cookies():
    return bool(get_cookies_text())


def get_mode():
    meta = _read_meta()
    mode = meta.get('mode')
    return mode if mode in VALID_MODES else DEFAULT_MODE


def should_use_by_default():
    """True only when mode is 'always' and cookies are currently available."""
    return get_mode() == 'always' and has_cookies()


def save_cookies(raw_text, mode=None):
    """Validate, filter, encrypt and persist YouTube cookies in the DB.

    Raises ``ValueError`` if env-managed or if the cookie input is invalid.
    """
    if env_cookies_path():
        raise ValueError(f'Cookies are managed via the {ENV_VAR} environment variable.')
    parsed = parse_and_filter_cookies(raw_text)
    from models.settings import SettingsModel
    SettingsModel.set_setting(SETTING_COOKIES, _encrypt(parsed['text']))
    prev = _read_meta()
    chosen_mode = mode if mode in VALID_MODES else (prev.get('mode') if prev.get('mode') in VALID_MODES else DEFAULT_MODE)
    meta = {
        'mode': chosen_mode,
        'state': 'active',
        'cookie_count': parsed['cookie_count'],
        'updated_at': time.time(),
        'last_used_at': None,
        'last_tested_at': None,
        'last_error': None,
        'last_error_at': None,
        'account_hint': None,
    }
    _write_meta(meta)
    with _cache_lock:
        _db_cache['ts'] = time.time()
        _db_cache['text'] = parsed['text']
        _db_cache['unreadable'] = False
    return {
        'cookie_count': parsed['cookie_count'],
        'dropped_count': parsed['dropped_count'],
        'status': status(),
    }


def set_mode(mode):
    if mode not in VALID_MODES:
        raise ValueError(f"Mode must be one of: {', '.join(VALID_MODES)}")
    meta = _read_meta()
    meta['mode'] = mode
    _write_meta(meta)
    return status()


def delete_cookies():
    if env_cookies_path():
        raise ValueError(f'Cookies are managed via the {ENV_VAR} environment variable.')
    from models.settings import SettingsModel
    SettingsModel.delete_setting(SETTING_COOKIES)
    meta = _read_meta()
    kept_mode = meta.get('mode') if meta.get('mode') in VALID_MODES else DEFAULT_MODE
    _write_meta({'mode': kept_mode})
    with _cache_lock:
        _db_cache['ts'] = time.time()
        _db_cache['text'] = None
        _db_cache['unreadable'] = False
    return status()


def record_success():
    """Mark the configured cookies as active after a successful authenticated yt-dlp call."""
    global _LAST_SUCCESS_WRITE
    now = time.time()
    meta = _read_meta()
    # Avoid writing to the DB on every track in a big playlist if already active.
    if meta.get('state') == 'active' and not meta.get('last_error') and (now - _LAST_SUCCESS_WRITE) < 60.0:
        return
    try:
        meta['state'] = 'active'
        meta['last_used_at'] = now
        meta['last_error'] = None
        meta['last_error_at'] = None
        _write_meta(meta)
        _LAST_SUCCESS_WRITE = now
    except Exception:
        pass


def record_auth_failure(error):
    """Record that an authenticated yt-dlp call was rejected (expired or unverified 18+)."""
    now = time.time()
    try:
        meta = _read_meta()
        if is_age_unverified_error(error):
            meta['state'] = 'unverified'
            meta['last_error'] = 'Google account requires 18+ age verification.'
        else:
            meta['state'] = 'expired'
            meta['last_error'] = _sanitize_error(error) or 'YouTube rejected the configured session cookies.'
        meta['last_error_at'] = now
        _write_meta(meta)
    except Exception:
        pass


def status():
    """Safe, non-sensitive status dict for the admin Settings UI."""
    meta = _read_meta()
    mode = meta.get('mode') if meta.get('mode') in VALID_MODES else DEFAULT_MODE
    env_path = env_cookies_path()

    if env_path:
        text, count, err = _read_env_cookies()
        configured = bool(text)
        state = (meta.get('state') if configured else 'error') or 'active'
        if not configured:
            last_error = err
        else:
            last_error = meta.get('last_error')
        return {
            'configured': configured,
            'source': 'env',
            'mode': mode,
            'state': state if configured else 'error',
            'cookie_count': count,
            'updated_at': None,
            'last_used_at': meta.get('last_used_at'),
            'last_tested_at': meta.get('last_tested_at'),
            'last_error': last_error,
            'last_error_at': meta.get('last_error_at'),
            'account_hint': meta.get('account_hint'),
        }

    text, unreadable = _read_db_cookies()
    if unreadable:
        return {
            'configured': False,
            'source': 'db',
            'mode': mode,
            'state': 'error',
            'cookie_count': 0,
            'updated_at': meta.get('updated_at'),
            'last_used_at': meta.get('last_used_at'),
            'last_tested_at': meta.get('last_tested_at'),
            'last_error': 'Saved cookies could not be decrypted (FLASK_SECRET_KEY changed). Upload them again.',
            'last_error_at': meta.get('last_error_at'),
            'account_hint': None,
        }

    configured = bool(text)
    state = (meta.get('state') or 'active') if configured else 'none'
    return {
        'configured': configured,
        'source': 'db' if configured else None,
        'mode': mode,
        'state': state,
        'cookie_count': meta.get('cookie_count', 0) if configured else 0,
        'updated_at': meta.get('updated_at') if configured else None,
        'last_used_at': meta.get('last_used_at') if configured else None,
        'last_tested_at': meta.get('last_tested_at') if configured else None,
        'last_error': meta.get('last_error') if configured else None,
        'last_error_at': meta.get('last_error_at') if configured else None,
        'account_hint': meta.get('account_hint') if configured else None,
    }


# ------------------------------------------------------------------ live verification

def _sapisid_auth_header(jar, origin='https://www.youtube.com'):
    sapisid = None
    for c in jar:
        dom = (c.domain or '').lstrip('.').lower()
        if dom == 'youtube.com' or dom.endswith('.youtube.com'):
            if c.name == 'SAPISID':
                sapisid = c.value
                break
            if c.name in ('__Secure-3PAPISID', '__Secure-1PAPISID') and not sapisid:
                sapisid = c.value
    if not sapisid:
        return None
    ts = int(time.time())
    digest = hashlib.sha1(f'{ts} {sapisid} {origin}'.encode('utf-8')).hexdigest()
    return f'SAPISIDHASH {ts}_{digest}'


def _extract_account_hint(payload):
    """Best-effort display name / @handle from Innertube account_menu JSON."""
    def _walk(node):
        if isinstance(node, dict):
            hdr = node.get('activeAccountHeaderRenderer')
            if isinstance(hdr, dict):
                handle = (hdr.get('channelHandle') or {}).get('simpleText')
                name = (hdr.get('accountName') or {}).get('simpleText')
                label = (handle or name or '').strip()
                if label:
                    return label[:60]
            for v in node.values():
                found = _walk(v)
                if found:
                    return found
        elif isinstance(node, list):
            for item in node:
                found = _walk(item)
                if found:
                    return found
        return None

    return _walk(payload)


def _is_logged_in_response(payload):
    for svc in (payload.get('responseContext') or {}).get('serviceTrackingParams') or []:
        for p in svc.get('params') or []:
            if p.get('key') == 'logged_in' and str(p.get('value')) == '1':
                return True
    return _extract_account_hint(payload) is not None


def test_cookies(test_url=None):
    """Verify configured cookies against YouTube (session check or optional YouTube URL).

    Returns ``{'ok': bool, 'message'?: str, 'error'?: str, 'account'?: str,
    'title'?: str, 'status': dict}``.
    """
    text = get_cookies_text()
    if not text:
        return {'ok': False, 'error': 'No YouTube cookies are configured.', 'status': status()}

    test_url = (test_url or '').strip()
    now = time.time()

    if test_url:
        from utils.youtube import YouTubeDownloader, YOUTUBE_EXTRACTORS
        from utils import ytdlp_manager
        dl = YouTubeDownloader('')
        if not dl._is_valid_youtube_url(test_url):
            return {
                'ok': False,
                'error': 'Please enter a valid YouTube or YouTube Music video URL.',
                'status': status(),
            }
        ydl_opts = {
            'format': 'bestaudio/best',
            'quiet': True,
            'no_warnings': True,
            'allowed_extractors': YOUTUBE_EXTRACTORS,
            'cookiefile': io.StringIO(text),
        }
        try:
            with ytdlp_manager.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(test_url, download=False)
            if not info or (not info.get('url') and not info.get('formats')):
                raise RuntimeError('No playable audio formats returned for this video.')
            title = (info.get('title') or '').strip()
            meta = _read_meta()
            meta['state'] = 'active'
            meta['last_tested_at'] = now
            meta['last_used_at'] = now
            meta['last_error'] = None
            meta['last_error_at'] = None
            _write_meta(meta)
            return {
                'ok': True,
                'verified_url': True,
                'title': title,
                'status': status(),
            }
        except Exception as e:
            err = _sanitize_error(e)
            if should_retry_with_cookies(err):
                record_auth_failure(err)
                meta = _read_meta()
                meta['last_tested_at'] = now
                _write_meta(meta)
            return {
                'ok': False,
                'error': err or 'Failed to extract audio with configured cookies.',
                'status': status(),
            }

    # Lightweight live session check against YouTube's Innertube account_menu
    # (bypasses EU consent HTML redirects and avoids browser cookie rotation).
    import requests
    jar = _build_cookiejar(text)
    origin = 'https://www.youtube.com'
    headers = {
        'User-Agent': _USER_AGENT,
        'Origin': origin,
        'X-Origin': origin,
        'Content-Type': 'application/json',
    }
    auth = _sapisid_auth_header(jar, origin=origin)
    if auth:
        headers['Authorization'] = auth
    body = {
        'context': {
            'client': {
                'clientName': 'WEB',
                'clientVersion': '2.20260101.00.00',
            }
        }
    }
    try:
        resp = requests.post(
            'https://www.youtube.com/youtubei/v1/account/account_menu',
            json=body,
            headers=headers,
            cookies=jar,
            timeout=12,
        )
        resp.raise_for_status()
        payload = resp.json()
    except Exception as e:
        return {
            'ok': False,
            'error': f'Could not reach YouTube to verify cookies: {_sanitize_error(e)}',
            'status': status(),
        }

    meta = _read_meta()
    meta['last_tested_at'] = now
    if _is_logged_in_response(payload):
        account = _extract_account_hint(payload)
        meta['state'] = 'active'
        meta['last_error'] = None
        meta['last_error_at'] = None
        if account:
            meta['account_hint'] = account
        _write_meta(meta)
        return {
            'ok': True,
            'account': account,
            'status': status(),
        }

    meta['state'] = 'expired'
    meta['last_error'] = 'YouTube did not recognize this session as signed in (cookies expired or revoked).'
    meta['last_error_at'] = now
    _write_meta(meta)
    return {
        'ok': False,
        'error': meta['last_error'],
        'status': status(),
    }
