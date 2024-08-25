export interface VariantAxis {
  type: 'edition' | 'size' | 'one';
  values: string[];
}

export interface ProductSeed {
  name: string;
  brand: string;
  description: string;
  attributes: Record<string, unknown>;
  basePrice: number;
  compareAtPrice?: number;
  imageUrls: string[];
  axis: VariantAxis;
}

export interface SubcategorySeed {
  name: string;
  products: ProductSeed[];
}

export interface CategorySeed {
  name: string;
  description: string;
  children: SubcategorySeed[];
}

const sizes = (...values: string[]): VariantAxis => ({ type: 'size', values });
const editions = (...values: string[]): VariantAxis => ({ type: 'edition', values });
const teeSizes: VariantAxis = sizes('S', 'M', 'L', 'XL', '2XL');
const oneSize: VariantAxis = { type: 'one', values: ['One Size'] };

/** Curated Unsplash apparel stills — graphic tees, fits, and print-shop vibes. */
const img = {
  whiteTee: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=900&h=1200&q=80',
  blackTee: 'https://images.unsplash.com/photo-1583743814966-8936f5b7be1a?auto=format&fit=crop&w=900&h=1200&q=80',
  graphicFront: 'https://images.unsplash.com/photo-1576566588028-4147f3842f27?auto=format&fit=crop&w=900&h=1200&q=80',
  printDetail: 'https://images.unsplash.com/photo-1503341504253-dff4815485f1?auto=format&fit=crop&w=900&h=1200&q=80',
  foldedStack: 'https://images.unsplash.com/photo-1562157873-818bc0726f68?auto=format&fit=crop&w=900&h=1200&q=80',
  flatBlack: 'https://images.unsplash.com/photo-1618354691373-d851c5c3a990?auto=format&fit=crop&w=900&h=1200&q=80',
  colorPop: 'https://images.unsplash.com/photo-1554568218-0f1715e72254?auto=format&fit=crop&w=900&h=1200&q=80',
  vintageWash: 'https://images.unsplash.com/photo-1622445275463-afa2ab738c34?auto=format&fit=crop&w=900&h=1200&q=80',
  hangingRack: 'https://images.unsplash.com/photo-1489987707025-afc232f7ea0f?auto=format&fit=crop&w=900&h=1200&q=80',
  streetFit: 'https://images.unsplash.com/photo-1571945158287-ea73a6dc0b4a?auto=format&fit=crop&w=900&h=1200&q=80',
  softStack: 'https://images.unsplash.com/photo-1529374255404-311a2a4f1fd9?auto=format&fit=crop&w=900&h=1200&q=80',
  pastelTee: 'https://images.unsplash.com/photo-1596755094514-f87e34085bdc?auto=format&fit=crop&w=900&h=1200&q=80',
  modelBlack: 'https://images.unsplash.com/photo-1586790170083-2f9ceadc732d?auto=format&fit=crop&w=900&h=1200&q=80',
  whiteGraphic: 'https://images.unsplash.com/photo-1622470953794-aa9c70b0fb9d?auto=format&fit=crop&w=900&h=1200&q=80',
  rackClose: 'https://images.unsplash.com/photo-1441984904996-e0b692d0929a?auto=format&fit=crop&w=900&h=1200&q=80',
  studioPose: 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=900&h=1200&q=80',
  denimLayer: 'https://images.unsplash.com/photo-1551028719-00167b16eac5?auto=format&fit=crop&w=900&h=1200&q=80',
  neonStreet: 'https://images.unsplash.com/photo-1523398002811-999ca8dec234?auto=format&fit=crop&w=900&h=1200&q=80',
  softWhite: 'https://images.unsplash.com/photo-1581655353564-df123a1eb820?auto=format&fit=crop&w=900&h=1200&q=80',
  hero: 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=1800&h=1100&q=80',
};

export const HERO_IMAGE = img.hero;

