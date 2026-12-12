import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE, needsSetup, session } from '@/server/auth';
import Gate from '@/ui/gate';
import { cloud } from '@/db/pool';
export const dynamic = 'force-dynamic';
export default async function Page() { if (await session((await cookies()).get(COOKIE)?.value)) redirect('/'); return <Gate setup={await needsSetup()} askToken={!!process.env.SETUP_TOKEN || cloud()} canRecover={cloud()} />; }
