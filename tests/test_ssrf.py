"""URLs sent by a client must not make the server fetch arbitrary addresses."""
import http.server
import io
import os
import threading

import pytest
from PIL import Image

import app as app_module
from conftest import sign_in
from models.database import Database
from models.library_access import LibraryAccessModel
from models.playlist_sync import PlaylistSyncModel
from models.settings import SettingsModel
from models.user import UserModel
from utils import metadata
from utils.metadata import MetadataSearcher, safe_cover_url
from utils.youtube import YouTubeDownloader, youtube_playlist_url

COVER = 'https://lh3.googleusercontent.com/abc=w544-h544-rj'


@pytest.fixture(autouse=True)
def no_workers(monkeypatch):
    for flag in [f for f in dir(app_module) if f.endswith('_worker_started')]:
        monkeypatch.setattr(app_module, flag, True)
    monkeypatch.setattr(YouTubeDownloader, 'MAX_RETRIES', 1)


@pytest.fixture
def internal():
    """A service on the server's own network: (base URL, paths requested from it)."""
    hits = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            body = b'internal only'
            self.send_response(200)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_HEAD = do_GET

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f'http://127.0.0.1:{server.server_port}', hits
    server.shutdown()
    server.server_close()


@pytest.fixture
def user(app, tmp_path, monkeypatch):
    """A regular account's client, one song of theirs and one playlist of theirs."""
    monkeypatch.setattr(SettingsModel, 'get_music_path', staticmethod(lambda: str(tmp_path)))
    email = 'ssrf_user@test.local'
    if not UserModel.get_user_by_email(email):
        UserModel.create_user('ssrf_user', email, 'secret123')
    uid = UserModel.get_user_by_email(email)['id']
    Database.execute_query(
        "INSERT INTO songs (file_path, title, artist) VALUES (%s, %s, %s)",
        ('/ssrf/a.mp3', 'Before', 'Artist'))
    song = Database.execute_query(
        "SELECT id FROM songs WHERE file_path = %s", ('/ssrf/a.mp3',), fetch_one=True)['id']
    LibraryAccessModel.grant(uid, song, origin='import')
    playlist = Database.execute_query(
        "INSERT INTO playlists (name, owner_user_id) VALUES (%s, %s)", ('SSRF', uid))
    client = app.test_client()
    sign_in(client, uid)
    yield client, song, playlist
    Database.execute_query("DELETE FROM playlists WHERE id = %s", (playlist,))
    Database.execute_query("DELETE FROM songs WHERE id = %s", (song,))
    UserModel.delete_user(uid)


class FakeResponse:
    def __init__(self, body=b'', status=200):
        self.body, self.status_code = body, status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def iter_content(self, size):
        for i in range(0, len(self.body), size):
            yield self.body[i:i + size]


def _jpeg():
    out = io.BytesIO()
    Image.new('RGB', (8, 8)).save(out, 'JPEG')
    return out.getvalue()


# ── Covers ──────────────────────────────────────────────────────────────

@pytest.mark.parametrize('url', [
    COVER,
    'https://yt3.ggpht.com/abc=s120',
    'https://i.ytimg.com/vi/abc/hqdefault.jpg?sqp=x&rs=y',
    'https://img.youtube.com/vi/abc/default.jpg',
])
def test_youtube_music_artwork_is_allowed(url):
    assert safe_cover_url(url) == url


@pytest.mark.parametrize('url', [
    None, 5, '', 'nope', 'file:///etc/passwd',
    'http://127.0.0.1/a.jpg', 'https://192.168.1.1/a.jpg', 'https://[::1]/a.jpg',
    'https://example.com/lh3.googleusercontent.com.jpg',
    'https://lh3.googleusercontent.com.example.com/a',
    'https://evilgoogleusercontent.com/a',
    'https://lh3.googleusercontent.com@127.0.0.1/a',
    'https://127.0.0.1\\@lh3.googleusercontent.com/a',
    'https://127.0.0.1#@lh3.googleusercontent.com/a',
    'https://lh3.googleusercontent.com:8080/a',
    'http://lh3.googleusercontent.com/a',
])
def test_other_cover_urls_are_refused(url, tmp_path, monkeypatch):
    monkeypatch.setattr(metadata.requests, 'get',
                        lambda *a, **k: pytest.fail('fetched a refused URL'))
    assert safe_cover_url(url) is None
    assert MetadataSearcher().download_cover(url, str(tmp_path), 'x') is None


def test_cover_download_does_not_follow_redirects(tmp_path, monkeypatch):
    seen = {}

    def get(url, **kwargs):
        seen.update(kwargs, url=url)
        return FakeResponse(_jpeg())

    monkeypatch.setattr(metadata.requests, 'get', get)
    path = MetadataSearcher().download_cover(COVER, str(tmp_path), 'x')
    assert (tmp_path / path).read_bytes() == _jpeg()
    assert seen['url'] == 'https://lh3.googleusercontent.com/abc=w1200-h1200-rj'
    assert seen['allow_redirects'] is False


