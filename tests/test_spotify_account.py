"""Tests for ephemeral Spotify sp_dc quick-import (TOTP, Pathfinder, routes, jobs)."""
import json
import uuid

import pytest

from conftest import sign_in
from models.database import Database
from models.import_job import ImportJobModel
from models.playlist import PlaylistModel
from models.settings import SettingsModel
from models.user import UserModel
from utils import spotify as sp_mod
from utils import job_worker


def _new_user():
    tag = uuid.uuid4().hex[:8]
    return UserModel.create_user(
        f"sp-{tag}", f"sp-{tag}@example.invalid", "password123"
    )


def test_sanitize_sp_dc():
    assert sp_mod.sanitize_sp_dc("  AQBtest_123-xyz  ") == "AQBtest_123-xyz"
    assert sp_mod.sanitize_sp_dc("sp_dc=AQBtest123; Path=/; HttpOnly") == "AQBtest123"
    assert sp_mod.sanitize_sp_dc("Cookie: foo=1; sp_dc=AQBcookieVal; bar=2") == "AQBcookieVal"
    assert sp_mod.sanitize_sp_dc('"AQBquoted"') == "AQBquoted"
    assert sp_mod.sanitize_sp_dc("") is None
    assert sp_mod.sanitize_sp_dc("   ") is None
    assert sp_mod.sanitize_sp_dc("has\nnewline") is None
    assert sp_mod.sanitize_sp_dc(None) is None


def test_extract_totp_secret_and_generate_totp():
    # Mirrors Spotify's real minified bundle format (including brackets & escapes inside secrets)
    fake_bundle = (
        'var x=1;let eB=['
        '{secret:\',7/*F("rLJ2oxaKL^f+E1xvP@N\',version:61},'
        '{secret:\'OmE{ZA.J^":0FG\\\\Uz?[@WW\',version:60},'
        '{secret:"{iOFn;4}<1PFYKPV?5{%u14]M>/V0hDH",version:59}'
        '].map(e=>{return e.secret.split("").map((e,t)=>e.charCodeAt(0)^t%33+9)})'
    )
    secret_bytes, ver = sp_mod._extract_totp_secret(fake_bundle)
    assert ver == 61
    assert isinstance(secret_bytes, bytes) and len(secret_bytes) > 20

    code = sp_mod.generate_totp(secret_bytes, 1798849532 * 1000)
    assert len(code) == 6 and code.isdigit()

    # Byte-array variant also supported: [44^9=37, 55^10=61, 47^11=36, 42^12=38]
    arr_bundle = 'let eB=[{secret:[44,55,47,42],version:62}].map(e=>e^t%33+9)'
    sb2, ver2 = sp_mod._extract_totp_secret(arr_bundle)
    assert ver2 == 62
    assert sb2 == b"37613638"


def test_extract_query_hashes():
    fake_bundle = (
        'let a=new x.l("libraryV3","query","' + 'a' * 64 + '",null),'
        'b=new x.l("fetchPlaylist","query","' + 'b' * 64 + '",null),'
        'c=new x.l("fetchLibraryTracks","query","' + 'c' * 64 + '",null),'
        'd=new x.l("profileAttributes","query","' + 'd' * 64 + '",null);'
    )
    hashes = sp_mod._extract_query_hashes(fake_bundle)
    assert hashes["libraryV3"] == "a" * 64
    assert hashes["fetchPlaylist"] == "b" * 64
    assert hashes["fetchLibraryTracks"] == "c" * 64
    assert hashes["profileAttributes"] == "d" * 64


