import { notFound, redirect } from 'next/navigation';
import { me } from '@/server/http';
import { one, tenant } from '@/db/pool';
import { Md } from '@/ui/lib';
import Print from '@/ui/print';
export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const s = await me().catch(() => null); if (!s) redirect('/entrar'); const { id } = await params; if (!/^[\da-f-]{36}$/.test(id)) notFound(); const c = await tenant(s.companyId, (x) => one(x, 'select text from contracts where id=$1', [id])); if (!c) notFound(); return <main className="paper"><Print /><Md text={c.text} /></main>; }
