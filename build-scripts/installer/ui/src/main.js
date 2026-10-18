import { createApp } from 'vue';
import { createI18n } from 'vue-i18n';

// Real app design system + component library styles (not a re-implementation).
import '@/styles/globals.css';
import './styles/shell.css';

import App from './App.vue';
import { messages } from './i18n.js';

document.documentElement.classList.add('dark');
document.documentElement.lang = 'zh-CN';

const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en',
    messages
});

// Surface boot errors on-screen so a black window is never silent.
function showBootError(message) {
    const el = document.getElementById('app');
    if (!el) return;
    el.innerHTML =
        '<pre style="color:#f66;padding:16px;white-space:pre-wrap;font:12px monospace">' +
        String(message).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]) +
        '</pre>';
}

window.addEventListener('error', (e) => showBootError(e.message + '\n' + e.filename));
window.addEventListener('unhandledrejection', (e) =>
    showBootError(String(e.reason && e.reason.stack ? e.reason.stack : e.reason))
);

try {
    createApp(App).use(i18n).mount('#app');
} catch (err) {
    showBootError(err && err.stack ? err.stack : err);
}
