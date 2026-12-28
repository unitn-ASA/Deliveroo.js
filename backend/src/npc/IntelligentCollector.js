import { yieldToEventLoop } from '@unitn-asa/deliveroo-js-core/utils/scheduling.js';
import Autopilot from './Autopilot.js';
import Xy from '@unitn-asa/deliveroo-js-core/core/Xy.js';
import waitForMovingEvent from './waitForMovingEvent.js';

/** @typedef {import('@unitn-asa/deliveroo-js-sdk/types/IOGameOptions.js').IONpcsOptions} IONpcsOptions */

/** @type {('up'|'right'|'down'|'left')[]} */
const actions = ['up', 'right', 'down', 'left'];
const relPos = [{ x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 }];

/** How long a target found unreachable is skipped before being retried (ms) */
const UNREACHABLE_TTL_MS = 10000;

/** How long a target reachable only through other agents is skipped (ms) */
const BLOCKED_TTL_MS = 2000;

/**
 * Autopilot that collects and delivers parcels using pathfinding.
 * @extends { Autopilot }
 */
class IntelligentCollector extends Autopilot {

    /**
     * @param {IONpcsOptions} options
     */
    constructor(options) {
        super();
        /** @type {IONpcsOptions} */
        this.options = options || {
            type: 'intelligent',
            moving_event: 'frame',
            count: 1
        };

        /** @type {Array<{x: number, y: number}>} Current path to target */
        this.currentPath = [];

        /** @type {{x: number, y: number} | null} Current target position */
        this.currentTarget = null;

        /** @type {Map<string, number>} Tile costs for pathfinding */
        this.tileCosts = new Map();

        /** @type {Set<string>} Visited tiles for exploration */
        this.visitedTiles = new Set();

        /** @type {Map<string, number>} Unreachable targets ("x,y") -> expiry timestamp (ms) */
        this.unreachable = new Map();

    }

    /** @returns {number} NPC capacity, read live from the game rules (-1 for infinite) */
    get capacity() {
        return this.agent?.grid.rules.player.capacity || -1;
    }

    /**
     * Main execution loop
     * @returns {Promise}
     */
    async execute() {
        // Initialize by sensing delivery tiles
        this.senseDeliveryTiles();

        while (!this.stopRequested) {
            try {
                await this.makeDecision();
                // Wait before next action
                await waitForMovingEvent(this.options.moving_event, this.agent.grid.clock, this.stopSignal);
            } catch (e) {
                console.error('[IntelligentCollector] Error in execute loop:', e);
                // Handle any errors and continue
                await yieldToEventLoop();
            }
        }
    }

    /**
     * Sense and cache delivery tile locations
     */
    senseDeliveryTiles() {
        if (!this.agent?.grid) return;

        this.deliveryTiles = [];
        for (let tile of this.agent.grid.tiles.getIterator()) {
            if (tile.delivery) {
                this.deliveryTiles.push({ x: tile.x, y: tile.y });
            }
        }
    }

    /**
     * Main decision-making logic with score-based optimization
     */
    async makeDecision() {
        const agent = this.agent;
        if (!agent) {
            // console.log('[IntelligentParcelNPC] No agent available');
            return;
        }

        // Mark current tile as visited
        const currentPos = `${agent.x},${agent.y}`;
        this.visitedTiles.add(currentPos);

        // If we're in the middle of following a path, continue
        if (this.currentPath.length > 0) {
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Continuing path, ${this.currentPath.length} steps remaining, at (${agent.x}, ${agent.y})`);
            await this.continueMoving();
            return;
        }

        // Check if we need to deliver parcels
        const carryingCount = agent.carryingParcels ? Array.from(agent.carryingParcels).length : 0;
        if (carryingCount > 0) {
            // -1 means infinite capacity
            const hasCapacity = this.capacity === -1 || carryingCount < this.capacity;

            // If at capacity, go deliver
            if (!hasCapacity) {
                // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: At capacity (${carryingCount}), going to deliver`);
                await this.deliverParcels();
                return;
            }

