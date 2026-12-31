/** Updates docs/apps.md with each app's version and core, from what it publishes. Run it at each core release. */
import { writeFileSync } from 'node:fs';
import { compareVersions } from '../src/core/domain/versions.ts';
import { packageVersion } from './coreFiles.ts';
import { liveAddress } from './live.ts';

/** Every app that uses the core. Add an app here when it takes the core. */
const APPS = [{ name: 'Muz Core', repoName: 'muz-core' }];

const newest = packageVersion('.');
const rows = await Promise.all(APPS.map(async ({ name, repoName }) => {
  const live = await fetch(liveAddress(repoName)).then((response) => (response.ok ? response.json() : null), () => null) as { version?: string; core?: string } | null;
  if (!live?.version || !live.core) return `| ${name} | Not published | – | – |`;
  return `| ${name} | ${live.version} | ${live.core} | ${compareVersions(live.core, newest) < 0 ? 'Yes' : 'No'} |`;
}));
writeFileSync('docs/apps.md', `# Apps that use the core\n\nMade by \`node scripts/list-apps.ts\` at each core release. The newest core is ${newest}.\n\n| App | App version | Core version | Behind? |\n| --- | --- | --- | --- |\n${rows.join('\n')}\n`);
