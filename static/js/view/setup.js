import { H, p } from "../components/index.js";
import { Logger } from "../helper/logger.js";

/**
 * @param {any} _
 * @param {import('../app').RainyApp} userdata
 */
export async function handle(_, userdata) {
    const viewElement = document.getElementById('setup-view');
    if(!viewElement) return Logger.error('setup-view is missing!');

    // Only the first run needs the wizard, so nobody else downloads it.
    const { SetupWizard } = await import("../setup/wizard.js");
    document.getElementById('login-view')?.classList.add('hidden');
    document.getElementById('app-view')?.classList.add('hidden');
    viewElement.classList.remove('hidden');
    if(!viewElement.querySelector(SetupWizard.componentName)) {
        viewElement.replaceChildren(H.of(SetupWizard, p.app(userdata)));
    }
}
