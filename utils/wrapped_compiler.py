"""Compile a user's monthly or yearly Rainy Wrapped story payload + staged media.

Reads period-scoped play_history + songs, extracts dominant artwork colours,
selects dynamic scenes/theme/archetype, picks scene-matched library tracks,
and uses FFmpeg to stage normalized hook clips and covers for Remotion.
"""
import colorsys
import hashlib
import json
import os
import random
import shutil
import subprocess
from datetime import date, timedelta

from models.database import Database
from models.playback_history import aggregate_top_artists
from models.settings import SettingsModel
from models.user import UserModel
from utils.insights import STREAK_MIN_SECONDS

THEME_IDS = ('kinetic', 'vinyl', 'zine', 'glass', 'tape')
OUTRO_STYLES = (
    'obsidian_replay',
    'velvet_spotlight',
    'cover_flow_noir',
    'monolith_dark',
)

MONTH_NAMES = {
    'en': ['', 'January', 'February', 'March', 'April', 'May', 'June',
           'July', 'August', 'September', 'October', 'November', 'December'],
    'es': ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
           'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'],
    'ca': ['', 'Gener', 'Febrer', 'Març', 'Abril', 'Maig', 'Juny',
           'Juliol', 'Agost', 'Setembre', 'Octubre', 'Novembre', 'Desembre'],
    'pl': ['', 'Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec',
           'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'],
}

