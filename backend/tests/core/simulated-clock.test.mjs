// A simulated clock has no timers: time moves only when it is advanced, so a game on it is deterministic
// and as fast as the machine allows.
import test from 'node:test';
import assert from 'node:assert/strict';
import Clock from '../../src/core/Clock.js';
import Grid from '../../src/core/Grid.js';
import Identity from '../../src/core/Identity.js';
import Xy from '../../src/core/Xy.js';

const MAP = ['3 3 3 3 ', '3 3 3 3 ', '3 2 3 3 ', '3 3 3 3 '];
/** @returns {import('../../src/core/Grid.js').GridRules} */
const rules = () => ({
    player: { movement_duration: 50, observation_distance: 5, capacity: 5, attributes: {} },
    parcels: { generation_event: 'infinite', decaying_event: '1s', max: 5, reward_avg: 30, reward_variance: 0 },
});
const sim = (options = {}) => new Clock({ base: 50, simulated: true, ...options });

test('a simulated clock does not move by itself, and moves one frame per step', async () => {
    const clock = sim();
    assert.equal(clock.simulated, true);
    assert.equal(clock.running, false);
    await new Promise(res => setTimeout(res, 120));
    assert.equal(clock.frame, 0);
    await clock.step();
    assert.deepEqual([clock.frame, clock.ms], [1, 50]);
    assert.equal(await clock.step(19), 1000);
    assert.equal(clock.frame, 20);
});

test('periodic events follow the simulated time', async () => {
    const clock = sim();
    const seen = [];
    clock.on('1s', () => seen.push(['1s', clock.frame]));
    clock.on('2s', () => seen.push(['2s', clock.frame]));
    await clock.step(40);
    assert.deepEqual(seen, [['1s', 20], ['1s', 40], ['2s', 40]]);
});

test('synch() waits a frame, then the delay in simulated time', async () => {
    const clock = sim();
    let doneAt;
    clock.synch(100).then(() => { doneAt = clock.frame; });
    await clock.step();
    assert.equal(doneAt, undefined);
    await clock.step();
    assert.equal(doneAt, undefined); // 1 frame to align + 100 ms (2 frames) = frame 3
    await clock.step();
    assert.equal(doneAt, 3);
});

test('100 simulated seconds take no real time', async () => {
    const clock = sim();
    const start = Date.now();
    await clock.step(2000);
    assert.equal(clock.ms, 100_000);
    assert.ok(Date.now() - start < 3000, `took ${Date.now() - start} ms`);
});

test('automatic advance runs as fast as possible by default, and stops', async () => {
    const clock = sim();
    const start = Date.now();
    clock.start();
    assert.equal(clock.running, true);
    while (clock.frame < 400) await new Promise(res => setTimeout(res, 5)); // 20 simulated seconds
    clock.stop();
    assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
    const frame = clock.frame;
    await new Promise(res => setTimeout(res, 50));
    assert.ok(clock.frame - frame <= 1);
    assert.equal(clock.running, false);
});

test('automatic advance honors a finite speed', async () => {
    const clock = sim({ base: 10, speed: 5 }); // 10 ms frames at 5x: one frame every 2 real ms
    const start = Date.now();
    clock.start();
    while (clock.frame < 50) await new Promise(res => setTimeout(res, 2));
    clock.stop();
    assert.ok(Date.now() - start >= 80, `50 frames in ${Date.now() - start} ms real, too fast for 5x`);
});

test('step() is only for a simulated clock', async () => {
    const clock = new Clock({ base: 50, autostart: false });
    await assert.rejects(() => clock.step(), /simulated clock/);
});

/** One game: an agent crosses the map and picks a parcel up, while parcels decay once a second */
async function play(seed) {
    let state = seed;
    const random = () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const clock = sim();
    const grid = new Grid(MAP, { clock, rules: { ...rules(), parcels: { ...rules().parcels, reward_variance: 10 } }, random });
    const me = grid.createAgent(new Identity('a1', 'me', 't1', 'team', 'user'));
    me.xy = new Xy({ x: 0, y: 0 });
    const parcel = grid.createParcel(new Xy({ x: 2, y: 0 }));
    await clock.step(); // positions are registered at the next tick

    const log = [];
    for (const direction of ['right', 'right']) {
        const startedAt = clock.frame;
        let acked;
        me.commands.dispatch(direction, { ack: result => { acked = clock.frame; log.push(`${direction}@${acked - startedAt}`); return result; } });
        while (acked === undefined) await clock.step();
    }
    const picked = await new Promise(res => { me.commands.dispatch('pickup', { ack: res }); clock.step(); });
    await clock.step(60); // 3 more simulated seconds of decay
    return { log, at: `${me.x},${me.y}`, picked: picked.length, reward: parcel.reward, ms: clock.ms };
}

test('a game on a simulated clock is deterministic: a move takes the same frames every time', async () => {
    const first = await play(7);
    assert.equal(first.at, '2,0');
    assert.equal(first.picked, 1);
    assert.deepEqual(first.log, ['right@2', 'right@2']); // 1 frame to align + the 50 ms of the move
    assert.deepEqual(await play(7), first);
});

test('the same seed gives the same parcel rewards, another seed another', async () => {
    assert.equal((await play(7)).reward, (await play(7)).reward);
    const rewards = new Set(await Promise.all([1, 2, 3, 4, 5].map(async seed => (await play(seed)).reward)));
    assert.ok(rewards.size > 1);
});
