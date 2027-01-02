import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// base './' é obrigatório: build estático puro para GitHub Pages sem rewrites.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
});