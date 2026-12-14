import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { bootServer, fetchToken, withTimeout } from './helpers.mjs';

let server;

before(async () => { server = await bootServer(); });
after(async () => { await server.stop(); });

async function connect(options) {
    const socket = io(server.baseUrl, { transports: ['websocket'], reconnection: false, ...options });
    try {
        const sensing = withTimeout(new Promise(resolve => socket.once('sensing', resolve)), 8000, 'initial sensing');
        await withTimeout(new Promise((resolve, reject) => {
            socket.once('connect', () => resolve());
            socket.once('connect_error', reject);
        }), 5000, 'connection');
        return { socket, snapshot: await sensing };
    } catch (error) {
        socket.disconnect();
        throw error;
    }
}

for (const mode of ['protocol', 'query', 'header']) {
    test(`authenticates through ${mode}`, async () => {
        const name = `auth-${mode}`;
        const token = await fetchToken(server.baseUrl, name);
        const options = mode === 'protocol'
            ? { protocols: ['deliveroojs', `deliveroojs-token.${token}`] }
            : mode === 'query' ? { query: { token } } : { extraHeaders: { 'x-token': token } };
        const { socket, snapshot } = await connect(options);
        try {
            assert.equal(snapshot.self.name, name);
            if (mode === 'protocol') {
                // The websocket transport exposes the underlying WebSocket.
                const transport = /** @type {any} */ (socket.io.engine.transport);
                assert.equal(transport.ws.protocol, 'deliveroojs');
            }
        } finally {
            socket.disconnect();
        }
    });
}
