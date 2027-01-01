import { a, Component, h, s, useRef } from "../components/index.js";

/**
 * The wheel that turns while the library gets ready.
 * Props: progress (0 to 1, or null while there is no telling), done.
 */
export class Wheel extends Component {
    static componentName = 'rainy-setup-wheel';

    created() {
        this.set('progress', null, { silent: true });
        this.set('done', false, { silent: true });
        this._arc = useRef(null);
        this._number = useRef(null);
        this.watch('progress', () => this._show());
        this.watch('done', () => this._show());
    }

    _show() {
        const progress = this.get('progress');
        const done = this.get('done');
        const share = done ? 1 : Math.min(1, Math.max(0, progress ?? 0));
        this.root?.classList.toggle('is-waiting', progress === null && !done);
        this.root?.classList.toggle('is-done', done);
        this._arc.value.style.strokeDashoffset = String(100 - share * 100);
        // 100 % only when it is over.
        this._number.value.textContent = progress === null || done ? '' : `${Math.min(99, Math.floor(share * 100))} %`;
    }

    render() {
        const ring = (name, ...rest) => s.circle(a.class(name), a.cx(60), a.cy(60), a.r(52), a.pathLength(100), ...rest);
        const root = h.div(a.class('setup-wheel'), a['aria-hidden']('true'),
            s.svg(a.viewBox('0 0 120 120'),
                ring('setup-wheel-track'),
                ring('setup-wheel-arc', this._arc),
                ring('setup-wheel-glint'),
                s.path(a.class('setup-wheel-check'), a.d('M40 62L54 76L82 46'), a.pathLength(100))),
            h.strong(this._number));
        this.root = root;
        this._show();
        this.root = null;
        return root;
    }
}

customElements.define(Wheel.componentName, Wheel);
