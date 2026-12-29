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
