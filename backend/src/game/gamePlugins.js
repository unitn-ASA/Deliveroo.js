import ParcelSpawnerPlugin from '../plugins/builtins/ParcelSpawnerPlugin.js';
import NPCSpawnerPlugin from '../plugins/builtins/NPCSpawnerPlugin.js';

/**
 * Start and stop the plugins of one game: the built-in spawners, and the plugins its configuration lists
 * (`plugins`, discovered from the manifests of src/plugins/). The registry must have the grid attached.
 *
 * @param {import('../plugins/PluginRegistry.js').default} registry
 * @param {import('@unitn-asa/deliveroo-js-core/core/Grid.js').default} grid - its rules say which plugins the game lists
 */
export function createGamePlugins(registry, grid) {

    /**
     * @type {Set<string>} plugins auto-started from the game configuration,
     * so a configuration change can stop the ones it no longer lists
     */
    const configStarted = new Set();

    /**
     * Warn (without blocking) about plugin ids the game configuration lists
     * that no manifest provides, and about a seeded movement_mode whose
     * provider plugin is neither configured nor running: agents silently fall
     * back to the standard movement, which would be confusing to debug
     * without an explicit hint.
     * @param {Set<string>} configured - plugin ids listed by the current game
     */
    async function warnAboutPluginIssues(configured) {
        const available = await registry.getAvailableIds();
        const unknown = Array.from(configured).filter((id) => !available.includes(id));
        if (unknown.length > 0) {
            console.warn(`⚠️  Game configuration lists unknown plugin(s): ${unknown.join(', ')} — available plugins: ${available.join(', ')}`);
        }

        // The mode value of the movement_mode attribute matches the provider
        // plugin id; 'standard' is the built-in core default and needs no plugin
        const mode = grid.rules.player?.attributes?.movement_mode;
        if ( typeof mode === 'string' && mode !== 'standard' && !configured.has(mode) && !registry.isRunning(mode) ) {
            console.warn(`⚠️  Game seeds movement_mode '${mode}' but no '${mode}' plugin is configured or running: agents will use the standard movement`);
        }
    }

    /**
     * Load and start every plugin listed by the game that is not running
     * yet, and stop the plugins this configuration auto-started that are no
     * longer listed (plugins started by an admin are left alone).
     * Called at boot and on configuration changes.
     */
    async function startConfigured() {
        const configured = new Set(grid.rules.plugins ?? []);

        await warnAboutPluginIssues(configured);

        for (const pluginId of configured) {
            try {
                if (!registry.has(pluginId)) {
                    await registry.loadById(pluginId);
                }
                if (!registry.runningPlugins.has(pluginId)) {
                    const ok = await registry.start(pluginId);
                    if (ok) {
                        configStarted.add(pluginId);
                        console.log(`✅ Plugin ${pluginId} started`);
                    } else {
                        console.error(`❌ Failed to start plugin ${pluginId}:`, registry.get(pluginId)?.lastError);
                    }
                }
            } catch (error) {
                console.error(`❌ Failed to load plugin ${pluginId}:`, error.message);
            }
        }

        for (const pluginId of Array.from(configStarted)) {
            if (configured.has(pluginId)) continue;
            configStarted.delete(pluginId);
            if (registry.runningPlugins.has(pluginId)) {
                const ok = await registry.stop(pluginId);
                if (ok) {
                    console.log(`🛑 Plugin ${pluginId} stopped (no longer configured)`);
                } else {
                    console.error(`❌ Failed to stop plugin ${pluginId}:`, registry.get(pluginId)?.lastError);
                }
            }
        }
    }

    /**
     * Game-behavior plugins: parcel and NPC spawning.
     * Both depend only on the grid, so every game starts them.
     *
     * Movement modes (ghost, push, rotation) are provided by their own plugins,
     * discovered from manifests and started through the game "plugins"
     * configuration like every other gameplay plugin.
     */
    async function startBuiltins() {
        for (const plugin of [new ParcelSpawnerPlugin(), new NPCSpawnerPlugin()]) {
            registry.register(plugin);
            try {
                const ok = await registry.start(plugin.id);
                if (ok) console.log(`✅ Plugin ${plugin.id} started`);
                else console.error(`❌ Failed to start plugin ${plugin.id}:`, plugin.lastError);
            } catch (error) {
                console.error(`❌ Failed to start plugin ${plugin.id}:`, error);
            }
        }
    }

    return { startBuiltins, startConfigured };
}
