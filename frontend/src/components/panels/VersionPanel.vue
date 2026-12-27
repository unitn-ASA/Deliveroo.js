<script setup>
    
import { ref, onMounted, computed } from 'vue';

    /** `compact`: one short line of versions (full names in the tooltip) instead of the expandable list. */
    defineProps({ compact: { type: Boolean, default: false } });

    /** @type {string} */
    const frontendCommitHash = __COMMIT_HASH__;

    /** Versions of the packages the webapp was built with, by full package name.
     * @type {Record<string, string>} */
    const frontendPackages = __PACKAGE_VERSIONS__;

    /** @type {import('vue').Ref<string>} */
    const backendCommitHash = ref("");

    /** Versions of the packages the server runs with, by full package name.
     * @type {import('vue').Ref<Record<string, string>>} */
    const backendPackages = ref({});

    /** @type {import('vue').Ref<any>} */
    const backendHashCompare = ref({});

    const HOST = import.meta.env.VITE_SOCKET_IO_HOST || window.location.origin;

    onMounted (() => {

        fetch( HOST+'/api' )
        .then( res => res.json() )
        .then( data => {
            // console.log(data);
            backendCommitHash.value = data.commitHash;
            backendPackages.value = data.packages || {};
            // https://docs.github.com/en/rest/commits/commits?apiVersion=2022-11-28#compare-two-commits
            fetch( `https://api.github.com/repos/unitn-asa/Deliveroo.js/compare/HEAD...${data.commitHash}` )
            .then( res => {
                if (!res.ok) {
                    if (res.status == 404)
                        throw new Error(`Commit not found on GitHub.`);
                    else
                        throw new Error(`${res.status}. Reached GitHub API limit, cannot compare commits.`);
                }
                return res.json();
            } )
            .then( data => {
                backendHashCompare.value = data;
            } )
            .catch( err => {
                backendHashCompare.value = { message: err.message || 'Failed to compare commits' };
            } );
        } )
        .catch( err => {
            backendHashCompare.value = { message: 'Failed to fetch commitHash from '+HOST+'/api' };
        } );

    })

    const serverRows = computed( () => Object.entries( backendPackages.value ) );
    const webappRows = Object.entries( frontendPackages );

    /** A package the server and the webapp were both built with, at different versions. */
    function mismatch ( /** @type {string} */ name ) {
        return name in backendPackages.value && name in frontendPackages
            && backendPackages.value[name] !== frontendPackages[name];
    }

    const PREFIX = '@unitn-asa/deliveroo-js-';
    const shortName = ( /** @type {string} */ name ) => name.replace( PREFIX, '' );

    /** Compact line: the packages the server runs with, plus the webapp when it differs from the one the server serves. */
    const compactRows = computed( () => {
        const rows = serverRows.value
            .filter( ([ name ]) => name !== PREFIX + 'webapp-dist' )
            .map( ([ name, version ]) => ({ label: shortName(name), version, warn: mismatch(name) }) );
        const uiVersion = frontendPackages[ PREFIX + 'webapp' ];
        const served = backendPackages.value[ PREFIX + 'webapp-dist' ];
        if ( served && uiVersion && served !== uiVersion )
            rows.push({ label: 'webapp', version: uiVersion, warn: true });
        return rows;
    } );

    /** Full names and versions of both lists, for the tooltip of the compact line. */
    const compactTitle = computed( () => [
        'Server',
        ...serverRows.value.map( ([ name, version ]) => `${name} ${version}` ),
        'Webapp, built with',
        ...webappRows.map( ([ name, version ]) => `${name} ${version}` )
    ].join('\n') );

</script>

<template>
    <main class="text-left" :class="compact ? 'text-[10px] leading-tight flex flex-wrap items-baseline gap-x-2' : 'text-sm'">

        <div>

            Build
            <a v-bind:href="'https://github.com/unitn-ASA/Deliveroo.js/commit/'+backendCommitHash">
                {{backendCommitHash?.slice(0,7)}}
            </a>
            <span v-if="frontendCommitHash!=backendCommitHash">
                (UI
                <a v-bind:href="'https://github.com/unitn-ASA/Deliveroo.js/commit/'+frontendCommitHash">
                    {{frontendCommitHash?.slice(0,7)}}
                </a>
                )
            </span>

        </div>

        <div class="">
            <span v-if="backendHashCompare?.behind_by || backendHashCompare?.ahead_by">
                <span v-if="backendHashCompare?.behind_by">
                    {{backendHashCompare?.behind_by}} commit(s) behind
                </span>
                <span v-if="backendHashCompare?.ahead_by">
                    {{backendHashCompare?.ahead_by}} commit(s) ahead of
                </span>
                main
            </span>
            <span v-else-if="backendHashCompare?.url">
                Up to date with main
            </span>
            <span v-else class="tooltip tooltip-error" :data-tip="backendHashCompare.message">
                Cannot verify possible updates
            </span>

        </div>

        <div v-if="compact" class="tooltip tooltip-bottom text-left before:whitespace-pre before:max-w-none before:text-[10px]" :data-tip="compactTitle">
            <template v-for="(row, i) in compactRows" :key="row.label">
                <span v-if="i" class="opacity-50"> · </span>
                <span>{{ row.label }} <span :class="{ 'text-warning': row.warn }">{{ row.version }}</span></span>
            </template>
            <span v-if="!compactRows.length" class="opacity-60">versions unavailable</span>
        </div>

        <details v-else class="mt-1">
            <summary class="cursor-pointer">Package versions</summary>
            <div class="mt-1 text-xs">

                <div class="font-semibold">Server</div>
                <div v-if="!serverRows.length" class="opacity-60">unavailable</div>
                <div v-for="[name, version] in serverRows" :key="'server-'+name" class="flex justify-between gap-4">
                    <span>{{ name }}</span>
                    <span :class="{ 'text-warning': mismatch(name) }">{{ version }}</span>
                </div>

                <div class="font-semibold mt-1">Webapp, built with</div>
                <div v-for="[name, version] in webappRows" :key="'webapp-'+name" class="flex justify-between gap-4">
                    <span>{{ name }}</span>
                    <span :class="{ 'text-warning': mismatch(name) }"
                        :title="mismatch(name) ? 'The server runs '+name+' '+backendPackages[name] : undefined">{{ version }}</span>
                </div>

            </div>
        </details>

    </main>
</template>

<style>
</style>