import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import type { PluginOption } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Tailwind's Vite adapter may resolve a nested Vite Plugin type in this
// secondary app. Normalize it at the config boundary to the root Vite type.
const plugins = [react(), tailwindcss()] as unknown as PluginOption[];

export default defineConfig({
  plugins,
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: { outDir: 'dist' },
});
