import { EventEmitter } from 'events';
import Identity from '../core/Identity.js';
import { CommunicationsHub } from './CommunicationsHub.js';
import { emitMapAndTiles } from './emitMapAndTiles.js';
import { emitSensing } from './emitSensing.js';
import { handleActions } from './handleActions.js';
import { handleCommunications } from './handleCommunications.js';
import { disconnectWhenTooManyWarnings } from './disconnectWhenTooManyWarnings.js';

/**
 * One end of an in-memory connection. It looks like the Socket.io sockets the SDK speaks to
 * (`on`, `once`, `off`, `emit`, `timeout().emitWithAck()`), but nothing leaves the process.
 * Events are delivered asynchronously, like on a network, and acknowledgements work as usual.
 */
class MemorySocket {

    #events = new EventEmitter();
    /** @type {MemorySocket|undefined} */
    peer;
    connected = true;
    #clock;

    /** @param {string} id @param {import('../core/Clock.js').default} clock */
    constructor ( id, clock ) {
        this.id = id;
        this.#clock = clock;
        this.#events.setMaxListeners( 0 );
    }

    on ( event, listener ) { this.#events.on( event, listener ); return this; }
    once ( event, listener ) { this.#events.once( event, listener ); return this; }
    off ( event, listener ) { this.#events.off( event, listener ); return this; }
    removeAllListeners ( event ) { this.#events.removeAllListeners( event ); return this; }

    /** Deliver an event to this end (what the peer's `emit` does). */
    receive ( event, args ) {
        if ( this.connected )
            this.#events.emit( event, ...args );
    }

    emit ( event, ...args ) {
        const peer = this.peer;
        if ( ! this.connected || ! peer ) return this;
        queueMicrotask( () => peer.receive( event, args ) );
        return this;
    }

    /**
     * Same as Socket.io: the returned object emits with a deadline, measured on the game clock.
     * @param {number} ms
     */
    timeout ( ms ) {
        const emit = ( event, ...args ) => {
            const callback = args.pop();
            let done = false;
            const timer = this.#clock.setTimeout( () => {
                if ( done ) return;
                done = true;
                callback( new Error( 'operation has timed out' ) );
            }, ms );
            this.emit( event, ...args, ( ...response ) => {
                if ( done ) return;
                done = true;
                this.#clock.clearTimeout( timer );
                callback( null, ...response );
            } );
            return true;
        };
        return {
            emit,
            emitWithAck: ( event, ...args ) => new Promise( ( resolve, reject ) =>
                emit( event, ...args, ( err, response ) => err ? reject( err ) : resolve( response ) ) )
        };
    }

    connect () { return this; }

    disconnect () {
        if ( ! this.connected ) return this;
        const peer = this.peer;
        this.#events.emit( 'disconnect', 'io client disconnect' );
        this.connected = false;
        if ( peer?.connected )
            queueMicrotask( () => peer.#closed( 'client namespace disconnect' ) );
        return this;
    }

    #closed ( reason ) {
        if ( ! this.connected ) return;
        this.#events.emit( 'disconnect', reason );
        this.connected = false;
    }

}

/**
 * The server end: the Socket.io server socket API the connection handlers use
 * (`DjsServerSocket` in the SDK), over rooms kept by the {@link MemoryServer}.
 */
class MemoryServerSocket extends MemorySocket {

    /** @type {Set<string>} */
    rooms = new Set();
    #server;

    /** @param {string} id @param {MemoryServer} server */
    constructor ( id, server ) {
        super( id, server.clock );
        this.#server = server;
    }

    async join ( room ) { this.rooms.add( room ); }

    /** Sockets in a room, this one excluded (Socket.io `socket.to(room)`). */
    to ( room ) {
        const others = () => [ ...this.#server.sockets ].filter( s => s !== this && s.connected && s.rooms.has( room ) );
        return {
            emit: ( event, ...args ) => { others().forEach( s => s.emit( event, ...args ) ); return true; },
            fetchSockets: async () => others()
        };
    }

    get broadcast () {
        return { emit: ( event, ...args ) => {
            for ( const s of this.#server.sockets )
                if ( s !== this && s.connected ) s.emit( event, ...args );
            return true;
        } };
    }

    // The same shorthands as DjsServerSocket

    on ( event, listener ) {
        return super.on( event, ( ...args ) => {
            try { return listener.apply( this, args ); }
            catch ( error ) { console.error( `WARN Socket ${this.id} on( ${String( event )} ).`, error ); }
        } );
    }
    onDisconnect ( callback ) { super.on( 'disconnect', callback ); }
    emitConfig ( config ) { this.emit( 'config', config ); }
    emitMap ( width, height, tiles ) { this.emit( 'map', width, height, tiles ); }
    emitTile ( { x, y, type } ) { this.emit( 'tile', { x, y, type } ); }
    emitSensing ( sensing ) { this.emit( 'sensing', sensing ); }
    onMove ( callback ) { super.on( 'move', callback ); }
    onPickup ( callback ) { super.on( 'pickup', callback ); }
    onPutdown ( callback ) { super.on( 'putdown', callback ); }
    onAction ( callback ) { super.on( 'action', callback ); }
    onSay ( callback ) { super.on( 'say', callback ); }
    onAsk ( callback ) { super.on( 'ask', callback ); }
    onShout ( callback ) { super.on( 'shout', callback ); }
    emitMsg ( fromId, fromName, toId, msg ) { this.to( 'agent:' + toId ).emit( 'msg', fromId, fromName, msg ); }
    broadcastMsg ( fromId, fromName, msg ) { this.broadcast.emit( 'msg', fromId, fromName, msg ); }

    /** Ask an agent and wait for its reply, 'timeout' after a second of game time. */
    async emitAsk ( fromId, fromName, toId, msg ) {
        const sockets = await this.to( 'agent:' + toId ).fetchSockets();
        if ( sockets.length === 0 ) return 'timeout';
        return Promise.race( sockets.map( s =>
            new Promise( resolve => s.timeout( 1000 ).emit( 'msg', fromId, fromName, msg, ( err, response ) => resolve( err ? 'timeout' : response ) ) )
        ) );
    }

}

/**
 * An in-process stand-in for the Socket.io server, for a game running without a network
 * (a simulator, a browser tab, a test). Each {@link MemoryServer#connect} gives a client socket that
 * speaks the same protocol as the real server: the SDK client wraps it with `DjsClientSocket.enhance()`
 * and an agent written with the SDK plays unchanged.
 *
 * The server end is wired with the same handlers as the Socket.io server (map and tiles, sensing,
 * actions, say/ask/shout), so the two cannot drift apart.
 */
class MemoryServer {

    /** @type {Set<MemoryServerSocket>} */
    sockets = new Set();
    #sequence = 0;

    /**
     * @param {object} options
     * @param {import('../core/Grid.js').default} options.grid
     * @param {CommunicationsHub} [options.communications] bus shared with plugins (a private one by default)
     * @param {number} [options.agentTimeout=10000] ms of game time an agent without connections stays in the game
     * @param {(entry: {type: 'join', agent: string, name: string} | {type: 'event', agent: string, event: string, args: any[]}) => void} [options.record]
     *   told of every player joining and every action sent, to build an action log
     */
    constructor ( { grid, communications = new CommunicationsHub(), agentTimeout = 10000, record } ) {
        this.record = record;
        this.grid = grid;
        this.communications = communications;
        this.agentTimeout = agentTimeout;
        communications.on( 'announce', ( { fromId, fromName, msg } ) => {
            for ( const s of this.sockets ) s.emit( 'msg', fromId, fromName, msg );
        } );
    }

    get clock () { return this.grid.clock; }

    /**
     * Connect a player. Wrap the returned socket with `DjsClientSocket.enhance()` in the same turn:
     * the server side greets it (token, config, map, sensing) one microtask later.
     *
     * @param {{id?: string, name: string, teamId?: string, teamName?: string}} player
     * @returns {MemorySocket} the client socket
     */
    connect ( { id, name, teamId, teamName } ) {
        const identity = new Identity( id ?? `mem-${name}`, name, teamId ?? `team-${name}`, teamName ?? name, 'user' );

        const serverId = `mem-${++this.#sequence}`;
        const server = new MemoryServerSocket( serverId, this );
        const client = new MemorySocket( serverId + '-client', this.clock );
        server.peer = client;
        client.peer = server;
        this.sockets.add( server );
        server.onDisconnect( () => this.sockets.delete( server ) );

        this.record?.( { type: 'join', agent: identity.id, name: identity.name } );
        queueMicrotask( () => this.#greet( server, identity ) );
        return client;
    }

    async #greet ( socket, identity ) {
        const grid = this.grid;
        socket.emit( 'token', 'memory' );
        socket.emitConfig( { CLOCK: this.clock.base, AGENT_TIMEOUT: this.agentTimeout, BROADCAST_LOGS: false, GAME: grid.rules } );
        emitMapAndTiles( socket, grid );
        handleCommunications( socket, identity, this.communications );

        await socket.join( 'agent:' + identity.id );
        await socket.join( 'team:' + identity.teamId );

        const me = grid.agents.get( identity.id ) || grid.createAgent( identity );
        if ( ! me ) { socket.disconnect(); return; }
        me.sensor.turnOn();

        this.#deleteAgentWhenNoConnectionsLeft( socket, me );
        disconnectWhenTooManyWarnings( socket, me );
        emitSensing( socket, me );
        handleActions( socket, me );
        if ( this.record ) {
            for ( const event of [ 'move', 'pickup', 'putdown', 'action' ] )
                socket.on( event, ( ...args ) => this.record?.( {
                    type: 'event', agent: identity.id, event, args: args.filter( a => typeof a !== 'function' )
                } ) );
        }
    }

    #deleteAgentWhenNoConnectionsLeft ( socket, agent ) {
        socket.onDisconnect( async () => {
            const left = async () => ( await socket.to( 'agent:' + agent.id ).fetchSockets() ).length;
            if ( await left() !== 0 || ! agent.xy ) return;
            agent.sensor.turnOff();
            this.clock.setTimeout( async () => {
                if ( await left() === 0 && agent.xy ) agent.delete();
            }, this.agentTimeout );
        } );
    }

    /** Disconnect everybody. */
    close () {
        for ( const s of [ ...this.sockets ] ) s.disconnect();
    }

}

export { MemoryServer, MemorySocket, MemoryServerSocket };
export default MemoryServer;
