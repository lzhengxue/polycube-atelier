import { createRoot } from 'react-dom/client';
import App from './App';
import { workspaceStore } from './state/workspace';
import './styles/index.css';

declare global {
  interface Window {
    /** 调试句柄：可在控制台检查/驱动共享工作区（README/INTEGRATION 有说明；不参与业务逻辑）。 */
    __polycube?: { store: typeof workspaceStore; scene?: unknown };
  }
}

window.__polycube = { store: workspaceStore };

const container = document.getElementById('root');
if (!container) {
  throw new Error('未找到 #root 挂载点');
}

// 说明：不启用 StrictMode —— three.js WebGL 上下文在开发态双挂载会带来无意义的重建开销；
// 生产构建行为一致。场景生命周期（dispose）已在 Viewport 的 effect cleanup 中完整处理。
createRoot(container).render(<App />);
