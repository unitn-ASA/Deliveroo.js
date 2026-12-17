<script setup>
    
    import { ref, watch, nextTick, computed, onMounted, onUnmounted } from 'vue';
    import { connection } from '../../states/myConnection.js';

    const admin = computed(() => {
        return connection?.payload?.role == 'admin';
    });
    const grid = connection?.grid;

    // The token identity is always available (agents are created from it;
    // admin connections have no agent at all)
    const myId = computed(() => connection?.payload?.id ?? null);
    const myName = computed(() => connection?.payload?.name ?? '');

    const selectedAgent = ref('All');
    const input = ref('');

    // Performance: Avoid O(n) slice().reverse() on every message (arrives at ~1ms)
    // Instead, display messages in their natural order (oldest→newest) and scroll to bottom
    const messages = computed(() => connection?.msgs ?? []);

    // The "Send to" selection doubles as the chat filter: 'All' shows everything,
    // a recipient shows the messages they sent and the messages I sent to them.
    // mission-master is a virtual sender announced under a fixed id, always listed.
    const MISSION_MASTER_ID = 'mission-master';
    const recipientOptions = computed(() => {
        const people = new Map([[MISSION_MASTER_ID, 'Mission Master']]);
        for (const agent of Array.from(grid?.agents?.values?.() ?? [])) {
            if (agent.id != myId.value) people.set(agent.id, agent.name);
        }
        for (const { id, name } of messages.value) {
            if (id != null && id != myId.value && !people.has(id)) people.set(id, name);
        }
        return Array.from(people, ([id, name]) => ({ id, name }));
    });
    const visibleMessages = computed(() => {
        const target = selectedAgent.value;
        if (target == 'All') return messages.value;
        return messages.value.filter(({ id, to }) =>
            id == target || (id == myId.value && to == target)
        );
    });

    function sendMsg() {
        // console.log('sendMsg', selectedAgent.value, input.value);
        if (input.value.length > 0) {
            if (selectedAgent.value == 'All') {
                connection.ioClient.emitShout(input.value);
            } else {
                connection.ioClient.emitSay(selectedAgent.value, input.value);
            }
            connection?.msgs.push({
                msgId: connection.msgId++,
                timestamp: Date.now(),
                socket: connection.ioClient.id,
                id: myId.value,
                to: selectedAgent.value,
                msg: input.value,
                name: myName.value
            });
            input.value = '';
        }
    }
    
    function formatTime(/** @type {number} */ ts) {
        const d = new Date(ts);
        return d.getHours().toString().padStart(2, '0') + ':' +
                d.getMinutes().toString().padStart(2, '0');
    }

    /** @type {import('vue').Ref<HTMLTextAreaElement | null>} */
    const messageInput = ref(null);
    /** @type {import('vue').Ref<HTMLDivElement | null>} */
    const messagesContainer = ref(null);
    const expandedMessages = ref(new Set());

    // Auto-scroll to bottom (newest messages) when new ones arrive
    watch(() => connection?.msgs?.length, () => {
        nextTick(() => {
            if (messagesContainer.value) {
                messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
            }
        });
    });

    // Maintain scroll position at bottom during container resize (hover transitions)
    const maintainScrollPosition = () => {
        if (messagesContainer.value) {
            messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight;
        }
    };

    // Use ResizeObserver to detect container size changes during hover
    let resizeObserver;
    onMounted(() => {
        autoResize();

        if (messagesContainer.value && typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(() => {
                // Keep scrolled to bottom during resize transitions
                maintainScrollPosition();
            });
            resizeObserver.observe(messagesContainer.value);
        }
    });

    onUnmounted(() => {
        if (resizeObserver) {
            resizeObserver.disconnect();
        }
    });

    const toggleMessage = (/** @type {string} */ key) => {
        if (expandedMessages.value.has(key)) {
            expandedMessages.value.delete(key);
        } else {
            expandedMessages.value.add(key);
        }
    };

    // Track expanded count for optimized v-memo
    const expandedCount = computed(() => expandedMessages.value.size);

    const autoResize = () => {
        const textarea = messageInput.value;
        textarea.style.height = 'auto'; // Reset height
        textarea.style.height = textarea.scrollHeight + 2 + 'px'; // Set to content height
    };

    onMounted(() => {
        autoResize();
    });

    watch(input, () => {
        nextTick(() => autoResize());
    });

