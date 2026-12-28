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

## What it does not do

It does not serve clients (see `@unitn-asa/deliveroo-js-backend`), spawn parcels or NPCs, or load plugins: those are in the backend, which builds on this package.

## License

[ISC](https://github.com/unitn-ASA/Deliveroo.js/blob/main/LICENSE.md) © Marco Robol, University of Trento
