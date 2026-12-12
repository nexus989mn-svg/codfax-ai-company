const csp = "default-src 'self'; script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '') + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
/** @type {import('next').NextConfig} */
const config = { output: process.env.CODFAX_PACOTE ? 'standalone' : undefined, poweredByHeader: false, serverExternalPackages: ['pg', 'embedded-postgres'], outputFileTracingRoot: import.meta.dirname, turbopack: { root: import.meta.dirname },
  headers: async () => [{ source: '/((?!preview/).*)', headers: [{ key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'same-origin' }, { key: 'X-Frame-Options', value: 'DENY' }] }] };
export default config;
