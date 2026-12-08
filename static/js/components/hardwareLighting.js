/**
 * Physical Lighting Bridge manager for Settings → Light Show (sysadmin only).
 *
 * Lets administrators configure LAN WLED DDP strips, Art-Net DMX512 fixtures,
 * sACN E1.31 universes, UDP JSON receivers, and Bluetooth LE RGB strips
 * (ELK-BLEDOB & HappyLighting/QHM) — driven either directly from the Rainy
 * server or via a connected Rainy Companion desktop bridge (macOS/Linux/Windows).
 */
import { a, Component, h, on, useRef } from './index.js';
import { useLightshowService } from '../services/lightshow.js';
import { t } from '../i18n/index.js';

const PROTOCOLS = [
    ['wled_ddp', 'WLED DDP (UDP 4048)', 4048],
    ['artnet', 'Art-Net DMX512 (UDP 6454)', 6454],
    ['sacn', 'sACN / E1.31 (UDP 5568)', 5568],
    ['udp_json', 'UDP JSON Bridge (UDP 21324)', 21324],
    ['elk_bledob', 'ELK-BLEDOB (Bluetooth LE)', 0],
    ['happylighting', 'HappyLighting / QHM (Bluetooth LE)', 0],
];

const BLE_PROTOCOLS = new Set(['elk_bledob', 'happylighting']);

const DMX_MODES = [
    ['rgb', 'RGB (3 ch)'],
    ['rgbw', 'RGBW (4 ch)'],
    ['dim_rgb_strobe', 'Dimmer + RGB + Strobe (5 ch)'],
    ['wash_4zone', '4-Zone Stage Wash (12 ch)'],
];

const COLOR_ORDERS = [
    ['rgb', 'RGB (Standard)'],
    ['grb', 'GRB'],
    ['rbg', 'RBG'],
    ['gbr', 'GBR'],
    ['brg', 'BRG'],
    ['bgr', 'BGR'],
];

const ZONES = [
    ['all', 'All / Full Stage'],
    ['left', 'Left Stereo'],
    ['right', 'Right Stereo'],
    ['wash', 'Ambient Wash'],
    ['pixels', 'Pixel Strip'],
    ['strobe', 'Strobe / Impacts'],
];

const PROTO_LABEL = Object.fromEntries(PROTOCOLS.map(([k, label]) => [k, label.split(' (')[0]]));

function formatBridgeOS(osName) {
    const low = String(osName || '').toLowerCase();
    if (low === 'darwin' || low === 'macos') return 'macOS';
    if (low === 'windows') return 'Windows';
    if (low === 'linux') return 'Linux';
    return osName || 'Desktop';
}

export class HardwareLightingManager extends Component {
    static componentName = 'rainy-hardware-lighting';

    created() {
        this._bridgesBox = useRef(null);
        this._list = useRef(null);
        this._form = useRef(null);
        this._name = useRef(null);
        this._proto = useRef(null);
        this._hostLabel = useRef(null);
        this._host = useRef(null);
        this._portField = useRef(null);
        this._port = useRef(null);
        this._leds = useRef(null);
        this._uni = useRef(null);
        this._dmxStart = useRef(null);
        this._dmxMode = useRef(null);
        this._colorOrder = useRef(null);
        this._bridgeSel = useRef(null);
        this._zone = useRef(null);
        this._latency = useRef(null);
        this._latencyVal = useRef(null);
        this._bright = useRef(null);
        this._brightVal = useRef(null);
        this._dmxRow = useRef(null);
        this._ledRow = useRef(null);
        this._bleRow = useRef(null);
        this._bleNotice = useRef(null);
        this._bleScanBtn = useRef(null);
        this._bleIncludeAll = useRef(null);
        this._bleResults = useRef(null);

        this._autoFilledName = '';

        this.set('targets', []);
        this.set('loading', false);
        this.set('bleAvailable', true);
        this.set('bleStatus', {});
        this.set('bridges', []);
        this.set('selectedBridgeId', '');
        this.set('bleScanning', false);
        this.set('bleDevices', []);
        this.set('bleScanDone', false);
        this.set('bleScanError', '');

        this.watch('targets', () => {
            this._renderBridges();
            this._renderList();
        });
        this.watch('loading', () => this._renderList());
        this.watch('bleStatus', () => this._renderList());
        this.watch('bridges', () => {
            this._syncBridgeOptions();
            this._renderBridges();
            this._renderList();
            this._renderBlePanel();
        });
        this.watch('selectedBridgeId', () => this._renderBlePanel());
        this.watch('bleAvailable', () => this._renderBlePanel());
        this.watch('bleScanning', () => this._renderBlePanel());
        this.watch('bleDevices', () => this._renderBlePanel());
        this.watch('bleScanDone', () => this._renderBlePanel());
        this.watch('bleScanError', () => this._renderBlePanel());
    }

