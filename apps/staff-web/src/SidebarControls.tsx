import { createContext, useContext } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';

export const SidebarExpandContext = createContext<(() => void) | null>(null);

export function SidebarToggle({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  const name = expanded ? '사이드바 접기' : '사이드바 펼치기';
  const Icon = expanded ? PanelLeftClose : PanelLeftOpen;
  return (
    <button
      type="button"
      className="icon-button rail-toggle"
      data-rail-control={expanded ? 'collapse' : 'expand'}
      aria-controls="workspace-sidebar"
      aria-expanded={expanded}
      aria-label={name}
      title={name}
      onClick={onClick}
    >
      <Icon size={16} aria-hidden />
    </button>
  );
}

export function SidebarExpand() {
  const expand = useContext(SidebarExpandContext);
  return expand && <SidebarToggle expanded={false} onClick={expand} />;
}
