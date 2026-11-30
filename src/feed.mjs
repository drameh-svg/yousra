import { DEFAULT_FEED_BRANDS, CATEGORY_NOUNS, feedSearch, brandSearch, starterSearch } from './queries.mjs';
import { hiddenForEveryone } from './shop-filter.mjs';
import {checkAvailability,displayable} from './stock.mjs';
import {curatedProducts} from './curated.mjs';
import {store} from './store.mjs';
import {discover,analyzeStored,analysisConcurrency} from './discovery.mjs';
import {discoveryProvider} from './claude.mjs';
import {rankProducts,preferenceWeights} from './rank.mjs';
import {onboarding,sampleProducts} from './seed.mjs';
import {config,hash,id,now,HttpError} from './util.mjs';
import {background} from './background.mjs';
import {normalizeStyles,classifierStyle,isClassifierStyle} from './taxonomy.mjs';
import {strictStock} from './stock.mjs';
import {classifyStyleBatch,styleWorkerConfigured,shouldClassify,enqueueStyleClassification} from './style-classifier.mjs';
import {styleBrandNames,discoverAestheticExtras} from './aesthetic-sources.mjs';

export const feedInteractions=lib=>Object.entries(lib.reactions).map(([productId,r])=>({...r,productId,saved:lib.collections.some(c=>!c.system&&c.productIds.includes(productId))}));
// The catalog is read once and reused for a few seconds, instead of 3-5 full reads per feed request.
let catalog=null;
async function products({fresh=false}={}){
  if(fresh||!catalog||Date.now()-catalog.at>Number(process.env.CATALOG_CACHE_MS??15000))catalog={at:Date.now(),list:await store.list('product')};
  const all=catalog.list;return config().demo?[...new Map([...sampleProducts,...all].map(p=>[p.id,p])).values()]:all.filter(p=>!p.demo);
}
function remember(updated){if(!catalog)return;const byId=new Map(catalog.list.map(p=>[p.id,p]));for(const p of updated)byId.set(p.id,p);catalog={...catalog,list:[...byId.values()]};}
export const forgetCatalog=()=>{catalog=null;};
function eligible(all,p,lib,filters){return rankProducts(config().demo?all:all.filter(x=>x.image&&x.productPage!==false),p,feedInteractions(lib),onboarding,filters,'',true,[...all,...curatedProducts]);}
// Brands every feed search rotates through (FEED_BRANDS, comma-separated), after the shopper's own favourites.
// Unset: the priority 1–2 brands from the brand research list (src/label-brands.mjs).
export const feedBrands=()=>[...new Set((process.env.FEED_BRANDS?String(process.env.FEED_BRANDS).split(','):DEFAULT_FEED_BRANDS).map(x=>x.trim()).filter(x=>x&&x.length<=40))].slice(0,40);
export function feedQuery(profile,interactions,all,round,filters={}) {
  const prefs=profile.preferences,weights=preferenceWeights(profile,interactions,all,onboarding);
  const best=(prefix,fallback)=>Object.entries(weights).filter(([k,v])=>k.startsWith(prefix)&&v>0).sort((a,b)=>b[1]-a[1]).map(([k])=>k.slice(prefix.length))[0]||fallback;
  const cats=['dress','top','skirt','outerwear',...(prefs.pantsAllowed?['pants']:[])];
  const candidate=best('category:','dress'),favored=cats.includes(candidate)?candidate:'dress';const ordered=[favored,...cats.filter(c=>c!==favored)];
  const style=filters.style||best('style:',normalizeStyles(prefs.styles)[0]||'');
  // Style filter: rotate that aesthetic's retailers (brand-backed Serper, mirrors modesty FEED_BRANDS).
  // Otherwise: shopper favourites then global feed brands.
  const styleBrands=filters.style?styleBrandNames(filters.style):[];
  const brands=[...new Set([
    ...(filters.style?styleBrands:[]),
    ...(filters.style?[]:prefs.preferredBrands||[]),
    ...(filters.style?[]:feedBrands()),
  ].map(b=>String(b||'').trim()).filter(Boolean))];
  // Shift the category after each pass over the brands, so every brand gets every category (not Uniqlo = dresses forever).
  const nb=Math.max(1,brands.length||1);
  const category=filters.category||ordered[(round%nb+Math.floor(round/nb))%ordered.length],rule=prefs.rules[category==='abaya'?'dress':category]||{};
  // A different brand each round keeps results from collapsing onto the same few big retailers.
  const brand=filters.brand?'':brands.length?brands[round%brands.length]:'';
  const color=round%3===0?(filters.color||best('color:',prefs.colors[0]||'')):(filters.color||'');
  const budget=filters.maxPrice??prefs.budgetMax;
  const cycle=filters.category?nb:nb*ordered.length;
  if(filters.brand){
    // Brand page: search only that brand's site, cycling through clothing types.
    const site=filters.brand,cat=filters.category||cats[round%cats.length],t=Math.floor(round/(filters.category?1:cats.length));
    return {query:brandSearch({brandName:filters.brandName||'',category:cat,style,color:filters.color||'',turn:t}),page:1+Math.floor(t/(CATEGORY_NOUNS[cat]?.length||1)),brand:filters.brandName||site,site};
  }
  // Each time the same brand and category come round again, use the next garment wording; once all are used, the next page.
  const turn=Math.floor(round/cycle);
  return {query:feedSearch({brand,category,rule,style,color,budget,turn}),page:1+Math.floor(turn/(CATEGORY_NOUNS[category]?.length||1)),brand};
}
function coverageSummary(prefs,category){const r=prefs?.rules?.[category||'dress']||{};return [r.sleeves==='long'?'long sleeves':'',r.neckline==='high'?'high neckline':'',r.length==='maxi'?'maxi length':r.length==='midi'?'at least midi length':'',r.fit==='loose'?'loose fit':'',r.transparency==='opaque'?'opaque fabric':'',r.slits==='none'?'no slits':'',r.cutouts==='none'?'no cutouts':''].filter(Boolean).join(', ');}
// ---------- saved batches: instant first paint ----------
// New shoppers start from a shared starter pool; returning shoppers start from the unseen pieces we ranked for
// them last visit. Both are a single record read, then re-checked against current preferences and filters.
const STARTER_KEY='starter-pool-v1';
const compact=p=>({...p,description:String(p.description||'').slice(0,600)});
const hours=(name,fallback)=>Number(process.env[name]||fallback)*3600000;
const isFresh=(record,ttl)=>record?.builtAt&&Date.now()-Date.parse(record.builtAt)<ttl;
const usable=p=>p.image&&!p.excluded&&!hiddenForEveryone(p)&&p.productPage!==false&&p.availability!=='out_of_stock'&&p.category!=='unknown';
const hasFilters=filters=>Object.values(filters||{}).some(v=>v!==undefined&&v!==null&&v!=='');
// Spread a pool across stores, categories and aesthetics; best-analysed pieces first.
function spread(list,size,perStore=6){
  const quality=p=>(p.analysisSource==='vision+description'?2:0)+(p.price>0?1:0)+(p.humanModesty?.count?1:0);
  const byStore=new Map(),out=[];
  for(const p of [...list].sort((a,b)=>quality(b)-quality(a)||String(b.discoveredAt||'').localeCompare(String(a.discoveredAt||'')))){
    const key=String(p.store||'').toLowerCase(),n=byStore.get(key)||0;
    if(n>=perStore)continue;byStore.set(key,n+1);out.push(p);if(out.length>=size)break;
  }
  return out;
}
let starterBuild=null;
// Search the feed brands with one garment each (no "modest": it skews results to abaya-only shops), analyse the finds, and save a diverse pool for new shoppers.
export function buildStarterPool({force=false}={}){
  if(starterBuild)return starterBuild;
  starterBuild=(async()=>{
    const current=await store.get('cache',STARTER_KEY);
    if(!force&&isFresh(current,hours('STARTER_TTL_HOURS',12)))return current;
    // Cross-instance guard: one rebuild at a time.
    const lock=await store.get('cache',`${STARTER_KEY}:lock`);
    if(!force&&lock?.until>Date.now())return current;
    await store.put('cache',`${STARTER_KEY}:lock`,{until:Date.now()+10*60000});
    try{
      const brands=feedBrands(),nouns=['dress','top','skirt','abaya','outerwear','pants'];
      const day=Math.floor(Date.now()/86400000),count=Math.min(Number(process.env.STARTER_SEARCHES||6),Math.max(brands.length,1)*nouns.length);
      const queries=Array.from({length:discoveryProvider()?count:0},(_,i)=>{const brand=brands.length?brands[(day*count+i)%brands.length]:'';return starterSearch(brand,nouns[(day+i)%nouns.length],day);});
      const found=(await Promise.allSettled(queries.map(q=>discover(q,1,{lite:true})))).flatMap(r=>r.status==='fulfilled'?r.value:[]);
      const saved=await Promise.all(found.map(async p=>{const old=await store.get('product',p.id);return store.put('product',p.id,old?{...p,...old,image:old.image||p.image,images:old.images?.length?old.images:p.images}:p);}));
      // Analyse a limited number of new finds so the pool's coverage labels are real, not guesses.
      const todo=saved.filter(p=>!p.analyzedAt).slice(0,Number(process.env.STARTER_ANALYZE||24)),done=[];
      for(let i=0;i<todo.length;i+=analysisConcurrency())done.push(...(await Promise.allSettled(todo.slice(i,i+analysisConcurrency()).map(p=>analyzeStored(p.id)))).flatMap(r=>r.status==='fulfilled'&&r.value?[r.value]:[]));
      remember([...saved,...done]);
      const pool=spread((await products({fresh:true})).filter(usable),Number(process.env.STARTER_SIZE||80));
      const record={products:pool.map(compact),builtAt:now(),queries};
      await store.put('cache',STARTER_KEY,record);return record;
    }finally{await store.put('cache',`${STARTER_KEY}:lock`,{until:0}).catch(()=>{});}
  })().finally(()=>{starterBuild=null;});
  return starterBuild;
}
// After each feed page: rank everything for this shopper and keep the best unseen pieces for next visit.
const nextSaves=new Map();
export function saveNextBatch(profile,lib,seenNow=[]){
  const last=nextSaves.get(profile.id)||0;if(Date.now()-last<Number(process.env.NEXT_BATCH_MIN_MS??30000))return Promise.resolve(null);
  nextSaves.set(profile.id,Date.now());
  return (async()=>{
    const previous=await store.get('feed_next',profile.id,profile.id);
    const seen=[...new Set([...seenNow,...(previous?.seenIds||[])])].slice(0,600),seenSet=new Set(seen);
    const ranked=eligible(await products(),profile,lib,{});
    const unseen=ranked.filter(p=>!seenSet.has(p.id)),size=Number(process.env.NEXT_BATCH_SIZE||60);
    // Too few unseen pieces: top up with the best ones already shown, so the next visit still opens instantly.
    const batch=[...unseen,...ranked.filter(p=>seenSet.has(p.id))].slice(0,size);
    return store.put('feed_next',profile.id,{products:batch.map(({match,...p})=>compact(p)),seenIds:seen,profileVersion:profile.version??0,builtAt:now()},profile.id);
  })();
}
export async function createFeed(profile,lib,filters={}){
  let items=null,source='catalog';
  // When the trained worker is configured, await classify before ranking (same as before).
  // Brand-backed Serper still fills the feed when Modal/worker is unset — no hard stop.
  if(filters.style&&styleWorkerConfigured()&&!config().demo){
    const all=await products({fresh:true});
    const candidates=eligible(all,profile,lib,{...filters,style:''}).filter(p=>shouldClassify(p).run).slice(0,12);
    if(candidates.length)remember((await classifyStyleBatch(candidates.map(p=>p.id))).products);
  }
  if(!config().demo&&!hasFilters(filters)){
    const [next,starter]=await Promise.all([store.get('feed_next',profile.id,profile.id),store.get('cache',STARTER_KEY)]);
    const sameProfile=next&&(next.profileVersion??0)===(profile.version??0);
    if(sameProfile&&isFresh(next,hours('NEXT_BATCH_TTL_HOURS',72))&&next.products?.length){
      // Re-check against current likes/dislikes and rules, but keep pieces she hasn't seen ahead of repeats.
      const seen=new Set(next.seenIds||[]),ranked=eligible(next.products,profile,lib,filters);
      items=[...ranked.filter(x=>!seen.has(x.id)),...ranked.filter(x=>seen.has(x.id))];source='saved';
    }
    if((!items||items.length<12)&&starter?.products?.length){
      const fromStarter=eligible(starter.products,profile,lib,filters),have=new Set((items||[]).map(x=>x.id));
      items=[...(items||[]),...fromStarter.filter(x=>!have.has(x.id))];source=source==='saved'?'saved+starter':'starter';
    }
    if(process.env.STARTER_POOL!=='false'&&!isFresh(starter,hours('STARTER_TTL_HOURS',12)))background(buildStarterPool());
    if(items&&items.length<12)items=null;
  }
  items??=eligible(await products(),profile,lib,filters);
  const session={id:id(),owner:profile.id,filters,productIds:items.map(x=>x.id),round:0,pending:[],processed:0,version:0,lockedAt:0,stopped:config().demo,warnings:[],createdAt:now(),source};
  await store.put('feed',session.id,session,profile.id);
  // Start the first search now, so it is usually done by the time the page asks for more.
  if(!session.stopped&&process.env.FEED_PREWARM!=='false'&&items.length<24)background(warmRound(profile,lib,0,filters));
  return {session,ranked:items};
}
export async function readFeed(key,uid){const s=await store.get('feed',key,uid);if(!s)throw new HttpError(404,'Feed not found');return s;}
export async function feedView(session,profile,lib,url,{ranked}={}){
  ranked??=eligible(await products(),profile,lib,session.filters);
  // Stock checks visit retailer pages (slow). Unless strict stock is on, show pieces now and check in the
  // background; anything found sold out drops out of the next load.
  let checked=ranked;
  if(config().demo)checked=ranked;
  else if(strictStock())checked=await checkAvailability(ranked);
  else {checked=ranked.filter(p=>displayable(p));background(checkAvailability(ranked).then(()=>{catalog=null;}));}
  const allowed=new Map(checked.map(x=>[x.id,x]));
  const offset=Math.max(0,Number(url.searchParams.get('offset'))||0),limit=Math.max(1,Math.min(48,Number(url.searchParams.get('limit'))||24));
  const items=[];let cursor=Math.min(offset,session.productIds.length);
  while(cursor<session.productIds.length&&items.length<limit){const item=allowed.get(session.productIds[cursor++]);if(item)items.push(item);}
  // Remember what they've now seen and rank the next unseen batch for their next visit.
  if(!config().demo&&!hasFilters(session.filters)&&items.length)background(saveNextBatch(profile,lib,session.productIds.slice(0,cursor)));
  return {feedId:session.id,excludedIds:session.productIds.filter(key=>!allowed.has(key)),items,total:session.productIds.filter(key=>allowed.has(key)).length,cursorEnd:cursor,nextOffset:cursor<session.productIds.length?cursor:null,canDiscover:!session.stopped,busy:session.lockedAt>0&&Date.now()-session.lockedAt<120000,warnings:session.warnings,demo:config().demo};
}
// One discovery round: search, save the finds, cache the result. Shared by the feed and the warm-up, and
// de-duplicated so a warm-up already running is joined instead of repeated.
const rounds=new Map();
export function warmRound(profile,lib,round,filters={}){
  return (async()=>{
    const all=await products();const {query,page,site}=feedQuery(profile,feedInteractions(lib),all,round,filters);
    const styleKey=classifierStyle(filters.style||'')||'';
    const cacheKey=hash(`images-v2:${discoveryProvider()}:${styleKey}:${site||''}:${query.toLowerCase()}:${page}`);
    if(rounds.has(cacheKey))return rounds.get(cacheKey);
    const job=(async()=>{
      const cache=await store.get('cache',cacheKey);
      if(cache&&cache.expires>Date.now())return cache.productIds;
      const found=await discover(query,page,{hint:coverageSummary(profile.preferences,filters.category),site});
      // Style-filtered feeds also pull config-editable aesthetic source queries (brand list + broad).
      let extras=[];
      if(styleKey&&isClassifierStyle(styleKey)&&round%2===0){
        try{extras=await discoverAestheticExtras(styleKey,{page,limit:Number(process.env.AESTHETIC_EXTRA_LIMIT||12)});}catch{/* Serper optional */}
      }
      const stamped=found.map(p=>styleKey?{...p,aestheticQuery:p.aestheticQuery||styleKey}:p);
      const merged=[...new Map([...stamped,...extras].map(p=>[p.id,p])).values()];
      const saved=await Promise.all(merged.map(async p=>{
        const old=await store.get('product',p.id);
        const next=old?{
          ...p,...old,
          image:old.image||p.image,
          images:old.images?.length?old.images:p.images,
          thumbnail:old.thumbnail||p.thumbnail,
          aestheticQuery:old.aestheticQuery||p.aestheticQuery,
        }:p;
        return store.put('product',p.id,next);
      }));
      remember(saved);
      const productIds=merged.map(p=>p.id);
      await store.put('cache',cacheKey,{productIds,expires:Date.now()+Number(process.env.SEARCH_TTL_HOURS||6)*3600000});
      return productIds;
    })().finally(()=>setTimeout(()=>rounds.delete(cacheKey),5000));
    rounds.set(cacheKey,job);return job;
  })();
}
// Photo checks run after the response: new pieces show at once (judged from their listing text), and the
// photo analysis re-ranks or removes them on the next load. Shared by the feed and search.
// style: a style filter is on, so the coverage check skips its own style guess and the trained style classifier
// labels the pieces instead (awaited when STYLE_WORKER_* is set, otherwise queued).
export async function analyzeAll(ids,{style=false}={}){
  const todo=[...new Set(ids)],n=analysisConcurrency();
  for(let i=0;i<todo.length;i+=n){
    const batch=todo.slice(i,i+n);
    remember((await Promise.allSettled(batch.map(key=>analyzeStored(key,{deferStyle:style})))).filter(r=>r.status==='fulfilled'&&r.value).map(r=>r.value));
    if(style&&styleWorkerConfigured())remember((await classifyStyleBatch(batch)).products);
    else if(style)enqueueStyleClassification(batch);
  }
}
const roundsPerLoad=()=>Math.max(1,Math.min(3,Number(process.env.FEED_ROUNDS_PER_LOAD||2)));
export async function advanceFeed(session,profile,lib){
  if(session.stopped||session.lockedAt&&Date.now()-session.lockedAt<120000)return session;
  const locked={...session,version:session.version+1,lockedAt:Date.now()};
  if(!await store.compareAndSwap('feed',session.id,session.owner,session.version,locked))return readFeed(session.id,session.owner);
  const next={...locked,version:locked.version+1,warnings:[]};
  try{
    if(next.round>=40){next.stopped=true;next.warnings=['You have explored this feed. Refresh later for more discoveries.'];}
    else {
      // Several searches at once instead of one search then five-at-a-time photo checks per click.
      const rounds=Array.from({length:Math.min(roundsPerLoad(),40-next.round)},(_,k)=>next.round+k);
      const results=await Promise.allSettled(rounds.map(r=>warmRound(profile,lib,r,next.filters)));
      if(results.every(r=>r.status==='rejected'))throw results[0].reason;
      const found=results.flatMap(r=>r.status==='fulfilled'?r.value:[]);
      const leftover=(next.pending||[]).slice(next.processed||0);
      next.round+=rounds.length;next.pending=[];next.processed=0;
      background(analyzeAll([...leftover,...found],{style:!!next.filters?.style}));
      // Search the following rounds now too, so the next "find more" is answered from cache.
      if(process.env.FEED_PREWARM!=='false')for(let k=0;k<roundsPerLoad()&&next.round+k<40;k++)background(warmRound(profile,lib,next.round+k,next.filters));
    }
    const all=await products(),seen=new Set(next.productIds);
    for(const p of eligible(all,profile,lib,next.filters))if(!seen.has(p.id)){next.productIds.push(p.id);seen.add(p.id);}
  }catch(e){next.stopped=true;next.warnings=[e instanceof HttpError?e.message:'More pieces could not be loaded. Refresh to retry; your current finds are still here.'];}
  next.lockedAt=0;
  await store.compareAndSwap('feed',next.id,next.owner,locked.version,next);
  return readFeed(next.id,next.owner);
}
