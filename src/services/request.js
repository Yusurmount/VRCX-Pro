import { toast } from 'vue-sonner';

import {
    useAdvancedSettingsStore,
    useAuthStore,
    useModalStore,
    useNotificationStore,
    useUpdateLoopStore,
    useUserStore
} from '../stores';
import { getCurrentUser } from '../coordinators/userCoordinator';
import { AppDebug, isApiLogSuppressed, logWebRequest } from './appConfig.js';
import { i18n } from '../plugins/i18n';
import { statusCodes } from '../shared/constants/api.js';
import { watchState } from './watchState';

import webApiService from './webapi.js';

const pendingGetRequests = new Map();
export let failedGetRequests = new Map();

const t = i18n.global.t;

/**
 * @param {string} endpoint
 * @param {object} [options]
 * @returns {object} init object ready for webApiService.execute
 */
export function buildRequestInit(endpoint, options) {
    const init = {
        url: `${AppDebug.endpointDomain}/${endpoint}`,
        method: 'GET',
        ...options
    };
    const { params } = init;
    if (init.method === 'GET') {
        // transform body to url
        if (params === Object(params)) {
            const url = new URL(init.url);
            const { searchParams } = url;
            for (const key in params) {
                searchParams.set(key, params[key]);
            }
            init.url = url.toString();
        }
    } else if (
        init.uploadImage ||
        init.uploadFilePUT ||
        init.uploadImageLegacy
    ) {
        // nothing — upload requests handle their own body
    } else {
        init.headers = {
            'Content-Type': 'application/json;charset=utf-8',
            ...init.headers
        };
        init.body = params === Object(params) ? JSON.stringify(params) : '{}';
    }
    return init;
}

/**
 * Parses a raw response: JSON-decodes response.data and detects API-level errors.
 * @param {{status: number, data?: string | object}} response
 * @returns {{status: number, data?: any, hasApiError?: boolean, parseError?: boolean}}
 */
export function parseResponse(response) {
    if (!response.data) {
        return response;
    }
    try {
        response.data = JSON.parse(response.data);
        if (response.data?.error) {
            return { ...response, hasApiError: true };
        }
        return response;
    } catch {
        return { ...response, parseError: true };
    }
}

/**
 * @template T
 * @param {string} endpoint
 * @param {RequestInit & { params?: any } & {customMsg?: string}} [options]
 * @returns {Promise<T>}
 */
