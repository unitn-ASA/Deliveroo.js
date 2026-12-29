<script setup>
    import { ref, shallowRef, computed, onMounted, onBeforeUnmount } from 'vue';
    import { Simulation } from '@unitn-asa/deliveroo-js-core';
    import { DjsClientSocket } from '@unitn-asa/deliveroo-js-sdk/client';

    /**
     * A game that runs entirely in this tab: the world of @unitn-asa/deliveroo-js-core on a simulated clock,
     * one player driven by the buttons or the keyboard through the SDK, an action log of the match and its replay.
     * No server is involved.
     */

    // The games shipped in @unitn-asa/deliveroo-js-assets, bundled with the webapp
    const gameFiles = import.meta.glob('@games/*.json', { import: 'default' });
    const gameNames = Object.keys(gameFiles).map(path => /** @type {string} */ (path.split('/').pop()).replace(/\.json$/, '')).sort();

    const CELL = 28;
    const SPEEDS = [1, 4, 20, Infinity];

    const gameName = ref(gameNames.includes('gamekit_test') ? 'gamekit_test' : gameNames[0]);
    const seed = ref(1);
    const speed = ref(1);
    const running = ref(false);
    const playerName = ref('me');

    /** @type {import('vue').ShallowRef<Simulation|null>} */
    const sim = shallowRef(null);
    /** @type {any} */
    let socket = null;
    let myId = '';
    const frame = ref(0);
    const score = ref(0);
    const carrying = ref(0);
    const message = ref('');
    const actions = ref(0);

    /** Replay of a loaded log */
    /** @type {import('vue').Ref<import('@unitn-asa/deliveroo-js-core').ActionLog|null>} */
    const loadedLog = ref(null);
    const replaying = computed(() => loadedLog.value !== null);
    const replayFrame = ref(0);

    /** @type {import('vue').Ref<HTMLCanvasElement|null>} */
    const canvas = ref(null);
    let raf = 0;

    const COLORS = { '0': '#6b7280', '1': '#16a34a', '2': '#dc2626', '3': '#d1d5db', '5': '#eab308', '6': '#f97316', '7': '#92400e', '8': '#facc15', '9': '#7f1d1d' };

    /** @param {Simulation} s */
    function size (s) {
        return { w: s.grid.tiles.getMaxX() + 1, h: s.grid.tiles.getMaxY() + 1 };
    }

    function draw () {
        raf = requestAnimationFrame(draw);
        const s = sim.value, el = canvas.value;
        if (!s || !el) return;
        frame.value = s.clock.frame;
        const { w, h } = size(s);
        if (el.width !== w * CELL || el.height !== h * CELL) { el.width = w * CELL; el.height = h * CELL; }
        const ctx = /** @type {CanvasRenderingContext2D} */ (el.getContext('2d'));
        ctx.clearRect(0, 0, el.width, el.height);
        // y grows upwards: row 0 of the screen is the highest y
        const sx = (/** @type {number} */ x) => x * CELL, sy = (/** @type {number} */ y) => (h - 1 - y) * CELL;
        for (const t of s.grid.tiles.getIterator()) {
            ctx.fillStyle = COLORS[String(t.type)] ?? '#a855f7';
            ctx.globalAlpha = String(t.type) === '0' ? 0.25 : 1;
            ctx.fillRect(sx(t.x) + 1, sy(t.y) + 1, CELL - 2, CELL - 2);
        }
        ctx.globalAlpha = 1;
        ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        let mine = 0;
        for (const p of s.grid.parcels.getIterator()) {
            if (p.carriedBy) { if (p.carriedBy.id === myId) mine++; continue; }
            ctx.fillStyle = '#facc15'; ctx.strokeStyle = '#854d0e';
            ctx.beginPath(); ctx.arc(sx(p.x) + CELL / 2, sy(p.y) + CELL / 2, CELL / 2 - 4, 0, 7); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#422006'; ctx.fillText(String(Math.round(p.reward)), sx(p.x) + CELL / 2, sy(p.y) + CELL / 2);
        }
        for (const a of s.grid.agents.getIterator()) {
            if (a.x === undefined) continue;
            ctx.fillStyle = a.id === myId ? '#2563eb' : '#374151';
            ctx.beginPath(); ctx.arc(sx(a.x) + CELL / 2, sy(a.y) + CELL / 2, CELL / 2 - 6, 0, 7); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.fillText(a.name?.[0] ?? '?', sx(a.x) + CELL / 2, sy(a.y) + CELL / 2);
        }
        const me = s.grid.agents.get(myId);
        score.value = me?.score ?? 0;
        carrying.value = mine;
        actions.value = s.log.entries.length;
    }

    /** Start a new match, or the one to be replayed */
    async function newGame () {
        stop();
        loadedLog.value = null;
        const game = await gameFiles[`/${gameName.value}.json`]?.() ?? await Object.entries(gameFiles).find(([p]) => p.endsWith(`/${gameName.value}.json`))?.[1]();
        attach(new Simulation({ game, seed: Number(seed.value) || 1 }), true);
        message.value = '';
    }

    /** @param {Simulation} s @param {boolean} play */
    function attach (s, play) {
        sim.value?.dispose();
        sim.value = s;
        socket = null;
        myId = '';
        if (play) {
            socket = DjsClientSocket.enhance(/** @type {any} */ (s.connect({ name: playerName.value })));
            socket.me.then((/** @type {any} */ me) => { myId = me.id; });
        }
        s.clock.step(2);
    }

    function start () {
        if (!sim.value || replaying.value) return;
        sim.value.start(speed.value);
        running.value = true;
    }
    function stop () { sim.value?.stop(); running.value = false; }
    function toggle () { running.value ? stop() : start(); }
    function setSpeed (/** @type {number} */ value) {
        speed.value = value;
        if (running.value) { stop(); start(); }
    }
    async function stepOnce () { stop(); await sim.value?.step(); }

    /** @typedef {'up'|'down'|'left'|'right'|'pickup'|'putdown'} Command */

    /**
     * Send one command and wait for its acknowledgement. A move sent while the previous one is still going is
     * refused by the game, so the commands go one at a time: see {@link pump}.
     * @param {Command} command
     * @returns {Promise<boolean>} false if the game refused it (a wall, an agent in the way)
     */
    async function send (command) {
        try {
            const result = command === 'pickup' ? await socket.emitPickup()
                : command === 'putdown' ? await socket.emitPutdown()
                : await socket.emitMove(command);
            return result !== false;
        } catch (error) { message.value = String(error?.message ?? error); return false; }
    }

    /** Direction keys held down, most recent last: the player keeps moving while one is held, as in the main webapp */
    /** @type {Command[]} */
    const held = [];
    /** A command pressed while another one was going: it is not lost */
    /** @type {Command|null} */
    let pending = null;
    let pumping = false;

    /** Send the pending command, then the held direction, one after the other, as soon as the previous one is done. */
    async function pump () {
        if (pumping) return;
        pumping = true;
        try {
            while (socket && !replaying.value && running.value && (pending || held.length)) {
                const command = pending ?? held[held.length - 1];
                pending = null;
                const done = await send(command);
                // against a wall: wait for the key to be pressed again instead of asking in a loop
                if (!done && !pending) { held.length = 0; }
            }
        } finally { pumping = false; }
    }

    /** One command, from a button or a key press @param {Command} command */
    function tap (command) {
        if (!socket || replaying.value) return;
        if (!running.value) { message.value = 'paused: press play or step'; return; }
        message.value = '';
        pending = command;
        pump();
    }

    const KEYS = { ArrowUp: 'up', w: 'up', ArrowDown: 'down', s: 'down', ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right', q: 'pickup', e: 'putdown' };
    /** @param {KeyboardEvent} event @returns {Command|undefined} */
    const commandOf = (event) => {
        const tag = /** @type {HTMLElement} */ (event.target)?.tagName;
        if (tag === 'INPUT' || tag === 'SELECT') return undefined;
        return /** @type {any} */ (KEYS)[event.key];
    };
    /** @param {KeyboardEvent} event */
    function onKeyDown (event) {
        const command = commandOf(event);
        if (!command) return;
        event.preventDefault();
        if (event.repeat) return; // holding a key is handled by the pump
        if (command !== 'pickup' && command !== 'putdown' && !held.includes(command)) held.push(command);
        tap(command);
    }
    /** @param {KeyboardEvent} event */
    function onKeyUp (event) {
        const command = commandOf(event);
        const i = command ? held.indexOf(command) : -1;
        if (i >= 0) held.splice(i, 1);
    }

    // --- action log and replay
    function downloadLog () {
        if (!sim.value) return;
        const blob = new Blob([JSON.stringify(sim.value.log)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${gameName.value}-seed${sim.value.seed}.actionlog.json`;
        a.click();
        URL.revokeObjectURL(a.href);
    }
    /** @param {Event} event */
    async function loadLog (event) {
        const file = /** @type {HTMLInputElement} */ (event.target).files?.[0];
        if (!file) return;
        try {
            const log = JSON.parse(await file.text());
            if (log.version !== 1 || !log.game || !Array.isArray(log.entries)) throw new Error('not an action log');
            stop();
            loadedLog.value = log;
            await seek(log.frames);
            message.value = `replaying ${log.entries.length} actions of ${log.frames} frames`;
        } catch (error) { message.value = `cannot load the log: ${error.message}`; }
    }
    /** Show the match as it was at a frame: replay it from the start. @param {number} target */
    async function seek (target) {
        const log = loadedLog.value;
        if (!log) return;
        replayFrame.value = target;
        const s = await Simulation.replay(log, { until: target });
        const first = log.entries.find(e => e.type === 'join');
        myId = first?.agent ?? '';
        sim.value?.dispose();
        sim.value = s;
        socket = null;
    }
    let playTimer = 0;
    function playReplay () {
        const log = loadedLog.value;
        if (!log) return;
        clearInterval(playTimer);
        if (replayFrame.value >= log.frames) replayFrame.value = 0;
        playTimer = window.setInterval(async () => {
            if (replayFrame.value >= log.frames) { clearInterval(playTimer); return; }
            await seek(Math.min(log.frames, replayFrame.value + Math.max(1, Math.round(2 * (speed.value === Infinity ? 40 : speed.value)))));
        }, 100);
    }
    async function backToPlaying () { clearInterval(playTimer); await newGame(); }

    onMounted(() => { window.addEventListener('keydown', onKeyDown); window.addEventListener('keyup', onKeyUp); raf = requestAnimationFrame(draw); newGame(); });
    onBeforeUnmount(() => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); cancelAnimationFrame(raf); clearInterval(playTimer); sim.value?.dispose(); });
</script>

<template>
    <main class="min-h-screen bg-base-300 text-base-content p-6">
        <div class="max-w-4xl mx-auto">
            <h1 class="text-xl mb-1">Deliveroo.js lite</h1>
            <p class="text-sm opacity-70 mb-4">The game runs in this tab, on a simulated clock: no server. Arrows or WASD to move, Q pickup, E putdown.</p>

            <div class="flex flex-wrap gap-3 items-end mb-4">
                <label class="form-control">
                    <span class="label-text text-xs">Game</span>
                    <select class="select select-bordered select-sm" v-model="gameName" @change="newGame">
                        <option v-for="name in gameNames" :key="name" :value="name">{{ name }}</option>
                    </select>
                </label>
                <label class="form-control">
                    <span class="label-text text-xs">Seed</span>
                    <input class="input input-bordered input-sm w-24" type="number" v-model="seed" @change="newGame" />
                </label>
                <button class="btn btn-sm" @click="newGame">New game</button>
            </div>

            <div class="flex flex-wrap gap-6">
                <div>
                    <canvas ref="canvas" class="bg-base-100 rounded border border-base-content/20 max-w-full"></canvas>
                    <div class="text-xs mt-1 opacity-80">frame {{ frame }} · score {{ score }} · carrying {{ carrying }} · {{ actions }} logged entries</div>
                    <div class="text-xs text-warning min-h-4">{{ message }}</div>
                </div>

                <div class="flex flex-col gap-4">
                    <div v-if="!replaying" class="flex flex-col gap-3">
                        <div class="flex gap-2 items-center">
                            <button class="btn btn-sm btn-primary" @click="toggle">{{ running ? 'Pause' : 'Play' }}</button>
                            <button class="btn btn-sm" :disabled="running" @click="stepOnce">Step</button>
                            <select class="select select-bordered select-sm" :value="speed" @change="setSpeed(Number(/** @type {HTMLSelectElement} */ ($event.target).value))">
                                <option v-for="s in SPEEDS" :key="s" :value="s">{{ s === Infinity ? 'max' : s + '×' }}</option>
                            </select>
                        </div>

                        <div class="grid grid-cols-3 gap-1 w-36">
                            <span></span><button class="btn btn-sm" @click="tap('up')">↑</button><span></span>
                            <button class="btn btn-sm" @click="tap('left')">←</button>
                            <button class="btn btn-sm" @click="tap('down')">↓</button>
                            <button class="btn btn-sm" @click="tap('right')">→</button>
                            <button class="btn btn-sm btn-outline col-span-3" @click="tap('pickup')">pick up</button>
                            <button class="btn btn-sm btn-outline col-span-3" @click="tap('putdown')">put down</button>
                        </div>
                    </div>

                    <div class="flex flex-col gap-2">
                        <span class="text-xs opacity-70">Action log</span>
                        <button class="btn btn-sm" :disabled="replaying" @click="downloadLog">Download log</button>
                        <label class="btn btn-sm btn-outline">
                            Load log and replay
                            <input type="file" accept=".json,application/json" class="hidden" @change="loadLog" />
                        </label>
                    </div>

                    <div v-if="replaying" class="flex flex-col gap-2">
                        <input type="range" class="range range-sm" min="0" :max="loadedLog?.frames" :value="replayFrame" @input="seek(Number(/** @type {HTMLInputElement} */ ($event.target).value))" />
                        <div class="flex gap-2">
                            <button class="btn btn-sm btn-primary" @click="playReplay">Play replay</button>
                            <button class="btn btn-sm" @click="backToPlaying">Back to play</button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </main>
</template>
