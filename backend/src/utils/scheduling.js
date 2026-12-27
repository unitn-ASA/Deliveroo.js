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