def test_spotify_session_fetch_playlists_and_tracks_mocked(monkeypatch):
    """Verify Pathfinder pagination and schema parsing for playlists, Liked Songs, and tracks."""
    session = sp_mod.SpotifySession("AQBfake_cookie_value")
    session._access_token = "fake_bearer"
    session._client_token = "fake_client_token"

    calls = []

    def fake_pathfinder(op, variables, _retried=False):
        calls.append((op, variables))
        if op == "profileAttributes":
            return {
                "me": {
                    "profile": {
                        "username": "ferra",
                        "name": "Ferra",
                        "avatar": {"sources": [{"url": "https://i.scdn.co/avatar.jpg", "width": 300}]},
                    }
                }
            }
        if op == "libraryV3":
            return {
                "me": {
                    "libraryV3": {
                        "totalCount": 3,
                        "items": [
                            {
                                "item": {
                                    "__typename": "LibraryPseudoPlaylistResponseWrapper",
                                    "data": {
                                        "__typename": "PseudoPlaylist",
                                        "uri": "spotify:collection:tracks",
                                        "name": "Liked Songs",
                                        "image": {"sources": [{"url": "https://i.scdn.co/liked.jpg"}]},
                                    },
                                }
                            },
                            {
                                "item": {
                                    "__typename": "PlaylistResponseWrapper",
                                    "data": {
                                        "__typename": "Playlist",
                                        "uri": "spotify:playlist:1234567890123456789012",
                                        "name": "Secret Night Drive",
                                        "images": {"items": [{"sources": [{"url": "https://i.scdn.co/pl1.jpg", "width": 300}]}]},
                                        "ownerV2": {"data": {"__typename": "User", "name": "Ferra", "username": "ferra"}},
                                        "currentUserCapabilities": {"canEditItems": True},
                                    },
                                }
                            },
                            {
                                "item": {
                                    "__typename": "PlaylistResponseWrapper",
                                    "data": {
                                        "__typename": "Playlist",
                                        "uri": "spotify:collection:your-episodes",
                                        "name": "Your Episodes",
                                        "images": {"items": []},
                                        "ownerV2": {"data": {}},
                                        "currentUserCapabilities": {},
                                    },
                                }
                            },
                        ],
                    }
                }
            }
        if op == "fetchLibraryTracks":
            if variables["limit"] == 1:
                return {"me": {"library": {"tracks": {"totalCount": 2, "items": []}}}}
            return {
                "me": {
                    "library": {
                        "tracks": {
                            "totalCount": 2,
                            "items": [
                                {
                                    "track": {
                                        "_uri": "spotify:track:t1",
                                        "data": {
                                            "__typename": "Track",
                                            "name": "Midnight City",
                                            "artists": {"items": [{"profile": {"name": "M83"}}]},
                                            "duration": {"totalMilliseconds": 243000},
                                        },
                                    }
                                },
                                {
                                    "track": {
                                        "_uri": "spotify:track:t2",
                                        "data": {
                                            "__typename": "Track",
                                            "name": "Resonance",
                                            "artists": {"items": [{"profile": {"name": "HOME"}}]},
                                            "duration": {"totalMilliseconds": 212000},
                                        },
                                    }
                                },
                            ],
                        }
                    }
                }
            }
        if op == "fetchPlaylist":
            offset = variables["offset"]
            if offset == 0:
                return {
                    "playlistV2": {
                        "__typename": "Playlist",
                        "name": "Secret Night Drive",
                        "content": {
                            "totalCount": 2,
                            "items": [
                                {
                                    "itemV2": {
                                        "data": {
                                            "__typename": "Track",
                                            "uri": "spotify:track:p1",
                                            "name": "Nightcall",
                                            "artists": {"items": [{"profile": {"name": "Kavinsky"}}]},
                                            "trackDuration": {"totalMilliseconds": 258000},
                                        }
                                    }
                                }
                            ],
                        },
                    }
                }
            return {
                "playlistV2": {
                    "__typename": "Playlist",
                    "name": "Secret Night Drive",
                    "content": {
                        "totalCount": 2,
                        "items": [
                            {
                                "itemV2": {
                                    "data": {
                                        "__typename": "Track",
                                        "uri": "spotify:track:p2",
                                        "name": "A Real Hero",
                                        "artists": {
                                            "items": [
                                                {"profile": {"name": "College"}},
                                                {"profile": {"name": "Electric Youth"}},
                                            ]
                                        },
                                        "trackDuration": {"totalMilliseconds": 267000},
                                    }
                                }
                            }
                        ],
                    },
                }
            }
        raise AssertionError(f"Unexpected op: {op}")

    monkeypatch.setattr(session, "_pathfinder", fake_pathfinder)

    pl_res = session.fetch_playlists()
    assert pl_res["success"] is True
    assert pl_res["profile"]["display_name"] == "Ferra"
    # Liked Songs pinned first, Your Episodes skipped
    assert [p["id"] for p in pl_res["playlists"]] == ["liked", "1234567890123456789012"]
    assert pl_res["playlists"][0]["track_count"] == 2
    assert pl_res["playlists"][1]["is_own"] is True

    # Paginated playlist tracks
    tr_res = session.fetch_playlist_tracks("1234567890123456789012")
    assert tr_res["success"] is True
    assert tr_res["name"] == "Secret Night Drive"
    assert [(t["title"], t["artist"]) for t in tr_res["tracks"]] == [
        ("Nightcall", "Kavinsky"),
        ("A Real Hero", "College, Electric Youth"),
    ]

    # Liked Songs tracks
    liked_res = session.fetch_playlist_tracks("liked")
    assert liked_res["success"] is True
    assert len(liked_res["tracks"]) == 2
    assert liked_res["tracks"][0]["title"] == "Midnight City"


