/**
 * Scheduling primitives that exist in Node.js and in browsers.
 *
 * In Node.js they are the real `process.nextTick` and `setImmediate`, so the
 * ordering the server has always had is unchanged; elsewhere they fall back
 * to `queueMicrotask` and `setTimeout(…, 0)`.
 */

/**
 * Run a callback as soon as the current operation completes, before promise callbacks in Node.js.
 * @param {() => void} callback
 */
export const nextTick = typeof process !== 'undefined' && typeof process.nextTick === 'function'
    ? callback => process.nextTick( callback )
    : callback => queueMicrotask( callback );

/**
 * Run a callback after the pending I/O events.
 * @param {() => void} callback
 */
export const setImmediateOrTimeout = typeof setImmediate === 'function'
    ? callback => setImmediate( callback )
    : callback => setTimeout( callback, 0 );

/** @type {Array<() => void>} */
const yielding = [];
/** @type {MessagePort | undefined} */
let yieldPort;

/**
 * Let the event loop turn once, so every promise continuation and pending I/O callback runs.
 * `setImmediate` in Node.js, a message in browsers (a `setTimeout(…, 0)` there waits at least 4 ms
 * once nested), `setTimeout` anywhere else.
 * @returns {Promise<void>}
 */
export function yieldToEventLoop() {
    if ( typeof setImmediate === 'function' )
        return new Promise( resolve => setImmediate( resolve ) );
    if ( typeof MessageChannel === 'function' ) {
        if ( ! yieldPort ) {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => yielding.shift()?.();
            yieldPort = channel.port2;
        }
        return new Promise( resolve => { yielding.push( resolve ); yieldPort.postMessage( 0 ); } );
    }
    return new Promise( resolve => setTimeout( resolve, 0 ) );
}