    connectedCallback() {
        super.connectedCallback();
        this._syncProtocolFields();
        this._syncBridgeOptions();
        this._renderBridges();
        this._renderBlePanel();
        this.refresh();
    }

    async refresh() {
        this.set('loading', true);
        const res = await useLightshowService().hardwareTargets();
        this.set('loading', false);
        if (!res.error && res.value && res.value.success) {
            this.set('targets', res.value.targets || []);
            if (typeof res.value.ble_available === 'boolean') {
                this.set('bleAvailable', res.value.ble_available);
            }
            if (res.value.ble_status && typeof res.value.ble_status === 'object') {
                this.set('bleStatus', res.value.ble_status);
            }
            if (Array.isArray(res.value.bridges)) {
                this.set('bridges', res.value.bridges);
            }
            window.player?.lightShow?.hardware?.refresh?.();
        }
    }

    _syncBridgeOptions() {
        const sel = this._bridgeSel.value;
        if (!sel) return;
        const bridges = this.get('bridges') || [];
        const prev = this.get('selectedBridgeId') || sel.value || '';

        Array.from(sel.children).forEach((el) => el.remove());
        sel.append(h.option(a.value(''), t('Rainy Server (Local Bluetooth)')));
        for (const b of bridges) {
            const label = `${b.name} (${formatBridgeOS(b.os)} · Companion)`;
            sel.append(h.option(a.value(b.bridge_id), label));
        }

        const hasPrev = prev && bridges.some((b) => b.bridge_id === prev);
        let nextVal = hasPrev ? prev : '';
        if (!nextVal && !this.get('bleAvailable') && bridges.length > 0) {
            nextVal = bridges[0].bridge_id;
        }
        sel.value = nextVal;
        if (nextVal !== this.get('selectedBridgeId')) {
            this.set('selectedBridgeId', nextVal);
        }
    }

    _syncProtocolFields() {
        const proto = this._proto.value?.value || 'wled_ddp';
        const isDmx = proto === 'artnet' || proto === 'sacn';
        const isWled = proto === 'wled_ddp';
        const isBle = BLE_PROTOCOLS.has(proto);

        this._dmxRow.value?.classList.toggle('hidden', !isDmx);
        this._ledRow.value?.classList.toggle('hidden', !isWled);
        this._portField.value?.classList.toggle('hidden', isBle);
        this._bleRow.value?.classList.toggle('hidden', !isBle);
        if (this._port.value) {
            this._port.value.disabled = isBle;
        }

        if (this._hostLabel.value) {
            this._hostLabel.value.textContent = isBle ? t('Bluetooth Address') : t('LAN Host / IP');
        }
        if (this._host.value) {
            this._host.value.placeholder = isBle
                ? (proto === 'happylighting' ? 'MAC or macOS UUID (e.g. QHM strip)' : 'BE:32:XX:XX:XX:XX or UUID')
                : '192.168.1.50 or wled.local';
        }
        if (this._name.value) {
            this._name.value.placeholder = isBle
                ? (proto === 'happylighting' ? 'Desk HappyLighting Strip' : 'Desk LED Strip (BLE)')
                : 'Desk WLED Strip';
        }
    }

