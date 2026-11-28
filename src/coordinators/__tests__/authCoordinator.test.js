import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    applyCurrentUser: vi.fn(),
    closeWebSocket: vi.fn(),
    initWebsocket: vi.fn(),
    clearCookies: vi.fn(() => Promise.resolve()),
    removeLastUserLoggedIn: vi.fn(() => Promise.resolve()),
    updateStoredUser: vi.fn(() => Promise.resolve()),
    toastSuccess: vi.fn(),
    queryClear: vi.fn(),
    authStore: {
        loginForm: { lastUserLoggedIn: '' },
        setAttemptingAutoLogin: vi.fn(),
        autoLoginAttempts: { clear: vi.fn() },
        getPermissions: vi.fn()
    },
    watchState: {
        isAuthenticated: false,
        isLoggedIn: false,
        isFriendsLoaded: false,
        isFavoritesLoaded: false,
        sessionEpoch: 0
    }
}));

vi.mock('../../plugins/i18n', () => ({
    i18n: { global: { t: (key) => key } }
}));

vi.mock('@/plugins', () => ({
    i18n: { global: { t: (key) => key } }
}));

vi.mock('vue-sonner', () => ({
    toast: { success: (...args) => mocks.toastSuccess(...args) }
}));

vi.mock('../../services/websocket', () => ({
    closeWebSocket: (...args) => mocks.closeWebSocket(...args),
    initWebsocket: (...args) => mocks.initWebsocket(...args)
}));

vi.mock('../../queries', () => ({
    queryClient: { clear: (...args) => mocks.queryClear(...args) },
    entityQueryPolicies: {},
    fetchWithEntityPolicy: vi.fn(),
    queryKeys: {}
}));

vi.mock('../../stores/auth', () => ({
    useAuthStore: () => ({
        ...mocks.authStore,
        updateStoredUser: (...args) => mocks.updateStoredUser(...args)
    })
}));

vi.mock('../../stores/notification', () => ({
    useNotificationStore: () => ({ setNotificationInitStatus: vi.fn() })
}));

vi.mock('../../stores/instance', () => ({
    useInstanceStore: () => ({ loadInstanceCategoriesAndVibes: vi.fn() })
}));

vi.mock('../../stores/updateLoop', () => ({
    useUpdateLoopStore: () => ({
        setNextCurrentUserRefresh: vi.fn()
    })
}));

vi.mock('../../stores/user', () => ({
    useUserStore: () => ({
        currentUser: { id: 'usr_123', displayName: 'Test' },
        setUserDialogVisible: vi.fn()
    })
}));

vi.mock('../userCoordinator', () => ({
    applyCurrentUser: (...args) => mocks.applyCurrentUser(...args)
}));

vi.mock('../../services/watchState', () => ({
    watchState: mocks.watchState
}));

vi.mock('../../services/config', () => ({
    default: { remove: (...args) => mocks.removeLastUserLoggedIn(...args) }
}));

vi.mock('../../services/webapi', () => ({
    default: { clearCookies: (...args) => mocks.clearCookies(...args) }
}));

import { runLoginSuccessFlow, runLogoutFlow } from '../authCoordinator.js';

describe('runLoginSuccessFlow', () => {
    beforeEach(() => {
        mocks.applyCurrentUser.mockClear();
        mocks.initWebsocket.mockClear();
        mocks.watchState.isAuthenticated = false;
    });

    test('marks authentication before applying the user payload', () => {
        const currentUser = { id: 'usr_123' };
        let authenticatedAtApply = null;
        mocks.applyCurrentUser.mockImplementation(() => {
            authenticatedAtApply = mocks.watchState.isAuthenticated;
        });

        runLoginSuccessFlow(currentUser);

        // runFirstLoginFlow's isAuthenticated guard depends on this ordering;
        // flipping it stalls the login spinner forever.
        expect(authenticatedAtApply).toBe(true);
        expect(mocks.applyCurrentUser).toHaveBeenCalledWith(currentUser);
        expect(mocks.watchState.isAuthenticated).toBe(true);
        expect(mocks.initWebsocket).toHaveBeenCalledTimes(1);
        expect(mocks.initWebsocket.mock.invocationCallOrder[0]).toBeGreaterThan(
            mocks.applyCurrentUser.mock.invocationCallOrder[0]
        );
    });
});

describe('runLogoutFlow', () => {
    beforeEach(() => {
        mocks.closeWebSocket.mockClear();
        mocks.clearCookies.mockClear();
        mocks.removeLastUserLoggedIn.mockClear();
        mocks.queryClear.mockClear();
        mocks.updateStoredUser.mockReset();
        mocks.updateStoredUser.mockResolvedValue();
        mocks.watchState.isLoggedIn = true;
        mocks.watchState.isAuthenticated = true;
        mocks.watchState.sessionEpoch = 7;
    });

    test('invalidates in-flight auth requests and closes the socket before awaiting', async () => {
        let resolveStoredUser;
        mocks.updateStoredUser.mockReturnValue(
            new Promise((resolve) => {
                resolveStoredUser = resolve;
            })
        );

        const flow = runLogoutFlow();

        // Synchronous teardown must already be in place before the first await
        // resolves, otherwise late responses restart the session.
        expect(mocks.watchState.sessionEpoch).toBe(8);
        expect(mocks.watchState.isLoggedIn).toBe(false);
        expect(mocks.closeWebSocket).toHaveBeenCalledTimes(1);

        resolveStoredUser();
        await flow;

        expect(mocks.clearCookies).toHaveBeenCalledWith('logout');
        expect(mocks.removeLastUserLoggedIn).toHaveBeenCalledWith(
            'lastUserLoggedIn'
        );
        expect(mocks.queryClear).toHaveBeenCalledTimes(1);
    });
});
