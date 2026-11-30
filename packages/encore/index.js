/**
 * Encore's ambient wash: the colours of the song playing, washed softly over
 * the top of the page, the way YouTube Music lights up behind Home and browse
 * views. Uses Rainy's perceptual OKLCH palette (vivid + secondary) on two soft
 * radial lobes inside ctx.layers.back, and pauses/dims whenever the full player
 * is open or the user enables reduced motion / low performance mode.
 */
export default class EncoreAmbient {
    mount(ctx) {
        this.ctx = ctx;
        this.wash = document.createElement('div');
        this.wash.className = 'theme-encore-wash';
        ctx.layers.back.appendChild(this.wash);

        this.applyMotion(ctx.reducedMotion, ctx.lowPower);
        this.applyVisibility(ctx.state.get());
        this.paint(ctx.state.get().track);

        ctx.on('track', (track) => this.paint(track));
        ctx.on('fullscreen', () => this.applyVisibility(ctx.state.get()));
        ctx.on('reducedMotion', (reduced) => this.applyMotion(reduced, ctx.lowPower));
        ctx.on('lowPower', (low) => this.applyMotion(ctx.reducedMotion, low));
    }

    applyMotion(reduced, low) {
        this.wash.classList.toggle('is-still', !!(reduced || low));
        this.wash.classList.toggle('is-low', !!low);
    }

    applyVisibility(state) {
        // Let the full player / light show own the GPU cleanly while open.
        this.wash.classList.toggle('is-dim', !!state?.fullscreen);
    }

    async paint(track) {
        const mine = (this.turn = (this.turn || 0) + 1);
        const colors = track && track.cover ? await this.ctx.colors(track.cover) : null;
        if (this.ctx.signal.aborted || mine !== this.turn) return;

        const primary = colors && (colors.vivid || colors.average);
        const usablePrimary = primary && Math.max(...primary) > 36;
        const secondary = colors && colors.secondary;
        const usableSecondary = secondary && Math.max(...secondary) > 36;

        this.ctx.setVar('--theme-ambient', usablePrimary ? primary.map(Math.round).join(' ') : null);
        this.ctx.setVar(
            '--theme-ambient-2',
            usableSecondary
                ? secondary.map(Math.round).join(' ')
                : (usablePrimary ? primary.map(Math.round).join(' ') : null),
        );
        this.wash.classList.toggle('is-on', !!usablePrimary);
    }

    unmount() {
        this.turn = -1;
        this.wash?.remove();
    }
}
