import Tile from './Tile.js';
import Agent from './Agent.js';
import Parcel from './Parcel.js';
import Crate from './Crate.js';
import Xy from './Xy.js';
import EventEmitter from 'events';
import Identity from './Identity.js';
import { ActionHooks } from './actions/ActionHooks.js';
import AgentsLayer from './AgentsLayer.js';
import ParcelsLayer from './ParcelsLayer.js';
import CratesLayer from './CratesLayer.js';
import TilesLayer from './TilesLayer.js';
import RewardDecayingSystem from '../systems/RewardDecayingSystem.js';
import MapLoadingSystem from '../systems/MapLoadingSystem.js';
import { atNextTick } from '../reactivity/postponeAt.js';
import StandardMovementComponent from '../agentComponents/movement/StandardMovementComponent.js';
import ParcelCarrierComponent from '../agentComponents/ParcelCarrierComponent.js';

// Shared reward policy system for parcel creation and decay
const rewardDecayingSystem = new RewardDecayingSystem();
// Shared map loading utility (stateless; grid passed per call)
const mapLoadingSystem = new MapLoadingSystem();

/** @typedef {import("@unitn-asa/deliveroo-js-sdk/types/IOTile.js").IOTileType} IOTileType */


// @typedef {{tiles:[Map<String,Tile>], agents:[Map<String, Agent>], parcels:[Map<String, Parcel>}]} EventsMap

/**
 * @class Grid
 */
/** @typedef {{mapLoaded: [Grid], rulesChanged: []}} GridLifecycleEvents - `rulesChanged`: the game rules were replaced, whoever caches something derived from them must read it again */

/**
 * The game the grid plays: its options, read live on every use. The server keeps them in a configuration
 * object an admin can replace while the game runs, so nothing may keep a copy: `player` and `parcels`
 * are required by the grid itself, the other options (`npcs`, `energy`, `missions`, `plugins`…) by
 * the plugins that use them.
 * @typedef {Pick<import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IOGameOptions, 'player' | 'parcels'>
 *     & Partial<Omit<import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IOGameOptions, 'player' | 'parcels'>>} GridRules
 */


class Grid {

