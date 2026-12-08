"""Light show API routes with the DB layer stubbed out (no MySQL needed)."""
import pytest

import app as app_module
from models.lightshow_job import LightshowJobModel
from models.library_access import LibraryAccessModel
from routes import music
from utils import lightshow_worker
from utils.lightshow_analyzer import ANALYZER_VERSION


@pytest.fixture(autouse=True)
def no_workers(monkeypatch):
    # Keep the before_request hooks from spinning up real background workers.
    for flag in ('_import_worker_started', '_enrichment_worker_started',
                 '_sync_worker_started', '_lightshow_worker_started', '_lyrics_worker_started'):
        monkeypatch.setattr(app_module, flag, True)


@pytest.fixture
def store(monkeypatch):
    state = {'scores': {}, 'overrides': {}, 'jobs': {}, 'enqueued': [], 'hw': {}, 'next_hw': 1}

    monkeypatch.setattr(music.SongModel, 'get_song_by_id',
                        staticmethod(lambda sid: {'id': sid} if sid < 900 else None))
    monkeypatch.setattr(LibraryAccessModel, 'has_access',
                        staticmethod(lambda uid, sid: sid < 900))
    monkeypatch.setattr(LightshowJobModel, 'get_score', staticmethod(lambda sid: state['scores'].get(sid)))
    monkeypatch.setattr(LightshowJobModel, 'get_overrides', staticmethod(lambda sid: state['overrides'].get(sid)))
    monkeypatch.setattr(LightshowJobModel, 'save_overrides', staticmethod(
        lambda sid, ov: state['overrides'].__setitem__(sid, ov) if ov else state['overrides'].pop(sid, None)))
    monkeypatch.setattr(LightshowJobModel, 'delete_overrides', staticmethod(
        lambda sid: state['overrides'].pop(sid, None)))
    monkeypatch.setattr(LightshowJobModel, 'song_job_state', staticmethod(lambda sid: state['jobs'].get(sid)))

    def enqueue(sid, force=False):
        state['enqueued'].append((sid, force))
        state['jobs'][sid] = {'id': len(state['enqueued']), 'song_id': sid, 'scope': 'song',
                              'status': 'queued', 'force_full': int(force)}
        return state['jobs'][sid]['id']

    monkeypatch.setattr(LightshowJobModel, 'enqueue_song', staticmethod(enqueue))
    monkeypatch.setattr(LightshowJobModel, 'get', staticmethod(
        lambda jid: next(j for j in state['jobs'].values() if j['id'] == jid)))
    monkeypatch.setattr(lightshow_worker, 'enqueue_song', lambda sid, force=False: enqueue(sid, force))
    monkeypatch.setattr(lightshow_worker, 'notify', lambda: None)
    return state


def test_get_returns_current_score(client, store):
    store['scores'][5] = (ANALYZER_VERSION, {'v': ANALYZER_VERSION, 'tempo': 128})
    res = client.get('/api/music/song/5/lightshow')
    assert res.status_code == 200
    body = res.get_json()
    assert body['success'] and body['lightshow']['tempo'] == 128
    assert store['enqueued'] == []


def test_get_without_score_queues_analysis(client, store):
    res = client.get('/api/music/song/7/lightshow')
    body = res.get_json()
    assert res.status_code == 200
    assert body['success'] is False and body['pending'] is True
    assert store['enqueued'] == [(7, False)]


def test_get_outdated_v1_score_is_reanalysed(client, store):
    store['scores'][8] = (1, {'v': 1, 'bpm': 120})
    body = client.get('/api/music/song/8/lightshow').get_json()
    assert body['pending'] is True
    assert store['enqueued'] == [(8, False)]


def test_get_does_not_loop_on_failed_analysis(client, store):
    store['jobs'][9] = {'id': 1, 'song_id': 9, 'scope': 'song', 'status': 'failed',
                        'force_full': 0, 'error_message': 'bad file'}
    body = client.get('/api/music/song/9/lightshow').get_json()
    assert body['pending'] is False
    assert body['job']['error'] == 'bad file'
    assert store['enqueued'] == []


def test_get_unknown_song_404(client, store):
    assert client.get('/api/music/song/950/lightshow').status_code == 404


def test_analyze_forces_a_job(client, store):
    res = client.post('/api/music/song/3/lightshow/analyze')
    assert res.status_code == 200
    assert res.get_json()['job']['force'] is True
    assert store['enqueued'] == [(3, True)]


def test_status_summarises_without_envelopes(client, store):
    store['scores'][4] = (ANALYZER_VERSION, {
        'v': ANALYZER_VERSION, 'duration': 200, 'tempo': 100, 'profile': {'genre': 'rock'},
        'sections': [{'t0': 0, 't1': 200, 'label': 'verse'}], 'events': [], 'env': {'rms': 'AAAA'},
    })
    body = client.get('/api/music/song/4/lightshow/status').get_json()
    assert body['show']['current'] is True
    assert body['show']['profile']['genre'] == 'rock'
    assert 'env' not in body['show']


def test_routes_require_auth(anon_client, store):
    assert anon_client.get('/api/music/song/5/lightshow').status_code == 401
    assert anon_client.post('/api/music/lightshow/backfill').status_code == 401