def test_spotify_account_routes_auth_and_no_cookie_persistence(app, anon_client, monkeypatch, tmp_path):
    """Routes require auth, detect existing Rainy playlists, enqueue prefetched payloads,
    and NEVER store sp_dc anywhere in the database."""
    Database.init_db()
    assert anon_client.post("/api/music/spotify-account/playlists", json={"sp_dc": "x"}).status_code == 401
    assert anon_client.post("/api/music/spotify-account/import", json={"sp_dc": "x", "playlists": []}).status_code == 401

    user_id = _new_user()
    previous_music_path = SettingsModel.get_music_path()
    SettingsModel.set_music_path(str(tmp_path))
    existing_pl_id = PlaylistModel.create_playlist("Secret Night Drive", owner_user_id=user_id)
    queued_job_ids = []

    secret_cookie = "AQB_SUPER_SECRET_SP_DC_DO_NOT_STORE_999"

    class FakeSession:
        def __init__(self, sp_dc, timeout=20):
            if sp_dc != secret_cookie:
                raise sp_mod.SpotifyAuthError("Invalid or expired sp_dc cookie.")

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def fetch_playlists(self):
            return {
                "success": True,
                "profile": {"username": "ferra", "display_name": "Ferra", "avatar_url": ""},
                "playlists": [
                    {
                        "id": "liked",
                        "uri": "spotify:collection:tracks",
                        "name": "Liked Songs",
                        "owner": "Ferra",
                        "cover_url": "",
                        "is_liked": True,
                        "is_own": True,
                        "track_count": 1,
                    },
                    {
                        "id": "1234567890123456789012",
                        "uri": "spotify:playlist:1234567890123456789012",
                        "name": "Secret Night Drive",
                        "owner": "Ferra",
                        "cover_url": "",
                        "is_liked": False,
                        "is_own": True,
                        "track_count": None,
                    },
                ],
            }

        def fetch_playlist_tracks(self, pid, fallback_name=None):
            return {
                "success": True,
                "name": fallback_name or "Secret Night Drive",
                "tracks": [
                    {"title": "Nightcall", "artist": "Kavinsky", "duration_ms": 258000, "spotify_uri": "spotify:track:p1"}
                ],
            }

    monkeypatch.setattr(sp_mod, "SpotifySession", FakeSession)
    monkeypatch.setattr(job_worker, "notify", lambda: None)

    try:
        c = app.test_client()
        sign_in(c, user_id)

        # Invalid cookie -> 401
        r_bad = c.post("/api/music/spotify-account/playlists", json={"sp_dc": "wrong"})
        assert r_bad.status_code == 401

        # Valid cookie -> lists playlists and flags existing Rainy playlist
        r_ok = c.post("/api/music/spotify-account/playlists", json={"sp_dc": secret_cookie})
        assert r_ok.status_code == 200
        body = r_ok.get_json()
        assert body["success"] is True
        by_id = {p["id"]: p for p in body["playlists"]}
        assert by_id["1234567890123456789012"]["exists_in_rainy"] is True
        assert by_id["liked"]["exists_in_rainy"] is False

        # Background batch import -> enqueues prefetched jobs with ZERO cookie in DB
        r_imp = c.post(
            "/api/music/spotify-account/import",
            json={
                "sp_dc": secret_cookie,
                "background": True,
                "playlists": [
                    {"id": "liked", "name": "Liked Songs"},
                    {"id": "1234567890123456789012", "name": "Secret Night Drive", "conflict_mode": "add"},
                ],
            },
        )
        assert r_imp.status_code == 200
        imp_body = r_imp.get_json()
        assert imp_body["success"] is True
        assert len(imp_body["queued"]) == 2
        queued_job_ids = [j["id"] for j in imp_body["queued"]]

        for jid in queued_job_ids:
            row = ImportJobModel.get(jid)
            assert row is not None
            serialized_row = json.dumps(row, default=str)
            # CRITICAL: cookie must NEVER appear anywhere in the DB row
            assert secret_cookie not in serialized_row
            assert "sp_dc" not in serialized_row
            payload = json.loads(row["payload"])
            assert payload["tracks"][0]["title"] == "Nightcall"

        # Verify worker passes prefetched payload directly to import handler
        seen_prefetched = []

        def fake_handler(url, music_path, on_progress=None, conflict_mode=None, owner_user_id=None, prefetched=None):
            seen_prefetched.append(prefetched)
            return {"success": True, "playlist_name": prefetched["name"], "song_count": 1}

        monkeypatch.setitem(job_worker.IMPORT_HANDLERS, ("spotify", "playlist"), fake_handler)
        job_row = ImportJobModel.get(queued_job_ids[0])
        job_worker._process_job(job_row, str(tmp_path))
        assert len(seen_prefetched) == 1
        assert seen_prefetched[0]["name"] == "Liked Songs"
        assert ImportJobModel.get(queued_job_ids[0])["status"] == "completed"

        # Foreground mode rejects multi-playlist batches cleanly
        r_multi_fg = c.post(
            "/api/music/spotify-account/import",
            json={
                "sp_dc": secret_cookie,
                "background": False,
                "playlists": [
                    {"id": "liked", "name": "Liked Songs"},
                    {"id": "1234567890123456789012", "name": "Secret Night Drive"},
                ],
            },
        )
        assert r_multi_fg.status_code == 400
    finally:
        for jid in queued_job_ids:
            Database.execute_query("DELETE FROM import_jobs WHERE id = %s", (jid,))
        if existing_pl_id:
            PlaylistModel.delete_playlist(existing_pl_id)
        UserModel.delete_user(user_id)
        if previous_music_path is not None:
            SettingsModel.set_music_path(previous_music_path)
