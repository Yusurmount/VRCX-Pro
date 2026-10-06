/**
 * UI interaction tracker: records what the user does in the webview into the
 * session log — every click (with a human-readable target description),
 * every dialog that opens, and every route change. Entries use the
 * `webview:ui` source tag so the log viewer can filter them.
 *
 * Privacy: input values are never logged — only the element kind, its label
 * (text / aria-label / title / placeholder) and a compact DOM path.
 */

import { logger } from './logger.js';

const MAX_TEXT_LENGTH = 80;
const MAX_PATH_DEPTH = 4;
// A subtree text longer than this means the element is a big container
// (whole toolbar / page body) rather than a named control — recording it
// produces run-on garbage like "等级: 全部 来源: … 刷新147 条…".
const MAX_SUBTREE_LABEL_LENGTH = 60;
const NON_CONTENT_TAGS = /^(script|style|noscript|template)$/i;
// reka-ui internals that appear on every host element and carry no meaning.
const NOISE_COMPONENTS = new Set([
    'Primitive',
    'PrimitiveSlot',
    'Slot',
    'Presence',
    'VisuallyHidden',
    'SlotClone'
]);

function collapseWhitespace(text) {
    return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
}

/** Text of the element's own text nodes, excluding descendants. */
function ownText(element) {
    return [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join(' ');
}

/**
 * Extracts the most meaningful visible label of an element: deliberate
 * attributes first, then the element's own text, then its subtree text —
 * but only while the subtree is small enough to be a real label and the
 * element can even contain text.
 */
export function describeLabel(element) {
    if (!(element instanceof Element)) return '';
    if (NON_CONTENT_TAGS.test(element.tagName)) return '';
    const attrCandidates = [
        element.getAttribute('aria-label'),
        element.getAttribute('title'),
        element.getAttribute('placeholder')
    ];
    for (const candidate of attrCandidates) {
        const trimmed = collapseWhitespace(candidate);
        if (trimmed) return trimmed.slice(0, MAX_TEXT_LENGTH);
    }
    if (/^(input|select|textarea)$/i.test(element.tagName)) return '';
    // Any text source longer than the cap means "clicked somewhere inside a
    // big container" — not a meaningful label, so record nothing.
    const own = collapseWhitespace(ownText(element));
    if (own && own.length <= MAX_SUBTREE_LABEL_LENGTH) {
        return own;
    }
    const subtree = collapseWhitespace(element.textContent);
    if (subtree && subtree.length <= MAX_SUBTREE_LABEL_LENGTH) {
        return subtree;
    }
    return '';
}

/** Compact DOM path (element + a few ancestors) to locate the node later. */
export function describePath(element) {
    if (!(element instanceof Element)) return '';
    const parts = [];
    let node = element;
    for (let depth = 0; node && node.nodeType === Node.ELEMENT_NODE && depth < MAX_PATH_DEPTH; depth++) {
        let part = node.tagName.toLowerCase();
        if (node.id) {
            part += `#${node.id}`;
            parts.push(part);
            break;
        }
        const classes = (typeof node.className === 'string' ? node.className : '')
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2);
        if (classes.length) part += `.${classes.join('.')}`;
        parts.push(part);
        node = node.parentElement;
    }
    return parts.join(' < ');
}

/**
 * Finds a dialog element among mutation-added nodes. reka-ui dialogs render
 * `[role="dialog"]` content with a `[data-slot="dialog-title"]` heading.
 */
export function findDialogInAddedNodes(addedNodes) {
    for (const { addedNodes: nodes } of addedNodes) {
        for (const node of nodes) {
            if (!(node instanceof Element)) continue;
            const dialog =
                node.closest?.('[data-slot="dialog-content"],[role="dialog"]') ||
                node.querySelector?.('[data-slot="dialog-content"],[role="dialog"]');
            if (dialog) return dialog;
        }
    }
    return null;
}

const ACTIONABLE_SELECTOR =
    'button,a,input,select,textarea,label,[role="button"],[role="menuitem"],' +
    '[role="menuitemcheckbox"],[role="menuitemradio"],[role="tab"],[role="option"],' +
    '[role="switch"],[role="checkbox"],[role="radio"],[data-slot]';
const ICON_CLASS_PATTERN = /\b(?:ri|lu)-[a-z0-9-]+\b/i;