def test_refresh_profile_from_tags_patches_in_place(monkeypatch):
    saved = []
    enqueued = []
    score = {'v': ANALYZER_VERSION, 'profile': {'genre': 'pop', 'intensity': 0.7, 'source': 'signal'}}

    monkeypatch.setattr(LightshowJobModel, 'get_score', staticmethod(lambda sid: (ANALYZER_VERSION, score)))
    monkeypatch.setattr(LightshowJobModel, 'save_score', staticmethod(lambda sid, data: saved.append((sid, data))))
    monkeypatch.setattr(lightshow_worker, 'enqueue_song', lambda sid, force=False: enqueued.append((sid, force)))
    monkeypatch.setattr(lightshow_worker.Database, 'execute_query',
                        staticmethod(lambda *a, **kw: {'id': 11, 'genre': 'Techno'}))
    monkeypatch.setattr(lightshow_worker, '_song_tags', lambda song: [('techno', 100)])

    res = lightshow_worker.refresh_profile_from_tags(11)
    assert res == 'patched'
    assert len(saved) == 1
    assert saved[0][1]['profile']['genre'] == 'edm'
    assert saved[0][1]['profile']['source'] == 'tags'
    assert enqueued == []


def test_refresh_profile_from_tags_requeues_when_drop_eligibility_changes(monkeypatch):
    saved = []
    enqueued = []
    score = {'v': ANALYZER_VERSION, 'profile': {'genre': 'pop', 'intensity': 0.5, 'source': 'signal'}}

    monkeypatch.setattr(LightshowJobModel, 'get_score', staticmethod(lambda sid: (ANALYZER_VERSION, score)))
    monkeypatch.setattr(LightshowJobModel, 'save_score', staticmethod(lambda sid, data: saved.append((sid, data))))
    monkeypatch.setattr(lightshow_worker, 'enqueue_song', lambda sid, force=False: enqueued.append((sid, force)))
    monkeypatch.setattr(lightshow_worker.Database, 'execute_query',
                        staticmethod(lambda *a, **kw: {'id': 12, 'genre': 'Ambient'}))
    monkeypatch.setattr(lightshow_worker, '_song_tags', lambda song: [('ambient', 100)])

    res = lightshow_worker.refresh_profile_from_tags(12)
    assert res == 'requeued'
    assert saved == []
    assert enqueued == [(12, True)]


def test_wrapped_find_hook_start_reads_lightshow_data_and_t0(monkeypatch):
    import json as _json
    from utils import wrapped_compiler

    captured = {}

    def fake_query(sql, params=None, fetch_one=False):
        captured['sql'] = sql
        return {
            'data': _json.dumps({
                'sections': [
                    {'t0': 0.0, 't1': 16.0, 'label': 'intro', 'energy': 0.3},
                    {'t0': 42.5, 't1': 72.0, 'label': 'drop', 'energy': 0.95},
                    {'t0': 80.0, 't1': 110.0, 'label': 'verse', 'energy': 0.5},
                ],
            }),
        }

    monkeypatch.setattr(wrapped_compiler.Database, 'execute_query', staticmethod(fake_query))
    assert wrapped_compiler._find_hook_start(5, 180) == 42.5
    assert 'SELECT data FROM song_lightshows' in captured['sql']


# ------------------------------------------------------ Phase 3 (Overrides & Hardware Bridge)

def test_cue_overrides_put_apply_and_reset(client, store):
    raw_score = {
        'v': ANALYZER_VERSION,
        'duration': 60.0,
        'fps': 50,
        'tempo': 120.0,
        'meter': 4,
        'beats': [0.5 * i for i in range(16)],
        'downbeats': [0.0, 2.0, 4.0, 6.0],
        'onsets': {'k': [[0.5, 0.9]], 's': [], 'h': []},
        'env': {'rms': 'AAAA'},
        'sections': [
            {'t0': 0.0, 't1': 20.0, 'label': 'verse', 'energy': 0.5, 'key': 'C', 'mode': 'major'},
            {'t0': 20.0, 't1': 60.0, 'label': 'chorus', 'energy': 0.85, 'key': 'C', 'mode': 'major'},
        ],
        'events': [{'t': 20.0, 'type': 'drop'}, {'t': 40.0, 'type': 'impact'}],
        'profile': {'genre': 'pop', 'intensity': 0.6},
    }
    store['scores'][5] = (ANALYZER_VERSION, raw_score)

    put = client.put('/api/music/song/5/lightshow/overrides', json={
        'overrides': {
            'offset_ms': 100,
            'downbeat_shift': 1,
            'genre': 'edm',
            'palette_mode': 'cover',
            'section_overrides': {'1': {'label': 'drop', 'pin_hue': 280}},
            'muted_events': [40.0],
            'extra_cues': [{'t': 30.5, 'type': 'drop'}],
        },
    })
    assert put.status_code == 200
    assert put.get_json()['overrides']['genre'] == 'edm'

    got = client.get('/api/music/song/5/lightshow').get_json()['lightshow']
    # Raw stored score must remain untouched (non-destructive)
    assert store['scores'][5][1]['profile']['genre'] == 'pop'
    assert store['scores'][5][1]['sections'][1]['label'] == 'chorus'
    # Returned score reflects all overrides cleanly
    assert got['profile']['genre'] == 'edm'
    assert got['paletteMode'] == 'cover'
    assert got['sections'][1]['label'] == 'drop'
    assert got['sections'][1]['pinHue'] == 280.0
    assert abs(got['beats'][0] - 0.1) < 1e-6
    assert abs(got['downbeats'][0] - 0.6) < 1e-6  # shifted +0.1s then +1 beat (+0.5s)
    ev_times = [(e['type'], e['t']) for e in got['events']]
    assert ('drop', 20.1) in ev_times
    assert ('drop', 30.5) in ev_times
    assert all(e['type'] != 'impact' for e in got['events']), 'muted auto event removed'

    # Reset restores original score
    res = client.delete('/api/music/song/5/lightshow/overrides')
    assert res.status_code == 200
    got_after = client.get('/api/music/song/5/lightshow').get_json()['lightshow']
    assert got_after['profile']['genre'] == 'pop'
    assert got_after['sections'][1]['label'] == 'chorus'


