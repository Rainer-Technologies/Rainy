"""First-run setup: what the wizard asks the server, and who may ask it."""
import json
import os
import uuid

import pytest
from models.settings import SettingsModel
from models.user import UserModel
import routes.setup as setup_routes


@pytest.fixture
def first_run(monkeypatch):
    """The server as it is before there is an administrator."""
    monkeypatch.setattr(UserModel, 'is_first_run', staticmethod(lambda: True))


@pytest.fixture
def library(tmp_path):
    """Three songs, a cover, a radio download nobody kept and a hidden folder."""
    for path in ('Album/one.mp3', 'Album/two.FLAC', 'three.opus', 'Album/cover.jpg', '.radio/later.mp3'):
        file = tmp_path / path
        file.parent.mkdir(exist_ok=True)
        file.write_bytes(b'')
    (tmp_path / 'B sides').mkdir()
    return tmp_path


@pytest.mark.parametrize('method, path', [
    ('get', '/api/setup/checks'),
    ('post', '/api/setup/folders'),
    ('post', '/api/setup/check-folder'),
])
def test_the_server_is_only_described_on_the_first_run(anon_client, client, monkeypatch, tmp_path, method, path):
    monkeypatch.setattr(UserModel, 'is_first_run', staticmethod(lambda: False))
    for who in (anon_client, client):
        r = getattr(who, method)(path, **({'json': {'path': str(tmp_path)}} if method == 'post' else {}))
        assert r.status_code == 403
        assert set(r.get_json()) == {'error'}


def test_checks(anon_client, first_run, monkeypatch):
    import shutil
    from utils import lightshow_accel, ytdlp_manager
    monkeypatch.setattr(shutil, 'which', lambda name: None if name == 'ffprobe' else f'/bin/{name}')
    monkeypatch.setattr(ytdlp_manager, 'js_runtime', lambda: ('deno', '/secret/path/deno'))
    monkeypatch.setattr(lightshow_accel, 'host_gpu_name', lambda: 'NVIDIA Test')
    monkeypatch.setenv('RAINY_LIGHTSHOW_DEVICE', 'auto')

    data = anon_client.get('/api/setup/checks').get_json()
    assert data['database'] in ('mysql', 'sqlite')
    assert data['ffmpeg'] is False      # ffprobe is part of what Rainy needs from it
    assert data['js_runtime'] == 'deno'
    assert data['gpu'] == 'NVIDIA Test'
    assert isinstance(data['lastfm'], bool)     # whether there is a key, never the key

    monkeypatch.setenv('RAINY_LIGHTSHOW_DEVICE', 'cpu')
    assert anon_client.get('/api/setup/checks').get_json()['gpu'] is None


def test_folders_lists_folders_only(anon_client, first_run, library):
    data = anon_client.post('/api/setup/folders', json={'path': str(library)}).get_json()
    assert [f['name'] for f in data['folders']] == ['Album', 'B sides']
    assert data['folders'][0]['path'] == os.path.join(str(library), 'Album')
    assert data['parent'] == str(library.parent)


def test_folders_starts_somewhere(anon_client, first_run):
    data = anon_client.post('/api/setup/folders', json={}).get_json()
    assert data['folders']
    assert data['parent'] is None
    assert all(os.path.isdir(path) for path in data['suggested'])


def test_the_music_folder_of_the_system_goes_first(anon_client, first_run, monkeypatch, tmp_path):
    """Wherever it was moved to, and once even if it is also the usual place."""
    home, moved = tmp_path / 'home', tmp_path / 'other disk' / 'Songs'
    (home / 'Music').mkdir(parents=True)
    moved.mkdir(parents=True)
    monkeypatch.setattr(setup_routes.os.path, 'expanduser', lambda path: path.replace('~', str(home)))

    def suggested():
        found = anon_client.post('/api/setup/folders', json={}).get_json()['suggested']
        return [path for path in found if path.startswith(str(tmp_path))]
    monkeypatch.setattr(setup_routes, '_system_music_folder', lambda: str(moved))
    assert suggested() == [str(moved), str(home / 'Music')]
    monkeypatch.setattr(setup_routes, '_system_music_folder', lambda: str(home / 'Music'))
    assert suggested() == [str(home / 'Music')]
    monkeypatch.setattr(setup_routes, '_system_music_folder', lambda: None)
    assert suggested() == [str(home / 'Music')]


@pytest.mark.skipif(os.name == 'nt', reason='Windows keeps it in the registry')
def test_linux_says_where_its_music_folder_is(monkeypatch, tmp_path):
    monkeypatch.setenv('XDG_CONFIG_HOME', str(tmp_path))
    monkeypatch.setenv('HOME', '/home/me')
    assert setup_routes._system_music_folder() is None
    (tmp_path / 'user-dirs.dirs').write_text('# x\nXDG_MUSIC_DIR="$HOME/Música"\n', encoding='utf-8')
    assert setup_routes._system_music_folder() == '/home/me/Música'


