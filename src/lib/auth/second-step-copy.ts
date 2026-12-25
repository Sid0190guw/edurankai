// src/lib/auth/second-step-copy.ts — the words under the code box on the second sign-in step.
//
// ONE SOURCE FOR FOUR PAGES. /portal/login, /admin/login, /hei/login and /aquintutor/login each draw
// the same second step: the camera when a face is on file, and a code box. The box takes an
// authenticator code only when the account has an authenticator app switched on (a confirmed row in
// user_totp, which is what `offerCode` reports); otherwise it takes a recovery code and nothing else.
//
// WHAT WAS WRONG. Every page printed "Lost your phone? Use one of the recovery codes you saved when
// you turned this on" whatever the account held. A member of staff whose second step comes from a
// face on file, who never set up an authenticator and never turned anything on, was told about a
// phone they never linked and codes they were never given, and nothing said why the authenticator
// box they expected was not there. Copy only: no gate, no query and no verdict lives here, and the
// server decides what a code or a face proves exactly as before.

export interface CodeBoxFacts {
  /** The account has a confirmed authenticator app, so the box takes its 6-digit code. */
  offerCode: boolean;
  /** The camera is on this step, so a face can finish it. */
  offerFace: boolean;
}

/** The label over the box. */
export function codeBoxLabel(f: CodeBoxFacts): string {
  return f.offerCode ? 'Authenticator code, or a recovery code' : 'Recovery code';
}

/** The line under the box. */
export function codeBoxNote(f: CodeBoxFacts): string {
  if (f.offerCode) {
    return 'Lost your phone? Use one of the recovery codes you saved when you turned this on. Each one works once.';
  }
  const setUp =
    'To use an authenticator app here, add one on your Security page once you are signed in; ' +
    'from then on this box takes its 6-digit code.';
  if (f.offerFace) {
    return 'No authenticator app is set up on this account, so this box takes only a recovery code, ' +
      'if you saved them. Otherwise use the camera: face a light and fill the oval. ' + setUp;
  }
  return 'No authenticator app is set up on this account, so this box takes only a recovery code. ' +
    'Each one works once. ' + setUp;
}
