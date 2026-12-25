// src/lib/auth/second-step-copy.ts — what the second sign-in step says about its code box.
//
// ONE SOURCE FOR FOUR PAGES. /portal/login, /admin/login, /hei/login and /aquintutor/login each draw
// the same second step: the camera when a face is on file, and a code box. The box takes an
// authenticator code only when the account has an authenticator app switched on (a confirmed row in
// user_totp, which is what `offerCode` reports); otherwise it takes a recovery code and nothing else.
//
// WHAT WAS WRONG. Every page printed "Lost your phone? Use one of the recovery codes you saved when
// you turned this on" whatever the account held. A member of staff whose second step comes from a
// face on file, who never set up an authenticator and never turned anything on, was told about a
// phone they never linked and codes they were never given, nothing said why the authenticator box
// they expected was not there, and an account with no codes left was shown a box that could accept
// nothing at all.
//
// WHAT LIVES HERE. Words, and the one decision of whether to DRAW the box. No gate and no verdict:
// the server checks every code and every face it is sent exactly as before, so nothing in this file
// can let anybody in or keep anybody out.

export interface CodeBoxFacts {
  /** The account has a confirmed authenticator app, so the box takes its 6-digit code. */
  offerCode: boolean;
  /** The camera is on this step, so a face can finish it. */
  offerFace: boolean;
  /**
   * Unused recovery codes remain. When that could not be read, pass true: the box is then drawn as
   * it always was. See codesLeftForDisplay().
   */
  codesLeft: boolean;
  /**
   * Where people who sign in on this surface add an authenticator app: a page with the
   * authenticator panel (TwoFactorPanel) that they can open once signed in. /admin/security for the
   * console; /portal/security for everyone else, because the HEI and AquinTutor surfaces have no
   * security page of their own.
   */
  securityPath: string;
}

/** Draw the code box only when something typed into it could finish the step. */
export function showCodeBox(f: CodeBoxFacts): boolean {
  return f.offerCode || f.codesLeft;
}

/** The label over the box. */
export function codeBoxLabel(f: Pick<CodeBoxFacts, 'offerCode'>): string {
  return f.offerCode ? 'Authenticator code, or a recovery code' : 'Recovery code';
}

/** The line under the box, or in its place when the box is not drawn. */
export function codeBoxNote(f: CodeBoxFacts): string {
  if (f.offerCode) {
    return 'Lost your phone? Use one of the recovery codes you saved when you turned this on. Each one works once.';
  }
  const where = 'the Security page (' + f.securityPath + ')';
  if (f.codesLeft) {
    return 'No authenticator app is set up on this account, so this box takes only one of your recovery codes. ' +
      'Each one works once.' +
      (f.offerFace ? ' Or use the camera: face a light and fill the oval.' : '') +
      ' To use an authenticator app here, add one on ' + where + ' once you are signed in; ' +
      'from then on this box takes its 6-digit code.';
  }
  if (f.offerFace) {
    return 'No authenticator app or recovery codes are set up on this account, so the camera is the only way ' +
      'to finish signing in. Face a light, fill the oval and try again. Once you are signed in, add an ' +
      'authenticator app on ' + where + ' so you have a second way in.';
  }
  // Reachable only when the last factor went away after this step began (an administrator cleared a
  // face, say): nothing the page could take would finish it, and it says so instead of drawing a box.
  return 'This account has no way left to finish this step. Use a different account, or ask an administrator to reset your sign-in.';
}

/**
 * Whether unused recovery codes remain, for DRAWING the step only.
 *
 * The read is passed in so this file stays free of the database. A failed read is logged with the
 * real cause and answered true, which draws the box exactly as the page did before this check
 * existed; the server still checks every code it is sent, so the fallback can never let anybody in.
 */
export async function codesLeftForDisplay(read: () => Promise<boolean>, where: string): Promise<boolean> {
  try {
    return (await read()) === true;
  } catch (e: any) {
    console.error('[' + where + '] could not read whether recovery codes remain; drawing the code box:',
      e?.cause?.message || e?.message);
    return true;
  }
}
