// Mock router to avoid transitive i18n.global error from columns.jsx
vi.mock('../../plugins/router.js', () => ({
    router: { beforeEach: vi.fn(), push: vi.fn() },
    initRouter: vi.fn()
}));

const requestMocks = vi.hoisted(() => ({
    authStore: {
        handleAutoLogin: vi.fn(),
        handleLogoutEvent: vi.fn(),
        twoFactorAuthDialogVisible: false
    },
    modalStore: { alert: vi.fn() },
    notificationStore: { expireNotification: vi.fn() },
    updateLoopStore: {
        applyRateLimitBackoff: vi.fn(),
        setNextGroupInstanceRefresh: vi.fn()
    },
    advancedSettingsStore: { pollMinInterval: 60 },
    getCurrentUser: vi.fn(),
    watchState: { isLoggedIn: false, isAuthenticated: false },
    webApiService: { execute: vi.fn() },
    toast: { error: vi.fn(), success: vi.fn() }
}));

vi.mock('../../stores', () => ({
    useAuthStore: () => requestMocks.authStore,
    useModalStore: () => requestMocks.modalStore,
    useNotificationStore: () => requestMocks.notificationStore,
    useUpdateLoopStore: () => requestMocks.updateLoopStore,
    useAdvancedSettingsStore: () => requestMocks.advancedSettingsStore
}));

vi.mock('../../coordinators/userCoordinator', () => ({
    getCurrentUser: (...args) => requestMocks.getCurrentUser(...args)
}));

vi.mock('../appConfig.js', () => ({
    AppDebug: { endpointDomain: 'https://api.vrchat.cloud/api/1' },
    isApiLogSuppressed: () => true,
    logWebRequest: vi.fn()
}));

vi.mock('../watchState', () => ({ watchState: requestMocks.watchState }));

vi.mock('../webapi.js', () => ({ default: requestMocks.webApiService }));

vi.mock('vue-sonner', () => ({ toast: requestMocks.toast }));

import {
    buildRequestInit,
    parseResponse,
    processBulk,
    request,
    shouldIgnoreError
} from '../request.js';

describe('buildRequestInit', () => {
    test('builds GET request with default method', () => {
        const init = buildRequestInit('users/usr_123');
        expect(init.method).toBe('GET');
        expect(init.url).toContain('users/usr_123');
    });

    test('serializes GET params into URL search params', () => {
        const init = buildRequestInit('users', {
            params: { n: 50, offset: 0 }
        });
        expect(init.url).toContain('n=50');
        expect(init.url).toContain('offset=0');
    });

    test('does not set body for GET requests', () => {
        const init = buildRequestInit('users', {
            params: { n: 50 }
        });
        expect(init.body).toBeUndefined();
    });

    test('sets JSON content-type and body for POST', () => {
        const init = buildRequestInit('auth/login', {
            method: 'POST',
            params: { username: 'test' }
        });
        expect(init.headers['Content-Type']).toBe(
            'application/json;charset=utf-8'
        );
        expect(init.body).toBe(JSON.stringify({ username: 'test' }));
    });

    test('sets empty body when POST has no params', () => {
        const init = buildRequestInit('auth/logout', { method: 'POST' });
        expect(init.body).toBe('{}');
    });

    test('preserves custom headers in POST', () => {
        const init = buildRequestInit('users', {
            method: 'PUT',
            headers: { 'X-Custom': 'value' },
            params: { a: 1 }
        });
        expect(init.headers['Content-Type']).toBe(
            'application/json;charset=utf-8'
        );
        expect(init.headers['X-Custom']).toBe('value');
    });

    test('skips body/headers for upload requests', () => {
        const init = buildRequestInit('file/upload', {
            method: 'PUT',
            uploadImage: true,
            params: { something: 1 }
        });
        expect(init.body).toBeUndefined();
        expect(init.headers).toBeUndefined();
    });

    test('skips body/headers for uploadFilePUT', () => {
        const init = buildRequestInit('file/upload', {
            method: 'PUT',
            uploadFilePUT: true
        });
        expect(init.body).toBeUndefined();
    });

    test('skips body/headers for uploadImageLegacy', () => {
        const init = buildRequestInit('file/upload', {
            method: 'POST',
            uploadImageLegacy: true
        });
        expect(init.body).toBeUndefined();
    });

    test('passes through extra options', () => {
        const init = buildRequestInit('test', {
            method: 'DELETE',
            inviteId: 'inv_123'
        });
        expect(init.method).toBe('DELETE');
        expect(init.inviteId).toBe('inv_123');
    });
});

