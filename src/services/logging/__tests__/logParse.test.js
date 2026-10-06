import { describe, expect, it } from 'vitest';

import {
    filterEntries,
    formatSessionLabel,
    groupLogSessions,
    parseLogBody,
    parseLogLine,
    parseUiAction,
    sortEntries
} from '../logParse';

describe('parseLogLine', () => {
    it('parses a standard line with numeric offset', () => {
        const entry = parseLogLine(
            '2026-10-06T12:00:00.123+08:00 [error] [webview:console.error] boom'
        );
        expect(entry).toMatchObject({
            timestamp: '2026-10-06T12:00:00.123+08:00',
            level: 'error',
            source: 'webview:console.error',
            origin: 'webview',
            message: 'boom'
        });
    });

    it('parses a Z (UTC) timestamp', () => {
        const entry = parseLogLine('2026-10-06T04:00:00.000Z [info] [sidecar:WebApi] ok');
        expect(entry).toMatchObject({ origin: 'sidecar', level: 'info' });
    });

    it('restores escaped newlines for display', () => {
        const entry = parseLogLine('2026-10-06T12:00:00.123+08:00 [error] [s] line1\\nline2');
        expect(entry.message).toBe('line1\nline2');
    });

    it('returns null for unparsable lines', () => {
        expect(parseLogLine('not a log line')).toBeNull();
        expect(parseLogLine('')).toBeNull();
        expect(parseLogLine(null)).toBeNull();
    });

    it('falls back to info for unknown levels', () => {
        const entry = parseLogLine('2026-10-06T12:00:00.123+08:00 [catastrophe] [s] msg');
        expect(entry.level).toBe('info');
    });
});

describe('parseLogBody', () => {
    it('parses entries and skips unparsable lines', () => {
        const body = [
            '2026-10-06T12:00:00.123+08:00 [info] [a] first',
            'truncated tail...',
            '2026-10-06T12:00:01.123+08:00 [warn] [b] second'
        ].join('\n');
        const entries = parseLogBody(body);
        expect(entries).toHaveLength(2);
        expect(entries[0].source).toBe('a');
        expect(entries[1].level).toBe('warn');
    });
});

describe('filterEntries', () => {
    const entries = [
        { level: 'debug', origin: 'webview', message: 'tiny detail' },
        { level: 'info', origin: 'sidecar', message: 'cookies saved' },
        { level: 'error', origin: 'shell', message: 'spawn failed: boom' }
    ];

    it('returns everything without filters', () => {
        expect(filterEntries(entries)).toHaveLength(3);
    });

    it('filters by level', () => {
        const result = filterEntries(entries, { levels: ['error'] });
        expect(result).toHaveLength(1);
        expect(result[0].level).toBe('error');
    });

    it('filters by origin', () => {
        const result = filterEntries(entries, { sources: ['webview', 'sidecar'] });
        expect(result).toHaveLength(2);
    });

    it('matches the query case-insensitively', () => {
        const result = filterEntries(entries, { query: 'BOOM' });
        expect(result).toHaveLength(1);
    });

    it('combines filters', () => {
        const result = filterEntries(entries, { sources: ['shell'], levels: ['info'] });
        expect(result).toHaveLength(0);
    });
});

describe('sortEntries', () => {
    it('sorts oldest first without mutating the input', () => {
        const input = [
            { time: 30, message: 'c' },
            { time: 10, message: 'a' },
            { time: 20, message: 'b' }
        ];
        const sorted = sortEntries(input);
        expect(sorted.map((entry) => entry.message)).toEqual(['a', 'b', 'c']);
        expect(input.map((entry) => entry.message)).toEqual(['c', 'a', 'b']);
    });
});

describe('groupLogSessions', () => {
    it('groups rotation parts into sessions, newest first', () => {
        const files = [
            { name: 'app-20261006-120000.log', sizeBytes: 10 },
            { name: 'app-20261005-090000.log', sizeBytes: 10 },
            { name: 'app-20261006-120000.1.log', sizeBytes: 10 },
            { name: 'unrelated.txt', sizeBytes: 1 }
        ];
        const sessions = groupLogSessions(files);
        expect(sessions).toHaveLength(2);
        expect(sessions[0].stamp).toBe('20261006-120000');
        expect(sessions[0].parts.map((part) => part.rotation)).toEqual([0, 1]);
        expect(sessions[1].stamp).toBe('20261005-090000');
    });

    it('tolerates empty input', () => {
        expect(groupLogSessions([])).toEqual([]);
        expect(groupLogSessions(null)).toEqual([]);
    });
});

describe('parseUiAction', () => {
    it('parses a structured click action', () => {
        const action = parseUiAction('click kind="button" label="Refresh" path="button#r < div.t"');
        expect(action).toEqual({
            action: 'click',
            kind: 'button',
            label: 'Refresh',
            path: 'button#r < div.t'
        });
    });

    it('parses dialog and navigate actions', () => {
        expect(parseUiAction('dialog-opened title="T" description="D"')).toEqual({
            action: 'dialog-opened',
            title: 'T',
            description: 'D'
        });
        expect(parseUiAction('navigate from="/feed" to="/tools/logs"')).toEqual({
            action: 'navigate',
            from: '/feed',
            to: '/tools/logs'
        });
    });

    it('tolerates missing attributes', () => {
        expect(parseUiAction('click')).toEqual({ action: 'click' });
    });

    it('translates legacy pre-structured click lines', () => {
        expect(parseUiAction('click <button> "Refresh" [button#r < div.t]')).toEqual({
            action: 'click',
            kind: 'button',
            label: 'Refresh',
            path: 'button#r < div.t'
        });
        expect(parseUiAction('click <i>')).toEqual({ action: 'click', kind: 'i', label: '', path: '' });
    });

    it('translates legacy dialog and navigate lines', () => {
        expect(parseUiAction('dialog opened: \"Settings\"')).toEqual({
            action: 'dialog-opened',
            title: '\"Settings\"'
        });
        expect(parseUiAction('navigate /feed -> /tools/logs')).toEqual({
            action: 'navigate',
            from: '/feed',
            to: '/tools/logs'
        });
        expect(parseUiAction('navigate (start) -> /')).toEqual({
            action: 'navigate',
            from: '',
            to: '/'
        });
    });

    it('returns null for non-action messages', () => {
        expect(parseUiAction('some plain log message')).toBeNull();
        expect(parseUiAction('clicked something')).toBeNull();
        expect(parseUiAction(null)).toBeNull();
    });
});

describe('formatSessionLabel', () => {
    it('formats a stamp as a readable label', () => {
        expect(formatSessionLabel('20261006-120000')).toBe('2026-10-06 12:00:00');
    });

    it('passes through unexpected values', () => {
        expect(formatSessionLabel('weird')).toBe('weird');
        expect(formatSessionLabel('')).toBe('');
    });
});
