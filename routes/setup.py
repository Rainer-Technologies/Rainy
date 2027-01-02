import json
import os
import re
import string
import time
from functools import wraps
from urllib.parse import urlsplit

from flask import Blueprint, request, jsonify, current_app
from config import Config
from models.user import UserModel
from routes.auth import server_error

setup_bp = Blueprint('setup', __name__, url_prefix='/api/setup')

# Counting the songs of a folder while the user waits: stop after this long
# and report what was found so far.
COUNT_BUDGET_SECONDS = 4.0
MAX_FOLDERS_LISTED = 500
_HEX_COLOR = re.compile(r'#[0-9a-fA-F]{6}')
_WINDOWS = os.name == 'nt'
_LOCAL_HOSTS = {'localhost', '127.0.0.1', '::1'}
_PROXY_HEADERS = ('Forwarded', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Real-IP', 'CF-Connecting-IP')
_NETWORK_FOLDER = 'To use a network folder, open this page on the server itself, at http://localhost.'


def first_run_only(f):
    """These endpoints describe the server (folders, software) to whoever is
    installing it, before there is an account to ask for. They stop answering
    as soon as the administrator exists."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        try:
            if not UserModel.is_first_run():
                return jsonify({'error': 'Setup already completed'}), 403
            return f(*args, **kwargs)
        except Exception:
            return server_error()
    return wrapper


def _asked_on_the_server():
    """Whether whoever asks is sitting at the server: not another device, nor
    a proxy or tunnel, nor a web page that points its own name at it."""
    return (request.remote_addr in ('127.0.0.1', '::1')
            and urlsplit(f'//{request.host}').hostname in _LOCAL_HOSTS
            and not any(h in request.headers for h in _PROXY_HEADERS))


def _refuse_network_path(path):
    """An error response if this path must not even be looked at, else None.

    Looking at \\\\host\\share makes Windows sign in to that host as the user
    running Rainy. Nobody has an account yet, so anyone on the network could
    ask for it and collect those credentials on a host of theirs."""
    if _WINDOWS and path.replace('/', '\\').startswith('\\\\') and not _asked_on_the_server():
        return jsonify({'error': _NETWORK_FOLDER}), 400
    return None


@setup_bp.route('/status', methods=['GET'])
def get_setup_status():
    """Check if first-time setup is needed."""
    try:
        needs_setup = UserModel.is_first_run()
        return jsonify({
            'needs_setup': needs_setup,
            'message': 'Setup required' if needs_setup else 'Setup complete'
        })
    except Exception:
        return server_error()


@setup_bp.route('/checks', methods=['GET'])
@first_run_only
def get_checks():
    """What this server has of what Rainy uses."""
    import shutil
    from utils import ytdlp_manager
    from utils.lightshow_accel import host_gpu_name

    runtime = ytdlp_manager.js_runtime()
    wants_cpu = (os.environ.get('RAINY_LIGHTSHOW_DEVICE') or '').strip().lower() == 'cpu'
    return jsonify({
        # Answering at all means the database did: first_run_only asked it.
        'database': Config.DB_BACKEND,
        'ffmpeg': bool(shutil.which('ffmpeg') and shutil.which('ffprobe')),
        'ytdlp': ytdlp_manager.installed_version(),
        'js_runtime': runtime[0] if runtime else None,
        'gpu': None if wants_cpu else host_gpu_name(),
        'lastfm': bool(Config.LASTFM_API_KEY),
    })


def _system_music_folder():
    """The Music folder as the system knows it, which may have been moved to
    another disk or go by another name; None if it does not say."""
    try:
        if os.name == 'nt':
            import winreg
            key = r'Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as folders:
                return os.path.expandvars(winreg.QueryValueEx(folders, 'My Music')[0])
        config = os.environ.get('XDG_CONFIG_HOME') or os.path.expanduser('~/.config')
        with open(os.path.join(config, 'user-dirs.dirs'), encoding='utf-8') as f:
            found = re.search(r'^XDG_MUSIC_DIR="(.+)"', f.read(), re.M)
        return found.group(1).replace('$HOME', os.path.expanduser('~')) if found else None
    except (OSError, ValueError):
        return None


def _suggested_folders():
    """Folders on this server that are likely to hold the music: the one
    Docker mounts, the system's own, then the usual places."""
    home = os.path.expanduser('~')
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    candidates = ['/music'] if os.name != 'nt' else []
    candidates += [_system_music_folder(), os.path.join(home, 'Music'),
                   os.path.join(home, 'Música'), os.path.join(root, 'music')]
    found = {}
    for path in filter(None, candidates):
        if os.path.isdir(path):
            found.setdefault(os.path.normcase(os.path.realpath(path)), os.path.normpath(path))
    return list(found.values())


def _drives():
    return [f'{d}:\\' for d in string.ascii_uppercase if os.path.isdir(f'{d}:\\')]


def _requested_path():
    data = request.get_json(silent=True)
    path = data.get('path') if isinstance(data, dict) else None
    return path.strip() if isinstance(path, str) else ''


@setup_bp.route('/folders', methods=['POST'])
@first_run_only
def list_folders():
    """Folders inside `path` for the folder picker (names only, never files).

    Without a path: where to start from (drives on Windows, / elsewhere),
    plus the folders that probably hold the music."""
    path = _requested_path()
    if not path:
        if os.name == 'nt':
            return jsonify({
                'path': '', 'parent': None, 'suggested': _suggested_folders(),
                'folders': [{'name': d, 'path': d} for d in _drives()],
            })
        path = '/'

    refused = _refuse_network_path(path)
    if refused:
        return refused
    if not os.path.isabs(path) or not os.path.isdir(path):
        return jsonify({'error': 'Music path does not exist or is not a directory'}), 400
    path = os.path.normpath(path)

    folders = []
    try:
        with os.scandir(path) as entries:
            for entry in entries:
                if entry.name.startswith(('.', '$')):
                    continue
                try:
                    if entry.is_dir():
                        folders.append({'name': entry.name, 'path': entry.path})
                except OSError:
                    continue
    except OSError:
        return jsonify({'error': 'Rainy cannot open this folder. Check its permissions.'}), 400
    folders.sort(key=lambda f: f['name'].lower())

    parent = os.path.dirname(path)
    if parent == path:
        # The top: on Windows, go back to the list of drives.
        parent = '' if os.name == 'nt' else None
    return jsonify({
        'path': path, 'parent': parent, 'suggested': _suggested_folders(),
        'folders': folders[:MAX_FOLDERS_LISTED],
    })


def _count_songs(path):
    """(songs, whether the whole folder was counted) under path."""
    deadline = time.monotonic() + COUNT_BUDGET_SECONDS
    songs = 0
    for root, dirs, files in os.walk(path):
        if os.path.normpath(root) == os.path.normpath(path) and Config.RADIO_DIR in dirs:
            dirs.remove(Config.RADIO_DIR)
        songs += sum(os.path.splitext(f)[1].lower() in Config.SUPPORTED_FORMATS for f in files)
        if time.monotonic() > deadline:
            return songs, False
    return songs, True


@setup_bp.route('/check-folder', methods=['POST'])
@first_run_only
def check_folder():
    """Whether a folder can be the music library, and how many songs it has."""
    path = _requested_path()
    refused = _refuse_network_path(path)
    if refused:
        return refused
    if not path or not os.path.isdir(path):
        return jsonify({'error': 'Music path does not exist or is not a directory'}), 400
    if not os.access(path, os.R_OK | os.X_OK):
        return jsonify({'error': 'Rainy cannot open this folder. Check its permissions.'}), 400
    songs, complete = _count_songs(path)
    return jsonify({
        'path': path, 'songs': songs, 'complete': complete,
        # Uploads and imports are saved here.
        'writable': os.access(path, os.W_OK),
    })


def _preferences(data):
    """The look chosen during setup, as the new account's preferences."""
    prefs = {}
    if data.get('no_anime') is True:
        prefs['no_anime'] = True
    color = data.get('theme_color')
    if isinstance(color, str) and _HEX_COLOR.fullmatch(color):
        prefs['theme_color'] = color.lower()
    return prefs


@setup_bp.route('/complete', methods=['POST'])
def complete_setup():
    """Complete first-time setup with admin user and music path."""
    try:
        # Check if setup is already complete
        if not UserModel.is_first_run():
            return jsonify({'error': 'Setup already completed'}), 400
        
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({'error': 'Invalid request body'}), 400

        # Validate required fields
        required_fields = ['username', 'email', 'password', 'music_path']
        for field in required_fields:
            if not data.get(field):
                return jsonify({'error': f'Missing required field: {field}'}), 400
            if not isinstance(data[field], str):
                return jsonify({'error': f'Invalid field: {field}'}), 400

        username = data['username'].strip()
        email = data['email'].strip().lower()
        password = data['password']
        music_path = data['music_path'].strip()
        
        # Validate password length
        pw_error = UserModel.validate_password(password)
        if pw_error:
            return jsonify({'error': pw_error}), 400
        
        # Validate music path exists
        refused = _refuse_network_path(music_path)
        if refused:
            return refused
        if not os.path.isdir(music_path):
            return jsonify({'error': 'Music path does not exist or is not a directory'}), 400
        
        # Create admin user, in the language picked on the setup screen
        language = UserModel.normalize_language(data.get('language'))
        user_id = UserModel.create_user(username, email, password, role='sysadmin',
                                        language=language)
        
        prefs = _preferences(data)
        if prefs:
            UserModel.update_preferences(user_id, json.dumps(prefs))

        # Save music path setting
        from models.settings import SettingsModel
        SettingsModel.set_music_path(music_path)
        
        # Log the user in
        from routes.auth import start_session
        start_session(user_id)
        
        return jsonify({
            'success': True,
            'message': 'Setup completed successfully',
            'user': {
                'id': user_id,
                'username': username,
                'email': email,
                'role': 'sysadmin',
                'language': language
            }
        })

    except Exception:
        current_app.logger.exception('Setup failed')
        return jsonify({'error': 'Setup failed'}), 500
