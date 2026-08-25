import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: './', // 相对路径：build 产物可以直接拷到任意静态目录甚至 file:// 打开
  server: { port: 5173, open: true },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
    // 两个平台，两个入口，一份 dist：
    //   index.html    → 工小策（银行营销风控双擎智能体平台）
    //   platform.html → 工小数（行内数据湖与用数平台）
    // 产物平级摆放，所以两边互相跳转用的都是相对路径。
    rollupOptions: {
      input: {
        main: here('./index.html'),
        platform: here('./platform.html'),
      },
      output: {
        // 两个入口共享 React / antd，不显式分出来的话公共块会随机挑一个
        // 源文件的名字当块名（上次挑中的是 ModelConfig），产物目录看不出所以然。
        manualChunks: (id) => (id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
});
