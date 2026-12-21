// src/lib/mailplatform/access-notice.ts — WHY somebody cannot use a mail screen, in words.
//
// Pure: no database and no request, so every sentence can be tested.
//
// Three situations were one sentence on screen, "This account is not a member of a mail organization",
// and for the owner of the company it was false. They need different actions from different people:
//
//   not_set_up   the tables are not on this database     somebody runs a SQL file
//   unreadable   the database could not be read          try again
//   no_role      it answered, and there is no role       somebody adds this person
//
// "Not a member" is a statement about a person, so it is only ever said after a read that worked.

/** Creates the organizations, members, mailboxes, aliases and domains tables. */
export const PLATFORM_SQL_FILE = 'db/mail-platform-schema.sql';
/** Adds what the mailbox and domain screens need on top. Run second. */
export const DOMAINS_SQL_FILE = 'src/lib/mailplatform/domains/domains-schema.sql';

/** What a failed read of the mail tables means. */
export type MailReadFailure = 'not_set_up' | 'unreadable';

/**
 * Missing table (42P01) or missing column (42703) means the SQL has not been run. Everything else,
 * including a timeout, means we do not know.
 *
 * The text is checked as well because the store rethrows errors with the reason and without the code.
 */
export function classifyMailReadError(e: any): MailReadFailure {
  const code = String(e?.cause?.code || e?.code || '');
  if (code === '42P01' || code === '42703') return 'not_set_up';
  const text = String(e?.cause?.message || e?.message || e || '');
  return /\b(relation|column) .+ does not exist/i.test(text) ? 'not_set_up' : 'unreadable';
}

export type MailAccessProblem =
  | { state: 'anonymous' }
  | { state: 'no_role' }
  | { state: 'not_set_up'; error: string }
  | { state: 'unreadable'; error: string };

export interface MailNotice {
  title: string;
  text: string;
  /** SQL files to run, in order. Empty when there is nothing to run. */
  files: string[];
  /** The database's own words, for whoever has to fix it. Empty when there are none. */
  detail: string;
}

/** The notice for somebody who could not be let in. */
export function accessNotice(problem: MailAccessProblem): MailNotice {
  if (problem.state === 'not_set_up') {
    return {
      title: 'The mail platform has not been set up yet.',
      text: 'Its database tables are missing, so nothing on this page can be shown or saved. This is not about your account. Run these files on the database in this order, then reload this page.',
      files: [PLATFORM_SQL_FILE, DOMAINS_SQL_FILE],
      detail: problem.error,
    };
  }
  if (problem.state === 'unreadable') {
    return {
      title: 'This page could not be loaded.',
      text: 'The database could not be read, so your access could not be checked. Nothing has changed. Try again in a few minutes.',
      files: [],
      detail: problem.error,
    };
  }
  if (problem.state === 'anonymous') {
    return { title: 'You are not signed in.', text: 'Sign in again, then come back to this page.', files: [], detail: '' };
  }
  return {
    title: 'You do not have a role in a mail organization.',
    text: 'Ask the super administrator to add you. They can do it from Mail, then Tenants and teams.',
    files: [],
    detail: '',
  };
}

/** The notice for somebody who was let in, when the page's own data could not be read. `what` starts the title. */
export function loadNotice(what: string, e: any): MailNotice {
  const detail = String(e?.cause?.message || e?.message || e || 'unknown error');
  if (classifyMailReadError(e) === 'not_set_up') {
    return {
      title: what + ' cannot be shown yet.',
      text: 'Some mail tables are missing on this database. Run these files on it in this order, then reload this page. They are safe to run again.',
      files: [PLATFORM_SQL_FILE, DOMAINS_SQL_FILE],
      detail,
    };
  }
  return {
    title: what + ' could not be loaded.',
    text: 'The database could not be read, so this page does not know what you have. Nothing has changed. Try again in a few minutes.',
    files: [],
    detail,
  };
}
