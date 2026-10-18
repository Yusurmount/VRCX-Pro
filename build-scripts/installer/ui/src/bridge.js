/**
 * Installer bridge: Tauri (setuply host) when running in the app,
 * mock otherwise (browser preview).
 */
const isTauri =
    typeof window !== 'undefined' &&
    // @ts-expect-error tauri internal marker
    (window.__TAURI_INTERNALS__ || window.__TAURI__);

/** @type {Set<(msg: any) => void>} */
const listeners = new Set();
let unlistenProgress = null;
let unlistenError = null;
let unlistenComplete = null;
let eventsReady = null;

async function ensureTauriEvents() {
    if (!isTauri || eventsReady) return eventsReady;
    eventsReady = (async () => {
        const { listen } = await import('@tauri-apps/api/event');
        unlistenProgress = await listen('install-progress', (event) => {
            const payload = event.payload || {};
            const msg = {
                event: 'installProgress',
                percent: Number(payload.progress) || 0,
                message: payload.message || ''
            };
            for (const fn of listeners) fn(msg);
        });
        unlistenError = await listen('install-error', (event) => {
            const payload = event.payload || {};
            for (const fn of listeners) {
                fn({ event: 'installComplete', success: false, error: payload.msg || 'error' });
            }
        });
        unlistenComplete = await listen('install-complete', (event) => {
            const payload = event.payload || {};
            for (const fn of listeners) {
                fn({
                    event: 'installComplete',
                    success: !!payload.success,
                    error: payload.error || undefined
                });
            }
        });
    })();
    return eventsReady;
}

export function hasTauriHost() {
    return isTauri;
}

export async function invoke(method, params = {}) {
    if (!isTauri) {
        return mockInvoke(method, params);
    }
    await ensureTauriEvents();
    const core = await import('@tauri-apps/api/core');

    switch (method) {
        case 'getState': {
            const state = await core.invoke('get_state', {});
            return {
                product: state.product,
                version: state.version,
                defaultInstallDir: state.defaultInstallDir,
                existingInstall: state.existingInstall,
                packagePath: state.packagePath
            };
        }
        case 'browseDirectory': {
            const dialog = await import('@tauri-apps/plugin-dialog');
            const path = await dialog.open({
                directory: true,
                multiple: false,
                defaultPath: params.current || undefined,
                title: '选择安装文件夹'
            });
            return { path: path || params.current || '' };
        }
        case 'startInstall': {
            await core.invoke('installation', {
                installPath: params.installDir,
                desktopShortcut: params.desktopShortcut,
                startMenuShortcut: params.startMenuShortcut,
                runAfterInstall: params.runAfterInstall
            });
            return { started: true };
        }
        case 'abortInstall':
            return { aborted: false };
        case 'close':
            await core.invoke('quit');
            return { closed: true };
        case 'launch':
            await core.invoke('launch', { exePath: params.exePath });
            return { launched: true };
        default:
            return {};
    }
}

export function onEvent(handler) {
    listeners.add(handler);
    if (isTauri) {
        ensureTauriEvents();
    }
    return () => {
        listeners.delete(handler);
    };
}

export async function disposeEvents() {
    if (unlistenProgress) await unlistenProgress();
    if (unlistenError) await unlistenError();
    if (unlistenComplete) await unlistenComplete();
}

async function mockInvoke(method, params = {}) {
    await new Promise((r) => setTimeout(r, 80));
    switch (method) {
        case 'getState':
            return {
                product: 'VRCX-Pro',
                version: 'dev',
                defaultInstallDir: 'C:\\Program Files\\VRCX-Pro',
                existingInstall: false
            };
        case 'browseDirectory':
            return { path: params.current || 'C:\\Program Files\\VRCX-Pro' };
        case 'startInstall':
            return { started: true };
        case 'close':
            return { closed: true };
        default:
            return {};
    }
}
