// Seven shopper aesthetics only. Old six-set / legacy tags are not accepted or remapped.
// Aesthetic FILTERING uses Gemini/Claude vision `styles[]` (guided by labeled exemplars), with brand-backed Serper as backup.

export const CLASSIFIER_STYLES = ['90s_minimalism','clean_girl','coquette','earthy','grunge','streetwear','y2k'];
export const AESTHETICS = CLASSIFIER_STYLES;

export const STYLE_LABELS = {
  '90s_minimalism': '90s Minimalism',
  clean_girl: 'Clean Girl',
  coquette: 'Coquette',
  earthy: 'Earthy',
  grunge: 'Grunge',
  streetwear: 'Streetwear',
  y2k: 'Y2K',
};

/** Slug / display forms of the seven only. */
const ALIASES = {
  '90s': '90s_minimalism',
  '90s-minimalism': '90s_minimalism',
  '90s minimalism': '90s_minimalism',
  'clean-girl': 'clean_girl',
  cleangirl: 'clean_girl',
  'clean girl': 'clean_girl',
};

// Soft text cues for taste features when no classifier ranks exist — NOT for style gates.
const cue = phrases => new RegExp(`\\b(?:${phrases.join('|')})\\b`);
const CUES = {
  y2k: cue(['y2k','metallic','iridescent','holographic','rhinestones?','bedazzled','butterfly','velour','baby tee','low[- ]rise','cyber','futuristic','chrome','mesh top','cargo','jorts','racing jacket','star detail','maxi denim']),
  coquette: cue(['coquette','cottagecore','fairy','puff[- ]sleeves?','ruffled?','ruffles','frill(?:ed|s|y)?','lace','floral','fluffy','fuzzy','tulle','organza','smock(?:ed|ing)?','broderie','eyelet','pastel','ditsy','prairie','bow detail']),
  '90s_minimalism': cue(['90s','nineties','slip dress','satin slip','blazer','tailored','structured','minimalist','column dress','monochrome','pinstripe','trench']),
  clean_girl: cue(['clean girl','ribbed','basic','essentials?','everyday','jersey','modal','neutral','oat','stone','ecru','cream','blush','effortless','soft knit','lounge','relaxed fit']),
  grunge: cue(['grunge','punk','goth(?:ic)?','edgy','buckles?','grommets?','distressed','patchwork','asymmetric(?:al)?','corset','leather','studded','band tee','dark academia']),
  earthy: cue(['earthy','linen','terracotta','rust','olive','moss','sand','corduroy','suede','botanical','embroidered','embroidery','folk','crochet','knit','paisley','tiered','70s|1970s','turquoise','orange','natural fabric','organic cotton','khaki','camel','tan']),
  streetwear: cue(['streetwear','hoodie','baggy','oversized graphic','skate','urban casual','cargo pant']),
};
const styleCache = new WeakMap();

export function normalizeStyle(value) {
  const s = String(value || '').toLowerCase().trim().replace(/\s+/g, ' ');
  if (!s) return [];
  const snake = s.replace(/[-\s]+/g, '_');
  if (CLASSIFIER_STYLES.includes(snake)) return [snake];
  if (ALIASES[s]) return [ALIASES[s]];
  if (ALIASES[snake]) return [ALIASES[snake]];
  return [];
}
export const normalizeStyles = list => [...new Set((list || []).flatMap(normalizeStyle))];

export function classifierStyle(value) {
  const mapped = normalizeStyle(value)[0];
  return CLASSIFIER_STYLES.includes(mapped) ? mapped : null;
}
export const isClassifierStyle = value => !!classifierStyle(value);

export function inferAesthetics(text) {
  const t = String(text || '').toLowerCase();
  return CLASSIFIER_STYLES.filter(a => CUES[a]?.test(t));
}

/**
 * Aesthetic tags for taste ranking and badges. Prefer vision/curated `styles[]`; else text cues.
 * Hard gate when a shopper selects a style filter lives in styleFilterMatch (vision styles + brand backup).
 */
export function productAesthetics(p) {
  if (p && typeof p === 'object' && styleCache.has(p)) return styleCache.get(p);
  const tagged = normalizeStyles(p?.styles);
  const out = tagged.length ? tagged : inferAesthetics(`${p?.title || ''} ${p?.description || ''}`);
  if (p && typeof p === 'object') styleCache.set(p, out);
  return out;
}

export const COLOR_FAMILIES = ['black','white','gray','brown','beige','cream','green','blue','navy','pink','red','purple','yellow','orange'];
const SHADES = {
  black:/\b(black|jet|onyx|ebony)\b/, white:/\b(white|ivory|off[- ]white|snow|optic white)\b/, gray:/\b(gr[ae]y|charcoal|slate|silver|heather|ash|graphite)\b/,
  brown:/\b(brown|chocolate|coffee|mocha|espresso|chestnut|cognac|tan|camel|caramel|rust|terracotta|toffee)\b/,
  beige:/\b(beige|taupe|sand|oat(meal)?|khaki|nude|stone|ecru|mushroom|latte|biscuit|champagne|camel|tan)\b/,
  cream:/\b(cream|ivory|ecru|vanilla|bone|off[- ]white)\b/,
  green:/\b(green|olive|sage|emerald|mint|khaki|moss|forest|pistachio|jade|hunter|teal)\b/,
  blue:/\b(blue|navy|denim|cobalt|azure|sky|baby blue|teal|indigo|royal|powder blue|turquoise)\b/,
  navy:/\b(navy|midnight|dark blue)\b/,
  pink:/\b(pink|blush|rose|fuchsia|magenta|dusty rose|salmon|coral|mauve)\b/,
  red:/\b(red|burgundy|maroon|wine|crimson|scarlet|oxblood|cherry|brick)\b/,
  purple:/\b(purple|lavender|lilac|violet|plum|mauve|eggplant|aubergine|grape)\b/,
  yellow:/\b(yellow|mustard|lemon|butter|gold(en)?|ochre|canary)\b/,
  orange:/\b(orange|tangerine|peach|apricot|coral|burnt orange|rust)\b/,
};
export function colorFamilies(list) {
  const out = new Set();
  for (const raw of list || []) { const c = String(raw).toLowerCase(); for (const [family, re] of Object.entries(SHADES)) if (re.test(c)) out.add(family); }
  return [...out];
}

export const CATEGORY_ALIASES = {dress:'dress',dresses:'dress',skirt:'skirt',skirts:'skirt',top:'top',tops:'top',blouse:'top',blouses:'top',
  pants:'pants',trousers:'pants',outerwear:'outerwear',coats:'outerwear',jackets:'outerwear',abaya:'abaya',abayas:'abaya'};
export const normalizeCategory = value => CATEGORY_ALIASES[String(value || '').toLowerCase().trim()] || null;
const ABAYA = /\b(abaya|abayas|jilbab|jilbaab|kaftan|caftan|jalabiya|jalabiyah|khimar dress|thobe)\b/i;
export const isAbaya = p => ABAYA.test(`${p?.title || ''} ${p?.description || ''}`) && ['dress','outerwear','unknown',undefined,null,''].includes(p?.category);

export const AESTHETIC_SEARCH = {
  y2k: 'y2k baggy baby tee',
  coquette: 'lace floral soft pink',
  '90s_minimalism': 'minimalist tailored',
  clean_girl: 'light neutral basic',
  grunge: 'black grunge',
  earthy: 'earthy paisley crochet tiered',
  streetwear: 'streetwear oversized',
};
