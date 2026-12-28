# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Deliveroo.js is an educational multi-player grid-based parcel collection game developed for the Autonomous Software Agents (ASA) course at University of Trento. Users can play manually from their browser or develop autonomous agents to play on their behalf.

## Architecture

This is a **monorepo** with three main parts:

- **frontend/** - Vue.js + Three.js web application (client)
- **backend/** - Node.js + Express + Socket.io game server
- **packages/@unitn-asa/** - Shared packages (SDK, assets, example agents)

### Communication Architecture

The game uses **Socket.io** for real-time bidirectional communication between clients and server:

- **Client → Server**: Agent actions (move, pickup, putdown), communication (say, ask, shout)
- **Server → Client**: Game state updates (tiles, agents, parcels), clock events, sensing data
- **JWT authentication**: Admin/god mode for map editing and debugging

### Backend Architecture

The backend follows an **Entity-Component-System** pattern with event-driven state management:

- **Grid System**: Core game world managing tiles, agents, parcels, and crates
- **Spatial Registries**: O(1) lookup by XY coordinates for all entities
- **Event System**: Custom `GridEventEmitter` for efficient state change propagation
- **Game Systems**: `RewardDecayingSystem`, `MapLoadingSystem` for specific game mechanics
- **Plugins and NPCs**: Runtime plugins manage spawning; autopilots drive autonomous NPC agents

Key files:
- `packages/@unitn-asa/deliveroo-js-core/src/core/Grid.js` - Central game state and entity management (the game world lives in the `deliveroo-js-core` package: no server, config or Node-only API; it takes a clock, the game rules and a random source)
- `packages/@unitn-asa/deliveroo-js-core/src/core/Agent.js` - Agent entities with sensors and local command buses
- `packages/@unitn-asa/deliveroo-js-core/src/core/Parcel.js`, `Tile.js`, `Crate.js` - Game entities
- `backend/src/ioServer.js` - Socket.io server with enhanced event handling
- `packages/@unitn-asa/deliveroo-js-core/src/systems/` - Game system implementations
- `packages/@unitn-asa/deliveroo-js-core/src/agentComponents/` - Per-agent behavior components attached via the agent command bus (movement modes, parcel carrier)
- `backend/src/npc/` - Autonomous NPC autopilots and their lifecycle base

### Frontend Architecture

The frontend uses **Vue 3 Composition API** with reactive state management:

- **Three.js Integration**: 3D visualization of game world (tiles, agents, parcels)
- **Component Structure**: Modular components for each game entity type
- **State Management**: Reactive connection state with game data
- **Panel System**: UI controls for game interaction

Key files:
- `frontend/src/components/threejs/Deliveroojs.vue` - Main 3D scene wrapper
- `frontend/src/components/threejs/ThreeScene.vue` - Three.js scene setup
- `frontend/src/components/threejs/Agent.vue`, `Parcel.vue`, `Tile.vue` - Entity components
- `frontend/src/states/myConnection.js` - Socket.io connection state

### SDK Package

The `@unitn-asa/deliveroo-js-sdk` package provides:
- **Client API**: `DjsConnect`, `DjsClientSocket` for agent development
- **Server API**: Enhanced Socket.io with `DjsServer`, `DjsServerSocket`
- **Type Definitions**: TypeScript types for all game entities and events
- **REST Client**: `DjsRestClient` for HTTP-based game interaction

## Common Development Commands

## Git Workflow

- Never stage changes (`git add`) or create commits unless the user explicitly asks to do so.

### Documentation (from the repo root)

```bash
npm run docs        # Build both TypeDoc sites
```

Two TypeDoc sites:
- **Developer docs**: the root `typedoc.json` uses `entryPointStrategy: "packages"` over backend, SDK, assets and frontend (each with its own `typedoc.json` listing entry points); output goes to `backend/docs/typedoc`, served at `/docs`.
- **SDK docs** for agent developers: `packages/@unitn-asa/deliveroo-js-sdk/typedoc.sdk.json` (standalone, also `npm run docs` in the SDK package); output goes to `backend/docs/typedoc-sdk`, served at `/docs/sdk`.

### Backend (Node.js + Express)

```bash
cd backend
npm start           # Start production server
npm run dev         # Start development server with nodemon
npm run build       # Build the application
npm run build:swagger     # Generate swagger.json (OpenAPI spec served at /api-docs; run by build and predev)
```

### Frontend (Vue.js + Three.js)

```bash
cd frontend
npm run dev         # Start development server with hot reload
npm run build       # Build for production
npm run preview     # Preview production build
```

### SDK Package

```bash
cd packages/@unitn-asa/deliveroo-js-sdk
npm test            # Run SDK tests
```

## Game Concepts

### Map Structure
- **Grid-based**: 2D tile map with coordinate system
- **Tile Types**: Walkable, delivery tiles, spawning tiles, obstacles
- **JSON Configuration**: Maps loaded from `@unitn-asa/deliveroo-js-assets` or custom JSON files

### Agent System
- **Identity**: Each agent has ID, name, teamId, teamName
- **Position**: XY coordinates on the grid
- **Sensing**: Limited observation distance for nearby entities
- **Actions**: Move (up/down/left/right), pickup, putdown parcels
- **Communication**: say (1-to-1), ask (request-reply), shout (broadcast)
- **Communications hub**: `backend/src/ioServer/communicationsHub.js` is the server-wide bus between socket traffic and plugins — every say/shout/ask is published as a hub `msg` event, and plugins announce server-side messages (`communicationsHub.announce()`) that `ioServer.js` broadcasts to all clients as ordinary `msg` events from a server identity (e.g. `mission-master`, `tournament-master`)
- **Movement modes**: The observable `movement_mode` attribute ('standard' | 'ghost' | 'push' | 'rotation', seeded from `GAME.player.attributes` or written via the agent REST API `attributes` body) drives the four explicit directional commands `up`/`down`/`left`/`right`: per-mode provider plugins (config-driven, from `plugins: ["ghost", "push", "rotation"]`) attach attribute-driven components that claim those command slots while their mode is selected; the core standard movement is the self-healing default of the slots
- **Config-seeded attributes**: `GAME.player.attributes` maps attribute kinds to initial number/string values applied at agent creation; plugins adopt seeded values they manage (e.g. energy)
- **Plugin actions (joystick protocol)**: Commands are joystick-like buttons, parameterless in practice: explicit directional commands (`up`/`down`/`left`/`right`), `pickup`, `putdown` (drop all), plus plugin ones (e.g. the config-driven `shooter` plugin fires a laser along the agent facing). Plugins register additional commands with an optional documentation descriptor (`{description?, params?}`, params reserved for future plugin commands, never validated) on each agent's command bus; clients discover the registered commands (native ones included) via REST (`GET /api/agents/:id/commands`, readable by the agent itself or an admin) and invoke any command via the generic `action` socket event or the SDK `emitAction()` (which unwraps the envelope and throws on failure). The `action` ack is the `IOActionEnvelope` (`{success: true, result} | {success: false, error}`), fired exactly once at command completion, when the action mutex is already released; the dedicated `move`/`pickup`/`putdown` events remain as validated backward-compatible wrappers with their legacy raw acknowledgements, translated to the same command bus

### Parcel System
- **Spawning**: Time-based or event-based parcel generation
- **Rewards**: Decaying reward value over time
- **Delivery**: Points scored by delivering to delivery tiles
- **Capacity**: Agents have limited parcel carrying capacity

### Missions
- **Scripted missions**: `config.GAME.missions` (enabled by `plugins: ["missions"]`) is loaded into one internal plugin instance per descriptor (`goto`, `deliverAt`, `deliverExactlyNParcels`, `deliverLessValueThan`, `onePickupAnotherDeliver`, `questionAnswer`, `redLightGreenLight`). Each mission subscribes directly to its own action/communication hooks and owns its activation timer; the `missions` plugin only loads and disposes these instances. A game without a `missions` field carries no missions (the previous map's script is never inherited)
- **Common fields**: `prompt`, `bonus` (negative = penalty), `unatantum` (default true, claimable once per agent per round), `announce` (default true), `startAfter` (delay in seconds before the mission activates — until its timer fires the mission is listed but inactive: no game fact reaches it and nothing can be claimed); invalid entries are warned and skipped
- **Chat integration**: the `mission-master` identity announces prompts and awards; agents answer `questionAnswer` missions by shouting or saying to `mission-master`
- **Secrecy**: once the admin has chosen the game, the missions script never reaches non-admin agents — it is stripped from the `config` socket payload they receive (admins keep it, the level editor needs to re-send it) and `GET /api/missions` (admin-only) is the only REST surface: agents must interpret the announced prompts, not read the script. This is runtime secrecy only: the game files, scripts included, are public in the repository and in `@unitn-asa/deliveroo-js-assets`, and the webapp bundles them (the server exposes no REST route for games or map images)

### Admin Mode
- Login as `god` for unlimited observation and admin capabilities
- Click map to create/dispose parcels
- Shift+click to modify tile types
- Access performance metrics and system monitoring

## Performance Considerations

The codebase includes performance optimizations:
- **Spatial Registry**: O(1) entity lookups by XY coordinates
- **Event Batching**: State changes batched and emitted at next tick
- **Lazy Sensing**: Sensor computation only when needed
- **Memory Management**: Proper listener cleanup on disconnect
- **Action Mutex**: Prevents concurrent agent actions

## Testing

- **SDK Tests**: `packages/@unitn-asa/deliveroo-js-sdk/tests/`
- **No Framework**: Tests use Node.js built-in functionality
- **Manual Testing**: Use browser client or connect autonomous agents

## Deployment

- **Docker**: `docker-compose.yml` for containerized deployment
- **Cloud**: Azure and Render deployments configured
- **Environment**: Node.js 22.x required

## Agent Development

Develop autonomous agents using the SDK:
- API client available at [github.com/unitn-ASA/DeliverooAgent.js](https://github.com/unitn-ASA/DeliverooAgent.js)
- Example agents in `packages/@unitn-asa/deliveroo-js-agents/`
- Socket.io-based communication with game server
- Sensing API for perceiving nearby entities
- Action API for movement and parcel manipulation
