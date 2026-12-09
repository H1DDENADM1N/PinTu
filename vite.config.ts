import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * mode === 'single' 时产出单文件 pintu.html（内联全部 JS/CSS，无外部请求）。
 */
export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  const plugins: Plugin[] = [];
  if (single) plugins.push(viteSingleFile({ removeViteModuleLoader: true }) as Plugin);

  return {
    base: './',
    plugins,
    server: {
      // 只监听 IPv4 回环：Node 对 'localhost' 会解析成 ::1，只绑到 IPv6 时
      // 浏览器访问 127.0.0.1:端口 会直接 ECONNREFUSED（表现为“打不开网页”）
      host: '127.0.0.1',
      port: 5178,
      strictPort: false,
      // 编辑器的原子写入会临时生成 *.tmpdir 目录，Windows 上会让 watcher 抛 EBUSY
      watch: {
        ignored: ['**/.*.tmpdir/**', '**/*.tmpdir/**'],
      },
    },
    build: {
      outDir: single ? 'dist-single' : 'dist',
      emptyOutDir: true,
      target: 'es2022',
      assetsInlineLimit: single ? 100_000_000 : 4096,
      cssCodeSplit: !single,
      sourcemap: false,
      chunkSizeWarningLimit: 4096,
      rollupOptions: single ? { output: { manualChunks: undefined } } : {},
    },
  };
});
