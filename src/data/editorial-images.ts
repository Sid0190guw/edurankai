// The editorial photograph library: every photograph a public page shows, with its licence.
//
// WHERE THESE COME FROM. Each one is a freely licensed file on Wikimedia Commons (public domain or a
// Creative Commons licence that allows commercial use with attribution). They are downloaded once,
// cropped where noted, resized and stored in public/images/editorial as WebP at 640, 1100 and 1800
// pixels wide, so no visitor's browser asks a third party for them.
//
// THE RULES THIS FILE ENFORCES BY BEING THE ONLY PLACE A PHOTOGRAPH IS DECLARED:
//  - Every image carries its author, licence and source, and /image-credits lists all of them.
//    The licences require that attribution; a photograph used without an entry here is a breach.
//  - Every caption says what the photograph actually shows. None of these is an EduRankAI
//    building, laboratory, employee or project, and no caption may suggest otherwise.
//  - A photograph showing a company name or logo is not used at all (two otherwise good candidates
//    were rejected for exactly that: a turbine with its maker's name cast on the casing and an
//    instrument with its manufacturer's badge).
//  - One photograph, one meaning. The same image is not reused across unrelated subjects.

export interface EditorialImage {
  key: string;
  /** What a screen reader says. Describes the picture, not the page it sits on. */
  alt: string;
  /** What the photograph shows, in the words the page prints under it. */
  caption: string;
  /** Width / height of the stored files. Sets the box before the image loads, so nothing jumps. */
  ratio: number;
  /** CSS object-position when the image is cropped by its frame. */
  focus?: string;
  /** A flat colour close to the image, shown while it loads. */
  tone: string;
  credit: { author: string; license: string; licenseUrl: string; source: string; changes: string };
}

export const IMAGE_WIDTHS = [640, 1100, 1800] as const;

const RESIZED = 'Resized and converted to WebP.';
const CROPPED = 'Cropped, resized and converted to WebP.';

export const EDITORIAL_IMAGES = {
  library: {
    key: 'library',
    alt: 'A long public reading room with cast-iron arches, rows of wooden desks and green reading lamps.',
    caption: 'The reading room of a public library in Paris.',
    ratio: 1.5059, focus: 'center 40%', tone: '#8a5a3a',
    credit: { author: 'Marie-Lan Nguyen', license: 'CC BY 2.0 FR', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/fr/deed.en', source: 'https://commons.wikimedia.org/wiki/File:Salle_de_lecture_Bibliotheque_Sainte-Genevieve_n03.jpg', changes: RESIZED },
  },
  'hei-chandigarh': {
    key: 'hei-chandigarh',
    alt: 'A modernist university building with a folded concrete roof, reflected in a still pool.',
    caption: 'University architecture in Chandigarh, India.',
    ratio: 1.3333, focus: 'center 45%', tone: '#8d8a82',
    credit: { author: 'UnpetitproleX', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:Gandhi_Bhawan,_Chandigarh.jpg', changes: RESIZED },
  },
  'hei-ahmedabad': {
    key: 'hei-ahmedabad',
    alt: 'A university building rising above a dense green arboretum.',
    caption: 'A university campus and arboretum in Ahmedabad, India.',
    ratio: 1.5, focus: 'center 35%', tone: '#6f7d58',
    credit: { author: 'Timothy A. Gonsalves', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', source: 'https://commons.wikimedia.org/wiki/File:University_Centre_Arboretum_SE_Ahmedabad_India_Jul22_A7C_02104.jpg', changes: RESIZED },
  },
  blackboard: {
    key: 'blackboard',
    alt: 'A young pupil, seen from behind, reaching up to write a sum on a chalk blackboard.',
    caption: 'Arithmetic at a primary school blackboard in Praia, Cape Verde. Archival photograph.',
    ratio: 1.5099, focus: 'center 30%', tone: '#5a5a58',
    credit: { author: 'UNESCO / Dominique Roger', license: 'CC BY-SA 3.0 IGO', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/igo/deed.en', source: 'https://commons.wikimedia.org/wiki/File:Primary_school_students,_Praia_-_UNESCO_-_PHOTO0000000547_0001.tiff', changes: 'Archive caption strip and border cropped; resized and converted to WebP.' },
  },
  correlator: {
    key: 'correlator',
    alt: 'Tall cabinets of computing hardware lit by rows of small green lights.',
    caption: 'The correlator of a radio observatory, which combines the signals of many antennas into one measurement.',
    ratio: 1.3681, focus: 'center center', tone: '#2a3026',
    credit: { author: 'ESO', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0', source: 'https://commons.wikimedia.org/wiki/File:Wide-angle_view_of_the_ALMA_correlator_(eso1253a).tiff', changes: CROPPED },
  },
  port: {
    key: 'port',
    alt: 'The silhouettes of container cranes against an orange evening sky over a harbour.',
    caption: 'Container cranes at a seaport at sunset.',
    ratio: 1.606, focus: 'center 55%', tone: '#7a4a2a',
    credit: { author: 'Usien', license: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0', source: 'https://commons.wikimedia.org/wiki/File:HH_Hafen_Kontainerbruecken_Sonnenuntergang_2015-03-23_19-55-39_-_0045.JPG', changes: RESIZED },
  },
  'lecture-room': {
    key: 'lecture-room',
    alt: 'An empty lecture room with long wooden benches facing a blackboard on a green wall.',
    caption: 'A lecture room in Paris.',
    ratio: 1.5053, focus: 'center 40%', tone: '#5d6a55',
    credit: { author: 'Marie-Lan Nguyen', license: 'CC BY 2.5', licenseUrl: 'https://creativecommons.org/licenses/by/2.5', source: 'https://commons.wikimedia.org/wiki/File:Grande_salle_ENC_n1.jpg', changes: RESIZED },
  },
  brahmaputra: {
    key: 'brahmaputra',
    alt: 'A small boat on a wide river at sunset, under a sky of broken cloud.',
    caption: 'Sunset on the Brahmaputra.',
    ratio: 1.7729, focus: 'center 50%', tone: '#3a3128',
    credit: { author: 'পৱন বৰ্মন', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0', source: 'https://commons.wikimedia.org/wiki/File:Sunset_on_the_Brahmaputra_River.jpg', changes: RESIZED },
  },
  breadboard: {
    key: 'breadboard',
    alt: 'Red and black multimeter probes measuring a small circuit built on a breadboard.',
    caption: 'Measuring a circuit on a breadboard.',
    ratio: 1.3333, focus: 'center center', tone: '#6b4a32',
    credit: { author: 'Zeroping', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0', source: 'https://commons.wikimedia.org/wiki/File:Multimeter_probes_on_breadboard.jpg', changes: RESIZED },
  },
} satisfies Record<string, EditorialImage>;

export type EditorialImageKey = keyof typeof EDITORIAL_IMAGES;

export function editorialImage(key: EditorialImageKey): EditorialImage {
  return EDITORIAL_IMAGES[key];
}

export function imageSrc(key: string, width: number): string {
  return '/images/editorial/' + key + '-' + width + '.webp';
}

export function imageSrcset(key: string): string {
  return IMAGE_WIDTHS.map((w) => imageSrc(key, w) + ' ' + w + 'w').join(', ');
}

/** The credit line printed under a photograph: "Photo: <author>, <licence>". */
export function creditLine(img: EditorialImage): string {
  return 'Photo: ' + img.credit.author + ', ' + img.credit.license;
}

export const ALL_EDITORIAL_IMAGES: readonly EditorialImage[] = Object.values(EDITORIAL_IMAGES);
