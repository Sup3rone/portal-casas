// T-5704: Tarifas dentro del panel (menú lateral y barra móvil); misma vista y permisos que /admin/tarifas.
import { tarifasContent } from '../../admin/tarifas/view';

export const dynamic = 'force-dynamic';

export default async function PanelTarifasPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  return <section>{await tarifasContent(searchParams, '/panel/tarifas')}</section>;
}
