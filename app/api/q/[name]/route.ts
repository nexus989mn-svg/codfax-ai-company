import type { NextRequest } from 'next/server';
import { handle, me } from '@/server/http';
import { query } from '@/server/queries';
export const GET = (r: NextRequest, x: { params: Promise<{ name: string }> }) => handle(async () => query(await me(), (await x.params).name, Object.fromEntries(r.nextUrl.searchParams)));
