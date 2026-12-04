import { redirect } from 'next/navigation';

// T-5706: «Mis consultas» se unió a la Bandeja; la ruta vieja (favoritos, enlaces) lleva ahí.
export default async function PanelInquiriesPage({ params }: { params: Promise<{ locale: string }> }) {
  redirect(`/${(await params).locale}/panel/bandeja`);
}
