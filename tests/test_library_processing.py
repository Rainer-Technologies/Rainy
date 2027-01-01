"""Covers looked up for songs without one, and how far the library is from being ready."""
import uuid

import pytest
from models.database import Database
from models.enrichment_job import EnrichmentJobModel
from utils import cover_finder, enrichment_worker
from utils.library_processing import library_progress

SONG = {'title': 'Último Tren (feat. Nadie)', 'artist': 'La Lluvia, Otra', 'album': 'Andén', 'duration': 200}


def result(**changes):
    return {'title': 'Ultimo tren', 'artist': 'La Lluvia', 'album': 'Andén', 'duration': 203,
            'cover_url': 'https://lh3.googleusercontent.com/x', **changes}


@pytest.mark.parametrize('changes, same', [
    ({}, True),
    ({'artist': 'Otra, Alguien Más'}, True),
    ({'duration': 0}, True),
    ({'title': 'Otro tren'}, False),
    ({'artist': 'Karaoke Hits'}, False),
    ({'title': 'Último Tren (Live)'}, False),
    ({'title': 'Último Tren (Karaoke Version)'}, False),
    ({'duration': 260}, False),
])
def test_only_the_same_recording_will_do(changes, same):
    assert cover_finder.same_recording(SONG, result(**changes)) is same


class Searcher:
    """YouTube Music, as far as covers go."""

    def __init__(self, results=(), saved='covers\\abc.jpg', error=None):
        self.results, self.saved, self.error = list(results), saved, error
        self.queries = []

    def search(self, query, limit=10, strict=False):
        assert strict, 'a search that fails must not look like one that finds nothing'
        self.queries.append(query)
        if self.error:
            raise self.error
        return self.results

    def download_cover(self, url, save_dir, filename=None):
        return self.saved


def test_the_cover_of_its_own_album_goes_first():
    other = result(album='Grandes éxitos', cover_url='other')
    assert cover_finder.find_cover_url(SONG, Searcher([other, result(cover_url='own')])) == 'own'
    assert cover_finder.find_cover_url(SONG, Searcher([other])) == 'other'


def test_nothing_is_looked_up_for_a_song_nobody_knows():
    searcher = Searcher([result()])
    assert cover_finder.find_cover_url({**SONG, 'artist': 'Unknown Artist'}, searcher) is None
    assert searcher.queries == []


@pytest.fixture
def add_song():
    ids = []

    def add(**columns):
        row = {'file_path': f'{uuid.uuid4().hex}.mp3', 'title': SONG['title'], 'artist': SONG['artist'],
               'album': SONG['album'], 'duration': SONG['duration'], **columns}
        ids.append(Database.execute_query(
            f"INSERT INTO songs ({', '.join(row)}) VALUES ({', '.join(['%s'] * len(row))})", tuple(row.values())))
        return get(ids[-1])
    yield add
    for song_id in ids:
        Database.execute_query('DELETE FROM songs WHERE id = %s', (song_id,))


def get(song_id):
    return Database.execute_query('SELECT * FROM songs WHERE id = %s', (song_id,), fetch_one=True)


def test_a_cover_is_found_once(app, add_song, tmp_path):
    song = add_song()
    assert [s['id'] for s in cover_finder.songs_without_cover([song['id']])] == [song['id']]
    assert cover_finder.fill_cover(song, str(tmp_path), Searcher([result()])) is True
    assert get(song['id'])['cover_path'] == 'covers/abc.jpg'
    assert cover_finder.songs_without_cover([song['id']]) == []


def test_a_song_without_artwork_is_not_looked_up_again(app, add_song, tmp_path):
    song = add_song()
    assert cover_finder.fill_cover(song, str(tmp_path), Searcher([])) is False
    assert not get(song['id'])['cover_path']
    assert cover_finder.songs_without_cover([song['id']]) == []


def test_a_cover_somebody_chose_meanwhile_stays(app, add_song, tmp_path):
    song = add_song()
    Database.execute_query("UPDATE songs SET cover_path = 'covers/mine.jpg' WHERE id = %s", (song['id'],))
    cover_finder.fill_cover(song, str(tmp_path), Searcher([result()]))
    assert get(song['id'])['cover_path'] == 'covers/mine.jpg'


@pytest.mark.parametrize('searcher', [Searcher(error=ConnectionError('offline')), Searcher([result()], saved=None)])
def test_a_lookup_that_failed_is_left_for_the_next_time(app, add_song, tmp_path, searcher):
    song = add_song()
    with pytest.raises(OSError):
        cover_finder.fill_cover(song, str(tmp_path), searcher)
    assert [s['id'] for s in cover_finder.songs_without_cover([song['id']])] == [song['id']]


def test_without_a_connection_the_worker_soon_gives_up(monkeypatch):
    asked = []

    def offline(song, _music_path):
        asked.append(song['id'])
        raise ConnectionError('offline')
    monkeypatch.setattr(cover_finder, 'fill_cover', offline)
    assert enrichment_worker._fill_covers([{'id': i} for i in range(50)], '/music') == 0
    assert asked == [0, 1, 2]


def test_progress_counts_what_is_done(app, add_song):
    before = library_progress()
    done = add_song(cover_path='covers/a.jpg')
    add_song()
    Database.execute_query('UPDATE songs SET enriched_at = NOW() WHERE id = %s', (done['id'],))
    Database.execute_query('INSERT INTO song_lyrics (song_id, found) VALUES (%s, 0)', (done['id'],))
    after = library_progress()

    def grew(name, key):
        return after['tasks'][name][key] - before['tasks'][name][key]
    assert after['songs'] - before['songs'] == 2
    for name in ('covers', 'analysis', 'lyrics'):     # lyrics that do not exist are not pending
        assert (grew(name, 'done'), grew(name, 'total')) == (1, 2), name
    assert (grew('lightshows', 'done'), grew('lightshows', 'total')) == (0, 2)


def test_progress_says_which_song_it_is_on(app, add_song):
    add_song()
    job = EnrichmentJobModel.enqueue_song(get(add_song()['id'])['id'])
    try:
        Database.execute_query(
            "UPDATE enrichment_jobs SET status = 'running', message = %s WHERE id = %s",
            ('[3/14] "Say "Hi" Again" — La Lluvia · Classifying genre…', job))
        progress = library_progress()
        assert progress['active'] is True
        assert progress['current'] == 'Say "Hi" Again'
        assert progress['tasks']['analysis']['active'] is True
    finally:
        Database.execute_query('DELETE FROM enrichment_jobs WHERE id = %s', (job,))


def test_progress_is_for_the_administrator(app, anon_client, client):
    from conftest import sign_in
    from models.user import UserModel
    assert anon_client.get('/api/music/processing').status_code == 401
    assert set(client.get('/api/music/processing').get_json()['tasks']) == {'covers', 'lyrics', 'lightshows', 'analysis'}
    tag = uuid.uuid4().hex[:8]
    user_id = UserModel.create_user(f'p-{tag}', f'p-{tag}@example.invalid', 'password123')
    try:
        c = app.test_client()
        sign_in(c, user_id)
        assert c.get('/api/music/processing').status_code == 403
    finally:
        UserModel.delete_user(user_id)
