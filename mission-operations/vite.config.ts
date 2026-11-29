import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    fs: { allow: ['..'] },
    proxy: {
      '/api': 'http://127.0.0.1:5196',
      '/mcp': 'http://127.0.0.1:5196',
      '/globe-assets': 'http://127.0.0.1:5196',
    },
  },
});
