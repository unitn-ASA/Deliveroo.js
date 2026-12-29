/**
 * A small deterministic random generator (mulberry32): the same seed always gives the same sequence.
 * Give it to a world as `random` to make a game reproducible.
 *
 * @param {number} seed
 * @returns {() => number} random numbers in [0, 1)
 */
export function seededRandom ( seed ) {
    let state = seed >>> 0;
    return () => {
        state = ( state + 0x6D2B79F5 ) >>> 0;
        let t = state;
        t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
        t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
        return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;
    };
}

export default seededRandom;
