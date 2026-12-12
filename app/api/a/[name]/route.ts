import type { NextRequest } from 'next/server';
import { body, handle, me, sameOrigin } from '@/server/http';
import { act } from '@/server/actions';
export const maxDuration = 120;
export const POST = (r: NextRequest, x: { params: Promise<{ name: string }> }) => handle(async () => { sameOrigin(r); return act(await me(), (await x.params).name, await body(r)); });