export const CATALOG: CategorySeed[] = [
  {
    name: 'New Drops',
    description: 'Fresh screenprints that just left the press.',
    children: [
      {
        name: 'Limited Runs',
        products: [
          {
            name: 'Signal Fade Tee',
            brand: 'Inkmark',
            description:
              'Heavyweight cotton with a distressed signal-wave graphic. Soft hand feel, cracked ink on purpose — looks broken-in on day one.',
            attributes: {
              fit: 'Relaxed',
              fabric: '100% cotton, 220gsm',
              print: 'Water-based ink',
              care: 'Wash cold, inside out',
            },
            basePrice: 3800,
            compareAtPrice: 4400,
            imageUrls: [img.graphicFront, img.printDetail, img.streetFit],
            axis: teeSizes,
          },
          {
            name: 'Night Market Script',
            brand: 'Pressroom',
            description:
              'Brush-script front hit over a charcoal blank. Midweight jersey that drapes clean without feeling stiff.',
            attributes: {
              fit: 'Boxy',
              fabric: '100% cotton, 200gsm',
              print: 'Plastisol',
              care: 'Wash cold, hang dry',
            },
            basePrice: 3600,
            imageUrls: [img.blackTee, img.flatBlack, img.modelBlack],
            axis: teeSizes,
          },
          {
            name: 'Acid Grid Overlay',
            brand: 'Inkmark',
            description:
              'Neon grid overprint on bone white. Built for people who treat a tee like a billboard.',
            attributes: {
              fit: 'Oversized',
              fabric: 'Cotton / polyester blend',
              print: 'Discharge + puff accent',
              care: 'Wash cold, tumble low',
            },
            basePrice: 4200,
            imageUrls: [img.whiteGraphic, img.whiteTee, img.softWhite],
            axis: teeSizes,
          },
        ],
      },
      {
        name: 'Collabs',
        products: [
          {
            name: 'Studio Stamp Collab',
            brand: 'Forge & Thread',
            description:
              'Shared drop with Forge & Thread — rubber-stamp art across the chest, tonal sleeve mark, and a woven neck label.',
            attributes: {
              fit: 'Classic',
              fabric: '100% organic cotton',
              print: 'Soy ink',
              care: 'Wash cold, line dry',
            },
            basePrice: 4500,
            imageUrls: [img.softStack, img.foldedStack, img.hangingRack],
            axis: teeSizes,
          },
          {
            name: 'Block Party Split Dye',
            brand: 'Pressroom',
            description:
              'Split-dye blank with a bold block graphic that lands half on each color field. No two pieces dye exactly alike.',
            attributes: {
              fit: 'Relaxed',
              fabric: '100% cotton, garment dyed',
              print: 'Screenprint',
              care: 'Wash separately first few times',
            },
            basePrice: 4800,
            compareAtPrice: 5400,
            imageUrls: [img.colorPop, img.pastelTee, img.neonStreet],
            axis: teeSizes,
          },
        ],
      },
    ],
  },
  {
    name: 'Classics',
    description: 'Everyday graphics that stick around after the hype cycle.',
    children: [
      {
        name: 'Essentials',
        products: [
          {
            name: 'Ink Logo Core Tee',
            brand: 'Inkmark',
            description:
              'Our house mark, centered and small. Soft ring-spun cotton for daily rotation — no drama, just a clean graphic.',
            attributes: {
              fit: 'Classic',
              fabric: '100% ring-spun cotton',
              print: 'Water-based',
              care: 'Machine wash cold',
            },
            basePrice: 2800,
            compareAtPrice: 3200,
            imageUrls: [img.whiteTee, img.softWhite, img.foldedStack],
            axis: teeSizes,
          },
          {
            name: 'Halftone Portrait Tee',
            brand: 'Pressroom',
            description:
              'Big chest halftone portrait that reads from across the room. Dense black ink on a washed blank.',
            attributes: {
              fit: 'Relaxed',
              fabric: '100% cotton, pigment wash',
              print: 'Halftone screen',
              care: 'Wash inside out',
            },
            basePrice: 3400,
            imageUrls: [img.printDetail, img.vintageWash, img.streetFit],
            axis: teeSizes,
          },
        ],
      },
      {
        name: 'Vintage Washes',
        products: [
          {
            name: 'Sunfade Tour Tee',
            brand: 'Inkmark',
            description:
              'Soft mineral wash with a faded tour-style back print. Feels like it lived in a thrift bin for a decade — without the mystery stains.',
            attributes: {
              fit: 'Boxy',
              fabric: '100% cotton, mineral wash',
              print: 'Soft-hand plastisol',
              care: 'Wash cold, tumble low',
            },
            basePrice: 3600,
            imageUrls: [img.vintageWash, img.denimLayer, img.rackClose],
            axis: teeSizes,
          },
        ],
      },
    ],
  },
  {
    name: 'Heavyweight',
    description: 'Thicker blanks for colder mornings and louder graphics.',
    children: [
      {
        name: 'Boxy Cuts',
        products: [
          {
            name: 'Press Plate Box Tee',
            brand: 'Inkmark',
            description:
              'Square silhouette, dropped shoulders, and a full-front press-plate graphic. 280gsm blank that holds shape after washes.',
            attributes: {
              fit: 'Boxy oversized',
              fabric: '100% cotton, 280gsm',
              print: 'High-opacity plastisol',
              care: 'Wash cold, reshape hang dry',
            },
            basePrice: 5200,
            imageUrls: [img.flatBlack, img.blackTee, img.studioPose],
            axis: teeSizes,
          },
          {
            name: 'Crosshair Pocket Tee',
            brand: 'Forge & Thread',
            description:
              'Left-chest crosshair mark plus a quiet back print. Pocket optional — this cut skips the pocket for a cleaner front.',
            attributes: {
              fit: 'Relaxed',
              fabric: 'Cotton / hemp blend',
              print: 'Water-based',
              care: 'Wash cold',
            },
            basePrice: 4900,
            imageUrls: [img.modelBlack, img.hangingRack, img.rackClose],
            axis: teeSizes,
          },
        ],
      },
      {
        name: 'Statement Prints',
        products: [
          {
            name: 'City Grid Wrap Tee',
            brand: 'Pressroom',
            description:
              'Wraparound city-grid art that continues onto the sleeves. Heavy blank, loud print — size up if you want the drape.',
            attributes: {
              fit: 'Oversized',
              fabric: '100% cotton, 260gsm',
              print: 'Multi-screen wrap',
              care: 'Wash inside out, cold',
            },
            basePrice: 5600,
            compareAtPrice: 6200,
            imageUrls: [img.neonStreet, img.graphicFront, img.streetFit],
            axis: teeSizes,
          },
          {
            name: 'Blank Canvas Pack',
            brand: 'Inkmark',
            description:
              'Three unprinted heavyweight blanks in bone, ink, and slate — for DIY printers or anyone who wants a quiet tee that still feels premium.',
            attributes: {
              fit: 'Classic',
              fabric: '100% cotton, 240gsm',
              print: 'None (blank)',
              care: 'Wash before first wear',
            },
            basePrice: 6400,
            imageUrls: [img.softStack, img.foldedStack, img.whiteTee],
            axis: editions('Bone / Ink / Slate'),
          },
        ],
      },
    ],
  },
];

