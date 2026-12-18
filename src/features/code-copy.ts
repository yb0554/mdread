/** One copy button per code block. */

export function addCopyButtons(content: HTMLElement): void {
  content.querySelectorAll<HTMLElement>('pre').forEach((pre) => {
    if (pre.querySelector('.copy-btn')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-btn';
    button.textContent = '复制';
    button.title = '复制代码';
    button.setAttribute('aria-label', '复制代码块');
    button.addEventListener('click', async () => {
      const text = pre.querySelector('code')?.textContent ?? pre.textContent;
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = '已复制';
      } catch {
        button.textContent = '复制失败';
      }
      window.setTimeout(() => { button.textContent = '复制'; }, 1500);
    });
    pre.appendChild(button);
  });
}
