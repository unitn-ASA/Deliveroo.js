import EventEmitter from 'events';
import { nextTick, yieldToEventLoop } from '../utils/scheduling.js';



/**
 * @typedef { import('@unitn-asa/deliveroo-js-sdk/types/IOClockEvent.js').IOClockEvent } IOClockEvent
 */



/**
 * @class Clock
 */
class Clock {

    /** @type {EventEmitter<{[K in IOClockEvent]: []}>} */
    #eventEmitter = new EventEmitter();

    #base; // ms per frame: 40ms are 25frame/s
    /** @type {boolean} */
    #simulated;
    /** @type {number} */
    #speed;
    /** Simulated clock only: advancing automatically */
    #running = false;
    /** Simulated clock only: pending timers, run by the tick that reaches their time @type {{ due: number, callback: () => void }[]} */
    #timers = [];
    #id;
    #ms = 0;
    #frame = 0;
    #startTime = 0;
    #isSynch = false;
    
    #ms1s = 0;
    #ms2s = 0;
    #ms5s = 0;
    #ms10s = 0;
    #ms1m = 0;
    #ms1h = 0;

    /**
     * A real clock ticks every `base` ms of wall-clock time. A simulated one has no timers at all: its time
     * only moves when it is advanced, one frame at a time with {@link Clock#step}, or automatically with
     * {@link Clock#start} at the chosen `speed`, up to as fast as the machine can go. Everything that waits
     * on the clock ({@link Clock#synch}, {@link Clock#sleep}) follows the simulated time.
     * @param {object} [options]
     * @param {number} [options.base=50] - Frame period in ms (50 = 20 frames/s)
     * @param {boolean} [options.simulated=false] - Simulated time instead of wall-clock time
     * @param {number} [options.speed=Infinity] - Simulated only: simulated seconds per real second when advancing automatically, 1 is real time, Infinity is as fast as possible
     * @param {boolean} [options.autostart] - Start advancing right away (default: yes for a real clock, no for a simulated one)
     */
    constructor ( { base = 50, simulated = false, speed = Infinity, autostart = ! simulated } = {} ) {
        this.#base = Number( base );
        this.#simulated = simulated;
        this.#speed = speed;
        // (node:77250) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 5001 frame listeners added to [EventEmitter]. Use emitter.setMaxListeners() to increase limit
        // (Use `node --trace-warnings ...` to show where the warning was created)
        this.#eventEmitter.setMaxListeners(0);
        if ( autostart )
            this.start();
    }

