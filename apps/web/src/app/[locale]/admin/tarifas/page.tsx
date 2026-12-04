import { tarifasContent } from './view';

export const dynamic = 'force-dynamic';

export default async function AdminTarifasPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  return <main className="mx-auto max-w-4xl px-4 py-10">{await tarifasContent(searchParams, '/admin/tarifas')}</main>;
}