def test_hardware_lan_host_validation_blocks_public_ips():
    from models.lightshow_hardware import validate_lan_host

    for ok in ('192.168.1.42', '10.0.0.15', '172.16.5.9', '127.0.0.1', '239.255.0.1', 'wled-desk.local'):
        assert validate_lan_host(ok)
    for bad in ('8.8.8.8', '1.1.1.1', 'example.com', 'evil.org', '', 'http://192.168.1.2'):
        with pytest.raises(ValueError):
            validate_lan_host(bad)


def test_hardware_protocol_encoders_and_predictive_lookahead():
    import base64
    import json as _json
    import struct
    from utils.lightshow_hardware import (
        ScoreSampler, build_artnet_packet, build_ddp_packets,
        build_sacn_packet, build_udp_json_packet, render_dmx_frame, render_led_strip,
    )

    # 1. WLED DDP v1 multi-packet framing (600 LEDs -> 480 + 120)
    rgb = bytes([255, 128, 0] * 600)
    pkts = build_ddp_packets(rgb, seq=3)
    assert len(pkts) == 2
    flags0, seq0, dtype0, dest0, off0, len0 = struct.unpack('!BBBBIH', pkts[0][:10])
    flags1, seq1, _, _, off1, len1 = struct.unpack('!BBBBIH', pkts[1][:10])
    assert flags0 == 0x40 and flags1 == 0x41  # PUSH only on last packet
    assert seq0 == 3 and seq1 == 3 and dtype0 == 0x01 and dest0 == 0x01
    assert off0 == 0 and len0 == 480 * 3
    assert off1 == 480 * 3 and len1 == 120 * 3

    # 2. Art-Net 4 OpOutput packet structure
    art = build_artnet_packet(bytes([255, 100, 50]), universe=2, sequence=7)
    assert art[:8] == b'Art-Net\x00'
    (op,) = struct.unpack('<H', art[8:10])
    ver, seq, phys = struct.unpack('>HBB', art[10:14])
    (uni,) = struct.unpack('<H', art[14:16])
    (length,) = struct.unpack('>H', art[16:18])
    assert op == 0x5000 and ver == 14 and seq == 7 and phys == 0 and uni == 2 and length == 4  # padded even

    # 3. ANSI E1.31 sACN header & DMP payload
    sacn = build_sacn_packet(bytes([10, 20, 30]), universe=3, sequence=9)
    assert sacn[:4] == b'\x00\x10\x00\x00'
    assert sacn[4:16] == b'ASC-E1.17\x00\x00\x00'
    assert struct.unpack('!H', sacn[113:115])[0] == 3  # universe 3
    assert sacn[125:129] == b'\x00\x0a\x14\x1e'  # start code 0 + 3 channels

    # 4. Predictive lookahead catches an upcoming drop 50ms before playback reaches it
    b64 = base64.b64encode(bytes([200] * 100)).decode()
    sampler = ScoreSampler({
        'duration': 20.0, 'fps': 5, 'tempo': 120.0, 'meter': 4,
        'beats': [0.5 * i for i in range(40)],
        'downbeats': [2.0 * i for i in range(10)],
        'onsets': {'k': [[10.0, 1.0]], 's': [], 'h': []},
        'env': {'rms': b64, 'sub': b64, 'pan': base64.b64encode(bytes([255] * 100)).decode()},
        'sections': [
            {'t0': 0.0, 't1': 10.0, 'label': 'build', 'energy': 0.6, 'key': 'C', 'mode': 'minor'},
            {'t0': 10.0, 't1': 20.0, 'label': 'drop', 'energy': 1.0, 'key': 'C', 'mode': 'minor'},
        ],
        'events': [{'t': 10.0, 'type': 'drop'}],
        'profile': {'genre': 'edm', 'intensity': 0.9},
    })
    before = sampler.sample(9.96)
    ahead = sampler.sample(9.96 + 0.05)  # +50 ms Wi-Fi lookahead hits t=10.01 (in drop!)
    assert before['section'] == 'build' and before['flash'] < 0.1
    assert ahead['section'] == 'drop' and ahead['flash'] > 0.8

    # 5. Strip & DMX 4-zone stereo pan renderers + UDP JSON telemetry
    strip = render_led_strip(ahead, 24, zone='all', brightness=1.0)
    assert len(strip) == 24 * 3 and any(b > 0 for b in strip)
    dmx = render_dmx_frame(ahead, {'dmx_start': 1, 'dmx_mode': 'wash_4zone', 'zone': 'all', 'brightness': 1.0})
    assert len(dmx) == 12
    assert sum(dmx[9:12]) >= sum(dmx[0:3]), 'hard-right pan weights right wash >= left wash'
    telemetry = _json.loads(build_udp_json_packet(ahead, {'zone': 'all'}).decode('utf-8'))
    assert telemetry['section'] == 'drop' and len(telemetry['a']) == 3


