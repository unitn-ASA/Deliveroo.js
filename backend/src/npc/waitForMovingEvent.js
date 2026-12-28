/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IONpcsOptions} IONpcsOptions */

/**
 * Wait for the configured NPC moving event. The 'infinite' sentinel is not
 * a clock event: it parks the NPC forever (it never moves again).
 * @param {IONpcsOptions['moving_event']} movingEvent
 * @param {import('@unitn-asa/deliveroo-js-core/core/Clock.js').default} clock
 * @param {AbortSignal} [signal] - ends the wait right away when aborted (the NPC is stopping)
 * @returns {Promise<void>}
 */
function waitForMovingEvent(movingEvent, clock, signal) {
    return new Promise((res) => {
        if (signal?.aborted) return res();
        const onAbort = () => {
            if (movingEvent !== 'infinite') clock.off(movingEvent, onEvent);
            res();
        };
        const onEvent = () => {
            signal?.removeEventListener('abort', onAbort);
            res();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        if (movingEvent !== 'infinite') clock.once(movingEvent, onEvent);
    });
}

export { waitForMovingEvent };
export default waitForMovingEvent;
