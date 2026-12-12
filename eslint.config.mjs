import next from 'eslint-config-next/core-web-vitals';
import ts from 'eslint-config-next/typescript';
const config = [...next, ...ts, { rules: { '@next/next/no-location-assign-relative-destination': 'off' } }, { ignores: ['.next/**', '.data/**', 'next-env.d.ts'] }];
export default config;
