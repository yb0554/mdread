/** Print / export to PDF through the platform print dialog. */

export function printDocument(): void {
  const content = document.getElementById('markdown-content');
  if (!content || content.hidden || !content.textContent?.trim()) return;
  window.print();
}
