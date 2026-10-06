import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    componentHint,
    describeLabel,
    describePath,
    findDialogInAddedNodes,
    formatActionAttrs as trackerExports_formatActionAttrs,
    resolveClickTarget
} from '../uiTracker';

describe('resolveClickTarget', () => {
    it('walks up to the actionable ancestor for the label', () => {
        const button = document.createElement('button');
        button.textContent = 'Save';
        const icon = document.createElement('i');
        icon.className = 'ri-save-line';
        button.appendChild(icon);
        document.body.appendChild(button);
        expect(resolveClickTarget(icon)).toMatchObject({ kind: 'button', label: 'Save' });
    });

    it('falls back to the icon class when nothing has text', () => {
        const button = document.createElement('button');
        const icon = document.createElement('i');
        icon.className = 'ri-settings-line';
        button.appendChild(icon);
        document.body.appendChild(button);
        const result = resolveClickTarget(icon);
        expect(result.label).toBe('ri-settings-line');
        expect(result.kind).toBe('button');
    });

    it('returns empty fields for non-elements', () => {
        expect(resolveClickTarget(null)).toEqual({ kind: '', label: '', path: '', component: '' });
    });

    it('falls back to the clicked node when the ancestor is a big container', () => {
        const actionable = document.createElement('div');
        actionable.setAttribute('data-slot', 'badge');
        actionable.textContent = 'x '.repeat(60); // huge subtree, no label
        const target = document.createElement('span');
        target.textContent = 'leaf label';
        actionable.appendChild(target);
        document.body.appendChild(actionable);
        const result = resolveClickTarget(target);
        expect(result.label).toBe('leaf label');
        expect(result.kind).toBe('div');
    });

    it('includes the nearest Vue component name', () => {
        const button = document.createElement('button');
        button.textContent = 'Save';
        Object.defineProperty(button, '__vueParentComponent', {
            value: { type: { __name: 'ToolItem' } },
            configurable: true
        });
        document.body.appendChild(button);
        expect(componentHint(button)).toBe('ToolItem');
        expect(resolveClickTarget(button).component).toBe('ToolItem');
    });

    it('componentHint is empty outside Vue trees', () => {
        const el = document.createElement('div');
        document.body.appendChild(el);
        expect(componentHint(el)).toBe('');
    });

    it('skips reka-ui internal component names', () => {
        const el = document.createElement('div');
        const wrapper = document.createElement('div');
        wrapper.appendChild(el);
        Object.defineProperty(el, '__vueParentComponent', {
            value: { type: { __name: 'PrimitiveSlot' } },
            configurable: true
        });
        Object.defineProperty(wrapper, '__vueParentComponent', {
            value: { type: { __name: 'ToolItem' } },
            configurable: true
        });
        document.body.appendChild(wrapper);
        expect(componentHint(el)).toBe('ToolItem');
    });
});

describe('describeLabel', () => {
    it('prefers aria-label over raw text', () => {
        const el = document.createElement('button');
        el.setAttribute('aria-label', 'Close dialog');
        el.textContent = '×';
        expect(describeLabel(el)).toBe('Close dialog');
    });

    it('falls back to collapsed text content', () => {
        const el = document.createElement('button');
        el.textContent = '  Save\n  changes  ';
        expect(describeLabel(el)).toBe('Save changes');
    });

    it('returns empty for non-elements', () => {
        expect(describeLabel(null)).toBe('');
        expect(describeLabel('x')).toBe('');
    });

    it('rejects a huge subtree text (big container, not a label)', () => {
        const container = document.createElement('div');
        container.textContent = 'a '.repeat(50);
        expect(describeLabel(container)).toBe('');
    });

    it('ignores non-content elements like style', () => {
        const style = document.createElement('style');
        style.textContent = '.a { color: red }';
        expect(describeLabel(style)).toBe('');
    });

    it('prefers own text over subtree text', () => {
        const outer = document.createElement('div');
        outer.appendChild(document.createTextNode('outer text'));
        const child = document.createElement('span');
        child.textContent = 'child text';
        outer.appendChild(child);
        expect(describeLabel(outer)).toBe('outer text');
        expect(describeLabel(child)).toBe('child text');
    });

    it('returns empty for form controls without attributes', () => {
        expect(describeLabel(document.createElement('input'))).toBe('');
    });
});

describe('describePath', () => {
    it('stops at an ancestor id', () => {
        const root = document.createElement('div');
        root.id = 'root';
        const middle = document.createElement('nav');
        middle.className = 'a b c';
        const child = document.createElement('button');
        middle.appendChild(child);
        root.appendChild(middle);
        document.body.appendChild(root);
        expect(describePath(child)).toBe('button < nav.a.b < div#root');
    });

    it('returns empty for non-elements', () => {
        expect(describePath(undefined)).toBe('');
    });
});

