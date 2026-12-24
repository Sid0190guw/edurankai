// The released text of every SUPERSEDED version of a public announcement, exactly as released.
//
// Never edit an entry here. Each one is the text a version was published with, and its SHA-256 is
// recorded in the announcement's `versions` list in public-announcements.ts; the test suite
// recomputes it. To correct a published record, add a new version to the announcement and move the
// text it replaces into this file unchanged.
//
// A version marked `unpublished` has no entry here: its text may no longer be published, so it is
// not kept in the site at all. Its number, date and SHA-256 stay listed with the record.

import type { AnnouncementContent } from './public-announcements';

export const ARCHIVED_VERSIONS: Record<string, Record<number, AnnouncementContent>> = {};

/** The text of a given version: archived if superseded, otherwise null (use the live entry). */
export function archivedContent(slug: string, version: number): AnnouncementContent | null {
  return ARCHIVED_VERSIONS[slug]?.[version] || null;
}
