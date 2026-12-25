import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { codeBoxLabel, codeBoxNote } from './second-step-copy';

describe('the code box on the second sign-in step', () => {
  it('asks for an authenticator code only when the account has one', () => {
    expect(codeBoxLabel({ offerCode: true, offerFace: true })).toBe('Authenticator code, or a recovery code');
    expect(codeBoxLabel({ offerCode: false, offerFace: true })).toBe('Recovery code');
  });

  it('keeps the lost-phone line for an account that has an authenticator', () => {
    expect(codeBoxNote({ offerCode: true, offerFace: false })).toMatch(/^Lost your phone\?/);
  });

  it('says why there is no authenticator box, and how to get one, when the account has none', () => {
    for (const offerFace of [true, false]) {
      const note = codeBoxNote({ offerCode: false, offerFace });
      expect(note).toContain('No authenticator app is set up on this account');
      expect(note).toContain('Security page');
      expect(note).not.toContain('Lost your phone');
      expect(note).not.toContain('when you turned this on');
    }
  });

  it('points at the camera only when the camera is on the step', () => {
    expect(codeBoxNote({ offerCode: false, offerFace: true })).toContain('camera');
    expect(codeBoxNote({ offerCode: false, offerFace: false })).not.toContain('camera');
  });

  it('is what all four sign-in pages print, with no page keeping its own copy', () => {
    for (const page of ['portal', 'admin', 'hei', 'aquintutor']) {
      const src = readFileSync(`src/pages/${page}/login.astro`, 'utf8');
      expect(src, page).toContain('codeBoxNote(');
      expect(src, page).toContain('codeBoxLabel(');
      expect(src, page).not.toContain('Lost your phone');
    }
  });

  it('looks for a face over several frames on every sign-in page, not one', () => {
    for (const page of ['portal', 'admin', 'hei', 'aquintutor']) {
      const src = readFileSync(`src/pages/${page}/login.astro`, 'utf8');
      expect(src, page).toContain('async function findFace(');
      expect(src, page).not.toContain('new faceapi.TinyFaceDetectorOptions())');
    }
  });
});
