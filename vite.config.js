import { fileURLToPath, URL } from 'node:url'

import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.VITE_PROXY_TARGET || 'http://127.0.0.1:8100'
  return {
    plugins: [
      vue(),
      vueDevTools(),
      // Element Plus 组件按需引入：模板里的 <el-xxx> 自动解析，不再全量注册。
      // importStyle: false —— 样式仍由 main.js 的整份 CSS 提供，
      // 目的是保住「EP 默认值 → 深色变量 → main.css」这个覆盖顺序（按需注入会打乱它）。
      // dts: false —— 不在仓库里生成 components.d.ts。
      Components({
        resolvers: [ElementPlusResolver({ importStyle: false })],
        directives: true,
        dts: false,
      }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    // 与旧项目一致：后端接口、健康检查和 WebSocket 都通过开发代理转发，前端只发同源请求。
    server: {
      // 允许用局域网地址（如 192.168.136.1:5173）访问开发服务器。
      host: true,
      port: 5173,
      proxy: {
        '/api': { target, changeOrigin: true },
        '/healthz': { target, changeOrigin: true },
        '/readyz': { target, changeOrigin: true },
        '/version': { target, changeOrigin: true },
        '/ws': { target, changeOrigin: true, ws: true },
      },
    },
  }
})
