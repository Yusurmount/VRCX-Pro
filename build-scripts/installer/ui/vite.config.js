import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';

const repoRoot = resolve(__dirname, '../../..');

export default defineConfig({
    root: __dirname,
    // Relative base: Tauri serves assets from its custom protocol root.
    base: './',
    plugins: [vue(), tailwindcss()],
    resolve: {
        alias: {
            '@': resolve(repoRoot, 'src')
        }
    },
    build: {
        outDir: resolve(__dirname, 'dist'),
        emptyOutDir: true,
        target: 'es2022'
    },
    server: {
        port: 5180,
        strictPort: true
    }
});
