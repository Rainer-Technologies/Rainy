"""What the About page in Settings shows: Rainy's version and the third-party
software it runs on.

THIRD_PARTY_NOTICES.md is the full legal text; this is its summary for the
UI (tests/test_about.py keeps the two in step).

This module is also executed directly during Docker builds
(``python3 utils/about.py --write-build-info``) before ``.git`` is removed,
so it intentionally depends only on the Python standard library.
"""

from datetime import datetime, timezone
from functools import lru_cache
from importlib import metadata
import json
import os
from pathlib import Path
import re
import subprocess
import sys

REPO_ROOT = Path(__file__).resolve().parent.parent
BUILD_INFO_PATH = REPO_ROOT / 'build_info.json'
_HEX_RE = re.compile(r'^[0-9a-fA-F]{7,40}$')

AUTHOR = 'Rainer Technologies'
WEBSITE = 'https://getrainy.com'
SOURCE = 'https://github.com/Rainer-Technologies/Rainy'
LICENSE = 'MIT'

# (name, license, homepage, PyPI distribution or None when it isn't one)
COMPONENTS = [
    ('Flask', 'BSD-3-Clause', 'https://flask.palletsprojects.com/', 'flask'),
    ('flask-cors', 'MIT', 'https://github.com/corydolphin/flask-cors', 'flask-cors'),
    ('Gunicorn', 'MIT', 'https://gunicorn.org/', 'gunicorn'),
    ('cryptography', 'Apache-2.0 or BSD-3-Clause', 'https://cryptography.io/', 'cryptography'),
    ('bcrypt', 'Apache-2.0', 'https://github.com/pyca/bcrypt', 'bcrypt'),
    ('python-dotenv', 'BSD-3-Clause', 'https://github.com/theskumar/python-dotenv', 'python-dotenv'),
    ('mutagen', 'GPL-2.0-or-later', 'https://github.com/quodlibet/mutagen', 'mutagen'),
    ('mysql-connector-python', 'GPL-2.0 with the Universal FOSS Exception',
     'https://github.com/mysql/mysql-connector-python', 'mysql-connector-python'),
    ('Pillow', 'MIT-CMU', 'https://python-pillow.org/', 'pillow'),
    ('librosa', 'ISC', 'https://librosa.org/', 'librosa'),
    ('NumPy', 'BSD-3-Clause', 'https://numpy.org/', 'numpy'),
    ('ONNX Runtime', 'MIT', 'https://onnxruntime.ai/', 'onnxruntime'),
    ('PyTorch', 'BSD-3-Clause', 'https://pytorch.org/', 'torch'),
    ('requests', 'Apache-2.0', 'https://requests.readthedocs.io/', 'requests'),
    ('ytmusicapi', 'MIT', 'https://github.com/sigma67/ytmusicapi', 'ytmusicapi'),
    ('yt-dlp', 'Unlicense', 'https://github.com/yt-dlp/yt-dlp', 'yt-dlp'),
    ('faster-whisper', 'MIT', 'https://github.com/SYSTRAN/faster-whisper', 'faster-whisper'),
    ('stable-ts', 'MIT', 'https://github.com/jianfch/stable-ts', 'stable-ts'),
    ('FFmpeg', 'LGPL-2.1+ or GPL-2+', 'https://ffmpeg.org/', None),
    ('Chromaprint', 'LGPL-2.1+', 'https://acoustid.org/chromaprint', None),
    ('Essentia', 'AGPL-3.0', 'https://essentia.upf.edu/', None),
    ('Discogs-EffNet', 'CC BY-NC-SA 4.0', 'https://essentia.upf.edu/models.html', None),
    ('Whisper', 'MIT', 'https://github.com/openai/whisper', None),
    ('Inter', 'OFL-1.1', 'https://rsms.me/inter/', None),
]


def _normalize_date(raw):
    """Turn 'YYYY-MM-DD' or 'YYYY.MM.DD' (or ISO timestamp) into 'YYYY.MM.DD'."""
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip().replace('-', '.')
    if len(cleaned) >= 10 and cleaned[4] == '.' and cleaned[7] == '.':
        candidate = cleaned[:10]
        if (candidate[:4].isdigit()
                and candidate[5:7].isdigit()
                and candidate[8:10].isdigit()):
            return candidate
    return None


def _format_version(date, short_commit):
    if date and short_commit:
        return f'{date} ({short_commit})'
    if date:
        return date
    if short_commit:
        return short_commit
    return 'dev'


def _commit_from_git_dir(git_dir):
    """Fallback when the git CLI is unavailable: resolve HEAD directly."""
    if not git_dir.is_dir():
        return None
    try:
        head = (git_dir / 'HEAD').read_text(encoding='utf-8').strip()
    except OSError:
        return None
    if head.startswith('ref:'):
        ref = head.split(':', 1)[1].strip()
        ref_file = git_dir / ref
        try:
            if ref_file.is_file():
                sha = ref_file.read_text(encoding='utf-8').strip()
                if _HEX_RE.match(sha):
                    return sha
        except OSError:
            pass
        packed = git_dir / 'packed-refs'
        try:
            if packed.is_file():
                for line in packed.read_text(encoding='utf-8').splitlines():
                    line = line.strip()
                    if not line or line.startswith(('#', '^')):
                        continue
                    parts = line.split(None, 1)
                    if len(parts) == 2 and parts[1] == ref and _HEX_RE.match(parts[0]):
                        return parts[0]
        except OSError:
            pass
        return None
    return head if _HEX_RE.match(head) else None


