import { Moon, Sun } from 'lucide-react';
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { readTheme, rememberTheme, type Theme } from './client-preferences';

const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(readTheme);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => { delete document.documentElement.dataset.theme; };
  }, [theme]);

  function toggle() {
    const next = theme === 'paper' ? 'classic' : 'paper';
    setTheme(next);
    rememberTheme(next);
  }

  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function ThemeToggle({ showLabel = false, menu = false }: { showLabel?: boolean; menu?: boolean }) {
  const appearance = useContext(ThemeContext);
  if (!appearance) return null;
  const classic = appearance.theme === 'classic';
  const label = classic ? '切换为清新主题' : '切换为经典主题';

  return <button type="button" className={`ui-button is-quiet theme-toggle ${showLabel || menu ? 'has-label' : ''}`} onClick={appearance.toggle} aria-label={label} title={label}>
    {classic ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    {menu ? <><span>切换主题</span><small>{classic ? '经典' : '清新'}</small></> : showLabel && <span>{classic ? '经典主题' : '清新主题'}</span>}
  </button>;
}
