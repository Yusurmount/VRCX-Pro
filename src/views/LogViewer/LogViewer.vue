<template>
    <div class="x-container x-container--auto-height flex flex-col">
        <div class="flex flex-wrap items-center gap-2 py-1">
            <Select v-model="selectedStamp">
                <SelectTrigger size="sm" class="w-52">
                    <SelectValue :placeholder="t('view.logs.session')" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem v-for="session in sessions" :key="session.stamp" :value="session.stamp">
                        {{ formatSessionLabel(session.stamp) }}
                    </SelectItem>
                </SelectContent>
            </Select>

            <DropdownMenu>
                <DropdownMenuTrigger as-child>
                    <Button size="sm" variant="outline">
                        {{ t('view.logs.level') }}: {{ levelTriggerLabel }}
                        <ChevronDown class="ml-1 h-3.5 w-3.5 opacity-70" />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" class="w-40">
                    <DropdownMenuCheckboxItem
                        v-for="level in LOG_LEVELS"
                        :key="level"
                        :model-value="selectedLevels.includes(level)"
                        @select.prevent
                        @update:modelValue="toggleLevel(level)">
                        <span :class="levelClass(level)">{{ level }}</span>
                    </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
                <DropdownMenuTrigger as-child>
                    <Button size="sm" variant="outline">
                        {{ t('view.logs.source') }}: {{ sourceTriggerLabel }}
                        <ChevronDown class="ml-1 h-3.5 w-3.5 opacity-70" />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" class="w-48">
                    <DropdownMenuCheckboxItem
                        v-for="source in availableSources"
                        :key="source"
                        :model-value="selectedSources.includes(source)"
                        @select.prevent
                        @update:modelValue="toggleSource(source)">
                        {{ sourceLabel(source) }}
                    </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
            </DropdownMenu>

            <Input v-model="searchQuery" :placeholder="t('view.logs.search_placeholder')" class="w-56" />

            <div class="flex items-center gap-1">
                <Switch :model-value="followEnabled" @update:modelValue="setFollowEnabled" />
                <span class="text-sm text-muted-foreground">{{ t('view.logs.follow') }}</span>
            </div>

            <Button size="sm" variant="outline" @click="loadEntries">
                <RefreshCw class="h-4 w-4 mr-1" />
                {{ t('view.logs.refresh') }}
            </Button>
        </div>

        <div class="px-1 pb-1 text-xs text-muted-foreground">
            {{ t('view.logs.entries_count', { count: displayEntries.length }) }}
        </div>

        <div ref="scrollRef" class="log-viewer__scroll flex-1 min-h-0 overflow-auto rounded-md border border-border bg-background">
            <div v-if="displayEntries.length" :style="{ height: `${totalSize}px`, position: 'relative' }">
                <div
                    v-for="virtualItem in virtualItems"
                    :key="virtualItem.key"
                    :data-index="virtualItem.index"
                    :ref="virtualizer.measureElement"
                    class="log-viewer__row"
                    :class="{ 'log-viewer__row--action': isActionRow(displayEntries[virtualItem.index]) }"
                    :style="{ transform: `translateY(${virtualItem.start}px)` }">
                    <template v-if="isActionRow(displayEntries[virtualItem.index])">
                        <div class="log-viewer__action-main">
                            <span class="log-viewer__timestamp">{{ displayEntries[virtualItem.index].timestamp }}</span>
                            <component
                                :is="actionMeta(displayEntries[virtualItem.index]).icon"
                                class="size-4 shrink-0"
                                :class="actionMeta(displayEntries[virtualItem.index]).class" />
                            <Badge variant="outline" class="shrink-0 font-normal">
                                {{ t(actionMeta(displayEntries[virtualItem.index]).labelKey) }}
                            </Badge>
                            <span class="log-viewer__message font-sans">
                                {{ actionMeta(displayEntries[virtualItem.index]).primary }}
                            </span>
                        </div>
                        <div
                            v-if="actionMeta(displayEntries[virtualItem.index]).secondary"
                            class="log-viewer__action-secondary">
                            {{ actionMeta(displayEntries[virtualItem.index]).secondary }}
                        </div>
                    </template>
                    <template v-else>
                        <span class="log-viewer__timestamp">{{ displayEntries[virtualItem.index].timestamp }}</span>
                        <span class="log-viewer__level" :class="levelClass(displayEntries[virtualItem.index].level)">
                            {{ displayEntries[virtualItem.index].level.toUpperCase() }}
                        </span>
                        <Badge variant="outline" class="shrink-0 font-normal">{{ displayEntries[virtualItem.index].origin }}</Badge>
                        <span class="log-viewer__message">{{ displayEntries[virtualItem.index].message }}</span>
                    </template>
                </div>
            </div>
            <div v-else-if="!loading" class="grid place-items-center min-h-40 text-sm text-muted-foreground">
                {{ t('view.logs.empty') }}
            </div>
        </div>
    </div>
