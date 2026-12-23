import { useEffect, useRef, type ReactNode } from 'react';

export function HomeDialog({ title, children, onDismiss, busy = false }: {
  title: string; children: ReactNode; onDismiss: () => void; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      dialog.close();
    };
  }, []);
  return (
    <dialog className="home-dialog" ref={ref} aria-labelledby="home-dialog-title"
      onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}
      onClick={event => { if (!busy && event.target === event.currentTarget) onDismiss(); }}>
      <div className="p-5 space-y-4">
        <h2 className="routine-title" id="home-dialog-title">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
