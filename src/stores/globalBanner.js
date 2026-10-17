import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';

import { getNotificationTs } from '../shared/utils/notificationCategory';
import { watchState } from '../services/watchState';
import { useFriendStore } from './friend';
import { useNotificationStore } from './notification';
import { useUiStore } from './ui';

const FRIEND_LOG_START_TYPES = [
    'Friend',
    'Unfriend',
    'FriendRequest',
    'CancelFriendRequest',
    'DisplayName',
    'TrustLevel'
];

/**
 * Friend-log rows have no stable database id in runtime pushes, so identity is
 * derived from their natural key.
 * @param {object} row
 * @returns {string}
 */
function friendLogKey(row) {
    return `f:${row.created_at}|${row.type}|${row.userId}`;
}

/**
 * @param {string} type
 * @returns {boolean}
 */
function isFriendLogType(type) {
    return FRIEND_LOG_START_TYPES.includes(type);
}

export const useGlobalBannerStore = defineStore('GlobalBanner', () => {
    const notificationStore = useNotificationStore();
    const friendStore = useFriendStore();
    const uiStore = useUiStore();

    /** @type {import('vue').Ref<Array<{key: string, kind: 'notification'|'friendLog', ts: number, id?: string, preview?: boolean, row?: object}>>} */
    const queue = ref([]);
    const sessionStartTs = Date.now();
    const sessionStartIso = new Date(sessionStartTs).toJSON();
    const dismissedKeys = new Set();
    let previewSeq = 0;

    /**
     * @param {{key: string, kind: string, row?: object, preview?: boolean}} item
     * @returns {object|null}
     */
    function resolveRow(item) {
        if (item.preview) {
            return item.row ?? null;
        }
        if (item.kind === 'notification') {
            const unseen = notificationStore.unseenNotifications;
            if (!unseen.includes(item.id)) {
                return null;
            }
            return (
                notificationStore.notificationTable.data.find(
                    (n) => n.id === item.id
                ) ?? null
            );
        }
        return (
            friendStore.friendLogTable.data.find(
                (r) => friendLogKey(r) === item.key
            ) ?? null
        );
    }

    const current = computed(() => {
        for (const item of queue.value) {
            const row = resolveRow(item);
            if (row) {
                return { ...item, row };
            }
        }
        return null;
    });

    /**
     * @param {{key: string, kind: string, ts: number, id?: string, preview?: boolean, row?: object}} item
     */
    function enqueue(item) {
        if (dismissedKeys.has(item.key)) {
            return;
        }
        if (queue.value.some((i) => i.key === item.key)) {
            return;
        }
        queue.value.push(item);
        queue.value.sort((a, b) => b.ts - a.ts);
    }

    function prune() {
        queue.value = queue.value.filter(
            (item) => item.preview || resolveRow(item)
        );
    }

    // 通知：未读 id 集合是横幅的唯一事实来源；启动时已有的未读同样入队（用户确认过）。
    watch(
        () => notificationStore.unseenNotifications.slice(),
        (ids) => {
            for (const id of ids) {
                const row = notificationStore.notificationTable.data.find(
                    (n) => n.id === id
                );
                if (!row) {
                    continue;
                }
                enqueue({
                    key: `n:${id}`,
                    kind: 'notification',
                    id,
                    ts: getNotificationTs(row)
                });
            }
            prune();
        },
        { immediate: true }
    );

    watch(
        () => notificationStore.notificationTable.data,
        () => prune()
    );

    // 好友日志：历史表启动全量加载且无未读概念，仅收录会话开始后新产生的行。
    watch(
        () => {
            const data = friendStore.friendLogTable.data;
            return [data.length, data];
        },
        () => {
            const data = friendStore.friendLogTable.data;
            if (Array.isArray(data)) {
                for (const row of data) {
                    if (typeof row.created_at !== 'string') {
                        continue;
                    }
                    if (row.created_at < sessionStartIso) {
                        continue;
                    }
                    if (!isFriendLogType(row.type)) {
                        continue;
                    }
                    const ts = Date.parse(row.created_at);
                    if (!Number.isFinite(ts) || ts < sessionStartTs) {
                        continue;
                    }
                    enqueue({
                        key: friendLogKey(row),
                        kind: 'friendLog',
                        ts
                    });
                }
            }
            prune();
        },
        { immediate: true }
    );

    watch(
        () => watchState.isLoggedIn,
        (isLoggedIn) => {
            if (!isLoggedIn) {
                queue.value = [];
                dismissedKeys.clear();
            }
        }
    );

    /**
     * Close the current banner item without touching read/unseen state (used by
     * action buttons).
     */
    function dismissCurrent() {
        const item = current.value;
        if (!item) {
            return;
        }
        dismissedKeys.add(item.key);
        queue.value = queue.value.filter((i) => i.key !== item.key);
    }

    /**
     * Ignore the current banner item: closes it and clears the related red dot
     * (mark the notification as seen / drop the friend-log menu dot once no
     * friend-log items remain queued).
     */
    function ignoreCurrent() {
        const item = current.value;
        if (!item) {
            return;
        }
        dismissedKeys.add(item.key);
        queue.value = queue.value.filter((i) => i.key !== item.key);
        if (item.preview) {
            return;
        }
        if (item.kind === 'notification') {
            const version = item.row?.version || 1;
            notificationStore.queueMarkAsSeen(item.row.id, version);
        } else if (item.kind === 'friendLog') {
            const hasMoreFriendLog = queue.value.some(
                (i) => i.kind === 'friendLog'
            );
            if (!hasMoreFriendLog) {
                uiStore.removeNotify('friend-log');
            }
        }
    }

    /**
     * Seed a queue of synthetic preview items (UI debug). Covers every banner
     * color tone plus a friend-log entry. Action clicks on preview items only
     * close the banner — their handlers would call real APIs with fake ids.
     * @param {{title?: string, message?: string, friendLogMessage?: string}} [texts]
     *   Caller-provided (i18n) strings for the visible preview copy.
     */
    function seedPreview(texts = {}) {
        queue.value = queue.value.filter((i) => !i.preview);
        const title = texts.title ?? 'Preview';
        const message = texts.message ?? '';
        const friendLogMessage = texts.friendLogMessage ?? '';
        const base = Date.now();
        const samples = [
            'friendRequest',
            'invite',
            'group.announcement',
            'moderation.warning.group',
            'message'
        ];
        for (const type of samples) {
            previewSeq += 1;
            enqueue({
                key: `p:notification:${previewSeq}`,
                kind: 'notification',
                ts: base + (samples.length - samples.indexOf(type)) * 1000,
                preview: true,
                row: {
                    id: `preview-${previewSeq}`,
                    type,
                    title,
                    senderUsername: title,
                    senderUserId: 'usr_preview',
                    message,
                    version: 1,
                    responses: null
                }
            });
        }
        previewSeq += 1;
        enqueue({
            key: `p:friendLog:${previewSeq}`,
            kind: 'friendLog',
            ts: base + 1000,
            preview: true,
            row: {
                created_at: new Date(base).toJSON(),
                type: 'Friend',
                userId: 'usr_preview',
                displayName: friendLogMessage,
                friendNumber: 1
            }
        });
    }

    return {
        queue,
        current,
        dismissCurrent,
        ignoreCurrent,
        seedPreview
    };
});
