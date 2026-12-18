import type { KeyboardEvent } from 'react';

// Mirror button activation on existing selectable cards, without stealing child actions.
export const keyboardButton = {
  role: 'button',
  tabIndex: 0,
  onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    if (!event.repeat) event.currentTarget.click();
  },
};