def test_hardware_routes_crud_and_sysadmin_guard(client, monkeypatch):
    from models.lightshow_hardware import LightshowHardwareModel, sanitize_target
    from utils.lightshow_hardware import get_bridge

    rows = {}
    nxt = [1]

    def _create(d):
        c = sanitize_target(d)
        tid = nxt[0]
        nxt[0] += 1
        row = {'id': tid, **c, 'enabled': bool(c['enabled'])}
        rows[tid] = row
        return row

    monkeypatch.setattr(LightshowHardwareModel, 'list_targets', staticmethod(lambda: list(rows.values())))
    monkeypatch.setattr(LightshowHardwareModel, 'list_enabled_targets', staticmethod(
        lambda: [r for r in rows.values() if r['enabled']]))
    monkeypatch.setattr(LightshowHardwareModel, 'get_target', staticmethod(lambda tid: rows.get(tid)))
    monkeypatch.setattr(LightshowHardwareModel, 'create_target', staticmethod(_create))
    monkeypatch.setattr(LightshowHardwareModel, 'delete_target', staticmethod(lambda tid: rows.pop(tid, None)))
    monkeypatch.setattr(get_bridge(), 'send_test_pulse', lambda target: None)

    from routes import auth as auth_mod

    # Non-sysadmin cannot register hardware outputs
    monkeypatch.setattr(auth_mod, 'is_sysadmin', lambda: False)
    monkeypatch.setattr(music, 'is_sysadmin', lambda: False)
    r_deny = client.post('/api/music/lightshow/hardware/targets', json={
        'name': 'Desk', 'protocol': 'wled_ddp', 'host': '192.168.1.50', 'port': 4048,
    })
    assert r_deny.status_code == 403

    # Sysadmin creates, lists, tests, and deletes target cleanly
    monkeypatch.setattr(auth_mod, 'is_sysadmin', lambda: True)
    monkeypatch.setattr(music, 'is_sysadmin', lambda: True)
    r_bad = client.post('/api/music/lightshow/hardware/targets', json={
        'name': 'Bad', 'protocol': 'wled_ddp', 'host': '8.8.8.8', 'port': 4048,
    })
    assert r_bad.status_code == 400

    r_ok = client.post('/api/music/lightshow/hardware/targets', json={
        'name': 'Desk WLED', 'protocol': 'wled_ddp', 'host': '192.168.1.50', 'port': 4048, 'led_count': 90, 'latency_ms': 45,
    })
    assert r_ok.status_code == 201
    tid = r_ok.get_json()['target']['id']

    r_list = client.get('/api/music/lightshow/hardware/targets').get_json()
    assert r_list['enabled_count'] == 1 and len(r_list['targets']) == 1

    assert client.post(f'/api/music/lightshow/hardware/targets/{tid}/test').status_code == 200
    assert client.delete(f'/api/music/lightshow/hardware/targets/{tid}').status_code == 200
    assert client.get('/api/music/lightshow/hardware/targets').get_json()['enabled_count'] == 0


