/** Expand every virtual chunk for a complete print/PDF output, then restore. */

import { prepareDocumentPrint } from './document';
import { showToast } from './shell';

let preparing = false;

export async function printDocument(): Promise<void> {
  const content = document.getElementById('markdown-content');
  if (!content || content.hidden || !content.textContent?.trim() || preparing) return;
  preparing = true;
  try {
    const session = await prepareDocumentPrint();
    if (!session) {
      showToast('文档超过 400 个分块，未展开打印；请使用编辑器的分段打印功能', 'error');
      return;
    }

    let restored = false;
    const restore = (): void => {
      if (restored) return;
      restored = true;
      window.removeEventListener('afterprint', restore);
      media.removeEventListener('change', handleMedia);
      session.restore();
    };
    const handleMedia = (): void => {
      if (!media.matches) restore();
    };
    const media = window.matchMedia('print');
    window.addEventListener('afterprint', restore);
    media.addEventListener('change', handleMedia);
    try {
      window.print();
    } catch (error) {
      restore();
      throw error;
    }
  } catch {
    showToast('无法准备打印内容', 'error');
  } finally {
    preparing = false;
  }
}
