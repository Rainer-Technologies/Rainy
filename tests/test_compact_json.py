"""Compressed and tagged JSON answers (utils/compact_json.py)."""
import gzip
import json

import pytest
from flask import Flask, Response, jsonify, stream_with_context

from utils.compact_json import compact_json


@pytest.fixture
def web():
    app = Flask(__name__)
    app.after_request(compact_json)
    state = {'songs': [{'id': i, 'title': f'Song {i}'} for i in range(300)]}

    @app.route('/big', methods=['GET', 'POST'])
    def big():
        return jsonify(state)

    @app.route('/small')
    def small():
        return jsonify({'ok': True})

    @app.route('/bad')
    def bad():
        return jsonify({'error': 'x' * 3000}), 500

    @app.route('/events')
    def events():
        return Response(stream_with_context(iter(['data: 1\n\n'] * 500)),
                        mimetype='text/event-stream')

    client = app.test_client()
    client.state = state
    return client


def test_large_json_is_compressed_only_for_clients_that_can_read_it(web):
    plain = web.get('/big')
    assert 'Content-Encoding' not in plain.headers
    small = web.get('/big', headers={'Accept-Encoding': 'gzip'})
    assert small.headers['Content-Encoding'] == 'gzip'
    assert int(small.headers['Content-Length']) == len(small.data)
    assert len(small.data) < len(plain.data) / 4
    assert json.loads(gzip.decompress(small.data)) == plain.get_json()
    assert 'Accept-Encoding' in small.headers['Vary']


def test_unchanged_answers_are_not_sent_again(web):
    tag = web.get('/big', headers={'Accept-Encoding': 'gzip'}).headers['ETag']
    again = web.get('/big', headers={'If-None-Match': tag, 'Accept-Encoding': 'gzip'})
    assert again.status_code == 304
    assert again.data == b''

    web.state['songs'][0]['title'] = 'Renamed'
    changed = web.get('/big', headers={'If-None-Match': tag})
    assert changed.status_code == 200
    assert changed.headers['ETag'] != tag


def test_small_failed_and_streamed_answers_are_left_alone(web):
    gz = {'Accept-Encoding': 'gzip'}
    small = web.get('/small', headers=gz)
    assert 'ETag' not in small.headers and 'Content-Encoding' not in small.headers
    bad = web.get('/bad', headers=gz)
    assert bad.status_code == 500 and 'ETag' not in bad.headers
    events = web.get('/events', headers=gz)
    assert 'Content-Encoding' not in events.headers
    assert 'ETag' not in web.post('/big', headers=gz).headers


def test_library_without_sections(client):
    """The mobile app asks for the songs once, not twice."""
    from models.database import Database
    song = Database.execute_query(
        "INSERT INTO songs (file_path, title, artist) VALUES (%s, %s, %s)",
        ('/test/compact-song.mp3', 'Compact Song', 'Test Artist'))
    try:
        Database.execute_query(
            "INSERT IGNORE INTO library_access (user_id, song_id, origin) "
            "VALUES (1, %s, 'import')", (song,))
        full = client.get('/api/music/library').get_json()
        slim = client.get('/api/music/library?sections=0').get_json()
        assert full['sections'] and 'sections' not in slim
        assert slim['all_songs'] == full['all_songs']
        assert slim['version'] == full['version']
    finally:
        Database.execute_query("DELETE FROM songs WHERE id = %s", (song,))
