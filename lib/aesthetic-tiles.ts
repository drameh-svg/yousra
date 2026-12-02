// Style tiles for onboarding + explore: one image per SigLIP aesthetic, chosen from the curated
// clothes catalog (`lib/products.ts`) labeled with that style — not mood boards or stock photos.
import {
  aesthetics,
  aestheticFilterId,
  products,
  type Aesthetic,
  type Product,
} from "./products";
import { coverageScore, modestCatalogPass } from "./modest-clothes";

export type StyleTile = {
  label: Aesthetic;
  id: string;
  slug: string;
  image: string;
  productId: string;
  description: string;
};

const DESCRIPTIONS: Record<Aesthetic, string> = {
  "90s Minimalism": "Clean-cut, understated, tailored",
  "Clean Girl": "Solid basics, soft minimalism",
  Coquette: "Bows, lace, romantic details",
  Earthy: "Organic, warm, botanical",
  Grunge: "Distressed, dark, alternative",
  Streetwear: "Oversized, urban, casual",
  Y2K: "Early-2000s, metallic, playful",
};

function slugFor(label: Aesthetic) {
  return aestheticFilterId[label].replace(/_/g, "-");
}

/** Clothes in the curated dataset labeled with this shopper aesthetic. */
export function labeledClothes(aesthetic: Aesthetic): Product[] {
  return products.filter((p) => p.aesthetic === aesthetic);
}

/** Labeled clothes that also pass onboarding modesty hard-hide cues. */
export function modestLabeledClothes(aesthetic: Aesthetic): Product[] {
  return labeledClothes(aesthetic).filter(modestCatalogPass);
}

/** Best modest, style-labeled piece to represent an aesthetic tile. */
export function pickStyleTileProduct(aesthetic: Aesthetic): Product {
  const pool = modestLabeledClothes(aesthetic);
  if (!pool.length) {
    throw new Error(`No modest labeled clothes for aesthetic ${aesthetic}`);
  }
  return [...pool].sort((a, b) => {
    const byCover = coverageScore(b) - coverageScore(a);
    if (byCover) return byCover;
    return Number(a.id) - Number(b.id);
  })[0];
}

export function styleTile(aesthetic: Aesthetic): StyleTile {
  const product = pickStyleTileProduct(aesthetic);
  return {
    label: aesthetic,
    id: aestheticFilterId[aesthetic],
    slug: slugFor(aesthetic),
    image: product.image,
    productId: product.id,
    description: DESCRIPTIONS[aesthetic],
  };
}

/** Seven onboarding / explore style tiles from labeled modest clothes. */
export const STYLE_TILES: StyleTile[] = aesthetics.map(styleTile);
