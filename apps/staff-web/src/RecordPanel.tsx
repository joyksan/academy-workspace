import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface RecordTab {
  id: string;
  label: string;
  count?: number;
}

/**
 * Render an accessible WAI-ARIA tab strip for multi-section record detail panels.
 */
export function RecordTabs({
  label,
  tabs,
  active,
  onChange,
}: {
  label: string;
  tabs: RecordTab[];
  active: string;
  onChange: (id: string) => void;
}) {
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const target = tabs[nextIndex];
    onChange(target.id);
    requestAnimationFrame(() => buttonRefs.current[target.id]?.focus({ preventScroll: true }));
  }

  return (
    <div className="record-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              buttonRefs.current[tab.id] = el;
            }}
            type="button"
            role="tab"
            id={'record-tab-' + tab.id}
            aria-selected={selected}
            aria-controls={'record-tabpanel-' + tab.id}
            tabIndex={selected ? 0 : -1}
            className="record-tab"
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && <span className="record-tab-count">{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Render structured key-value properties above detail record sub-sections.
 */
export function RecordMetaGrid({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="record-meta-grid">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
