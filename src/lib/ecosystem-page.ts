// WHAT /ecosystem NEEDS BESIDE THE VENTURE LIST ITSELF.
import { withDbTimeout } from '@/lib/db-timeout';
import { PRODUCT_DOMAINS, domainForProduct } from '@/lib/product-domains';
import {
  SAMARTH_PRODUCT, VENTURE_COPY,
  ensureAkashaQProduct, ensureSamarthProduct, ensureVentureCopy, ensureVisvambharaProduct,
} from '@/lib/products-seed';

/**
 * Every slug a venture is known by. Asking for the open-role counts of all of them lets that read go
 * out at the same time as the venture list, instead of waiting for the list to say what to count.
 */
export const VENTURE_SLUGS = PRODUCT_DOMAINS.flatMap((d) => [d.slug, ...d.aliases]);

/**
 * The open roles of one listed venture, out of the counts for VENTURE_SLUGS. A slug that is not in
 * there (an admin can add a row with any slug) still gets the roles of the team that builds it.
 */
export function openRolesFor(slug: string, counts: Record<string, number>): number {
  const main = VENTURE_SLUGS.includes(slug) ? null : domainForProduct(slug);
  return (counts[slug] || 0) + (main ? counts[main.slug] || 0 : 0);
}

// The ventures whose rows are written from code (src/lib/products-seed.ts).
const BUILT_IN: Array<{ slugs: string[]; add: () => Promise<void> }> = [
  { slugs: ['visvambhara'], add: ensureVisvambharaProduct },
  { slugs: ['akasha-q'], add: ensureAkashaQProduct },
  { slugs: [SAMARTH_PRODUCT.slug], add: ensureSamarthProduct },
  { slugs: VENTURE_COPY.map((v) => v.slug), add: ensureVentureCopy },
];

let tried = false;

/**
 * Write the built-in ventures that are not in the list yet: a new database, or a venture that came
 * with this deployment. True means "read the list again".
 *
 * AFTER THE LIST IS READ, NOT BEFORE. These are six statements. Sent first, one after another, they
 * held a visitor six times over whenever the database was not answering. Sent after, a full list
 * costs nothing and a list that could not be read never gets here.
 *
 * At most once per server: a venture an admin has hidden is missing from the list too, and would
 * otherwise be written again on every view.
 */
export async function addMissingVentures(listed: string[], ms: number = 2000): Promise<boolean> {
  const missing = BUILT_IN.filter((v) => v.slugs.some((slug) => !listed.includes(slug)));
  if (tried || missing.length === 0) return false;
  tried = true;
  // `cosmetic`: two seconds is shorter than some healthy answers, so it is no evidence of an outage.
  return withDbTimeout(Promise.all(missing.map((v) => v.add())), 'ecosystem.addMissing', ms, { cosmetic: true })
    .then(() => true, () => false);
}
