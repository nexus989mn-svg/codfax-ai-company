import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE, session } from '@/server/auth';
import Shell from '@/ui/shell';
export const dynamic = 'force-dynamic';
export default async function Layout({ children }: { children: React.ReactNode }) { if (!await session((await cookies()).get(COOKIE)?.value)) redirect('/entrar'); return <Shell>{children}</Shell>; }
