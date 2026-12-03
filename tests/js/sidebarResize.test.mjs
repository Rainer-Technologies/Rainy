import test from 'node:test';
import assert from 'node:assert/strict';
import {
    SidebarResizer,
    STORAGE_KEY,
    MIN_WIDTH,
    MAX_WIDTH,
    COLLAPSE_THRESHOLD,
    EXPAND_THRESHOLD,
    KEY_STEP,
    KEY_STEP_LARGE,
} from '../../static/js/modules/sidebarResize.js';

function createClassList(initial = []) {
    const set = new Set(initial);
    return {
        add: (...names) => names.forEach((n) => set.add(n)),
        remove: (...names) => names.forEach((n) => set.delete(n)),
        toggle: (name, force) => {
            if (force === undefined) {
                if (set.has(name)) { set.delete(name); return false; }
                set.add(name); return true;
            }
            if (force) set.add(name); else set.delete(name);
            return !!force;
        },
        contains: (name) => set.has(name),
    };
}

function createTarget() {
    const listeners = new Map();
    return {
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        dispatch(type, event = {}) {
            for (const fn of [...(listeners.get(type) || [])]) fn(event);
        },
    };
}

function harness({ savedWidth = null, collapsed = false, mobile = false, innerWidth = 1440 } = {}) {
    const store = new Map();
    if (savedWidth != null) store.set(STORAGE_KEY, String(savedWidth));
    const storage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };

    const sidebar = {
        classList: createClassList(collapsed ? ['collapsed'] : []),
        style: { width: '' },
        getBoundingClientRect() {
            if (sidebar.classList.contains('collapsed')) return { width: 72 };
            if (sidebar.style.width) return { width: Number.parseFloat(sidebar.style.width) };
            return { width: 220 };
        },
    };

    const attrs = new Map();
    const resizer = {
        ...createTarget(),
        classList: createClassList(),
        captured: null,
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) ?? null,
        setPointerCapture: (id) => { resizer.captured = id; },
        releasePointerCapture: () => { resizer.captured = null; },
    };

    const win = { ...createTarget(), innerWidth };
    const doc = { body: { classList: createClassList() } };

    let isMobile = mobile;
    const collapseEvents = [];
    const controller = new SidebarResizer({
        sidebar,
        resizer,
        isMobileViewport: () => isMobile,
        onCollapseChange: (next) => {
            collapseEvents.push(next);
            sidebar.classList.toggle('collapsed', next);
            controller.sync();
        },
        win,
        doc,
        storage,
    });
    controller.init();

    return {
        controller,
        sidebar,
        resizer,
        win,
        doc,
        storage,
        attrs,
        collapseEvents,
        setMobile(v) { isMobile = v; controller.sync(); },
        setViewportWidth(w) { win.innerWidth = w; controller.sync(); },
    };
}

function pointerEvent(overrides = {}) {
    return {
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        clientX: 220,
        preventDefault() {},
        ...overrides,
    };
}

test('restores saved desktop width and clears inline width on collapsed or mobile', () => {
    const h = harness({ savedWidth: 310 });
    assert.equal(h.sidebar.style.width, '310px');
    assert.equal(h.attrs.get('aria-valuenow'), '310');

    // Collapsing clears inline width so CSS 72px rail wins, without erasing storage.
    h.sidebar.classList.add('collapsed');
    h.controller.sync();
    assert.equal(h.sidebar.style.width, '');
    assert.equal(h.storage.getItem(STORAGE_KEY), '310');

    // Expanding restores the saved width.
    h.sidebar.classList.remove('collapsed');
    h.controller.sync();
    assert.equal(h.sidebar.style.width, '310px');

    // Mobile clears inline width, returning to desktop restores it.
    h.setMobile(true);
    assert.equal(h.sidebar.style.width, '');
    h.setMobile(false);
    assert.equal(h.sidebar.style.width, '310px');
});

test('dragging resizes smoothly, clamps bounds, and persists on release', () => {
    const h = harness({ innerWidth: 1440 });

    h.resizer.dispatch('pointerdown', pointerEvent({ clientX: 220 }));
    assert.ok(h.sidebar.classList.contains('resizing'));
    assert.ok(h.resizer.classList.contains('active'));
    assert.ok(h.doc.body.classList.contains('sidebar-resizing'));
    assert.equal(h.resizer.captured, 1);

    // Drag wider to 340px
    h.win.dispatch('pointermove', pointerEvent({ clientX: 340 }));
    assert.equal(h.sidebar.style.width, '340px');
    assert.equal(h.attrs.get('aria-valuenow'), '340');

    // Drag beyond MAX_WIDTH clamps to MAX_WIDTH (480px)
    h.win.dispatch('pointermove', pointerEvent({ clientX: 900 }));
    assert.equal(h.sidebar.style.width, `${MAX_WIDTH}px`);

    // Drag back to 290px and release
    h.win.dispatch('pointermove', pointerEvent({ clientX: 290 }));
    h.win.dispatch('pointerup', pointerEvent({ clientX: 290 }));

    assert.ok(!h.sidebar.classList.contains('resizing'));
    assert.ok(!h.resizer.classList.contains('active'));
    assert.ok(!h.doc.body.classList.contains('sidebar-resizing'));
    assert.equal(h.resizer.captured, null);
    assert.equal(h.sidebar.style.width, '290px');
    assert.equal(h.storage.getItem(STORAGE_KEY), '290');
});

