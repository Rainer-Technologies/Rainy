"""Spotify playlist importer utility.

Supports two modes:
  * Public imports via Spotify's embed page (no credentials required).
  * Ephemeral account imports via a user-supplied ``sp_dc`` session cookie,
    using Spotify's Web Player TOTP token exchange and Pathfinder GraphQL API
    to list private playlists / Liked Songs and read full track lists without
    ever persisting the cookie.
"""

import base64
import hashlib
import hmac
import json
import re
import struct
import threading
import time
import uuid

import requests


WEB_PLAYER_URL = "https://open.spotify.com/"
SERVER_TIME_URL = "https://open.spotify.com/api/server-time"
TOKEN_URL = "https://open.spotify.com/api/token"
CLIENT_TOKEN_URL = "https://clienttoken.spotify.com/v1/clienttoken"
PATHFINDER_URL = "https://api-partner.spotify.com/pathfinder/v2/query"

LIKED_SONGS_URI = "spotify:collection:tracks"
LIKED_SONGS_ID = "liked"
YOUR_EPISODES_URI = "spotify:collection:your-episodes"

WEB_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

# Verified fallbacks if a query hash moves into a lazy chunk.
_DEFAULT_QUERY_HASHES = {
    "profileAttributes": "08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0",
    "libraryV3": "83c39c86ce0bd2f045ba068154ef1bf7a75483951fa1c7f1bf28a77b9540f38c",
    "fetchPlaylist": "5c94045b048151be305a86df3e5c339309cbe07082e2f7975dbf14b055b06e6b",
    "fetchLibraryTracks": "087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240",
}

_REQUIRED_OPERATIONS = tuple(_DEFAULT_QUERY_HASHES.keys())

# Safety caps so huge libraries/playlists stay responsive and bounded.
_MAX_PLAYLISTS = 500
_MAX_TRACKS = 5000


class SpotifyAuthError(Exception):
    """Raised when the provided sp_dc cookie is invalid, expired, or rejected."""


class SpotifyApiError(Exception):
    """Raised when Spotify's Web Player / Pathfinder API fails."""


def sanitize_sp_dc(raw):
    """Clean a user-pasted sp_dc cookie value.

    Accepts raw cookie values as well as accidental copies like
    ``sp_dc=AQB...; Path=/`` or quoted strings. Returns None if invalid.
    """
    if not isinstance(raw, str):
        return None
    val = raw.strip()
    if not val:
        return None
    # Handle accidental "Cookie: ..." or "sp_dc=...; ..." paste.
    m = re.search(r'(?:^|;\s*)sp_dc\s*=\s*([^;\s]+)', val, re.IGNORECASE)
    if m:
        val = m.group(1)
    else:
        val = val.split(';', 1)[0].strip()
    val = val.strip().strip('"').strip("'").strip()
    if not val or any(ord(c) < 33 or ord(c) > 126 for c in val):
        return None
    return val


def _unescape_js_string(raw_literal):
    """Decode a single- or double-quoted JavaScript string literal."""
    if len(raw_literal) < 2:
        raise ValueError("Invalid JS string literal")
    quote = raw_literal[0]
    inner = raw_literal[1:-1]
    if quote == "'":
        # Convert JS single-quoted string into valid JSON double-quoted string.
        out = []
        i = 0
        n = len(inner)
        while i < n:
            ch = inner[i]
            if ch == '\\' and i + 1 < n:
                nxt = inner[i + 1]
                if nxt == "'":
                    out.append("'")
                elif nxt == '"':
                    out.append('\\"')
                elif nxt in ('\\', '/', 'b', 'f', 'n', 'r', 't', 'u'):
                    out.append('\\' + nxt)
                else:
                    # Unknown JS escape like \x or \a -> keep literal next char
                    out.append(nxt)
                i += 2
            elif ch == '"':
                out.append('\\"')
                i += 1
            else:
                out.append(ch)
                i += 1
        return json.loads('"' + ''.join(out) + '"')
    # Double-quoted JS string: normalize any invalid JSON escapes like \'
    normalized = re.sub(r"\\'", "'", inner)
    return json.loads('"' + normalized + '"')


