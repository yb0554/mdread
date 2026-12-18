/** Tiny DOM helpers so feature modules stay declarative. */

interface ElementOptions {
  className?: string;
  text?: string;
  title?: string;
  attrs?: Record<string, string>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElementOptions = {},
  children: (Node | null | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.title) node.title = options.title;
  for (const [name, value] of Object.entries(options.attrs ?? {})) {
    node.setAttribute(name, value);
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

interface ButtonOptions extends ElementOptions {
  label?: string;
  disabled?: boolean;
  onClick?: (event: MouseEvent) => void;
}

export function button(options: ButtonOptions, children: Node[] = []): HTMLButtonElement {
  const node = el('button', options, children);
  node.type = 'button';
  if (options.label) node.setAttribute('aria-label', options.label);
  if (options.disabled) node.disabled = true;
  if (options.onClick) node.addEventListener('click', options.onClick);
  return node;
}

export function iconButton(
  iconNode: SVGElement,
  label: string,
  onClick: (event: MouseEvent) => void,
  extraClass = '',
): HTMLButtonElement {
  return button(
    {
      className: `icon-btn ${extraClass}`.trim(),
      title: label,
      label,
      onClick,
    },
    [iconNode],
  );
}

export function clear(node: Element): void {
  node.replaceChildren();
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
}