    /** @returns {boolean} true when time only moves when the clock is advanced */
    get simulated () { return this.#simulated; }

    /** @returns {boolean} true while the clock advances by itself */
    get running () { return this.#simulated ? this.#running : this.#id !== undefined; }

    /** Simulated only: simulated seconds per real second when advancing automatically (1 = real time, Infinity = as fast as possible) */
    get speed () { return this.#speed; }

    /** Milliseconds per frame. */
    get base () { return this.#base; }
    set speed ( value ) { this.#speed = Number( value ); }

    /**
     * Change the frame period, restarting the clock on the new period.
     * @param {number} base - Frame period in ms
     */
    setBase ( base ) {
        const wasRunning = this.running;
        this.#base = Number( base );
        this.stop();
        if ( wasRunning )
            this.start();
    }
    
    /**
     * @type {Number} ms
     */
    get ms () {
        return this.#ms;
    }

    /**
     * @type {Number} frame
     */
    get frame () {
        return this.#frame;
    }

    /**
     * Register a listener for a clock event. The Clock emits only the
     * IOClockEvent subset: configuration *_event fields carrying the
     * 'infinite' sentinel must be resolved by the caller (no listener).
     * @arg { IOClockEvent } event
     * @arg { function(...any) : void } cb
     */
    on ( event, cb ) {
        this.#eventEmitter.on( event, cb );
    }

    /**
     * @arg { IOClockEvent } event
     * @arg { function(...any) : void } cb
     * @returns {Promise<void>}
     */
    async once ( event, cb = undefined ) {
        if ( cb )
            this.#eventEmitter.once( event, cb );
        else
            return new Promise( res => this.#eventEmitter.once( event, res ) );
    }

    /**
     * @arg { IOClockEvent } event
     * @arg { function(...any) : void } cb
     */
    off ( event, cb ) {
        this.#eventEmitter.off( event, cb );
    }
    
    /** Stop advancing: the clock keeps its time, and start() resumes from it. */
    stop () {
        this.#running = false;
        clearInterval( this.#id );
        this.#id = undefined;
    }

    /** Start advancing: on wall-clock time, or for a simulated clock automatically at its `speed`. */
    start () {
        if ( this.running )
            return;
        this.#startTime = Date.now();

        // Align the periodic markers to the current time: on a restart #ms
        // keeps its accumulated value, so zeroed markers would fire every
        // periodic event (1s ... 1h) at once on the first tick.
        this.#ms1s = this.#ms;
        this.#ms2s = this.#ms;
        this.#ms5s = this.#ms;
        this.#ms10s = this.#ms;
        this.#ms1m = this.#ms;
        this.#ms1h = this.#ms;

        if ( this.#simulated ) {
            this.#running = true;
            this.#autoplay();
        }
        else
            this.#id = setInterval( () => this.#tick(), this.#base );
    }

    /**
     * Simulated clock: advance by a number of frames, letting everything waiting on the clock run after each one.
     * @param {number} [frames=1]
     * @returns {Promise<number>} the simulated ms reached
     */
    async step ( frames = 1 ) {
        if ( ! this.#simulated )
            throw new Error( 'Clock.step() is only available on a simulated clock' );
        for ( let i = 0; i < frames; i++ ) {
            this.#tick();
            await yieldToEventLoop();
        }
        return this.#ms;
    }

    /** Simulated clock, running: one frame per turn at the wanted speed. */
    async #autoplay () {
        let due = Date.now();
        while ( this.#running ) {
            await this.step();
            if ( Number.isFinite( this.#speed ) && this.#speed > 0 ) {
                due += this.#base / this.#speed;
                const wait = due - Date.now();
                if ( wait > 0 )
                    await new Promise( resolve => setTimeout( resolve, wait ) );
            }
            else
                due = Date.now();
        }
    }

    /** One frame: move the time, resolve the sleeps that are due, emit the frame and periodic events. */
    #tick () {

        this.#isSynch = true;
        this.#ms += this.#base;
        this.#frame += 1;

        // timers of a simulated clock whose time has come, in the order they were set
        if ( this.#timers.length > 0 ) {
            const due = this.#timers.filter( timer => timer.due <= this.#ms );
            this.#timers = this.#timers.filter( timer => timer.due > this.#ms );
            due.forEach( timer => timer.callback() );
        }

        // always emit frame event
        this.#eventEmitter.emit( 'frame' );

        if ( this.#ms - this.#ms1s >= 1000 ) {
            this.#ms1s = this.#ms;
            this.#eventEmitter.emit( '1s' );

            if ( this.#ms - this.#ms2s >= 2000 ) {
                this.#ms2s = this.#ms;
                this.#eventEmitter.emit( '2s' );

                if ( this.#ms - this.#ms5s >= 5000 ) {
                    this.#ms5s = this.#ms;
                    this.#eventEmitter.emit( '5s' );

                    if ( this.#ms - this.#ms10s >= 10000 ) {
                        this.#ms10s = this.#ms;
                        this.#eventEmitter.emit( '10s' );

                        if ( this.#ms - this.#ms1m >= 60000 ) {
                            this.#ms1m = this.#ms;
                            this.#eventEmitter.emit( '1m' );

                            if ( this.#ms - this.#ms1h >= 3600000 ) {
                                this.#ms1h = this.#ms;
                                this.#eventEmitter.emit( '1h' );
                            }
                        }
                    }
                }
            }
        }

        // Esegui immediatamente dopo che l'attuale ciclo di eventi è completato
        nextTick( () => {
            this.#isSynch = false;
        } );

        // Esegui immediatamente dopo che l'attuale ciclo di eventi è completato
        nextTick( () => {
            this.#isSynch = false;
        } );

    }

    /**
     * Run a callback after a delay of clock time: wall-clock for a real clock, simulated for a simulated one.
     * A simulated timer set for a delay of 0 or less runs at the next tick.
     * @param {() => void} callback
     * @param {number} delay - ms
     * @returns {any} a handle for {@link Clock#clearTimeout}; a real clock returns the native timer
     */
    setTimeout ( callback, delay ) {
        if ( ! this.#simulated )
            return setTimeout( callback, delay );
        const timer = { due: this.#ms + Math.max( 0, Number( delay ) || 0 ), callback };
        this.#timers.push( timer );
        return timer;
    }

    /**
     * Cancel a timer set with {@link Clock#setTimeout}.
     * @param {any} handle
     */
    clearTimeout ( handle ) {
        if ( ! this.#simulated )
            return clearTimeout( handle );
        this.#timers = this.#timers.filter( timer => timer !== handle );
    }

    /**
     * Wait for a delay of clock time: wall-clock for a real clock, simulated for a simulated one.
     * @param {number} delay - ms
     * @param {AbortSignal} [signal] - resolves right away when aborted
     * @returns {Promise<void>}
     */
    sleep ( delay, signal ) {
        if ( signal?.aborted || ( this.#simulated && ! ( delay > 0 ) ) )
            return Promise.resolve();
        return new Promise( resolve => {
            const timer = this.setTimeout( () => { signal?.removeEventListener( 'abort', abort ); resolve(); }, delay );
            const abort = () => { this.clearTimeout( timer ); resolve(); };
            signal?.addEventListener( 'abort', abort, { once: true } );
        } );
    }

    /**
     * Synchronize with the clock. Returns a promise that resolves when the clock has reached at least the specified delay in frames since the last synchronization point.
     * @param {number} frames - minimum delay in frames to wait before resolving - 0 means wait for the next frame, 1 means wait for the next frame after the next, etc.
     * @returns {Promise<number>} ms
     */
    async synchFrame ( frames = 0 ) {

        if ( ! this.#isSynch )
            await new Promise( res => this.#eventEmitter.once('frame', ()=>res()) );

        const initialFrame = this.#frame;
        while ( frames > ( this.#frame - initialFrame ) ) {
            await new Promise( res => this.#eventEmitter.once('frame', ()=>res()) )
        }

        return this.#ms;

    }

    /**
     * Synchronize with the clock and then delay.
     * Returns a promise that resolves in a 'delay' time after the current frame
     * @param {number} delay - minimum delay in ms to wait before resolving
     * @returns {Promise<void>}
     */
    async synch ( delay = 0 ) {
        
        // const t0 = Date.now();
        if ( ! this.#isSynch )
            await new Promise( res => this.#eventEmitter.once('frame', ()=>res()) );
        
        // const t1 = Date.now();
        await this.sleep( delay );
        
        // const t2 = Date.now();
        // console.log( `Clock.synch() - clock:${this.#base} delay:${delay}ms, ${t1 - t0}ms + ${t2 - t1}ms` );

    }

}



export default Clock;