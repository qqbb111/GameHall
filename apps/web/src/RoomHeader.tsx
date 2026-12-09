import type { ReactNode } from 'react';

export function RoomHeader({ className, title, titleClass, actions, actionsClass }: {
  className: string; title: ReactNode; titleClass?: string; actions: ReactNode; actionsClass: string;
}) {
  return <header className={className}>
    {titleClass ? <div className={titleClass}>{title}</div> : title}
    <div className={actionsClass}>{actions}</div>
  </header>;
}
