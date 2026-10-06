/**
 * Pure helpers for the log viewer: parse session log lines, filter entries,
 * and group log files into sessions. Kept free of side effects so the
 * viewer logic stays testable.
 */

const LOG_LINE_PATTERN =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|[+-]\d{2}:\d{2})) \[(\w+)\] \[([^\]]+)\] (.*)$/;
const LOG_FILE_PATTERN = /^app-(\d{8}-\d{6})(?:\.(\d+))?\.log$/;

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];
export const LOG_SOURCES = ['webview', 'sidecar', 'shell'];

/**
 * Parses one log line into an entry. Unparsable lines (truncated tails,
 * future formats) return null instead of guessing, so the viewer can drop
 * them. The escaped `\n` inside a message is restored for display.
 */
export function parseLogLine(line) {
    if (typeof line !== 'string') return null;
    const match = LOG_LINE_PATTERN.exec(line.trim());
    if (!match) return null;
    const [, timestamp, level, source, message] = match;
    const time = Date.parse(timestamp);
    return {
        timestamp,
        time: Number.isNaN(time) ? 0 : time,
        level: LOG_LEVELS.includes(level) ? level : 'info',
        source,
        origin: source.split(':')[0],
        message: message.replace(/\\n/g, '\n')
    };
}

/** Parses a whole log file body, skipping unparsable lines. */
export function parseLogBody(body) {
    if (typeof body !== 'string') return [];
    return body
        .split('\n')
        .map(parseLogLine)
        .filter(Boolean);
}

/** Oldest first; ties keep file order. */
export function sortEntries(entries) {
    return [...entries].sort((a, b) => a.time - b.time);
}

/**
 * Filters entries. `levels`/`sources` are the allowed sets (empty/undefined
 * = allow all); `query` matches the message, case-insensitive.
 */
export function filterEntries(entries, { levels, sources, query } = {}) {
    const levelSet = levels && levels.length ? new Set(levels) : null;
    const sourceSet = sources && sources.length ? new Set(sources) : null;
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
    return entries.filter((entry) => {
        if (levelSet && !levelSet.has(entry.level)) return false;
        if (sourceSet && !sourceSet.has(entry.origin)) return false;
        if (needle && !entry.message.toLowerCase().includes(needle)) return false;
        return true;
    });
}

/**
 * Groups `AppApi.GetAppLogFiles()` rows (app-<stamp>(.N).log) into sessions,
 * newest session first. Each session lists its rotation parts in order so
 * the viewer can fetch them as one chronological log.
 */
export function groupLogSessions(files) {
    const sessions = new Map();
    for (const file of files || []) {
        const match = LOG_FILE_PATTERN.exec(file.name || '');
        if (!match) continue;
        const stamp = match[1];
        const rotation = match[2] ? parseInt(match[2], 10) : 0;
        if (!sessions.has(stamp)) {
            sessions.set(stamp, { stamp, parts: [] });
        }
        sessions.get(stamp).parts.push({
            name: file.name,
            rotation,
            sizeBytes: file.sizeBytes || 0
        });
    }
    const list = [...sessions.values()];
    for (const session of list) {
        session.parts.sort((a, b) => a.rotation - b.rotation);
    }
    list.sort((a, b) => stringCompare(a.stamp, b.stamp));
    return list.reverse();
}

function stringCompare(a, b) {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

const UI_ACTION_NAMES = new Set(['click', 'dialog-opened', 'navigate']);
const ACTION_ATTR_PATTERN = /(\w+)="([^"]*)"/g;
// Lines recorded before the structured key="value" format (the same session
// file can contain both when the webview reloaded mid-session).
const LEGACY_CLICK_PATTERN = /^click <([^>]*)>(?: "([^"]*)")?(?: \[(.*)\])?$/;
const LEGACY_DIALOG_PATTERN = /^dialog opened: (.*)$/;
const LEGACY_NAVIGATE_PATTERN = /^navigate (\S*) -> (\S*)$/;

/**
 * Parses a structured `webview:ui` message produced by uiTracker
 * (`click kind="button" label="Refresh" path="..."` etc.) into an action
 * object. Older line shapes from a previous frontend build are translated
 * to the same fields; anything else returns null so callers can fall back
 * to plain message rendering.
 */
export function parseUiAction(message) {
    if (typeof message !== 'string') return null;
    let action = message.split(' ', 1)[0];
    // Legacy dialog lines start with `dialog opened:` instead of `dialog-opened`.
    if (action === 'dialog' && message.startsWith('dialog opened: ')) {
        action = 'dialog-opened';
    }
    if (!UI_ACTION_NAMES.has(action)) return null;
    const attrs = {};
    for (const match of message.matchAll(ACTION_ATTR_PATTERN)) {
        attrs[match[1]] = match[2];
    }
    if (action === 'click' && !attrs.kind) {
        const legacy = LEGACY_CLICK_PATTERN.exec(message);
        if (legacy) {
            attrs.kind = legacy[1] || '';
            attrs.label = legacy[2] || '';
            attrs.path = legacy[3] || '';
        }
    } else if (action === 'dialog-opened' && !attrs.title && !attrs.description && !attrs.content) {
        const legacy = LEGACY_DIALOG_PATTERN.exec(message);
        if (legacy) attrs.title = legacy[1] || '';
    } else if (action === 'navigate' && !attrs.from && !attrs.to) {
        const legacy = LEGACY_NAVIGATE_PATTERN.exec(message);
        if (legacy) {
            attrs.from = legacy[1] === '(start)' ? '' : legacy[1];
            attrs.to = legacy[2] || '';
        }
    }
    return { action, ...attrs };
}

/** `20261006-142530` -> `2026-10-06 14:25:30` for the session dropdown. */
export function formatSessionLabel(stamp) {
    if (!/^\d{8}-\d{6}$/.test(stamp || '')) return stamp || '';
    return (
        `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)} ` +
        `${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}`
    );
}
