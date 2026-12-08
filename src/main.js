import 'element-plus/dist/index.css' // Element Plus 基础样式
import 'element-plus/theme-chalk/dark/css-vars.css' // 深色模式变量（必须在 main.css 之前）
import './assets/main.css' // 设计令牌与全局样式，最后加载以覆盖上面的默认值

import { createApp } from 'vue'
import App from './App.vue'
import router from './router'

const app = createApp(App)

// Element Plus 不再 app.use 全量注册：组件由 unplugin-vue-components 按需解析，
// 语言包改由 App.vue 的 <el-config-provider :locale="zhCn"> 下发。
// 全量注册会把整个组件库塞进首屏，index-*.js 之前是 886 KB。
app.use(router)

app.mount('#app')
