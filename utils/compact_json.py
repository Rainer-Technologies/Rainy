"""Smaller, skippable JSON answers.

Libraries, playlists and album lists are large JSON documents that rarely
change between two visits. Each one gets a tag of its content, so a client
that sends it back hears "unchanged" (304) instead of the whole list, and what
does get sent is compressed when the client can read it.
"""
import gzip
import hashlib

from flask import request

# Compressing less than this costs more than it saves.
_MIN_BYTES = 1024


def compact_json(response):
    """``after_request`` hook: tag and compress plain JSON answers.

    Streams (audio, server-sent events) and files are left alone: they are
    not JSON, or are passed through without being held in memory.
    """
    if (response.mimetype != 'application/json'
            or response.direct_passthrough
            or response.is_streamed
            or 'Content-Encoding' in response.headers):
        return response

    if request.method == 'GET' and response.status_code == 200:
        body = response.get_data()
        if len(body) >= _MIN_BYTES and not response.get_etag()[0]:
            # Weak: the compressed and the plain body share it.
            # Ask every time; only skip the download.
            response.headers.setdefault('Cache-Control', 'no-cache')
            response.set_etag(hashlib.sha1(body).hexdigest()[:20], weak=True)
            response.make_conditional(request)
        if response.status_code == 304:
            return response

    if response.status_code < 200 or response.status_code in (204, 304):
        return response
    if response.status_code == 206:
        return response
    response.vary.add('Accept-Encoding')
    if request.accept_encodings.quality('gzip') <= 0:
        return response
    body = response.get_data()
    if len(body) < _MIN_BYTES:
        return response
    # mtime=0: the same answer is always the same bytes.
    response.set_data(gzip.compress(body, compresslevel=5, mtime=0))
    response.headers['Content-Encoding'] = 'gzip'
    return response
