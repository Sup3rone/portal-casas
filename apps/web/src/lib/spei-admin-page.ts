import 'server-only';
// T-6169: las páginas de Cobros son solo del ADMIN; a cualquier otro se le responde 404 (no se revela que existen).
import { notFound } from 'next/navigation';
import { AccessError, requireAdmin } from './property-access';

export async function paymentsAdminPage() {
  try { return await requireAdmin(); }
  catch (error) { if (error instanceof AccessError) notFound(); throw error; }
}
