import { Logger } from '../helper/logger.js';
import { useThemesService } from '../services/themes.js';
import { CACHE_KEY, DEFAULT_THEME, setInstalled, themesLoaded } from '../theme/index.js';
import { currentTheme, isSafe, wear } from '../theme/host.js';

let defaultChecked = false;

async function applyPublicDefaultTheme() {
    if (defaultChecked || isSafe() || themesLoaded() || currentTheme() !== DEFAULT_THEME) return;
    try {
        if (localStorage.getItem(CACHE_KEY)) return;
    } catch (e) { /* ignore */ }
    defaultChecked = true;
    const res = await useThemesService().getDefault();
    if (!res.error && res.value?.theme && !themesLoaded()) {
        const theme = res.value.theme;
        setInstalled([theme], theme.id);
        await wear(theme.id);
    }
}

/**
 * @param {any} _
 * @param {import('../app').RainyApp} userdata
 */
export function handle(_, userdata) {
    const viewElement = document.getElementById('login-view');
    if(!viewElement) return Logger.error('login-view is missing!')

    document.getElementById('app-view')?.classList.add('hidden');
    document.getElementById('setup-view')?.classList.add('hidden');
    viewElement.classList.remove('hidden');
    applyPublicDefaultTheme();
};
