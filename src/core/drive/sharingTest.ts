import type { SharingTest, SharingTestPart } from '../services';
import type { GoogleDrive } from './googleDrive';

/** In each of the test's files, so that the test can never write over anything else. */
const MARK = 'Muz sharing test';
const ID = '[\\w-]{5,}';
const CODE = new RegExp(`(?:^|/sharing-test/)(${ID})\\.(${ID})(?![\\w.-])`);

interface Contents {
  is: typeof MARK;
  /** Whether the other person may change it, as the owner set it. */
  mayChange: boolean;
  words: string;
}
interface Tools {
  google: GoogleDrive;
  folder(): Promise<string>;
  device: string;
  deviceId(): string;
  account(): string;
  /** Runs one job at a time, signed in to the right account. What it throws has words for the user. */
  run<T>(work: () => Promise<T>): Promise<T>;
  pick(fileIds: string): Promise<string | null>;
}

/** Words for the user. */
class TestError extends Error {
  override name = 'TestDataError';
}

/**
 * Finds out whether a second Google account can change a file of the first one's, and is refused the next, for stage two
 * of docs/showing.md. Made-up words only: it touches none of the user's data. It goes once Muz has run it.
 */
export function createSharingTest({ google, folder, device, deviceId, account, run, pick }: Tools): SharingTest {
  const write = (mayChange: boolean, words: string) => JSON.stringify({ is: MARK, mayChange, words } satisfies Contents);
  function open(text: string): Contents {
    try {
      const contents = JSON.parse(text) as Contents;
      if (contents.is === MARK) return contents;
    } catch { /* Said below. */ }
    throw new TestError('That isn’t one of the test’s files, so nothing was changed.');
  }
  /** The first is the one that the other person may change from the start. */
  const mine = async () => (await google.list()).filter(({ role }) => role === 'test').sort((one, other) => one.name.localeCompare(other.name));
  const idsIn = (code: string): string[] => CODE.exec(code)?.slice(1) ?? [];

  const fileFor = (id: string, place: number) => ({ id, name: `Sharing test ${place + 1}.txt`, role: 'test' as const, deviceId: deviceId(), device });

  /** What Google says to a change, and what is there after it. */
  async function tryToChange(id: string): Promise<SharingTestPart> {
    const { mayChange } = open(await google.readOther(id));
    const words = `Changed by the second account, ${crypto.randomUUID().slice(0, 8)}`;
    const refusal = await google.changeTest(id, write(mayChange, words));
    const isThere = open(await google.readOther(id)).words === words;
    return { mayChange, refusal, isThere, isRight: (refusal === null) === mayChange && isThere === mayChange };
  }

  return {
    codeIn: (text) => idsIn(text.trim()).join('.') || null,
    async look() {
      return run(async () => {
        const files = await mine();
        if (files.length < 2) return null;
        const parts = [];
        for (const file of files) {
          const { mayChange, words } = open(await google.read(file));
          parts.push({ mayChange, words });
        }
        return { link: `${location.origin}${location.pathname.replace(/index\.html$/, '')}#/sharing-test/${files.map(({ id }) => id).join('.')}`, parts };
      });
    },
    make: (email) => run(async () => {
      const address = email.trim();
      if (!/^\S+@\S+\.\S+$/.test(address)) throw new TestError('That isn’t an email address.');
      if (address.toLowerCase() === account()) throw new TestError('That’s the account you’re signed in with here. The test needs the other one.');
      for (const old of await mine()) await google.bin(old.id);
      const into = await folder();
      for (const [place, id] of (await google.newIds(2)).entries()) {
        await google.create(fileFor(id, place), write(place === 0, 'Not changed yet'), into);
        await google.shareTest(id, address, place === 0);
      }
    }),
    allow: () => run(async () => {
      const second = (await mine())[1];
      if (!second) throw new TestError('The test’s files are gone. Make them again.');
      // Google first: if it refuses, the other device mustn't expect to be let in.
      await google.shareTest(second.id, null, true);
      await google.replace(fileFor(second.id, 1), write(true, 'Not changed yet'));
    }),
    end: () => run(async () => {
      for (const { id } of await mine()) await google.bin(id);
    }),
    pick: (code) => pick(idsIn(code).join(',')),
    tryIt: (code) => run(async () => {
      const ids = idsIn(code);
      for (const id of ids) {
        const there = await google.lookAtOther(id);
        if (!there) return 'pick';
        if (there.isMine) throw new TestError('These files are your own. Run the test with the other Google account, on the other device.');
      }
      const parts: SharingTestPart[] = [];
      for (const id of ids) parts.push(await tryToChange(id));
      return parts;
    }),
  };
}
