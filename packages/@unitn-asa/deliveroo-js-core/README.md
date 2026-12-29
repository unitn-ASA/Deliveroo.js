# @unitn-asa/deliveroo-js-core

The [Deliveroo.js](https://github.com/unitn-ASA/Deliveroo.js) game world without a server: a grid of tiles, agents with sensing, parcels, crates, movement and delivery rules, and the clock that drives them. It needs no Express, Socket.io or configuration file, and it runs in Node.js and in browsers.

```bash
npm install @unitn-asa/deliveroo-js-core
```

## A world, a clock, some rules

```js
import { Grid, Clock, Identity, Xy } from '@unitn-asa/deliveroo-js-core';

// 50 ms per frame; "simulated" means time moves only when you advance it
const clock = new Clock({ base: 50, simulated: true });

const rules = {
    player: { movement_duration: 50, observation_distance: 5, capacity: 5 },
    parcels: { generation_event: 'infinite', decaying_event: '1s', max: 5, reward_avg: 30, reward_variance: 10 },
};
const tiles = ['3 3 3 3 ', '3 3 3 3 ', '3 2 3 3 ', '3 3 3 3 '];   // fixed-width rows, 2 characters per tile

const grid = new Grid(tiles, { clock, rules });
const me = grid.createAgent(new Identity('a1', 'me', 't1', 'team', 'user'));
grid.createParcel(new Xy({ x: 1, y: 0 }));

await clock.step();                      // the registries are updated at the next tick

// the agent commands are up, down, left, right, pickup, putdown
let moved;
me.commands.dispatch('right', { ack: result => { moved = result; } });
await clock.step(3);                     // a move takes a frame to align plus movement_duration: time only passes when you step
console.log(moved);                      // the new position
```

- **`Grid`** is the world: `tiles`, `agents`, `parcels`, `crates` (spatial registries with O(1) lookup by position), `createAgent()`, `createParcel()`, `loadMap()`, and the `emitter` that broadcasts what changes. Plugins extend it with entity layers (`registerEntityLayer`), per-action hooks (`grid.actionHooks`) and agent commands.
- **`rules`** are the game options (`player`, `parcels`, and whatever your plugins read), read live on every use: replace values while the game runs and it follows. Emit `grid.emitter.emit('rulesChanged')` after replacing them.
- **`Clock`** is real (`new Clock()`, wall-clock timers) or simulated (`simulated: true`): `await clock.step(n)` advances by frames, `clock.start()` advances by itself at `clock.speed` (1 is real time, `Infinity` is as fast as possible). Everything that waits uses it: `sleep()`, `setTimeout()`, `synch()` and the events `frame`, `1s`, `2s`…
- **`random`** (an option of `Grid`, `Math.random` by default) is the only source of randomness of the world: give it a seeded function and a game is reproducible.

Every world owns its clock, hooks and rules, so several can live in one process.

## Agents without a network: `MemoryServer`

`MemoryServer` stands in for the Socket.io server inside the process. An agent written with the SDK connects to it unchanged, so the same code plays on the real server, in a simulator or in a browser tab:

```js
import { MemoryServer } from '@unitn-asa/deliveroo-js-core';
import { DjsClientSocket } from '@unitn-asa/deliveroo-js-sdk/client';

const server = new MemoryServer({ grid });
const socket = DjsClientSocket.enhance(server.connect({ name: 'alice' }));   // same turn: the server greets it a microtask later

const me = await socket.me;                  // also socket.token, socket.config, socket.map
socket.onSensing(sensing => { /* parcels, agents, crates around me */ });
const moving = socket.emitMove('right');     // acknowledged when the move completes
await clock.step(3);                         // on a simulated clock, time moves when you say so
await moving;
```

The server end uses the same handlers as the Socket.io server (map and tiles, sensing, actions, say/ask/shout), and deadlines such as the SDK's one-second acknowledgement timeout are measured on the game clock. `connect()` takes a player (`name`, optional `id`, `teamId`, `teamName`), `close()` disconnects everybody, and an agent whose socket closes leaves the game after `agentTimeout` ms of game time, as on the server. Pass the `communications` hub plugins use (as `createGame()` returns it) to have their announcements reach the clients.

The core does not depend on the SDK client: wrap the socket yourself, as above.

## A lite game with an action log: `Simulation`

`Simulation` bundles what you need to run a match: a world built from a game file, parcels spawning on the spawner tiles, a simulated clock, a `MemoryServer` and a seeded random source. It records what the players do, and the log is enough to replay the match.

```js
import { Simulation } from '@unitn-asa/deliveroo-js-core';

const sim = new Simulation({ game, seed: 42 });         // game: as in the files of @unitn-asa/deliveroo-js-assets
const socket = sim.connect({ name: 'alice' });          // wrap it with DjsClientSocket.enhance() to use the SDK
sim.start(4);                                           // advance by itself at 4x (or `await sim.step(n)`)
// ...the player plays...
const log = sim.log;                                    // plain JSON: { version, game, seed, base, frames, entries }

const again = await Simulation.replay(log);             // the same match, from the first frame to the last (`until` stops earlier)
```

Each entry of the log is a join or an action with the frame it happened at (`{ frame, agent, type: 'event', event: 'move', args: ['up'] }`). The replay builds the same world with the same seed and sends the same actions at the same frames, so it ends in exactly the same state. It runs at thousands of frames per second, which makes seeking to any frame cheap: replay until it.

It has no Node.js dependency: the webapp uses it for the `/lite` page, a game that runs in the browser tab (buttons and keys to move, play/pause/step and speed, log download and replay with a slider). Plugins, NPCs and missions are not part of it: they belong to the backend's `createGame()`.

## What it does not do

The world itself does not serve clients (see `@unitn-asa/deliveroo-js-backend`), spawn parcels or NPCs, or load plugins: those are in the backend, which builds on this package. Only `Simulation` brings a minimal parcel spawner.

## License

[ISC](https://github.com/unitn-ASA/Deliveroo.js/blob/main/LICENSE.md) © Marco Robol, University of Trento
