from flask import Blueprint, request, jsonify, session
from functools import wraps
from models.playback_history import PlaybackHistoryModel, InvalidPlay

MAX_BATCH = 200

playback_bp = Blueprint('playback', __name__, url_prefix='/api/playback')


from routes.auth import get_current_user_id


def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        user_id = get_current_user_id()
        if user_id is None:
            return jsonify({'error': 'Authentication required'}), 401
        return f(user_id, *args, **kwargs)
    return decorated



@playback_bp.route('/history', methods=['POST'])
@login_required
def record_play(user_id):
    """Record a song play event."""
    # silent=True: sendBeacon/legacy clients may send a body without a JSON
    # content-type; an unparsable body is a 400, not a 415/500.
    data = request.get_json(silent=True, force=True)
    if not isinstance(data, dict) or (data.get('song_id') is None and not data.get('external_id')):
        return jsonify({'error': 'song_id or external_id is required'}), 400

    try:
        PlaybackHistoryModel.record_play(
            user_id,
            data.get('song_id'),
            data.get('position', 0),
            data.get('duration', 0),
            play_id=data.get('play_id'),
            counted=data.get('counted', True),
            age_seconds=data.get('age_seconds', 0),
            client=data.get('client'),
            external_id=data.get('external_id'),
            title=data.get('title') or data.get('song_title'),
            artist=data.get('artist') or data.get('song_artist'),
            album=data.get('album') or data.get('song_album'),
            genre=data.get('genre') or data.get('song_genre'),
        )
    except InvalidPlay as e:
        return jsonify({'error': str(e)}), 400
    except LookupError:
        return jsonify({'error': 'Song not found'}), 404

    return jsonify({'success': True})


@playback_bp.route('/history/batch', methods=['POST'])
@login_required
def record_plays(user_id):
    """Record several listens at once (offline queue flush / unload beacon).

    Body: {"plays": [{song_id, play_id, duration, counted, age_seconds, ...}]}.
    Items are independent and idempotent by play_id. ``rejected`` lists items
    that can never succeed (bad payload, deleted song) so clients drop them;
    a 5xx means "retry the whole batch".
    """
    data = request.get_json(silent=True, force=True)
    plays = data.get('plays') if isinstance(data, dict) else None
    if not isinstance(plays, list):
        return jsonify({'error': 'plays must be a list'}), 400
    if len(plays) > MAX_BATCH:
        return jsonify({'error': f'at most {MAX_BATCH} plays per batch'}), 400

    recorded, rejected = PlaybackHistoryModel.record_plays(user_id, plays)
    return jsonify({'success': True, 'recorded': recorded, 'rejected': rejected})


@playback_bp.route('/history', methods=['GET'])
@login_required
def get_recently_played(user_id):
    """Get recently played songs."""
    limit = min(max(request.args.get('limit', type=int, default=50), 1), 200)
    offset = max(request.args.get('offset', type=int, default=0), 0)
    songs = PlaybackHistoryModel.get_recently_played(user_id, limit, offset)
    return jsonify({'songs': songs})


@playback_bp.route('/history/top', methods=['GET'])
@login_required
def get_top_songs(user_id):
    """Get most played songs."""
    limit = min(max(request.args.get('limit', type=int, default=50), 1), 200)
    songs = PlaybackHistoryModel.get_play_counts(user_id, limit)
    return jsonify({'songs': songs})


@playback_bp.route('/history/artists', methods=['GET'])
@login_required
def get_top_artists(user_id):
    """Get most listened artists."""
    limit = min(max(request.args.get('limit', type=int, default=20), 1), 200)
    artists = PlaybackHistoryModel.get_top_artists(user_id, limit)
    return jsonify({'artists': artists})


@playback_bp.route('/history/genres', methods=['GET'])
@login_required
def get_top_genres(user_id):
    """Get most listened genres."""
    limit = min(max(request.args.get('limit', type=int, default=10), 1), 200)
    genres = PlaybackHistoryModel.get_top_genres(user_id, limit)
    return jsonify({'genres': genres})


@playback_bp.route('/stats', methods=['GET'])
@login_required
def get_stats(user_id):
    """Get aggregate listening statistics."""
    stats = PlaybackHistoryModel.get_listening_stats(user_id)
    return jsonify({'stats': stats})


@playback_bp.route('/history', methods=['DELETE'])
@login_required
def clear_history(user_id):
    """Clear all play history."""
    PlaybackHistoryModel.clear_history(user_id)
    return jsonify({'success': True})


# --- Cross-device playback state ---

from models.playback_state import MAX_QUEUE_ITEMS, PlaybackStateModel


@playback_bp.route('/state', methods=['POST'])
@login_required
def save_state(user_id):
    """Save playback state for cross-device sync."""
    data = request.get_json()
    if not data:
        return jsonify({'error': 'No data provided'}), 400

    queue = data.get('queue', [])
    queue_index = data.get('queue_index', 0)
    if isinstance(queue, list) and len(queue) > MAX_QUEUE_ITEMS:
        try:
            idx = max(0, int(queue_index or 0))
        except (TypeError, ValueError):
            idx = 0
        half = MAX_QUEUE_ITEMS // 2
        start = max(0, min(idx - half, len(queue) - MAX_QUEUE_ITEMS))
        queue = queue[start:start + MAX_QUEUE_ITEMS]
        queue_index = max(0, min(idx - start, MAX_QUEUE_ITEMS - 1))

    PlaybackStateModel.save_state(
        user_id,
        data.get('song_id'),
        data.get('position', 0),
        queue,
        queue_index,
        data.get('is_playing', False)
    )
    return jsonify({'success': True})


@playback_bp.route('/state', methods=['GET'])
@login_required
def get_state(user_id):
    """Get saved playback state."""
    state = PlaybackStateModel.get_state(user_id)
    return jsonify({'state': state})


@playback_bp.route('/state', methods=['DELETE'])
@login_required
def clear_state(user_id):
    """Clear saved playback state."""
    PlaybackStateModel.clear_state(user_id)
    return jsonify({'success': True})
