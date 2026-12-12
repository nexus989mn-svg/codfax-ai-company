import { runWorker } from '../core/engine';
import { closePool } from '../db/pool';
const ac = new AbortController();
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => ac.abort());
runWorker(ac.signal).then(closePool).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
