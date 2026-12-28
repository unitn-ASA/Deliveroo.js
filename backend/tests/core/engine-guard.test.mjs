// The engine around the core (plugins, NPCs, the game factory) must not reach for the server singletons:
// everything a game needs comes from its own grid, clock, rules and registry, so games can run headless
// and several of them can share a process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');

function* sources(dir) {
    for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) yield* sources(file);
        else if (name.endsWith('.js')) yield file;
    }
}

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

