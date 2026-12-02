export function generateStaticParams() {
  return ['A', 'B'].flatMap((org) => ['work', 'files'].map((area) => ({ org, area })));
}
export default function AreaPage() {
  return <Workspace />;
}
import { Workspace } from '../../../../src/Workspace';