@pytest.mark.parametrize('path', ['relative', 'missing', 'file'])
def test_folders_refuses_what_is_not_a_folder(anon_client, first_run, library, path):
    asked = {'relative': 'Album', 'missing': str(library / 'nope'), 'file': str(library / 'three.opus')}[path]
    assert anon_client.post('/api/setup/folders', json={'path': asked}).status_code == 400


def test_check_folder_counts_songs(anon_client, first_run, library):
    data = anon_client.post('/api/setup/check-folder', json={'path': f' {library} '}).get_json()
    assert data == {'path': str(library), 'songs': 3, 'complete': True, 'writable': True}


def test_check_folder_gives_up_counting_in_time(anon_client, first_run, library, monkeypatch):
    monkeypatch.setattr(setup_routes, 'COUNT_BUDGET_SECONDS', -1)
    data = anon_client.post('/api/setup/check-folder', json={'path': str(library)}).get_json()
    assert data['complete'] is False
    assert data['songs'] == 1       # the songs of the first folder it looked in


@pytest.mark.parametrize('body', [{}, {'path': ''}, {'path': 7}, {'path': '/no/such/folder'}, ['x'], None])
def test_check_folder_refuses_nonsense(anon_client, first_run, body):
    assert anon_client.post('/api/setup/check-folder', json=body).status_code == 400


NETWORK_PATHS = [r'\\nas\music', r'\\nas\music\sub', '//nas/music/sub', r'\/nas\music\x', r'\\?\UNC\nas\music', r'\\nas@80\music']
ELSEWHERE = [
    {'environ_overrides': {'REMOTE_ADDR': '192.168.1.50'}},
    {'headers': {'X-Forwarded-For': '203.0.113.9'}},        # through a proxy on this machine
    {'headers': {'CF-Connecting-IP': '203.0.113.9'}},       # through a tunnel
    {'base_url': 'http://rebound.example:6969'},            # a web page with its own name for us
]


@pytest.fixture
def looked_at(monkeypatch):
    """Windows, and the network paths it is asked about (none is really opened)."""
    seen, isdir = [], os.path.isdir

    def spy(path):
        if str(path).replace('/', '\\').startswith('\\\\'):
            seen.append(path)
            return False
        return isdir(path)
    monkeypatch.setattr(setup_routes, '_WINDOWS', True)
    monkeypatch.setattr(os.path, 'isdir', spy)
    return seen


def _ask(client, endpoint, path, **how):
    body = {'path': path, 'music_path': path, 'username': 'x', 'email': 'x@example.invalid', 'password': 'password123'}
    return client.post(f'/api/setup/{endpoint}', json=body, **how)


@pytest.mark.parametrize('endpoint', ['folders', 'check-folder', 'complete'])
@pytest.mark.parametrize('how', ELSEWHERE)
def test_network_paths_are_not_even_looked_at_for_others(anon_client, first_run, looked_at, endpoint, how):
    """Looking at one signs in to whatever host it names (leaks NetNTLM credentials)."""
    for path in NETWORK_PATHS:
        r = _ask(anon_client, endpoint, path, **how)
        assert r.status_code == 400, path
        assert r.get_json()['error'] == setup_routes._NETWORK_FOLDER, path
    assert looked_at == []


def test_network_paths_work_on_the_server_itself(anon_client, first_run, looked_at):
    for base_url in ('http://localhost:6969', 'http://127.0.0.1:6969', 'http://[::1]:6969'):
        r = _ask(anon_client, 'check-folder', r'\\nas\music', base_url=base_url)
        assert r.get_json()['error'] != setup_routes._NETWORK_FOLDER
    assert looked_at == [r'\\nas\music'] * 3


def test_elsewhere_two_slashes_are_just_a_path(anon_client, first_run, library, monkeypatch):
    monkeypatch.setattr(setup_routes, '_WINDOWS', False)
    with anon_client.application.test_request_context(environ_base={'REMOTE_ADDR': '192.168.1.50'}):
        assert setup_routes._refuse_network_path('//music') is None


@pytest.mark.parametrize('sent, saved', [
    ({'no_anime': True, 'theme_color': '#DE5B98'}, {'no_anime': True, 'theme_color': '#de5b98'}),
    ({'no_anime': False, 'theme_color': None}, None),
    ({'no_anime': 'yes', 'theme_color': 'red;} body{display:none'}, None),
    ({'theme_color': '#de5b98\n'}, None),
])
def test_complete_saves_the_look(app, first_run, tmp_path, sent, saved):
    previous_music_path = SettingsModel.get_music_path()
    tag = uuid.uuid4().hex[:8]
    email = f'setup-{tag}@example.invalid'
    try:
        r = app.test_client().post('/api/setup/complete', json={
            'username': f'setup-{tag}', 'email': email, 'password': 'password123',
            'music_path': str(tmp_path), **sent,
        })
        assert r.status_code == 200
        preferences = UserModel.get_user_by_email(email)['preferences']
        if isinstance(preferences, str):
            preferences = json.loads(preferences)
        assert (preferences or None) == saved
    finally:
        user = UserModel.get_user_by_email(email)
        if user:
            UserModel.delete_user(user['id'])
        if previous_music_path:
            SettingsModel.set_music_path(previous_music_path)
