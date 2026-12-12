'use client';
import Link from 'next/link';
import { NAV } from '@/ui/shell';
export default function Page() { return <main className="page"><h1>Mais</h1><div className="list">{NAV.slice(4).map(([h, l, I]) => <Link key={h} href={h} className="row" style={{ textDecoration: 'none', minHeight: 56 }}><I size={21} aria-hidden />{l}</Link>)}</div></main>; }
