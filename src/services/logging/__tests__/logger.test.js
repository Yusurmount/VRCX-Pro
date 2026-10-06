import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { flush, formatLine, formatMessage, formatTimestamp, install, logger } from '../logger';

const LINE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|[+-]\d{2}:\d{2}) \[(\w+)\] \[([^\]]+)\] (.*)$/;

describe('formatTimestamp', () => {
    it('produces the shared log line timestamp format', () => {
        const timestamp = formatTimestamp(new Date(2026, 9, 6, 12, 0, 0, 123));
        expect(timestamp).toMatch(/^2026-10-06T12:00:00\.123(Z|[+-]\d{2}:\d{2})$/);
    });
});

describe('formatMessage', () => {
    it('joins values and escapes newlines', () => {
        expect(formatMessage(['a', 'b', 3])).toBe('a b 3');
        expect(formatMessage(['line1\nline2'])).toBe('line1\\nline2');
    });

    it('stringifies objects and errors', () => {
        expect(formatMessage([{ a: 1 }])).toBe('{"a":1}');
        expect(formatMessage([new Error('oops')])).toContain('oops');
    });

    it('survives circular structures', () => {
        const circular = {};
        circular.self = circular;
        expect(() => formatMessage([circular])).not.toThrow();
    });
});

describe('formatLine', () => {
    it('emits one single-line entry', () => {
        const line = formatLine('warn', 'test:tag', 'hello\nworld');
        const match = LINE_PATTERN.exec(line);
        expect(match).not.toBeNull();
        expect(match[1]).toBe('warn');
        expect(match[2]).toBe('test:tag');
        expect(match[3]).toBe('hello\\nworld');
    });

    it('caps very long messages', () => {
        const line = formatLine('info', 'test', 'x'.repeat(9000));
        expect(line.length).toBeLessThanOrEqual(9000);
    });
});

describe('install + flush pipeline', () => {
    let writtenBatches;

    beforeEach(() => {
        writtenBatches = [];
        global.AppApi = {
            WriteAppLogs: vi.fn(async (lines) => {
                writtenBatches.push(lines);
                return true;
            })
        };
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete global.AppApi;
    });

    it('tees console output into the buffer and flushes via AppApi', async () => {
        install();
        console.warn('hello', { a: 1 });
        logger.error('test:source', 'boom');
        await flush();

        expect(global.AppApi.WriteAppLogs).toHaveBeenCalled();
        const allLines = writtenBatches.flat();
        const warnLine = allLines.find((line) => line.includes('[webview:console.warn]'));
        expect(warnLine).toMatch(LINE_PATTERN);
        expect(warnLine).toContain('hello {"a":1}');
        const errorLine = allLines.find((line) => line.includes('[test:source]'));
        expect(errorLine).toContain('[error] [test:source] boom');
    });

    it('captures uncaught errors through the window hook', async () => {
        install();
        const error = new Error('uncaught boom');
        window.dispatchEvent(new ErrorEvent('error', { error }));
        await flush();

        const allLines = writtenBatches.flat();
        const line = allLines.find((entry) => entry.includes('[webview:uncaught]'));
        expect(line).toBeDefined();
        expect(line).toContain('uncaught boom');
    });

    it('restores buffered lines when the sidecar rejects the flush', async () => {
        install();
        global.AppApi.WriteAppLogs = vi.fn(async () => {
            throw new Error('sidecar not ready');
        });
        logger.info('retry', 'keep me');
        await flush();
        expect(global.AppApi.WriteAppLogs).toHaveBeenCalled();

        global.AppApi.WriteAppLogs = vi.fn(async (lines) => {
            writtenBatches.push(lines);
            return true;
        });
        await flush();
        const allLines = writtenBatches.flat();
        expect(allLines.some((line) => line.includes('[retry] keep me'))).toBe(true);
    });
});
