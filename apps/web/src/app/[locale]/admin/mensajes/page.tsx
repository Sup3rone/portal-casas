import MensajesList from '@/components/MensajesList';
import { managerMessages } from '@/lib/manager-messages';

export const dynamic = 'force-dynamic';

export default async function AdminMensajesPage() {
  return <MensajesList rows={await managerMessages()} />;
}