def test_elk_bledob_protocol_packets_and_validation():
    from datetime import datetime
    from models.lightshow_hardware import sanitize_target
    from utils.elk_bledob import (
        SERVICE_UUID,
        build_brightness_packet,
        build_effect_packet,
        build_effect_speed_packet,
        build_power_packet,
        build_rgb_packet,
        build_time_sync_packet,
        is_supported_advertisement,
        normalize_ble_address,
    )
    from utils.lightshow_hardware import render_solid_rgb

    # Exact byte-for-byte parity with 8none1/elk-bledob captures
    assert build_power_packet(True).hex() == '7e0704ff00010201ef'
    assert build_power_packet(False).hex() == '7e07040000000201ef'
    assert build_rgb_packet(255, 0, 0).hex() == '7e070503ff000010ef'
    assert build_rgb_packet(0, 255, 0).hex() == '7e07050300ff0010ef'
    assert build_rgb_packet(0, 0, 255).hex() == '7e0705030000ff10ef'
    assert build_rgb_packet(0xAA, 0xBB, 0xCC, order='grb').hex() == '7e070503bbaacc10ef'
    assert build_rgb_packet(0xAA, 0xBB, 0xCC, order='bgr').hex() == '7e070503ccbbaa10ef'
    assert build_brightness_packet(1).hex() == '7e04010101ff0201ef'
    assert build_brightness_packet(50).hex() == '7e04013201ff0201ef'
    assert build_brightness_packet(100).hex() == '7e04016401ff0201ef'
    assert build_time_sync_packet(datetime(2026, 5, 23, 15, 32, 12)).hex() == '7e06830f200c0600ef'
    assert build_effect_packet('red blue cross fade').hex() == '7e07039303ffff00ef'
    assert build_effect_packet(0x98).hex() == '7e07039803ffff00ef'
    assert build_effect_speed_packet(100).hex() == '7e070264ffffff00ef'

    # BLE address normalization (MAC and macOS CoreBluetooth UUID)
    assert normalize_ble_address('be-32-1a-2b-3c-4d') == 'BE:32:1A:2B:3C:4D'
    assert normalize_ble_address('12345678-1234-5678-9abc-def012345678') == '12345678-1234-5678-9ABC-DEF012345678'
    with pytest.raises(ValueError):
        normalize_ble_address('192.168.1.50')

    # Advertisement detection
    assert is_supported_advertisement('ELK-BLEDOB')
    assert is_supported_advertisement('elk-bledob-a1b2')
    assert is_supported_advertisement('Magic Strip', [SERVICE_UUID])
    assert not is_supported_advertisement('AirPods Pro', [])

    # Target sanitization for elk_bledob
    clean = sanitize_target({
        'name': 'Desk BLE Strip',
        'protocol': 'elk_bledob',
        'host': 'be-32-aa-bb-cc-dd',
        'color_order': 'GRB',
    })
    assert clean['protocol'] == 'elk_bledob'
    assert clean['host'] == 'BE:32:AA:BB:CC:DD'
    assert clean['port'] == 0
    assert clean['color_order'] == 'grb'
    assert clean['latency_ms'] == 70

    with pytest.raises(ValueError):
        sanitize_target({'name': 'Bad BLE', 'protocol': 'elk_bledob', 'host': '192.168.1.10'})

    # Partial update preserves BLE protocol validation
    partial = sanitize_target({'host': 'be:32:00:11:22:33'}, partial=True, existing_protocol='elk_bledob')
    assert partial['host'] == 'BE:32:00:11:22:33'

    # Solid RGB renderer zones & blackout: all/wash/left/right stay anchored to primary `a`
    # instead of swinging into opposite-hue `b` (e.g. blue when on-screen stage is red).
    state = {
        'a': (255, 0, 0), 'b': (0, 0, 255), 'c': (255, 80, 0), 'w': (255, 255, 255),
        'kick': 0.9, 'snare': 0.1, 'rms': 0.8, 'flash': 0.0, 'beat': 1.0, 'pan': 1.0, 'dim': 1.0,
    }
    all_rgb = render_solid_rgb(state, zone='all', brightness=1.0)
    wash_rgb = render_solid_rgb(state, zone='wash', brightness=1.0)
    left_rgb = render_solid_rgb(state, zone='left', brightness=1.0)
    right_rgb = render_solid_rgb(state, zone='right', brightness=1.0)
    for rgb in (all_rgb, wash_rgb, left_rgb, right_rgb):
        assert rgb[0] > 100 and rgb[0] > rgb[2] * 3, f'expected red-dominant primary colour, got {rgb}'
    assert sum(right_rgb) > sum(left_rgb), 'hard-right pan weights right BLE strip brighter than left'
    assert render_solid_rgb({**state, 'dim': 0.0}, zone='all', brightness=1.0) == (0, 0, 0)
    strobe_rgb = render_solid_rgb({**state, 'flash': 1.0}, zone='strobe', brightness=1.0)
    assert strobe_rgb == (255, 255, 255)