    _setLatencyValue(ms) {
        if (this._latency.value) this._latency.value.value = String(ms);
        if (this._latencyVal.value) this._latencyVal.value.textContent = `${ms >= 0 ? '+' : ''}${ms} ms`;
    }

    _onProtoChange = () => {
        const proto = this._proto.value?.value || 'wled_ddp';
        const found = PROTOCOLS.find(([k]) => k === proto);
        if (found && found[2] && this._port.value) this._port.value.value = String(found[2]);
        const curLat = Number(this._latency.value?.value);
        if (BLE_PROTOCOLS.has(proto) && curLat === 40) {
            this._setLatencyValue(70);
        } else if (!BLE_PROTOCOLS.has(proto) && curLat === 70) {
            this._setLatencyValue(40);
        }
        this._syncProtocolFields();
        this._renderBlePanel();
    };

    _onBridgeChange = () => {
        const val = this._bridgeSel.value?.value || '';
        this.set('selectedBridgeId', val);
        this.set('bleScanError', '');
        this.set('bleScanDone', false);
        this.set('bleDevices', []);
    };

    _onBleScan = async () => {
        if (this.get('bleScanning')) return;
        this.set('bleScanning', true);
        this.set('bleScanError', '');
        const includeAll = !!this._bleIncludeAll.value?.checked;
        const proto = this._proto.value?.value || '';
        const bridgeId = this._bridgeSel.value?.value || '';
        const res = await useLightshowService().scanBleHardware({
            timeout: 5,
            include_all: includeAll,
            protocol: BLE_PROTOCOLS.has(proto) ? proto : '',
            bridge_id: bridgeId,
        });
        this.set('bleScanning', false);
        this.set('bleScanDone', true);
        if (res.error) {
            const msg = res.error.error || t('Bluetooth scan failed');
            if (!bridgeId && typeof res.error.ble_available === 'boolean') {
                this.set('bleAvailable', res.error.ble_available);
            }
            this.set('bleDevices', []);
            this.set('bleScanError', msg);
            window.showToast?.(msg, 'error');
            return;
        }
        if (!bridgeId) this.set('bleAvailable', true);
        this.set('bleDevices', res.value?.devices || []);
    };

    _pickBleDevice(dev, bridgeId = null) {
        const proto = dev.suggested_protocol && BLE_PROTOCOLS.has(dev.suggested_protocol)
            ? dev.suggested_protocol
            : (this._proto.value?.value && BLE_PROTOCOLS.has(this._proto.value.value)
                ? this._proto.value.value
                : 'elk_bledob');

        if (this._proto.value) {
            this._proto.value.value = proto;
            this._onProtoChange();
        }
        if (bridgeId !== null && this._bridgeSel.value) {
            this._bridgeSel.value.value = bridgeId;
            this.set('selectedBridgeId', bridgeId);
        }
        if (this._host.value) {
            this._host.value.value = dev.address;
        }
        if (this._name.value) {
            const cur = this._name.value.value.trim();
            if (!cur || cur === this._autoFilledName) {
                this._name.value.value = dev.name || dev.address;
                this._autoFilledName = this._name.value.value;
            }
        }
        window.showToast?.(t('Selected {name}', { name: dev.name || dev.address }), 'info');
    }

