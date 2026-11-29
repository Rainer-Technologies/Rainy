import os
from flask import Blueprint, request, jsonify, send_file
from functools import wraps
from datetime import date

from routes.auth import get_current_user_id
from models.wrapped_job import WrappedJobModel
from utils import insights, wrapped_compiler, wrapped_worker

insights_bp = Blueprint('insights', __name__, url_prefix='/api/insights')

VALID_STYLES = {'auto', 'kinetic', 'vinyl', 'zine', 'glass', 'tape'}
VALID_ASPECTS = {'vertical', 'landscape'}
VALID_LANGS = {'en', 'es', 'ca', 'pl'}


def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        user_id = get_current_user_id()
        if user_id is None:
            return jsonify({'error': 'Authentication required'}), 401
        return f(user_id, *args, **kwargs)
    return decorated


@insights_bp.route('/summary', methods=['GET'])
@login_required
def summary(user_id):
    """Insights payload. Optional `dates` (comma-separated YYYY-MM-DD) filters
    the overview/clock/tops/trend to those days; the calendar and streak stay
    full-history."""
    raw = request.args.get('dates', '')
    selected = None
    if raw:
        selected = set()
        for part in raw.split(','):
            part = part.strip()
            if not part:
                continue
            try:
                selected.add(date.fromisoformat(part))
            except ValueError:
                return jsonify({'error': 'dates must be comma-separated YYYY-MM-DD'}), 400
        if len(selected) > 400:
            return jsonify({'error': 'too many dates selected'}), 400
    return jsonify(insights.build_insights(user_id, selected=selected or None))


@insights_bp.route('/wrapped', methods=['GET'])
@login_required
def wrapped(user_id):
    """A year-in-review card. Defaults to the current year."""
    year = request.args.get('year', type=int) or date.today().year
    if not (1970 <= year <= 2100):
        return jsonify({'error': 'invalid year'}), 400
    return jsonify(insights.build_wrapped(user_id, year))


@insights_bp.route('/day', methods=['GET'])
@login_required
def day(user_id):
    """One day's listening detail (hourly clock, totals, tops, listens)."""
    raw = request.args.get('date', '')
    try:
        d = date.fromisoformat(raw)
    except ValueError:
        return jsonify({'error': 'date must be YYYY-MM-DD'}), 400
    return jsonify(insights.build_day(user_id, d))


# ── Wrapped Video Studio (Remotion) ───────────────────────────────────────────

@insights_bp.route('/wrapped/periods', methods=['GET'])
@login_required
def wrapped_periods(user_id):
    """Available years & months with listening history + recent rendered videos."""
    WrappedJobModel.ensure_table()
    periods = wrapped_compiler.list_available_periods(user_id)
    jobs = WrappedJobModel.list_for_user(user_id, limit=20)
    return jsonify({**periods, 'jobs': jobs})


@insights_bp.route('/wrapped/render', methods=['POST'])
@login_required
def wrapped_render(user_id):
    """Enqueue a Remotion Wrapped video render for a specific month or year."""
    WrappedJobModel.ensure_table()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    period_type = str(data.get('period_type') or 'month').strip().lower()
    if period_type not in ('month', 'year'):
        return jsonify({'error': 'period_type must be month or year'}), 400

    try:
        year = int(data.get('year') or date.today().year)
    except (TypeError, ValueError):
        return jsonify({'error': 'invalid year'}), 400
    if not (1970 <= year <= 2100):
        return jsonify({'error': 'invalid year'}), 400

    month = None
    if period_type == 'month':
        try:
            month = int(data.get('month') or date.today().month)
        except (TypeError, ValueError):
            return jsonify({'error': 'invalid month'}), 400
        if not (1 <= month <= 12):
            return jsonify({'error': 'invalid month'}), 400

    aspect = str(data.get('aspect') or 'vertical').strip().lower()
    if aspect not in VALID_ASPECTS:
        aspect = 'vertical'

    style = str(data.get('style') or 'auto').strip().lower()
    if style not in VALID_STYLES:
        style = 'auto'

    language = str(data.get('language') or 'en').strip().lower()[:2]
    if language not in VALID_LANGS:
        language = 'en'

    seed = data.get('seed')
    if seed is not None:
        try:
            seed = int(seed)
        except (TypeError, ValueError):
            seed = None

    job = WrappedJobModel.enqueue(
        user_id=user_id,
        period_type=period_type,
        year=year,
        month=month,
        aspect=aspect,
        style=style,
        language=language,
        seed=seed,
    )
    wrapped_worker.start_worker()
    wrapped_worker.notify()
    return jsonify({'job': job}), 202


@insights_bp.route('/wrapped/jobs', methods=['GET'])
@login_required
def wrapped_jobs(user_id):
    WrappedJobModel.ensure_table()
    return jsonify({'jobs': WrappedJobModel.list_for_user(user_id, limit=25)})


@insights_bp.route('/wrapped/jobs/<int:job_id>', methods=['GET'])
@login_required
def wrapped_job_status(user_id, job_id):
    WrappedJobModel.ensure_table()
    job = WrappedJobModel.get(job_id, user_id=user_id)
    if not job:
        return jsonify({'error': 'Render job not found'}), 404
    return jsonify({'job': job})


@insights_bp.route('/wrapped/jobs/<int:job_id>', methods=['DELETE'])
@login_required
def wrapped_job_delete(user_id, job_id):
    WrappedJobModel.ensure_table()
    if not WrappedJobModel.delete(job_id, user_id=user_id):
        return jsonify({'error': 'Render job not found'}), 404
    return jsonify({'deleted': True})


@insights_bp.route('/wrapped/video/<int:job_id>', methods=['GET'])
@login_required
def wrapped_video_stream(user_id, job_id):
    """Stream (with HTTP Range support) or download a completed Wrapped MP4."""
    WrappedJobModel.ensure_table()
    job = WrappedJobModel.get(job_id, user_id=user_id)
    if not job or job.get('status') != 'completed':
        return jsonify({'error': 'Video not ready'}), 404
    path = job.get('output_path')
    if not path or not os.path.isfile(path):
        return jsonify({'error': 'Video file missing'}), 404

    download = request.args.get('download', '').lower() in ('1', 'true', 'yes')
    period_tag = f"{job['year']}-{job['month']:02d}" if job.get('month') else str(job['year'])
    filename = f"rainy-wrapped-{period_tag}-{job['aspect']}.mp4"
    return send_file(
        path,
        mimetype='video/mp4',
        as_attachment=download,
        download_name=filename,
        conditional=True,
    )