test('clamps to viewport ratio on narrower desktop windows without overwriting saved width', () => {
    const h = harness({ savedWidth: 440, innerWidth: 1440 });
    assert.equal(h.sidebar.style.width, '440px');

    // Narrow window (800px * 0.45 = 360px)
    h.setViewportWidth(800);
    assert.equal(h.sidebar.style.width, '360px');
    assert.equal(h.storage.getItem(STORAGE_KEY), '440');

    // Restoring wide window recovers 440px
    h.setViewportWidth(1440);
    assert.equal(h.sidebar.style.width, '440px');
});

test('dragging below collapse threshold collapses while keeping prior saved width', () => {
    const h = harness({ savedWidth: 300 });

    h.resizer.dispatch('pointerdown', pointerEvent({ clientX: 300 }));
    h.win.dispatch('pointermove', pointerEvent({ clientX: COLLAPSE_THRESHOLD - 10 }));
    assert.ok(h.sidebar.classList.contains('collapsed'));
    assert.equal(h.sidebar.style.width, '');

    h.win.dispatch('pointerup', pointerEvent({ clientX: COLLAPSE_THRESHOLD - 10 }));
    assert.ok(h.sidebar.classList.contains('collapsed'));
    assert.equal(h.storage.getItem(STORAGE_KEY), '300');
});

test('dragging right from collapsed rail expands past threshold and persists new width', () => {
    const h = harness({ collapsed: true, savedWidth: 260 });
    assert.equal(h.sidebar.style.width, '');

    h.resizer.dispatch('pointerdown', pointerEvent({ clientX: 72 }));
    // Small drag still below expand threshold keeps collapsed
    h.win.dispatch('pointermove', pointerEvent({ clientX: EXPAND_THRESHOLD - 10 }));
    assert.ok(h.sidebar.classList.contains('collapsed'));

    // Drag past expand threshold opens and follows pointer
    h.win.dispatch('pointermove', pointerEvent({ clientX: 250 }));
    assert.ok(!h.sidebar.classList.contains('collapsed'));
    assert.equal(h.sidebar.style.width, '250px');

    h.win.dispatch('pointerup', pointerEvent({ clientX: 250 }));
    assert.equal(h.storage.getItem(STORAGE_KEY), '250');
});

test('pointercancel restores pre-drag state and does not persist', () => {
    const h = harness({ savedWidth: 240 });

    h.resizer.dispatch('pointerdown', pointerEvent({ clientX: 240 }));
    h.win.dispatch('pointermove', pointerEvent({ clientX: 90 }));
    assert.ok(h.sidebar.classList.contains('collapsed'));

    h.win.dispatch('pointercancel', pointerEvent({ clientX: 90 }));
    assert.ok(!h.sidebar.classList.contains('collapsed'));
    assert.equal(h.sidebar.style.width, '240px');
    assert.equal(h.storage.getItem(STORAGE_KEY), '240');
});

test('ignores right-click and mobile drag attempts', () => {
    const h = harness();
    h.resizer.dispatch('pointerdown', pointerEvent({ button: 2, clientX: 220 }));
    assert.ok(!h.sidebar.classList.contains('resizing'));

    h.setMobile(true);
    h.resizer.dispatch('pointerdown', pointerEvent({ button: 0, clientX: 220 }));
    assert.ok(!h.sidebar.classList.contains('resizing'));
});

test('double-click resets saved width and expands if collapsed', () => {
    const h = harness({ savedWidth: 360, collapsed: true });
    h.resizer.dispatch('dblclick');
    assert.ok(!h.sidebar.classList.contains('collapsed'));
    assert.equal(h.sidebar.style.width, '');
    assert.equal(h.storage.getItem(STORAGE_KEY), null);
});

test('keyboard arrows, Home, End, and Enter adjust and reset width', () => {
    const h = harness({ innerWidth: 1440 });
    const key = (k, shiftKey = false) => ({ key: k, shiftKey, preventDefault() {} });

    h.resizer.dispatch('keydown', key('ArrowRight'));
    assert.equal(h.sidebar.style.width, `${220 + KEY_STEP}px`);

    h.resizer.dispatch('keydown', key('ArrowRight', true));
    assert.equal(h.sidebar.style.width, `${220 + KEY_STEP + KEY_STEP_LARGE}px`);

    h.resizer.dispatch('keydown', key('ArrowLeft'));
    assert.equal(h.sidebar.style.width, `${220 + KEY_STEP_LARGE}px`);

    h.resizer.dispatch('keydown', key('Home'));
    assert.equal(h.sidebar.style.width, `${MIN_WIDTH}px`);

    h.resizer.dispatch('keydown', key('End'));
    assert.equal(h.sidebar.style.width, `${MAX_WIDTH}px`);

    h.resizer.dispatch('keydown', key('Enter'));
    assert.equal(h.sidebar.style.width, '');
    assert.equal(h.storage.getItem(STORAGE_KEY), null);
});
