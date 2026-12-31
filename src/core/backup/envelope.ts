import { UnreadableDataError } from '../domain';
import type { BackupLock } from '../storage';

/**
 * The outside of a backup file. It says which app made it and how to unlock it. Everything else is encrypted with
 * AES-GCM, using a key made from the user's passphrase with PBKDF2. An app with `encrypt` off writes it plainly.
 */
const FILE_VERSION = 1;
/** OWASP's recommended minimum for PBKDF2 with SHA-256. Slows down guessing. */
const ITERATIONS = 600_000;
/** A damaged or hostile file could otherwise ask for hours of work. */
const MOST_ITERATIONS = 10_000_000;

type Bytes = Uint8Array<ArrayBuffer>;
interface Locked {
  isLocked: true;
  iterations: number;
  salt: Bytes;
  iv: Bytes;
  data: Bytes;
}
export type Envelope = Locked | { isLocked: false; contents: unknown };

export class BackupError extends UnreadableDataError {
  override name = 'BackupError';
}

export async function createLock(passphrase: string, iterations = ITERATIONS): Promise<BackupLock> {
  return deriveLock(passphrase, { salt: crypto.getRandomValues(new Uint8Array(16)), iterations });
}

/** The lock that a file was sealed with, if the passphrase is right. */
export async function deriveLock(passphrase: string, { salt, iterations }: Pick<Locked, 'salt' | 'iterations'>): Promise<BackupLock> {
  // Keyboards can write the same accented letter in two ways. NFKC makes them equal.
  const typed = new TextEncoder().encode(passphrase.normalize('NFKC'));
  const material = await crypto.subtle.importKey('raw', typed, 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { key, salt, iterations, madeAt: Date.now() };
}

/** `lock` is null only in an app whose backups aren't encrypted. */
export async function seal(app: string, contents: object, lock: BackupLock | null): Promise<string> {
  if (!lock) return JSON.stringify({ app, fileVersion: FILE_VERSION, contents });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lock.key, new TextEncoder().encode(JSON.stringify(contents)));
  return JSON.stringify({
    app, fileVersion: FILE_VERSION, iterations: lock.iterations, salt: toBase64(lock.salt), iv: toBase64(iv), data: toBase64(new Uint8Array(sealed)),
  });
}

export async function unseal(envelope: Locked, lock: BackupLock): Promise<unknown> {
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.iv }, lock.key, envelope.data);
  } catch {
    throw new BackupError('That passphrase doesn’t open this backup. If you’re sure it’s right, the file is damaged.');
  }
  return JSON.parse(new TextDecoder().decode(plain));
}

/** A few words about a file, short enough to go beside it. Locked like the file itself, because Google can read them. */
export async function sealNote(note: object, lock: BackupLock | null): Promise<string> {
  const text = JSON.stringify(note);
  if (!lock) return text;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lock.key, new TextEncoder().encode(text)));
  return toBase64(new Uint8Array([...iv, ...sealed]));
}

/** Null if it was locked with another passphrase, or isn't one of these. */
export async function openNote(note: string, lock: BackupLock | null): Promise<unknown> {
  try {
    if (!lock) return JSON.parse(note);
    const bytes = fromBase64(note);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, lock.key, bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

/** Tells one lock from another, and gives nothing away. */
export const lockName = (lock: BackupLock | null): string => (lock ? toBase64(lock.salt) : '');

export const isSameLock = (envelope: Locked, lock: BackupLock): boolean =>
  envelope.iterations === lock.iterations && toBase64(envelope.salt) === toBase64(lock.salt);

export function readEnvelope(app: string, text: string): Envelope {
  const file = parse(text);
  if (file['app'] !== app || typeof file['fileVersion'] !== 'number') throw notABackup();
  if (file['fileVersion'] > FILE_VERSION) throw new BackupError('A newer version of the app made this backup. Update the app, then try again.');
  if (file['contents'] !== undefined) return { isLocked: false, contents: file['contents'] };
  const { iterations, salt, iv, data } = file;
  if (typeof iterations !== 'number' || iterations < 1 || iterations > MOST_ITERATIONS) throw notABackup();
  if (typeof salt !== 'string' || typeof iv !== 'string' || typeof data !== 'string') throw notABackup();
  try {
    return { isLocked: true, iterations, salt: fromBase64(salt), iv: fromBase64(iv), data: fromBase64(data) };
  } catch {
    throw notABackup();
  }
}

function parse(text: string): Record<string, unknown> {
  try {
    const file: unknown = JSON.parse(text);
    if (typeof file === 'object' && file !== null) return file as Record<string, unknown>;
  } catch {
    // Not a backup at all, or only part of one.
  }
  throw notABackup();
}

function notABackup(): BackupError {
  return new BackupError('That file isn’t a complete backup from this app.');
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}
