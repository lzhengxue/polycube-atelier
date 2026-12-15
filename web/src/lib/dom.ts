/** DOM 小工具：把焦点交还给 3D 视口画布（键盘搭建时保证按键不会被按钮劫持）。 */
export function focusViewport(): void {
  if (typeof document === 'undefined') return;
  const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="viewport-canvas"]');
  if (!canvas) return;
  try {
    canvas.focus({ preventScroll: true });
  } catch {
    canvas.focus();
  }
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (target.closest('[role="slider"], [role="textbox"], [role="combobox"], [role="spinbutton"]')) return true;
  return false;
}

export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return !!target.closest(
    'button, a, summary, label, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="option"]',
  );
}