export function request(endpoint, options) {
    const authStore = useAuthStore();
    const modalStore = useModalStore();
    const notificationStore = useNotificationStore();
    const updateLoopStore = useUpdateLoopStore();
    const advancedSettingsStore = useAdvancedSettingsStore();
    if (
        !watchState.isLoggedIn &&
        !watchState.isAuthenticated &&
        endpoint.startsWith('/auth') &&
        endpoint !== 'config'
    ) {
        throw `API request blocked while logged out: ${endpoint}`;
    }
    let req;
    let dedupeKey;
    const init = buildRequestInit(endpoint, options);
    if (init.method === 'GET') {
        // don't retry recent 404/403
        if (failedGetRequests.has(endpoint)) {
            const lastRun = failedGetRequests.get(endpoint);
            if (lastRun >= Date.now() - 900000) {
                // 15mins
                $throw(
                    -1,
                    t('api.error.message.403_404_bailing_request'),
                    endpoint
                );
            }
            failedGetRequests.delete(endpoint);
        }
        // merge requests; an Authorization-bearing request must never share a
        // response with the plain session request for the same URL (login
        // Basic auth vs. cookie session both hit `auth/user`).
        dedupeKey = init.headers?.Authorization
            ? `${init.url}\u0000${init.headers.Authorization}`
            : init.url;
        req = pendingGetRequests.get(dedupeKey);
        if (typeof req !== 'undefined') {
            if (req.time >= Date.now() - 10000) {
                // 10s
                return req.req;
            }
            pendingGetRequests.delete(dedupeKey);
        }
    }
    req = webApiService
        .execute(init)
        .catch((err) => {
            $throw(0, err, endpoint);
        })
        .then((response) => {
            if (
                !watchState.isLoggedIn &&
                !watchState.isAuthenticated &&
                endpoint.startsWith('/auth') &&
                endpoint !== 'config'
            ) {
                throw `API request blocked while logged out: ${endpoint}`;
            }
            const parsed = parseResponse(response);
            if (parsed.status === 429) {
                // API 限流友好提示（$throw 会给出 429 文案）+ 自动降速：推后各轮询刷新，避免持续触发风控。
                // 保护间隔取自设置>高级的「VRChat API 请求间隔下限保护」，默认 60s、硬性下限 30s。
                updateLoopStore.applyRateLimitBackoff(
                    Math.max(advancedSettingsStore.pollMinInterval, 30)
                );
            }
            if (!isApiLogSuppressed()) {
                const tag = `[API ${init.method}]`;
                if (!parsed.data) {
                    logWebRequest(tag, endpoint, `(${parsed.status}) no data`);
                } else if (init.method === 'PUT' || init.method === 'POST') {
                    logWebRequest(
                        tag,
                        endpoint,
                        `(${parsed.status})`,
                        init.params,
                        parsed.data
                    );
                } else {
                    logWebRequest(
                        tag,
                        endpoint,
                        `(${parsed.status})`,
                        parsed.data
                    );
                }
            }
            if (parsed.status === 403 && endpoint === 'config') {
                modalStore.alert({
                    description: t('api.error.message.vpn_in_use'),
                    title: `403 ${t('api.error.message.login_error')}`
                });
                authStore.handleLogoutEvent();
                $throw(403, parsed.data.error?.message || '', endpoint);
            }
            if (parsed.hasApiError) {
                if (parsed.status === 401) {
                    if (parsed.data.error.message === '"Missing Credentials"') {
                        authStore.handleAutoLogin();
                        $throw(
                            401,
                            t('api.error.message.missing_credentials'),
                            endpoint
                        );
                    } else if (
                        parsed.data.error.message === '"Unauthorized"' &&
                        endpoint !== 'auth/user'
                    ) {
                        // trigger 2FA dialog                }
                        if (!authStore.twoFactorAuthDialogVisible) {
                            getCurrentUser();
                        }
                        $throw(401, t('api.status_code.401'), endpoint);
                    }
                    // 2FA / 新设备邮件验证码：VRChat 以 401 返回带 requiresTwoFactorAuth
                    // 的响应体，需交由调用方弹出验证码窗口，而不是直接抛出错误。
                    if (
                        endpoint === 'auth/user' &&
                        Array.isArray(parsed.data.requiresTwoFactorAuth)
                    ) {
                        return parsed;
                    }
                }
                $throw(
                    parsed.data.error.status_code || 0,
                    parsed.data.error.message,
                    endpoint
                );
            }
            if (parsed.parseError) {
                if (parsed.data === 'ok') {
                    return parsed;
                }
                console.error('JSON parse error for', endpoint);
                if (parsed.status === 200) {
                    $throw(
                        0,
                        t('api.error.message.invalid_json_response'),
                        endpoint
                    );
                }
                if (
                    parsed.status === 429 &&
                    init.url.endsWith('/instances/groups')
                ) {
                    updateLoopStore.setNextGroupInstanceRefresh(120); // 1min
                    $throw(429, t('api.status_code.429'), endpoint);
                }
                if (parsed.status === 504 || parsed.status === 502) {
                    // ignore expected API errors
                    $throw(parsed.status, parsed.data || '', endpoint);
                }
            }
            return parsed;
        })
        .then(({ data, status }) => {
            if (status === 200) {
                if (!data) {
                    return data;
                }
                let text = '';
                if (data.success === Object(data.success)) {
                    text = data.success.message;
                } else if (data.OK === String(data.OK)) {
                    text = data.OK;
                }
                if (text) {
                    toast.success(options.customMsg ? options.customMsg : text);
                }
                return data;
            }
            // 2FA / 新设备邮件验证码：将带有 requiresTwoFactorAuth 的 401 挑战
            // 原样返回给调用方，由其弹出验证码窗口。
            if (
                status === 401 &&
                endpoint === 'auth/user' &&
                Array.isArray(data?.requiresTwoFactorAuth)
            ) {
                return data;
            }
            if (
                init.method === 'GET' &&
                status === 404 &&
                endpoint?.startsWith('avatars/')
            ) {
                $throw(404, data.error?.message || '', endpoint);
            }
            if (status === 404 && endpoint.endsWith('/persist/exists')) {
                return false;
            }
            if (status === 404 && endpoint.endsWith('/respond')) {
                // ignore when responding to expired notification
                return null;
            }
            if (
                init.method === 'GET' &&
                (status === 404 || status === 403) &&
                !endpoint.startsWith('auth/user')
            ) {
                failedGetRequests.set(endpoint, Date.now());
            }
            if (
                init.method === 'GET' &&
                status === 404 &&
                endpoint.startsWith('users/') &&
                endpoint.split('/').length - 1 === 1
            ) {
                $throw(404, data.error?.message || '', endpoint);
            }
            if (
                status === 404 &&
                endpoint.startsWith('invite/') &&
                init.inviteId
            ) {
                notificationStore.expireNotification(init.inviteId);
            }
            if (data && data.error === Object(data.error)) {
                $throw(
                    data.error.status_code || status,
                    data.error.message,
                    endpoint
                );
            } else if (data && typeof data.error === 'string') {
                $throw(data.status_code || status, data.error, endpoint);
            }
            $throw(status, data, endpoint);
        });
    if (init.method === 'GET') {
        req.catch(() => {}).finally(() => {
            pendingGetRequests.delete(dedupeKey);
        });
        pendingGetRequests.set(dedupeKey, {
            req,
            time: Date.now()
        });
    }
    return req;
}

