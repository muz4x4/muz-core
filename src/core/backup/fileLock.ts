import { fromBase64, toBase64 } from './envelope';
import { canZip, unzip, zip } from './zip';

type Bytes = Uint8Array<ArrayBuffer>;
/** AES-GCM adds this many bytes, which also prove that nothing was changed. */
const SEAL = 16;
/** Compressing has to save this much to be worth undoing it each time. */
const WORTH_IT = 0.9;

export const newFileKey = (): string => toBase64(crypto.getRandomValues(new Uint8Array(32)));
const keyFrom = (key: string) => crypto.subtle.importKey('raw', fromBase64(key), 'AES-GCM', false, ['encrypt', 'decrypt']);

/** Each file has a key of its own, so its pieces can simply be counted. Neither their order nor their number can be changed. */
const placeOf = (number: number, count: number) => {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, number);
  return { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`${number}/${count}`) };
};

/** A photo or a PDF is compressed already, and the first piece shows it. */
export async function isWorthZipping(first: Bytes): Promise<boolean> {
  return canZip() && first.length > 0 && (await zip(first)).length < first.length * WORTH_IT;
}

export interface PieceLock {
  seal(bytes: Bytes, number: number, count: number): Promise<Bytes>;
  /** Throws if it isn't just as it was sealed. */
  open(bytes: Bytes, number: number, count: number): Promise<Bytes>;
}
export async function openPieceLock(key: string, isZipped: boolean): Promise<PieceLock> {
  const used = await keyFrom(key);
  return {
    seal: async (bytes, number, count) => new Uint8Array(await crypto.subtle.encrypt(placeOf(number, count), used, isZipped ? await zip(bytes) : bytes)),
    async open(bytes, number, count) {
      const plain = new Uint8Array(await crypto.subtle.decrypt(placeOf(number, count), used, bytes));
      return isZipped ? unzip(plain) : plain;
    },
  };
}
/** The end of a sealed piece. It is the same only if the whole piece is. */
export const markOf = (sealed: Bytes): string => toBase64(sealed.slice(-SEAL));
