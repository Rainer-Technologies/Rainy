/**
 * Physical Lighting Bridge manager for Settings → Light Show (sysadmin only).
 *
 * Lets administrators configure LAN WLED DDP strips, Art-Net DMX512 fixtures,
 * sACN E1.31 universes, or UDP JSON receivers with per-device lookahead latency
 * compensation and instant test sweeps.
 */
import { a, Component, h, on, useRef } from './index.js';
import { useLightshowService } from '../services/lightshow.js';
import { t } from '../i18n/index.js';

const PROTOCOLS = [
    ['wled_ddp', 'WLED DDP (UDP 4048)', 4048],
    ['artnet', 'Art-Net DMX512 (UDP 6454)', 6454],
    ['sacn', 'sACN / E1.31 (UDP 5568)', 5568],
    ['udp_json', 'UDP JSON Bridge (UDP 21324)', 21324],
];

const DMX_MODES = [
    ['rgb', 'RGB (3 ch)'],
    ['rgbw', 'RGBW (4 ch)'],
    ['dim_rgb_strobe', 'Dimmer + RGB + Strobe (5 ch)'],
    ['wash_4zone', '4-Zone Stage Wash (12 ch)'],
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

export class HardwareLightingManager extends Component {
    static componentName = 'rainy-hardware-lighting';

    created() {
        this._list = useRef(null);
        this._form = useRef(null);
        this._name = useRef(null);
        this._proto = useRef(null);
        this._host = useRef(null);
        this._port = useRef(null);
        this._leds = useRef(null);
        this._uni = useRef(null);
        this._dmxStart = useRef(null);
        this._dmxMode = useRef(null);
        this._zone = useRef(null);
        this._latency = useRef(null);
        this._latencyVal = useRef(null);
        this._bright = useRef(null);
        this._brightVal = useRef(null);
        this._dmxRow = useRef(null);
        this._ledRow = useRef(null);

        this.set('targets', []);
        this.set('loading', false);

        this.watch('targets', () => this._renderList());
        this.watch('loading', () => this._renderList());
    }

    connectedCallback() {
        super.connectedCallback();
        this._syncProtocolFields();
        this.refresh();
    }

    async refresh() {
        this.set('loading', true);
        const res = await useLightshowService().hardwareTargets();
        this.set('loading', false);
        if (!res.error && res.value && res.value.success) {
            this.set('targets', res.value.targets || []);
            window.player?.lightShow?.hardware?.refresh?.();
        }
    }

    _syncProtocolFields() {
        const proto = this._proto.value?.value || 'wled_ddp';
        const isDmx = proto === 'artnet' || proto === 'sacn';
        const isWled = proto === 'wled_ddp';
        this._dmxRow.value?.classList.toggle('hidden', !isDmx);
        this._ledRow.value?.classList.toggle('hidden', !isWled);
    }

    _onProtoChange = () => {
        const proto = this._proto.value?.value || 'wled_ddp';
        const found = PROTOCOLS.find(([k]) => k === proto);
        if (found && this._port.value) this._port.value.value = String(found[2]);
        this._syncProtocolFields();
    };

    _onAdd = async (e) => {
        e.preventDefault();
        const payload = {
            name: (this._name.value?.value || '').trim(),
            protocol: this._proto.value?.value || 'wled_ddp',
            host: (this._host.value?.value || '').trim(),
            port: Number(this._port.value?.value) || 4048,
            led_count: Number(this._leds.value?.value) || 60,
            universe: Number(this._uni.value?.value) || 0,
            dmx_start: Number(this._dmxStart.value?.value) || 1,
            dmx_mode: this._dmxMode.value?.value || 'rgb',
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
        window.showToast?.(t('Lighting output added'), 'success');
        await this.refresh();
    };

    async _toggle(target) {
        const res = await useLightshowService().updateHardwareTarget(target.id, { enabled: !target.enabled });
        if (res.error) {
            window.showToast?.(res.error.error || t('Update failed'), 'error');
            return;
        }
        await this.refresh();
    }

    async _test(target) {
        const res = await useLightshowService().testHardwareTarget(target.id);
        if (res.error) {
            window.showToast?.(res.error.error || t('Test failed'), 'error');
            return;
        }
        window.showToast?.(t('Sent OKLCH test sweep to {name}', { name: target.name }), 'info');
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
        if (this.get('loading') && !targets.length) {
            holder.append(h.div(a.class('hw-empty'), t('Loading lighting outputs…')));
            return;
        }
        if (!targets.length) {
            holder.append(h.div(a.class('hw-empty'),
                t('No LAN lighting devices yet. Add a WLED strip, Art-Net/sACN DMX node, or UDP JSON bridge below — Rainy drives them with predictive Score lookahead so hits land dead on the beat.')));
            return;
        }

        for (const item of targets) {
            const meta = item.protocol === 'wled_ddp'
                ? `${item.led_count} LEDs`
                : (item.protocol === 'artnet' || item.protocol === 'sacn')
                    ? `Uni ${item.universe} · Ch ${item.dmx_start} (${item.dmx_mode})`
                    : item.zone;
            const lat = `${item.latency_ms >= 0 ? '+' : ''}${item.latency_ms} ms`;
            const toggle = h.input(a.type('checkbox'));
            toggle.checked = !!item.enabled;
            toggle.addEventListener('change', () => this._toggle(item));

            holder.append(h.div(a.class('hw-item', item.enabled ? '' : 'disabled'),
                h.div(a.class('hw-item-info'),
                    h.div(a.class('hw-item-title'),
                        h.span(item.name),
                        h.span(a.class('hw-badge'), PROTO_LABEL[item.protocol] || item.protocol),
                        h.span(a.class('hw-badge', 'subtle'), lat),
                    ),
                    h.div(a.class('hw-item-sub'), `${item.host}:${item.port} · ${meta} · ${Math.round((item.brightness ?? 0.85) * 100)}%`),
                ),
                h.div(a.class('hw-item-actions'),
                    h.button(a.type('button'), a.class('btn', 'hw-btn'), on.click(() => this._test(item)), t('Test')),
                    h.label(a.class('toggle-switch'), toggle, h.span(a.class('toggle-slider'))),
                    h.button(a.type('button'), a.class('btn', 'hw-btn', 'danger'), on.click(() => this._remove(item)), t('Remove')),
                ),
            ));
        }
    }

    render() {
        const protoSel = h.select(this._proto, a.class('form-input', 'hw-input'), on.change(this._onProtoChange));
        for (const [val, label] of PROTOCOLS) protoSel.append(h.option(a.value(val), label));

        const modeSel = h.select(this._dmxMode, a.class('form-input', 'hw-input'));
        for (const [val, label] of DMX_MODES) modeSel.append(h.option(a.value(val), label));

        const zoneSel = h.select(this._zone, a.class('form-input', 'hw-input'));
        for (const [val, label] of ZONES) zoneSel.append(h.option(a.value(val), t(label)));

        return h.div(a.class('hw-manager'),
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
                        h.span(a.class('hw-label'), t('LAN Host / IP')),
                        h.input(this._host, a.type('text'), a.class('form-input', 'hw-input'), a.placeholder('192.168.1.50 or wled.local'), a.required(true)),
                    ),
                    h.label(a.class('hw-field'),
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
