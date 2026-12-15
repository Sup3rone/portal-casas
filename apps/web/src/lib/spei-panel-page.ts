import 'server-only';
// T-6169 (cobro por casa): Cobros es del colaborador (ADMIN o COLLABORATOR); cada quien ve solo los cobros de SUS casas
// (Property.ownerId), eso lo filtra lib/spei-payments.ts. A cualquier otro rol se le responde 404.
import { notFound } from 'next/navigation';
import { AccessError, requirePropertyManager } from './property-access';

export async function paymentsPanelPage() {
  try { return await requirePropertyManager(); }
  catch (error) { if (error instanceof AccessError) notFound(); throw error; }
}
