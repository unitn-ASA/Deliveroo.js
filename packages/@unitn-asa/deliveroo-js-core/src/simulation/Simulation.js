import Clock from '../core/Clock.js';
import Grid from '../core/Grid.js';
import { MemoryServer } from '../connection/MemoryServer.js';
import { seededRandom } from './seededRandom.js';

/**
 * @typedef {object} ActionLogEntry
 * @property {number} frame frame of the clock when it happened
 * @property {string} agent id of the agent
 * @property {'join'|'event'} type
 * @property {string} [name] player name (join)
 * @property {string} [event] socket event (move, pickup, putdown, action)
 * @property {any[]} [args] arguments of the event, acknowledgement excluded
 */

/**
 * @typedef {object} ActionLog
 * @property {1} version
 * @property {any} game the game options the world was built from
 * @property {number} seed seed of the random numbers of the world
 * @property {number} base ms per frame
 * @property {number} frames frames played when the log was taken
 * @property {ActionLogEntry[]} entries
 */

/**
 * A lite game: the map, the agents and the parcels spawning on the spawner tiles, on a simulated clock,
 * with a {@link MemoryServer} to connect agents to. It needs no Node.js API, so it runs in a browser tab.
 * (Plugins, NPCs and missions are part of the backend `createGame()`.)
 *
 * Everything that happens in the world follows from the game, the seed and what the agents do, so
 * the {@link Simulation#log action log} of a match is enough to {@link Simulation.replay replay} it.
 */
export class Simulation {

    /** @type {ActionLogEntry[]} */
    #entries = [];
    #spawning = null;
    #tick = () => this.#spawnAndSchedule();
    #stopped = false;

    /**
     * @param {object} options
     * @param {any} options.game game options as loaded from a game file (`map.tiles`, `player`, `parcels`…)
     * @param {number} [options.seed=1] seed of the random numbers
     * @param {Clock} [options.clock] a simulated clock (default: a new one, 50 ms per frame)
     * @param {number} [options.agentTimeout=10000] ms of game time before an agent without connections leaves
     */
    constructor ( { game, seed = 1, clock = new Clock( { simulated: true } ), agentTimeout = 10000 } ) {
        this.game = game;
        this.seed = seed;
        this.clock = clock;
        this.grid = new Grid( game.map.tiles, { clock, rules: game, random: seededRandom( seed ) } );
        this.server = new MemoryServer( {
            grid: this.grid,
            agentTimeout,
            record: entry => this.#entries.push( { frame: clock.frame, ...entry } ),
        } );
        this.#spawnAndSchedule();
    }

    /**
     * Connect a player. Wrap the socket with `DjsClientSocket.enhance()` to use the SDK on it.
     * @param {{name: string, id?: string, teamId?: string, teamName?: string}} player
     */
    connect ( player ) {
        return this.server.connect( { ...player, id: player.id ?? `mem-${player.name}` } );
    }

    /** What happened so far, enough to replay the match. @returns {ActionLog} */
    get log () {
        return {
            version: 1,
            game: this.game,
            seed: this.seed,
            base: this.clock.base,
            frames: this.clock.frame,
            entries: this.#entries.map( e => ( { ...e } ) ),
        };
    }

    /** Advance the simulated time. @param {number} [frames=1] */
    async step ( frames = 1 ) {
        await this.clock.step( frames );
    }

    /** Let the game advance by itself, `speed` times faster than real time (default: as fast as possible). @param {number} [speed] */
    start ( speed = this.clock.speed ) {
        this.clock.speed = speed;
        this.clock.start();
    }

    stop () { this.clock.stop(); }

    /** Disconnect everybody and stop the spawner and the clock. */
    dispose () {
        this.#stopped = true;
        if ( this.#spawning ) this.clock.off( this.#spawning, this.#tick );
        this.server.close();
        this.clock.stop();
    }

    /**
     * Play a log again, from the first frame to the last one.
     *
     * @param {ActionLog} log
     * @param {object} [options]
     * @param {number} [options.until] stop at this frame instead of the logged end
     * @param {(sim: Simulation, socket: any, entry: ActionLogEntry) => void} [options.onJoin] called with each socket that joins
     * @returns {Promise<Simulation>} the simulation, at the end of the match
     */
    static async replay ( log, { until = log.frames, onJoin } = {} ) {
        const sim = new Simulation( { game: log.game, seed: log.seed, clock: new Clock( { base: log.base, simulated: true } ) } );
        const sockets = new Map();
        const entries = log.entries;
        let next = 0;
        while ( sim.clock.frame < until ) {
            const frame = sim.clock.frame;
            const due = [];
            while ( next < entries.length && entries[next].frame <= frame ) due.push( entries[next++] );
            // players first: they are greeted a few microtasks later, and their first action can come in the same frame
            for ( const entry of due.filter( e => e.type === 'join' ) ) {
                const socket = sim.connect( { id: entry.agent, name: entry.name ?? entry.agent } );
                sockets.set( entry.agent, socket );
                onJoin?.( sim, socket, entry );
            }
            await settle();
            for ( const entry of due.filter( e => e.type === 'event' ) )
                sockets.get( entry.agent )?.emit( /** @type {string} */ ( entry.event ), ...( entry.args ?? [] ) );
            await settle();
            await sim.step();
        }
        return sim;
    }

    #spawnAndSchedule () {
        if ( this.#stopped ) return;
        this.#spawnParcel();
        const event = this.grid.rules.parcels.generation_event;
        if ( event === 'infinite' ) return;
        this.#spawning = event;
        this.clock.once( event, this.#tick );
    }

    #spawnParcel () {
        const grid = this.grid;
        if ( grid.parcels.getSize() >= grid.rules.parcels.max ) return;
        const taken = new Set( Array.from( grid.parcels.getIterator() ).map( p => `${p.x},${p.y}` ) );
        const free = Array.from( grid.tiles.getIterator() ).filter( t => t.parcelSpawner && !taken.has( `${t.x},${t.y}` ) );
        const tile = free.at( Math.floor( grid.random() * free.length ) );
        if ( tile?.xy ) grid.createParcel( tile.xy );
    }

}

/** Let the connection handlers run: a few microtasks are enough for a greeting or a delivery. */
async function settle () {
    for ( let i = 0; i < 10; i++ ) await Promise.resolve();
}

export default Simulation;
