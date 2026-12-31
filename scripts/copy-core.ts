/** Copies this core into an app: node scripts/copy-core.ts ../muz-some-app */
import { copyCore } from './copyCore.ts';

const [to] = process.argv.slice(2);
if (!to) throw new Error('Say which app’s folder to copy it to.');
console.log(`Copied core ${copyCore('.', to)} to ${to}. That is a major release for the app.`);
