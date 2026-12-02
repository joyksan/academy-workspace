import { createContext, useContext, type ReactNode } from 'react';
import { SidebarExpand } from './SidebarControls';

export const PageGroupContext = createContext<string | undefined>(undefined);

export function PageHeading({
  title,
  status,
  tools,
  children,
}: {
  title: string;
  status?: ReactNode;
  tools?: ReactNode;
  children?: ReactNode;
}) {
  const group = useContext(PageGroupContext);
  return (
    <header className="page-heading" data-toolbar-controls>
      <div className="list-heading-line">
        <SidebarExpand />
        {group && (
          <span className="heading-crumb" aria-hidden="true">
            {group} <i>/</i>
          </span>
        )}
        <h1 data-focus="heading" tabIndex={-1}>
          {title}
        </h1>
        {status}
      </div>
      {(tools || children) && (
        <div className="heading-tools" data-toolbar-controls>
          {tools}
          {children}
        </div>
      )}
    </header>
  );
}
