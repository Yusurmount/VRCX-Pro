import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';

const repoRoot = resolve(__dirname, '../../..');

/** Vite adds crossorigin= to module tags; WebView2/Tauri asset protocol can fail CORS on those. */
function stripCrossorigin() {
    return {
        name: 'strip-crossorigin',
        transformIndexHtml(html) {
            return html.replace(/\s+crossorigin(?==|\s|>)/g, '');
        }
    };
}

export default defineConfig({
    root: __dirname,
    // Relative base: Tauri serves assets from its custom protocol root.
    base: './',
    plugins: [vue(), tailwindcss(), stripCrossorigin()],
    resolve: {
        alias: {
            '@': resolve(repoRoot, 'src')
        }
    },
    build: {
        outDir: resolve(__dirname, 'dist'),
        emptyOutDir: true,
        target: 'es2022',
        // Simpler script graph; fewer preload links under tauri:// assets
        modulePreload: { polyfill: false }
    },
    server: {
        port: 5180,
        strictPort: true
    }
});
