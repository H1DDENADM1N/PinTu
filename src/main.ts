import './styles.css';
import { createApp } from './app/app';
import { createDoc } from './core/types';
import { loadAuto } from './io/project';

async function boot(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) throw new Error('缺少 #app 挂载点');

  let doc = createDoc();
  try {
    const snap = await loadAuto();
    if (snap && snap.doc.items.length) doc = snap.doc;
  } catch {
    /* 没有历史草稿就用空文档 */
  }

  createApp(root, doc);
}

void boot();
