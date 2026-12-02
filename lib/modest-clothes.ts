// Client-safe modestness checks for curated clothes used in onboarding / explore tiles.
// Patterns mirror src/shop-filter.mjs so style-pick images follow the same hard-hide cues as the feed.
// Applied to title + description (feed title-only REVEALING is dress-scoped; tiles must stay modest
// across categories before a shopper has set coverage).

/** Same revealing wording as `src/shop-filter.mjs`. */
export const REVEALING =
  /\b(strapless|spaghetti|one[ -]shoulder|off[ -]the[ -]shoulder|off[ -]shoulder|backless|open[ -]back|low[ -]back|bodycon|plunge|plunging|deep[ -]v|corset|bustier|halter|slip dress|cami(?:sole)? dress|tube dress|bandage dress|mini dress|micro|cut[ -]?outs?|keyhole|high[ -]slit|thigh[ -]slit|side[ -]slit|see[ -]through|sheer|mesh|lingerie|bralette)\b/i;

/** Same party wording as `src/shop-filter.mjs`. */
export const PARTY =
  /\b(party|cocktail|club(?:wear|bing)?|prom|homecoming|going[ -]out|night[ -]out|bachelorette|bridesmaid|birthday dress)\b/i;

const MENS =
  /\b(men'?s|mens|for men|boys'?)\b|[-–|]\s*man\s*(?:$|[-–|])/i;
const WOMENS = /\bwom[ae]n'?s?\b|\bladies\b|\bgirls?\b/i;

const COVERED_SLEEVES = /\b(long[ -]sleeves?|full[ -]sleeves?|long[ -]sleeved|elbow[ -]length|elbow[ -]sleeves?|3\/4|three[ -]quarter)\b/i;
const COVERED_LENGTH = /\b(maxi|midi|floor[ -]length|ankle[ -]length|full[ -]length|abayas?)\b/i;

export type ClothesText = { title: string; description?: string };

function blob(p: ClothesText) {
  return `${p.title} ${p.description || ""}`;
}

export function isMenswearText(p: ClothesText) {
  const t = String(p.title || "");
  return MENS.test(t) && !WOMENS.test(t);
}

/** True when wording matches feed hard-hide revealing / party / menswear cues. */
export function revealingReason(p: ClothesText): string | null {
  if (isMenswearText(p)) return "menswear";
  const text = blob(p);
  if (REVEALING.test(text)) return "revealing";
  if (PARTY.test(text)) {
    const covered = COVERED_SLEEVES.test(text) && COVERED_LENGTH.test(text);
    if (!covered) return "party dress";
  }
  return null;
}

/** Pass when the piece would not be hard-hidden by feed revealing rules. */
export function modestCatalogPass(p: ClothesText) {
  return revealingReason(p) === null;
}

/** Prefer stronger coverage cues when choosing a style tile from labeled clothes. */
export function coverageScore(p: ClothesText) {
  const text = blob(p).toLowerCase();
  let score = 0;
  if (/\b(abaya|jilbab|kaftan|caftan)\b/.test(text)) score += 4;
  if (COVERED_SLEEVES.test(text) || /\blong[ -]sleeve\b/.test(text)) score += 3;
  if (/\b(high[ -]neck(?:line)?|turtle[ -]?neck|mock[ -]neck|funnel[ -]neck)\b/.test(text)) score += 2;
  if (COVERED_LENGTH.test(text)) score += 2;
  if (/\b(opaque|lined|loose|oversized|relaxed|modest)\b/.test(text)) score += 1;
  if (/\b(short[ -]sleeves?|cap[ -]sleeves?|sleeveless)\b/.test(text)) score -= 2;
  // Ignore negated crop phrasing ("without the crop").
  if (/\b(mini|crop(?:ped)?|fitted|bodycon)\b/.test(text) && !/\bwithout(?:\s+\w+){0,3}\s+crop\b/.test(text)) score -= 2;
  return score;
}
