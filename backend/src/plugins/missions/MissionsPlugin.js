import PluginBase from '../PluginBase.js';
import MissionBase from './MissionBase.js';
import { createMission } from './handlers/index.js';

/**
 * Missions plugin: instantiates the mission script of the current game
 * (config.GAME.missions) into independent mission plugins. It owns only
 * their construction and disposal; each mission plugin subscribes directly
 * to its own game facts, timer and tournament lifecycle.
 *
 * Invalid script entries are reported loudly and skipped: a broken mission
 * never prevents the game from starting.
 */
class MissionsPlugin extends PluginBase {

    /** @type {import('./MissionBase.js').default[]} */
    #missions = [];

    /** @type {any[] | null} reference of the mission script currently instantiated */
    #missionsScript = null;

    /** @type {string | null} title of the game the current script was instantiated from */
    #missionsGameTitle = null;

    /** @type {import('@unitn-asa/deliveroo-js-core/core/Grid.js').default | null} */
    #grid = null;

    /** @type {import('../PluginRegistry.js').default | null} */
    #registry = null;

    /** @type {() => void} */
    #onGameChanged = () => {
        const rules = /** @type {import('@unitn-asa/deliveroo-js-core/core/Grid.js').default} */ (this.#grid).rules;
        const script = Array.isArray(rules.missions) ? rules.missions : [];
        // A new game re-instantiates the missions even when it carries no
        // script of its own (the array reference would be unchanged): a map
        // without missions must not inherit the missions of the previous map
        if (script === this.#missionsScript && rules.title === this.#missionsGameTitle) {
            return;
        }
        void this.#instantiate(script);
    };

    constructor() {
        super({
            id: 'missions',
            name: 'Missions',
            version: '1.1.0',
            description: 'Scripted missions from the game configuration: bonuses, penalties and chat prompts'
        });
    }

    /**
     * @param {import('../PluginBase.js').PluginContext} context
     * @returns {Promise<boolean>}
     */
    async init(context) {
        this.#grid = context.grid;
        this.#registry = context.registry;
        const script = Array.isArray(context.grid.rules.missions) ? context.grid.rules.missions : [];
        this.#missionsScript = script;
        await this.#instantiate(script);
        context.grid.emitter.on('rulesChanged', this.#onGameChanged);

        console.log(`[Missions] Started with ${this.#missions.length} mission(s) from the game script`);
        return true;
    }

    /**
     * @param {import('../PluginBase.js').PluginContext} context
     * @returns {Promise<boolean>}
     */
    async shutdown(context) {
        context.grid.emitter.off('rulesChanged', this.#onGameChanged);

        await this.#disposeMissions();
        this.#grid = null;
        this.#registry = null;
        this.#missionsScript = null;
        this.#missionsGameTitle = null;
        console.log('[Missions] Stopped');
        return true;
    }

    /**
     * Replace the live missions with the ones of the given script: the old
     * missions are disposed, the new ones scheduled (each after its own
     * startAfter delay) and their prompts announced in chat by the
     * mission-master as soon as they become active.
     * @param {any[]} script
     */
    async #instantiate(script) {
        await this.#disposeMissions();

        this.#missionsScript = script;
        this.#missionsGameTitle = this.#grid?.rules.title ?? null;
        script.forEach((descriptor, index) => {
            try {
                const mission = createMission(descriptor, index);
                this.#registry?.register(mission);
                this.#missions.push(mission);
            } catch (error) {
                console.warn(`⚠️ [Missions] Skipping invalid mission at index ${index}: ${error.message}`);
            }
        });

        for (const mission of this.#missions) {
            const started = await this.#registry?.start(mission.id);
            if (!started) {
                console.warn(`⚠️ [Missions] ${mission.type}#${mission.index} failed to start: ${mission.lastError ?? 'unknown error'}`);
            }
        }

        console.log(`[Missions] ${this.#missions.length} mission(s) instantiated from the game script`);
    }

    /**
     * Dispose every live mission, isolating failures.
     */
    async #disposeMissions() {
        for (const mission of this.#missions) {
            try {
                await this.#registry?.unregister(mission.id);
            } catch (error) {
                console.warn(`⚠️ [Missions] ${mission.type}#${mission.index} dispose failed: ${error.message}`);
            }
        }
        this.#missions = [];
    }

    /**
     * REST-facing description of the active missions.
     * @returns {object[]}
     */
    describeMissions() {
        return this.#missions.map((mission) => mission.describe());
    }

}

export default MissionsPlugin;
