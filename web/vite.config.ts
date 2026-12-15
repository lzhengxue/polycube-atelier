import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const sharedPresetsPath = path.resolve(rootDir, '../shared/presets.json');
/** 开发代理目标：默认后端 5273；可用 POLYCUBE_DEV_API 指向其他端口，避免多人并行时抢占 5273。 */
const devApiTarget = process.env.POLYCUBE_DEV_API || 'http://127.0.0.1:5273';

/**
 * 预设库来源统一为 shared/presets.json（运行期由 Node 服务返回 /presets.json）：
 *  - dev：Vite 中间件直接返回 shared/presets.json（无需先启动后端即可开发/演示）；
 *  - build：把 shared/presets.json 复制进 dist 作为 /presets.json 兜底（vite preview 也可用）。
 * 前端永远动态 fetch('/presets.json')，不硬编码条目数量或内容。
 */
function presetsPlugin(): Plugin {
  return {
    name: 'polycube-presets',
    configureServer(server) {
      server.middlewares.use('/presets.json', (_req, res) => {
        try {
          const body = fs.readFileSync(sharedPresetsPath);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(body);
        } catch {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'shared/presets.json 不存在' }));
        }
      });
    },
    generateBundle() {
      try {
        const source = fs.readFileSync(sharedPresetsPath, 'utf8');
        this.emitFile({ type: 'asset', fileName: 'presets.json', source });
      } catch {
        this.warn('未找到 shared/presets.json，dist 中将不包含 presets.json 兜底（生产环境仍由 Node 服务提供）');
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), presetsPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: devApiTarget,
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1400,
  },
});
