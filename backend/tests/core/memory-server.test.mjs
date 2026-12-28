// An agent written with the SDK plays a game running in the same process: no HTTP server, no Socket.io,
// a simulated clock that moves only when the test steps it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../../src/game/createGame.js';
import { MemoryServer, Xy } from '@unitn-asa/deliveroo-js-core';
import { DjsClientSocket } from '@unitn-asa/deliveroo-js-sdk/client';

const ROW = (cells) => cells.map(c => c.padEnd(2)).join('');
/** @returns {any} */
const makeGame = () => ({
    title: 'memory', description: '',
    map: { width: 5, height: 3, tiles: [
        ROW(['3', '3', '3', '3', '2']),
        ROW(['3', '3', '3', '3', '3']),
        ROW(['3', '3', '3', '3', '3']),
    ] },
    plugins: [],
    parcels: { generation_event: 'infinite', decaying_event: 'infinite', max: 0, reward_avg: 30, reward_variance: 0 },
    player: { movement_duration: 50, observation_distance: 5, capacity: 5 },
});

/** @returns {any} an SDK socket over the in-memory one */
const enhance = (socket) => DjsClientSocket.enhance(/** @type {any} */ (socket));

async function setup(t) {
    const game = await createGame(makeGame());
    t.after(game.dispose);
    const server = new MemoryServer({ grid: game.grid, communications: game.communications });
    t.after(() => server.close());
    const { clock } = game;
    /** Let the promise finish, moving the simulated time forward as needed. */
    /** @param {Promise<any>} promise @returns {Promise<any>} */
    const settle = async (promise, frames = 200) => {
        let done = false, value, error;
        promise.then(v => { done = true; value = v; }, e => { done = true; error = e; });
        for (let i = 0; i < frames && !done; i++) await clock.step();
        assert.ok(done, 'the promise did not settle');
        if (error) throw error;
        return value;
    };
    /** @returns {Promise<any>} an SDK socket connected to the game */
    const connect = async (name) => {
        const socket = enhance(server.connect({ name }));
        await settle(socket.me);
        return socket;
    };
    return { ...game, server, settle, connect };
}

test('an SDK client receives token, config, map and itself, like from the real server', async (t) => {
    const { settle, connect } = await setup(t);
    const socket = await connect('alice');
    assert.equal(await socket.token, 'memory');
    const config = await socket.config;
    assert.equal(config.GAME.player.capacity, 5);
    const map = await socket.map;
    assert.equal(map.tiles.length, 15);
    const me = await socket.me;
    assert.equal(me.name, 'alice');
    assert.ok(Number.isInteger(me.x) && Number.isInteger(me.y));
});

test('the agent moves, picks up and delivers, with the standard acknowledgements', async (t) => {
    const { grid, clock, settle, connect } = await setup(t);
    const socket = await connect('alice');
    const agent = grid.agents.get((await socket.me).id);
    agent.xy = new Xy({ x: 3, y: 2 }); // next to the delivery tile at (4, 2): the map rows are listed from the top, y grows upwards
    const parcel = grid.createParcel(new Xy({ x: 3, y: 2 }));
    await clock.step(2);

    const picked = await settle(socket.emitPickup());
    assert.equal(picked.length, 1);
    assert.equal(picked[0].id, parcel.id);

    const arrived = await settle(socket.emitMove('right'));
    assert.deepEqual([arrived.x, arrived.y], [4, 2]);
    const dropped = await settle(socket.emitPutdown());
    assert.equal(dropped.length, 1);
    assert.ok(agent.score > 0, 'delivery scores');
    assert.equal(await settle(socket.emitMove('up')).catch(() => 'x'), false, 'blocked by the map edge');
});

test('the generic action command answers with the envelope', async (t) => {
    const { settle, connect } = await setup(t);
    const socket = await connect('alice');
    await assert.rejects(settle(socket.emitAction('fly')), /unknown command/);
});

test('say, shout and ask travel between two clients', async (t) => {
    const { settle, connect } = await setup(t);
    const alice = await connect('alice');
    const bob = await connect('bob');
    const aliceId = (await alice.me).id, bobId = (await bob.me).id;

    const heard = [];
    bob.onMsg((id, name, msg, reply) => { heard.push([name, msg]); if (typeof reply === 'function') reply('pong'); });

    await settle(alice.emitSay(bobId, 'hello'));
    await settle(alice.emitShout('everybody'));
    assert.deepEqual(heard, [['alice', 'hello'], ['alice', 'everybody']]);
    assert.equal(await settle(alice.emitAsk(bobId, 'ping')), 'pong');
    assert.notEqual(aliceId, bobId);
});

test('an agent whose connection closes leaves the game after the timeout, in game time', async (t) => {
    const { grid, clock, settle, connect, server } = await setup(t);
    const socket = await connect('alice');
    const id = (await socket.me).id;
    assert.ok(grid.agents.get(id));
    socket.disconnect();
    await clock.step(20 * 5);
    assert.ok(grid.agents.get(id), 'still there during the grace time');
    await clock.step(20 * 10);
    assert.equal(grid.agents.get(id), undefined, 'removed after AGENT_TIMEOUT of game time');
});

test('the same seed and the same moves give the same game', async (t) => {
    const play = async () => {
        const game = await createGame(makeGame(), { random: (() => { let s = 7; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; })() });
        const server = new MemoryServer({ grid: game.grid, communications: game.communications });
        const socket = enhance(server.connect({ name: 'a' }));
        const settle = async (p) => { let d = false; p.then(() => d = true); while (!d) await game.clock.step(); };
        await settle(socket.me);
        const trail = [];
        for (const dir of /** @type {const} */ (['right', 'down', 'right', 'up', 'left'])) {
            await settle(socket.emitMove(dir));
            const a = game.grid.agents.get((await socket.me).id);
            trail.push([a.x, a.y]);
        }
        server.close();
        await game.dispose();
        return JSON.stringify(trail);
    };
    assert.equal(await play(), await play());
});