</script>

<template>
    <main class="absolute left-0 right-0 bottom-0 pointer-events-none">

        <!-- Messages container -->
        <div ref="messagesContainer" class="
            text-xs
            flex flex-col
            overflow-y-scroll hover:pointer-events-auto
            max-h-32 hover:max-h-screen transition-[max-height] duration-200
            [mask-image:linear-gradient(to_top,black_70%,transparent)] hover:[mask-image:none] hover:[-webkit-mask-image:none]"
        >
            <!-- Each message - v-memo optimized: only track expanded when count > 0 -->
            <div v-for="{msgId, timestamp, id, msg, name} of visibleMessages"
                 :key="`${msgId}`"
                 v-memo="[msgId, expandedCount > 0 && expandedMessages.has(`${msgId}`)]"
                 class="chat chat-end hover:pointer-events-auto"
                 :class="id == myId ? 'chat-start' : 'chat-end'"
            >
                <!-- Message bubble -->
                 <div class="chat-bubble opacity-100 text-left rounded-md px-2 pt-0 pb-1 min-w-0 min-h-0 pointer-events-auto"
                      :class="id == myId ? 'chat-bubble-info' : 'chat-bubble-neutral'"
                 >
                     <div class="chat-header text-xs font-bold text-right">
                         <!-- <time class="text-xs opacity-50">{{timestamp}}</time> -->
                         {{ name.length <= 15 ? name : name.slice(0,4) + '...' + name.slice(-3) }}
                         <span class="font-none" :class="id == MISSION_MASTER_ID ? 'text-error' : 'opacity-50'">{{ id == myId ? '(me)' : `${id}` }}</span>
                     </div>
                    <span class="whitespace-pre-wrap break-words">
                        <template v-if="msg.length > 300 && !expandedMessages.has(`${msgId}`)">
                            {{ msg.slice(0,200) + ' . . .' }}
                            <span
                                class="link link-warning link-hover cursor-pointer"
                                @click="toggleMessage(`${msgId}`)"
                            >
                                (more)
                            </span>
                        </template>
                        <template v-else>
                            {{ msg }}
                            <span
                                v-if="msg.length > 300"
                                class="link link-warning link-hover cursor-pointer"
                                @click="toggleMessage(`${msgId}`)"
                            >
                                (less)
                            </span>
                        </template>
                    </span>
                    <span class="opacity-50 float-right pl-1">
                        {{ formatTime(timestamp) }}
                    </span>
                    <!-- <div class="chat-footer opacity-50">Seen</div> -->
                </div>
            </div>

        </div>
            
        <!-- Area to send a msg -->
        <div class="join w-full py-2 pointer-events-auto relative w-full h-auto">
            <!-- Textarea -->
            <textarea
                ref="messageInput"
                class="join-item textarea resize-none leading-tight w-full text-left max-h-60 text-base-content border-base-content/20"
                placeholder="Type a message..."
                v-model="input"
                @keydown.enter.exact.prevent="sendMsg"
                @input="autoResize"
            />
            <!-- Send button -->
            <div class="join-item btn btn-info btn-xs h-auto flex flex-col items-center gap-1"
                 @click="sendMsg()"
            >
                <span class="font-bold cursor-pointer">Send to</span>
                <select
                    id="agent-select"
                    v-model="selectedAgent"
                    @click.stop
                    class="select select-xs ml-1 p-0 text-center bg-base text-base-content h-auto appearance-none bg-none"
                >
                    <option value="All">everyone</option>
                    <option
                        v-for="recipient in recipientOptions"
                        :key="recipient.id"
                        :value="recipient.id"
                    >
                        {{ recipient.name.length <= 14 ? recipient.name : recipient.name.slice(0,4) + '...' + recipient.name.slice(-3) }}
                    </option>
                </select>
            </div>
        </div>

    </main>
</template>

<style>
</style>