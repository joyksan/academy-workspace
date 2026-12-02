import type { Area } from '../shared/contracts';

// Address-driven RecordWorkspace desks share history/focus, loading geometry, and split motion.
const recordListAreas: ReadonlySet<Area> = new Set(['admissions', 'consultations', 'billing', 'inventory', 'personnel']);
export const recordListArea = (area: Area) => recordListAreas.has(area);
