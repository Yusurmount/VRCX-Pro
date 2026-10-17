/**
 * Thin host bridge. Without a WebView2 host, methods mock so the wizard
 * runs in the browser. Install logic is intentionally out of scope.
 */
const hasHost =
    typeof window !== 'undefined' && !!window.chrome?.webView?.postMessage;

/** @type {Set<(msg: any) => void>} */
const listeners = new Set();
let nextId = 1;
/** @type {Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>} */
const pending = new Map();

if (hasHost) {
    window.chrome.webView.addEventListener('message', (event) => {
        let msg;
        try {
            msg =
                typeof event.data === 'string'
                    ? JSON.parse(event.data)
                    : event.data;
        } catch {
            return;
        }
        if (msg && typeof msg.id === 'number' && pending.has(msg.id)) {
            const entry = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(msg.error));
            else entry.resolve(msg.result);
            return;
        }
        for (const fn of listeners) fn(msg);
    });
}

export function invoke(method, params = {}) {
    if (hasHost) {
        const id = nextId++;
        return new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            window.chrome.webView.postMessage(
                JSON.stringify({ id, method, params })
            );
        });
    }
    return mockInvoke(method, params);
}

export function onEvent(handler) {
    listeners.add(handler);
    return () => listeners.delete(handler);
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
