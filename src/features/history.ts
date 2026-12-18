/** Back / forward navigation between documents. */

let entries: string[] = [];
let index = -1;
let navigate: ((path: string) => void) | null = null;

export function initHistory(listener: (path: string) => void): void {
  navigate = listener;
}

export function pushHistory(path: string): void {
  if (index >= 0 && entries[index] === path) return;
  entries = entries.slice(0, index + 1);
  entries.push(path);
  index = entries.length - 1;
}

export function canGoBack(): boolean {
  return index > 0;
}

export function canGoForward(): boolean {
  return index < entries.length - 1;
}

export function goBack(): void {
  if (!canGoBack()) return;
  index -= 1;
  navigate?.(entries[index]);
}

export function goForward(): void {
  if (!canGoForward()) return;
  index += 1;
  navigate?.(entries[index]);
}

export function resetHistory(): void {
  entries = [];
  index = -1;
  navigate = null;
}
