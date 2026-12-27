<script setup>
    import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';

    /**
     * Preview of a game map drawn in the browser from its tiles: no server-rendered image is involved,
     * so it always reflects the level being edited. It shows the sensing area, the mission cells and
     * the NPCs, wandering at random over the walkable tiles with the movement timing of the level.
     */
    const props = defineProps({
        /** @type {import('vue').PropType<import('@unitn-asa/deliveroo-js-sdk/client').IOGameOptions>} */
        level: { type: Object, default: () => ({}) }
    });

    const ARROWS = ['↑', '→', '↓', '←'];

    /** Pixels per tile of the canvas (it is scaled to the card by CSS) */
    const CELL = 10;
    const PADDING = 1;

    /** @type {import('vue').Ref<HTMLCanvasElement|null>} */
    const canvas = ref(null);
    /** Overlay with the NPCs, redrawn at every frame: they are too many for one DOM element each */
    /** @type {import('vue').Ref<HTMLCanvasElement|null>} */
    const npcCanvas = ref(null);

    // Rows are stored top-to-bottom, two characters per tile: the type, followed by a space or by '!' (crate)
    const rows = computed(() =>
        (props.level?.map?.tiles ?? []).map( row => String(row).match(/.{1,2}/g)?.map( tile => tile.trim() ) ?? [] )
    );
    const width = computed(() => props.level?.map?.width || Math.max( 0, ...rows.value.map( row => row.length ) ));
    const height = computed(() => props.level?.map?.height || rows.value.length);

    /** @param {string} type */
    function tileStyle ( type ) {
        switch ( type ) {
            case '↑': case '→': case '↓': case '←': return { color: '#3b82f6', alpha: 0.8 };
            case '0': return { color: 'grey', alpha: 0.1 };
            case '1': return { color: 'green', alpha: 1 };
            case '2': return { color: 'red', alpha: 1 };
            case '3': return { color: 'lightgray', alpha: 1 };
            case '5': case '5!': return { color: 'yellow', alpha: 1 };
            case '6': return { color: '#f97316', alpha: 1 }; // battery spawner
            case '7': return { color: '#92400e', alpha: 1 }; // door
            case '8': return { color: '#facc15', alpha: 1 }; // key spawner
            case '9': return { color: '#7f1d1d', alpha: 1 }; // double delivery
            default: return { color: 'purple', alpha: 1 };
        }
    }

    /** Tile (row from the top, column) within the sensing distance of the map center */
    function inSensingArea ( row, col ) {
        const observationDistance = props.level?.player?.observation_distance ?? 0;
        if ( observationDistance === -1 ) return false;
        const centerX = Math.floor( width.value / 2 );
        const centerY = Math.floor( height.value / 2 );
        return Math.abs( col - centerX ) + Math.abs( height.value - 1 - row - centerY ) <= observationDistance;
    }

    function draw () {
        const el = canvas.value;
        if ( !el || !width.value || !height.value ) return;
        el.width = width.value * CELL;
        el.height = height.value * CELL;
        if ( npcCanvas.value ) {
            npcCanvas.value.width = el.width;
            npcCanvas.value.height = el.height;
        }
        const ctx = el.getContext('2d');
        if ( !ctx ) return;

        ctx.fillStyle = '#252f3d';
        ctx.fillRect( 0, 0, el.width, el.height );

        rows.value.forEach( ( row, r ) => row.forEach( ( type, c ) => {
            const { color, alpha } = tileStyle( type );
            ctx.globalAlpha = alpha;
            ctx.fillStyle = color;
            ctx.fillRect( c * CELL + PADDING, r * CELL + PADDING, CELL - 2 * PADDING, CELL - 2 * PADDING );
            ctx.globalAlpha = 1;
            if ( ARROWS.includes(type) ) {
                ctx.fillStyle = 'black';
                ctx.font = '8px Arial';
                ctx.textAlign = 'center';
                ctx.fillText( type, c * CELL + CELL / 2, r * CELL + CELL - 2 );
            }
            if ( inSensingArea( r, c ) ) {
                ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
                ctx.fillRect( c * CELL, r * CELL, CELL, CELL );
            }
        } ) );
    }

    onMounted( draw );
    watch( [ rows, width, height, () => props.level?.player?.observation_distance ], draw, { flush: 'post' } );

    // Mission cells (goto / deliverAt coordinates) as percentage boxes over the map.
    const missionCells = computed(() => {
        const W = width.value, H = height.value;
        if ( !W || !H ) return [];
        return ( props.level?.missions ?? [] )
            .flatMap( m => m?.coordinates ?? [] )
            .map( ({ x, y }) => ({ key: `${x},${y}`, ...box( x, y ) }) );
    });

    /** Percentage box of the tile at game coordinates (x, y), where y grows upwards */
    function box ( x, y ) {
        return {
            left: ( x / width.value ) * 100,
            top: ( ( height.value - 1 - y ) / height.value ) * 100,
            width: 100 / width.value,
            height: 100 / height.value
        };
    }

    /** `moving_event`: "frame", "infinite" or a time like "500ms", "2s" -> pause between movements in ms */
    function waitOf ( movingEvent ) {
        if ( movingEvent === 'frame' ) return 0;
        if ( !movingEvent || movingEvent === 'infinite' ) return 2000;
        const match = String( movingEvent ).match( /(\d+)\s*(s|ms)?/ );
        return match ? parseInt( match[1] ) * ( match[2] === 'ms' ? 1 : 1000 ) : 2000;
    }

    /** Time to move one tile, which is also the duration of the glide from a tile to the next */
    const movementMs = computed(() => props.level?.player?.movement_duration || 1000);

    /** Walkable tile at game coordinates (x, y): inside the map, not void (0) and without a crate (!) */
    function walkable ( x, y ) {
        const type = rows.value[ height.value - 1 - y ]?.[ x ];
        return type !== undefined && type !== '0' && !type.endsWith('!');
    }

    /**
     * @typedef {{ x: number, y: number, fromX: number, fromY: number, movedAt: number, wait: number, nextMoveAt: number }} PreviewNpc
     */

    // Plain objects mutated at every frame: not reactive on purpose
    /** @type {PreviewNpc[]} */
    let npcs = [];

    function placeNpcs () {
        const W = width.value, H = height.value;
        const free = [];
        for ( let x = 0; x < W; x++ ) for ( let y = 0; y < H; y++ ) if ( walkable( x, y ) ) free.push({ x, y });
        const now = performance.now();
        npcs = free.length === 0 ? [] : ( props.level?.npcs ?? [] ).flatMap( npcType => {
            const wait = waitOf( npcType.moving_event );
            return Array.from({ length: Math.max( 0, npcType.count || 0 ) }, () => {
                const { x, y } = free[ Math.floor( Math.random() * free.length ) ];
                return { x, y, fromX: x, fromY: y, movedAt: now, wait, nextMoveAt: now + Math.random() * ( movementMs.value + wait ) };
            });
        } );
    }

    const DIRECTIONS = [ [1, 0], [-1, 0], [0, 1], [0, -1] ];

    /** Move the NPCs whose pause is over to a random walkable neighbour tile */
    function step ( /** @type {number} */ now ) {
        for ( const npc of npcs ) {
            if ( now < npc.nextMoveAt ) continue;
            npc.nextMoveAt = now + movementMs.value + npc.wait;
            const options = DIRECTIONS.filter( ([ dx, dy ]) => walkable( npc.x + dx, npc.y + dy ) );
            if ( options.length === 0 ) continue;
            const [ dx, dy ] = options[ Math.floor( Math.random() * options.length ) ];
            npc.fromX = npc.x;
            npc.fromY = npc.y;
            npc.movedAt = now;
            npc.x += dx;
            npc.y += dy;
        }
    }

    /** Displayed pixels per canvas pixel, to keep the NPC dots visible on large maps */
    let scale = 1;

    function drawNpcs ( /** @type {number} */ now ) {
        const el = npcCanvas.value;
        const ctx = el?.getContext('2d');
        if ( !el || !ctx ) return;
        ctx.clearRect( 0, 0, el.width, el.height );
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = 'white';
        const radius = Math.max( CELL * 0.3, 2.5 / scale );
        ctx.lineWidth = Math.max( 1, 1 / scale );
        for ( const npc of npcs ) {
            const t = Math.min( 1, ( now - npc.movedAt ) / movementMs.value );
            const x = npc.fromX + ( npc.x - npc.fromX ) * t;
            const y = npc.fromY + ( npc.y - npc.fromY ) * t;
            ctx.beginPath();
            ctx.arc( ( x + 0.5 ) * CELL, ( height.value - 1 - y + 0.5 ) * CELL, radius, 0, 2 * Math.PI );
            ctx.fill();
            ctx.stroke();
        }
    }

    // New random positions when the map or the NPCs of the level change
    watch(
        () => [ rows.value, width.value, height.value, JSON.stringify( props.level?.npcs ), movementMs.value ],
        placeNpcs,
        { immediate: true }
    );

    // The loop runs only while the preview is on screen (the levels list has many of them)
    const root = ref(null);
    /** @type {number|undefined} */
    let frame;
    /** @type {IntersectionObserver|undefined} */
    let intersection;
    /** @type {ResizeObserver|undefined} */
    let resize;

    function loop ( /** @type {number} */ now ) {
        step( now );
        drawNpcs( now );
        frame = requestAnimationFrame( loop );
    }

    function setRunning ( /** @type {boolean} */ running ) {
        if ( running && frame === undefined ) frame = requestAnimationFrame( loop );
        else if ( !running && frame !== undefined ) { cancelAnimationFrame( frame ); frame = undefined; }
    }

    onMounted(() => {
        intersection = new IntersectionObserver( entries => setRunning( entries.some( e => e.isIntersecting ) ) );
        resize = new ResizeObserver( () => {
            if ( canvas.value && canvas.value.clientWidth ) scale = canvas.value.clientWidth / canvas.value.width;
        } );
        if ( root.value ) intersection.observe( root.value );
        if ( canvas.value ) resize.observe( canvas.value );
    });
    onBeforeUnmount(() => {
        intersection?.disconnect();
        resize?.disconnect();
        setRunning( false );
    });
</script>

<template>
    <!-- The wrapper takes the aspect ratio of the map -->
    <div v-if="width && height" ref="root" class="relative flex items-center justify-center">
        <div
            class="relative rounded-lg overflow-hidden"
            :style="{
                aspectRatio: `${width}/${height}`,
                width: `min(100%, ${(10 * width / height).toFixed(3)}rem)`
            }"
        >
            <canvas ref="canvas" class="absolute inset-0 w-full h-full"></canvas>
            <canvas ref="npcCanvas" class="absolute inset-0 w-full h-full pointer-events-none"></canvas>

            <div
                v-for="cell in missionCells"
                :key="`mission-${cell.key}`"
                class="absolute bg-yellow-300 ring-2 ring-yellow-100 pointer-events-none animate-pulse"
                :style="{ left: `${cell.left}%`, top: `${cell.top}%`, width: `${cell.width}%`, height: `${cell.height}%` }"
            />

            <span class="absolute top-1 right-1 badge badge-sm badge-ghost font-mono">{{ width }}×{{ height }}</span>
        </div>
    </div>
</template>
