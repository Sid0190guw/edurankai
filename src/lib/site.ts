export const SITE = {
  name: 'EduRankAI',
  domain: 'edurankai.in',
  // THE ADDRESS THE SITE IS SERVED ON. The bare domain answers with a redirect to this one, so every
  // canonical tag, sitemap entry and piece of structured data must name this host: naming the other
  // one told search engines that no page here is the original. src/lib/site-address.test.ts guards it.
  url: 'https://www.edurankai.in',
  // WHAT EDURANKAI IS, in the words every page shares: the default meta description, the Organization
  // and WebSite structured data on every page, the FAQ's answer to "What is EduRankAI?".
  // Owner, 2026-12-22: EduRankAI is working towards artificial superintelligence, and that is the first
  // thing it says. It is said as the long-term objective it is, never as something reached, and the
  // description names only what is open and working today (SAMARTH, HEI). The research is described
  // by what it studies; "foundation model" is no longer used.
  tagline: 'Working towards artificial superintelligence',
  description:
    'EduRankAI is a research, consulting and education organisation based in India, working towards artificial superintelligence as a long-term objective. Its research studies how intelligent systems learn, reason and generalise. SAMARTH, its consulting practice, advises businesses, institutions and governments in every country on strategy, operations, finance, people, technology and engineering, and HEI is building an index of higher education institutions.',
  emails: {
    // General / non-HR contact. hr@ is reserved for careers, applications,
    // offers and HR matters only.
    general: 'connect@edurankai.in',
    hr: 'hr@edurankai.in'
  },
  socials: {
    linkedin: 'https://www.linkedin.com/company/edurankai/'
  },
  copyright: '(c) 2026 EduRankAI - Building for Bharat. Building for the World.'
};

/** The links shown in the institutional header on wide screens, in the order a visitor most often
 *  needs them. Everything else is one click away in the menu (NAV_GROUPS). Careers is a header link
 *  since the owner asked for open positions to be easy to find (2026-12-21); it is a link like the
 *  others, not a call to action. ANANTA is reached through Research. */
export const NAV_PRIMARY = [
  { label: 'SAMARTH', href: '/samarth' },
  { label: 'HEI', href: '/hei' },
  { label: 'Careers', href: '/careers' },
  { label: 'Research', href: '/research' },
  { label: 'Announcements', href: '/announcements' },
  { label: 'About', href: '/about' }
];

export interface NavItem { label: string; href: string; note?: string }
export interface NavGroup { title: string; items: NavItem[] }

/** The full menu, shared by the header panel and the footer. It lists only what is open and working:
 *  the AquinTutor learning platform is not open, so it is not in the menu (owner, 2026-12-22). Its
 *  pages still exist and are reached from the places that describe them. */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Research',
    items: [
      { label: 'Research programme', href: '/research', note: 'The questions, the approach and the long-term objective' },
      { label: 'ANANTA', href: '/research/ananta', note: 'Model programme' },
      { label: 'EVS', href: '/research/evs', note: 'Experimental model programme' },
      { label: 'Announcements', href: '/announcements', note: 'Dated, permanent institutional records' }
    ]
  },
  {
    title: 'Divisions',
    items: [
      { label: 'HEI', href: '/hei', note: 'Holistic Education Index' },
      { label: 'SAMARTH', href: '/samarth', note: 'Management, technology and engineering consulting' },
      { label: 'SAMARTH X', href: '/samarth/x', note: 'Venture building' }
    ]
  },
  {
    title: 'Organisation',
    items: [
      { label: 'About', href: '/about' },
      { label: 'Careers', href: '/careers' },
      { label: 'Events', href: '/events' },
      { label: 'Contact', href: '/contact' },
      { label: 'Policies', href: '/policy' }
    ]
  }
];