MONTH_SHORT = {
    'en': ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    'es': ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'],
    'ca': ['', 'Gen', 'Feb', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Des'],
    'pl': ['', 'Sty', 'Lut', 'Mar', 'Kwi', 'Maj', 'Cze', 'Lip', 'Sie', 'Wrz', 'Paź', 'Lis', 'Gru'],
}

CURATED_ACCENTS = [
    ('#4f8df7', '#a855f7', 215),  # Rainy cobalt + violet
    ('#f97316', '#ec4899', 24),   # Sunset tangerine + magenta
    ('#10b981', '#06b6d4', 155),  # Emerald + cyan
    ('#e11d48', '#f59e0b', 345),  # Crimson + amber
    ('#a3e635', '#22d3ee', 86),   # Acid lime + aqua
    ('#c084fc', '#38bdf8', 270),  # Electric orchid + sky
]


def _period_clause(period_type, year, month=None, col='played_at'):
    if period_type == 'month' and month:
        return f' AND YEAR({col}) = %s AND MONTH({col}) = %s', [int(year), int(month)]
    return f' AND YEAR({col}) = %s', [int(year)]


def _dedupe_artists_str(raw):
    if not raw:
        return 'Unknown Artist'
    seen = set()
    out = []
    for part in str(raw).split(','):
        name = part.strip()
        if not name:
            continue
        k = name.lower()
        if k not in seen:
            seen.add(k)
            out.append(name)
    return ', '.join(out) if out else 'Unknown Artist'


def _as_date(val):
    if isinstance(val, date):
        return val
    return date.fromisoformat(str(val)[:10])


def _longest_streak_in_dates(dates_iter):
    days = sorted(set(dates_iter))
    if not days:
        return 0
    longest = run = 0
    prev = None
    for d in days:
        run = run + 1 if (prev is not None and (d - prev).days == 1) else 1
        longest = max(longest, run)
        prev = d
    return longest


def list_available_periods(user_id):
    """Return years and months that have counted listening history for this user."""
    month_rows = Database.execute_query(
        """
        SELECT YEAR(played_at) AS yr, MONTH(played_at) AS mo,
               COUNT(*) AS plays, COALESCE(SUM(duration), 0) AS seconds
        FROM play_history
        WHERE user_id = %s AND counted = 1
        GROUP BY YEAR(played_at), MONTH(played_at)
        ORDER BY yr DESC, mo DESC
        """,
        (user_id,), fetch_all=True,
    ) or []

    year_totals = {}
    months = []
    for r in month_rows:
        yr = int(r['yr'])
        mo = int(r['mo'])
        plays = int(r['plays'] or 0)
        secs = int(r['seconds'] or 0)
        months.append({'year': yr, 'month': mo, 'plays': plays, 'seconds': secs})
        yt = year_totals.setdefault(yr, {'year': yr, 'plays': 0, 'seconds': 0})
        yt['plays'] += plays
        yt['seconds'] += secs

    years = sorted(year_totals.values(), key=lambda x: x['year'], reverse=True)
    return {'years': years, 'months': months}


def _resolve_cover_file(music_path, cover_path):
    if not music_path or not cover_path:
        return None
    rel = str(cover_path).replace('\\', '/').lstrip('/')
    full = os.path.normpath(os.path.join(music_path, rel))
    if os.path.isfile(full):
        return full
    return None


def _resolve_audio_file(music_path, file_path):
    if not file_path:
        return None
    if os.path.isfile(file_path):
        return file_path
    if music_path:
        joined = os.path.normpath(os.path.join(music_path, str(file_path).lstrip('/\\')))
        if os.path.isfile(joined):
            return joined
    return None


def _hex(r, g, b):
    return f'#{max(0, min(255, int(r))):02x}{max(0, min(255, int(g))):02x}{max(0, min(255, int(b))):02x}'


def _extract_palette(cover_file, theme_id, seed):
    """Build a high-contrast editorial palette seeded from artwork or curated accents."""
    accent_hex = None
    secondary_hex = None
    hue_deg = 215

    if cover_file and os.path.isfile(cover_file):
        try:
            from PIL import Image
            with Image.open(cover_file) as img:
                small = img.convert('RGB').resize((36, 36))
                pixels = list(small.getdata())
            best_score = -1.0
            best_hls = None
            for (r, g, b) in pixels:
                h, l, s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
                # Prefer vibrant, non-muddy mid-tones
                if l < 0.16 or l > 0.88 or s < 0.25:
                    continue
                score = s * (1.0 - abs(l - 0.52))
                if score > best_score:
                    best_score = score
                    best_hls = (h, l, s)
            if best_hls is not None:
                h, l, s = best_hls
                hue_deg = int(round(h * 360)) % 360
                # Ensure crisp, luminous accent on dark canvas
                ar, ag, ab = colorsys.hls_to_rgb(h, max(0.56, min(0.68, l + 0.08)), max(0.72, min(0.95, s)))
                sr, sg, sb = colorsys.hls_to_rgb((h + 0.16) % 1.0, 0.62, 0.78)
                accent_hex = _hex(ar * 255, ag * 255, ab * 255)
                secondary_hex = _hex(sr * 255, sg * 255, sb * 255)
        except Exception:
            accent_hex = None

    if not accent_hex:
        pick = CURATED_ACCENTS[seed % len(CURATED_ACCENTS)]
        accent_hex, secondary_hex, hue_deg = pick

    # Derive accentSoft and dark tinted bg/surface matching the accent hue
    h = (hue_deg % 360) / 360.0
    sr, sg, sb = colorsys.hls_to_rgb(h, 0.78, 0.82)
    accent_soft = _hex(sr * 255, sg * 255, sb * 255)

    # Slight theme-aware background tint
    bg_l = 0.045 if theme_id != 'tape' else 0.055
    br, bg_g, bb = colorsys.hls_to_rgb(h, bg_l, 0.28)
    ar2, ag2, ab2 = colorsys.hls_to_rgb(h, bg_l + 0.04, 0.24)
    bg_hex = _hex(br * 255, bg_g * 255, bb * 255)
    bg_alt = _hex(ar2 * 255, ag2 * 255, ab2 * 255)

    surface_alpha = 0.74 if theme_id == 'glass' else 0.9
    surf_r, surf_g, surf_b = colorsys.hls_to_rgb(h, bg_l + 0.065, 0.24)
    surface = f'rgba({int(surf_r*255)}, {int(surf_g*255)}, {int(surf_b*255)}, {surface_alpha})'

    return {
        'bg': bg_hex,
        'bgAlt': bg_alt,
        'surface': surface,
        'accent': accent_hex,
        'accentSoft': accent_soft,
        'secondary': secondary_hex,
        'text': '#ffffff',
        'textMuted': '#a9b3c6',
        'onAccent': '#080a0f',
        'lightLeakHue': hue_deg,
    }


def _find_hook_start(song_id, duration_sec):
    """Choose a compelling non-silent hook start timestamp in seconds."""
    dur = max(0, int(duration_sec or 0))
    # 1. Try existing Rainy lightshow analysis sections if present
    try:
        row = Database.execute_query(
            "SELECT score_json FROM song_lightshows WHERE song_id = %s LIMIT 1",
            (song_id,), fetch_one=True,
        )
        if row and row.get('score_json'):
            score = json.loads(row['score_json'])
            sections = score.get('sections') or []
            # Prefer a high-energy section at least 15s into the track with >= 22s left
            best = None
            for sec in sections:
                start = float(sec.get('start', 0) or 0)
                energy = float(sec.get('energy', 0) or 0)
                if start >= 15 and (dur == 0 or start <= max(15, dur - 24)):
                    if best is None or energy > best[0]:
                        best = (energy, start)
            if best is not None:
                return round(best[1], 1)
    except Exception:
        pass

    # 2. Fallback: ~30% into the song (typical first chorus), clamped safely
    if dur <= 26:
        return 0.0
    return round(max(12.0, min(dur - 24.0, dur * 0.30)), 1)


def _extract_audio_clip(src_path, dst_path, start_sec, clip_sec=24):
    """Extract a loudness-normalized stereo MP3 slice via FFmpeg."""
    cmd = [
        'ffmpeg', '-y', '-loglevel', 'error',
        '-ss', f'{max(0.0, float(start_sec)):.2f}',
        '-i', src_path,
        '-t', str(int(clip_sec)),
        '-vn', '-ac', '2', '-ar', '44100', '-b:a', '192k',
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
        dst_path,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
    if res.returncode != 0 or not os.path.isfile(dst_path):
        # Retry without loudnorm in case of exotic codec/filter edge case
        fallback = [
            'ffmpeg', '-y', '-loglevel', 'error',
            '-ss', f'{max(0.0, float(start_sec)):.2f}',
            '-i', src_path,
            '-t', str(int(clip_sec)),
            '-vn', '-ac', '2', '-ar', '44100', '-b:a', '192k',
            dst_path,
        ]
        res2 = subprocess.run(fallback, capture_output=True, text=True, timeout=45)
        if res2.returncode != 0 or not os.path.isfile(dst_path):
            return False
    return True


def _pick_chronotype(peak_hour):
    if 5 <= peak_hour <= 10:
        return 'early_bird'
    if 11 <= peak_hour <= 16:
        return 'day_drifter'
    if 17 <= peak_hour <= 20:
        return 'golden_hour'
    if 21 <= peak_hour <= 23:
        return 'night_owl'
    return 'after_hours'


def _pick_archetype(overview, peak_hour, top_albums):
    variety = overview['varietyPct']
    streak = overview['longestStreakInPeriod']
    total_plays = overview['totalPlays']
    if streak >= 14:
        return 'streak_machine'
    if total_plays >= 20 and variety <= 28:
        return 'devoted_looper'
    if variety >= 70:
        return 'sonic_explorer'
    if peak_hour >= 21 or peak_hour <= 3:
        return 'night_voyager'
    if top_albums and total_plays > 0 and (top_albums[0]['playCount'] / total_plays) >= 0.30:
        return 'album_purist'
    return 'rhythm_keeper'


def _build_scenes(theme_id, seed, has_genres, has_artists, has_songs, has_wildcard):
    """Build a dynamic, comfortably paced scene sequence with bespoke motion transitions."""
    rng = random.Random(seed)
    # Bespoke high-craft transition sequences per aesthetic
    if theme_id == 'vinyl':
        pool = ['iris', 'light-leak', 'diagonal-left', 'zoom-punch', 'light-leak', 'shutter-v']
    elif theme_id == 'kinetic':
        pool = ['diagonal-left', 'iris', 'zoom-punch', 'shutter-v', 'diagonal-right', 'iris']
    elif theme_id == 'zine':
        pool = ['shutter-h', 'diagonal-right', 'iris', 'diagonal-left', 'zoom-punch', 'shutter-v']
    elif theme_id == 'glass':
        pool = ['iris', 'light-leak', 'zoom-punch', 'shutter-v', 'light-leak', 'diagonal-left']
    else:  # tape / Noir Cinema
        pool = ['shutter-v', 'diagonal-left', 'zoom-punch', 'shutter-h', 'diagonal-right', 'iris']

    # Comfortable, balanced durations @ 30fps (neither rushed nor sluggish)
    candidates = [
        ('intro', 'intro', 124),        # 4.1s
        ('scale', 'scale', 170),        # 5.7s
        ('rhythm', 'rhythm', 170),      # 5.7s
    ]
    if has_genres:
        candidates.append(('genres', 'genres', 158))     # 5.3s
    if has_artists:
        candidates.append(('artists', 'artists', 184))   # 6.1s
    if has_songs:
        candidates.append(('top_song', 'top_song', 216)) # 7.2s centerpiece
        candidates.append(('top_songs', 'top_songs', 188))  # 6.3s
    if has_wildcard:
        candidates.append(('wildcard', 'wildcard', 168)) # 5.6s
    candidates.append(('outro', 'outro', 210))           # 7.0s collectible poster

    scenes = []
    for idx, (sid, kind, dur) in enumerate(candidates):
        is_last = idx == len(candidates) - 1
        if is_last:
            trans = 'fade'
            t_frames = 0
        else:
            # Signature punch right into #1 Song Hero
            next_kind = candidates[idx + 1][1]
            if next_kind == 'top_song':
                trans = 'iris'
                t_frames = 22
            elif next_kind == 'outro':
                trans = 'shutter-v'
                t_frames = 22
            else:
                trans = pool[(idx + rng.randint(0, 1)) % len(pool)]
                t_frames = 26 if trans == 'light-leak' else 22
        scenes.append({
            'id': sid,
            'kind': kind,
            'durationInFrames': dur,
            'transition': trans,
            'transitionFrames': t_frames,
        })
    return scenes


def compile_wrapped_story(user_id, period_type, year, month=None, aspect='vertical',
                          style='auto', seed=None, language='en', staging_dir=None,
                          on_progress=None):
    """Compile full WrappedProps JSON + stage normalized audio hooks and covers."""
    lang = language if language in MONTH_NAMES else 'en'
    seed_val = int(seed) if seed is not None else random.randint(1, 999999)
    rng = random.Random(seed_val)
    music_path = SettingsModel.get_music_path()

    user = UserModel.get_user_by_id(user_id) or {}
    username = user.get('username') or 'Listener'

    clause, params = _period_clause(period_type, year, month)
    ph_clause, ph_params = _period_clause(period_type, year, month, 'ph.played_at')

    if on_progress:
        on_progress(5, 'Analyzing your listening stats')

    # 1. Overview
    ov_row = Database.execute_query(
        f"""
        SELECT COUNT(*) AS total_plays,
               COUNT(DISTINCT COALESCE(CAST(song_id AS CHAR), external_id, song_title)) AS unique_songs,
               COALESCE(SUM(duration), 0) AS total_seconds,
               COUNT(DISTINCT DATE(played_at)) AS active_days
        FROM play_history
        WHERE user_id = %s AND counted = 1{clause}
        """,
        (user_id, *params), fetch_one=True,
    ) or {}
    total_plays = int(ov_row.get('total_plays') or 0)
    unique_songs = int(ov_row.get('unique_songs') or 0)
    total_seconds = int(ov_row.get('total_seconds') or 0)
    active_days = int(ov_row.get('active_days') or 0)

    if total_plays == 0:
        raise ValueError('No listening history found for the selected period')

    # 2. Daily breakdown inside period (for streak & peak day)
    daily_rows = Database.execute_query(
        f"""
        SELECT DATE(played_at) AS d, COALESCE(SUM(duration), 0) AS secs, COUNT(*) AS plays
        FROM play_history
        WHERE user_id = %s AND counted = 1{clause}
        GROUP BY DATE(played_at)
        ORDER BY d ASC
        """,
        (user_id, *params), fetch_all=True,
    ) or []
    qualifying = [_as_date(r['d']) for r in daily_rows if int(r['secs'] or 0) >= STREAK_MIN_SECONDS]
    longest_streak = _longest_streak_in_dates(qualifying)
    peak_day_row = max(daily_rows, key=lambda r: int(r['secs'] or 0)) if daily_rows else None

    # 3. Clock (hours + weekdays)
    hours = [0] * 24
    for r in Database.execute_query(
        f"""
        SELECT HOUR(played_at) AS h, COALESCE(SUM(duration), 0) AS secs
        FROM play_history WHERE user_id = %s AND counted = 1{clause}
        GROUP BY HOUR(played_at)
        """,
        (user_id, *params), fetch_all=True,
    ) or []:
        h = int(r['h'])
        if 0 <= h < 24:
            hours[h] = int(r['secs'] or 0)

    weekdays = [0] * 7
    for r in Database.execute_query(
        f"""
        SELECT DAYOFWEEK(played_at) AS dw, COALESCE(SUM(duration), 0) AS secs
        FROM play_history WHERE user_id = %s AND counted = 1{clause}
        GROUP BY DAYOFWEEK(played_at)
        """,
        (user_id, *params), fetch_all=True,
    ) or []:
        weekdays[(int(r['dw']) + 5) % 7] = int(r['secs'] or 0)

    peak_hour = hours.index(max(hours)) if any(hours) else 20
    peak_wd = weekdays.index(max(weekdays)) if any(weekdays) else 6

    # 4. Top Songs (with file_path and cover_path for soundtrack & visuals)
    song_rows = Database.execute_query(
        f"""
        SELECT s.id, s.title, s.artist, s.album, s.cover_path, s.file_path, s.duration,
               COUNT(*) AS play_count, COALESCE(SUM(ph.duration), 0) AS seconds
        FROM play_history ph JOIN songs s ON ph.song_id = s.id
        WHERE ph.user_id = %s AND ph.counted = 1{ph_clause}
        GROUP BY s.id, s.title, s.artist, s.album, s.cover_path, s.file_path, s.duration
        ORDER BY play_count DESC, seconds DESC
        LIMIT 12
        """,
        (user_id, *ph_params), fetch_all=True,
    ) or []

    # 5. Top Artists (collaboration-split) + cover lookup
    artist_raw = Database.execute_query(
        f"""
        SELECT COALESCE(s.artist, ph.song_artist) AS artist,
               MAX(s.cover_path) AS cover_path, COUNT(*) AS play_count
        FROM play_history ph LEFT JOIN songs s ON ph.song_id = s.id
        WHERE ph.user_id = %s AND ph.counted = 1{ph_clause}
          AND COALESCE(s.artist, ph.song_artist) IS NOT NULL
          AND COALESCE(s.artist, ph.song_artist) != ''
        GROUP BY COALESCE(CAST(s.id AS CHAR), ph.external_id, ph.song_title, CAST(ph.id AS CHAR)),
                 COALESCE(s.artist, ph.song_artist)
        """,
        (user_id, *ph_params), fetch_all=True,
    ) or []
    agg_artists = aggregate_top_artists(artist_raw, 6)
    artist_cover_lookup = {}
    for row in artist_raw:
        if not row.get('cover_path'):
            continue
        for part in str(row.get('artist') or '').split(','):
            k = part.strip().lower()
            if k and k not in artist_cover_lookup:
                artist_cover_lookup[k] = row['cover_path']

    # 6. Top Genres
    genre_rows = Database.execute_query(
        f"""
        SELECT COALESCE(NULLIF(s.genre, ''), ph.song_genre) AS name, COUNT(*) AS play_count
        FROM play_history ph LEFT JOIN songs s ON ph.song_id = s.id
        WHERE ph.user_id = %s AND ph.counted = 1{ph_clause}
          AND COALESCE(NULLIF(s.genre, ''), ph.song_genre) IS NOT NULL
          AND COALESCE(NULLIF(s.genre, ''), ph.song_genre) != ''
        GROUP BY COALESCE(NULLIF(s.genre, ''), ph.song_genre)
        ORDER BY play_count DESC, name ASC
        LIMIT 6
        """,
        (user_id, *ph_params), fetch_all=True,
    ) or []
    genre_total = sum(int(g['play_count']) for g in genre_rows) or 1
    top_genres = [{
        'name': g['name'],
        'playCount': int(g['play_count']),
        'sharePct': max(1, round((int(g['play_count']) / genre_total) * 100)),
    } for g in genre_rows]

    # 7. Top Albums
    album_rows = Database.execute_query(
        f"""
        SELECT COALESCE(NULLIF(s.album, ''), ph.song_album) AS name,
               MIN(COALESCE(s.artist, ph.song_artist)) AS secondary,
               MAX(s.cover_path) AS cover_path, COUNT(*) AS play_count
        FROM play_history ph LEFT JOIN songs s ON ph.song_id = s.id
        WHERE ph.user_id = %s AND ph.counted = 1{ph_clause}
          AND COALESCE(NULLIF(s.album, ''), ph.song_album) IS NOT NULL
          AND COALESCE(NULLIF(s.album, ''), ph.song_album) != ''
        GROUP BY COALESCE(NULLIF(s.album, ''), ph.song_album)
        ORDER BY play_count DESC, name ASC
        LIMIT 5
        """,
        (user_id, *ph_params), fetch_all=True,
    ) or []

    # 8. Stage covers (content-hashed so duplicate album covers collapse cleanly)
    staged_covers = {}
    staged_cover_hashes = {}

    def stage_cover(cover_path):
        if not cover_path or not staging_dir:
            return None
        key = str(cover_path).replace('\\', '/')
        if key in staged_covers:
            return staged_covers[key]
        src = _resolve_cover_file(music_path, key)
        if not src:
            staged_covers[key] = None
            return None
        try:
            with open(src, 'rb') as fh:
                digest = hashlib.md5(fh.read()).hexdigest()
        except OSError:
            digest = key
        if digest in staged_cover_hashes:
            staged_covers[key] = staged_cover_hashes[digest]
            return staged_covers[key]
        ext = os.path.splitext(src)[1].lower() or '.jpg'
        fname = f'cover_{len(staged_cover_hashes) + 1}{ext}'
        shutil.copy2(src, os.path.join(staging_dir, fname))
        url = f'staged://{fname}'
        staged_cover_hashes[digest] = url
        staged_covers[key] = url
        return url

    if staging_dir:
        os.makedirs(staging_dir, exist_ok=True)

    theme_id = style if style in THEME_IDS else THEME_IDS[(seed_val + int(year) + int(month or 0)) % len(THEME_IDS)]
    primary_cover_path = (song_rows[0].get('cover_path') if song_rows else None) or (
        album_rows[0].get('cover_path') if album_rows else None)
    primary_cover_disk = _resolve_cover_file(music_path, primary_cover_path)
    palette = _extract_palette(primary_cover_disk, theme_id, seed_val)

    top_songs = [{
        'id': int(r['id']),
        'title': r['title'] or 'Untitled',
        'artist': _dedupe_artists_str(r['artist']),
        'album': r.get('album') or '',
        'playCount': int(r['play_count']),
        'seconds': int(r['seconds'] or 0),
        'coverUrl': stage_cover(r.get('cover_path')),
    } for r in song_rows[:6]]

    top_artists = [{
        'name': a['artist'],
        'playCount': int(a['play_count']),
        'songCount': int(a['song_count']),
        'coverUrl': stage_cover(artist_cover_lookup.get(a['artist'].lower())),
    } for a in agg_artists[:5]]

    top_albums = [{
        'name': r['name'],
        'artist': _dedupe_artists_str(r.get('secondary')),
        'playCount': int(r['play_count']),
        'coverUrl': stage_cover(r.get('cover_path')),
    } for r in album_rows[:5]]

    # 9. Dynamic Wildcard Spotlight (rotates by standout stats + seed)
    wildcard_options = []
    if top_albums:
        wildcard_options.append({'kind': 'top_album', 'album': top_albums[0]})
    if peak_day_row and int(peak_day_row['secs'] or 0) >= 600:
        pd = _as_date(peak_day_row['d'])
        date_label = f"{pd.day} {MONTH_SHORT[lang][pd.month]} {pd.year}"
        wildcard_options.append({
            'kind': 'peak_day',
            'dateLabel': date_label,
            'seconds': int(peak_day_row['secs'] or 0),
            'plays': int(peak_day_row['plays'] or 0),
            'topTrackTitle': top_songs[0]['title'] if top_songs else '',
            'coverUrl': top_songs[0]['coverUrl'] if top_songs else None,
        })
    if longest_streak >= 3:
        wildcard_options.append({
            'kind': 'streak',
            'longestInPeriod': longest_streak,
            'activeDays': active_days,
            'totalDays': max(active_days, len(daily_rows)),
        })
    wildcard = wildcard_options[rng.randrange(len(wildcard_options))] if wildcard_options else None

    overview = {
        'totalPlays': total_plays,
        'uniqueSongs': unique_songs,
        'totalSeconds': total_seconds,
        'activeDays': active_days,
        'avgPerActiveDaySec': round(total_seconds / active_days) if active_days else 0,
        'varietyPct': min(100, round((unique_songs / total_plays) * 100)) if total_plays else 0,
        'longestStreakInPeriod': longest_streak,
    }

    scenes = _build_scenes(
        theme_id=theme_id,
        seed=seed_val,
        has_genres=bool(top_genres),
        has_artists=bool(top_artists),
        has_songs=bool(top_songs),
        has_wildcard=bool(wildcard),
    )
    scene_ids = {s['id'] for s in scenes}

    # 10. Scene-Synced Multi-Track Soundtrack (FFmpeg normalized hook clips!)
    if on_progress:
        on_progress(10, 'Preparing scene-matched soundtrack clips')

    audio_cues = []
    if staging_dir and song_rows:
        # Find #1 artist's best track for Act 2 (distinct from #1 song when possible)
        top_artist_key = top_artists[0]['name'].lower() if top_artists else ''
        song1 = song_rows[0]
        song2 = song_rows[1] if len(song_rows) > 1 else song1
        song3 = song_rows[2] if len(song_rows) > 2 else song2

        artist_track = None
        for sr in song_rows:
            if sr['id'] != song1['id'] and top_artist_key and top_artist_key in str(sr.get('artist') or '').lower():
                artist_track = sr
                break
        if artist_track is None:
            artist_track = song3 if song3['id'] != song2['id'] else song2

        # Act 4 track: top album track (distinct from song1 if possible), or song3/song2
        top_album_key = top_albums[0]['name'].lower() if top_albums else ''
        album_track = None
        for sr in song_rows:
            if sr['id'] not in {song1['id'], song2['id']} and top_album_key and str(sr.get('album') or '').lower() == top_album_key:
                album_track = sr
                break
        if album_track is None:
            album_track = song3 if song3['id'] != song1['id'] else song1

        acts = [
            ('act1', song2, [s for s in ('intro', 'scale', 'rhythm') if s in scene_ids]),
            ('act2', artist_track, [s for s in ('genres', 'artists') if s in scene_ids]),
            ('act3', song1, [s for s in ('top_song', 'top_songs') if s in scene_ids]),
            ('act4', album_track, [s for s in ('wildcard', 'outro') if s in scene_ids]),
        ]

        staged_audio = {}
        for idx, (act_id, srow, act_scenes) in enumerate(acts):
            if not act_scenes or not srow:
                continue
            sid = int(srow['id'])
            if sid not in staged_audio:
                src_file = _resolve_audio_file(music_path, srow.get('file_path'))
                if src_file:
                    start_sec = _find_hook_start(sid, srow.get('duration'))
                    fname = f'track_{sid}.mp3'
                    dst_file = os.path.join(staging_dir, fname)
                    ok = _extract_audio_clip(src_file, dst_file, start_sec, clip_sec=24)
                    staged_audio[sid] = f'staged://{fname}' if ok else None
                else:
                    staged_audio[sid] = None

            staged_url = staged_audio.get(sid)
            if staged_url:
                # Merge consecutive acts that resolved to the exact same song so it plays seamlessly
                if audio_cues and audio_cues[-1]['src'] == staged_url:
                    audio_cues[-1]['sceneIds'].extend(act_scenes)
                else:
                    audio_cues.append({
                        'id': act_id,
                        'src': staged_url,
                        'title': srow.get('title') or 'Untitled',
                        'artist': _dedupe_artists_str(srow.get('artist')),
                        'sceneIds': list(act_scenes),
                        'trimBeforeSec': 0,
                    })

    if period_type == 'month' and month:
        period_label = f"{MONTH_NAMES[lang][int(month)]} {int(year)}"
        period_short = f"{MONTH_SHORT[lang][int(month)].upper()} {int(year)}"
    else:
        period_label = str(int(year))
        period_short = str(int(year))

    archetype_key = _pick_archetype(overview, peak_hour, top_albums)
    outro_style = rng.choice(OUTRO_STYLES)

    return {
        'username': username,
        'periodType': period_type,
        'periodLabel': period_label,
        'periodShort': period_short,
        'year': int(year),
        'month': int(month) if month is not None else None,
        'language': lang,
        'aspect': aspect if aspect in ('vertical', 'landscape') else 'vertical',
        'themeId': theme_id,
        'outroStyle': outro_style,
        'seed': seed_val,
        'palette': palette,
        'overview': overview,
        'clock': {
            'hours': hours,
            'weekdays': weekdays,
            'peakHour': peak_hour,
            'peakWeekdayIndex': peak_wd,
            'chronotypeKey': _pick_chronotype(peak_hour),
        },
        'topGenres': top_genres,
        'topArtists': top_artists,
        'topSongs': top_songs,
        'topAlbums': top_albums,
        'wildcard': wildcard,
        'archetype': {
            'key': archetype_key,
            'statLine': f"{peak_hour:02d}:00 · {longest_streak}d",
        },
        'scenes': scenes,
        'audioCues': audio_cues,
    }
