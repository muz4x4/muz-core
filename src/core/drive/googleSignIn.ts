import type { GoogleSession, SettingsStore } from '../storage';

/**
 * Signing in by sending the whole page to Google and back. Pop-ups are unreliable in Home Screen apps, and Google's own
 * script would have to be loaded from Google. The pass that comes back lasts about an hour.
 */
const PERMISSION = 'https://www.googleapis.com/auth/drive.file';
const SIGN_IN_PAGE = 'https://accounts.google.com/o/oauth2/v2/auth';
/** A pass this close to its end counts as over, so it can't run out half way through a job. */
const MARGIN = 60_000;
/** After a renewal that didn't work. Trying at once could go round for ever. */
const RENEW_AFTER = 10 * 60_000;

export type SignInProblem = 'cancelled' | 'no-permission' | 'needs-user' | 'refused' | 'lost';
export type SignInAnswer = { token: string; lastsFor: number } | { problem: SignInProblem };

const pendingKey = (repoName: string) => `${repoName}:google-sign-in`;

/** Reads Google's answer and puts the address back as it was, so the pass never stays in it. Null if there is none. */
export function takeAnswer(repoName: string): SignInAnswer | null {
  const answer = new URLSearchParams(location.hash.replace(/^#/, ''));
  const state = answer.get('state');
  if (!state || !(answer.has('access_token') || answer.has('error'))) return null;
  const pending = readPending(repoName);
  sessionStorage.removeItem(pendingKey(repoName));
  // An answer this app doesn't remember asking for could be for someone else's account, so it is never used. The user is
  // shown the screen that says so, because a phone may have lost the note of a sign-in that was real.
  const isExpected = state === pending.state;
  history.replaceState(history.state, '', `${location.pathname}${location.search}${isExpected ? pending.hash ?? '' : '#/backup'}`);
  if (!isExpected) return { problem: 'lost' };
  const token = answer.get('access_token');
  if (token) {
    // The user can untick the permission on Google's page and still carry on.
    if (!(answer.get('scope') ?? '').split(' ').includes(PERMISSION)) return { problem: 'no-permission' };
    return { token, lastsFor: (Number(answer.get('expires_in')) || 3_600) * 1_000 };
  }
  const error = answer.get('error') ?? '';
  if (error === 'access_denied') return { problem: 'cancelled' };
  return { problem: /^(?:interaction|login|consent|account_selection)_required$/.test(error) ? 'needs-user' : 'refused' };
}

function readPending(repoName: string): { state?: string; hash?: string } {
  try {
    return (JSON.parse(sessionStorage.getItem(pendingKey(repoName)) ?? '{}') ?? {}) as { state?: string; hash?: string };
  } catch {
    return {};
  }
}

/** `not-now`: leaving would cost the user something. `needs-user`: Google wants them, or has just been asked in vain.
 * `failed`: the device wouldn't note the try, so going would risk a loop. */
export type Renewal = 'failed' | 'ready' | 'leaving' | 'not-now' | 'offline' | 'needs-user';

export interface GoogleSignIn {
  /** Notices a sign-in or a disconnect in another window. */
  reload(): Promise<void>;
  /** Whether the user has connected Google Drive here. */
  isOn(): boolean;
  /** Null if a new pass is needed. */
  token(): string | null;
  email(): string | null;
  setEmail(email: string): Promise<void>;
  isLeaving(): boolean;
  /** Whether a new pass is needed that only the user can get. */
  needsUser(): boolean;
  /** Goes to Google because the user asked to. Without a question, if Google still knows them. False if it can't be reached. */
  begin(): Promise<boolean>;
  /** The same, and Google also asks which file the app may open. Several have commas between them. */
  beginPicking(fileIds: string): Promise<boolean>;
  /** Goes to Google and straight back, if `mayLeave` still says so at the last moment. `warn` tells the user first. */
  renewQuietly(mayLeave: () => boolean, warn: () => Promise<void>): Promise<Renewal>;
  /** Forgets a pass that Google no longer takes. For the wrong account only the user can get the next, or renewing would bring it straight back. */
  dropToken(isWrongAccount?: boolean): Promise<void>;
  forget(): Promise<void>;
}

interface Parts {
  repoName: string;
  clientId: string;
  settings: SettingsStore;
  answer: SignInAnswer | null;
  now(): number;
  /** Goes to another page in place of this one, so Back can't return to it as it was. */
  leaveFor(address: string): void;
}

export async function openGoogleSignIn({ repoName, clientId, settings, answer, now, leaveFor }: Parts): Promise<GoogleSignIn> {
  let session = await settings.get('googleSession');
  let isLeaving = false;

  async function keep(next: GoogleSession): Promise<void> {
    session = next;
    await settings.set('googleSession', next);
  }
  /** Never brings back a session that another window has ended. */
  async function change(changes: Partial<GoogleSession>): Promise<void> {
    session = await settings.read('googleSession');
    if (session) await keep({ ...session, ...changes });
  }
  // The app still opens if the device won't keep it.
  if (answer && 'token' in answer) {
    await keep({ token: answer.token, expiresAt: now() + answer.lastsFor, email: session?.email ?? null, mustAsk: false, renewedAt: session?.renewedAt ?? 0 }).catch(() => undefined);
  } else if (answer) {
    // After a lost one too, or a phone that loses each note would be sent to Google and back over and over. A lost one
    // says nothing about the pass already held.
    await change({ ...(answer.problem === 'lost' ? {} : { token: '' }), mustAsk: true }).catch(() => undefined);
  }

  function leave(isSilent: boolean, more: Record<string, string> = {}): void {
    isLeaving = true;
    const state = crypto.randomUUID();
    sessionStorage.setItem(pendingKey(repoName), JSON.stringify({ state, hash: location.hash }));
    const query = new URLSearchParams({
      client_id: clientId, redirect_uri: returnAddress(), response_type: 'token', scope: PERMISSION, state, prompt: isSilent ? 'none' : 'select_account',
      ...(session?.email ? { login_hint: session.email } : {}), ...more,
    });
    leaveFor(`${SIGN_IN_PAGE}?${query}`);
    // Still here after this long, so the page never opened.
    setTimeout(() => { isLeaving = false; }, 20_000);
  }

  const token = () => (session?.token && now() < session.expiresAt - MARGIN ? session.token : null);
  return {
    async reload() {
      session = await settings.read('googleSession');
    },
    isOn: () => session !== undefined,
    token,
    email: () => session?.email ?? null,
    setEmail: (email) => change({ email }),
    isLeaving: () => isLeaving,
    needsUser: () => !isLeaving && session !== undefined && token() === null && (session.mustAsk || !session.email || now() - session.renewedAt < RENEW_AFTER),
    async begin() {
      // An app on the Home Screen has no back button, so it must never leave for a page that won't load.
      if (!(await canReachGoogle())) return false;
      leave(Boolean(session?.email) && session?.mustAsk === false);
      return true;
    },
    async beginPicking(fileIds) {
      if (!(await canReachGoogle())) return false;
      leave(false, { prompt: 'consent', trigger_onepick: 'true', file_ids: fileIds, ...(fileIds.includes(',') ? { allow_multiple: 'true' } : {}) });
      return true;
    },
    async renewQuietly(mayLeave, warn) {
      if (token()) return 'ready';
      if (!session?.email || session.mustAsk || now() - session.renewedAt < RENEW_AFTER) return 'needs-user';
      // It counts as a try only once Google can be reached. One with no connection would otherwise stop them all for a while.
      if (!mayLeave()) return 'not-now';
      if (!(await canReachGoogle())) return 'offline';
      if (!mayLeave()) return 'not-now';
      await warn();
      if (!mayLeave()) return 'not-now';
      const { renewedAt } = session;
      await change({ renewedAt: now() });
      if (mayLeave()) {
        leave(true);
        return 'leaving';
      }
      await change({ renewedAt });
      return 'not-now';
    },
    dropToken: (isWrongAccount = false) => change({ token: '', ...(isWrongAccount ? { mustAsk: true } : {}) }),
    async forget() {
      session = undefined;
      await settings.remove('googleSession');
    },
  };
}

/** Must match an address listed in the Google project exactly. */
const returnAddress = (): string => location.origin + location.pathname.replace(/index\.html$/, '');

async function canReachGoogle(): Promise<boolean> {
  try {
    // The answer can't be read from here, but getting one at all is enough.
    await fetch('https://www.googleapis.com/generate_204', { mode: 'no-cors', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5_000) });
    return true;
  } catch {
    return false;
  }
}
