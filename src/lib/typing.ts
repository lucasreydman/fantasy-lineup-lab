const TEXT = /^(text|search|email|number|tel|url|password)$/

/** Something the keyboard comes up for. */
export const isTextBox = (el: Element | null) => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT.test(el.type))

/** Marks the page while a phone's keyboard is up, so the tab bar can step aside. */
export function watchTyping() {
  const touch = window.matchMedia('(pointer: coarse)')
  const mark = () => document.documentElement.classList.toggle('typing', touch.matches && isTextBox(document.activeElement))
  document.addEventListener('focusin', mark)
  // Moving from one box to another blurs the first.
  document.addEventListener('focusout', () => setTimeout(mark, 60))
}