export type CustomerKind = 'credential' | 'google' | 'invited';

export interface CustomerSeed {
  firstName: string;
  lastName: string;
  kind: CustomerKind;
  city: string;
  region: string;
  country: string;
}

export const CUSTOMERS: CustomerSeed[] = [
  { firstName: 'Olivia', lastName: 'Bennett', kind: 'credential', city: 'Brooklyn', region: 'NY', country: 'US' },
  { firstName: 'Liam', lastName: 'Carter', kind: 'credential', city: 'Austin', region: 'TX', country: 'US' },
  { firstName: 'Sophia', lastName: 'Nguyen', kind: 'google', city: 'San Jose', region: 'CA', country: 'US' },
  { firstName: 'Noah', lastName: 'Patel', kind: 'credential', city: 'Chicago', region: 'IL', country: 'US' },
  { firstName: 'Emma', lastName: 'Rodriguez', kind: 'credential', city: 'Denver', region: 'CO', country: 'US' },
  { firstName: 'James', lastName: 'O’Connor', kind: 'google', city: 'Boston', region: 'MA', country: 'US' },
  { firstName: 'Ava', lastName: 'Thompson', kind: 'credential', city: 'Seattle', region: 'WA', country: 'US' },
  { firstName: 'William', lastName: 'Hughes', kind: 'credential', city: 'Portland', region: 'OR', country: 'US' },
  { firstName: 'Isabella', lastName: 'Rossi', kind: 'invited', city: 'Miami', region: 'FL', country: 'US' },
  { firstName: 'Ethan', lastName: 'Walsh', kind: 'invited', city: 'Nashville', region: 'TN', country: 'US' },
];

export const STREETS = [
  '120 Greenpoint Ave',
  '48 Larkspur Lane',
  '900 Cedar Street',
  '17 Marlow Court',
  '231 Harbor View',
  '64 Sutton Place',
  '512 Birchwood Rd',
  '8 Kingfisher Way',
];

export const REVIEW_TITLES = [
  'Print quality is sharp',
  'Soft after one wash',
  'True to size for me',
  'My new daily tee',
  'Graphic held up great',
  'Feels like a real blank',
];

export const REVIEW_BODIES = [
  'Arrived folded clean with no ink cracks out of the bag. The soft-hand print feels good against the chest.',
  'Sized up for a boxier look and it drapes exactly how I wanted. Shipping was quick.',
  'Wash instructions were spot on — graphic still looks crisp after a few cold washes.',
  'Heavyweight without feeling like cardboard. Already wearing it on repeat.',
  'Packaging was solid and the neck label did not itch. Will grab the next drop.',
];