    /** @type {EventEmitter<GridLifecycleEvents>} */
    #emitter = new EventEmitter();
    /** @returns {EventEmitter<GridLifecycleEvents>} */
    get emitter() { return this.#emitter; }

    /** @type {Map<string, {layer: import('./SpatialLayer.js').default, listener: (event: any) => void}>} */
    #entityLayers = new Map();
    /** @type {Set<(event: any) => void>} */
    #entityLayerListeners = new Set();



    /** @type {TilesLayer} */
    #tiles;
    get tiles() { return this.#tiles; }



    /** @type {AgentsLayer} */
    #agents;
    get agents() { return this.#agents; }



    /** @type {ParcelsLayer} */
    #parcels;
    get parcels() { return this.#parcels; }



    /** @type {CratesLayer} */
    #crates;
    get crates() { return this.#crates; }



    /** @type {import('./Clock.js').default} */
    #clock;
    /** The clock that drives everything time-dependent in this world. */
    get clock() { return this.#clock; }

    /** @type {GridRules} */
    #rules;
    /** The rules of the game: player and parcels options, read live. @returns {GridRules} */
    get rules() { return this.#rules; }

    /** @type {ActionHooks} */
    #actionHooks = new ActionHooks();
    /** The action pipeline of this world: plugins hook before and after the moves, pickups and putdowns. */
    get actionHooks() { return this.#actionHooks; }

    /** @type {() => number} */
    #random;
    /** Source of randomness in [0, 1), `Math.random` unless a seeded one is given. */
    get random() { return this.#random; }

    /**
     * @constructor Grid
     * @param {string[]} map - Fixed-width map rows stored top-to-bottom
     * @param {object} options
     * @param {import('./Clock.js').default} options.clock - Clock driving the world: movement durations, parcel decay, sensing frames
     * @param {GridRules} options.rules - Game rules, read live
     * @param {() => number} [options.random] - Random numbers in [0, 1), for reproducible games
     */
    constructor ( map = new Array(10).fill('0 '.repeat(9) + '0'), { clock, rules, random = Math.random } = /** @type {any} */ ({}) ) {
        if ( ! clock || ! rules )
            throw new Error( 'Grid needs a clock and the game rules: new Grid( map, { clock, rules } )' );
        this.#clock = clock;
        this.#rules = rules;
        this.#random = random;
        this.#emitter.setMaxListeners(0);

        this.#tiles = new TilesLayer();
        this.#agents = new AgentsLayer(this);
        this.#parcels = new ParcelsLayer();
        this.#crates = new CratesLayer();

        this.loadMap( map );

    }

    /**
     * @param {string[]} tiles - Fixed-width map rows stored top-to-bottom
     */
    loadMap ( tiles ) {
        // Use MapLoadingSystem to handle map loading
        const result = mapLoadingSystem.loadMap(this, tiles);

        if (!result.success) {
            console.error('Grid.js loadMap(tiles) failed:', result.error);
            return;
        }

        // Let plugins resync their own world objects with the loaded map
        this.#emitter.emit('mapLoaded', this);
    }

    /**
     * @function setTile
     * @param {Xy} xy
     * @param {IOTileType} type
     * @returns {Tile}
     */
    setTile ( xy, type ) {

        var tile = this.#tiles.getOneByXy( xy );
        if ( tile ) {
            tile.type = type;
        } else {
            tile = this.#tiles.create( xy, type )
            
        }

        // Create crates on tiles ending "!"
        if ( type && type.toString().endsWith('!') ) {
            const baseType = /** @type {IOTileType} */ (type.toString().slice(0, -1)); // Remove the "!"
            this.createCrate( xy );
        }

        return tile;
    }

    /**
     * @type {function( Identity ): Agent}
     */
    createAgent ( identity ) {

        // Seed the observable attributes from the game configuration. They
        // are set before the layer 'added' event, so provider plugins
        // observe them (and adopt seeded values they manage).
        const seeds = Object.entries(this.#rules.player.attributes ?? {})
            .map( ( [kind, value] ) => ( { kind, value } ) );
        // movement_mode is just a seeded attribute: default to standard so
        // provider plugins can react to deviations from it
        if ( ! seeds.some( ( { kind } ) => kind === 'movement_mode' ) ) {
            seeds.push( { kind: 'movement_mode', value: 'standard' } );
        }
        // warnings counts invalid client actions (Agent.addWarning): seeded
        // so the attribute always exists and is sensed from the start
        if ( ! seeds.some( ( { kind } ) => kind === 'warnings' ) ) {
            seeds.push( { kind: 'warnings', value: 0 } );
        }

        // Create agent using factory, it is automatically registered in spatial registry
        var agent = this.#agents.create(identity, seeds);

        // Core default components: they register commands on agent.commands.
        // The standard movement is the self-healing default of the 'move'
        // slot; mode provider plugins displace it attribute-driven.
        agent.attachComponent(new StandardMovementComponent());
        agent.attachComponent(new ParcelCarrierComponent());

        // Initial position
        let tiles_unlocked =
            Array.from( this.#tiles.getIterator() )
            // walkable
            .filter( t => t.walkable )
            // not locked
            .filter( t => ! t.locked )
        if ( tiles_unlocked.length > 0 ) {
            // Pick a random tile among unlocked and walkable tiles
            const tile = tiles_unlocked.at( Math.floor( this.#random() * tiles_unlocked.length - 0.001 ) );
            // Lock the tile
            tile.lock();
            // Set agent position
            agent.xy = tile.xy;
        }
        else {
            console.warn('Grid.createAgent(): No tiles available, agent created without position.');
        }

        return agent;
    }



    /**
     * @type {function(Xy): Parcel}
     */
    createParcel ( xy ) {
        var tile = this.#tiles.getOneByXy( xy );
        if ( ! tile || ! tile.walkable )
            return undefined;

        // Initial reward is computed here via the reward system, keeping Parcel agnostic of reward policy.
        var parcel = this.#parcels.create( xy, null, rewardDecayingSystem.calculateReward( this.#rules.parcels, this.#random ) );

        parcel.emitter.once( 'expired', (...args) => {
            parcel.delete();
        } );


        
        // Carrier following logic: when parcel is picked up, it should follow the carrier's position; when dropped, it should stop following
        const carrierListener = (xy) => {
            if ( parcel.carriedBy ) parcel.xy = parcel.carriedBy.xy;
        };
        /** @type {Agent} */
        var lastCarrier = null;
        parcel.emitter.on( 'carriedBy', atNextTick( () => {
            // Unsubscribe from last carrier xy changes
            lastCarrier?.emitter?.off( 'xy', carrierListener );
            // Subscribe to new carrier xy changes
            parcel.carriedBy?.emitter?.on( 'xy', carrierListener );
            // Update parcel position to carrier position immediately
            carrierListener( parcel.xy );
            // Update last carrier reference
            lastCarrier = parcel.carriedBy;
        } ) );
        // Ensure we unsubscribe from carrier xy changes when parcel is deleted to prevent memory leaks
        parcel.emitter.once( 'deleted', () => {
            // Unsubscribe from carrier xy changes
            lastCarrier?.emitter?.off( 'xy', carrierListener );
        } );



        // Set up decay listener on clock, delegating reward policy to the
        // system. 'infinite' is not a clock event: it means parcels never
        // decay, so no listener is registered at all
        const decaying_event = this.#rules.parcels.decaying_event;
        if (decaying_event !== 'infinite') {
            const decayListener = () => rewardDecayingSystem.decayParcel(parcel);
            this.#clock.on(decaying_event, decayListener);
            // Ensure we unsubscribe from clock events when parcel is deleted to prevent memory leaks
            parcel.emitter.once( 'deleted', () => {
                this.#clock.off(decaying_event, decayListener);
            } );
        }



        // Emit expire when reward reaches 0: done inside Parcel.js

        return parcel;
    }



    /**
     * @type {function(Xy): Crate}
     */
    createCrate ( xy ) {
        var tile = this.#tiles.getOneByXy( xy );
        if ( ! tile || ! tile.walkable )
            return undefined;

        var crate = this.#crates.create( xy );

        return crate;
    }



    /**
     * @type {function(): void}
     */
    restart() {
        // console.log('Grid is restarting...');

        // Clean up agents
        for ( const agent of this.#agents.getIterator() ) {
            agent.delete();
        }

        // Clean up parcels
        for ( const parcel of this.#parcels.getIterator() ) {
            parcel.delete();
        }

        // Clean up crates
        for ( const crate of this.#crates.getIterator() ) {
            crate.delete();
        }

        // Let plugins resync their own world objects with the current map
        this.#emitter.emit('mapLoaded', this);

    }

    registerEntityLayer(layer) {
        if (this.#entityLayers.has(layer.id)) throw new Error(`Grid: layer '${layer.id}' is already registered`);
        const listener = (event) => this.#notifyEntityLayerListeners(event);
        layer.onChanged(listener);
        this.#entityLayers.set(layer.id, { layer, listener });
        this.#notifyEntityLayerListeners({ layer, object: null, type: 'added' });
    }

    unregisterEntityLayer(id) {
        const entry = this.#entityLayers.get(id);
        if (!entry) return false;
        entry.layer.offChanged(entry.listener);
        this.#entityLayers.delete(id);
        this.#notifyEntityLayerListeners({ layer: entry.layer, object: null, type: 'removed' });
        return true;
    }

    getEntityLayers() { return Array.from(this.#entityLayers.values(), ({ layer }) => layer); }

    onEntityLayerChanged(callback) { this.#entityLayerListeners.add(callback); }
    offEntityLayerChanged(callback) { this.#entityLayerListeners.delete(callback); }
    #notifyEntityLayerListeners(event) {
        for (const callback of this.#entityLayerListeners) callback(event);
    }

}


export default Grid;
