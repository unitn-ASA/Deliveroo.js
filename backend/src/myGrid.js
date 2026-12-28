import Grid from '@unitn-asa/deliveroo-js-core/core/Grid.js';
import { config, configEmitter } from './config/config.js';
import myClock from './myClock.js';
import { pluginRegistry } from './plugins/runtime.js';
import { createGamePlugins } from './game/gamePlugins.js';



// The rules are the game configuration, read live: `config.GAME` is replaced when an admin loads another game
const rules = /** @type {import('@unitn-asa/deliveroo-js-core/core/Grid.js').GridRules} */ (new Proxy({}, {
    get: (_, key) => config.GAME[key],
    has: (_, key) => key in config.GAME,
    ownKeys: () => Reflect.ownKeys(config.GAME),
    getOwnPropertyDescriptor: (_, key) => ({ value: config.GAME[key], enumerable: true, configurable: true }),
}));
const myGrid = new Grid(config.GAME.map.tiles, { clock: myClock, rules });
console.log(`myGrid.js: Grid initialized with map size ${myGrid.tiles.getMaxXy()} from game '${config.GAME.title}'`);

configEmitter.on('GAME', async () => {
    if ( config.GAME.map?.tiles && Array.isArray(config.GAME.map.tiles) ) {
        myGrid.loadMap( config.GAME.map.tiles );
        console.log(`myGrid.js: Grid map updated with new configuration, new map size ${myGrid.tiles.getMaxXy()}`);
    }
    // the map is in place: plugins, NPCs and missions that cache something from the rules read it again
    myGrid.emitter.emit('rulesChanged');
    await gamePlugins.startConfigured();
});



/**
 * Expose the grid to plugins through the registry context.
 * Plugin registration/startup happens in ioServer.js, where the command bus lives.
 */
pluginRegistry.attachGrid(myGrid);

const gamePlugins = createGamePlugins(pluginRegistry, myGrid);

// Parcel and NPC spawners, then the plugins the current game lists
await gamePlugins.startBuiltins();
await gamePlugins.startConfigured();



export { myGrid };
