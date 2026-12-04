import { redirect } from 'next/navigation';

// T-5706: «Mensajes» se unió a la Bandeja; la ruta vieja lleva ahí.
export default async function PanelMessagesPage({ params }: { params: Promise<{ locale: string }> }) {
  redirect(`/${(await params).locale}/panel/bandeja`);
}
