import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';

vi.mock('../notification', async () => {
    const { reactive } = await import('vue');
    const store = reactive({
        unseenNotifications: [],
        notificationTable: { data: [] },
        queueMarkAsSeen: vi.fn()
    });
    return { useNotificationStore: () => store };
});

vi.mock('../friend', async () => {
    const { reactive } = await import('vue');
    const store = reactive({
        friendLogTable: { data: [] }
    });
    return { useFriendStore: () => store };
});

vi.mock('../ui', async () => {
    const { reactive } = await import('vue');
    const store = reactive({
        removeNotify: vi.fn()
    });
    return { useUiStore: () => store };
});

vi.mock('../../services/watchState', async () => {
    const { reactive } = await import('vue');
    return {
        watchState: reactive({ isLoggedIn: true })
    };
});

const { useNotificationStore } = await import('../notification');
const { useFriendStore } = await import('../friend');
const { useUiStore } = await import('../ui');
const { watchState } = await import('../../services/watchState');
const { useGlobalBannerStore } = await import('../globalBanner');

/**
 * @param {string} id
 * @param {string} type
 * @param {string} [createdAt]
 */
function notificationRow(id, type = 'invite', createdAt = new Date().toJSON()) {
    return { id, type, created_at: createdAt, version: 1, senderUserId: 'usr_other' };
}

describe('globalBanner store', () => {
    let banner;
    let notifFake;
    let friendFake;
    let uiFake;

    beforeEach(() => {
        setActivePinia(createPinia());
        vi.clearAllMocks();
        watchState.isLoggedIn = true;

        notifFake = useNotificationStore();
        notifFake.unseenNotifications = [];
        notifFake.notificationTable = { data: [] };
        friendFake = useFriendStore();
        friendFake.friendLogTable = { data: [] };
        uiFake = useUiStore();
        uiFake.removeNotify.mockClear();

        banner = useGlobalBannerStore();
    });

    test('existing unseen notifications enter the queue at startup, newest first', async () => {
        const older = notificationRow('n-old', 'invite', '2020-01-01T00:00:00.000Z');
        const newer = notificationRow('n-new', 'friendRequest', '2030-01-01T00:00:00.000Z');
        notifFake.notificationTable.data = [older, newer];
        notifFake.unseenNotifications = ['n-old', 'n-new'];
        await nextTick();

        expect(banner.current?.id).toBe('n-new');
        expect(banner.queue).toHaveLength(2);
    });

    test('ignoreCurrent marks the notification as seen and advances the queue', async () => {
        const a = notificationRow('n-a', 'friendRequest', '2030-01-01T00:00:00.000Z');
        const b = notificationRow('n-b', 'invite', '2029-01-01T00:00:00.000Z');
        notifFake.notificationTable.data = [a, b];
        notifFake.unseenNotifications = ['n-a', 'n-b'];
        await nextTick();
        expect(banner.current?.id).toBe('n-a');

        banner.ignoreCurrent();
        await nextTick();

        expect(notifFake.queueMarkAsSeen).toHaveBeenCalledWith('n-a', 1);
        expect(banner.current?.id).toBe('n-b');
    });

    test('dismissed items are not re-enqueued when the watcher re-runs', async () => {
        const a = notificationRow('n-a', 'invite');
        notifFake.notificationTable.data = [a];
        notifFake.unseenNotifications = ['n-a'];
        await nextTick();

        banner.dismissCurrent();
        await nextTick();
        expect(banner.current).toBeNull();

        // watcher re-fires with the same unseen id (markAsSeen is mocked as a no-op)
        notifFake.unseenNotifications = ['n-a', 'n-b'];
        notifFake.notificationTable.data.push(
            notificationRow('n-b', 'message')
        );
        await nextTick();

        expect(banner.current?.id).toBe('n-b');
        expect(banner.queue.map((i) => i.id)).toEqual(['n-b']);
    });

    test('notification items disappear once they leave the unseen set', async () => {
        const a = notificationRow('n-a', 'invite');
        notifFake.notificationTable.data = [a];
        notifFake.unseenNotifications = ['n-a'];
        await nextTick();
        expect(banner.current?.id).toBe('n-a');

        notifFake.unseenNotifications = [];
        await nextTick();
        expect(banner.current).toBeNull();
    });

    test('runtime friend-log rows enqueue; pre-session history does not', async () => {
        const history = {
            created_at: '2020-01-01T00:00:00.000Z',
            type: 'Friend',
            userId: 'usr-old',
            displayName: 'Old'
        };
        friendFake.friendLogTable.data = [history];
        await nextTick();
        expect(banner.current).toBeNull();

        const runtime = {
            created_at: new Date().toJSON(),
            type: 'Unfriend',
            userId: 'usr-new',
            displayName: 'New'
        };
        friendFake.friendLogTable.data.push(runtime);
        await nextTick();

        expect(banner.current?.kind).toBe('friendLog');
        expect(banner.current?.row).toMatchObject({
            type: 'Unfriend',
            userId: 'usr-new'
        });
    });

    test('ignoring the last friend-log item clears the friend-log menu dot', async () => {
        const runtime = {
            created_at: new Date().toJSON(),
            type: 'DisplayName',
            userId: 'usr-x',
            displayName: 'X',
            previousDisplayName: 'Y'
        };
        friendFake.friendLogTable.data.push(runtime);
        await nextTick();
        expect(banner.current?.kind).toBe('friendLog');

        banner.ignoreCurrent();
        await nextTick();

        expect(uiFake.removeNotify).toHaveBeenCalledWith('friend-log');
        expect(banner.current).toBeNull();
    });

    test('seedPreview queues preview items that ignore dismisses without touching stores', async () => {
        banner.seedPreview({
            title: 'T',
            message: 'M',
            friendLogMessage: 'F'
        });
        await nextTick();

        expect(banner.current?.preview).toBe(true);
        expect(banner.queue.length).toBeGreaterThan(1);

        while (banner.current) {
            banner.ignoreCurrent();
            await nextTick();
        }
        expect(notifFake.queueMarkAsSeen).not.toHaveBeenCalled();
        expect(uiFake.removeNotify).not.toHaveBeenCalled();
    });

    test('logout clears the queue and dismissed keys', async () => {
        const a = notificationRow('n-a', 'invite');
        notifFake.notificationTable.data = [a];
        notifFake.unseenNotifications = ['n-a'];
        await nextTick();
        expect(banner.current).not.toBeNull();

        watchState.isLoggedIn = false;
        await nextTick();
        expect(banner.queue).toHaveLength(0);
        expect(banner.current).toBeNull();
    });
});
