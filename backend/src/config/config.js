import { args } from './argParser.js';
import { loadGame, getGamesList } from '@unitn-asa/deliveroo-js-assets';
import { existsSync, readFileSync } from 'fs';
import { watchProperty } from '@unitn-asa/deliveroo-js-core/reactivity/watchProperty.js';
import EventEmitter from 'events';
import { atNextTick } from '@unitn-asa/deliveroo-js-core/reactivity/postponeAt.js';

/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOClockEvent.js').IOClockEvent} IOClockEvent */
/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOConfig.js').IOConfig} IOConfig */
/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IOGameOptions} IOGameOptions */
/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IONpcsOptions} IONpcsOptions */
/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IOParcelsOptions} IOParcelsOptions */
/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IOPlayerOptions} IOPlayerOptions */


/**
 * Apply JSON configuration to this instance
 * @param {IOGameOptions} json - Game configuration JSON
 */
export async function loadGameConfig(json) {

    // General configuration
    if (json.title) {
        config.GAME.title = json.title;
    }
    if (json.description) {
        config.GAME.description = json.description;
    }

    // Map configuration
    if (json.map?.width !== undefined || json.map?.height !== undefined || (json.map?.tiles && Array.isArray(json.map.tiles)) ) {
        config.GAME.map.width = json.map.width;
        config.GAME.map.height = json.map.height;
        config.GAME.map.tiles = json.map.tiles;
    }

    // NPCs configuration
    if (json.npcs && Array.isArray(json.npcs)) {
        config.GAME.npcs = json.npcs;
    }

    // Parcels configuration
    if (json.parcels?.generation_event) {
        config.GAME.parcels.generation_event = json.parcels.generation_event;
    }
    if (json.parcels?.decaying_event) {
        config.GAME.parcels.decaying_event = json.parcels.decaying_event;
    }
    if (json.parcels?.max !== undefined) {
        config.GAME.parcels.max = json.parcels.max;
    }
    if (json.parcels?.reward_avg !== undefined || json.parcels?.reward_variance !== undefined) {
        config.GAME.parcels.reward_avg = json.parcels.reward_avg;
        config.GAME.parcels.reward_variance = json.parcels.reward_variance;
    }

    // Plugins configuration: ids of plugins to load and start (discovered
    // from their manifests in src/plugins/)
    if (Array.isArray(json.plugins)) {
        config.GAME.plugins = json.plugins.filter((id) => typeof id === 'string');
    }

    // Missions script: consumed by the missions plugin when the game lists
    // it in plugins; a game without a missions field carries no missions
    // (the previous map's script is not inherited)
    config.GAME.missions = Array.isArray(json.missions) ? json.missions : [];

    // Player configuration
    if (json.player?.attributes !== undefined) {
        const seeds = json.player.attributes;
        if (typeof seeds === 'object' && seeds !== null && !Array.isArray(seeds)) {
            for (const [kind, value] of Object.entries(seeds)) {
                if (typeof value === 'number' || typeof value === 'string') {
                    config.GAME.player.attributes[kind] = value;
                }
            }
        }
    }
    if (json.player?.movement_duration !== undefined) {
        config.GAME.player.movement_duration = json.player.movement_duration;
    }
    if (json.player?.observation_distance !== undefined) {
        config.GAME.player.observation_distance = json.player.observation_distance;
    }
    if (json.player?.capacity !== undefined) {
        config.GAME.player.capacity = json.player.capacity;
    }

    // Energy plugin configuration
    if (json.energy !== undefined) {
        config.GAME.energy = {
            ...config.GAME.energy,
            ...json.energy
        };
    }

    // Emit configuration change events
    configEmitter.emit('GAME');

    // Log the loaded game configuration
    console.log("config.js loadGameConfig() GAME:", { ...config.GAME });

}



/**
 * @param {IOConfig} config 
 */
