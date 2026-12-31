import type { DriveProblem } from './googleDrive';
import type { SignInProblem } from './googleSignIn';

/** What to tell the user, in words they can act on. */
export const SIGN_IN_WORDS: Record<SignInProblem, string> = {
  cancelled: 'You didn’t finish signing in to Google.',
  'no-permission': 'Google didn’t give the app permission to keep its own files. Sign in again and leave that box ticked.',
  'needs-user': 'Google wants you to sign in again.',
  lost: 'The sign-in didn’t finish. Try again.',
  refused: 'Google refused the sign-in. Try again in a few minutes.',
};

export const DRIVE_WORDS: Record<DriveProblem, string> = {
  'signed-out': 'Google wants you to sign in again.',
  unreachable: 'Google Drive can’t be reached. Check that you’re online.',
  full: 'Your Google Drive is full. Free some space, then try again.',
  gone: 'That file is no longer in Google Drive.',
  busy: 'Google Drive is busy. Try again in a few minutes.',
  refused: 'Google Drive refused. If it keeps happening, disconnect and connect again.',
  damaged: 'The backup didn’t reach Google Drive whole, so it isn’t counted. Try again.',
  'too-big': 'Your backup is too big for this version to send to Google Drive. Back up to a file instead.',
  'not-ours': 'That file doesn’t belong to this app, so it was left alone.',
};