def test_elk_bledob_routes_and_bridge_dispatch(client, monkeypatch):
    from models.lightshow_hardware import LightshowHardwareModel, sanitize_target
    from utils import elk_bledob
    from utils.lightshow_hardware import get_bridge
    from routes import auth as auth_mod

    rows = {}
    nxt = [1]

    def _create(d):
        c = sanitize_target(d)
        tid = nxt[0]
        nxt[0] += 1
        row = {'id': tid, **c, 'enabled': bool(c['enabled'])}
        rows[tid] = row
        return row

    monkeypatch.setattr(LightshowHardwareModel, 'list_targets', staticmethod(lambda: list(rows.values())))
    monkeypatch.setattr(LightshowHardwareModel, 'list_enabled_targets', staticmethod(
        lambda: [r for r in rows.values() if r['enabled']]))
    monkeypatch.setattr(LightshowHardwareModel, 'get_target', staticmethod(lambda tid: rows.get(tid)))
    monkeypatch.setattr(LightshowHardwareModel, 'create_target', staticmethod(_create))
    monkeypatch.setattr(LightshowHardwareModel, 'delete_target', staticmethod(lambda tid: rows.pop(tid, None)))

    # Non-sysadmin cannot scan BLE
    monkeypatch.setattr(auth_mod, 'is_sysadmin', lambda: False)
    monkeypatch.setattr(music, 'is_sysadmin', lambda: False)
    assert client.post('/api/music/lightshow/hardware/ble/scan', json={}).status_code == 403
    r_non_admin = client.get('/api/music/lightshow/hardware/targets').get_json()
    assert 'ble_status' not in r_non_admin

    # Sysadmin BLE scan success & error paths
    monkeypatch.setattr(auth_mod, 'is_sysadmin', lambda: True)
    monkeypatch.setattr(music, 'is_sysadmin', lambda: True)
    monkeypatch.setattr(
        get_bridge(), 'scan_ble_devices',
        lambda timeout=5.0, include_all=False, protocol='', bridge_id='': [
            {'address': 'BE:32:11:22:33:44', 'name': 'ELK-BLEDOB', 'rssi': -58, 'supported': True}
        ],
    )
    r_scan = client.post('/api/music/lightshow/hardware/ble/scan', json={'timeout': 4})
    assert r_scan.status_code == 200
    assert r_scan.get_json()['devices'][0]['address'] == 'BE:32:11:22:33:44'

    # Create ELK-BLEDOB target via API
    r_create = client.post('/api/music/lightshow/hardware/targets', json={
        'name': 'Bed LED Strip',
        'protocol': 'elk_bledob',
        'host': 'be:32:11:22:33:44',
        'color_order': 'grb',
        'zone': 'wash',
        'latency_ms': 75,
        'brightness': 0.9,
    })
    assert r_create.status_code == 201
    target = r_create.get_json()['target']
    assert target['host'] == 'BE:32:11:22:33:44' and target['port'] == 0 and target['color_order'] == 'grb'

    # Bridge dispatch emits to BLE transport (not UDP socket) and blackouts power off
    sent_rgb = []
    sent_blackout = []
    transport = elk_bledob.get_elk_bledob_transport()
    monkeypatch.setattr(
        transport, 'submit_rgb',
        lambda addr, r, g, b, color_order='rgb', brightness_pct=100, protocol='elk_bledob': sent_rgb.append(
            (addr, r, g, b, color_order, brightness_pct)
        ),
    )
    monkeypatch.setattr(
        transport, 'submit_blackout',
        lambda addr, power_off=True, color_order='rgb', protocol='elk_bledob': sent_blackout.append(
            (addr, power_off, color_order)
        ),
    )
    monkeypatch.setattr(transport, 'sync_active_addresses', lambda addrs: None)

    sample_state = {
        'a': (255, 100, 0), 'b': (255, 100, 0), 'c': (255, 100, 0), 'w': (255, 255, 255),
        'kick': 0.8, 'snare': 0.0, 'rms': 0.8, 'flash': 0.0, 'beat': 0.0, 'pan': 0.5, 'dim': 1.0,
    }
    get_bridge()._emit_to_target(target, sample_state, seq=1)
    assert len(sent_rgb) == 1 and sent_rgb[0][0] == 'BE:32:11:22:33:44' and sent_rgb[0][4] == 'grb' and sent_rgb[0][5] == 90
    get_bridge()._send_blackout([target])
    assert sent_blackout == [('BE:32:11:22:33:44', True, 'grb')]

    # Failed BLE test surfaces 502 with actionable JSON error
    monkeypatch.setattr(transport, 'run_test_sweep', lambda *a, **kw: (_ for _ in ()).throw(RuntimeError('Device not found')))
    r_test = client.post(f"/api/music/lightshow/hardware/targets/{target['id']}/test")
    assert r_test.status_code == 502
    assert 'Device not found' in r_test.get_json()['error']

    # Sysadmin listing includes ble_available and ble_status
    r_list = client.get('/api/music/lightshow/hardware/targets').get_json()
    assert 'ble_available' in r_list and isinstance(r_list['ble_status'], dict)


def test_elk_bledob_async_session_sequence(monkeypatch):
    import asyncio
    from utils import elk_bledob

    writes = []

    class _FakeChar:
        properties = ['write-without-response']

    class _FakeServices:
        def get_characteristic(self, uuid):
            return _FakeChar() if uuid == elk_bledob.WRITE_CHAR_UUID else None

    class _FakeBleakClient:
        def __init__(self, target, disconnected_callback=None, timeout=8.0):
            self.target = target
            self.disconnected_callback = disconnected_callback
            self.is_connected = False
            self.services = _FakeServices()

        async def connect(self):
            self.is_connected = True

        async def disconnect(self):
            self.is_connected = False

        async def write_gatt_char(self, char, data, response=False):
            writes.append((bytes(data).hex(), response))

    monkeypatch.setattr(elk_bledob._ble_lights, 'BLEAK_AVAILABLE', True)
    monkeypatch.setattr(elk_bledob._ble_lights, 'BleakClient', _FakeBleakClient)
    monkeypatch.setattr(elk_bledob._ble_lights, 'MIN_FRAME_INTERVAL_S', 0.0)
    monkeypatch.setattr(elk_bledob._ble_lights, 'HANDSHAKE_DELAY_S', 0.0)
    monkeypatch.setattr(elk_bledob._ble_lights, 'BLACKOUT_DELAY_S', 0.0)

    # Linux D-Bus missing socket gives actionable message instead of raw Errno 2
    monkeypatch.setattr(elk_bledob._ble_lights.sys, 'platform', 'linux')
    dbus_msg = elk_bledob._friendly_ble_error(FileNotFoundError(2, 'No such file or directory'))
    assert '/var/run/dbus' in dbus_msg

    async def _run():
        transport = elk_bledob.ElkBledobTransport()
        transport._loop = asyncio.get_running_loop()
        sess = transport._get_session('be:32:aa:bb:cc:dd')
        sess.ensure_worker(transport._loop)

        sess.enqueue_rgb(255, 0, 0, color_order='rgb', brightness_pct=85)
        await asyncio.sleep(0.1)
        # Delta < 3 with same brightness should be deduplicated (no extra write)
        before_dup = len(writes)
        sess.enqueue_rgb(254, 1, 0, color_order='rgb', brightness_pct=85)
        await asyncio.sleep(0.05)
        assert len(writes) == before_dup

        # Changing brightness cap pushes updated hardware brightness packet
        sess.enqueue_rgb(254, 1, 0, color_order='rgb', brightness_pct=100)
        await asyncio.sleep(0.05)

        # Blackout sends RGB(0,0,0) + power off
        sess.enqueue_blackout(power_off=True, color_order='rgb')
        await asyncio.sleep(0.1)
        await sess.close(power_off=False)

    asyncio.run(_run())

    hex_cmds = [w[0] for w in writes]
    assert all(resp is False for _, resp in writes), 'must use Write Without Response'
    assert hex_cmds[0].startswith('7e0683') and hex_cmds[0].endswith('ef')  # time sync
    assert hex_cmds[1] == '7e0704ff00010201ef'  # power on
    assert hex_cmds[2] == '7e070503ff000010ef'  # red RGB (enters static color mode first)
    assert hex_cmds[3] == '7e04015501ff0201ef'  # hardware brightness 85% (0x55) after RGB
    assert hex_cmds[5] == '7e04016401ff0201ef'  # hardware brightness updated to 100% (0x64)
    assert hex_cmds[-2] == '7e07050300000010ef'  # blackout RGB(0,0,0)
    assert hex_cmds[-1] == '7e07040000000201ef'  # power off


