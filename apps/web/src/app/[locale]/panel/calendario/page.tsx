import CalendarBoard from '@/components/CalendarBoard';
import { panelManager } from '@/lib/panel-server';
import { occupationCalendar } from '@/lib/occupation-calendar';

export const dynamic = 'force-dynamic';
export default async function PanelCalendarPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const manager = await panelManager(locale);
  // T-5675: todo gestor (ADMIN o colaborador) puede sincronizar; POST /api/ical/sync limita el sync a sus casas.
  // El nombre del huésped de Airbnb sale del CSV de cobros, que solo sube el dueño (T-5742): a él se le dice dónde.
  return <CalendarBoard {...await occupationCalendar(manager, locale)} canSync panelTouchTargets airbnbNamesHint={manager.role === 'COLLABORATOR'} />;
}