</template>

<script setup>
    import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
    import { useI18n } from 'vue-i18n';
    import { useVirtualizer } from '@tanstack/vue-virtual';
    import { MousePointerClick, MessageSquare, Route, RefreshCw, ChevronDown } from 'lucide-vue-next';

    import { Button } from '@/components/ui/button';
    import { Badge } from '@/components/ui/badge';
    import { Input } from '@/components/ui/input';
    import { Switch } from '@/components/ui/switch';
    import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
    import {
        DropdownMenu,
        DropdownMenuCheckboxItem,
        DropdownMenuContent,
        DropdownMenuTrigger
    } from '@/components/ui/dropdown-menu';

    import {
        LOG_LEVELS,
        filterEntries,
        formatSessionLabel,
        groupLogSessions,
        parseLogBody,
        parseUiAction,
        sortEntries
    } from '../../services/logging/logParse';

    const { t } = useI18n();

    // Tail budget per file: a huge session must not stall the IPC read loop.
    const MAX_READ_BYTES = 2 * 1024 * 1024;
    const FOLLOW_INTERVAL_MS = 3000;

    const sessions = ref([]);
    const selectedStamp = ref('');
    const selectedLevels = ref([]);
    const selectedSources = ref([]);
    const searchQuery = ref('');
    const followEnabled = ref(false);
    const loading = ref(false);
    const entries = ref([]);
    const scrollRef = ref(null);

    let followTimer = null;

    // 'ui' is a pseudo-source (not a real origin) aggregating the
    // `webview:ui` interaction trail for the source dropdown.
    const UI_SOURCE = 'ui';

    const availableSources = computed(() => {
        // webview:ui entries belong to the 'ui' pseudo-source only; the plain
        // 'webview' source stays free of the interaction trail.
        const origins = new Set(
            entries.value
                .filter((entry) => entry.source !== 'webview:ui')
                .map((entry) => entry.origin)
        );
        const list = [...origins].sort();
        if (entries.value.some((entry) => entry.source === 'webview:ui')) {
            list.push(UI_SOURCE);
        }
        return list;
    });

    const filteredEntries = computed(() => {
        const hasUi = selectedSources.value.includes(UI_SOURCE);
        const restSources = selectedSources.value.filter((source) => source !== UI_SOURCE);
        const base = filterEntries(entries.value, {
            levels: selectedLevels.value,
            sources: restSources.length ? restSources : null,
            query: searchQuery.value
        });
        // Empty source selection = no filtering (but ui entries still only
        // show under the 'ui' pseudo-source, never mixed into 'webview').
        return base.filter((entry) => {
            if (entry.source === 'webview:ui') return hasUi;
            return !hasUi || restSources.includes(entry.origin);
        });
    });

    const displayEntries = filteredEntries;

    const ACTION_META = {
        click: { icon: MousePointerClick, class: 'text-sky-500', labelKey: 'view.logs.action_click' },
        'dialog-opened': { icon: MessageSquare, class: 'text-violet-500', labelKey: 'view.logs.action_dialog' },
        navigate: { icon: Route, class: 'text-emerald-500', labelKey: 'view.logs.action_navigate' }
    };

    const isActionRow = (entry) => entry?.source === 'webview:ui';

    function sourceLabel(source) {
        return source === UI_SOURCE ? t('view.logs.source_ui') : source;
    }

    function actionMeta(entry) {
        const action = parseUiAction(entry.message);
        const meta = (action && ACTION_META[action.action]) || {
            icon: MousePointerClick,
            class: '',
            labelKey: 'view.logs.action_click'
        };
        let primary = entry.message;
        let secondary = '';
        if (action?.action === 'click') {
            primary =
                action.label || action.component || (action.kind ? `<${action.kind}>` : t('view.logs.action_click'));
            secondary = [action.component, action.path].filter(Boolean).join(' · ');
        } else if (action?.action === 'dialog-opened') {
            primary = action.title || action.description || action.content || t('view.logs.action_dialog');
            secondary = primary === action.title ? action.description || action.content || '' : '';
        } else if (action?.action === 'navigate') {
            primary = `${action.from || ''} → ${action.to || ''}`;
            const names = [action.from_name && `(${action.from_name})`, action.to_name && `(${action.to_name})`]
                .filter(Boolean)
                .join(' ');
            secondary = names;
        }
        return { ...meta, primary, secondary };
    }

    const virtualizer = useVirtualizer(
        computed(() => ({
            count: displayEntries.value.length,
            getScrollElement: () => scrollRef.value,
            estimateSize: (index) => (isActionRow(displayEntries.value[index]) ? 40 : 22),
            overscan: 20
        }))
    );

    const virtualItems = computed(() => virtualizer.value?.getVirtualItems?.() ?? []);
    const totalSize = computed(() => virtualizer.value?.getTotalSize?.() ?? 0);

    // Empty selection = no filtering, shown as "全部" on the trigger button.
    const levelTriggerLabel = computed(() =>
        selectedLevels.value.length ? selectedLevels.value.join(', ') : t('view.logs.all')
    );
    const sourceTriggerLabel = computed(() =>
        selectedSources.value.length
            ? selectedSources.value.map(sourceLabel).join(', ')
            : t('view.logs.all')
    );

    function toggleLevel(level) {
        selectedLevels.value = selectedLevels.value.includes(level)
            ? selectedLevels.value.filter((item) => item !== level)
            : [...selectedLevels.value, level];
    }

    function toggleSource(source) {
        selectedSources.value = selectedSources.value.includes(source)
            ? selectedSources.value.filter((item) => item !== source)
            : [...selectedSources.value, source];
    }

    const levelClass = (level) => {
        switch (level) {
            case 'debug':
                return 'text-muted-foreground';
            case 'info':
                return 'text-sky-500';
            case 'warn':
                return 'text-amber-500';
            case 'error':
                return 'text-red-500';
            default:
                return '';
        }
    };

    async function loadSessions() {
        try {
            const files = await AppApi.GetAppLogFiles();
            sessions.value = groupLogSessions(files);
            if (!sessions.value.find((session) => session.stamp === selectedStamp.value)) {
                selectedStamp.value = sessions.value[0]?.stamp ?? '';
            }
        } catch (error) {
            console.error(error);
            sessions.value = [];
        }
    }

    async function loadEntries() {
        const session = sessions.value.find((item) => item.stamp === selectedStamp.value);
        if (!session) {
            entries.value = [];
            return;
        }
        loading.value = true;
        try {
            const parsed = [];
            for (const part of session.parts) {
                const body = await AppApi.ReadAppLog(part.name, MAX_READ_BYTES);
                parsed.push(...parseLogBody(body));
            }
            entries.value = sortEntries(parsed);
            if (followEnabled.value) scrollToBottom();
        } catch (error) {
            console.error(error);
        } finally {
            loading.value = false;
        }
    }

    function scrollToBottom() {
        const element = scrollRef.value;
        if (element) element.scrollTop = element.scrollHeight;
    }

    function setFollowEnabled(enabled) {
        followEnabled.value = !!enabled;
        stopFollowTimer();
        if (followEnabled.value) {
            scrollToBottom();
            followTimer = setInterval(() => void loadEntries(), FOLLOW_INTERVAL_MS);
        }
    }

    function stopFollowTimer() {
        if (followTimer) {
            clearInterval(followTimer);
            followTimer = null;
        }
    }

    watch(selectedStamp, () => void loadEntries());
    watch([selectedLevels, selectedSources, searchQuery], () => {
        if (followEnabled.value) scrollToBottom();
    });

    onMounted(async () => {
        await loadSessions();
        await loadEntries();
    });

    onBeforeUnmount(() => {
        stopFollowTimer();
    });
</script>

<style scoped>
    .log-viewer__scroll {
        scrollbar-gutter: stable;
    }

    .log-viewer__row {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 2px 8px;
        font-family: var(--mono, ui-monospace, monospace);
        font-size: 12px;
        line-height: 18px;
    }

    .log-viewer__row--action {
        flex-direction: column;
        gap: 2px;
        padding: 4px 8px;
        border-bottom: 1px solid var(--border);
        font-family: inherit;
    }

    .log-viewer__action-main {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
    }

    .log-viewer__action-secondary {
        padding-left: 8px;
        font-size: 11px;
        line-height: 15px;
        color: var(--muted-foreground);
        font-family: var(--mono, ui-monospace, monospace);
        white-space: pre-wrap;
        word-break: break-all;
    }

    .log-viewer__timestamp {
        flex-shrink: 0;
        color: var(--muted-foreground);
    }

    .log-viewer__level {
        flex-shrink: 0;
        width: 44px;
        font-weight: 600;
    }

    .log-viewer__message {
        white-space: pre-wrap;
        word-break: break-all;
        min-width: 0;
    }
</style>