def _from_git(repo_root=REPO_ROOT):
    """Read HEAD commit hash and committer date from the local git checkout."""
    git_entry = Path(repo_root) / '.git'
    if not git_entry.exists():
        return None
    try:
        proc = subprocess.run(
            ['git', '-C', str(repo_root), '-c', 'safe.directory=*',
             'log', '-1', '--format=%H%n%h%n%cs'],
            capture_output=True, text=True, timeout=5, check=False,
        )
    except (OSError, subprocess.SubprocessError):
        proc = None

    if proc and proc.returncode == 0:
        lines = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
        if len(lines) >= 3 and _HEX_RE.match(lines[0]):
            return {
                'commit': lines[0],
                'short_commit': lines[1],
                'date': _normalize_date(lines[2]),
            }

    sha = _commit_from_git_dir(git_entry)
    if sha:
        return {
            'commit': sha,
            'short_commit': sha[:7],
            'date': None,
        }
    return None


def _from_build_info_file(path=BUILD_INFO_PATH):
    """Read stamped build_info.json (used in Docker images where .git is stripped)."""
    try:
        data = json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    return data


def _resolve_build_info(repo_root=REPO_ROOT, build_info_path=BUILD_INFO_PATH):
    env_version = (os.environ.get('RAINY_VERSION') or '').strip()
    env_commit = (os.environ.get('RAINY_COMMIT') or '').strip()
    env_date = _normalize_date(os.environ.get('RAINY_COMMIT_DATE'))

    if env_version or env_commit or env_date:
        commit = env_commit or None
        short_commit = commit[:7] if commit else None
        date = env_date
        version = env_version or _format_version(date, short_commit)
        return {
            'version': version,
            'commit': commit,
            'short_commit': short_commit,
            'date': date,
        }

    info = _from_git(repo_root)
    if info is None:
        info = _from_build_info_file(build_info_path)
    if info is None:
        return {
            'version': 'dev',
            'commit': None,
            'short_commit': None,
            'date': None,
        }

    commit = (info.get('commit') or '').strip() or None
    short_commit = (info.get('short_commit') or '').strip() or (commit[:7] if commit else None)
    date = _normalize_date(info.get('date'))
    explicit_version = (info.get('version') or '').strip()
    version = explicit_version or _format_version(date, short_commit)
    return {
        'version': version,
        'commit': commit,
        'short_commit': short_commit,
        'date': date,
    }


@lru_cache(maxsize=1)
def get_build_info():
    """Cached build version info for the running server process."""
    return _resolve_build_info()


def write_build_info(repo_root=REPO_ROOT, output_path=BUILD_INFO_PATH):
    """Stamp build_info.json during container builds before .git is removed."""
    env_version = (os.environ.get('RAINY_VERSION') or '').strip()
    info = _resolve_build_info(repo_root=repo_root, build_info_path=output_path)

    date = info['date']
    if not date and not env_version:
        date = datetime.now(timezone.utc).strftime('%Y.%m.%d')

    payload = {
        'date': date,
        'commit': info['commit'],
        'short_commit': info['short_commit'],
    }
    if env_version:
        payload['version'] = env_version

    out = Path(output_path)
    out.write_text(json.dumps(payload, indent=2) + '\n', encoding='utf-8')
    return {
        **payload,
        'version': env_version or _format_version(date, info['short_commit']),
    }


def _installed_version(distribution):
    if not distribution:
        return None
    try:
        return metadata.version(distribution)
    except metadata.PackageNotFoundError:
        return None


def about_info():
    build = get_build_info()
    commit = build['commit']
    commit_url = (
        f'{SOURCE}/commit/{commit}'
        if commit and _HEX_RE.match(commit)
        else None
    )
    return {
        'version': build['version'],
        'date': build['date'],
        'commit': commit,
        'short_commit': build['short_commit'],
        'commit_url': commit_url,
        'author': AUTHOR,
        'website': WEBSITE,
        'source': SOURCE,
        'license': LICENSE,
        'notices_url': f'{SOURCE}/blob/main/THIRD_PARTY_NOTICES.md',
        'components': [
            {
                'name': name,
                'license': license_,
                'url': url,
                # None: optional and not installed here, or not a Python package.
                'version': _installed_version(distribution),
            }
            for name, license_, url, distribution in COMPONENTS
        ],
    }


if __name__ == '__main__':
    if '--write-build-info' in sys.argv:
        stamped = write_build_info()
        print(f"Stamped Rainy build info: {stamped['version']}")
    else:
        print(get_build_info()['version'])
