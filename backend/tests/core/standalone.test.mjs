// The game core (src/core and what it builds on) must run without the server: no configuration
// singleton, no global clock, no Node-only API, so it can be used in a simulator or in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const CORE_FOLDERS = ['core', 'systems', 'agentComponents', 'reactivity', 'utils'];

function* sources(dir) {
    for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) yield* sources(file);
        else if (name.endsWith('.js')) yield file;
    }
}

test('core files import neither the configuration nor the server clock, and use no Node-only API', () => {
    const offenders = [];
    for (const folder of CORE_FOLDERS)
        for (const file of sources(path.join(src, folder))) {
            // comments are skipped: only code can couple the core to the server
            const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
            const rel = path.relative(src, file);
            if (/config\/config\.js|myClock\.js/.test(code)) offenders.push(`${rel}: imports config or myClock`);
            if (/\bprocess\.|\bBuffer\b|from 'node:|from '(fs|path|os|http|crypto|child_process)'/.test(code) && !rel.endsWith('scheduling.js'))
                offenders.push(`${rel}: uses a Node-only API`);
        }
    assert.deepEqual(offenders, []);
});

const [{ default: Grid }, { default: Clock }, { default: Identity }, { default: Xy }] = await Promise.all([
    import('../../src/core/Grid.js'), import('../../src/core/Clock.js'),
    import('../../src/core/Identity.js'), import('../../src/core/Xy.js'),
]);

const MAP = ['3 3 3 3 ', '3 3 3 3 ', '3 2 3 3 ', '3 3 3 3 '];
/** @returns {import('../../src/core/Grid.js').GridRules} */
const rules = () => ({
    player: { movement_duration: 10, observation_distance: 5, capacity: 5, attributes: {} },
    parcels: { generation_event: 'infinite', decaying_event: 'infinite', max: 5, reward_avg: 30, reward_variance: 0 },
});
/** Deterministic pseudo-random sequence in [0, 1) */
const seeded = (seed) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

test('plugins, NPCs and the game factory use the clock, rules and registry of their own game, not the server singletons', () => {
    const offenders = [];
    for (const folder of ['plugins', 'npc', 'game'])
        for (const file of sources(path.join(src, folder))) {
            const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
            const rel = path.relative(src, file);
            if (/config\/config\.js|myClock\.js|myGrid\.js/.test(code)) offenders.push(`${rel}: imports config, myClock or myGrid`);
            if (/plugins\/runtime\.js|from '\.\.?\/runtime\.js'/.test(code) && !rel.endsWith('runtime.js'))
                offenders.push(`${rel}: imports the shared plugin registry`);
        }
    assert.deepEqual(offenders, []);
});

test('a grid needs a clock and the rules', () => {
    assert.throws(() => new Grid(MAP), /needs a clock and the game rules/);
});

test('a game is played on a grid built from a clock and rules only', async (t) => {
    const clock = new Clock({ base: 10 });
    t.after(() => clock.stop());
    const grid = new Grid(MAP, { clock, rules: rules(), random: seeded(1) });
    const me = grid.createAgent(new Identity('a1', 'me', 't1', 'team', 'user'));
    me.xy = new Xy({ x: 0, y: 0 });
    grid.createParcel(new Xy({ x: 1, y: 0 }));
    await new Promise(res => setTimeout(res, 30)); // positions are registered at the next tick

    const moved = await new Promise(res => me.commands.dispatch('right', { ack: res }));
    assert.deepEqual([moved.x, moved.y], [1, 0]);
    const picked = await new Promise(res => me.commands.dispatch('pickup', { ack: res }));
    assert.equal(picked.length, 1);
    assert.equal(picked[0].reward, 30);
});

test('the rules are read live, as the server changes them while the game runs', async (t) => {
    const clock = new Clock({ base: 10 });
    t.after(() => clock.stop());
    const live = rules();
    const grid = new Grid(MAP, { clock, rules: live });
    const me = grid.createAgent(new Identity('a1', 'me', 't1', 'team', 'user'));
    me.xy = new Xy({ x: 0, y: 0 });
    grid.createParcel(new Xy({ x: 0, y: 0 }));
    grid.createParcel(new Xy({ x: 0, y: 0 }));
    await new Promise(res => setTimeout(res, 30));
    live.player.capacity = 1;
    const picked = await new Promise(res => me.commands.dispatch('pickup', { ack: res }));
    assert.equal(picked.length, 1);
});

test('the same random source gives the same game', (t) => {
    const clock = new Clock({ base: 10 });
    t.after(() => clock.stop());
    const positions = [1, 1, 2].map(seed => {
        const grid = new Grid(MAP, { clock, rules: rules(), random: seeded(seed) });
        const agent = grid.createAgent(new Identity('a1', 'me', 't1', 'team', 'user'));
        return `${agent.x},${agent.y}`;
    });
    assert.equal(positions[0], positions[1]);
});
