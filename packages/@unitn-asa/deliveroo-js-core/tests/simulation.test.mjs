import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, seededRandom } from '../src/index.js';

const ROW = (cells) => cells.map(c => c.padEnd(2)).join('');
/** @returns {any} */
const makeGame = () => ({
    title: 'lite', description: '',
    map: { width: 6, height: 4, tiles: [
        ROW(['1', '3', '3', '3', '3', '2']),
        ROW(['3', '3', '3', '3', '3', '3']),
        ROW(['3', '3', '3', '3', '3', '3']),
        ROW(['1', '3', '3', '3', '3', '2']),
    ] },
    parcels: { generation_event: '1s', decaying_event: '1s', max: 4, reward_avg: 30, reward_variance: 10 },
    player: { movement_duration: 50, observation_distance: 5, capacity: 5 },
});

const state = (sim) => JSON.stringify({
    frame: sim.clock.frame,
    agents: Array.from(sim.grid.agents.getIterator()).map(a => [a.id, a.x, a.y, a.score]).sort(),
    parcels: Array.from(sim.grid.parcels.getIterator()).map(p => [p.x, p.y, p.reward]).sort(),
});
const ask = (socket, event, ...args) => new Promise(resolve => socket.emit(event, ...args, resolve));

test('seededRandom: same seed, same sequence, values in [0, 1)', () => {
    const a = seededRandom(5), b = seededRandom(5), c = seededRandom(6);
    const xs = Array.from({ length: 5 }, a);
    assert.deepEqual(xs, Array.from({ length: 5 }, b));
    assert.notDeepEqual(xs, Array.from({ length: 5 }, c));
    assert.ok(xs.every(x => x >= 0 && x < 1));
});

test('a lite game spawns parcels on the spawner tiles by itself', async (t) => {
    const sim = new Simulation({ game: makeGame(), seed: 2 });
    t.after(() => sim.dispose());
    await sim.step(20 * 10);
    const parcels = Array.from(sim.grid.parcels.getIterator());
    assert.ok(parcels.length > 0 && parcels.length <= 4);
    assert.ok(parcels.every(p => p.x === 0 && (p.y === 0 || p.y === 3)), 'only on the spawner tiles');
});

test('the log of a match replays to exactly the same game', async (t) => {
    const sim = new Simulation({ game: makeGame(), seed: 11 });
    t.after(() => sim.dispose());
    const alice = sim.connect({ name: 'alice' });
    await sim.step(3);
    const moves = ['up', 'right', 'down', 'right', 'left', 'left', 'down'];
    for (const [i, direction] of moves.entries()) {
        // the player acts when it likes: the clock keeps going in between
        const done = ask(alice, 'move', direction);
        await sim.step(3 + (i % 3));
        await done;
        if (i === 3) await ask(alice, 'pickup');
    }
    const bob = sim.connect({ name: 'bob' });
    await sim.step(2);
    await ask(bob, 'action', 'pickup');
    await sim.step(40);

    const log = sim.log;
    assert.equal(log.version, 1);
    assert.equal(log.seed, 11);
    assert.ok(log.entries.some(e => e.type === 'join' && e.name === 'bob'));
    assert.ok(log.entries.some(e => e.type === 'event' && e.event === 'move' && e.args[0] === 'up'));
    assert.ok(log.entries.every(e => !JSON.stringify(e).includes('function')));

    const played = state(sim);
    const replayed = await Simulation.replay(JSON.parse(JSON.stringify(log)));   // through JSON, as a file
    t.after(() => replayed.dispose());
    assert.equal(state(replayed), played);
    assert.deepEqual(replayed.log.entries, log.entries, 'the replay logs the same actions');
});

test('a replay can stop earlier', async (t) => {
    const sim = new Simulation({ game: makeGame(), seed: 3 });
    t.after(() => sim.dispose());
    sim.connect({ name: 'a' });
    await sim.step(100);
    const half = await Simulation.replay(sim.log, { until: 40 });
    t.after(() => half.dispose());
    assert.equal(half.clock.frame, 40);
});
