import type { Metadata, Viewport } from 'next';
import { cloud } from '@/db/pool';
import './globals.css';
export const metadata: Metadata = { title: 'CODFAX', description: 'Empresa digital operada por agentes de IA', appleWebApp: { capable: true, title: 'CODFAX', statusBarStyle: 'black' }, robots: { index: false, follow: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0b0d12' };
export default function Root({ children }: { children: React.ReactNode }) { return <html lang="pt-BR" data-nuvem={cloud() ? '1' : undefined}><body>{children}</body></html>; }
