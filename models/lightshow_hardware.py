"""Data-access layer & validation for physical lighting hardware outputs.

Targets represent LAN lighting receivers (WLED DDP strips, Art-Net DMX512
nodes, sACN E1.31 universes, or local UDP JSON bridges) as well as server-side
Bluetooth LE LED strips (ELK-BLEDOB). LAN targets accept only private/LAN
destinations so the server cannot be used for WAN UDP traffic; BLE targets
validate Bluetooth MAC addresses or macOS CoreBluetooth UUIDs.
"""
import ipaddress
import re

from models.database import Database
from utils.ble_lights import BLE_PROTOCOLS, VALID_COLOR_ORDERS, normalize_ble_address
from utils.companion_bridge import normalize_bridge_id

PROTOCOL_DEFAULT_PORTS = {
    'wled_ddp': 4048,
    'artnet': 6454,
    'sacn': 5568,
    'udp_json': 21324,
    'elk_bledob': 0,
    'happylighting': 0,
}
VALID_PROTOCOLS = tuple(PROTOCOL_DEFAULT_PORTS.keys())
VALID_DMX_MODES = ('rgb', 'rgbw', 'dim_rgb_strobe', 'wash_4zone')
VALID_ZONES = ('all', 'left', 'right', 'wash', 'pixels', 'strobe')

_LAN_HOST_RE = re.compile(r'^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.(?:local|lan|home|internal))?$')


def validate_lan_host(host):
    """Return a clean LAN host/IP string, or raise ValueError if unsafe/invalid."""
    if not isinstance(host, str):
        raise ValueError('Host is required')
    h = host.strip()
    if not h or len(h) > 128:
        raise ValueError('Invalid host')
    try:
        ip = ipaddress.ip_address(h)
        if ip.version == 4:
            # Allow private LAN, loopback, link-local, and sACN multicast (239.255.x.x).
            sacn_mcast = ip in ipaddress.ip_network('239.255.0.0/16')
            if ip.is_private or ip.is_loopback or ip.is_link_local or sacn_mcast:
                return str(ip)
        elif ip.is_private or ip.is_loopback or ip.is_link_local:
            return str(ip)
        raise ValueError('Only private LAN, loopback, or sACN multicast addresses are allowed')
    except ValueError as exc:
        if 'Only private LAN' in str(exc):
            raise
    if _LAN_HOST_RE.match(h):
        return h.lower()
    raise ValueError('Host must be a private LAN IP or .local hostname')


def sanitize_target(data, partial=False, existing_protocol=None):
    """Validate and normalize a hardware target payload."""
    if not isinstance(data, dict):
        raise ValueError('Invalid target payload')
    out = {}

    if not partial or 'name' in data:
        name = str(data.get('name') or '').strip()[:80]
        if not name:
            raise ValueError('Device name is required')
        out['name'] = name

    if not partial or 'protocol' in data:
        proto = str(data.get('protocol') or 'wled_ddp').strip().lower()
        if proto not in VALID_PROTOCOLS:
            raise ValueError(f'Invalid protocol. Choose one of: {", ".join(VALID_PROTOCOLS)}')
        out['protocol'] = proto

    eff_proto = out.get('protocol') or (existing_protocol or 'wled_ddp')
    is_ble = eff_proto in BLE_PROTOCOLS

    if not partial or 'host' in data:
        if is_ble:
            out['host'] = normalize_ble_address(data.get('host'))
        else:
            out['host'] = validate_lan_host(data.get('host'))

    if not partial or 'port' in data:
        if is_ble:
            out['port'] = 0
        else:
            default_port = PROTOCOL_DEFAULT_PORTS.get(eff_proto, 4048)
            raw_port = data.get('port', default_port)
            try:
                port = int(raw_port) if raw_port not in (None, '') else default_port
            except (TypeError, ValueError):
                raise ValueError('Invalid UDP port')
            if port < 1 or port > 65535:
                raise ValueError('Port must be between 1 and 65535')
            out['port'] = port

    if not partial or 'universe' in data:
        try:
            uni = int(data.get('universe', 0) or 0)
        except (TypeError, ValueError):
            raise ValueError('Invalid DMX universe')
        out['universe'] = max(0, min(32767, uni))

    if not partial or 'led_count' in data:
        try:
            leds = int(data.get('led_count', 60) or 60)
        except (TypeError, ValueError):
            raise ValueError('Invalid LED count')
        out['led_count'] = max(1, min(1024, leds))

    if not partial or 'dmx_start' in data:
        try:
            start = int(data.get('dmx_start', 1) or 1)
        except (TypeError, ValueError):
            raise ValueError('Invalid DMX start channel')
        out['dmx_start'] = max(1, min(512, start))

    if not partial or 'dmx_mode' in data:
        mode = str(data.get('dmx_mode') or 'rgb').strip().lower()
        out['dmx_mode'] = mode if mode in VALID_DMX_MODES else 'rgb'

    if not partial or 'color_order' in data:
        order = str(data.get('color_order') or 'rgb').strip().lower()
        out['color_order'] = order if order in VALID_COLOR_ORDERS else 'rgb'

    if not partial or 'bridge_id' in data:
        out['bridge_id'] = normalize_bridge_id(data.get('bridge_id')) if is_ble else ''

    if not partial or 'zone' in data:
        zone = str(data.get('zone') or 'all').strip().lower()
        out['zone'] = zone if zone in VALID_ZONES else 'all'

    if not partial or 'latency_ms' in data:
        default_lat = 70 if is_ble else 40
        try:
            lat = int(round(float(data.get('latency_ms', default_lat) if data.get('latency_ms') not in (None, '') else default_lat)))
        except (TypeError, ValueError):
            raise ValueError('Invalid latency_ms')
        out['latency_ms'] = max(-300, min(500, lat))

    if not partial or 'brightness' in data:
        try:
            br = float(data.get('brightness', 0.85))
        except (TypeError, ValueError):
            raise ValueError('Invalid brightness')
        out['brightness'] = round(max(0.05, min(1.0, br)), 3)

    if not partial or 'enabled' in data:
        out['enabled'] = 1 if data.get('enabled', True) else 0

    return out


