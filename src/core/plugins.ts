import type { DrivePlugin } from './services';

/** The core's optional parts. An app that doesn't use one hasn't got its folder, and then this is undefined. */
export const [drivePlugin] = Object.values(import.meta.glob<DrivePlugin>('./drive/index.ts', { eager: true, import: 'drivePlugin' }));
