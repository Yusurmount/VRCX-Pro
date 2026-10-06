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

/** Extracts the most meaningful visible label of an element. */
export function describeLabel(element) {
    if (!(element instanceof Element)) return '';
    const candidates = [
        element.getAttribute('aria-label'),
        element.getAttribute('title'),
        element.getAttribute('placeholder'),
        element.textContent
    ];
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        const trimmed = candidate.replace(/\s+/g, ' ').trim();
        if (trimmed) return trimmed.slice(0, MAX_TEXT_LENGTH);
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

/** One-line description of a clicked element. */
export function describeElement(element) {
    if (!(element instanceof Element)) return `${element}`;
    const label = describeLabel(element);
    const path = describePath(element);
    const kind = element.getAttribute('role') || element.tagName.toLowerCase();
    const labelPart = label ? ` "${label}"` : '';
    const pathPart = path ? ` [${path}]` : '';
    return `<${kind}>${labelPart}${pathPart}`;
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

function describeDialog(dialog) {
    const title = dialog.querySelector?.('[data-slot="dialog-title"]');
    const description = dialog.querySelector?.('[data-slot="dialog-description"]');
    const clean = (text) => (text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH);
    const parts = [];
    const titleText = clean(title?.textContent);
    if (titleText) parts.push(`"${titleText}"`);
    const descriptionText = clean(description?.textContent);
    if (descriptionText) parts.push(descriptionText);
    return parts.join(' — ') || describePath(dialog);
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
                logger.info('webview:ui', `click ${describeElement(target)}`);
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
                logger.info('webview:ui', `dialog opened: ${describeDialog(dialog)}`);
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
                logger.info('webview:ui', `navigate ${from.fullPath || '(start)'} -> ${to.fullPath}`);
            } catch {
                // ignore
            }
        });
    }
}