describe('parseResponse', () => {
    test('returns response unchanged when no data', () => {
        const response = { status: 200 };
        expect(parseResponse(response)).toEqual({ status: 200 });
    });

    test('parses valid JSON data', () => {
        const response = {
            status: 200,
            data: JSON.stringify({ name: 'test' })
        };
        const result = parseResponse(response);
        expect(result.data).toEqual({ name: 'test' });
        expect(result.hasApiError).toBeUndefined();
        expect(result.parseError).toBeUndefined();
    });

    test('detects API error in response data', () => {
        const response = {
            status: 404,
            data: JSON.stringify({
                error: { status_code: 404, message: 'Not found' }
            })
        };
        const result = parseResponse(response);
        expect(result.hasApiError).toBe(true);
        expect(result.data.error.message).toBe('Not found');
    });

    test('flags parse error for invalid JSON', () => {
        const response = { status: 200, data: 'not valid json{{{' };
        const result = parseResponse(response);
        expect(result.parseError).toBe(true);
        expect(result.status).toBe(200);
    });

    test('handles empty string data', () => {
        const response = { status: 200, data: '' };
        const result = parseResponse(response);
        // empty string is falsy, so treated as no data
        expect(result).toEqual({ status: 200, data: '' });
    });

    test('handles null data', () => {
        const response = { status: 200, data: null };
        const result = parseResponse(response);
        expect(result).toEqual({ status: 200, data: null });
    });
});

describe('shouldIgnoreError', () => {
    test.each([
        [404, 'users/usr_123'],
        [404, 'worlds/wrld_123'],
        [404, 'avatars/avtr_123'],
        [404, 'groups/grp_123'],
        [404, 'file/file_123'],
        [-1, 'users/usr_123']
    ])('ignores %i for single-segment resource %s', (code, endpoint) => {
        expect(shouldIgnoreError(code, endpoint)).toBe(true);
    });

    test('does NOT ignore nested resource paths', () => {
        expect(shouldIgnoreError(404, 'users/usr_123/friends')).toBe(false);
    });

    test('does NOT ignore 403 for resource lookups', () => {
        expect(shouldIgnoreError(403, 'users/usr_123')).toBe(false);
    });

    test.each([403, 404, -1])('ignores %i for instances/ endpoints', (code) => {
        expect(shouldIgnoreError(code, 'instances/wrld_123:456')).toBe(true);
    });

    test('ignores any code for analysis/ endpoints', () => {
        expect(shouldIgnoreError(500, 'analysis/something')).toBe(true);
        expect(shouldIgnoreError(200, 'analysis/data')).toBe(true);
    });

    test.each([403, -1])('ignores %i for /mutuals endpoints', (code) => {
        expect(shouldIgnoreError(code, 'users/usr_123/mutuals')).toBe(true);
    });

    test('does NOT ignore 404 for /mutuals', () => {
        expect(shouldIgnoreError(404, 'users/usr_123/mutuals')).toBe(false);
    });

    test('returns false for unmatched patterns', () => {
        expect(shouldIgnoreError(500, 'auth/login')).toBe(false);
        expect(shouldIgnoreError(200, 'config')).toBe(false);
    });

    test('handles undefined endpoint', () => {
        expect(shouldIgnoreError(404, undefined)).toBe(false);
    });
});