async function lazyLoading( config ) {

    // Load gameConfig as specified in args.GAME_FILE: the path of a game file, or the name of one of the games
    // of the assets package (e.g. empty_10)
    if (args.GAME_FILE) {
        try {
            const json = existsSync(args.GAME_FILE)
                ? JSON.parse(readFileSync(args.GAME_FILE, 'utf-8'))
                : await loadGame(args.GAME_FILE);
            loadGameConfig(json);
        } catch (err) {
            console.error(`config.js Cannot load game '${args.GAME_FILE}': not a file, and not one of the games:`, getGamesList().join(', '));
        }
    }
    // Load gameConfig by name as specified in args.GAME_NAME or process.env.GAME_NAME
    else if (process.env.GAME_NAME) {
        try {
            const json = await loadGame(process.env.GAME_NAME);
            loadGameConfig(json);
        } catch (err) {
            console.error('config.js Error loading from process.env.GAME_NAME', process.env.GAME_NAME);
        }
    }
    // Load a random game configuration
    else {
        // console.log('config.js No game configuration file specified. Trying a random game.');
        try {
            const list = getGamesList();
            const randomIndex = Math.floor( Math.random() * list.length );
            console.log('config.js Randomly selected game:', list[randomIndex]);
            const json = await loadGame( list[randomIndex] );
            loadGameConfig(json);
        } catch (err) {
            console.error('config.js Error loading random game configuration');
        }
    }

    // 5. Overwrite config with values specified as args
    if (args.AGENT_TIMEOUT !== undefined) {
        config.AGENT_TIMEOUT = args.AGENT_TIMEOUT;
    }
    if (args.BROADCAST_LOGS !== undefined) {
        config.BROADCAST_LOGS = args.BROADCAST_LOGS;
    }

    console.log("config.js lazyLoading() config:", { CLOCK: config.CLOCK, AGENT_TIMEOUT: config.AGENT_TIMEOUT, BROADCAST_LOGS: config.BROADCAST_LOGS });
    
}





/** @type {Number} */
export const PORT = args.PORT || Number(process.env.PORT) || 8080;


/** @type {IOConfig} */
export const config = {

    /** @type {Number} */
    CLOCK:          args.CLOCK   || Number(process.env.CLOCK)           || 50,
    
    /** @type {Number} */
    AGENT_TIMEOUT:                  Number(process.env.AGENT_TIMEOUT)   || 10000,
    
    /** @type {Boolean} */
    BROADCAST_LOGS:                 Boolean(process.env.BROADCAST_LOGS) || false,
    
    /** @type {IOGameOptions} */
    GAME:                           (process.env.GAME ? JSON.parse(process.env.GAME) : undefined)
                                                                        || {
        title: 'Default Game',
        description: 'Default game configuration',
        map: {
            width: 5,
            height: 6,
            tiles: [
                '1 1 1 1 1',
                '1 1 1 1 1',
                '↑ 0 3 3 ↓',
                '3 3 3 3 3',
                '3 3 5! 5 3',
                '0 2 2 2 0'
            ]
        },
        npcs: [
            {
                moving_event: 'frame',
                type: 'random',
                count: 1
            },
            {
                moving_event: 'frame',
                type: 'intelligent',
                count: 1
            }
        ],
        plugins: [],
        missions: [],
        parcels: {
            generation_event: '1s',
            decaying_event: '1s',
            max: 5,
            reward_avg: 30,
            reward_variance: 10,
        },
        player: {
            attributes: {},
            movement_duration: 50,
            observation_distance: 5,
            capacity: 5
        },
        energy: {
            initial: 100,
            move_cost: 1,
            pickup_cost: 1,
            putdown_cost: 1,
            recharge_event: '5s',
            recharge_amount: 10,
            batteries_generation_event: '5s'
        }
    }
};



/**
 * @typedef {{[K in keyof IOConfig]: IOConfig[K] []}} EventsMap
 */



/** @type {EventEmitter<EventsMap>} */
export const configEmitter = new EventEmitter( );



watchProperty( {
    target: config,
    key: 'GAME',
    callback: atNextTick( (target, key, value) => configEmitter.emit('GAME', config.GAME) )
} );
watchProperty( {
    target: config,
    key: 'AGENT_TIMEOUT',
    callback: atNextTick((target, key, value) => configEmitter.emit('AGENT_TIMEOUT', config.AGENT_TIMEOUT) )
} );
watchProperty( {
    target: config,
    key: 'BROADCAST_LOGS',
    callback: atNextTick((target, key, value) => configEmitter.emit('BROADCAST_LOGS', config.BROADCAST_LOGS) )
} );
watchProperty( {
    target: config,
    key: 'CLOCK',
    callback: atNextTick((target, key, value) => configEmitter.emit('CLOCK', config.CLOCK) )
} );



// initialize
await lazyLoading(config);