describe('formatActionAttrs', () => {
    it('serializes truthy attrs as key="value" pairs', () => {
        expect(trackerExports_formatActionAttrs({ kind: 'button', label: 'Refresh', path: '' })).toBe(
            'kind="button" label="Refresh"'
        );
    });

    it('replaces quotes inside values so the pair format never breaks', () => {
        expect(trackerExports_formatActionAttrs({ title: 'Say "hi"' })).toBe('title="Say \'hi\'"');
    });
});

describe('findDialogInAddedNodes', () => {
    it('finds a directly added dialog', () => {
        const dialog = document.createElement('div');
        dialog.setAttribute('data-slot', 'dialog-content');
        dialog.innerHTML = '<h2 data-slot="dialog-title">Settings</h2>';
        const mutation = { addedNodes: [dialog] };
        expect(findDialogInAddedNodes([mutation])).toBe(dialog);
    });

    it('finds a dialog nested inside an added subtree', () => {
        const wrapper = document.createElement('div');
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        wrapper.appendChild(dialog);
        expect(findDialogInAddedNodes([{ addedNodes: [wrapper] }])).toBe(dialog);
    });

    it('returns null when nothing dialog-like was added', () => {
        const text = document.createTextNode('hi');
        expect(findDialogInAddedNodes([{ addedNodes: [text] }])).toBeNull();
        expect(findDialogInAddedNodes([{ addedNodes: [] }])).toBeNull();
    });
});

describe('installUiTracker', () => {
    let writtenBatches;
    let tracker;
    let loggerModule;

    beforeEach(async () => {
        // installUiTracker and logger keep module-level state (installed
        // guards, buffers); give every test a fresh copy of both modules.
        vi.resetModules();
        tracker = await import('../uiTracker');
        loggerModule = await import('../logger');
        writtenBatches = [];
        loggerModule.install();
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
        document.body.innerHTML = '';
    });

    async function logLines() {
        await loggerModule.flush();
        return writtenBatches.flat();
    }

    it('logs document clicks with a target description', async () => {
        tracker.installUiTracker();
        const button = document.createElement('button');
        button.textContent = 'Refresh';
        document.body.appendChild(button);
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        const lines = await logLines();
        const line = lines.find((entry) => entry.includes('[webview:ui] click'));
        expect(line).toContain('kind="button"');
        expect(line).toContain('label="Refresh"');
    });

    it('logs route changes through router.afterEach', async () => {
        const hooks = [];
        const fakeRouter = {
            afterEach: vi.fn((hook) => hooks.push(hook))
        };
        tracker.installUiTracker(fakeRouter);
        expect(hooks).toHaveLength(1);
        hooks[0]({ fullPath: '/tools/logs' }, { fullPath: '/feed' });

        const lines = await logLines();
        expect(
            lines.some((entry) => entry.includes('[webview:ui] navigate from="/feed" to="/tools/logs"'))
        ).toBe(true);
    });

    it('skips logging when route is unchanged', async () => {
        const hooks = [];
        tracker.installUiTracker({ afterEach: (hook) => hooks.push(hook) });
        hooks[0]({ fullPath: '/feed' }, { fullPath: '/feed' });

        const lines = await logLines();
        expect(lines.some((entry) => entry.includes('navigate'))).toBe(false);
    });

    it('logs dialog openings detected by the mutation observer', async () => {
        tracker.installUiTracker();
        const dialog = document.createElement('div');
        dialog.setAttribute('data-slot', 'dialog-content');
        dialog.innerHTML =
            '<h2 data-slot="dialog-title">Delete friend</h2><p data-slot="dialog-description">This cannot be undone.</p>';
        document.body.appendChild(dialog);

        // jsdom runs MutationObserver callbacks as microtasks; flush them.
        await new Promise((resolve) => setTimeout(resolve, 0));
        const lines = await logLines();
        const line = lines.find((entry) => entry.includes('[webview:ui] dialog-opened'));
        expect(line).toContain('title="Delete friend"');
        expect(line).toContain('description="This cannot be undone."');
    });

    it('logs each dialog element only once', async () => {
        tracker.installUiTracker();
        const dialog = document.createElement('div');
        dialog.setAttribute('data-slot', 'dialog-content');
        dialog.innerHTML = '<h2 data-slot="dialog-title">Twice?</h2>';
        document.body.appendChild(dialog);
        document.body.appendChild(dialog); // re-added by a second mutation

        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
        const lines = await logLines();
        const dialogLines = lines.filter((entry) => entry.includes('dialog-opened title="Twice?"'));
        expect(dialogLines).toHaveLength(1);
    });
});
