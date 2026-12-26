// Builds a separate demo database (data-demo/) with invented names and amounts, using the same commands as the app.
import path from 'node:path'; import { rmSync, mkdirSync } from 'node:fs';
import { makeEnv, serve, localKey } from '../server/node.js'; import { tick } from '../server/app.js';
import { fill } from './demo-data.js'; import { sampleReader } from './sample-docs.js'; import { sampleBrain, sampleWa } from './sample-agent.js'; import { handle } from '../server/app.js'; import { DAY } from '../test/kit.js';
const dir = path.resolve('data-demo'); if (process.argv.includes('--fresh') || !(await import('node:fs')).existsSync(dir)) {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const env = await makeEnv({ file: path.join(dir, 'orchestra.sqlite'), backupDir: path.join(dir, 'backups'), backupKey: localKey(dir) }); Object.assign(env, { brain: sampleBrain(), wa: sampleWa(r => handle(r, env)) }); await fill(env); env.db.close?.(); console.log('Demo data ready.');
}
if (!process.argv.includes('--only')) { const env = await makeEnv({ file: path.join(dir, 'orchestra.sqlite'), backupDir: path.join(dir, 'backups'), backupKey: localKey(dir), ...(process.env.READER_KEY ? {} : { reader: sampleReader(DAY, 900) }) }), port = Number(process.env.PORT || 8788); env.brain ||= sampleBrain(700); env.wa ||= sampleWa(r => handle(r, env), 1500); await serve(env, port); tick(env); console.log(`Demo: http://localhost:${port}\nSign in: owner@demo.test (or event@, bar@, bartender@, accounting@, counter@, receiver@demo.test)\nPassword: correct-horse-9`); }
