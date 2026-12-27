import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootServer, sleep } from './helpers.mjs';

/** `--game` accepts the path of a game file, or the name of a game of the assets package. */

async function loadedTitle(server) {
    for (let i = 0; i < 20; i++) {
        const m = server.log().match(/loadGameConfig\(\) GAME: \{\s+title: '([^']+)'/);
        if (m) return m[1];
        await sleep(150);
    }
    return null;
}

test('--game accepts the name of a game of the assets package', async () => {
    const server = await bootServer({ fixture: 'empty_10' });
    try {
        assert.equal(await loadedTitle(server), 'empty_10');
    } finally {
        await server.stop();
    }
});

test('--game with an unknown name tells which games exist, instead of failing silently', async () => {
    const server = await bootServer({ fixture: 'no_such_game' });
    try {
        await sleep(1500);
        assert.match(server.log(), /Cannot load game 'no_such_game'.*empty_10/);
    } finally {
        await server.stop();
    }
});
