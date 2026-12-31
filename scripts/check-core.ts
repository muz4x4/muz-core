/** Fails if an app has changed the core it copied. In Muz Core itself there is nothing to compare. */
import { coreProblem, coreVersion, readLock } from './coreFiles.ts';

const problem = coreProblem('.');
if (problem) {
  console.error(problem);
  process.exit(1);
}
console.log(readLock('.') ? `The core is an exact copy of Muz Core ${coreVersion('.')}.` : 'This is Muz Core, so its core is the original.');
