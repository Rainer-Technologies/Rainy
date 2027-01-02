import os
import sqlite3
import threading

import mysql.connector
from mysql.connector import errorcode, pooling
from flask import g, has_app_context
from config import Config
from models import sqlite_backend

# Backend-neutral exception groups, for callers that need to catch DB errors
# without knowing whether MySQL or SQLite is underneath.
DB_ERRORS = (mysql.connector.Error, sqlite3.Error)
IntegrityError = (mysql.connector.IntegrityError, sqlite3.IntegrityError)
DatabaseError = (mysql.connector.errors.DatabaseError, sqlite3.DatabaseError)


def is_fk_violation(err):
    """True when a write referenced a row that doesn't exist (MySQL 1452)."""
    if getattr(err, 'errno', None) == 1452:
        return True
    return isinstance(err, sqlite3.IntegrityError) and 'FOREIGN KEY' in str(err)


def is_lock_timeout(err):
    """True when a write gave up waiting for a lock (MySQL 1205 / SQLite busy)."""
    if getattr(err, 'errno', None) == 1205:
        return True
    return isinstance(err, sqlite3.OperationalError) and 'locked' in str(err)


class Database:
    _pool = None
    _pool_lock = threading.Lock()
    _sqlite_ready = False
    _sqlite_ready_path = None

    @staticmethod
    def is_sqlite():
        return Config.DB_BACKEND == 'sqlite'

    @classmethod
    def get_pool(cls):
        if cls._pool is None:
            with cls._pool_lock:
                if cls._pool is None:
                    cls._pool = pooling.MySQLConnectionPool(
                        pool_name="rainy_pool",
                        pool_size=32,
                        host=Config.MYSQL_HOST,
                        port=Config.MYSQL_PORT,
                        user=Config.MYSQL_USER,
                        password=Config.MYSQL_PASSWORD,
                        database=Config.MYSQL_DATABASE
                    )
        return cls._pool

    @classmethod
    def _ensure_sqlite_ready(cls):
        resolved = os.path.abspath(Config.SQLITE_PATH)
        if not cls._sqlite_ready or cls._sqlite_ready_path != resolved:
            sqlite_backend.prepare_database(Config.SQLITE_PATH)
            cls._sqlite_ready = True
            cls._sqlite_ready_path = resolved
        return resolved

    @classmethod
    def get_connection(cls):
        if cls.is_sqlite():
            cls._ensure_sqlite_ready()
            return sqlite_backend.connect(Config.SQLITE_PATH)
        return cls.get_pool().get_connection()

    @classmethod
    def close_all(cls):
        """Close cached thread-local SQLite connections and reset ready state."""
        sqlite_backend.close_all_connections()
        cls._sqlite_ready = False
        cls._sqlite_ready_path = None

    @classmethod
    def _column_exists(cls, cursor, table, column):
        if cls.is_sqlite():
            return sqlite_backend.column_exists(cursor, table, column)
        cursor.execute("""
            SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema = %s AND table_name = %s AND column_name = %s
        """, (Config.MYSQL_DATABASE, table, column))
        result = cursor.fetchone()
        return bool(result and result[0])

    @classmethod
    def _add_column(cls, cursor, table, column, ddl):
        """Migration helper: ADD COLUMN unless it's already there."""
        if cls._column_exists(cursor, table, column):
            return False
        cursor.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")
        return True

    @classmethod
    def _ensure_index(cls, cursor, table, index_name, columns):
        """Migration helper: create a non-unique index unless it already exists."""
        if cls.is_sqlite():
            cursor.execute(
                f"CREATE INDEX IF NOT EXISTS {table}_{index_name} ON {table} ({columns})"
            )
            return True
        cursor.execute("""
            SELECT COUNT(*) FROM information_schema.statistics
            WHERE table_schema = %s AND table_name = %s AND index_name = %s
        """, (Config.MYSQL_DATABASE, table, index_name))
        result = cursor.fetchone()
        if result and result[0]:
            return False
        cursor.execute(f"ALTER TABLE {table} ADD INDEX {index_name} ({columns})")
        return True

    @classmethod
    def _column_type(cls, cursor, table, column):
        """MySQL column_type ('enum(...)' etc.); None on SQLite, whose
        translated schema has no ENUM constraints to migrate."""
        if cls.is_sqlite():
            return None
        cursor.execute("""
            SELECT column_type FROM information_schema.columns
            WHERE table_schema = %s AND table_name = %s AND column_name = %s
        """, (Config.MYSQL_DATABASE, table, column))
        row = cursor.fetchone()
        return row[0] if row else None

    @classmethod
    def _migrate_play_history_song_fk(cls, cursor):
        """Ensure play_history.song_id is nullable with ON DELETE SET NULL.

        Previously song_id was NOT NULL with ON DELETE CASCADE, which wiped
        listening time whenever transient radio songs were cleaned up (24h).
        """
        if cls.is_sqlite():
            cursor.execute("PRAGMA table_info(play_history)")
            info = cursor.fetchall()
            song_col = next((r for r in info if r[1] == 'song_id'), None)
            notnull = bool(song_col and song_col[3])
            cursor.execute("PRAGMA foreign_key_list(play_history)")
            fks = cursor.fetchall()
            song_fk = next((r for r in fks if r[2] == 'songs' and r[3] == 'song_id'), None)
            on_delete = (song_fk[6] if song_fk else '').upper()
            if not notnull and on_delete == 'SET NULL':
                return
            conn = cursor._cur.connection
            if conn.in_transaction:
                conn.commit()
            cursor.execute("PRAGMA foreign_keys = OFF")
            try:
                cursor.execute("DROP TABLE IF EXISTS play_history_old")
                cursor.execute("ALTER TABLE play_history RENAME TO play_history_old")
                cursor.execute("""
                    CREATE TABLE play_history (
                        id INT AUTO_INCREMENT PRIMARY KEY,
                        user_id INT NOT NULL,
                        song_id INT NULL,
                        position INT DEFAULT 0,
                        duration INT DEFAULT 0,
                        played_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        play_id VARCHAR(64) NULL,
                        counted TINYINT(1) NOT NULL DEFAULT 1,
                        client VARCHAR(16) NULL,
                        external_id VARCHAR(64) NULL,
                        song_title VARCHAR(255) NULL,
                        song_artist VARCHAR(255) NULL,
                        song_album VARCHAR(255) NULL,
                        song_genre VARCHAR(100) NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                        FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE SET NULL,
                        INDEX idx_user_played (user_id, played_at),
                        INDEX idx_user_song (user_id, song_id)
                    )
                """)
                cursor.execute("""
                    INSERT INTO play_history
                        (id, user_id, song_id, position, duration, played_at,
                         play_id, counted, client, external_id,
                         song_title, song_artist, song_album, song_genre)
                    SELECT id, user_id, song_id, position, duration, played_at,
                           play_id, counted, client, external_id,
                           song_title, song_artist, song_album, song_genre
                    FROM play_history_old
                """)
                cursor.execute("DROP TABLE play_history_old")
                conn.commit()
            finally:
                cursor.execute("PRAGMA foreign_keys = ON")
            return

        cursor.execute("""
            SELECT IS_NULLABLE FROM information_schema.columns
            WHERE table_schema = %s AND table_name = 'play_history' AND column_name = 'song_id'
        """, (Config.MYSQL_DATABASE,))
        col_row = cursor.fetchone()
        is_nullable = bool(col_row and str(col_row[0]).upper() == 'YES')

        cursor.execute("""
            SELECT kcu.CONSTRAINT_NAME, rc.DELETE_RULE
            FROM information_schema.KEY_COLUMN_USAGE kcu
            JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
              ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
             AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
            WHERE kcu.TABLE_SCHEMA = %s
              AND kcu.TABLE_NAME = 'play_history'
              AND kcu.COLUMN_NAME = 'song_id'
              AND kcu.REFERENCED_TABLE_NAME = 'songs'
        """, (Config.MYSQL_DATABASE,))
        fks = cursor.fetchall() or []
        has_set_null = len(fks) == 1 and str(fks[0][1]).upper() == 'SET NULL'
        if is_nullable and has_set_null:
            return
        for fk_name, _rule in fks:
            cursor.execute(f"ALTER TABLE play_history DROP FOREIGN KEY `{fk_name}`")
        if not is_nullable:
            cursor.execute("ALTER TABLE play_history MODIFY COLUMN song_id INT NULL")
        cursor.execute("""
            ALTER TABLE play_history
            ADD CONSTRAINT fk_play_history_song
            FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE SET NULL
        """)

    @classmethod
    def init_db(cls):
        """Initialize the database and create tables if they don't exist."""
        if cls.is_sqlite():
            sqlite_backend.close_thread_connection()
            print(f"Using SQLite database at {Config.SQLITE_PATH}")
        else:
            cls._create_mysql_database()

        # Now connect to the database and create tables
        conn = cls.get_connection()
        cursor = None
        try:
            cursor = conn.cursor()
            cls._init_schema(cursor)
            conn.commit()
        finally:
            if cursor is not None:
                cursor.close()
            conn.close()

    @classmethod
    def _init_schema(cls, cursor):
        # Users table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(100) NOT NULL UNIQUE,
                email VARCHAR(255) NOT NULL UNIQUE,
                password_hash VARCHAR(255) NOT NULL,
                role VARCHAR(50) NOT NULL DEFAULT 'user',
                preferences TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Migration: Add preferences column if it doesn't exist
        cls._add_column(cursor, 'users', 'preferences', 'TEXT')

        # Migration: full_library permission — grants the user visibility of
        # EVERY song on the system (incl. other accounts' personal imports).
        # Deliberately NOT defaulted for anyone, admins included: the admin
        # must flip it on at account creation (or later via the users panel).
        cls._add_column(cursor, 'users', 'full_library', 'TINYINT(1) NOT NULL DEFAULT 0')

        # Migration: UI language (en/ca/es/pl). NULL = follow the browser's
        # language until the user picks one in Settings.
        cls._add_column(cursor, 'users', 'language', 'VARCHAR(10) NULL')
        
        # Settings table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS settings (
                setting_key VARCHAR(100) PRIMARY KEY,
                setting_value TEXT NOT NULL
            )
        """)
        
        # Songs table - stores scanned music files
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS songs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                file_path VARCHAR(768) NOT NULL UNIQUE,
                title VARCHAR(255) NOT NULL,
                artist VARCHAR(255) DEFAULT 'Unknown Artist',
                album VARCHAR(255) DEFAULT 'Unknown Album',
                duration INT DEFAULT 0,
                track_number INT DEFAULT 0,
                year VARCHAR(20),
                genre VARCHAR(100),
                cover_path VARCHAR(768),
                file_size BIGINT,
                file_modified DATETIME,
                scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_artist (artist),
                INDEX idx_album (album)
            )
        """)
        
        # Migration: Add cover_path column if it doesn't exist
        cls._add_column(cursor, 'songs', 'cover_path', 'VARCHAR(768)')
            
        # Playlists table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS playlists (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                icon VARCHAR(50) DEFAULT 'music-note',
                icon_color VARCHAR(7) DEFAULT '#888888',
                owner_user_id INT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        
        # Migration: Add icon column if it doesn't exist
        cls._add_column(cursor, 'playlists', 'icon', "VARCHAR(50) DEFAULT 'music-note'")
        
        # Migration: Add icon_color column if it doesn't exist
        cls._add_column(cursor, 'playlists', 'icon_color', "VARCHAR(7) DEFAULT '#888888'")
        
        # Migration: Add owner_user_id column if it doesn't exist
        if cls._add_column(cursor, 'playlists', 'owner_user_id', 'INT NULL'):
            # Optional: add foreign key constraint if users table exists
            try:
                cursor.execute("""
                    ALTER TABLE playlists 
                    ADD CONSTRAINT fk_playlists_owner 
                    FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL
                """)
            except DB_ERRORS:
                pass

        # Migration: Add cover_path column (auto-generated playlist cover) if missing
        cls._add_column(cursor, 'playlists', 'cover_path', 'VARCHAR(768) NULL')

        # ── Per-account library isolation ─────────────────────────────
        # A song row stays global (one file on disk = one row). Visibility
        # is granted per user via library_access:
        #   - No row for (user_id, song_id) → the song is NOT in that
        #     user's library.
        #   - Row present → visible. origin records how the user got it:
        #     'scan'   — the shared music folder (sysadmins only),
        #     'import' — the user's own import (personal),
        #     'public' — a song a sysadmin published (songs.published = 1);
        #                every account, including future ones, gets it.
        #     'saved'  — added from a shared playlist (someone else's song,
        #                so it doesn't count as the user's import).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS library_access (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                song_id INT NOT NULL,
                origin ENUM('scan', 'import', 'public', 'saved') NOT NULL DEFAULT 'import',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_user_song (user_id, song_id),
                INDEX idx_user_origin (user_id, origin),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Migration: grant existing users access to the whole current
        # library (pre-isolation songs were shared by definition). Admin-only
        # by policy since Aug 2026 — scans of the shared folder are visible
        # to administrators; regular accounts only get published songs.
        # Only while the table is still empty: re-run on every start it
        # handed sysadmins every user's private imports.
        cursor.execute("SELECT COUNT(*) FROM library_access")
        if not cursor.fetchone()[0]:
            cursor.execute("""
                INSERT IGNORE INTO library_access (user_id, song_id, origin)
                SELECT u.id, s.id, 'scan'
                FROM users u
                CROSS JOIN songs s
                WHERE u.role = 'sysadmin'
            """)

        # Migration: 'published' becomes a song property with its own
        # origin. It used to be implied by 'scan' rows, so publishing never
        # reached accounts created later and a demoted sysadmin kept the
        # whole scanned library.
        origin_type = cls._column_type(cursor, 'library_access', 'origin')
        if origin_type is not None and 'public' not in origin_type:
            cursor.execute(
                "ALTER TABLE library_access MODIFY COLUMN origin "
                "ENUM('scan', 'import', 'public') NOT NULL DEFAULT 'import'")
        # Migration: 'saved' origin for songs added from a shared playlist.
        origin_type = cls._column_type(cursor, 'library_access', 'origin')
        if origin_type is not None and 'saved' not in origin_type:
            cursor.execute(
                "ALTER TABLE library_access MODIFY COLUMN origin "
                "ENUM('scan', 'import', 'public', 'saved') NOT NULL DEFAULT 'import'")
        if cls._add_column(cursor, 'songs', 'published', 'TINYINT(1) NOT NULL DEFAULT 0'):
            # One-time: a song a regular account holds via a 'scan' row was
            # published (or pre-dates isolation) — keep it visible to all.
            cursor.execute("""
                UPDATE songs SET published = 1 WHERE id IN (
                    SELECT la.song_id FROM library_access la
                    JOIN users u ON u.id = la.user_id
                    WHERE la.origin = 'scan' AND u.role <> 'sysadmin')
            """)
            cursor.execute("""
                UPDATE library_access SET origin = 'public'
                WHERE song_id IN (SELECT id FROM songs WHERE published = 1)
            """)

        
        # Playlist Songs table (linking table)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS playlist_entries (
                id INT AUTO_INCREMENT PRIMARY KEY,
                playlist_id INT NOT NULL,
                track_id INT NOT NULL,
                order_num INT NOT NULL DEFAULT 0,
                added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
                FOREIGN KEY (track_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # ── Friendships ──────────────────────────────────────────────
        # Social graph between accounts. One row per (requester, target)
        # direction; status moves pending -> accepted. The reverse
        # direction can hold its own pending row (user B invited A while
        # A's invite to B was still open).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS friendships (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                friend_id INT NOT NULL,
                status ENUM('pending', 'accepted') NOT NULL DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                responded_at TIMESTAMP NULL,
                UNIQUE KEY uq_friendship_dir (user_id, friend_id),
                INDEX idx_friend_status (friend_id, status),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (friend_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)

        # ── Sessions ─────────────────────────────────────────────────
        # Server-side record of every login. The browser cookie carries a
        # random token (only its SHA-256 is stored), so a session can be
        # revoked (logout, password change, "log out everywhere").
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_sessions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                token_hash CHAR(64) NOT NULL UNIQUE,
                user_agent VARCHAR(255) NULL,
                ip VARCHAR(45) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                last_seen TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                expires_at TIMESTAMP NOT NULL,
                revoked_at TIMESTAMP NULL,
                INDEX idx_sessions_user (user_id),
                INDEX idx_sessions_expires (expires_at),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)

        # ── Audit log ────────────────────────────────────────────────
        # Security-relevant events (logins, failures, role/password changes).
        # user_id is not a FK so the trail survives account deletion.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS audit_events (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                event VARCHAR(64) NOT NULL,
                user_id INT NULL,
                target_user_id INT NULL,
                ip VARCHAR(45) NULL,
                detail VARCHAR(500) NULL,
                INDEX idx_audit_created (created_at),
                INDEX idx_audit_user (user_id),
                INDEX idx_audit_event (event, created_at)
            )
        """)

        # ── Playlist sharing ─────────────────────────────────────────
        # A playlist can be shared with friends. role is the collaborator
        # tier: 'admin' (edit songs: add/remove/reorder/rename) or
        # 'viewer' (view only). Member management stays owner-only.
        # status pending -> accepted: the invitee must accept before the
        # playlist appears in their account.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS playlist_shares (
                id INT AUTO_INCREMENT PRIMARY KEY,
                playlist_id INT NOT NULL,
                user_id INT NOT NULL,
                invited_by INT NOT NULL,
                role ENUM('admin', 'viewer') NOT NULL DEFAULT 'admin',
                status ENUM('pending', 'accepted') NOT NULL DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                responded_at TIMESTAMP NULL,
                UNIQUE KEY uq_share_playlist_user (playlist_id, user_id),
                INDEX idx_user_status (user_id, status),
                FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE CASCADE
            )
        """)

        # Migration: 'editor' tier renamed to 'admin'; 'viewer' tier added.
        # Update rows BEFORE altering the ENUM so no value is lost.
        if 'editor' in (cls._column_type(cursor, 'playlist_shares', 'role') or ''):
            cursor.execute(
                "UPDATE playlist_shares SET role = 'admin' WHERE role = 'editor'")
            cursor.execute(
                "ALTER TABLE playlist_shares MODIFY COLUMN role "
                "ENUM('admin', 'viewer') NOT NULL DEFAULT 'admin'")
        
        # Scan history table - tracks scan operations
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS scan_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                scan_type ENUM('quick', 'full') NOT NULL,
                status ENUM('running', 'completed', 'failed') DEFAULT 'running',
                files_found INT DEFAULT 0,
                files_added INT DEFAULT 0,
                files_updated INT DEFAULT 0,
                files_removed INT DEFAULT 0,
                error_message TEXT,
                started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                completed_at TIMESTAMP NULL
            )
        """)
        
        # Song ratings table - stores user likes/dislikes with timestamps
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_ratings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                song_id INT NOT NULL,
                rating ENUM('like', 'dislike') NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY unique_user_song (user_id, song_id),
                INDEX idx_user_rating (user_id, rating),
                INDEX idx_created_at (created_at)
            )
        """)
        
        # Artist metadata table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS artists_metadata (
                id INT AUTO_INCREMENT PRIMARY KEY,
                artist_name VARCHAR(255) NOT NULL UNIQUE,
                description TEXT NULL,
                image_url TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        """)

        # Pregenerated light show data (one JSON blob per song)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_lightshows (
                song_id INT PRIMARY KEY,
                data MEDIUMTEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Cached lyrics per song (synced LRC parsed to JSON + plain fallback)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_lyrics (
                song_id INT PRIMARY KEY,
                found TINYINT(1) NOT NULL DEFAULT 0,
                synced MEDIUMTEXT NULL,
                plain MEDIUMTEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Forced-alignment word timestamps per song (JSON: per-line word start times)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_lyrics_words (
                song_id INT PRIMARY KEY,
                data MEDIUMTEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Migration: alignment algorithm version (rows written before versioning
        # are v1 = the old whole-song aligner, whose timings drift badly) and
        # the language the aligner used.
        for column, ddl in (
            ('version', 'INT NOT NULL DEFAULT 1'),
            ('language', 'VARCHAR(16) NULL'),
        ):
            cls._add_column(cursor, 'song_lyrics_words', column, ddl)

        # Lyrics analysis queue (fetch lyrics + word-timing alignment). Same
        # shape and claim-token scheme as lightshow_jobs.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS lyrics_jobs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                song_id INT NULL,
                scope ENUM('song', 'backfill') NOT NULL DEFAULT 'song',
                status ENUM('queued', 'running', 'completed', 'failed') DEFAULT 'queued',
                force_full TINYINT(1) NOT NULL DEFAULT 0,
                claim_token VARCHAR(36) NULL,
                progress INT DEFAULT 0,
                message VARCHAR(500) NULL,
                song_ids MEDIUMTEXT NULL,
                result MEDIUMTEXT NULL,
                error_message TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP NULL,
                heartbeat_at TIMESTAMP NULL,
                completed_at TIMESTAMP NULL,
                INDEX idx_status (status),
                INDEX idx_claim (claim_token)
            )
        """)

        # Playback history — records every play event per user.
        # song_id is nullable with ON DELETE SET NULL so transient radio
        # downloads (cleaned up after 24h) and deleted songs keep their
        # listening time, streaks, and metadata snapshot in Insights/Wrapped,
        # and preview-only streams can also be tracked via external_id.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS play_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                song_id INT NULL,
                position INT DEFAULT 0,
                duration INT DEFAULT 0,
                played_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE SET NULL,
                INDEX idx_user_played (user_id, played_at),
                INDEX idx_user_song (user_id, song_id)
            )
        """)

        # Migration: idempotent play recording. Clients (web + mobile) tag every
        # listen with a random play_id and may send it several times (start,
        # 30s mark, final tally, offline-queue retries) — the (user_id, play_id)
        # unique key folds those into one row instead of inflating the counts.
        # `counted` separates "started listening" (feeds Recently Played) from
        # a qualifying listen (feeds Most Played / stats); pre-existing rows
        # were all qualifying, hence DEFAULT 1.
        # Snapshot columns preserve title/artist/album/genre after a transient
        # radio song is deleted (and identify preview-only tracks via external_id).
        for column, ddl in (
            ('play_id', 'VARCHAR(64) NULL'),
            ('counted', 'TINYINT(1) NOT NULL DEFAULT 1'),
            ('client', 'VARCHAR(16) NULL'),
            ('external_id', 'VARCHAR(64) NULL'),
            ('song_title', 'VARCHAR(255) NULL'),
            ('song_artist', 'VARCHAR(255) NULL'),
            ('song_album', 'VARCHAR(255) NULL'),
            ('song_genre', 'VARCHAR(100) NULL'),
        ):
            cls._add_column(cursor, 'play_history', column, ddl)
        cls._migrate_play_history_song_fk(cursor)
        if cls.is_sqlite():
            cursor.execute("CREATE UNIQUE INDEX IF NOT EXISTS play_history_uq_user_play "
                           "ON play_history (user_id, play_id)")
        else:
            cursor.execute("""
                SELECT COUNT(*) as cnt FROM information_schema.statistics
                WHERE table_schema = %s AND table_name = 'play_history' AND index_name = 'uq_user_play'
            """, (Config.MYSQL_DATABASE,))
            result = cursor.fetchone()
            if result and result[0] == 0:
                cursor.execute("ALTER TABLE play_history ADD UNIQUE KEY uq_user_play (user_id, play_id)")

        # Playback state — cross-device sync (one row per user)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS playback_state (
                user_id INT PRIMARY KEY,
                song_id INT NULL,
                position DOUBLE DEFAULT 0,
                queue MEDIUMTEXT NULL,
                queue_index INT DEFAULT 0,
                is_playing TINYINT(1) DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE SET NULL
            )
        """)

        # Import jobs — background queue for YouTube/Spotify imports.
        # Each row is one import request; a single background worker drains
        # the queue one job at a time, streaming progress into `progress`/
        # `message` and the final outcome into `result`/`error_message`.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS import_jobs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NULL,
                source ENUM('youtube', 'spotify') NOT NULL,
                kind ENUM('song', 'playlist') NOT NULL,
                url TEXT NOT NULL,
                conflict_mode VARCHAR(16) NULL,
                payload MEDIUMTEXT NULL,
                status ENUM('queued', 'running', 'completed', 'failed', 'cancelled') DEFAULT 'queued',
                progress INT DEFAULT 0,
                message VARCHAR(500) NULL,
                result MEDIUMTEXT NULL,
                error_message TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP NULL,
                completed_at TIMESTAMP NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_status (status),
                INDEX idx_created (created_at)
            )
        """)

        # Migration: how a playlist import resolves a name collision
        # ('add' | 'override' | 'new'). NULL lets the handler use its default.
        cls._add_column(cursor, 'import_jobs', 'conflict_mode', 'VARCHAR(16) NULL')
        # Lets several server processes (gunicorn workers) share the queue.
        cls._add_column(cursor, 'import_jobs', 'claim_token', 'VARCHAR(36) NULL')
        # Optional pre-resolved track list JSON (e.g. from ephemeral Spotify
        # account quick-import) so the worker never needs credentials stored.
        cls._add_column(cursor, 'import_jobs', 'payload', 'MEDIUMTEXT NULL')

        # Song audio features — objective signal analysis from librosa.
        # One row per song, computed locally from the audio file itself so it
        # works for any file regardless of where it came from. These numeric
        # descriptors power content-based similarity and the future AI DJ.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_features (
                song_id INT PRIMARY KEY,
                tempo_bpm FLOAT NULL,
                tempo_confidence FLOAT NULL,
                key_name VARCHAR(20) NULL,
                scale_type VARCHAR(20) NULL,
                key_strength FLOAT NULL,
                danceability FLOAT NULL,
                loudness_db FLOAT NULL,
                energy FLOAT NULL,
                spectral_centroid FLOAT NULL,
                spectral_rolloff FLOAT NULL,
                spectral_complexity FLOAT NULL,
                zero_crossing_rate FLOAT NULL,
                mfccs JSON NULL,
                analyzed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Song audio fingerprinting — dupe detection across sources.
        # sha256 catches byte-identical copies; fingerprint is a chromaprint
        # (fpcalc) raw uint32 stream for matching the same song re-encoded /
        # re-sourced (lyric video vs official, bitrate changes). Computed by
        # utils/dedupe.py on import/upload and by scripts/backfill_fingerprints.py.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_fingerprints (
                song_id INT PRIMARY KEY,
                sha256 CHAR(64) NULL,
                fingerprint TEXT NULL,
                fp_duration DOUBLE NULL,
                computed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Song tags — crowd-sourced genre/mood/style labels from Last.fm and
        # MusicBrainz, keyed on artist + title so they work for any source.
        # weight is 0-100 (Last.fm normalises its own top tag to 100).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_tags (
                id INT AUTO_INCREMENT PRIMARY KEY,
                song_id INT NOT NULL,
                tag_name VARCHAR(100) NOT NULL,
                weight INT DEFAULT 0,
                source ENUM('lastfm', 'musicbrainz') NOT NULL DEFAULT 'lastfm',
                UNIQUE KEY uniq_song_tag_source (song_id, tag_name, source),
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE,
                INDEX idx_tag_name (tag_name)
            )
        """)

        # Artist relations — similarity graph from Last.fm's collaborative
        # data. Cached per artist so we only fetch once per unique artist.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS artist_relations (
                id INT AUTO_INCREMENT PRIMARY KEY,
                artist_name VARCHAR(255) NOT NULL,
                related_artist VARCHAR(255) NOT NULL,
                similarity FLOAT DEFAULT 0,
                source ENUM('lastfm') NOT NULL DEFAULT 'lastfm',
                UNIQUE KEY uniq_artist_pair (artist_name, related_artist),
                INDEX idx_artist_name (artist_name)
            )
        """)

        # Migration: add musicbrainz_id to songs (universal recording ID,
        # the open-standard key that links a track across free databases).
        cls._add_column(cursor, 'songs', 'musicbrainz_id', 'VARCHAR(36) NULL')

        # Migration: track when a song last went through metadata enrichment so
        # the "analyse unanalysed songs" job can skip already-processed tracks.
        cls._add_column(cursor, 'songs', 'enriched_at', 'TIMESTAMP NULL')

        # Migration: when a cover was last looked up for a song that came
        # without one, so that it is looked up once (utils/cover_finder.py).
        cls._add_column(cursor, 'songs', 'cover_checked_at', 'TIMESTAMP NULL')

        # Enrichment jobs — background queue for metadata enrichment
        # (librosa audio analysis + Last.fm tags + MusicBrainz IDs).
        # Mirrors the import_jobs pattern but is kept separate so enrichment
        # progress never clutters the import queue UI.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS enrichment_jobs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                song_id INT NULL,
                scope ENUM('song', 'backfill') NOT NULL DEFAULT 'song',
                status ENUM('queued', 'running', 'completed', 'failed') DEFAULT 'queued',
                progress INT DEFAULT 0,
                message VARCHAR(500) NULL,
                result MEDIUMTEXT NULL,
                error_message TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP NULL,
                completed_at TIMESTAMP NULL,
                INDEX idx_status (status)
            )
        """)

        # Migration: flag a job as a forced full re-analysis (redo audio
        # analysis + external metadata even for already-enriched songs).
        cls._add_column(cursor, 'enrichment_jobs', 'force_full', 'TINYINT(1) NOT NULL DEFAULT 0')
        cls._add_column(cursor, 'enrichment_jobs', 'claim_token', 'VARCHAR(36) NULL')

        # Light show analysis queue (server-side score generation). Same shape
        # as enrichment_jobs plus a claim token so several gunicorn workers
        # can drain it without stepping on each other.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS lightshow_jobs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                song_id INT NULL,
                scope ENUM('song', 'backfill') NOT NULL DEFAULT 'song',
                status ENUM('queued', 'running', 'completed', 'failed') DEFAULT 'queued',
                force_full TINYINT(1) NOT NULL DEFAULT 0,
                claim_token VARCHAR(36) NULL,
                progress INT DEFAULT 0,
                message VARCHAR(500) NULL,
                song_ids MEDIUMTEXT NULL,
                result MEDIUMTEXT NULL,
                error_message TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP NULL,
                heartbeat_at TIMESTAMP NULL,
                completed_at TIMESTAMP NULL,
                INDEX idx_status (status),
                INDEX idx_claim (claim_token)
            )
        """)

        # Migration: columns added to lightshow_jobs after it first shipped.
        for column, ddl in (
            ('claim_token', 'VARCHAR(36) NULL'),
            ('song_ids', 'MEDIUMTEXT NULL'),
            ('heartbeat_at', 'TIMESTAMP NULL'),
        ):
            cls._add_column(cursor, 'lightshow_jobs', column, ddl)

        # Migration: score format version, so analyser upgrades can re-run
        # only on outdated shows (v1 = old in-browser analysis).
        cls._add_column(cursor, 'song_lightshows', 'version', 'INT NOT NULL DEFAULT 1')

        # Rainy Connect — active player device sessions (Spotify-Connect-style).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS connect_sessions (
                device_id VARCHAR(64) PRIMARY KEY,
                user_id INT NOT NULL,
                device_name VARCHAR(128) NOT NULL,
                device_type VARCHAR(32) NOT NULL DEFAULT 'web',
                song_id INT NULL,
                song_title VARCHAR(255) NULL,
                song_artist VARCHAR(255) NULL,
                song_album VARCHAR(255) NULL,
                cover_path VARCHAR(500) NULL,
                position DOUBLE DEFAULT 0,
                duration DOUBLE DEFAULT 0,
                is_playing TINYINT DEFAULT 0,
                volume INT DEFAULT 100,
                is_shuffled TINYINT DEFAULT 0,
                repeat_mode VARCHAR(16) DEFAULT 'off',
                queue MEDIUMTEXT NULL,
                queue_index INT DEFAULT 0,
                last_cmd_id INT NOT NULL DEFAULT 0,
                stream_seen DOUBLE NOT NULL DEFAULT 0,
                last_seen DOUBLE NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_user (user_id),
                INDEX idx_last_seen (last_seen)
            )
        """)

        # Migrate: add queue columns to existing connect_sessions tables.
        if cls._add_column(cursor, 'connect_sessions', 'queue', 'MEDIUMTEXT NULL'):
            cursor.execute("ALTER TABLE connect_sessions ADD COLUMN queue_index INT DEFAULT 0")
        # Migrate: id of the last remote command the device applied (its ack).
        cls._add_column(cursor, 'connect_sessions', 'last_cmd_id', 'INT NOT NULL DEFAULT 0')
        # Migrate: when the device's command stream was last open. Presence
        # that does not depend on the device's own (throttleable) timers.
        cls._add_column(cursor, 'connect_sessions', 'stream_seen', 'DOUBLE NOT NULL DEFAULT 0')
        # Migrate: playing but stalled (loading, buffering), so the position
        # is not advancing and controllers must not extrapolate it.
        cls._add_column(cursor, 'connect_sessions', 'is_buffering', 'TINYINT NOT NULL DEFAULT 0')

        # Queue blobs live in their own table (Sep 2026). Keeping the multi-KB
        # `queue` JSON inside connect_sessions made EVERY heartbeat a
        # multi-page row rewrite; those seconds-long row locks outlived the 50s
        # innodb_lock_wait_timeout, so heartbeats queued behind each other
        # (25 stuck requests), the 32-connection pool drained, and unrelated
        # requests + background workers died with PoolError/500s. Rows are
        # written only when the queue actually changes; the legacy column is
        # kept (always NULL) so a mid-reload old process can't hit 1054.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS connect_session_queues (
                device_id VARCHAR(64) PRIMARY KEY,
                user_id INT NOT NULL,
                qhash CHAR(32) NOT NULL DEFAULT '',
                client_sig VARCHAR(64) NOT NULL DEFAULT '',
                queue MEDIUMTEXT NULL,
                queue_offset INT NOT NULL DEFAULT 0,
                queue_total INT NOT NULL DEFAULT 0,
                updated_at DOUBLE NOT NULL,
                INDEX idx_user (user_id)
            )
        """)
        # Migrate: the stored queue is a window of the device's real queue
        # (offset/total), labelled with the client's own signature so a
        # heartbeat can ask "do you still have the queue I sent?".
        for column, ddl in (
            ('client_sig', "VARCHAR(64) NOT NULL DEFAULT ''"),
            ('queue_offset', 'INT NOT NULL DEFAULT 0'),
            ('queue_total', 'INT NOT NULL DEFAULT 0'),
        ):
            cls._add_column(cursor, 'connect_session_queues', column, ddl)
        cursor.execute("""
            INSERT IGNORE INTO connect_session_queues
                (device_id, user_id, qhash, queue, updated_at)
            SELECT device_id, user_id, MD5(COALESCE(queue, '')), queue, UNIX_TIMESTAMP()
            FROM connect_sessions
            WHERE queue IS NOT NULL AND queue <> ''
        """)
        cursor.execute("UPDATE connect_sessions SET queue = NULL WHERE queue IS NOT NULL")

        # Rainy Connect — remote-control command queue (polled by target device).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS connect_commands (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                device_id VARCHAR(64) NOT NULL,
                command VARCHAR(32) NOT NULL,
                args MEDIUMTEXT NULL,
                claim VARCHAR(32) NULL,
                created_at DOUBLE NOT NULL,
                INDEX idx_device (user_id, device_id)
            )
        """)
        # Migrate: `claim` marks rows a poll has taken (no double delivery),
        # and args outgrew TEXT — a play_queue command carries a whole queue,
        # which past 64 KB was rejected or silently truncated.
        cls._add_column(cursor, 'connect_commands', 'claim', 'VARCHAR(32) NULL')
        if cls._column_type(cursor, 'connect_commands', 'args') == 'text':
            cursor.execute("ALTER TABLE connect_commands MODIFY COLUMN args MEDIUMTEXT NULL")

        # Migration: extend song_tags.source with the local genre classifier.
        # The source enum started as ('lastfm','musicbrainz'); Discogs-EffNet
        # (local, no API key) adds a third origin for genre/style labels.
        source_type = cls._column_type(cursor, 'song_tags', 'source')
        if source_type is not None and 'discogs-effnet' not in source_type:
            cursor.execute(
                "ALTER TABLE song_tags MODIFY COLUMN source "
                "ENUM('lastfm', 'musicbrainz', 'discogs-effnet') "
                "NOT NULL DEFAULT 'lastfm'"
            )

        # Clear placeholder genres: yt-dlp wrote the YouTube category
        # ("People & Blogs", "Education", ...) as the genre of every download.
        # Cheap and idempotent, so it runs on every start.
        from models.song_metadata import SongMetadataModel
        SongMetadataModel.clear_placeholder_genres(cursor)

        # Playlist sync — periodic mirroring of remote Spotify / YouTube playlists.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS playlist_syncs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                playlist_id INT NOT NULL,
                source ENUM('youtube', 'spotify') NOT NULL,
                url TEXT NOT NULL,
                interval_hours INT NOT NULL DEFAULT 24,
                enabled TINYINT(1) NOT NULL DEFAULT 1,
                sync_mode ENUM('add_only', 'mirror') NOT NULL DEFAULT 'mirror',
                last_synced_at DATETIME NULL,
                next_sync_at DATETIME NULL,
                last_status VARCHAR(20) NULL,
                last_message TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
                UNIQUE KEY uniq_playlist (playlist_id),
                INDEX idx_next_sync (enabled, next_sync_at)
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS playlist_sync_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                sync_id INT NOT NULL,
                playlist_id INT NOT NULL,
                ran_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                added_count INT DEFAULT 0,
                removed_count INT DEFAULT 0,
                kept_count INT DEFAULT 0,
                failed_count INT DEFAULT 0,
                total_remote INT DEFAULT 0,
                status VARCHAR(20) NOT NULL DEFAULT 'success',
                message TEXT NULL,
                details_json MEDIUMTEXT NULL,
                FOREIGN KEY (sync_id) REFERENCES playlist_syncs(id) ON DELETE CASCADE,
                FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
                INDEX idx_sync_ran (sync_id, ran_at),
                INDEX idx_playlist_ran (playlist_id, ran_at)
            )
        """)

        # Song radio (YouTube Music discovery, see utils/ytradio.py).
        #   youtube_id         — the song's YouTube Music video, known from the
        #                        import or matched in the background.
        #   youtube_matched_at — when matching last ran (set even on a miss so
        #                        an unmatched song isn't retried in a loop).
        #   transient          — a radio download nobody has kept yet: a real
        #                        song row with NO library_access, so it is in
        #                        nobody's library. Playable through
        #                        radio_access; deleted again unless kept.
        cls._add_column(cursor, 'songs', 'youtube_id', 'VARCHAR(16) NULL')
        cls._add_column(cursor, 'songs', 'youtube_matched_at', 'TIMESTAMP NULL')
        # Version negative matches so matcher fixes retry old misses once,
        # without discarding known video ids or retrying on every request.
        cls._add_column(cursor, 'songs', 'youtube_match_version', 'INT NOT NULL DEFAULT 0')
        cls._add_column(cursor, 'songs', 'transient', 'TINYINT(1) NOT NULL DEFAULT 0')

        # Who may play which transient song (granted when a radio queues it).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS radio_access (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                song_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                last_used_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_radio_user_song (user_id, song_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Radio download queue, one row per YouTube Music track. Same
        # claim-token scheme as lightshow_jobs.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS radio_tracks (
                video_id VARCHAR(16) PRIMARY KEY,
                song_id INT NULL,
                status ENUM('queued', 'running', 'ready', 'failed') NOT NULL DEFAULT 'queued',
                title VARCHAR(255) NULL,
                artist VARCHAR(255) NULL,
                album VARCHAR(255) NULL,
                duration INT DEFAULT 0,
                cover_url VARCHAR(768) NULL,
                claim_token VARCHAR(36) NULL,
                attempts INT NOT NULL DEFAULT 0,
                error_message TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_radio_status (status)
            )
        """)

        # Cached YouTube Music radios (JSON track lists), keyed by seed video.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS yt_radio_cache (
                video_id VARCHAR(16) PRIMARY KEY,
                tracks MEDIUMTEXT NOT NULL,
                fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Installed light show environment packages (see utils/environments.py).
        # The zip itself is kept, so an install survives wherever the server's
        # files do not (a rebuilt container).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS lightshow_environments (
                id VARCHAR(32) PRIMARY KEY,
                name VARCHAR(80) NOT NULL,
                version VARCHAR(48) NOT NULL,
                manifest TEXT NOT NULL,
                enabled TINYINT(1) NOT NULL DEFAULT 1,
                sha256 CHAR(64) NOT NULL,
                size INT NOT NULL DEFAULT 0,
                package LONGBLOB NOT NULL,
                installed_by INT NULL,
                installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Per-song user cue-point & palette overrides (non-destructive: survive
        # analyzer upgrades and re-analyses of song_lightshows).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS song_lightshow_overrides (
                song_id INT PRIMARY KEY,
                overrides MEDIUMTEXT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE CASCADE
            )
        """)

        # Physical lighting outputs (LAN WLED DDP, Art-Net DMX512, sACN E1.31,
        # UDP JSON, and Bluetooth LE ELK-BLEDOB / HappyLighting strips — driven
        # either by the server or via a connected Rainy Companion bridge) with
        # predictive Score lookahead (t + latency_ms).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS lightshow_hardware_targets (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(80) NOT NULL,
                protocol ENUM('wled_ddp', 'artnet', 'sacn', 'udp_json', 'elk_bledob', 'happylighting') NOT NULL DEFAULT 'wled_ddp',
                host VARCHAR(128) NOT NULL,
                port INT NOT NULL DEFAULT 4048,
                universe INT NOT NULL DEFAULT 0,
                led_count INT NOT NULL DEFAULT 60,
                dmx_start INT NOT NULL DEFAULT 1,
                dmx_mode VARCHAR(24) NOT NULL DEFAULT 'rgb',
                color_order VARCHAR(8) NOT NULL DEFAULT 'rgb',
                bridge_id VARCHAR(64) NOT NULL DEFAULT '',
                zone VARCHAR(24) NOT NULL DEFAULT 'all',
                latency_ms INT NOT NULL DEFAULT 40,
                brightness FLOAT NOT NULL DEFAULT 0.85,
                enabled TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        """)
        hw_proto_type = cls._column_type(cursor, 'lightshow_hardware_targets', 'protocol')
        if hw_proto_type is not None and ('elk_bledob' not in hw_proto_type or 'happylighting' not in hw_proto_type):
            cursor.execute(
                "ALTER TABLE lightshow_hardware_targets MODIFY COLUMN protocol "
                "ENUM('wled_ddp', 'artnet', 'sacn', 'udp_json', 'elk_bledob', 'happylighting') NOT NULL DEFAULT 'wled_ddp'"
            )
        cls._add_column(cursor, 'lightshow_hardware_targets', 'color_order', "VARCHAR(8) NOT NULL DEFAULT 'rgb'")
        cls._add_column(cursor, 'lightshow_hardware_targets', 'bridge_id', "VARCHAR(64) NOT NULL DEFAULT ''")

        # Installed UI theme packages (see utils/themes.py), kept the same way.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS ui_themes (
                id VARCHAR(32) PRIMARY KEY,
                name VARCHAR(80) NOT NULL,
                version VARCHAR(48) NOT NULL,
                manifest TEXT NOT NULL,
                enabled TINYINT(1) NOT NULL DEFAULT 1,
                sha256 CHAR(64) NOT NULL,
                size INT NOT NULL DEFAULT 0,
                package LONGBLOB NOT NULL,
                installed_by INT NULL,
                installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Rendered "Rainy Wrapped" Remotion video jobs (see utils/wrapped_worker.py).
        cursor.execute("""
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
        """)

        # ── Friends chat ─────────────────────────────────────────────
        # One row per message between two friends (see models/chat.py).
        # created_at is an epoch DOUBLE and ids only grow, so a client that
        # missed events resumes from the last id it saw. Song, playlist and
        # share are references: they go NULL when the target is deleted and
        # the message then reads as "no longer available".
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS chat_messages (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                sender_id INT NOT NULL,
                recipient_id INT NOT NULL,
                kind VARCHAR(16) NOT NULL DEFAULT 'text',
                body TEXT NULL,
                song_id INT NULL,
                playlist_id INT NULL,
                share_id INT NULL,
                created_at DOUBLE NOT NULL,
                INDEX idx_chat_recipient (recipient_id, id),
                INDEX idx_chat_pair (sender_id, recipient_id, id),
                FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE SET NULL,
                FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE SET NULL,
                FOREIGN KEY (share_id) REFERENCES playlist_shares(id) ON DELETE SET NULL
            )
        """)

        # How far each user has read each friend's messages.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS chat_reads (
                user_id INT NOT NULL,
                friend_id INT NOT NULL,
                last_read_id BIGINT NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, friend_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (friend_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)

        # Presence: touched while a client holds its chat stream open.
        # typing_to/typing_at say who the user is writing to right now.
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_presence (
                user_id INT NOT NULL PRIMARY KEY,
                last_seen DOUBLE NOT NULL DEFAULT 0,
                typing_to INT NULL,
                typing_at DOUBLE NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)

        # Privacy: what friends may see of this account.
        cls._add_column(cursor, 'users', 'share_online', 'TINYINT(1) NOT NULL DEFAULT 1')
        cls._add_column(cursor, 'users', 'share_listening', 'TINYINT(1) NOT NULL DEFAULT 1')

        # Listen together: a host's session, and the friends listening along.
        # The host's playback (song, position, play state) is moved by the
        # Connect beat of the device the session is bound to, so it needs no
        # client of its own. A member is 'invited', 'joined' or 'left'; leaving
        # closes the invitation for good (see models/listen.py).
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS listen_sessions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                host_id INT NOT NULL,
                host_device_id VARCHAR(64) NULL,
                status VARCHAR(8) NOT NULL DEFAULT 'live',
                song_id INT NULL,
                song_title VARCHAR(255) NULL,
                song_artist VARCHAR(255) NULL,
                song_album VARCHAR(255) NULL,
                cover_path VARCHAR(500) NULL,
                is_playing TINYINT(1) NOT NULL DEFAULT 0,
                position DOUBLE NOT NULL DEFAULT 0,
                state_at DOUBLE NOT NULL DEFAULT 0,
                state_seq INT NOT NULL DEFAULT 0,
                host_seen DOUBLE NOT NULL DEFAULT 0,
                version INT NOT NULL DEFAULT 0,
                created_at DOUBLE NOT NULL DEFAULT 0,
                ended_at DOUBLE NULL,
                INDEX idx_listen_host (host_id, status),
                FOREIGN KEY (host_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (song_id) REFERENCES songs(id) ON DELETE SET NULL
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS listen_members (
                session_id INT NOT NULL,
                user_id INT NOT NULL,
                state VARCHAR(8) NOT NULL DEFAULT 'invited',
                invited_at DOUBLE NOT NULL DEFAULT 0,
                updated_at DOUBLE NOT NULL DEFAULT 0,
                PRIMARY KEY (session_id, user_id),
                INDEX idx_listen_member_user (user_id, state),
                FOREIGN KEY (session_id) REFERENCES listen_sessions(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        cls._add_column(cursor, 'chat_messages', 'listen_session_id', 'INT NULL')

        # ── Performance & queue-polling indexes ──────────────────────
        # Idempotent across fresh installs and upgrades (MySQL + SQLite).
        for table, index_name, columns in (
            ('radio_tracks', 'idx_radio_claim', 'claim_token'),
            ('radio_tracks', 'idx_radio_song', 'song_id'),
            ('radio_tracks', 'idx_radio_status_updated', 'status, updated_at'),
            ('lightshow_jobs', 'idx_song_id', 'song_id'),
            ('lightshow_jobs', 'idx_claim', 'claim_token'),
            ('lyrics_jobs', 'idx_song_id', 'song_id'),
            ('lyrics_jobs', 'idx_claim', 'claim_token'),
            ('enrichment_jobs', 'idx_song_id', 'song_id'),
            ('enrichment_jobs', 'idx_claim', 'claim_token'),
            ('import_jobs', 'idx_claim', 'claim_token'),
            ('songs', 'idx_transient', 'transient'),
            ('songs', 'idx_youtube_id', 'youtube_id'),
            ('songs', 'idx_enriched_at', 'enriched_at'),
            ('songs', 'idx_published', 'published'),
            ('song_fingerprints', 'idx_sha256', 'sha256'),
            ('song_fingerprints', 'idx_fp_duration', 'fp_duration'),
            ('song_ratings', 'idx_song_id', 'song_id'),
        ):
            cls._ensure_index(cursor, table, index_name, columns)

        # SQLite does not auto-index FOREIGN KEY columns (MySQL InnoDB does).
        if cls.is_sqlite():
            for table, index_name, columns in (
                ('playlist_entries', 'idx_playlist_id', 'playlist_id'),
                ('playlist_entries', 'idx_track_id', 'track_id'),
                ('radio_access', 'idx_song_id', 'song_id'),
                ('library_access', 'idx_song_id', 'song_id'),
                ('play_history', 'idx_song_id', 'song_id'),
            ):
                cls._ensure_index(cursor, table, index_name, columns)

    @classmethod
    def _create_mysql_database(cls):
        # First connect without database to create it if needed
        conn = None
        cursor = None
        try:
            conn = mysql.connector.connect(
                host=Config.MYSQL_HOST,
                port=Config.MYSQL_PORT,
                user=Config.MYSQL_USER,
                password=Config.MYSQL_PASSWORD
            )
            cursor = conn.cursor()
            cursor.execute(f"CREATE DATABASE IF NOT EXISTS {Config.MYSQL_DATABASE}")
        except mysql.connector.Error as err:
            # Docker Compose creates the application database before this
            # service starts, but its non-root application user cannot create
            # databases. It can still create and migrate tables within the
            # pre-created database, so continue in that case.
            if err.errno == errorcode.ER_DBACCESS_DENIED_ERROR:
                print(f"Database already provisioned; skipping creation: {err}")
            else:
                print(f"Error creating database: {err}")
                raise
        finally:
            if cursor is not None:
                cursor.close()
            if conn is not None:
                conn.close()

    @classmethod
    def execute_query(cls, query, params=None, fetch_one=False, fetch_all=False,
                      return_rowcount=False):
        """Execute a query and return results."""
        conn = None
        cursor = None
        should_close = True
        using_thread_sqlite = False

        if has_app_context():
            if 'db_conn' not in g:
                g.db_conn = cls.get_connection()
            conn = g.db_conn
            should_close = False
        elif cls.is_sqlite():
            cls._ensure_sqlite_ready()
            conn = sqlite_backend.get_thread_connection(Config.SQLITE_PATH)
            should_close = False
            using_thread_sqlite = True
        else:
            conn = cls.get_connection()

        try:
            cursor = conn.cursor(dictionary=True)
            cursor.execute(query, params or ())

            if fetch_one:
                result = cursor.fetchone()
            elif fetch_all:
                result = cursor.fetchall()
            else:
                conn.commit()
                result = cursor.rowcount if return_rowcount else cursor.lastrowid

            return result
        except Exception:
            # A failed write must not leave the connection's transaction
            # half-open — subsequent statements on it would silently no-op.
            try:
                conn.rollback()
            except Exception:  # noqa: BLE001
                if using_thread_sqlite:
                    sqlite_backend.close_thread_connection()
            raise
        finally:
            if cursor is not None:
                cursor.close()
            if should_close:
                conn.close()

    @classmethod
    def close_db(cls, e=None):
        conn = g.pop('db_conn', None)
        if conn is not None:
            conn.close()
