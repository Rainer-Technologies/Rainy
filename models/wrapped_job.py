"""Database queue and history for rendered Remotion Wrapped videos."""
import json
import os
import random
import uuid

from models.database import Database


def _serialize_job(row):
    if not row:
        return None
    meta = None
    if row.get('metadata_json'):
        try:
            meta = json.loads(row['metadata_json'])
        except Exception:
            meta = None
    created = row.get('created_at')
    completed = row.get('completed_at')
    return {
        'id': int(row['id']),
        'user_id': int(row['user_id']),
        'period_type': row['period_type'],
        'year': int(row['year']),
        'month': int(row['month']) if row.get('month') is not None else None,
        'aspect': row.get('aspect') or 'vertical',
        'style': row.get('style') or 'auto',
        'language': row.get('language') or 'en',
        'seed': int(row.get('seed') or 1),
        'status': row.get('status') or 'queued',
        'progress': int(row.get('progress') or 0),
        'message': row.get('message') or '',
        'output_path': row.get('output_path'),
        'duration_sec': float(row['duration_sec']) if row.get('duration_sec') is not None else None,
        'metadata': meta,
        'error': row.get('error_message'),
        'created_at': created.isoformat() if hasattr(created, 'isoformat') else (str(created) if created else None),
        'completed_at': completed.isoformat() if hasattr(completed, 'isoformat') else (str(completed) if completed else None),
    }


class WrappedJobModel:
    @staticmethod
    def ensure_table():
        Database.execute_query(
            """
            CREATE TABLE IF NOT EXISTS wrapped_video_jobs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                period_type VARCHAR(16) NOT NULL,
                year INT NOT NULL,
                month INT NULL,
                aspect VARCHAR(16) NOT NULL DEFAULT 'vertical',
                style VARCHAR(24) NOT NULL DEFAULT 'auto',
                language VARCHAR(8) NOT NULL DEFAULT 'en',
                seed INT NOT NULL DEFAULT 1,
                status VARCHAR(16) NOT NULL DEFAULT 'queued',
                progress INT NOT NULL DEFAULT 0,
                message VARCHAR(500) NULL,
                output_path VARCHAR(500) NULL,
                duration_sec DOUBLE NULL,
                metadata_json MEDIUMTEXT NULL,
                error_message TEXT NULL,
                claim_token VARCHAR(36) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP NULL,
                completed_at TIMESTAMP NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_wrapped_user (user_id, created_at),
                INDEX idx_wrapped_status (status)
            )
            """
        )

    @staticmethod
    def enqueue(user_id, period_type, year, month=None, aspect='vertical',
                style='auto', language='en', seed=None):
        seed_val = int(seed) if seed is not None else random.randint(1, 999999)
        job_id = Database.execute_query(
            """
            INSERT INTO wrapped_video_jobs
                (user_id, period_type, year, month, aspect, style, language, seed, status, progress, message)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'queued', 0, 'Queued for rendering')
            """,
            (user_id, period_type, int(year), int(month) if month is not None else None,
             aspect, style, language, seed_val),
        )
        return WrappedJobModel.get(job_id)

    @staticmethod
    def get(job_id, user_id=None):
        if user_id is not None:
            row = Database.execute_query(
                "SELECT * FROM wrapped_video_jobs WHERE id = %s AND user_id = %s",
                (job_id, user_id), fetch_one=True,
            )
        else:
            row = Database.execute_query(
                "SELECT * FROM wrapped_video_jobs WHERE id = %s",
                (job_id,), fetch_one=True,
            )
        return _serialize_job(row)

    @staticmethod
    def list_for_user(user_id, limit=20):
        rows = Database.execute_query(
            """
            SELECT * FROM wrapped_video_jobs
            WHERE user_id = %s
            ORDER BY id DESC
            LIMIT %s
            """,
            (user_id, int(limit)), fetch_all=True,
        ) or []
        return [_serialize_job(r) for r in rows]

    @staticmethod
    def claim_next():
        row = Database.execute_query(
            """
            SELECT id FROM wrapped_video_jobs
            WHERE status = 'queued'
            ORDER BY id ASC
            LIMIT 1
            """,
            fetch_one=True,
        )
        if not row:
            return None
        token = str(uuid.uuid4())
        Database.execute_query(
            """
            UPDATE wrapped_video_jobs
            SET status = 'running', claim_token = %s, started_at = CURRENT_TIMESTAMP,
                progress = 2, message = 'Compiling your listening story'
            WHERE id = %s AND status = 'queued'
            """,
            (token, row['id']),
        )
        claimed = Database.execute_query(
            "SELECT * FROM wrapped_video_jobs WHERE id = %s AND claim_token = %s",
            (row['id'], token), fetch_one=True,
        )
        return _serialize_job(claimed)

    @staticmethod
    def update_progress(job_id, progress, message=''):
        Database.execute_query(
            """
            UPDATE wrapped_video_jobs
            SET progress = %s, message = %s
            WHERE id = %s AND status = 'running'
            """,
            (max(0, min(99, int(progress))), str(message)[:500], job_id),
        )

    @staticmethod
    def complete(job_id, output_path, duration_sec=None, metadata=None):
        Database.execute_query(
            """
            UPDATE wrapped_video_jobs
            SET status = 'completed', progress = 100, message = 'Ready',
                output_path = %s, duration_sec = %s, metadata_json = %s,
                completed_at = CURRENT_TIMESTAMP
            WHERE id = %s
            """,
            (output_path, duration_sec, json.dumps(metadata) if metadata else None, job_id),
        )

    @staticmethod
    def fail(job_id, error_message):
        Database.execute_query(
            """
            UPDATE wrapped_video_jobs
            SET status = 'failed', error_message = %s, message = 'Render failed',
                completed_at = CURRENT_TIMESTAMP
            WHERE id = %s
            """,
            (str(error_message)[:2000], job_id),
        )

    @staticmethod
    def recover_interrupted():
        Database.execute_query(
            """
            UPDATE wrapped_video_jobs
            SET status = 'failed', error_message = 'Server restarted during render',
                message = 'Interrupted'
            WHERE status = 'running'
            """
        )

    @staticmethod
    def delete(job_id, user_id):
        job = WrappedJobModel.get(job_id, user_id=user_id)
        if not job:
            return False
        path = job.get('output_path')
        if path and os.path.isfile(path):
            try:
                os.remove(path)
            except OSError:
                pass
        Database.execute_query(
            "DELETE FROM wrapped_video_jobs WHERE id = %s AND user_id = %s",
            (job_id, user_id),
        )
        return True
