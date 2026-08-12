import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './', // 相对路径：build 产物可以直接拷到任意静态目录甚至 file:// 打开
  server: { port: 5173, open: true },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
  },
});
