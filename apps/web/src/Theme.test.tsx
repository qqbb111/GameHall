import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, ThemeToggle } from './Theme';
import { readTheme, rememberTheme } from './client-preferences';

describe('GameHall theme', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('在同一页面切换外观并在重新挂载时恢复主题', () => {
    const view = render(<ThemeProvider><ThemeToggle showLabel /><input aria-label="当前草稿" /></ThemeProvider>);
    const input = screen.getByRole('textbox', { name: '当前草稿' });
    fireEvent.change(input, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '切换为经典主题' }));
    expect(document.documentElement.dataset.theme).toBe('classic');
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue('123456');

    view.unmount();
    render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
    expect(document.documentElement.dataset.theme).toBe('classic');
    fireEvent.click(screen.getByRole('button', { name: '切换为清新主题' }));
    expect(readTheme()).toBe('paper');
    expect(document.documentElement.dataset.theme).toBe('paper');
  });

  it('存储不可用时仍能在当前页面切换', () => {
    rememberTheme('classic');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked'); });
    render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
    expect(document.documentElement.dataset.theme).toBe('paper');
    fireEvent.click(screen.getByRole('button', { name: '切换为经典主题' }));
    expect(document.documentElement.dataset.theme).toBe('classic');
  });
});