/**
 * Resolves the label of a clicked element. Icon-only buttons have no text,
 * so the lookup walks up to the actionable ancestor and, as a last resort,
 * uses the icon class name (e.g. `ri-settings-line`) as a readable hint.
 * `component` is the nearest Vue component name (dev builds only — Vue
 * attaches `__vueParentComponent` to host elements outside production).
 */
export function resolveClickTarget(target) {
    const actionable =
        target instanceof Element ? target.closest(ACTIONABLE_SELECTOR) || target : target;
    // A big container between the target and the real control can swallow the
    // label; the clicked node itself is tried as a better source first.
    const label =
        describeLabel(actionable) ||
        describeLabel(target) ||
        iconHint(target) ||
        iconHint(actionable);
    const kind = actionable instanceof Element ? actionable.getAttribute('role') || actionable.tagName.toLowerCase() : '';
    const component = componentHint(target);
    return { kind, label, component, path: describePath(target) };
}

function iconHint(element) {
    if (!(element instanceof Element)) return '';
    const icon = [element, ...element.querySelectorAll('i,span,svg')].find((node) =>
        ICON_CLASS_PATTERN.test(typeof node.className === 'string' ? node.className : '')
    );
    if (!icon) return '';
    const match = ICON_CLASS_PATTERN.exec(icon.className);
    return match ? match[0] : '';
}

/** Nearest meaningful Vue SFC name up the DOM (e.g. `ToolItem`). */
export function componentHint(element) {
    let node = element;
    for (let depth = 0; node && depth < 15; depth++, node = node.parentElement) {
        let instance;
        try {
            instance = node.__vueParentComponent;
        } catch {
            return '';
        }
        const name = instance?.type?.__name || instance?.type?.name;
        if (typeof name === 'string' && name && !NOISE_COMPONENTS.has(name)) {
            return name;
        }
    }
    return '';
}

/**
 * Serializes action attributes as `key="value"` pairs — the message stays
 * one single line and human-readable, while `parseUiAction()` in logParse
 * can turn it back into structured fields for the viewer's action timeline.
 * Quotes inside values are replaced so the pair format never breaks.
 */
export function formatActionAttrs(attrs) {
    return Object.entries(attrs)
        .filter(([, value]) => value)
        .map(([key, value]) => `${key}="${String(value).replace(/"/g, "'")}"`)
        .join(' ');
}

function logAction(action, attrs) {
    logger.info('webview:ui', `${action} ${formatActionAttrs(attrs)}`);
}

/**
 * Installs click capture, dialog tracking and (optionally) route-change
 * logging. Clicks are captured on the document so nothing can stop them from
 * being seen (stopPropagation in app code only affects bubble handlers).
 */
export function installUiTracker(router) {
    document.addEventListener(
        'click',
        (event) => {
            try {
                const target = event.target instanceof Element ? event.target : null;
                if (!target) return;
                const { kind, label, component, path } = resolveClickTarget(target);
                logAction('click', { kind, label, component, path });
            } catch {
                // tracking must never break the click itself
            }
        },
        { capture: true }
    );

    try {
        // A node can be reported by several mutation records; log each
        // dialog element once.
        const reported = new WeakSet();
        const observer = new MutationObserver((mutations) => {
            try {
                const dialog = findDialogInAddedNodes(mutations);
                if (!dialog || reported.has(dialog)) return;
                reported.add(dialog);
                const clean = (text) => (text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH);
                const title = dialog.querySelector?.('[data-slot="dialog-title"]');
                const description = dialog.querySelector?.('[data-slot="dialog-description"]');
                logAction('dialog-opened', {
                    title: clean(title?.textContent),
                    description: clean(description?.textContent),
                    // Untitled dialogs (confirm boxes etc.) still carry text;
                    // a content snippet keeps the row meaningful.
                    content: clean(dialog.textContent)
                });
            } catch {
                // ignore
            }
        });
        if (document.body) {
            observer.observe(document.body, { childList: true, subtree: true });
        }
    } catch {
        // MutationObserver unavailable — clicks and routes still log
    }

    if (router) {
        router.afterEach((to, from) => {
            try {
                if (from.fullPath === to.fullPath) return;
                logAction('navigate', {
                    from: from.fullPath || '(start)',
                    to: to.fullPath,
                    from_name: from.name ? String(from.name) : '',
                    to_name: to.name ? String(to.name) : ''
                });
            } catch {
                // ignore
            }
        });
    }
}