            // Score-based decision: deliver or collect more?
            const shouldDeliver = this.shouldDeliverNow();
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Carrying ${carryingCount} parcels, shouldDeliver=${shouldDeliver}`);

            if (shouldDeliver) {
                // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Decided to deliver`);
                await this.deliverParcels();
                return;
            }
        }

        // Look for parcels to collect
        // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Looking for parcels to collect at (${agent.x}, ${agent.y})`);
        await this.collectParcels();
    }

    /**
     * Continue moving along the current path
     */
    async continueMoving() {
        const agent = this.agent;

        if (this.currentPath.length === 0) {
            // Reached destination, try to perform action
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Path complete, trying action at destination`);
            await this.tryPerformActionAtDestination();
            return;
        }

        const nextStep = this.currentPath.shift();
        const dx = nextStep.x - agent.x;
        const dy = nextStep.y - agent.y;

        // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Moving from (${agent.x}, ${agent.y}) to (${nextStep.x}, ${nextStep.y}), dx=${dx}, dy=${dy}`);

        // Find the action that moves us in the right direction
        for (let i = 0; i < 4; i++) {
            if (relPos[i].x === dx && relPos[i].y === dy) {
                // Movement commands are explicit on the bus: 'up', 'down', 'left', 'right'
                const moved = await agent.commands.execute(actions[i], {}, false);
                // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Move ${actions[i]} returned ${moved}`);
                if (!moved) {
                    // Path blocked: back off before replanning, otherwise the
                    // same first step is retried in a tight loop. The random
                    // 1-3 move durations break the symmetry between NPCs
                    // blocking each other, so they don't retry in lockstep
                    this.currentPath = [];
                    this.currentTarget = null;
                    const movementDuration = Number(this.agent.grid.rules.player.movement_duration) || 50;
                    await this.agent.grid.clock.sleep( movementDuration * (1 + this.agent.grid.random() * 2), this.stopSignal );
                }
                return;
            }
        }

        // Couldn't find matching action, reset path
        // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: No matching action found for dx=${dx}, dy=${dy}`);
        this.currentPath = [];
        this.currentTarget = null;
    }

    /**
     * Try to perform action (pickup/deliver) at the destination
     */
    async tryPerformActionAtDestination() {
        const agent = this.agent;

        // Check if we're at the target
        if (this.currentTarget && agent.x === this.currentTarget.x && agent.y === this.currentTarget.y) {
            // Try to pick up or deliver
            const currentTile = agent.grid.tiles.getOneByXy({ x: agent.x, y: agent.y });

            // If on delivery tile and carrying parcels, deliver
            if (currentTile && currentTile.delivery && agent.carryingParcels.size > 0) {
                await agent.commands.execute('putdown', {}, []);
                this.currentTarget = null;
                return;
            }

            // Try to pick up parcels
            if (currentTile && agent.grid.parcels.getByXy(currentTile.xy).some((p) => !p.carriedBy)) {
                await agent.commands.execute('pickup', {}, []);
                this.currentTarget = null;
                return;
            }
        }

        // Reset target
        this.currentTarget = null;
    }

    /**
     * Set up path to target position
     * @param {number} targetX
     * @param {number} targetY
     */
    setupPathTo(targetX, targetY) {
        const agent = this.agent;

        // Always recompute: this only runs once the previous path is used up
        // (makeDecision follows a pending path first), and skipping it for an
        // "unchanged" target stalls the NPC when it heads back to a tile it
        // already reached (e.g. a new parcel on the same spawning tile)
        this.currentTarget = { x: targetX, y: targetY };
        if (agent.x === targetX && agent.y === targetY) {
            this.currentPath = [];
            return;
        }

        // Route around other agents first: a path through them fails on the
        // first blocked step, and replanning the same path loops forever when
        // NPCs crowd together (e.g. all in a corner)
        this.currentPath = this.findPath(agent.x, agent.y, targetX, targetY, { avoidLocked: true });
        if (this.currentPath.length > 0) return;

        // No path: forget the target for a while so the target searches pick
        // something else instead of the same target on every tick. If the map
        // alone allows a path, only agents are in the way (likely to move
        // soon): skip it briefly. Otherwise it is truly unreachable.
        const blockedByAgents = this.findPath(agent.x, agent.y, targetX, targetY).length > 0;
        const ttl = blockedByAgents ? BLOCKED_TTL_MS : UNREACHABLE_TTL_MS;
        this.unreachable.set(`${targetX},${targetY}`, this.agent.grid.clock.ms + ttl);
        this.currentTarget = null;
    }

    /**
     * Whether a target was recently found unreachable (expired entries are
     * dropped, so targets are retried once the map may have changed)
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    isUnreachable(x, y) {
        const key = `${x},${y}`;
        const expiresAt = this.unreachable.get(key);
        if (expiresAt === undefined) return false;
        if (expiresAt <= this.agent.grid.clock.ms) {
            this.unreachable.delete(key);
            return false;
        }
        return true;
    }

    /**
     * Decide whether to deliver parcels now or collect more
     * Uses score-based decision making considering:
     * - Total value of carried parcels
     * - Distance to nearest delivery
     * - Value and distance of nearby available parcels
     * @returns {boolean}
     */
    shouldDeliverNow() {
        const agent = this.agent;

        // Calculate total value of carried parcels
        let carriedValue = 0;
        const carryingArray = Array.from(agent.carryingParcels || []);
        for (let parcel of carryingArray) {
            carriedValue += parcel.reward;
        }

        // Find nearest delivery
        const nearestDelivery = this.findNearestDelivery();
        if (!nearestDelivery) return false;

        const distToDelivery = Xy.distance({ x: agent.x, y: agent.y }, nearestDelivery);

        // Find nearest valuable parcel (only consider reasonably close ones)
        const nearestParcel = this.findNearestParcel();
        // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: shouldDeliverNow - carriedValue=${carriedValue}, nearestParcel=${nearestParcel ? '(' + nearestParcel.x + ',' + nearestParcel.y + ')' : 'null'}`);

        if (!nearestParcel) {
            // No parcels available, go deliver
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: No parcels available, deciding to deliver`);
            return true;
        }

        const distToParcel = Xy.distance({ x: agent.x, y: agent.y }, nearestParcel);

        // Decision factors:
        // 1. If carrying high value, prioritize delivery
        // 2. If delivery is very close, prioritize delivery
        // 3. If high-value parcel is very close, prioritize collection

        const totalTripToDelivery = distToDelivery;
        const totalTripWithParcel = distToParcel + Xy.distance(nearestParcel, nearestDelivery);

        // Also consider absolute values - don't travel too far for low-value parcels
        const MIN_VALUE_THRESHOLD = 10;
        const MAX_DIST_RATIO = 2.5;

        // If carrying ANY value and parcel is too far or low value, deliver
        if (carriedValue > 0 && distToDelivery <= distToParcel) {
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Delivery closer than parcel, deciding to deliver`);
            return true;
        }

        // If carried value is high enough, deliver
        if (carriedValue >= MIN_VALUE_THRESHOLD && distToDelivery < distToParcel) {
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: High value (${carriedValue}) and delivery closer, deciding to deliver`);
            return true;
        }

        // If parcel is too far compared to delivery
        if (totalTripWithParcel > totalTripToDelivery * MAX_DIST_RATIO) {
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Parcel too far (${totalTripWithParcel} vs ${totalTripToDelivery}), deciding to deliver`);
            return true;
        }

        // If the parcel is not valuable enough to justify the detour
        if (nearestParcel.reward < MIN_VALUE_THRESHOLD && carriedValue > 0) {
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Low value parcel (${nearestParcel.reward}), deciding to deliver`);
            return true;
        }

        // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Deciding to collect more (value=${nearestParcel.reward}, dist=${distToParcel})`);
        // Otherwise, collect more
        return false;
    }

    /**
     * Check if there are any available parcels on the grid
     * @returns {boolean}
     */
    hasVisibleParcels() {
        if (!this.agent?.grid) return false;
        for (let p of this.agent.grid.parcels.getIterator()) {
            if (!p.carriedBy) return true;
        }
        return false;
    }

    /**
     * Navigate to collect parcels
     */
    async collectParcels() {
        const agent = this.agent;

        // Pick up any parcels on current tile
            const currentTile = agent.grid.tiles.getOneByXy({ x: agent.x, y: agent.y });
            // Only free parcels count: carried ones follow their carrier's xy,
            // so the NPC's own load would otherwise retrigger pickup forever
            if (currentTile && agent.grid.parcels.getByXy(currentTile.xy).some((p) => !p.carriedBy)) {
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Picking up parcel on current tile`);
            await agent.commands.execute('pickup', {}, []);
            return;
        }

        // Find nearest parcel
        const nearestParcel = this.findNearestParcel();
        if (nearestParcel) {
            // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: Found parcel at (${nearestParcel.x}, ${nearestParcel.y}), setting up path`);
            this.setupPathTo(nearestParcel.x, nearestParcel.y);
            return;
        }

        // No parcels visible, explore
        // console.log(`[IntelligentParcelNPC] ${agent.id || 'NPC'}: No parcels found, exploring`);
        await this.explore();
    }

    /**
     * Navigate to delivery station
     */
    async deliverParcels() {
        const agent = this.agent;
            const currentTile = agent.grid.tiles.getOneByXy({ x: agent.x, y: agent.y });

        // If on delivery tile, deliver
        if (currentTile && currentTile.delivery) {
            await agent.commands.execute('putdown', {}, []);
            this.currentPath = [];
            this.currentTarget = null;
            return;
        }

        // Find nearest delivery tile
        const nearestDelivery = this.findNearestDelivery();
        if (nearestDelivery) {
            this.setupPathTo(nearestDelivery.x, nearestDelivery.y);
        }
    }

    /**
     * Find nearest parcel on the grid using Manhattan distance
     * @returns {{x: number, y: number, reward: number} | null}
     */
    findNearestParcel() {
        if (!this.agent?.grid) return null;

        let nearest = null;
        let minDist = Infinity;
        const myPos = { x: this.agent.x, y: this.agent.y };

        for (let parcel of this.agent.grid.parcels.getIterator()) {
            if (!parcel.carriedBy && !this.isUnreachable(parcel.x, parcel.y)) {
                const dist = Xy.distance(myPos, { x: parcel.x, y: parcel.y });
                // Prioritize higher reward parcels with slight weight
                const weightedDist = dist - (parcel.reward * 0.1);
                if (weightedDist < minDist) {
                    minDist = weightedDist;
                    nearest = { x: parcel.x, y: parcel.y, reward: parcel.reward };
                }
            }
        }

        return nearest;
    }

    /**
     * Find nearest delivery tile
     * @returns {{x: number, y: number} | null}
     */
    findNearestDelivery() {
        if (!this.deliveryTiles || this.deliveryTiles.length === 0) {
            this.senseDeliveryTiles();
        }

        if (!this.deliveryTiles || this.deliveryTiles.length === 0) return null;

        let nearest = null;
        let minDist = Infinity;
        const myPos = { x: this.agent.x, y: this.agent.y };

        for (let tile of this.deliveryTiles) {
            if (this.isUnreachable(tile.x, tile.y)) continue;
            const dist = Xy.distance(myPos, tile);
            if (dist < minDist) {
                minDist = dist;
                nearest = tile;
            }
        }

        return nearest;
    }

    /**
     * Find path using A* pathfinding
     * @param {number} startX
     * @param {number} startY
     * @param {number} targetX
     * @param {number} targetY
     * @param {{avoidLocked?: boolean}} [options] avoidLocked: route around
     *        locked tiles (occupied by other agents, or by their moves)
     * @returns {Array<{x: number, y: number}>}
     */
    findPath(startX, startY, targetX, targetY, { avoidLocked = false } = {}) {
        const agent = this.agent;
        const grid = agent.grid;

        // Simple BFS for now (can be upgraded to A*)
        /** @type {Array<{pos: {x: number, y: number}, path: Array<{x: number, y: number}>}>} */
        const queue = [{ pos: { x: startX, y: startY }, path: [] }];
        /** @type {Set<string>} */
        const visited = new Set();
        visited.add(`${startX},${startY}`);

        while (queue.length > 0) {
            const current = queue.shift();

            // Reached target
            if (current.pos.x === targetX && current.pos.y === targetY) {
                return current.path;
            }

            // Explore neighbors
            for (let i = 0; i < 4; i++) {
                const newX = current.pos.x + relPos[i].x;
                const newY = current.pos.y + relPos[i].y;
                const key = `${newX},${newY}`;

                if (visited.has(key)) continue;

                const tile = grid.tiles.getOneByXy({ x: newX, y: newY });
                if (!tile || !tile.walkable) continue;
                if (avoidLocked && tile.locked) continue;

                // Check if current tile allows exit in this direction
                const currentTile = grid.tiles.getOneByXy(current.pos);
                if (!currentTile.allowsExitInDirection(relPos[i].x, relPos[i].y)) continue;

                // Check if new tile allows movement from current position
                if (!tile.allowsMovementFrom(current.pos.x, current.pos.y)) continue;

                visited.add(key);
                const newPath = [...current.path, { x: newX, y: newY }];
                queue.push({ pos: { x: newX, y: newY }, path: newPath });
            }
        }

        // No path found
        return [];
    }

    /**
     * Explore the map when no parcels are visible
     */
    async explore() {
        const agent = this.agent;

        // Find nearest unvisited tile
        let nearestUnvisited = null;
        let minDist = Infinity;
        const myPos = { x: agent.x, y: agent.y };

        for (let tile of agent.grid.tiles.getIterator()) {
            if (tile.walkable && !this.visitedTiles.has(`${tile.x},${tile.y}`) && !this.isUnreachable(tile.x, tile.y)) {
                const dist = Xy.distance(myPos, { x: tile.x, y: tile.y });
                if (dist < minDist) {
                    minDist = dist;
                    nearestUnvisited = { x: tile.x, y: tile.y };
                }
            }
        }

        if (nearestUnvisited) {
            this.setupPathTo(nearestUnvisited.x, nearestUnvisited.y);
        } else {
            // All tiles visited, reset and start over
            this.visitedTiles.clear();
            // Make a random move
            const index = Math.floor(this.agent.grid.random() * 4);
            await agent.commands.execute(actions[index], {}, false);
        }
    }
}

export default IntelligentCollector;
