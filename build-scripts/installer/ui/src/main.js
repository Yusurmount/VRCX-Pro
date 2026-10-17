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

createApp(App).use(i18n).mount('#app');
