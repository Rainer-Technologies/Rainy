import { RequestHelper, ResponseError } from "../helper/request.js";
import { Ok, Result } from "../helper/result.js";
import { Service } from "./index.js";

/**
 * @typedef {Object} ErrorModel
 * @property {string} error
 */

/**
 * @typedef {Object} SetupModel
 * @property {boolean} needs_setup
 * @property {string} message
 */

/**
 * @typedef {Object} ChecksModel
 * @property {'mysql' | 'sqlite'} database
 * @property {boolean} ffmpeg
 * @property {string?} ytdlp version
 * @property {string?} js_runtime
 * @property {string?} gpu
 * @property {boolean} lastfm
 */

/**
 * @typedef {Object} FoldersModel
 * @property {string} path
 * @property {string?} parent null at the top
 * @property {string[]} suggested
 * @property {{ name: string, path: string }[]} folders
 */

/**
 * @typedef {Object} FolderCheckModel
 * @property {string} path
 * @property {number} songs
 * @property {boolean} complete false when it gave up counting
 * @property {boolean} writable
 */

export class SetupService extends Service {
    constructor() {
        super('/api/setup');
    }

    /** @returns {Promise<Result<SetupModel, ErrorModel | ResponseError>>} */
    status() {
        return this.wrap(RequestHelper.request(this.url('/status')));
    }

    /**
     * What the server has of what Rainy uses. First run only, as are the next two.
     * @returns {Promise<Result<ChecksModel, ErrorModel | ResponseError>>}
     */
    checks() {
        return this.wrap(RequestHelper.request(this.url('/checks')));
    }

    /**
     * Folders inside a folder of the server ('' for where to start).
     * @param {string} path
     * @returns {Promise<Result<FoldersModel, ErrorModel | ResponseError>>}
     */
    folders(path) {
        return this.wrap(RequestHelper.request(this.url('/folders'), { method: 'POST', body: { path } }));
    }

    /**
     * Whether a folder can be the music library, and how many songs it has.
     * @param {string} path
     * @returns {Promise<Result<FolderCheckModel, ErrorModel | ResponseError>>}
     */
    checkFolder(path) {
        return this.wrap(RequestHelper.request(this.url('/check-folder'), { method: 'POST', body: { path } }));
    }

    /**
     * Create the administrator, save the music folder and sign in.
     * @param {{ username: string, email: string, password: string, musicPath: string,
     *  language?: string, noAnime?: boolean, themeColor?: string | null }} setup
     * @returns {Promise<Result<boolean, ErrorModel | ResponseError>>}
     */
    async complete({ username, email, password, musicPath, language, noAnime, themeColor }) {
        /** @type {Result<{ success: boolean, message: string, user: import('./auth.js').UserModel }, ErrorModel | ResponseError>} */
        const data = await this.wrap(RequestHelper.request(this.url('/complete'), {
            method: 'POST',
            body: {
                username, email, password, music_path: musicPath,
                language, no_anime: !!noAnime, theme_color: themeColor ?? null,
            }
        }));

        if(data.error) return data;
        return Ok(true);
    }
};

const __singleton = new SetupService();

/**
 * @returns {SetupService}
 */
export function useSetupService() {
    return __singleton;
};