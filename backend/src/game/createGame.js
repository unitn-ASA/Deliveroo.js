import Clock from '@unitn-asa/deliveroo-js-core/core/Clock.js';
import Grid from '@unitn-asa/deliveroo-js-core/core/Grid.js';
import PluginRegistry from '../plugins/PluginRegistry.js';
import { createGamePlugins } from './gamePlugins.js';

/**
 * Create a complete game without any server: the world (grid and agents), the clock that drives it, and
 * the plugins, NPCs and missions its options ask for, all wired to that clock. With the default simulated
 * clock nothing happens until you advance it (`await clock.step(n)`, or `clock.start()` to let it run as
 * fast as the machine allows), so a game is deterministic when `random` is seeded.
 *
 * Plugins are discovered from the manifests of src/plugins/, which needs Node.js.
 *
 * @param {import('@unitn-asa/deliveroo-js-core/core/Grid.js').GridRules & { map: { tiles: string[] } }} game - game options, as loaded from a game file
 * @param {object} [options]
 * @param {Clock} [options.clock] - Clock of the world (default: a new simulated one with 50 ms frames)
 * @param {() => number} [options.random] - Random numbers in [0, 1) for everything random in the game
 * @param {PluginRegistry} [options.registry] - Registry to run the plugins in (default: a new one)
 * @returns {Promise<{ grid: Grid, clock: Clock, registry: PluginRegistry, communications: import('../ioServer/communicationsHub.js').CommunicationsHub, dispose: () => Promise<void> }>}
 */
export async function createGame(game, { clock = new Clock({ simulated: true }), random, registry = new PluginRegistry() } = {}) {
    const grid = new Grid(game.map.tiles, { clock, rules: game, random });
    registry.attachGrid(grid);

    const plugins = createGamePlugins(registry, grid);
    await plugins.startBuiltins();
    await plugins.startConfigured();

    return {
        grid,
        clock,
        registry,
        communications: registry.communications,
        /** Stop every plugin (removing the NPCs and the missions) and the clock. */
        async dispose() {
            const stopping = (async () => {
                // a plugin can remove others when it stops (the missions plugin its missions)
                for (const id of Array.from(registry.runningPlugins).reverse())
                    if (registry.runningPlugins.has(id))
                        await registry.stop(id);
            })();
            // an agent in the middle of a move waits for the clock: on a simulated one, still, let it run until done
            if (clock.simulated) {
                let done = false;
                stopping.finally(() => { done = true; });
                for (let frames = 0; !done && frames < 1000; frames++)
                    await clock.step();
            }
            await stopping;
            clock.stop();
        },
    };
}
