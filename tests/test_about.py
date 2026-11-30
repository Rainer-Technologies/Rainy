"""Tests for the About info API (/api/server/about)."""

import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys

from utils import about


def _force_remove_readonly(func, path, _exc_info):
    os.chmod(path, stat.S_IWRITE)
    func(path)


def test_about_requires_auth(anon_client):
    r = anon_client.get("/api/server/about")
    assert r.status_code in (401, 403, 302)


def test_about(client):
    about.get_build_info.cache_clear()
    r = client.get("/api/server/about")
    assert r.status_code == 200
    data = r.get_json()
    expected = about.get_build_info()
    assert data["version"] == expected["version"]
    assert re.fullmatch(r"\d{4}\.\d{2}\.\d{2} \([0-9a-f]{7,}\)", data["version"])
    assert data["date"] == expected["date"]
    assert data["commit"] == expected["commit"]
    assert data["short_commit"] == expected["short_commit"]
    assert data["commit_url"] == f"{about.SOURCE}/commit/{expected['commit']}"
    assert data["author"] == "Rainer Technologies"
    flask = next(c for c in data["components"] if c["name"] == "Flask")
    assert flask["license"] == "BSD-3-Clause"
    assert flask["version"]  # installed here, so its real version is reported


def test_docker_build_stamp_and_runtime_read(tmp_path):
    """Simulate the Docker source stage: minimal .git subset -> stamp -> delete .git."""
    repo_root = Path(__file__).parent.parent
    src_git = repo_root / ".git"
    dst_git = tmp_path / ".git"
    dst_git.mkdir()
    shutil.copy2(src_git / "HEAD", dst_git / "HEAD")
    for optional in ("packed-refs", "shallow"):
        if (src_git / optional).is_file():
            shutil.copy2(src_git / optional, dst_git / optional)
    shutil.copytree(src_git / "refs", dst_git / "refs")
    shutil.copytree(src_git / "objects", dst_git / "objects")

    build_info_file = tmp_path / "build_info.json"
    stamped = about.write_build_info(repo_root=tmp_path, output_path=build_info_file)
    shutil.rmtree(dst_git, onerror=_force_remove_readonly)

    # After .git is stripped (final Docker image), runtime reads build_info.json.
    resolved = about._resolve_build_info(repo_root=tmp_path, build_info_path=build_info_file)
    live = about._resolve_build_info()
    assert stamped["version"] == live["version"]
    assert resolved == live
    saved = json.loads(build_info_file.read_text(encoding="utf-8"))
    assert saved["commit"] == live["commit"]
    assert saved["date"] == live["date"]


def test_write_build_info_without_git_falls_back_to_build_date(tmp_path, monkeypatch):
    for var in ("RAINY_VERSION", "RAINY_COMMIT", "RAINY_COMMIT_DATE"):
        monkeypatch.delenv(var, raising=False)
    build_info_file = tmp_path / "build_info.json"
    stamped = about.write_build_info(repo_root=tmp_path, output_path=build_info_file)
    assert re.fullmatch(r"\d{4}\.\d{2}\.\d{2}", stamped["version"])
    assert stamped["commit"] is None
    resolved = about._resolve_build_info(repo_root=tmp_path, build_info_path=build_info_file)
    assert resolved["version"] == stamped["version"]


def test_env_overrides(tmp_path, monkeypatch):
    monkeypatch.setenv("RAINY_COMMIT", "abcdef1234567890")
    monkeypatch.setenv("RAINY_COMMIT_DATE", "2026-11-30")
    monkeypatch.delenv("RAINY_VERSION", raising=False)
    info = about._resolve_build_info(repo_root=tmp_path, build_info_path=tmp_path / "missing.json")
    assert info["version"] == "2026.11.30 (abcdef1)"
    assert info["commit"] == "abcdef1234567890"
    assert info["short_commit"] == "abcdef1"
    assert info["date"] == "2026.11.30"

    monkeypatch.setenv("RAINY_VERSION", "custom-build")
    monkeypatch.delenv("RAINY_COMMIT", raising=False)
    monkeypatch.delenv("RAINY_COMMIT_DATE", raising=False)
    info = about._resolve_build_info(repo_root=tmp_path, build_info_path=tmp_path / "missing.json")
    assert info["version"] == "custom-build"
    assert info["commit"] is None


def test_git_dir_fallback_without_git_cli(tmp_path, monkeypatch):
    for var in ("RAINY_VERSION", "RAINY_COMMIT", "RAINY_COMMIT_DATE"):
        monkeypatch.delenv(var, raising=False)
    git_dir = tmp_path / ".git"
    (git_dir / "refs" / "heads").mkdir(parents=True)
    (git_dir / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
    (git_dir / "refs" / "heads" / "main").write_text("1234567890abcdef1234567890abcdef12345678\n", encoding="utf-8")

    def missing_git(*_args, **_kwargs):
        raise FileNotFoundError("git")

    monkeypatch.setattr(about.subprocess, "run", missing_git)
    info = about._resolve_build_info(repo_root=tmp_path, build_info_path=tmp_path / "missing.json")
    assert info["version"] == "1234567"
    assert info["commit"] == "1234567890abcdef1234567890abcdef12345678"
    assert info["date"] is None


def test_fallback_without_git_or_build_info(tmp_path, monkeypatch):
    for var in ("RAINY_VERSION", "RAINY_COMMIT", "RAINY_COMMIT_DATE"):
        monkeypatch.delenv(var, raising=False)
    info = about._resolve_build_info(repo_root=tmp_path, build_info_path=tmp_path / "missing.json")
    assert info["version"] == "dev"
    assert info["commit"] is None


def test_about_script_runs_standalone_without_package_imports():
    """Dockerfile runs utils/about.py directly before pip dependencies exist."""
    script = Path(__file__).parent.parent / "utils" / "about.py"
    proc = subprocess.run(
        [sys.executable, str(script)],
        capture_output=True, text=True, check=True,
    )
    assert re.fullmatch(r"\d{4}\.\d{2}\.\d{2} \([0-9a-f]{7,}\)", proc.stdout.strip())


def test_optional_component_without_install_has_no_version(monkeypatch):
    def missing(_name):
        raise about.metadata.PackageNotFoundError
    monkeypatch.setattr(about.metadata, "version", missing)
    assert all(c["version"] is None for c in about.about_info()["components"])


def test_every_component_is_in_the_notices_file():
    notices = (Path(__file__).parent.parent / "THIRD_PARTY_NOTICES.md").read_text()
    missing = [name for name, *_ in about.COMPONENTS if name.lower() not in notices.lower()]
    assert missing == []