    _renderBridges() {
        const box = this._bridgesBox.value;
        if (!box) return;
        Array.from(box.children).forEach((el) => el.remove());

        const bridges = this.get('bridges') || [];
        if (!bridges.length) {
            box.classList.add('hidden');
            return;
        }
        box.classList.remove('hidden');

        const existingKeys = new Set(
            (this.get('targets') || []).map((tgt) => `${tgt.bridge_id || ''}|${(tgt.host || '').toUpperCase()}`),
        );

        for (const b of bridges) {
            const statusBadge = b.ble_ready
                ? h.span(a.class('hw-badge', 'ok'), t('Online'))
                : h.span(a.class('hw-badge', 'warn'), a.title(b.ble_error || ''), t('BLE Unavailable'));

            const discovered = (b.devices || []).filter((d) => d.supported);
            const subText = b.ble_ready
                ? (discovered.length
                    ? t('{n} nearby Bluetooth strip(s) ready — click one to add', { n: discovered.length })
                    : t('Connected Companion bridge · ready to scan nearby Bluetooth strips'))
                : (b.ble_error || t('Bluetooth adapter unavailable on this Companion'));

            const devRow = h.div(a.class('hw-bridge-devs'));
            for (const dev of discovered) {
                const already = existingKeys.has(`${b.bridge_id}|${(dev.address || '').toUpperCase()}`);
                const protoText = PROTO_LABEL[dev.suggested_protocol] || dev.suggested_protocol || 'BLE';
                const btn = h.button(
                    a.type('button'),
                    a.class('hw-ble-device', already ? 'added' : ''),
                    on.click(() => this._pickBleDevice(dev, b.bridge_id)),
                    h.span(a.class('hw-ble-device-main'),
                        h.span(dev.name || dev.address),
                        h.span(a.class('hw-badge', 'ok'), protoText),
                        already ? h.span(a.class('hw-badge', 'subtle'), t('Added')) : null,
                    ),
                    h.span(a.class('hw-ble-device-meta'),
                        typeof dev.rssi === 'number' ? `${dev.address} · ${dev.rssi} dBm` : dev.address),
                );
                devRow.append(btn);
            }

            box.append(h.div(a.class('hw-bridge-card'),
                h.div(a.class('hw-bridge-head'),
                    h.div(a.class('hw-item-info'),
                        h.div(a.class('hw-item-title'),
                            h.span(b.name),
                            h.span(a.class('hw-badge', 'subtle'), `${formatBridgeOS(b.os)} Companion`),
                            statusBadge,
                        ),
                        h.div(a.class('hw-item-sub'), subText),
                    ),
                    h.button(
                        a.type('button'),
                        a.class('btn', 'hw-btn'),
                        on.click(() => this.refresh()),
                        t('Refresh'),
                    ),
                ),
                discovered.length ? devRow : null,
            ));
        }
    }

    _renderBlePanel() {
        const bridges = this.get('bridges') || [];
        const bridgeId = this.get('selectedBridgeId') || '';
        const selectedBridge = bridgeId ? bridges.find((b) => b.bridge_id === bridgeId) : null;
        const available = bridgeId ? (selectedBridge ? !!selectedBridge.ble_ready : false) : this.get('bleAvailable');
        const scanning = this.get('bleScanning');
        const devices = this.get('bleDevices') || [];
        const scanDone = this.get('bleScanDone');
        const scanErr = this.get('bleScanError');

        if (this._bleNotice.value) {
            let noticeText = '';
            if (!bridgeId && available === false) {
                noticeText = t('Local server Bluetooth is unavailable (install bleak or select a connected Companion bridge above).');
            } else if (bridgeId && !selectedBridge) {
                noticeText = t('Selected Companion bridge is offline.');
            } else if (selectedBridge && !selectedBridge.ble_ready) {
                noticeText = selectedBridge.ble_error || t('Bluetooth adapter is unavailable on this Companion.');
            }
            this._bleNotice.value.textContent = noticeText;
            this._bleNotice.value.classList.toggle('hidden', !noticeText);
        }
        if (this._bleScanBtn.value) {
            this._bleScanBtn.value.disabled = scanning || available === false;
            this._bleScanBtn.value.textContent = scanning ? t('Scanning…') : t('Scan Nearby');
        }

        const holder = this._bleResults.value;
        if (!holder) return;
        Array.from(holder.children).forEach((el) => el.remove());

        if (scanning) {
            holder.classList.remove('hidden');
            holder.append(h.div(a.class('hw-ble-note'),
                selectedBridge
                    ? t('Scanning Bluetooth LE devices on {name} (~5 s)…', { name: selectedBridge.name })
                    : t('Scanning nearby Bluetooth LE devices (~5 s)…')));
            return;
        }
        if (scanErr) {
            holder.classList.remove('hidden');
            holder.append(h.div(a.class('hw-ble-note', 'error'), scanErr));
            return;
        }
        if (!scanDone) {
            // Show cached devices from the selected companion immediately if available.
            const cached = selectedBridge && Array.isArray(selectedBridge.devices) ? selectedBridge.devices : [];
            if (!cached.length) {
                holder.classList.add('hidden');
                return;
            }
            holder.classList.remove('hidden');
            for (const dev of cached) {
                this._appendBleDeviceRow(holder, dev, bridgeId);
            }
            return;
        }
        holder.classList.remove('hidden');
        if (!devices.length) {
            holder.append(h.div(a.class('hw-ble-note'),
                t('No supported BLE strips found. Make sure the strip is powered on and disconnected from LotusLamp X / HappyLighting, or enable "Show all BLE".')));
            return;
        }
        for (const dev of devices) {
            this._appendBleDeviceRow(holder, dev, bridgeId);
        }
    }