def serialize_target(row):
    if not row:
        return None
    return {
        'id': int(row['id']),
        'name': row['name'],
        'protocol': row['protocol'],
        'host': row['host'],
        'port': int(row['port']),
        'universe': int(row.get('universe') or 0),
        'led_count': int(row.get('led_count') or 60),
        'dmx_start': int(row.get('dmx_start') or 1),
        'dmx_mode': row.get('dmx_mode') or 'rgb',
        'color_order': (row.get('color_order') or 'rgb').lower(),
        'bridge_id': (row.get('bridge_id') or '').strip(),
        'zone': row.get('zone') or 'all',
        'latency_ms': int(row.get('latency_ms') or 0),
        'brightness': float(row.get('brightness') if row.get('brightness') is not None else 0.85),
        'enabled': bool(row.get('enabled', 1)),
    }


class LightshowHardwareModel:
    @staticmethod
    def list_targets():
        rows = Database.execute_query(
            "SELECT * FROM lightshow_hardware_targets ORDER BY id ASC",
            fetch_all=True,
        ) or []
        return [serialize_target(r) for r in rows]

    @staticmethod
    def list_enabled_targets():
        rows = Database.execute_query(
            "SELECT * FROM lightshow_hardware_targets WHERE enabled = 1 ORDER BY id ASC",
            fetch_all=True,
        ) or []
        return [serialize_target(r) for r in rows]

    @staticmethod
    def get_target(target_id):
        row = Database.execute_query(
            "SELECT * FROM lightshow_hardware_targets WHERE id = %s",
            (target_id,), fetch_one=True,
        )
        return serialize_target(row)

    @staticmethod
    def create_target(data):
        c = sanitize_target(data, partial=False)
        target_id = Database.execute_query(
            """
            INSERT INTO lightshow_hardware_targets
                (name, protocol, host, port, universe, led_count, dmx_start, dmx_mode, color_order, bridge_id, zone, latency_ms, brightness, enabled)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                c['name'], c['protocol'], c['host'], c['port'], c['universe'],
                c['led_count'], c['dmx_start'], c['dmx_mode'], c['color_order'],
                c['bridge_id'], c['zone'], c['latency_ms'], c['brightness'], c['enabled'],
            ),
        )
        return LightshowHardwareModel.get_target(target_id)

    @staticmethod
    def update_target(target_id, data):
        existing = LightshowHardwareModel.get_target(target_id)
        existing_proto = existing['protocol'] if existing else None
        c = sanitize_target(data, partial=True, existing_protocol=existing_proto)
        if not c:
            return existing
        cols = ', '.join(f"{k} = %s" for k in c.keys())
        params = tuple(c.values()) + (target_id,)
        Database.execute_query(
            f"UPDATE lightshow_hardware_targets SET {cols} WHERE id = %s",
            params,
        )
        return LightshowHardwareModel.get_target(target_id)

    @staticmethod
    def delete_target(target_id):
        Database.execute_query(
            "DELETE FROM lightshow_hardware_targets WHERE id = %s",
            (target_id,),
        )
