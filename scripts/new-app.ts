/** Starts a new app from Muz Core: node scripts/new-app.ts ../muz-some-app muz-some-app "Muz Some App" */
import { startApp } from './copyCore.ts';

const [to, repoName, appName] = process.argv.slice(2);
if (!to || !repoName || !appName) throw new Error('Give a new folder, the repo’s name and the app’s name.');
startApp('.', to, repoName, appName);
console.log(`Started ${appName} in ${to}. Next: git init, npm install, then replace the items in src/app, the test app notice, README.md and CLAUDE.md.`);
