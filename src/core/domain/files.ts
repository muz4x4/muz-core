import type { Records } from './types';

/** An attached file, as a record holds it. The contents are kept apart, and never change: another version is another file. */
export interface FileRef {
  /** The SHA-256 of what is in it. */
  file: string;
  name: string;
  type: string;
  size: number;
}

export function isFileRef(value: unknown): value is FileRef {
  if (typeof value !== 'object' || value === null) return false;
  const { file, name, type, size } = value as Record<string, unknown>;
  return typeof file === 'string' && /^[0-9a-f]{64}$/.test(file) && typeof name === 'string' && typeof type === 'string' && typeof size === 'number' && Number.isInteger(size) && size >= 0;
}

/** Every attached file, wherever it is in a record, so it also works for data in an older format. */
export function filesIn(records: Records): Map<string, FileRef> {
  const found = new Map<string, FileRef>();
  const look = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    if (isFileRef(value)) found.set(value.file, found.get(value.file) ?? value);
    else for (const part of Object.values(value)) look(part);
  };
  look(records);
  return found;
}

/** For clearing out, where missing one would lose it. So this takes anything that could be the name of a file. */
export const possibleFilesIn = (value: unknown): Set<string> => new Set(JSON.stringify(value ?? null).match(/[0-9a-f]{64}/g));

export const totalSize = (files: Iterable<{ size: number }>): number => [...files].reduce((total, { size }) => total + size, 0);
