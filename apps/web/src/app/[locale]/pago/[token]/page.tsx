// T-6169: página pública de pago por SPEI. Se entra solo con el enlace secreto; sin él, 404. No se indexa.
import { notFound } from 'next/navigation';
import { privateMetadata } from '@/lib/seo';
import { publicOrder } from '@/lib/spei-payments';
import { speiBankOptions } from '@/lib/spei-banks';
import { formatCents } from '@/lib/spei-rules';
import { inquiryToday } from '@/lib/inquiry-validation';
import PaymentView from '@/components/payment/PaymentView';

export const metadata = { ...privateMetadata, referrer: 'no-referrer' as const };
export const dynamic = 'force-dynamic';

export default async function PaymentPage({ params }: { params: Promise<{ locale: string; token: string }> }) {
  const { locale, token } = await params;
  const order = await publicOrder(token);
  if (!order) notFound();
  return <main className="min-h-screen bg-gray-50 px-4 py-8 dark:bg-gray-950">
    <div className="mx-auto max-w-xl">
      <PaymentView token={token} order={{ ...order, amount: formatCents(order.amountCents, locale) }} banks={speiBankOptions} today={inquiryToday()} />
    </div>
  </main>;
}
