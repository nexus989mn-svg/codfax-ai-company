import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({ resolve: { alias: { '@': path.resolve('src') } }, test: { include: ['tests/*.test.ts'], fileParallelism: false, testTimeout: 40_000, hookTimeout: 40_000 } });
