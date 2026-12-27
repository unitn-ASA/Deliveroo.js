import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { bootServer, rest } from './helpers.mjs';

/**
 * The server must work whatever folder it is started from, as it is when launched with `npx`
 * from a user's project: plugins are found next to the package, not in the current folder.
 */

let server;

before(async () => {
    server = await bootServer({ cwd: os.tmpdir() });
});

after(async () => {
    await server.stop();
});

test('plugins are discovered when the server is started from another folder', async () => {
    const res = await rest(server.baseUrl, 'GET', '/api/plugins/available');
    assert.equal(res.body.success, true);
    assert.ok(res.body.plugins.find((p) => p.id === 'energy'), 'energy plugin is discovered');
    // paths are reported relative to the backend package, not to the folder the server was started from
    assert.ok(res.body.plugins.every((p) => p.manifestPath.startsWith('src/plugins/')), 'manifest paths');
});

test('GET /api reports the versions of the packages the server runs with, by full name', async () => {
    const res = await rest(server.baseUrl, 'GET', '/api');
    assert.equal(res.status, 200);

    const names = [
        '@unitn-asa/deliveroo-js-backend',
        '@unitn-asa/deliveroo-js-sdk',
        '@unitn-asa/deliveroo-js-assets',
        '@unitn-asa/deliveroo-js-webapp-dist'
    ];
    for (const name of names) {
        assert.match(res.body.packages[name], /^\d+\.\d+\.\d+/, `${name} version`);
    }
    assert.equal(res.body.packageVersion, res.body.packages['@unitn-asa/deliveroo-js-backend']);
});

test('no folder of the machine is served: the old /ftp listing of the parent folder is gone', async () => {
    const res = await fetch(`${server.baseUrl}/ftp/`);
    assert.equal(res.status, 404);
});

test('the API documentation page is served when swagger-ui-express is installed', async () => {
    const res = await fetch(`${server.baseUrl}/api-docs/`);
    assert.equal(res.status, 200);
});
