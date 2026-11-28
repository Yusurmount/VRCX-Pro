import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    loginComplete: vi.fn(),
    setCurrentUser: vi.fn(),
    clearCachedUsers: vi.fn(),
    watchState: {
        isAuthenticated: false,
        isLoggedIn: false,
        sessionEpoch: 0
    }
}));

vi.mock('../../services/watchState', () => ({
    watchState: mocks.watchState
}));

vi.mock('../../shared/utils', () => ({
    getWorldName: vi.fn(),
    parseLocation: vi.fn(() => ({}))
}));

vi.mock('../friendRelationshipCoordinator', () => ({
    runUpdateFriendshipsFlow: vi.fn(),
    updateUserCurrentStatus: vi.fn()
}));

vi.mock('../../stores/auth', () => ({
    useAuthStore: () => ({
        loginComplete: (...args) => mocks.loginComplete(...args)
    })
}));

vi.mock('../avatarCoordinator', () => ({
    addAvatarToHistory: vi.fn(),
    addAvatarWearTime: vi.fn()
}));

vi.mock('../../stores/game', () => ({
    useGameStore: () => ({ isGameRunning: false })
}));

vi.mock('../groupCoordinator', () => ({
    applyPresenceGroups: vi.fn()
}));

vi.mock('../../stores/instance', () => ({
    useInstanceStore: () => ({ applyQueuedInstance: vi.fn() })
}));

vi.mock('../../stores/user', () => ({
    useUserStore: () => ({
        clearCachedUsers: (...args) => mocks.clearCachedUsers(...args),
        setCurrentUser: (...args) => mocks.setCurrentUser(...args)
    })
}));

import { runFirstLoginFlow } from '../userSessionCoordinator.js';

describe('runFirstLoginFlow', () => {
    beforeEach(() => {
        mocks.loginComplete.mockClear();
        mocks.setCurrentUser.mockClear();
        mocks.clearCachedUsers.mockClear();
    });

    test('starts the session when the payload was authenticated', () => {
        mocks.watchState.isAuthenticated = true;

        runFirstLoginFlow({ id: 'usr_123' });

        expect(mocks.setCurrentUser).toHaveBeenCalledTimes(1);
        expect(mocks.loginComplete).toHaveBeenCalledTimes(1);
    });

    test('ignores a payload that outlived the session', () => {
        mocks.watchState.isAuthenticated = false;

        runFirstLoginFlow({ id: 'usr_123' });

        expect(mocks.setCurrentUser).not.toHaveBeenCalled();
        expect(mocks.loginComplete).not.toHaveBeenCalled();
    });
});