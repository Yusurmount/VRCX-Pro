import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    authStore: {
        attemptingAutoLogin: false,
        autoLoginAttempts: new Set(),
        loginForm: { lastUserLoggedIn: 'usr_1' },
        getSavedCredentials: vi.fn(),
        relogin: vi.fn(),
        setAttemptingAutoLogin: vi.fn((value) => {
            mocks.authStore.attemptingAutoLogin = value;
        }),
        handleLogoutEvent: vi.fn()
    },
    advancedSettingsStore: { enablePrimaryPassword: false },
    toast: { dismiss: vi.fn(), success: vi.fn(), error: vi.fn() }
}));

vi.mock('../../plugins/i18n', () => ({
    i18n: { global: { t: (key) => key } }
}));

vi.mock('vue-sonner', () => ({ toast: mocks.toast }));

vi.mock('../../services/appConfig', () => ({
    AppDebug: { errorNoty: null }
}));

vi.mock('../../stores/settings/advanced', () => ({
    useAdvancedSettingsStore: () => mocks.advancedSettingsStore
}));

vi.mock('../../stores/auth', () => ({
    useAuthStore: () => mocks.authStore
}));

import { runHandleAutoLoginFlow } from '../authAutoLoginCoordinator.js';

describe('runHandleAutoLoginFlow', () => {
    beforeEach(() => {
        mocks.authStore.attemptingAutoLogin = false;
        mocks.authStore.autoLoginAttempts.clear();
        mocks.authStore.getSavedCredentials.mockReset();
        mocks.authStore.relogin.mockReset();
        mocks.authStore.handleLogoutEvent.mockReset();
        mocks.authStore.setAttemptingAutoLogin.mockClear();
        mocks.advancedSettingsStore.enablePrimaryPassword = false;
    });

    test('records the attempt on the store set and logs in', async () => {
        const user = {
            user: { id: 'usr_1' },
            loginParams: { username: 'u', password: 'p' }
        };
        mocks.authStore.getSavedCredentials.mockResolvedValue(user);
        mocks.authStore.relogin.mockResolvedValue(undefined);

        await runHandleAutoLoginFlow();

        expect(mocks.authStore.autoLoginAttempts.size).toBe(1);
        expect(mocks.authStore.relogin).toHaveBeenCalledWith(user);
        expect(mocks.authStore.setAttemptingAutoLogin).toHaveBeenLastCalledWith(
            false
        );
    });

    test('always clears the in-progress flag when the flow throws', async () => {
        mocks.authStore.getSavedCredentials.mockRejectedValue(
            new Error('boom')
        );

        await expect(runHandleAutoLoginFlow()).rejects.toThrow('boom');
        expect(mocks.authStore.attemptingAutoLogin).toBe(false);
    });

    test('skips while another auto-login attempt is in progress', async () => {
        mocks.authStore.attemptingAutoLogin = true;

        await runHandleAutoLoginFlow();

        expect(mocks.authStore.getSavedCredentials).not.toHaveBeenCalled();
    });
});
