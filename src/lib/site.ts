export const SITE = {
  name: 'EduRankAI',
  domain: 'edurankai.in',
  // THE ADDRESS THE SITE IS SERVED ON. The bare domain answers with a redirect to this one, so every
  // canonical tag, sitemap entry and piece of structured data must name this host: naming the other
  // one told search engines that no page here is the original. src/lib/site-address.test.ts guards it.
  url: 'https://www.edurankai.in',
  tagline: 'Research into intelligence',
  description:
    'EduRankAI is a research and engineering organisation in India. It studies how intelligent systems learn, reason and generalise, builds foundation models to test what it finds, and pursues artificial superintelligence as a long-term scientific objective.',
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

/** The links shown in the institutional header on wide screens. Everything else is one click away
 *  in the menu (NAV_GROUPS). Recruitment is deliberately not a header button: it is one destination
 *  among several, not the call to action of every page. */
export const NAV_PRIMARY = [
  { label: 'Research', href: '/research' },
  { label: 'ANANTA', href: '/research/ananta' },
  { label: 'Announcements', href: '/announcements' },
  { label: 'HEI', href: '/hei' },
  { label: 'SAMARTH', href: '/samarth' },
  { label: 'About', href: '/about' }
];

export interface NavItem { label: string; href: string; note?: string }
export interface NavGroup { title: string; items: NavItem[] }

/** The full menu, shared by the header panel and the footer. */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Research',
    items: [
      { label: 'Research programme', href: '/research', note: 'The questions, the approach and the long-term objective' },
      { label: 'ANANTA', href: '/research/ananta', note: 'Foundation model programme' },
      { label: 'EVS', href: '/research/evs', note: 'Experimental model programme' },
      { label: 'Announcements', href: '/announcements', note: 'Dated, permanent institutional records' }
    ]
  },
  {
    title: 'Divisions',
    items: [
      { label: 'HEI', href: '/hei', note: 'Holistic Education Index' },
      { label: 'SAMARTH', href: '/samarth', note: 'Consulting, research and engineering' },
      { label: 'SAMARTH X', href: '/samarth/x', note: 'Venture building' },
      { label: 'AquinTutor', href: '/aquintutor', note: 'Learning platform' }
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
