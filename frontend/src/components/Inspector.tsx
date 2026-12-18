import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function Inspector({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const panel = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = panel.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={panel} className="arch-drawer-panel" aria-label="Architecture details"
    onCancel={onClose} onClick={event => {
      if (event.target !== panel.current) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right) onClose();
    }}>
    {children}
  </dialog>;
}
