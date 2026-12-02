import { useId, useRef, useState } from 'react';
import { Ellipsis } from 'lucide-react';
import { StaffPopover } from './StaffPopover';
import { urlFor, type Navigate, type Route } from './navigation';
import styles from './RecordActionMenu.module.css';

export function RecordActionMenu({
  label,
  focusKey,
  actions,
  go,
}: {
  label: string;
  focusKey: string;
  actions: { label: string; route: Route }[];
  go: Navigate;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  function dismiss(restore: boolean) {
    setOpen(false);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }
  if (!actions.length) return null;
  return (
    <>
      <button
        type="button"
        ref={trigger}
        data-focus={focusKey}
        className="icon-button"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={17} aria-hidden />
      </button>
      {open && (
        <StaffPopover id={id} label={label} anchor={trigger} dismiss={dismiss} className={styles.menu}>
          {actions.map(({ label: name, route }, index) => (
            <a
              key={name}
              href={urlFor(route)}
              data-initial={index === 0 ? '' : undefined}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                dismiss(false);
                go(route, { from: focusKey, target: 'work-detail' });
              }}
            >
              {name}
            </a>
          ))}
        </StaffPopover>
      )}
    </>
  );
}
