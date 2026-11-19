import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SokobanPracticePage } from './SokobanPracticePage';

it('两个静态标题可供读屏定位，选关后仍可聚焦关卡按钮', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/styles.css', 'utf8') + readFileSync('src/sokoban-practice.css', 'utf8');
  document.head.append(style);
  try {
    render(createElement(SokobanPracticePage, { recoveredRoom: false, onExit() {} }));
    const title = screen.getByRole('heading', { level: 1 });
    title.focus();
    expect(title).toHaveFocus();
    expect(getComputedStyle(title).userSelect).toBe('none');
    expect(getComputedStyle(title).outlineStyle).toBe('none');
    fireEvent.click(screen.getByRole('button', { name: /第 2 关/ }));
    const level = screen.getByRole('heading', { name: '绕到背后' });
    expect(level).toHaveFocus();
    expect(getComputedStyle(level).userSelect).toBe('none');
    expect(getComputedStyle(level).outlineStyle).toBe('none');
    const button = screen.getByRole('button', { name: /第 2 关/ });
    button.focus();
    expect(button).toHaveFocus();
  } finally {
    style.remove();
  }
});
