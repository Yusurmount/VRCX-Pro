import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { reactive, nextTick } from 'vue';

vi.mock('vue-i18n', () => ({
    useI18n: () => ({
        t: (key) => key,
        te: () => true
    })
}));

vi.mock('@/stores', async () => {
    const { reactive, ref } = await import('vue');
    const banner = reactive({
        current: null,
        dismissCurrent: vi.fn(),
        ignoreCurrent: vi.fn()
    });
    const notification = reactive({
        acceptFriendRequestNotification: vi.fn(),
        acceptRequestInvite: vi.fn(),
        hideNotification: vi.fn(),
        hideNotificationPrompt: vi.fn(),
        sendNotificationResponse: vi.fn(),
        openNotificationLink: vi.fn(),
        isNotificationExpired: vi.fn(() => false)
    });
    const user = reactive({
        currentUser: ref({ id: 'me' }),
        showSendBoopDialog: vi.fn()
    });
    const ui = reactive({
        shiftHeld: ref(false),
        removeNotify: vi.fn()
    });
    const invite = reactive({
        refreshInviteMessageTableData: vi.fn()
    });
    const gallery = reactive({
        clearInviteImageUpload: vi.fn()
    });
    const game = reactive({ isGameRunning: ref(false) });
    const location = reactive({ lastLocation: ref(null) });
    return {
        useGlobalBannerStore: () => banner,
        useNotificationStore: () => notification,
        useUserStore: () => user,
        useUiStore: () => ui,
        useInviteStore: () => invite,
        useGalleryStore: () => gallery,
        useGameStore: () => game,
        useLocationStore: () => location,
        __fakes: { banner, notification, user, ui, invite, gallery, game, location }
    };
});

vi.mock('@/composables/useInviteChecks', () => ({
    useInviteChecks: () => ({
        checkCanInvite: () => false,
        checkCanInviteSelf: () => false
    })
}));

vi.mock('../../views/Notifications/dialogs/SendInviteResponseDialog.vue', () => ({
    default: { name: 'SendInviteResponseDialog', template: '<div />' }
}));
vi.mock('../../views/Notifications/dialogs/SendInviteRequestResponseDialog.vue', () => ({
    default: {
        name: 'SendInviteRequestResponseDialog',
        template: '<div />'
    }
}));

const { __fakes } = await import('@/stores');
const GlobalNotificationBanner = await import('../GlobalNotificationBanner.vue');

const TooltipStub = {
    name: 'TooltipWrapper',
    template: '<div class="tooltip-stub"><slot /></div>'
};

/**
 * @param {object} bannerCurrent
 */
function mountBanner(bannerCurrent) {
    __fakes.banner.current = bannerCurrent;
    return mount(GlobalNotificationBanner.default, {
        global: {
            stubs: {
                TooltipWrapper: TooltipStub,
                SendInviteResponseDialog: { template: '<div />' },
                SendInviteRequestResponseDialog: { template: '<div />' }
            }
        }
    });
}

describe('GlobalNotificationBanner', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        __fakes.notification.isNotificationExpired.mockReturnValue(false);
        __fakes.user.currentUser = { id: 'me' };
        __fakes.ui.shiftHeld = false;
        __fakes.banner.current = null;
    });

    test('renders nothing when there is no current item', () => {
        const wrapper = mountBanner(null);
        expect(wrapper.find('.global-notification-banner').exists()).toBe(false);
    });

    test('invite notifications use the blue tone and show the ignore button', () => {
        const wrapper = mountBanner({
            key: 'n:1',
            kind: 'notification',
            preview: false,
            row: { id: '1', type: 'invite', title: 'Mia', message: 'Join me' }
        });
        const banner = wrapper.find('.global-notification-banner');
        expect(banner.exists()).toBe(true);
        expect(banner.classes()).toContain('bg-blue-50');
        expect(wrapper.text()).toContain('Join me');
        expect(wrapper.text()).toContain('view.global_banner.ignore');
    });

    test('group announcements use the gray tone; moderation warnings use red; friend logs use purple', () => {
        const gray = mountBanner({
            key: 'n:2',
            kind: 'notification',
            preview: false,
            row: { id: '2', type: 'group.announcement', message: 'hello' }
        });
        expect(gray.find('.global-notification-banner').classes()).toContain('bg-gray-100');

        const red = mountBanner({
            key: 'n:3',
            kind: 'notification',
            preview: false,
            row: { id: '3', type: 'moderation.warning.group', message: 'warn' }
        });
        expect(red.find('.global-notification-banner').classes()).toContain('bg-red-50');

        const purple = mountBanner({
            key: 'f:1',
            kind: 'friendLog',
            preview: false,
            row: {
                created_at: new Date().toJSON(),
                type: 'Friend',
                userId: 'usr_a',
                displayName: 'Alice'
            }
        });
        expect(purple.find('.global-notification-banner').classes()).toContain('bg-purple-50');
    });

    test('ignore closes the banner via the store', async () => {
        const wrapper = mountBanner({
            key: 'n:1',
            kind: 'notification',
            preview: false,
            row: { id: '1', type: 'invite', message: 'x' }
        });
        const ignoreButton = wrapper
            .findAll('button')
            .find((b) => b.attributes('aria-label') === 'view.global_banner.ignore');
        expect(ignoreButton).toBeTruthy();
        await ignoreButton.trigger('click');
        expect(__fakes.banner.ignoreCurrent).toHaveBeenCalled();
    });

    test('friendRequest shows the accept action; clicking dismisses and runs the handler', async () => {
        const row = { id: '9', type: 'friendRequest', senderUserId: 'usr_other', message: 'hi' };
        const wrapper = mountBanner({
            key: 'n:9',
            kind: 'notification',
            preview: false,
            row
        });
        const acceptButton = wrapper
            .findAll('button')
            .find((b) => b.attributes('aria-label') === 'view.notification.actions.accept');
        expect(acceptButton).toBeTruthy();
        await acceptButton.trigger('click');
        expect(__fakes.banner.dismissCurrent).toHaveBeenCalled();
        expect(__fakes.notification.acceptFriendRequestNotification).toHaveBeenCalledWith(row);
    });

    test('preview action clicks only dismiss the banner and never call real handlers', async () => {
        const wrapper = mountBanner({
            key: 'p:1',
            kind: 'notification',
            preview: true,
            row: { id: 'p1', type: 'friendRequest', senderUserId: 'usr_preview', message: 'preview' }
        });
        const acceptButton = wrapper
            .findAll('button')
            .find((b) => b.attributes('aria-label') === 'view.notification.actions.accept');
        expect(acceptButton).toBeTruthy();
        await acceptButton.trigger('click');
        expect(__fakes.banner.dismissCurrent).toHaveBeenCalled();
        expect(__fakes.notification.acceptFriendRequestNotification).not.toHaveBeenCalled();
    });
});