describe('processBulk', () => {
    test('fetches all pages until empty batch', async () => {
        const pages = [{ json: [1, 2, 3] }, { json: [4, 5] }, { json: [] }];
        let call = 0;
        const fn = vi.fn(() => Promise.resolve(pages[call++]));
        const handle = vi.fn();
        const done = vi.fn();

        await processBulk({ fn, params: { n: 3 }, handle, done });

        expect(fn).toHaveBeenCalledTimes(3);
        expect(handle).toHaveBeenCalledTimes(3);
        expect(done).toHaveBeenCalledWith(true);
    });

    test('stops when N > 0 limit is reached', async () => {
        const fn = vi.fn(() => Promise.resolve({ json: [1, 2, 3] }));
        const done = vi.fn();

        await processBulk({ fn, params: { n: 3 }, N: 5, done });

        expect(fn).toHaveBeenCalledTimes(2);
        expect(done).toHaveBeenCalledWith(true);
    });

    test('stops when N = 0 and batch < pageSize', async () => {
        const pages = [{ json: [1, 2, 3] }, { json: [4] }];
        let call = 0;
        const fn = vi.fn(() => Promise.resolve(pages[call++]));
        const done = vi.fn();

        await processBulk({ fn, params: { n: 3 }, N: 0, done });

        expect(fn).toHaveBeenCalledTimes(2);
        expect(done).toHaveBeenCalledWith(true);
    });

    test('stops when hasNext is false', async () => {
        const fn = vi.fn(() =>
            Promise.resolve({ json: [1, 2, 3], hasNext: false })
        );
        const done = vi.fn();

        await processBulk({ fn, params: { n: 3 }, N: -1, done });

        expect(fn).toHaveBeenCalledTimes(1);
        expect(done).toHaveBeenCalledWith(true);
    });

    test('supports result.results array format', async () => {
        const pages = [{ results: [1, 2] }, { results: [] }];
        let call = 0;
        const fn = vi.fn(() => Promise.resolve(pages[call++]));
        const done = vi.fn();

        await processBulk({ fn, params: { n: 5 }, done });

        expect(fn).toHaveBeenCalledTimes(2);
        expect(done).toHaveBeenCalledWith(true);
    });

    test('calls done(false) when fn throws', async () => {
        const fn = vi.fn(() => Promise.reject(new Error('network error')));
        const done = vi.fn();

        await processBulk({ fn, params: { n: 5 }, done });

        expect(done).toHaveBeenCalledWith(false);
    });

    test('increments offset correctly', async () => {
        const pages = [{ json: [1, 2, 3] }, { json: [4, 5] }, { json: [] }];
        let call = 0;
        const offsets = [];
        const fn = vi.fn((params) => {
            offsets.push(params.offset);
            const result = pages[call++];
            return Promise.resolve(result);
        });

        await processBulk({ fn, params: { n: 3 } });

        expect(offsets).toEqual([0, 3, 5]);
    });

    test('returns early if fn is not a function', async () => {
        const done = vi.fn();
        await processBulk({ fn: null, done });
        expect(done).not.toHaveBeenCalled();
    });

    test('uses custom limitParam', async () => {
        const pages = [{ json: [1, 2] }, { json: [1] }];
        let call = 0;
        const fn = vi.fn(() => Promise.resolve(pages[call++]));
        const done = vi.fn();

        await processBulk({
            fn,
            params: { limit: 2 },
            limitParam: 'limit',
            N: 0,
            done
        });

        expect(fn).toHaveBeenCalledTimes(2);
        expect(done).toHaveBeenCalledWith(true);
    });
});

describe('request two-factor challenge on auth/user', () => {
    beforeEach(() => {
        requestMocks.watchState.isLoggedIn = false;
        requestMocks.watchState.isAuthenticated = false;
        requestMocks.webApiService.execute.mockReset();
        requestMocks.getCurrentUser.mockReset();
        requestMocks.toast.error.mockReset();
    });

    test('resolves with the requiresTwoFactorAuth body instead of throwing', async () => {
        const body = {
            error: {
                message: 'Requires two-factor authentication',
                status_code: 401
            },
            requiresTwoFactorAuth: ['emailOtp']
        };
        requestMocks.webApiService.execute.mockResolvedValue({
            status: 401,
            data: JSON.stringify(body)
        });

        const result = await request('auth/user', { method: 'GET' });

        expect(result).toEqual(body);
        expect(requestMocks.toast.error).not.toHaveBeenCalled();
    });
});

describe('request pending GET deduplication', () => {
    beforeEach(() => {
        requestMocks.watchState.isLoggedIn = false;
        requestMocks.watchState.isAuthenticated = false;
        requestMocks.webApiService.execute.mockReset();
        requestMocks.toast.error.mockReset();
    });

    test('does not merge a Basic-auth login with a cookie session request', async () => {
        const deferred = [];
        requestMocks.webApiService.execute.mockImplementation(
            () => new Promise((resolve) => deferred.push(resolve))
        );

        const login = request('auth/user', {
            method: 'GET',
            headers: { Authorization: 'Basic dXNlcjpwYXNz' }
        });
        const session = request('auth/user', { method: 'GET' });

        expect(requestMocks.webApiService.execute).toHaveBeenCalledTimes(2);

        deferred[0]({
            status: 200,
            data: JSON.stringify({ id: 'usr_login' })
        });
        deferred[1]({
            status: 200,
            data: JSON.stringify({ id: 'usr_session' })
        });

        await expect(login).resolves.toEqual({ id: 'usr_login' });
        await expect(session).resolves.toEqual({ id: 'usr_session' });
    });

    test('still merges identical concurrent GET requests', async () => {
        let resolveRequest;
        requestMocks.webApiService.execute.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveRequest = resolve;
                })
        );

        const first = request('users/usr_dedupe');
        const second = request('users/usr_dedupe');

        expect(requestMocks.webApiService.execute).toHaveBeenCalledTimes(1);

        resolveRequest({
            status: 200,
            data: JSON.stringify({ id: 'usr_dedupe' })
        });

        await expect(first).resolves.toEqual({ id: 'usr_dedupe' });
        await expect(second).resolves.toEqual({ id: 'usr_dedupe' });
    });
});
