import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { SheetColumnResize } from './SheetColumnResize';
import { measureSheetColumn } from './measureSheetColumn';

export const sheetWidth = { date: 104, code: 89, quantity: 78, money: 104, text: 160 } as const;

export interface DataSheetColumn {
  key: string;
  label: ReactNode;
  headerContent?: ReactNode;
  width?: number;
  kind?: 'check' | 'data';
  align?: 'start' | 'end';
  sticky?: 'check' | 'primary';
  className?: string;
  /** Responsive width for a non-resizable action column. Include its CSS fallback. */
  widthVariable?: string;
  minWidth?: number;
  resizable?: boolean;
  ariaSort?: 'ascending' | 'descending' | 'none';
}

function headerCellClass(col: DataSheetColumn): string {
  return [
    col.kind === 'check' ? 'sheet-check-col' : undefined,
    col.sticky === 'check' ? 'sheet-sticky-check' : undefined,
    col.sticky === 'primary' ? 'sheet-sticky-primary' : undefined,
    col.align === 'end' ? 'sheet-align-end' : undefined,
    col.className,
  ]
    .filter(Boolean)
    .join(' ');
}

export function SheetCheckboxCell({
  className,
  labelClassName,
  children,
}: {
  className?: string;
  labelClassName?: string;
  children: ReactNode;
}) {
  return (
    <td className={['sheet-check-col sheet-sticky-check', className].filter(Boolean).join(' ')}>
      <label className={['sheet-check-label', labelClassName].filter(Boolean).join(' ')}>{children}</label>
    </td>
  );
}

export function SheetFillerCell() {
  return <td className="sheet-filler" aria-hidden="true" />;
}

const widthKey = (i: number) => '--sheet-column-' + i;
const initialWidth = (col: DataSheetColumn) => col.width ?? sheetWidth.text;
const minimum = (col: DataSheetColumn) => Math.min(initialWidth(col), col.minWidth ?? 72);
const maximum = (col: DataSheetColumn) => Math.max(initialWidth(col), col.sticky === 'primary' ? 300 : 640);
const canResize = (col: DataSheetColumn) => col.kind !== 'check' && !col.widthVariable && col.resizable !== false && col.key !== 'action' && col.key !== 'actions' && typeof col.label === 'string';
const clampWidth = (col: DataSheetColumn, size: number | undefined) =>
  typeof size === 'number' && Number.isFinite(size)
    ? Math.min(maximum(col), Math.max(minimum(col), Math.round(size))) : initialWidth(col);

export function DataSheet({
  columns,
  scrollClassName,
  tableClassName,
  regionLabel,
  tableLabel,
  tableBusy,
  resizeColumns = true,
  pending,
  bodyState,
  afterTable,
  children,
}: {
  columns: DataSheetColumn[];
  scrollClassName?: string;
  tableClassName?: string;
  regionLabel?: string;
  tableLabel?: string;
  tableBusy?: boolean;
  resizeColumns?: boolean;
  pending?: boolean;
  bodyState?: ReactNode;
  afterTable?: ReactNode;
  children: ReactNode;
}) {
  const hasCheck = columns.some((col) => col.kind === 'check') ? 1 : 0;
  const name = resizeColumns ? tableLabel || regionLabel : undefined;
  const storageKey = name ? 'staff:sheet-widths:v1:' + name : '';
  const [widths, setWidths] = useState<{ key: string; values: Record<string, number> }>({ key: '', values: {} });
  const values = widths.key === storageKey ? widths.values : {};
  const table = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    if (!storageKey) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) setWidths({ key: storageKey, values: saved });
    } catch { /* Local preferences are optional. */ }
  }, [storageKey]);
  function updateWidth(col: DataSheetColumn, width: number) {
    const next = { ...values };
    if (width === initialWidth(col)) delete next[col.key];
    else next[col.key] = width;
    setWidths({ key: storageKey, values: next });
    try {
      if (Object.keys(next).length) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch { /* Still usable when browser storage is blocked. */ }
  }
  const sizing = columns.map((col, i) => {
    const active = !!name && canResize(col);
    const width = clampWidth(col, active ? values[col.key] : undefined);
    const value = col.widthVariable ? `var(${col.widthVariable}, ${width}px)` : `${width}px`;
    return { active, width, value, variable: widthKey(i) };
  });
  const style = {
    ...Object.fromEntries(sizing.map(({ variable, value }) => [variable, value])),
    '--sheet-fixed-width': `calc(0px ${columns.map((col, i) => col.kind === 'check' ? '' : ' + var(' + widthKey(i) + ')').join('')})`,
    '--sheet-has-check': String(hasCheck),
  } as CSSProperties;
  const showBodyState = !pending && !!bodyState;

  return (
    <div
      className={['sheet-scroll table-scroll', scrollClassName].filter(Boolean).join(' ')}
      data-body-state={showBodyState || undefined}
      role={regionLabel ? 'region' : undefined}
      aria-label={regionLabel}
      tabIndex={regionLabel ? 0 : undefined}
    >
      <table
        ref={table}
        className={['sheet-table', tableClassName].filter(Boolean).join(' ')}
        aria-label={tableLabel}
        aria-busy={tableBusy}
        style={style}
      >
        <colgroup>
          {columns.map((col, i) => (
            <col
              key={col.key}
              className={col.kind === 'check' ? 'sheet-col-check' : 'sheet-col-data'}
              style={col.kind === 'check' ? undefined : { width: `var(${widthKey(i)})` }}
            />
          ))}
          <col className="sheet-col-filler" />
        </colgroup>
        <thead>
          <tr>
            {columns.map((col, i) => (
              <th
                key={col.key}
                scope="col"
                className={headerCellClass(col) || undefined}
                aria-sort={col.ariaSort}
                aria-label={sizing[i].active ? col.label as string : undefined}
                data-resizable={sizing[i].active || undefined}
              >
                {col.headerContent ?? col.label}
                {sizing[i].active && <SheetColumnResize
                  label={col.label as string} width={sizing[i].width} min={minimum(col)} max={maximum(col)}
                  initial={initialWidth(col)} change={(width) => updateWidth(col, width)}
                  fit={() => {
                    if (!table.current || pending) return;
                    const measured = measureSheetColumn(table.current, i);
                    if (measured > 0) updateWidth(col, clampWidth(col, measured));
                  }}
                  preview={(width) => table.current?.style.setProperty(widthKey(i), width === null ? sizing[i].value : width + 'px')}
                />}
              </th>
            ))}
            <td className="sheet-filler" aria-hidden="true" />
          </tr>
        </thead>
        {pending ? (
          <tbody className="list-skeleton" aria-hidden="true">
            {[0, 1, 2].map((row) => (
              <tr key={row}>
                {columns.map((col) => (
                  <td key={col.key} className={headerCellClass(col) || undefined}>
                    {col.kind === 'check' ? null : <i className="skeleton-line" />}
                  </td>
                ))}
                <SheetFillerCell />
              </tr>
            ))}
          </tbody>
        ) : (
          <tbody>{children}</tbody>
        )}
      </table>
      {showBodyState && <div className="sheet-body-state">{bodyState}</div>}
      {afterTable}
    </div>
  );
}