    _appendBleDeviceRow(holder, dev, bridgeId) {
        const metaParts = [dev.address];
        if (typeof dev.rssi === 'number') metaParts.push(`${dev.rssi} dBm`);
        const protoLabel = PROTO_LABEL[dev.suggested_protocol] || 'BLE';
        holder.append(h.button(
            a.type('button'),
            a.class('hw-ble-device'),
            on.click(() => this._pickBleDevice(dev, bridgeId)),
            h.span(a.class('hw-ble-device-main'),
                h.span(dev.name || dev.address),
                dev.supported ? h.span(a.class('hw-badge', 'ok'), protoLabel) : h.span(a.class('hw-badge', 'subtle'), 'BLE'),
            ),
            h.span(a.class('hw-ble-device-meta'), metaParts.join(' · ')),
        ));
    }

    _onAdd = async (e) => {
        e.preventDefault();
        const proto = this._proto.value?.value || 'wled_ddp';
        const isBle = BLE_PROTOCOLS.has(proto);
        const payload = {
            name: (this._name.value?.value || '').trim(),
            protocol: proto,
            host: (this._host.value?.value || '').trim(),
            port: isBle ? 0 : (Number(this._port.value?.value) || 4048),
            led_count: Number(this._leds.value?.value) || 60,
            universe: Number(this._uni.value?.value) || 0,
            dmx_start: Number(this._dmxStart.value?.value) || 1,
            dmx_mode: this._dmxMode.value?.value || 'rgb',
            color_order: this._colorOrder.value?.value || 'rgb',
            bridge_id: isBle ? (this._bridgeSel.value?.value || '') : '',
            zone: this._zone.value?.value || 'all',
            latency_ms: Number(this._latency.value?.value) || 0,
            brightness: (Number(this._bright.value?.value) || 85) / 100,
            enabled: true,
        };
        const res = await useLightshowService().createHardwareTarget(payload);
        if (res.error) {
            window.showToast?.(res.error.error || t('Could not add lighting output'), 'error');
            return;
        }
        if (this._name.value) this._name.value.value = '';
        if (this._host.value) this._host.value.value = '';
        this._autoFilledName = '';
        window.showToast?.(t('Lighting output added'), 'success');
        await this.refresh();
    };

    async _updateColorOrder(target, colorOrder) {
        const res = await useLightshowService().updateHardwareTarget(target.id, { color_order: colorOrder });
        if (res.error) {
            window.showToast?.(res.error.error || t('Update failed'), 'error');
            return;
        }
        await this.refresh();
    }

    async _toggle(target) {
        const res = await useLightshowService().updateHardwareTarget(target.id, { enabled: !target.enabled });
        if (res.error) {
            window.showToast?.(res.error.error || t('Update failed'), 'error');
            return;
        }
        await this.refresh();
    }

