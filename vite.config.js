import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './', // 相对路径：放到任意静态目录 / 子路径都能用
  plugins: [
    vue(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon-192.png', 'icon-512.png'],
      manifest: {
        name: '顺风车参谋',
        short_name: '顺风车参谋',
        description: '顺风车接单决策辅助：算账、凑单、记账（不碰平台接口）',
        lang: 'zh-CN',
        theme_color: '#16a34a',
        background_color: '#f4f6f5',
        display: 'standalone',
        start_url: './',
        scope: './',
        // 安卓系统分享目标：平台 App 里「分享订单」→ 分享面板选「顺风车参谋」→ 地址带 ?text= 打开 →
        // 应用启动时由 importUrl.extractImportText 接住自动解析（iOS Safari 不支持，用快捷指令拼同样的 ?text= 链接）
        share_target: {
          action: './',
          method: 'GET',
          params: { title: 'title', text: 'text', url: 'url' },
        },
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg}'],
      },
    }),
  ],
});
