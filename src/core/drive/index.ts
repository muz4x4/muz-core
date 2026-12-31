import type { DrivePlugin } from '../services';
import { takeAnswer, type SignInAnswer } from './googleSignIn';
import { openDrive } from './openDrive';

/** Everything to do with Google Drive. An app with `drive` off is made without this folder. */
export const drivePlugin: DrivePlugin = {
  takeAnswer,
  open: (parts, answer) => openDrive(parts, answer as SignInAnswer | null),
};