    async _test(target, btnEl) {
        const isBle = BLE_PROTOCOLS.has(target.protocol);
        if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = isBle ? t('Testing…') : t('Test');
        }
        const res = await useLightshowService().testHardwareTarget(target.id);
        if (btnEl) {
            btnEl.disabled = false;
            btnEl.textContent = t('Test');
        }
        if (res.error) {
            window.showToast?.(res.error.error || t('Test failed'), 'error');
            if (isBle) await this.refresh();
            return;
        }
        window.showToast?.(t('Sent OKLCH test sweep to {name}', { name: target.name }), 'info');
        if (isBle) await this.refresh();
    }

    async _remove(target) {
        const res = await useLightshowService().deleteHardwareTarget(target.id);
        if (res.error) {
            window.showToast?.(res.error.error || t('Delete failed'), 'error');
            return;
        }
        window.showToast?.(t('Lighting output removed'), 'success');
        await this.refresh();
    }

    _renderList() {
        const holder = this._list.value;
        if (!holder) return;
        Array.from(holder.children).forEach((el) => el.remove());

        const targets = this.get('targets') || [];
        const bleStatus = this.get('bleStatus') || {};
        const bridges = this.get('bridges') || [];
        const bridgeMap = Object.fromEntries(bridges.map((b) => [b.bridge_id, b]));

        if (this.get('loading') && !targets.length) {
            holder.append(h.div(a.class('hw-empty'), t('Loading lighting outputs…')));
            return;
        }
        if (!targets.length) {
            holder.append(h.div(a.class('hw-empty'),
                t('No lighting devices yet. Add a WLED strip, Art-Net/sACN DMX node, UDP JSON bridge, or ELK-BLEDOB / HappyLighting Bluetooth strip below — Rainy drives them with predictive Score lookahead so hits land dead on the beat.')));
            return;
        }

        for (const item of targets) {
            const isBle = BLE_PROTOCOLS.has(item.protocol);
            const meta = item.protocol === 'wled_ddp'
                ? `${item.led_count} LEDs`
                : (item.protocol === 'artnet' || item.protocol === 'sacn')
                    ? `Uni ${item.universe} · Ch ${item.dmx_start} (${item.dmx_mode})`
                    : isBle
                        ? `${item.zone} · ${(item.color_order || 'rgb').toUpperCase()}`
                        : item.zone;
            const endpoint = isBle ? item.host : `${item.host}:${item.port}`;
            const lat = `${item.latency_ms >= 0 ? '+' : ''}${item.latency_ms} ms`;
            const toggle = h.input(a.type('checkbox'));
            toggle.checked = !!item.enabled;
            toggle.addEventListener('change', () => this._toggle(item));

            const titleNodes = [
                h.span(item.name),
                h.span(a.class('hw-badge'), PROTO_LABEL[item.protocol] || item.protocol),
                h.span(a.class('hw-badge', 'subtle'), lat),
            ];

            if (isBle) {
                const bid = item.bridge_id || '';
                if (bid) {
                    const br = bridgeMap[bid];
                    if (br) {
                        titleNodes.push(h.span(a.class('hw-badge', 'subtle'), `via ${br.name}`));
                        const st = br.ble_status && br.ble_status[item.host];
                        if (st?.state === 'connected') {
                            titleNodes.push(h.span(a.class('hw-badge', 'ok'), t('Connected')));
                        } else if (st?.state === 'connecting') {
                            titleNodes.push(h.span(a.class('hw-badge', 'subtle'), t('Connecting…')));
                        } else if (st?.state === 'error') {
                            titleNodes.push(h.span(a.class('hw-badge', 'warn'), a.title(st.last_error || ''), t('BLE Error')));
                        }
                    } else {
                        titleNodes.push(h.span(a.class('hw-badge', 'warn'), a.title(`Bridge ${bid} is not connected`), t('Bridge Offline')));
                    }
                } else if (bleStatus[item.host]) {
                    const st = bleStatus[item.host];
                    if (st.state === 'connected') {
                        titleNodes.push(h.span(a.class('hw-badge', 'ok'), t('Connected')));
                    } else if (st.state === 'connecting') {
                        titleNodes.push(h.span(a.class('hw-badge', 'subtle'), t('Connecting…')));
                    } else if (st.state === 'error') {
                        titleNodes.push(h.span(a.class('hw-badge', 'warn'), a.title(st.last_error || ''), t('BLE Error')));
                    }
                }
            }

            const testBtn = h.button(a.type('button'), a.class('btn', 'hw-btn'), t('Test'));
            testBtn.addEventListener('click', () => this._test(item, testBtn));

            const actionNodes = [];
            if (isBle) {
                const orderQuick = h.select(a.class('form-input', 'hw-inline-select'), a.title(t('Color Wire Order')));
                for (const [val] of COLOR_ORDERS) {
                    orderQuick.append(h.option(a.value(val), val.toUpperCase()));
                }
                orderQuick.value = (item.color_order || 'rgb').toLowerCase();
                orderQuick.addEventListener('change', () => this._updateColorOrder(item, orderQuick.value));
                actionNodes.push(orderQuick);
            }
            actionNodes.push(
                testBtn,
                h.label(a.class('toggle-switch'), toggle, h.span(a.class('toggle-slider'))),
                h.button(a.type('button'), a.class('btn', 'hw-btn', 'danger'), on.click(() => this._remove(item)), t('Remove')),
            );

            holder.append(h.div(a.class('hw-item', item.enabled ? '' : 'disabled'),
                h.div(a.class('hw-item-info'),
                    h.div(a.class('hw-item-title'), ...titleNodes),
                    h.div(a.class('hw-item-sub'), `${endpoint} · ${meta} · ${Math.round((item.brightness ?? 0.85) * 100)}%`),
                ),
                h.div(a.class('hw-item-actions'), ...actionNodes),
            ));
        }
    }

    render() {
        const protoSel = h.select(this._proto, a.class('form-input', 'hw-input'), on.change(this._onProtoChange));
        for (const [val, label] of PROTOCOLS) protoSel.append(h.option(a.value(val), label));

        const modeSel = h.select(this._dmxMode, a.class('form-input', 'hw-input'));
        for (const [val, label] of DMX_MODES) modeSel.append(h.option(a.value(val), label));

        const orderSel = h.select(this._colorOrder, a.class('form-input', 'hw-input'));
        for (const [val, label] of COLOR_ORDERS) orderSel.append(h.option(a.value(val), label));

        const bridgeSel = h.select(this._bridgeSel, a.class('form-input', 'hw-input'), on.change(this._onBridgeChange));
        bridgeSel.append(h.option(a.value(''), t('Rainy Server (Local Bluetooth)')));

        const zoneSel = h.select(this._zone, a.class('form-input', 'hw-input'));
        for (const [val, label] of ZONES) zoneSel.append(h.option(a.value(val), t(label)));

        return h.div(a.class('hw-manager'),
            h.div(this._bridgesBox, a.class('hw-bridges', 'hidden')),
            h.div(this._list, a.class('hw-list')),
            h.form(this._form, a.class('hw-form'), on.submit(this._onAdd),
                h.div(a.class('hw-form-grid'),
                    h.label(a.class('hw-field'),
                        h.span(a.class('hw-label'), t('Device Name')),
                        h.input(this._name, a.type('text'), a.class('form-input', 'hw-input'), a.placeholder('Desk WLED Strip'), a.required(true)),
                    ),
                    h.label(a.class('hw-field'),
                        h.span(a.class('hw-label'), t('Protocol')),
                        protoSel,
                    ),
                    h.label(a.class('hw-field'),
                        h.span(this._hostLabel, a.class('hw-label'), t('LAN Host / IP')),
                        h.input(this._host, a.type('text'), a.class('form-input', 'hw-input'), a.placeholder('192.168.1.50 or wled.local'), a.required(true)),
                    ),
                    h.label(this._portField, a.class('hw-field'),
                        h.span(a.class('hw-label'), t('UDP Port')),
                        h.input(this._port, a.type('number'), a.class('form-input', 'hw-input'), a.min('1'), a.max('65535'), a.value('4048')),
                    ),
                    h.label(this._ledRow, a.class('hw-field'),
                        h.span(a.class('hw-label'), t('LED Count')),
                        h.input(this._leds, a.type('number'), a.class('form-input', 'hw-input'), a.min('1'), a.max('1024'), a.value('60')),
                    ),
                    h.label(a.class('hw-field'),
                        h.span(a.class('hw-label'), t('Stage Zone')),
                        zoneSel,
                    ),
                ),
                h.div(this._bleRow, a.class('hw-ble-panel', 'hidden'),
                    h.div(a.class('hw-form-grid'),
                        h.label(a.class('hw-field'),
                            h.span(a.class('hw-label'), t('Bluetooth Host')),
                            bridgeSel,
                        ),
                        h.label(a.class('hw-field'),
                            h.span(a.class('hw-label'), t('Color Wire Order')),
                            orderSel,
                        ),
                        h.div(a.class('hw-field'),
                            h.span(a.class('hw-label'), t('Bluetooth Discovery')),
                            h.div(a.class('hw-ble-bar'),
                                h.button(this._bleScanBtn, a.type('button'), a.class('btn', 'hw-btn'), on.click(this._onBleScan), t('Scan Nearby')),
                                h.label(a.class('hw-ble-check'),
                                    h.input(this._bleIncludeAll, a.type('checkbox')),
                                    h.span(t('Show all BLE')),
                                ),
                            ),
                        ),
                    ),
                    h.div(this._bleNotice, a.class('hw-ble-note', 'error', 'hidden')),
                    h.div(this._bleResults, a.class('hw-ble-results', 'hidden')),
                ),
                h.div(this._dmxRow, a.class('hw-form-grid', 'hidden'),
                    h.label(a.class('hw-field'),
                        h.span(a.class('hw-label'), t('DMX Universe')),
                        h.input(this._uni, a.type('number'), a.class('form-input', 'hw-input'), a.min('0'), a.max('32767'), a.value('0')),
                    ),
                    h.label(a.class('hw-field'),
                        h.span(a.class('hw-label'), t('Start Channel')),
                        h.input(this._dmxStart, a.type('number'), a.class('form-input', 'hw-input'), a.min('1'), a.max('512'), a.value('1')),
                    ),
                    h.label(a.class('hw-field'),
                        h.span(a.class('hw-label'), t('Channel Profile')),
                        modeSel,
                    ),
                ),
                h.div(a.class('hw-form-grid'),
                    h.div(a.class('hw-field'),
                        h.div(a.class('hw-label-row'),
                            h.span(a.class('hw-label'), t('Lookahead Latency')),
                            h.span(this._latencyVal, a.class('hw-val'), '+40 ms'),
                        ),
                        h.input(this._latency, a.type('range'), a.class('settings-range'), a.min('-200'), a.max('250'), a.step('5'), a.value('40'),
                            on.input((e) => {
                                const v = Number(e.target.value) || 0;
                                if (this._latencyVal.value) this._latencyVal.value.textContent = `${v >= 0 ? '+' : ''}${v} ms`;
                            }),
                        ),
                    ),
                    h.div(a.class('hw-field'),
                        h.div(a.class('hw-label-row'),
                            h.span(a.class('hw-label'), t('Brightness Cap')),
                            h.span(this._brightVal, a.class('hw-val'), '85%'),
                        ),
                        h.input(this._bright, a.type('range'), a.class('settings-range'), a.min('10'), a.max('100'), a.step('5'), a.value('85'),
                            on.input((e) => {
                                if (this._brightVal.value) this._brightVal.value.textContent = `${e.target.value}%`;
                            }),
                        ),
                    ),
                ),
                h.div(a.class('hw-form-actions'),
                    h.button(a.type('submit'), a.class('btn', 'btn-primary'), t('Add Lighting Output')),
                ),
            ),
        );
    }
}

customElements.define(HardwareLightingManager.componentName, HardwareLightingManager);
