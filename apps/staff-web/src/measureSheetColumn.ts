// Measure actual rendered cell presentation (text, icons, badges), not hidden records.
// Keep clones outside React and inert; never open popovers or inspect more data.
export function measureSheetColumn(table: HTMLTableElement, index: number): number {
  const header = table.tHead?.rows[0]?.cells[index];
  if (!header) return 0;
  const probe = document.createElement('table');
  probe.className = table.className;
  probe.setAttribute('aria-hidden', 'true');
  probe.inert = true;
  probe.style.cssText = 'position:fixed;inset:0 auto auto -10000px;visibility:hidden;pointer-events:none;width:max-content;min-width:0;max-width:none;table-layout:auto;';
  const rowIn = (section: HTMLTableSectionElement, cell: HTMLTableCellElement) => {
    const row = section.insertRow();
    const copy = cell.cloneNode(true) as HTMLTableCellElement;
    copy.querySelectorAll('[data-sheet-width-control], [data-staff-popover], dialog').forEach((item) => item.remove());
    copy.querySelectorAll('[id]').forEach((item) => item.removeAttribute('id'));
    copy.removeAttribute('id');
    const style = getComputedStyle(cell);
    copy.style.cssText = `position:static;width:auto;min-width:0;max-width:none;padding-inline:${style.paddingInlineStart} ${style.paddingInlineEnd};`;
    row.append(copy);
  };
  rowIn(probe.createTHead(), header);
  const body = probe.createTBody();
  for (const section of table.tBodies) {
    if (section.classList.contains('list-skeleton')) continue;
    for (const row of section.rows) {
      const cell = row.cells[index];
      if (!row.hidden && cell && cell.colSpan === 1 && cell.getClientRects().length) rowIn(body, cell);
    }
  }
  table.parentElement?.append(probe);
  try { return Math.ceil(probe.getBoundingClientRect().width); }
  finally { probe.remove(); }
}