def _extract_totp_secret(bundle_js):
    """Extract the newest (secret_bytes, version) pair from Spotify's web-player JS."""
    anchor = bundle_js.find('%33+9')
    if anchor == -1:
        anchor = bundle_js.find('% 33 + 9')
    if anchor == -1:
        raise SpotifyApiError("Could not locate Spotify TOTP cipher in web player bundle")

    window = bundle_js[max(0, anchor - 900):anchor]
    candidates = []

    # String-encoded secrets: {secret:'...',version:61} or {secret:"...",version:61}
    for raw_lit, ver_str in re.findall(
        r'\{secret:(\'(?:\\.|[^\'\\])*\'|"(?:\\.|[^"\\])*"),version:(\d+)\}',
        window,
    ):
        secret_str = _unescape_js_string(raw_lit)
        raw_bytes = [ord(ch) for ch in secret_str]
        candidates.append((int(ver_str), raw_bytes))

    # Byte-array secrets: {secret:[12,34,...],version:61}
    for raw_arr, ver_str in re.findall(
        r'\{secret:\[([\d,\s]+)\],version:(\d+)\}',
        window,
    ):
        raw_bytes = [int(x.strip()) for x in raw_arr.split(',') if x.strip()]
        candidates.append((int(ver_str), raw_bytes))

    if not candidates:
        raise SpotifyApiError("Could not extract Spotify TOTP secret from web player bundle")

    version, raw_bytes = max(candidates, key=lambda item: item[0])
    transformed = ''.join(str(b ^ ((i % 33) + 9)) for i, b in enumerate(raw_bytes))
    return transformed.encode('utf-8'), version


def _extract_query_hashes(bundle_js):
    """Extract live Pathfinder GraphQL persisted query SHA-256 hashes."""
    hashes = dict(_DEFAULT_QUERY_HASHES)
    for op in _REQUIRED_OPERATIONS:
        m = re.search(
            rf'["\']{re.escape(op)}["\']\s*,\s*["\']query["\']\s*,\s*["\']([0-9a-f]{{64}})["\']',
            bundle_js,
        )
        if m:
            hashes[op] = m.group(1)
    return hashes


