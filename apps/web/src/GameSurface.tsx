import { useId, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { X, type LucideIcon } from 'lucide-react';
import './game-surface.css';

export function GameAction({ icon: Icon, className = '', children, ...props }: ComponentProps<'button'> & { icon?: LucideIcon }) {
  return <button type="button" className={`game-action ${className}`} {...props}>
    {Icon && <Icon size={18} strokeWidth={1.9} aria-hidden="true" />}{children}
  </button>;
}

export function GameSheet({ title, onClose, children, className = '', initialFocus, footer }: {
  title: string; onClose: () => void; children: ReactNode; className?: string;
  initialFocus?: string; footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const origin = document.activeElement;
    dialog.showModal();
    if (initialFocus) dialog.querySelector<HTMLElement>(initialFocus)?.focus();
    return () => {
      dialog.close();
      if (origin instanceof HTMLElement && origin.isConnected && !origin.matches(':disabled')) {
        origin.focus({ preventScroll: true });
      }
    };
  }, [initialFocus]);

  return <dialog ref={ref} className={`game-panel ${className}`} aria-labelledby={titleId}
    onKeyDown={event => {
      // Native modality blocks the page, but a browser may still transfer Tab to its toolbar.
      if (event.key !== 'Tab' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      const dialog = event.currentTarget;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]'))
        .filter(node => node.tabIndex >= 0 && !node.matches(':disabled, input[type="radio"]:not(:checked)')
          && !node.closest('[hidden], [inert]') && node.checkVisibility?.() !== false);
      const first = items[0], last = items.at(-1);
      if (!first || !last) { event.preventDefault(); return; }
      if (document.activeElement === dialog || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <div className="game-cap">
      <h2 id={titleId}>{title}</h2>
      <GameAction icon={X} aria-label="关闭" onClick={onClose} />
    </div>
    <div className="game-body">{children}</div>
    {footer && <div className="game-foot">{footer}</div>}
  </dialog>;
}
