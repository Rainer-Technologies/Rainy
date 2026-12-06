"""Tests for cover thumbnail resizing, caching, headers, and path security."""
import io
import os
import time
from unittest.mock import patch

from PIL import Image


def _make_cover(path, size=(1200, 1200), color=(40, 110, 210), fmt='JPEG'):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img = Image.new('RGB', size, color)
    img.save(path, format=fmt)


def test_cover_serves_resized_cached_webp_thumbnail(client, tmp_path):
    cover_file = tmp_path / 'covers' / 'album.jpg'
    _make_cover(str(cover_file), size=(1200, 1200))

    with patch('routes.music.SettingsModel.get_music_path', return_value=str(tmp_path)):
        res = client.get('/api/music/cover/covers/album.jpg?w=360')
        assert res.status_code == 200
        assert res.mimetype == 'image/webp'
        assert 'private' in res.headers.get('Cache-Control', '')
        assert 'max-age=86400' in res.headers.get('Cache-Control', '')

        with Image.open(io.BytesIO(res.data)) as out:
            assert out.size == (360, 360)

        # Cached thumbnail should exist inside covers/_thumbs
        thumbs = list((tmp_path / 'covers' / '_thumbs').glob('*_360.webp'))
        assert len(thumbs) == 1

        # Versioned request gets long-lived immutable cache header
        res_v = client.get('/api/music/cover/covers/album.jpg?w=128&t=1700000')
        assert res_v.status_code == 200
        assert res_v.mimetype == 'image/webp'
        assert 'immutable' in res_v.headers.get('Cache-Control', '')
        with Image.open(io.BytesIO(res_v.data)) as out_sm:
            assert out_sm.size == (128, 128)


def test_cover_thumbnail_regenerates_when_source_updated(client, tmp_path):
    cover_file = tmp_path / 'covers' / 'track.jpg'
    _make_cover(str(cover_file), size=(800, 800), color=(200, 20, 20))

    with patch('routes.music.SettingsModel.get_music_path', return_value=str(tmp_path)):
        res1 = client.get('/api/music/cover/covers/track.jpg?w=360')
        assert res1.status_code == 200
        with Image.open(io.BytesIO(res1.data)) as im1:
            r1, _g1, b1 = im1.getpixel((10, 10))
            assert r1 > 150 and b1 < 80

        # Overwrite source with blue cover and bump mtime forward
        _make_cover(str(cover_file), size=(800, 800), color=(20, 20, 220))
        future = time.time() + 10
        os.utime(cover_file, (future, future))

        res2 = client.get('/api/music/cover/covers/track.jpg?w=360')
        assert res2.status_code == 200
        with Image.open(io.BytesIO(res2.data)) as im2:
            r2, _g2, b2 = im2.getpixel((10, 10))
            assert b2 > 150 and r2 < 80


def test_cover_without_width_or_invalid_width_serves_original(client, tmp_path):
    cover_file = tmp_path / 'covers' / 'orig.png'
    _make_cover(str(cover_file), size=(600, 600), fmt='PNG')

    with patch('routes.music.SettingsModel.get_music_path', return_value=str(tmp_path)):
        for qs in ('', '?w=notanumber', '?w=-5', '?w=9999'):
            res = client.get(f'/api/music/cover/covers/orig.png{qs}')
            assert res.status_code == 200
            assert res.mimetype == 'image/png'
            with Image.open(io.BytesIO(res.data)) as im:
                assert im.size == (600, 600)


def test_cover_blocks_thumbs_directory_and_traversal(client, tmp_path):
    cover_file = tmp_path / 'covers' / 'a.jpg'
    _make_cover(str(cover_file), size=(400, 400))

    with patch('routes.music.SettingsModel.get_music_path', return_value=str(tmp_path)):
        # Generate a thumb first
        assert client.get('/api/music/cover/covers/a.jpg?w=128').status_code == 200
        thumbs = list((tmp_path / 'covers' / '_thumbs').glob('*.webp'))
        assert thumbs

        # Direct access to _thumbs must be rejected
        res_thumb = client.get(f'/api/music/cover/covers/_thumbs/{thumbs[0].name}')
        assert res_thumb.status_code == 403

        # Traversal outside covers/ must be rejected
        res_trav = client.get('/api/music/cover/covers/../secret.txt')
        assert res_trav.status_code in (403, 404)