def generate_totp(secret_bytes, timestamp_ms):
    """Generate a 6-digit SHA-1 TOTP (30-second period) matching Spotify Web Player."""
    counter = int(timestamp_ms // 1000 // 30)
    digest = hmac.new(secret_bytes, struct.pack('>Q', counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack('>I', digest[offset:offset + 4])[0] & 0x7FFFFFFF) % 1000000
    return f"{code:06d}"


class _WebPlayerBundleCache:
    """Thread-safe in-memory cache for Spotify's live Web Player TOTP secret & query hashes."""

    def __init__(self):
        self._lock = threading.Lock()
        self._bundle_url = None
        self._secret_bytes = None
        self._totp_version = None
        self._client_version = ""
        self._query_hashes = dict(_DEFAULT_QUERY_HASHES)
        self._fetched_at = 0.0
        # Client token cache: (client_id, client_version) -> (token, expires_at)
        self._client_tokens = {}

    def get_config(self, force_refresh=False, timeout=20):
        """Return dict with secret_bytes, totp_version, client_version, query_hashes, server_time."""
        with self._lock:
            now = time.time()
            # Reuse cached bundle config for up to 30 minutes unless forced.
            if (
                not force_refresh
                and self._secret_bytes is not None
                and (now - self._fetched_at) < 1800
            ):
                return {
                    "secret_bytes": self._secret_bytes,
                    "totp_version": self._totp_version,
                    "client_version": self._client_version,
                    "query_hashes": dict(self._query_hashes),
                    "server_time": None,
                }

        headers = {
            "User-Agent": WEB_USER_AGENT,
            "Accept-Language": "en-US,en;q=0.9",
        }
        try:
            page_resp = requests.get(WEB_PLAYER_URL, headers=headers, timeout=timeout)
            page_resp.raise_for_status()
            html = page_resp.text
        except requests.RequestException as e:
            raise SpotifyApiError(f"Could not reach Spotify Web Player: {e}") from e

        server_time = None
        client_version = ""
        cfg_match = re.search(
            r'<script[^>]*id="appServerConfig"[^>]*>(.*?)</script>', html, re.DOTALL
        )
        if cfg_match:
            try:
                cfg = json.loads(base64.b64decode(cfg_match.group(1).strip()).decode("utf-8"))
                server_time = cfg.get("serverTime")
                client_version = cfg.get("clientVersion") or ""
            except Exception:
                pass

        script_match = re.search(
            r'https://open\.spotifycdn\.com/cdn/build/web-player/web-player\.[^"\']+\.js',
            html,
        )
        if not script_match:
            raise SpotifyApiError("Could not locate Spotify Web Player script bundle")
        bundle_url = script_match.group(0)

        with self._lock:
            if (
                not force_refresh
                and self._bundle_url == bundle_url
                and self._secret_bytes is not None
            ):
                self._fetched_at = time.time()
                if client_version:
                    self._client_version = client_version
                return {
                    "secret_bytes": self._secret_bytes,
                    "totp_version": self._totp_version,
                    "client_version": self._client_version,
                    "query_hashes": dict(self._query_hashes),
                    "server_time": server_time,
                }

        try:
            js_resp = requests.get(bundle_url, headers=headers, timeout=max(timeout, 25))
            js_resp.raise_for_status()
            bundle_js = js_resp.text
        except requests.RequestException as e:
            raise SpotifyApiError(f"Could not download Spotify Web Player bundle: {e}") from e

        secret_bytes, totp_version = _extract_totp_secret(bundle_js)
        query_hashes = _extract_query_hashes(bundle_js)

        with self._lock:
            self._bundle_url = bundle_url
            self._secret_bytes = secret_bytes
            self._totp_version = totp_version
            if client_version:
                self._client_version = client_version
            self._query_hashes = query_hashes
            self._fetched_at = time.time()
            return {
                "secret_bytes": self._secret_bytes,
                "totp_version": self._totp_version,
                "client_version": self._client_version,
                "query_hashes": dict(self._query_hashes),
                "server_time": server_time,
            }

    def get_client_token(self, client_id, client_version, timeout=15):
        """Fetch or reuse a Spotify client-token for Pathfinder requests."""
        key = (client_id, client_version)
        now = time.time()
        with self._lock:
            cached = self._client_tokens.get(key)
            if cached and cached[1] > now + 60:
                return cached[0]

        payload = {
            "client_data": {
                "client_version": client_version or "1.2.60.0.g00000000",
                "client_id": client_id,
                "js_sdk_data": {
                    "device_brand": "unknown",
                    "device_model": "unknown",
                    "os": "windows",
                    "os_version": "NT 10.0",
                    "device_id": uuid.uuid4().hex,
                    "device_type": "computer",
                },
            }
        }
        try:
            resp = requests.post(
                CLIENT_TOKEN_URL,
                headers={
                    "User-Agent": WEB_USER_AGENT,
                    "Accept": "application/json",
                    "Content-Type": "application/json",
                },
                json=payload,
                timeout=timeout,
            )
            resp.raise_for_status()
            data = resp.json()
        except (requests.RequestException, ValueError) as e:
            raise SpotifyApiError(f"Could not obtain Spotify client token: {e}") from e

        granted = data.get("granted_token") or {}
        token = granted.get("token")
        if not token:
            raise SpotifyApiError("Spotify did not grant a client token")

        ttl = int(granted.get("refresh_after_seconds") or granted.get("expires_after_seconds") or 3600)
        with self._lock:
            self._client_tokens[key] = (token, now + max(300, min(ttl, 43200)))
        return token


_BUNDLE_CACHE = _WebPlayerBundleCache()


def _pick_image_url(images_obj):
    """Pick a reasonable thumbnail URL from Spotify's image/sources structures."""
    if not images_obj:
        return ""
    sources = None
    if isinstance(images_obj, list):
        # Could be list of {sources: [...]} or list of {url, width, height}
        if images_obj and isinstance(images_obj[0], dict):
            if "sources" in images_obj[0]:
                sources = images_obj[0].get("sources")
            elif "url" in images_obj[0]:
                sources = images_obj
    elif isinstance(images_obj, dict):
        if isinstance(images_obj.get("sources"), list):
            sources = images_obj["sources"]
        elif isinstance(images_obj.get("items"), list) and images_obj["items"]:
            first = images_obj["items"][0]
            if isinstance(first, dict):
                sources = first.get("sources")
    if not sources:
        return ""
    valid = [s for s in sources if isinstance(s, dict) and s.get("url")]
    if not valid:
        return ""
    # Prefer medium thumbnail (~300px) when sizes are known; otherwise first.
    sized = [s for s in valid if s.get("width")]
    if sized:
        best = min(sized, key=lambda s: abs(int(s["width"]) - 300))
        return best["url"]
    return valid[0]["url"]


def _extract_artists_from_track(track_data):
    """Extract deduplicated comma-separated artist names from a Pathfinder track object."""
    artists_block = track_data.get("artists")
    items = []
    if isinstance(artists_block, dict):
        items = artists_block.get("items") or []
    elif isinstance(artists_block, list):
        items = artists_block

    seen = set()
    names = []
    for item in items:
        if not isinstance(item, dict):
            continue
        profile = item.get("profile") or {}
        name = (profile.get("name") or item.get("name") or "").strip()
        if not name:
            continue
        key = name.lower()
        if key not in seen:
            seen.add(key)
            names.append(name)
    if names:
        return ", ".join(names)

    # LocalTrack fallback
    artist_name = (track_data.get("artistName") or "").strip()
    return artist_name or "Unknown Artist"


class SpotifySession:
    """Ephemeral authenticated Spotify Web Player session backed by an ``sp_dc`` cookie.

    Intended to live only for the duration of a single HTTP request (use as a
    context manager). Never persists or logs ``sp_dc`` or bearer tokens.
    """

    def __init__(self, sp_dc, timeout=20):
        cleaned = sanitize_sp_dc(sp_dc)
        if not cleaned:
            raise SpotifyAuthError("Please enter a valid sp_dc cookie value.")
        self._sp_dc = cleaned
        self._timeout = timeout
        self._session = requests.Session()
        self._session.cookies.set("sp_dc", cleaned, domain=".spotify.com")
        self._access_token = None
        self._client_id = None
        self._client_token = None
        self._client_version = ""
        self._query_hashes = dict(_DEFAULT_QUERY_HASHES)

    def __enter__(self):
        self.authenticate()
        return self

    def __exit__(self, _exc_type, _exc, _tb):
        self.close()
        return False

    def __repr__(self):
        return "<SpotifySession [ephemeral]>"

    def close(self):
        """Close underlying HTTP connections and wipe credentials from memory."""
        self._sp_dc = ""
        self._access_token = None
        self._client_token = None
        try:
            self._session.cookies.clear()
            self._session.close()
        except Exception:
            pass

    def _fetch_server_time(self):
        try:
            resp = self._session.get(
                SERVER_TIME_URL,
                headers={"User-Agent": WEB_USER_AGENT},
                timeout=min(self._timeout, 10),
            )
            if resp.ok:
                data = resp.json()
                st = data.get("serverTime")
                if st:
                    return int(st)
        except Exception:
            pass
        return int(time.time())

    def authenticate(self, _retried=False):
        """Exchange the ephemeral ``sp_dc`` cookie for a short-lived Web Player bearer token."""
        cfg = _BUNDLE_CACHE.get_config(force_refresh=_retried, timeout=self._timeout)
        self._client_version = cfg["client_version"]
        self._query_hashes = cfg["query_hashes"]

        server_time = cfg.get("server_time") or self._fetch_server_time()
        now_ms = int(time.time() * 1000)

        params = {
            "reason": "init",
            "productType": "web-player",
            "totp": generate_totp(cfg["secret_bytes"], now_ms),
            "totpServer": generate_totp(cfg["secret_bytes"], int(server_time) * 1000),
            "totpVer": str(cfg["totp_version"]),
        }
        headers = {
            "User-Agent": WEB_USER_AGENT,
            "Accept": "application/json",
            "Referer": WEB_PLAYER_URL,
        }

        try:
            resp = self._session.get(
                TOKEN_URL, params=params, headers=headers, timeout=self._timeout
            )
        except requests.RequestException as e:
            raise SpotifyApiError(f"Could not contact Spotify token service: {e}") from e

        data = {}
        try:
            data = resp.json()
        except ValueError:
            pass

        # If Spotify just rotated the TOTP secret version, refresh bundle once and retry.
        if (resp.status_code == 400 or "totpVerExpired" in data) and not _retried:
            return self.authenticate(_retried=True)

        if resp.status_code in (401, 403):
            raise SpotifyAuthError(
                "Invalid or expired sp_dc cookie. Sign in to open.spotify.com and copy a fresh sp_dc value."
            )
        if not resp.ok:
            raise SpotifyApiError(
                f"Spotify token request failed (HTTP {resp.status_code})."
            )

        access_token = data.get("accessToken")
        is_anonymous = data.get("isAnonymous", True)
        if not access_token or is_anonymous:
            raise SpotifyAuthError(
                "Invalid or expired sp_dc cookie. Sign in to open.spotify.com and copy a fresh sp_dc value."
            )

        self._access_token = access_token
        self._client_id = data.get("clientId") or "d8a5ed958d274c2e8ee717e6a4b0971d"
        self._client_token = _BUNDLE_CACHE.get_client_token(
            self._client_id, self._client_version, timeout=self._timeout
        )
        return True

    def _pathfinder(self, operation_name, variables, _retried=False):
        """Execute a persisted GraphQL query against Spotify's Pathfinder gateway."""
        if not self._access_token:
            self.authenticate()

        sha256_hash = self._query_hashes.get(operation_name)
        if not sha256_hash:
            raise SpotifyApiError(f"Missing Pathfinder hash for {operation_name}")

        headers = {
            "User-Agent": WEB_USER_AGENT,
            "Authorization": f"Bearer {self._access_token}",
            "client-token": self._client_token,
            "app-platform": "WebPlayer",
            "spotify-app-version": self._client_version,
            "Accept": "application/json",
            "Content-Type": "application/json;charset=UTF-8",
            "Origin": "https://open.spotify.com",
            "Referer": WEB_PLAYER_URL,
        }
        body = {
            "operationName": operation_name,
            "variables": variables,
            "extensions": {
                "persistedQuery": {
                    "version": 1,
                    "sha256Hash": sha256_hash,
                }
            },
        }

        try:
            resp = self._session.post(
                PATHFINDER_URL, headers=headers, json=body, timeout=self._timeout
            )
        except requests.RequestException as e:
            raise SpotifyApiError(f"Spotify API request failed: {e}") from e

        if resp.status_code in (401, 403):
            raise SpotifyAuthError(
                "Spotify session expired or unauthorized. Copy a fresh sp_dc cookie and try again."
            )
        if resp.status_code == 429:
            raise SpotifyApiError("Spotify rate limit reached. Wait a moment and try again.")

        try:
            payload = resp.json()
        except ValueError as e:
            raise SpotifyApiError(f"Unexpected response from Spotify (HTTP {resp.status_code})") from e

        errors = payload.get("errors") or []
        if errors:
            msgs = [str(err.get("message") or "") for err in errors if isinstance(err, dict)]
            joined = "; ".join(m for m in msgs if m)
            if "PersistedQueryNotFound" in joined and not _retried:
                cfg = _BUNDLE_CACHE.get_config(force_refresh=True, timeout=self._timeout)
                self._client_version = cfg["client_version"]
                self._query_hashes = cfg["query_hashes"]
                return self._pathfinder(operation_name, variables, _retried=True)
            if not payload.get("data"):
                raise SpotifyApiError(joined or f"Spotify query {operation_name} failed")

        if not resp.ok and not payload.get("data"):
            raise SpotifyApiError(f"Spotify API returned HTTP {resp.status_code}")

        return payload.get("data") or {}

    def fetch_profile(self):
        """Return basic Spotify profile metadata for the connected user."""
        data = self._pathfinder("profileAttributes", {})
        profile = (data.get("me") or {}).get("profile") or {}
        username = (profile.get("username") or "").strip()
        display_name = (profile.get("name") or username or "Spotify User").strip()
        avatar_url = _pick_image_url(profile.get("avatar"))
        return {
            "username": username,
            "display_name": display_name,
            "avatar_url": avatar_url,
        }

    def fetch_liked_count(self):
        """Return the number of tracks in the user's Liked Songs library."""
        try:
            data = self._pathfinder("fetchLibraryTracks", {"offset": 0, "limit": 1})
            tracks_page = ((data.get("me") or {}).get("library") or {}).get("tracks") or {}
            total = tracks_page.get("totalCount")
            return int(total) if total is not None else None
        except Exception:
            return None

    def fetch_playlists(self):
        """List the user's Spotify playlists (including private & collaborative) and Liked Songs."""
        profile = self.fetch_profile()
        username = profile.get("username") or ""

        playlists = []
        liked_entry = None
        seen_uris = set()
        offset = 0
        limit = 100

        while len(playlists) < _MAX_PLAYLISTS:
            data = self._pathfinder(
                "libraryV3",
                {
                    "filters": ["Playlists"],
                    "order": None,
                    "textFilter": "",
                    "features": ["LIKED_SONGS"],
                    "limit": limit,
                    "offset": offset,
                    "flatten": True,
                    "expandedFolders": [],
                    "folderUri": None,
                    "includeFoldersWhenFlattening": False,
                },
            )
            lib = (data.get("me") or {}).get("libraryV3") or {}
            items = lib.get("items") or []
            total_count = int(lib.get("totalCount") or 0)

            for entry in items:
                item = entry.get("item") if isinstance(entry, dict) else None
                if not isinstance(item, dict):
                    continue
                wrapper_type = item.get("__typename")
                entity = item.get("data") if isinstance(item.get("data"), dict) else {}

                if wrapper_type == "LibraryPseudoPlaylistResponseWrapper":
                    if entity.get("__typename") != "PseudoPlaylist":
                        continue
                    uri = entity.get("uri") or item.get("_uri") or ""
                    if uri == YOUR_EPISODES_URI or "episodes" in uri:
                        continue
                    if liked_entry is None:
                        liked_count = self.fetch_liked_count()
                        if liked_count is None or liked_count > 0:
                            liked_entry = {
                                "id": LIKED_SONGS_ID,
                                "uri": LIKED_SONGS_URI,
                                "name": (entity.get("name") or "Liked Songs").strip(),
                                "owner": profile.get("display_name") or "",
                                "cover_url": _pick_image_url(entity.get("image")),
                                "is_liked": True,
                                "is_own": True,
                                "track_count": liked_count,
                            }
                    continue

                if wrapper_type != "PlaylistResponseWrapper":
                    continue
                if entity.get("__typename") != "Playlist":
                    continue

                uri = entity.get("uri") or item.get("_uri") or ""
                if not uri or uri == YOUR_EPISODES_URI or uri in seen_uris:
                    continue
                if ":playlist:" not in uri:
                    continue
                seen_uris.add(uri)

                pid = uri.rsplit(":", 1)[-1]
                name = (entity.get("name") or "").strip()
                if not name:
                    continue

                owner_data = ((entity.get("ownerV2") or {}).get("data") or {})
                owner_name = (owner_data.get("name") or owner_data.get("username") or "").strip()
                owner_username = (owner_data.get("username") or "").strip()
                caps = entity.get("currentUserCapabilities") or {}
                is_own = bool(
                    (username and owner_username and owner_username == username)
                    or caps.get("canEditItems")
                )

                playlists.append({
                    "id": pid,
                    "uri": uri,
                    "name": name,
                    "owner": owner_name,
                    "cover_url": _pick_image_url(entity.get("images")),
                    "is_liked": False,
                    "is_own": is_own,
                    "track_count": None,
                })

            offset += len(items)
            if not items or offset >= total_count:
                break

        # Fallback: if libraryV3 didn't return a Liked Songs pseudo-playlist
        # (e.g. UnknownTypeWrapper or filtered view), check fetchLibraryTracks
        # directly so users with saved songs always see Liked Songs at the top.
        if liked_entry is None:
            liked_count = self.fetch_liked_count()
            if liked_count and liked_count > 0:
                liked_entry = {
                    "id": LIKED_SONGS_ID,
                    "uri": LIKED_SONGS_URI,
                    "name": "Liked Songs",
                    "owner": profile.get("display_name") or "",
                    "cover_url": "",
                    "is_liked": True,
                    "is_own": True,
                    "track_count": liked_count,
                }

        # Pin Liked Songs at the top if present.
        if liked_entry is not None:
            playlists.insert(0, liked_entry)

        return {
            "success": True,
            "profile": profile,
            "playlists": playlists,
        }

    def fetch_liked_tracks(self, fallback_name="Liked Songs"):
        """Fetch all tracks in the user's Liked Songs via Pathfinder pagination."""
        tracks = []
        offset = 0
        limit = 100

        while len(tracks) < _MAX_TRACKS:
            data = self._pathfinder("fetchLibraryTracks", {"offset": offset, "limit": limit})
            page = ((data.get("me") or {}).get("library") or {}).get("tracks") or {}
            items = page.get("items") or []
            total_count = int(page.get("totalCount") or 0)

            for item in items:
                if not isinstance(item, dict):
                    continue
                track_wrap = item.get("track") or {}
                track_data = track_wrap.get("data") if isinstance(track_wrap, dict) else None
                if not isinstance(track_data, dict) or track_data.get("__typename") != "Track":
                    continue
                title = (track_data.get("name") or "").strip()
                if not title:
                    continue
                duration_obj = track_data.get("duration") or track_data.get("trackDuration") or {}
                tracks.append({
                    "title": title,
                    "artist": _extract_artists_from_track(track_data),
                    "duration_ms": int(duration_obj.get("totalMilliseconds") or 0),
                    "spotify_uri": track_wrap.get("_uri") or track_data.get("uri") or "",
                })

            offset += len(items)
            if not items or offset >= total_count:
                break

        if not tracks:
            return {"success": False, "error": "No tracks found in Liked Songs."}

        return {
            "success": True,
            "name": fallback_name or "Liked Songs",
            "tracks": tracks,
        }

    def fetch_playlist_tracks(self, playlist_id_or_uri, fallback_name=None):
        """Fetch the full paginated track list of any playlist accessible to this account."""
        raw = (playlist_id_or_uri or "").strip()
        if raw in (LIKED_SONGS_ID, LIKED_SONGS_URI):
            return self.fetch_liked_tracks(fallback_name=fallback_name or "Liked Songs")

        playlist_id = SpotifyImporter().parse_playlist_id(raw)
        if not playlist_id:
            return {"success": False, "error": "Invalid Spotify playlist identifier."}

        uri = f"spotify:playlist:{playlist_id}"
        playlist_name = fallback_name or "Imported Playlist"
        tracks = []
        offset = 0
        limit = 100

        while len(tracks) < _MAX_TRACKS:
            data = self._pathfinder(
                "fetchPlaylist",
                {
                    "uri": uri,
                    "offset": offset,
                    "limit": limit,
                    "enableWatchFeedEntrypoint": False,
                    "includeEpisodeContentRatingsV2": False,
                },
            )
            pl = data.get("playlistV2") or {}
            if pl.get("__typename") != "Playlist":
                if offset == 0:
                    return {
                        "success": False,
                        "error": pl.get("message") or "Could not access this Spotify playlist.",
                    }
                break

            if offset == 0 and pl.get("name"):
                playlist_name = pl["name"].strip() or playlist_name

            content = pl.get("content") or {}
            items = content.get("items") or []
            total_count = int(content.get("totalCount") or 0)

            for item in items:
                if not isinstance(item, dict):
                    continue
                item_v2 = item.get("itemV2") or {}
                track_data = item_v2.get("data") if isinstance(item_v2, dict) else None
                if not isinstance(track_data, dict):
                    continue
                tname = track_data.get("__typename")
                if tname not in ("Track", "LocalTrack"):
                    continue
                title = (track_data.get("name") or "").strip()
                if not title:
                    continue
                duration_obj = (
                    track_data.get("trackDuration")
                    or track_data.get("duration")
                    or track_data.get("localTrackDuration")
                    or {}
                )
                tracks.append({
                    "title": title,
                    "artist": _extract_artists_from_track(track_data),
                    "duration_ms": int(duration_obj.get("totalMilliseconds") or 0),
                    "spotify_uri": track_data.get("uri") or "",
                })

            offset += len(items)
            if not items or offset >= total_count:
                break

        if not tracks:
            return {"success": False, "error": "No playable tracks found in this playlist."}

        return {
            "success": True,
            "name": playlist_name,
            "tracks": tracks,
        }


class SpotifyImporter:
    EMBED_URL = "https://open.spotify.com/embed/playlist/{playlist_id}"
    TRACK_EMBED_URL = "https://open.spotify.com/embed/track/{track_id}"
    HEADERS = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/120.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9",
    }

    def parse_playlist_id(self, url):
        """Extract playlist ID from various Spotify URL formats.

        Supported formats:
            https://open.spotify.com/playlist/{id}?si=...
            https://open.spotify.com/intl-es/playlist/{id}  (locale prefix)
            spotify:playlist:{id}
            {id} (raw ID)
        """
        url = url.strip()

        match = re.search(r"spotify\.com/(?:[^/]+/)?playlist/([a-zA-Z0-9]+)", url)
        if match:
            return match.group(1)

        match = re.search(r"spotify:playlist:([a-zA-Z0-9]+)", url)
        if match:
            return match.group(1)

        if re.fullmatch(r"[a-zA-Z0-9]{22}", url):
            return url

        return None

    def parse_track_id(self, url):
        """Extract track ID from various Spotify URL formats.

        Supported formats:
            https://open.spotify.com/track/{id}?si=...
            https://open.spotify.com/intl-es/track/{id}  (locale prefix)
            spotify:track:{id}
            {id} (raw ID)
        """
        url = url.strip()

        match = re.search(r"spotify\.com/(?:[^/]+/)?track/([a-zA-Z0-9]+)", url)
        if match:
            return match.group(1)

        match = re.search(r"spotify:track:([a-zA-Z0-9]+)", url)
        if match:
            return match.group(1)

        if re.fullmatch(r"[a-zA-Z0-9]{22}", url):
            return url

        return None

    def fetch_track(self, url):
        """Fetch a single track's title and artist from a Spotify track URL.

        Returns:
            dict with 'success', 'title', 'artist', 'duration_ms', 'spotify_uri'
            on success, or {'success': False, 'error': ...} on failure.
        """
        track_id = self.parse_track_id(url)
        if not track_id:
            return {
                "success": False,
                "error": "Invalid Spotify track URL. Expected format: https://open.spotify.com/track/...",
            }

        try:
            embed_url = self.TRACK_EMBED_URL.format(track_id=track_id)
            with requests.get(embed_url, headers=self.HEADERS, timeout=15) as resp:
                resp.raise_for_status()
                html = resp.text
        except requests.RequestException as e:
            return {"success": False, "error": f"Failed to fetch Spotify track: {e}"}

        entity = self._extract_entity(html)
        if entity is None:
            return {
                "success": False,
                "error": "Could not parse track data from Spotify. The track may be unavailable.",
            }

        title = (entity.get("title") or entity.get("name") or "").strip()
        if not title:
            return {"success": False, "error": "Could not determine the track title."}

        return {
            "success": True,
            "title": title,
            "artist": self._artist_names(entity),
            "duration_ms": entity.get("duration") or 0,
            "spotify_uri": entity.get("uri") or "",
        }

    def _artist_names(self, entity):
        """Extract a comma-separated artist string from an entity.

        Tracks expose an 'artists' array; playlist track items use 'subtitle'.
        Deduplicates case-insensitively to avoid 'A, A, A' artefacts.
        """
        def _dedupe(raw):
            seen = set()
            out = []
            for part in str(raw).split(','):
                name = part.strip()
                if not name:
                    continue
                key = name.lower()
                if key not in seen:
                    seen.add(key)
                    out.append(name)
            return ', '.join(out) if out else ''

        artists = entity.get("artists")
        if isinstance(artists, list) and artists:
            names = [a.get("name", "").strip() for a in artists if a.get("name") and a.get("name").strip()]
            # dedupe while preserving order
            seen = set()
            deduped = []
            for n in names:
                key = n.lower()
                if key not in seen:
                    seen.add(key)
                    deduped.append(n)
            if deduped:
                return _dedupe(', '.join(deduped)) or "Unknown Artist"
        raw_sub = (entity.get("subtitle") or "").strip()
        deduped_sub = _dedupe(raw_sub)
        return deduped_sub or "Unknown Artist"

    def fetch_playlist(self, url):
        """Fetch playlist name and track list from a Spotify playlist URL.

        Returns:
            dict with 'success', 'name', and 'tracks' (list of
            {title, artist, duration_ms, spotify_uri}) on success,
            or {'success': False, 'error': ...} on failure.
        """
        playlist_id = self.parse_playlist_id(url)
        if not playlist_id:
            return {
                "success": False,
                "error": "Invalid Spotify playlist URL. Expected format: https://open.spotify.com/playlist/...",
            }

        try:
            embed_url = self.EMBED_URL.format(playlist_id=playlist_id)
            with requests.get(embed_url, headers=self.HEADERS, timeout=15) as resp:
                resp.raise_for_status()
                html = resp.text
        except requests.RequestException as e:
            return {"success": False, "error": f"Failed to fetch Spotify playlist: {e}"}

        entity = self._extract_entity(html)
        if entity is None:
            return {
                "success": False,
                "error": "Could not parse playlist data from Spotify. The playlist may be private or unavailable.",
            }

        name = entity.get("title") or entity.get("name") or "Imported Playlist"
        track_list = entity.get("trackList") or []

        tracks = []
        for item in track_list:
            title = (item.get("title") or "").strip()
            if not title:
                continue
            tracks.append({
                "title": title,
                "artist": self._artist_names(item),
                "duration_ms": item.get("duration") or 0,
                "spotify_uri": item.get("uri") or "",
            })

        if not tracks:
            return {"success": False, "error": "No playable tracks found in this playlist."}

        return {"success": True, "name": name, "tracks": tracks}

    def _extract_entity(self, html):
        """Extract the playlist entity from the __NEXT_DATA__ JSON block."""
        match = re.search(
            r'<script\s+id="__NEXT_DATA__"\s+type="application/json">(.*?)</script>',
            html,
            re.DOTALL,
        )
        if not match:
            return None

        try:
            data = json.loads(match.group(1))
            return (
                data.get("props", {})
                .get("pageProps", {})
                .get("state", {})
                .get("data", {})
                .get("entity")
            )
        except (json.JSONDecodeError, AttributeError):
            return None
