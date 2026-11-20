import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // 支持直接在任意静态站点子目录中预览产物。
  base: './',
  // JSX 热更新与 Tailwind CSS 编译。
  plugins: [react(), tailwindcss()],
})
