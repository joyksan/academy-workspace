import { Workspace } from '../../../../src/Workspace';
import { schoolAreas } from '../../../../shared/contracts';

export function generateStaticParams() {
  return ['A', 'B'].flatMap((org) => schoolAreas.map((area) => ({ org, area })));
}
export default function SchoolPage() {
  return <Workspace school />;
}