@pytest.mark.parametrize('response', [
    FakeResponse(b'not an image'),
    FakeResponse(_jpeg(), status=302),
    FakeResponse(b'\0' * (metadata.MAX_COVER_BYTES + 1)),
])
def test_only_images_are_stored_as_covers(response, tmp_path, monkeypatch):
    monkeypatch.setattr(metadata.requests, 'get', lambda *a, **k: response)
    assert MetadataSearcher().download_cover(COVER, str(tmp_path), 'x') is None
    assert not os.path.exists(tmp_path / 'covers' / 'x.jpg')


def test_apply_metadata_refuses_internal_cover(user, internal):
    client, song, _ = user
    base, hits = internal
    r = client.post(f'/api/music/metadata/apply/{song}',
                    json={'title': 'After', 'cover_url': f'{base}/admin'})
    assert r.status_code == 400
    assert hits == []
    row = Database.execute_query("SELECT title, cover_path FROM songs WHERE id = %s", (song,), fetch_one=True)
    assert row['title'] == 'Before' and not row['cover_path']


def test_apply_metadata_still_sets_covers(user, monkeypatch):
    client, song, _ = user
    monkeypatch.setattr(metadata.requests, 'get', lambda *a, **k: FakeResponse(_jpeg()))
    r = client.post(f'/api/music/metadata/apply/{song}', json={'title': 'After', 'cover_url': COVER})
    assert r.status_code == 200
    assert r.get_json()['song']['cover_path']
    assert client.post(f'/api/music/metadata/apply/{song}',
                       json={'title': 'Again', 'cover_url': None}).status_code == 200


# ── YouTube playlists ───────────────────────────────────────────────────

@pytest.mark.parametrize('url, expected', [
    ('https://www.youtube.com/playlist?list=PL1_a-b&si=x', 'https://www.youtube.com/playlist?list=PL1_a-b'),
    ('youtube.com/playlist?list=PL1', 'https://youtube.com/playlist?list=PL1'),
    ('http://music.youtube.com/playlist?list=OLAK5uy_x', 'https://music.youtube.com/playlist?list=OLAK5uy_x'),
    ('https://m.youtube.com/watch?v=abc&list=RDabc', 'https://m.youtube.com/watch?v=abc&list=RDabc'),
    ('https://youtu.be/abc?list=PL1', 'https://www.youtube.com/watch?v=abc&list=PL1'),
    # Only the host and the ids of the link are used.
    ('https://x@www.youtube.com:81/playlist?list=PL1', 'https://www.youtube.com/playlist?list=PL1'),
])
def test_playlist_links_are_rebuilt(url, expected):
    assert youtube_playlist_url(url) == expected


@pytest.mark.parametrize('url', [
    None, '', 'PL1', 'file:///etc/passwd?list=PL1', 'http://127.0.0.1/playlist?list=PL1',
    'https://youtube.com.example.com/playlist?list=PL1', 'https://youtube.com@127.0.0.1/playlist?list=PL1',
    'https://www.youtube.com/playlist', 'https://www.youtube.com/playlist?list=a/../b',
    'https://www.youtube.com/redirect?q=http://127.0.0.1&list=PL1', 'https://www.youtube.com/watch?v=abc',
    'https://youtu.be/a/b?list=PL1', 'http://[::1/playlist?list=PL1',
])
def test_other_playlist_urls_are_refused(url):
    assert youtube_playlist_url(url) is None


def test_yt_dlp_only_opens_youtube(internal, tmp_path):
    base, hits = internal
    downloader = YouTubeDownloader(str(tmp_path))
    info, err = downloader._retry_extract_info(f'{base}/info')
    assert info is None and err
    ok, err = downloader._retry_ydl({'quiet': True}, [f'{base}/download'])
    assert not ok and err
    assert hits == []


def test_precheck_refuses_internal_url(user, internal):
    client, _, _ = user
    base, hits = internal
    for url in (f'{base}/x', f'{base}/playlist?list=PL1'):
        r = client.post('/api/music/import-playlist-precheck', json={'source': 'youtube', 'url': url})
        assert r.status_code == 400
    assert hits == []


def test_sync_refuses_internal_url(user, internal):
    client, _, playlist = user
    base, hits = internal
    bad = f'{base}/playlist?list=PL1'
    body = {'playlist_id': playlist, 'source': 'youtube', 'url': bad}
    assert client.post('/api/playlist-syncs', json=body).status_code == 400

    r = client.post('/api/playlist-syncs', json={**body, 'url': 'https://www.youtube.com/playlist?list=PL1'})
    assert r.status_code == 200
    sync_id = r.get_json()['sync']['id']
    assert client.put(f'/api/playlist-syncs/{sync_id}', json={'url': bad}).status_code == 400
    assert client.put(f'/api/playlist-syncs/{sync_id}', json={'source': 'spotify'}).status_code == 400
    assert client.put(f'/api/playlist-syncs/{sync_id}', json={'enabled': False}).status_code == 200

    # A URL stored before this check is not fetched either.
    PlaylistSyncModel.update(sync_id, url=bad)
    from utils.playlist_sync import sync_playlist
    assert not sync_playlist(playlist, 'youtube', bad, '/nowhere')['success']
    assert hits == []