def test_happylighting_protocol_and_async_session(monkeypatch):
    import asyncio
    from models.lightshow_hardware import sanitize_target
    from utils import ble_lights

    # Exact byte parity with MikeCoder96/HappyLighting-py
    assert ble_lights.build_happylighting_power_packet(True).hex() == 'cc2333'
    assert ble_lights.build_happylighting_power_packet(False).hex() == 'cc2433'
    assert ble_lights.build_happylighting_rgb_packet(255, 16, 128).hex() == '56ff108000f0aa'
    assert ble_lights.build_happylighting_rgb_packet(255, 16, 128, order='grb').hex() == '5610ff8000f0aa'
    assert ble_lights.build_happylighting_mode_packet(37, 5).hex() == 'bb250544'
    assert not ble_lights.protocol_uses_hw_brightness('happylighting')

    # Advertisement detection for QHM / Triones / 0xffd5
    assert ble_lights.detect_ble_protocol('QHM-8A12') == ('happylighting', True)
    assert ble_lights.detect_ble_protocol('Triones-AB12') == ('happylighting', True)
    assert ble_lights.detect_ble_protocol('Strip', [ble_lights.HAPPY_SERVICE_UUIDS[0]]) == ('happylighting', True)

    # Sanitization accepts happylighting + companion bridge_id
    clean = sanitize_target({
        'name': 'Desk QHM',
        'protocol': 'happylighting',
        'host': '12345678-1234-5678-9abc-def012345678',
        'bridge_id': 'macbook-a1b2c3d4',
        'color_order': 'bgr',
        'brightness': 0.5,
    })
    assert clean['protocol'] == 'happylighting'
    assert clean['port'] == 0
    assert clean['bridge_id'] == 'macbook-a1b2c3d4'
    assert clean['color_order'] == 'bgr'
    assert clean['latency_ms'] == 70

    # Async session resolves vendor char fallback (HappyLighting-py style) & writes cc2333 -> 56... -> cc2433
    writes = []

    class _FakeChar:
        uuid = '0000ffd9-0000-1000-8000-00805f9b34fb'
        properties = ['write-without-response', 'write']

    class _FakeServices:
        def get_characteristic(self, uuid):
            return _FakeChar() if uuid == _FakeChar.uuid else None

        def __iter__(self):
            return iter(())

    class _FakeClient:
        def __init__(self, target, disconnected_callback=None, timeout=8.0):
            self.is_connected = False
            self.services = _FakeServices()

        async def connect(self):
            self.is_connected = True

        async def disconnect(self):
            self.is_connected = False

        async def write_gatt_char(self, char, data, response=False):
            writes.append((bytes(data).hex(), response))

    monkeypatch.setattr(ble_lights, 'BLEAK_AVAILABLE', True)
    monkeypatch.setattr(ble_lights, 'BleakClient', _FakeClient)
    monkeypatch.setattr(ble_lights, 'MIN_FRAME_INTERVAL_S', 0.0)
    monkeypatch.setattr(ble_lights, 'HANDSHAKE_DELAY_S', 0.0)
    monkeypatch.setattr(ble_lights, 'BLACKOUT_DELAY_S', 0.0)

    async def _run():
        transport = ble_lights.BleLightTransport()
        transport._loop = asyncio.get_running_loop()
        sess = transport._get_session('AA:BB:CC:DD:EE:FF', protocol='happylighting')
        sess.ensure_worker(transport._loop)
        sess.enqueue_rgb(200, 40, 10, color_order='rgb', protocol='happylighting')
        await asyncio.sleep(0.08)
        sess.enqueue_blackout(power_off=True, color_order='rgb', protocol='happylighting')
        await asyncio.sleep(0.08)
        await sess.close(power_off=False)

    asyncio.run(_run())
    cmds = [w[0] for w in writes]
    assert cmds == ['cc2333', '56c8280a00f0aa', '5600000000f0aa', 'cc2433']


