/**
 * Frontend application logger (webview side of the session log).
 *
 * Everything the webview should remember — console output, uncaught errors,
 * internal log calls — is tee'd into a bounded buffer and flushed as
 * pre-formatted single lines to the sidecar via `AppApi.WriteAppLogs`, which
 * appends them to the current session file (see Dotnet FileLog.cs for the
 * line format). Console output itself is never suppressed.
 */

const FLUSH_INTERVAL_MS = 2000;
const FLUSH_THRESHOLD = 50;
const MAX_BUFFERED_LINES = 500;
const MAX_LINE_LENGTH = 8000;

const buffer = [];
let flushTimer = null;
let installed = false;

/**
 * Local timestamp in the shared log line format, e.g.
 * `2026-10-06T12:00:00.123+08:00` (UTC reads `...Z`).
 */
export function formatTimestamp(date = new Date()) {
    const pad = (value, size = 2) => String(value).padStart(size, '0');
    const offsetMinutes = -date.getTimezoneOffset();
    if (offsetMinutes === 0) {
        return (
            `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
            `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}Z`
        );
    }
    const sign = offsetMinutes > 0 ? '+' : '-';
    const absOffset = Math.abs(offsetMinutes);
    return (
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
        `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}` +
        `${sign}${pad(Math.floor(absOffset / 60))}:${pad(absOffset % 60)}`
    );
}

/** Flattens any value list into one single-line log message. */
export function formatMessage(args) {
    return args
        .map((arg) => {
            if (typeof arg === 'string') return arg;
            if (arg instanceof Error) return arg.stack || `${arg}`;
            if (typeof arg === 'object' && arg !== null) {
                try {
                    return JSON.stringify(arg);
                } catch {
                    return String(arg);
                }
            }
            return String(arg);
        })
        .join(' ')
        .replace(/\r/g, '')
        .replace(/\n/g, '\\n');
}

/** One full log line, matching the sidecar's FileLog line format. */
export function formatLine(level, source, message) {
    let single = typeof message === 'string' ? message : String(message);
    if (single.length > MAX_LINE_LENGTH) single = single.slice(0, MAX_LINE_LENGTH);
    single = single.replace(/\r/g, '').replace(/\n/g, '\\n');
    return `${formatTimestamp()} [${level}] [${source}] ${single}`;
}

const originalConsole = {};

function enqueue(level, source, message) {
    buffer.push(formatLine(level, source, message));
    if (buffer.length > MAX_BUFFERED_LINES) {
        buffer.splice(0, buffer.length - MAX_BUFFERED_LINES);
    }
    if (level === 'error') {
        void flush();
    }
}

/**
 * Sends buffered lines to the sidecar. On failure (e.g. the sidecar is still
 * booting) the lines are restored to the front of the buffer and retried on
 * the next tick.
 */
export async function flush() {
    if (!buffer.length) return;
    const lines = buffer.splice(0, buffer.length);
    try {
        await AppApi.WriteAppLogs(lines);
    } catch {
        buffer.unshift(...lines.slice(-MAX_BUFFERED_LINES));
    }
}

function patchConsole() {
    for (const method of ['debug', 'log', 'info', 'warn', 'error']) {
        const original = console[method]?.bind(console);
        originalConsole[method] = original;
        console[method] = (...args) => {
            try {
                const level = method === 'log' ? 'info' : method;
                enqueue(level, `webview:console.${method}`, formatMessage(args));
            } catch {
                // never let logging break the console call
            }
            original?.(...args);
        };
    }
}

function installGlobalErrorHooks() {
    window.addEventListener('error', (event) => {
        const error = event.error || event.message;
        enqueue('error', 'webview:uncaught', error instanceof Error ? error.stack || `${error}` : `${error}`);
    });
    window.addEventListener('unhandledrejection', (event) => {
        const reason = event.reason;
        enqueue(
            'error',
            'webview:unhandledrejection',
            reason instanceof Error ? reason.stack || `${reason}` : `${reason}`
        );
    });
    window.addEventListener('beforeunload', () => {
        // Best effort: the IPC may not complete during teardown.
        if (!buffer.length) return;
        try {
            void AppApi.WriteAppLogs(buffer.splice(0, buffer.length));
        } catch {
            // ignore — the session file just misses the last lines
        }
    });
}

/** Installs console tee + global error hooks exactly once per page load. */
export function install() {
    if (installed) return;
    installed = true;
    patchConsole();
    installGlobalErrorHooks();
    // Start the flush loop unconditionally: the buffer holds lines until the
    // sidecar IPC becomes ready, then drains.
    flushTimer = setInterval(() => void flush(), FLUSH_INTERVAL_MS);
    enqueue('info', 'webview:session', 'webview session started');
}

/**
 * Vue-level hooks. `errorHandler` swallows Vue's default console rethrow, so
 * the original console.error is used to keep devtools visibility.
 */
export function installVueErrorHandlers(app) {
    app.config.errorHandler = (error, _instance, info) => {
        const detail = error instanceof Error ? error.stack || `${error}` : `${error}`;
        try {
            enqueue('error', 'webview:vue', `${info}: ${detail}`);
        } catch {
            // ignore
        }
        originalConsole.error?.(`[vue:${info}]`, error);
    };
    app.config.warnHandler = (message, _instance, trace) => {
        try {
            enqueue('debug', 'webview:vue-warn', `${message}${trace ? ` ${trace}` : ''}`);
        } catch {
            // ignore
        }
        originalConsole.warn?.(message, trace);
    };
}

/** Internal logging API for frontend code that wants an explicit entry. */
export const logger = {
    debug: (source, message) => enqueue('debug', source, message),
    info: (source, message) => enqueue('info', source, message),
    warn: (source, message) => enqueue('warn', source, message),
    error: (source, message) => enqueue('error', source, message),
    flush
};
