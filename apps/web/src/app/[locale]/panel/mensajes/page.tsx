// T-5704: Mensajes dentro del panel (menú lateral y barra móvil); misma consulta y permisos que /admin/mensajes.
import MensajesList from '@/components/MensajesList';
import { managerMessages } from '@/lib/manager-messages';

export const dynamic = 'force-dynamic';

export default async function PanelMensajesPage() {
  return <MensajesList rows={await managerMessages()} embedded />;
}
