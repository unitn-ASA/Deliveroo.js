// A whole game (world, spawners, NPCs, plugins, missions) built without a server, on a simulated clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../../src/game/createGame.js';

const ROW = (cells) => cells.map(c => c.padEnd(2)).join('');
/** @returns {any} a game as loaded from a game file */
const makeGame = () => ({
    title: 'headless', description: '',
    map: { width: 5, height: 4, tiles: [
        ROW(['1', '3', '3', '3', '2']),
        ROW(['3', '3', '3', '3', '3']),
        ROW(['3', '3', '3', '3', '3']),
        ROW(['1', '3', '3', '3', '2']),
    ] },
    npcs: [{ type: 'random', count: 3, moving_event: 'frame' }],
    plugins: ['shooter', 'missions'],
    parcels: { generation_event: '1s', decaying_event: '1s', max: 4, reward_avg: 30, reward_variance: 10 },
    player: { movement_duration: 50, observation_distance: 5, capacity: 5 },
    missions: [{ type: 'goto', bonus: 50, startAfter: 2, coordinates: [{ x: 0, y: 0 }], prompt: 'reach the corner' }],
});
const seeded = (seed) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

/** Where everything is: the same game always gives the same string */
const snapshot = (grid) => JSON.stringify({
    agents: Array.from(grid.agents.getIterator()).map(a => [a.x, a.y]).sort(),
    parcels: Array.from(grid.parcels.getIterator()).map(p => [p.x, p.y, p.reward]).sort(),
});

test('a game runs without a server: spawners, NPCs and decay follow the simulated clock', async (t) => {
    const { grid, clock, dispose } = await createGame(makeGame(), { random: seeded(3) });
    t.after(dispose);
    await clock.step(); // the registries are updated at the next tick
    assert.equal(Array.from(grid.agents.getIterator()).length, 3, 'the NPCs are created at start');
    const before = snapshot(grid);
    const started = Date.now();
    await clock.step(20 * 5); // 5 simulated seconds
    assert.ok(Date.now() - started < 3000, 'no real time passes');
    assert.equal(clock.ms, 5050);
    const parcels = Array.from(grid.parcels.getIterator());
    assert.ok(parcels.length > 0 && parcels.length <= 4, `${parcels.length} parcels, at most the configured max`);
    assert.ok(parcels.some(p => p.reward < 40), 'parcels decay');
    assert.notEqual(snapshot(grid), before, 'the world has changed');
});

test('plugins listed by the game run on its clock: a mission waits for its startAfter in simulated time', async (t) => {
    const { clock, registry, dispose } = await createGame(makeGame(), { random: seeded(3) });
    t.after(dispose);
    const missions = () => /** @type {any} */ (registry.get('missions')).describeMissions();
    assert.equal(registry.isRunning('shooter'), true);
    assert.equal(missions()[0].active, false);
    await clock.step(20); // 1 s
    assert.equal(missions()[0].active, false);
    await clock.step(25); // 2.25 s
    assert.equal(missions()[0].active, true);
});

test('the same seed gives the same game, another seed another', async (t) => {
    const run = async (seed) => {
        const game = await createGame(makeGame(), { random: seeded(seed) });
        await game.clock.step(200);
        const result = snapshot(game.grid);
        await game.dispose();
        return result;
    };
    const first = await run(11);
    assert.equal(await run(11), first);
    assert.notEqual(await run(12), first);
});

test('two games in one process do not disturb each other', async (t) => {
    const alone = await createGame(makeGame(), { random: seeded(21) });
    await alone.clock.step(200);
    const expected = snapshot(alone.grid);
    await alone.dispose();

    const a = await createGame(makeGame(), { random: seeded(21) });
    const b = await createGame(makeGame(), { random: seeded(99) });
    for (let i = 0; i < 200; i++) { await a.clock.step(); await b.clock.step(); }
    assert.equal(snapshot(a.grid), expected);
    assert.notEqual(snapshot(b.grid), expected);
    assert.notEqual(a.registry, b.registry);
    await a.dispose();
    await b.dispose();
});

test('disposing a game removes its NPCs and stops its plugins', async () => {
    const { grid, clock, registry, dispose } = await createGame(makeGame(), { random: seeded(5) });
    await clock.step();
    assert.ok(registry.runningPlugins.size >= 4); // two spawners, shooter, missions, plus the missions themselves
    await dispose();
    assert.equal(registry.runningPlugins.size, 0);
    assert.equal(Array.from(grid.agents.getIterator()).length, 0);
});

test('an NPC that never moves can still be removed, and the intelligent NPCs run on the clock too', async () => {
    const parked = makeGame();
    parked.npcs = [{ type: 'random', count: 2, moving_event: 'infinite' }];
    const first = await createGame(parked, { random: seeded(8) });
    await first.clock.step(3);
    await first.dispose(); // used to wait forever on the event that never comes
    assert.equal(first.registry.runningPlugins.size, 0);

    const smart = makeGame();
    smart.npcs = [{ type: 'intelligent', count: 2, moving_event: '1s' }];
    const second = await createGame(smart, { random: seeded(8) });
    await second.clock.step(20 * 8);
    assert.equal(Array.from(second.grid.agents.getIterator()).length, 2);
    await second.dispose();
    assert.equal(Array.from(second.grid.agents.getIterator()).length, 0);
});