/**
 * @param {number} code
 * @param {string} [endpoint]
 * @returns {boolean}
 */
export function shouldIgnoreError(code, endpoint) {
    if (
        (code === 404 || code === -1) &&
        typeof endpoint === 'string' &&
        endpoint.split('/').length === 2 &&
        (endpoint.startsWith('users/') ||
            endpoint.startsWith('worlds/') ||
            endpoint.startsWith('avatars/') ||
            endpoint.startsWith('groups/') ||
            endpoint.startsWith('file/'))
    ) {
        return true;
    }
    if (
        (code === 403 || code === 404 || code === -1) &&
        endpoint?.startsWith('instances/')
    ) {
        return true;
    }
    if (endpoint?.startsWith('analysis/') || endpoint?.startsWith('auth/device/')) {
        return true;
    }
    if (endpoint?.endsWith('/mutuals') && (code === 403 || code === -1)) {
        return true;
    }
    if (endpoint?.endsWith('/see') && (code === 429 || code === -1)) {
        return true;
    }
    return false;
}

/**
 * @param {number} code
 * @param {string|object} [error]
 * @param {string} [endpoint]
 */
export function $throw(code, error, endpoint) {
    let message = [];
    if (code > 0) {
        const status = statusCodes[code];
        if (typeof status === 'undefined') {
            message.push(`${code}`);
        } else {
            const codeText = t(`api.status_code.${code}`);
            message.push(`${code} ${codeText}`);
        }
    }
    if (typeof error !== 'undefined') {
        message.push(
            `${t('api.error.message.error_message')}: ${typeof error === 'string' ? error : JSON.stringify(error)}`
        );
    }
    if (typeof endpoint !== 'undefined') {
        message.push(
            `${t('api.error.message.endpoint')}: "${typeof endpoint === 'string' ? endpoint : JSON.stringify(endpoint)}"`
        );
    }
    const ignoreError = shouldIgnoreError(code, endpoint);
    if (
        (code === 403 || code === 404 || code === -1) &&
        endpoint?.includes('/mutuals/friends')
    ) {
        message[1] = `${t('api.error.message.error_message')}: "${t('api.error.message.unavailable')}"`;
    }
    const text = message.join('\n');

    if (text.length && !ignoreError) {
        toast.error(message[0], {
            description: message.slice(1).join('\n'),
            position: 'bottom-left'
        });
    }
    const e = new Error(text);
    e.status = code;
    e.endpoint = endpoint;
    throw e;
}

/**
 * Processes data in bulk by making paginated requests until all data is fetched or limits are reached.
 * @async
 * @function processBulk
 * @param {object} options - Configuration options for bulk processing
 * @param {function} options.fn - The function to call for each batch request. Must return a result with a 'json' property containing an array
 * @param {object} [options.params] - Parameters to pass to the function. Will be modified to include pagination
 * @param {number} [options.N] - Maximum number of items to fetch. -1 for unlimited, 0 for fetch until page size not met
 * @param {string} [options.limitParam] - The parameter name used for page size in the request
 * @param {function} [options.handle] - Callback function to handle each batch result
 * @param {function} [options.done] - Callback function called when processing is complete. Receives boolean indicating success
 * @returns {Promise<void>} Promise that resolves when bulk processing is complete
 * @example
 * await processBulk({
 *   fn: fetchUsers,
 *   params: { n: 50 },
 *   N: 200,
 *   handle: (result) => console.log(`Fetched ${result.json.length} users`),
 *   done: (success) => console.log(success ? 'Complete' : 'Failed')
 * });
 */
export async function processBulk(options) {
    const {
        fn,
        params: rawParams = {},
        N = -1,
        limitParam = 'n',
        handle,
        done
    } = options;

    if (typeof fn !== 'function') {
        return;
    }

    const params = { ...rawParams };
    if (typeof params.offset !== 'number') {
        params.offset = 0;
    }
    const pageSize = params[limitParam];

    let totalFetched = 0;

    try {
        while (true) {
            const result = await fn(params);
            let batchSize = 0;
            if (Array.isArray(result.json)) {
                batchSize = result.json.length;
            } else if (Array.isArray(result.results)) {
                batchSize = result.results.length;
            } else {
                throw new Error(
                    'Invalid result format: expected an array in result.json or result.results'
                );
            }

            if (typeof handle === 'function') {
                handle(result);
            }
            if (batchSize === 0) {
                break;
            }
            if (typeof result.hasNext === 'boolean' && !result.hasNext) {
                break;
            }

            if (N > 0) {
                totalFetched += batchSize;
                if (totalFetched >= N) {
                    break;
                }
            } else if (N === 0) {
                if (batchSize < pageSize) {
                    break;
                }
                totalFetched += batchSize;
            } else {
                totalFetched += batchSize;
            }
            params.offset += batchSize;
        }

        if (typeof done === 'function') {
            done(true);
        }
    } catch (err) {
        console.error('Bulk processing error:', err);
        if (typeof done === 'function') {
            done(false);
        }
    }
}
