import type { BackupLock } from '../storage';
import { BackupError, fromBase64, readEnvelope, seal, toBase64, unseal } from './envelope';

/** A key made at random is no good to guess at, so it needs none of what slows that down for a passphrase. */
async function lockFrom(key: string): Promise<BackupLock> {
  return { key: await crypto.subtle.importKey('raw', fromBase64(key), 'AES-GCM', false, ['encrypt', 'decrypt']), salt: new Uint8Array(), iterations: 1, madeAt: 0 };
}

export const newShownKey = (): string => toBase64(crypto.getRandomValues(new Uint8Array(32)));

/** The copy that other people look at, locked with a key of its own. */
export const sealShown = async (app: string, contents: object, key: string): Promise<string> => seal(app, contents, await lockFrom(key));

/** Throws if the key doesn't open it, or any of it was changed. */
export async function openShown(app: string, text: string, key: string): Promise<unknown> {
  const envelope = readEnvelope(app, text);
  // An unlocked one could have come from anybody.
  if (!envelope.isLocked) throw new BackupError('That file isn’t one that somebody shows.');
  return unseal(envelope, await lockFrom(key));
}

/**
 * For an app that shows data without a link: the key goes along in the file, so whoever Google lets in can open it. It
 * stays the same kind of file, so the app can go back to links later.
 */
export const withKey = (text: string, key: string): string => `${key}\n${text}`;
export function takeKey(text: string): { key: string | null; text: string } {
  const [, key = null, rest = text] = /^([A-Za-z0-9+/]{43}=)\n([^]*)$/.exec(text) ?? [];
  return { key, text: rest };
}

/** Such as `<file>.<key>`, in letters that can go in an address. */
export const shownCode = (id: string, key: string): string => `${id}.${key.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;
/** Finds it in whatever was pasted, such as a whole message. */
export const findShownCode = (text: string): string | null => /(?<![\w-])[\w-]{6,120}\.[\w-]{43}(?![\w-])/.exec(text)?.[0] ?? null;
export function readShownCode(code: string): { id: string; key: string } {
  const [id = '', key = ''] = code.split('.');
  return { id, key: `${key.replaceAll('-', '+').replaceAll('_', '/')}=` };
}
