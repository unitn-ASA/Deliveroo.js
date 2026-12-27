<script setup>
    import { computed, ref, watch } from 'vue';
    import { connection } from '@/states/myConnection.js';
    import api from '../../utils/api.js';
    import MapPreview from './MapPreview.vue';

    const props = defineProps({
        modelValue: { type: Object, default: () => ({}) }
    });

    const emit = defineEmits(['update:modelValue', 'openGameOptions']);

    /** This is done only to forcefully apply JSDoc typing on props.level */
    /** @type {import('vue').Ref< import('@unitn-asa/deliveroo-js-sdk/client').IOGameOptions & { self?: string } >} */
    // @ts-ignore
    const level = ref({});

    // Replaced, not merged: a key deleted from the model (e.g. from the JSON editor) must disappear from the card
    watch(() => props.modelValue, (newValue) => {
        level.value = { ...newValue };
    }, { immediate: true, deep: true });

    // Player attributes seeded at agent creation (plugin-owned, e.g. movement_mode)
    const attributeCount = computed(() => Object.keys(level.value?.player?.attributes ?? {}).length);

    async function loadLevel() {
        await api.patchConfig(connection.token, { GAME: level.value });
        // emit('update:modelValue', level);
    }

    function openGameOptions() {
        emit('openGameOptions', level.value);
    }
</script>

<template>
    <div class="card bg-base-200 text-base-content shadow-sm hover:shadow-xl transition-shadow duration-300">
        <div class="card-body relative p-3 gap-2">

            <!-- Header: title on its own row, description when present -->
            <div>
                <h3 class="text-base font-semibold truncate text-center tooltip" :data-tip="'Title: ' + level?.title">
                    {{ level?.title }}
                </h3>
                <div class="text-xs italic text-base-content/60 line-clamp-3 text-center tooltip" v-if="level?.description" :data-tip="level?.description">
                    {{ level?.description }}
                </div>
            </div>

            <!-- Player: compact chips + attributes (no container box, tooltip kept) -->
            <div class="text-xs tooltip"
                    :data-tip="JSON.stringify(level?.player, null, 2)"
                    v-if="level?.player">

                <div class="flex flex-wrap gap-1 items-center">
                    <span class="inline-flex items-center gap-1 px-1.5 py-1 bg-base-300 rounded-lg text-xs">
                        <span class="opacity-60">move</span>
                        <span class="font-mono">{{ level?.player?.movement_duration }}ms</span>
                    </span>
                    <span class="inline-flex items-center gap-1 px-1.5 py-1 bg-base-300 rounded-lg text-xs">
                        <span class="opacity-60">cap</span>
                        <span class="font-mono">{{ level?.player?.capacity == -1 ? '∞' : level?.player?.capacity }}</span>
                    </span>
                    <span class="inline-flex items-center gap-1 px-1.5 py-1 bg-base-300 rounded-lg text-xs">
                        <span class="opacity-60">obs</span>
                        <span class="font-mono">{{ level?.player?.observation_distance == -1 ? '∞' : level?.player?.observation_distance }}</span>
                    </span>
                </div>

                <!-- Attributes seeded at agent creation (plugin-owned) -->
                <div class="flex flex-wrap gap-1 items-center mt-1" v-if="attributeCount > 0">
                    <span v-for="(value, key) in (level?.player?.attributes ?? {})" :key="key" class="inline-flex items-center gap-1 px-1.5 py-1 bg-base-300 rounded-lg text-xs font-mono">
                        <span class="opacity-60">{{ key }}</span>
                        <span class="text-info">{{ value }}</span>
                    </span>
                </div>

            </div>

            <!-- Plugins + NPCs -->
            <div class="flex flex-wrap gap-1 items-center" v-if="(level?.npcs && level?.npcs.length) || level?.plugins?.length">
                <span v-for="plugin in (level?.plugins ?? [])" :key="plugin"
                        class="badge badge-sm font-mono bg-primary/20 text-primary tooltip"
                        :data-tip="'Plugin: ' + plugin">
                    {{ plugin }}
                </span>
                <span v-for="npc in level?.npcs" :key="npc.type"
                        class="inline-flex items-center gap-1 px-1.5 py-1 bg-base-300 rounded-lg text-xs tooltip"
                        :data-tip="JSON.stringify(npc, null, 2)">
                    🤖 <span class="font-mono">{{ npc.count }}×</span>
                    {{ npc.type }}
                </span>
            </div>

            <!-- Parcels -->
            <div class="px-1.5 py-1 bg-base-300 rounded-lg text-xs font-mono tooltip flex flex-wrap gap-x-2 gap-y-0.5 items-center justify-between"
                    :data-tip="JSON.stringify(level?.parcels, null, 2)"
                    v-if="level?.parcels">
                <span>📦 {{ level?.parcels.max }}× @{{ level?.parcels.generation_event }}</span>
                <span class="text-success">{{ level?.parcels.reward_avg }}±{{ level?.parcels.reward_variance }}</span>
                <span class="text-error" v-if="level?.parcels.decaying_event !== 'infinite'">−1pt/{{ level?.parcels.decaying_event }}</span>
                <span class="text-error" v-else>no decay</span>
            </div>

            <MapPreview :level="level" />

            <!-- Action Buttons -->
            <div class="flex gap-2">
                <button class="btn btn-primary btn-xs flex-1 tooltip" @click="loadLevel()" :data-tip="'Start ' + level?.title">
                    🏁 start
                </button>
                <button class="btn btn-secondary btn-xs flex-1 tooltip" @click="openGameOptions()" data-tip="Edit game options">
                    🛠 edit
                </button>
            </div>
        </div>
    </div>
</template>