def test_companion_bridge_hub_and_routes(client, monkeypatch):
    import threading
    from models.lightshow_hardware import LightshowHardwareModel, sanitize_target
    from routes import auth as auth_mod
    from utils.companion_bridge import get_companion_bridge_hub
    from utils.lightshow_hardware import get_bridge

    monkeypatch.setattr(auth_mod, 'is_sysadmin', lambda: True)
    monkeypatch.setattr(music, 'is_sysadmin', lambda: True)

    hub = get_companion_bridge_hub()
    conn = hub.open_connection('mac-test-1', name='Ferran Mac', os_name='darwin')
    try:
        # Companion reports discovered HappyLighting strip
        r_rep = client.post('/api/music/lightshow/hardware/bridge/report', json={
            'bridge_id': 'mac-test-1',
            'name': 'Ferran Mac',
            'os': 'darwin',
            'ble_ready': True,
            'devices': [{
                'address': '11111111-2222-3333-4444-555555555555',
                'name': 'QHM-9911',
                'rssi': -54,
                'supported': True,
                'suggested_protocol': 'happylighting',
            }],
        })
        assert r_rep.status_code == 200

        monkeypatch.setattr(LightshowHardwareModel, 'list_targets', staticmethod(lambda: []))
        r_list = client.get('/api/music/lightshow/hardware/targets').get_json()
        assert len(r_list['bridges']) == 1
        assert r_list['bridges'][0]['bridge_id'] == 'mac-test-1'
        assert r_list['bridges'][0]['devices'][0]['suggested_protocol'] == 'happylighting'

        # Remote scan RPC through companion bridge
        def _answer_scan():
            for _ in range(40):
                with conn.cond:
                    if conn.pending_events:
                        ev_name, ev_data = conn.pending_events.popleft()
                        assert ev_name == 'scan'
                        hub.handle_report({
                            'bridge_id': 'mac-test-1',
                            'req_id': ev_data['req_id'],
                            'devices': [{
                                'address': '11111111-2222-3333-4444-555555555555',
                                'name': 'QHM-9911',
                                'rssi': -50,
                                'supported': True,
                                'suggested_protocol': 'happylighting',
                            }],
                        })
                        return
                import time
                time.sleep(0.02)

        t = threading.Thread(target=_answer_scan, daemon=True)
        t.start()
        r_scan = client.post('/api/music/lightshow/hardware/ble/scan', json={
            'bridge_id': 'mac-test-1', 'protocol': 'happylighting', 'timeout': 2,
        })
        t.join(timeout=2)
        assert r_scan.status_code == 200
        assert r_scan.get_json()['devices'][0]['name'] == 'QHM-9911'

        # HardwareBridgeManager routes remote HappyLighting target to companion hub (scaling brightness into RGB)
        target = sanitize_target({
            'name': 'Desk QHM',
            'protocol': 'happylighting',
            'host': '11111111-2222-3333-4444-555555555555',
            'bridge_id': 'mac-test-1',
            'brightness': 0.5,
        })
        sample_state = {
            'a': (255, 0, 0), 'b': (255, 0, 0), 'c': (255, 0, 0), 'w': (255, 255, 255),
            'kick': 1.0, 'snare': 0.0, 'rms': 1.0, 'flash': 0.0, 'beat': 0.0, 'pan': 0.5, 'dim': 1.0,
        }
        get_bridge()._emit_to_target(target, sample_state, seq=1)
        assert '11111111-2222-3333-4444-555555555555' in conn.pending_rgb
        frame = conn.pending_rgb['11111111-2222-3333-4444-555555555555']
        assert frame['p'] == 'happylighting' and 100 <= frame['r'] <= 150  # 50% brightness scaled into RGB
        get_bridge()._send_blackout([target])
        assert any(ev[0] == 'blackout' for ev in conn.pending_events)
    finally:
        hub.close_connection(conn)


def test_hardware_bridge_mirrors_screen_palette_and_hue_shift():
    from utils.lightshow_hardware import HardwareBridgeManager, ScoreSampler

    score = {
        'duration': 30.0,
        'fps': 50.0,
        'tempo': 120.0,
        'meter': 4,
        'beats': [i * 0.5 for i in range(60)],
        'downbeats': [i * 2.0 for i in range(15)],
        'sections': [
            {'t0': 0.0, 't1': 10.0, 'label': 'verse', 'key': 'C', 'mode': 'major'},
            {'t0': 10.0, 't1': 30.0, 'label': 'drop', 'key': 'A', 'mode': 'minor'},
        ],
        'profile': {'genre': 'edm', 'intensity': 0.9},
    }
    sampler = ScoreSampler(score)

    # hue_shift shifts sampled palette consistently with Conductor Visual DNA
    s0 = sampler.sample(2.0, hue_shift=0.0)
    s90 = sampler.sample(2.0, hue_shift=90.0)
    assert s0['sectionIdx'] == 0
    assert s0['a'] != s90['a']
    assert sampler.sample(12.0)['sectionIdx'] == 1

    # sync_state captures exact screen palette, sectionIdx, and hueShift
    mgr = HardwareBridgeManager()
    mgr._targets = [{'id': 1, 'protocol': 'udp_json', 'host': '127.0.0.1', 'port': 21324, 'enabled': True}]
    mgr._targets_loaded_at = 1e18
    mgr._send_blackout = lambda _targets: None
    ok = mgr.sync_state({
        'songId': 42,
        'playing': False,
        't': 2.0,
        'hueShift': 37.5,
        'sectionIdx': 0,
        'palette': {
            'a': [240, 20, 30],
            'b': [20, 120, 240],
            'c': [250, 90, 40],
            'w': [255, 250, 250],
            'deep': [30, 5, 8],
        },
    })
    assert ok is True
    assert mgr._hue_shift == 37.5
    assert mgr._screen_section_idx == 0
    assert mgr._screen_palette['a'] == (240.0, 20.0, 30.0)
