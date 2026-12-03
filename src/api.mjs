import { searchBarQuery } from './queries.mjs';
import {checkAvailability,strictStock} from './stock.mjs';
import {discoveryProvider} from './claude.mjs';
import {isProductUrl} from './product-url.mjs';
import {external,allowedByRobots} from './network.mjs';
import {curatedProducts} from './curated.mjs';
import { alwaysListingById, ensureAlwaysListings, withAlwaysListings } from './always-listings.mjs';
import { explorePinProductById, isLocalExploreImage } from './explore-pins.mjs';
import {createFeed,readFeed,feedView,advanceFeed,warmRound,buildStarterPool,analyzeAll} from './feed.mjs';
import {productImage} from './media.mjs';
import { signIn,signOut,user,refresh,assertEnvironment } from './auth.mjs';
import { store,mutate } from './store.mjs';
import { SURVEY,submitReview,summarize,reviewsCsv,isAdmin } from './reviews.mjs';
import { background } from './background.mjs';
import { productAesthetics } from './taxonomy.mjs';
import { brandPreviews,parseBrands } from './brands.mjs';
import { syncPublic,unpublish,listPublic,getPublic,shareName,personId } from './collections.mjs';
import { deleteAccount } from './account.mjs';
import { personView,follow,followingList,followingFeed,saveCollection,savedCollections,markSaved } from './social.mjs';
import { quizItems,scoreQuiz,saveQuiz,validateAnswers,knownLevel,YES_REASONS,NO_REASONS } from './modesty-quiz.mjs';
import { labelingItems,submitLabels,labelsJsonl,labelsCsv,labelAgreement } from './labels.mjs';
import { createOutfit,listOutfits,getOutfit,outfitImage,likeOutfit,reportOutfit,deleteOutfit,moderateOutfit,moderationQueue,uploadBody,OCCASIONS } from './outfits.mjs';
import { labelQueueItems,submitAttributeLabel,labelQueueStats,attributeLabelsJsonl,attributeLabelsCsv,QUEUE_KIND } from './label-queue.mjs';
import { defaultPreferences,validatePreferences,filtersFrom } from './preferences.mjs';
import { onboarding,sampleProducts } from './seed.mjs';
import { discover,analysisTtlMs,analysisConcurrency,queryFilters,refreshProductPrice,visionProvider } from './discovery.mjs';
import { rankProducts,similarProducts } from './rank.mjs';
import { body,config,hash,host,HttpError,id,json,now,safeUrl,text } from './util.mjs';

const libraryInitial = () => ({collections:[{id:'likes',name:'Likes',productIds:[],system:true}],reactions:{}});
async function library(uid) {await store.create('library',uid,{...libraryInitial(),version:0},uid);return await store.get('library',uid,uid);}
async function profile(uid) {
  await store.create('profile',uid,{id:uid,preferences:defaultPreferences(),swipes:[],onboarded:false,createdAt:now(),version:0},uid);
  const p=await store.get('profile',uid,uid);
  if(!p?.preferences)return p;
  // Strip legacy aesthetic ids from saved prefs (no remapping).
  const { sanitizeStyles } = await import('./style-preferences.mjs');
  const { styles, dropped } = sanitizeStyles(p.preferences.styles||[]);
  if(!dropped.length)return p;
  const next={...p,preferences:{...p.preferences,styles}};
  await store.put('profile',uid,next,uid);
  return next;
}
async function catalog() {
  await ensureAlwaysListings();
  const real=await store.list('product');
  // Explore-pin products stay out of the general catalog (they are look cards, not inventory).
  return withAlwaysListings([...real,...curatedProducts,...(config().demo?sampleProducts:[])]).filter(p=>!p.explorePin);
}
function interactions(lib) {return Object.entries(lib.reactions).map(([productId,r])=>({...r,productId,saved:lib.collections.some(c=>!c.system&&c.productIds.includes(productId))}));}
function shopUrl(p) {
  let rules={};try{rules=JSON.parse(process.env.AFFILIATE_RULES||'{}');}catch{}
  const template=rules[host(p.url)];
  if(!p.demo&&typeof template==='string'&&template.includes('{url}')) {const url=safeUrl(template.replaceAll('{url}',encodeURIComponent(p.url)));if(url)return {url,affiliate:true};}
  return {url:p.url,affiliate:false};
}
function publicProduct(p) {
  const shop=shopUrl(p);
  const local=p.localImage||isLocalExploreImage(p.image);
  // Local Explore photos stay on /explore/… (CDN); remote retailer images go through the proxy.
  const image=local?p.image:(p.image&&!p.demo?`/api/products/${p.id}/image`:p.image);
  const fullImage=local?p.image:(p.image&&!p.demo?`/api/products/${p.id}/image?full=1`:p.image);
  const images=local||p.demo? (p.images||[]):(p.images||[]).map((_,i)=>`/api/products/${p.id}/image?index=${i}`);
  // Cards prefer SigLIP ranked styles when classified; otherwise soft tags (never used as the style gate).
  return {...p,styles:productAesthetics(p),styleClassification:p.styleClassification||null,price:Number.isFinite(p.price)&&p.price>0&&p.currency?p.price:null,originalImage:p.image,image,fullImage,images,affiliate:shop.affiliate,shopPath:`/api/products/${p.id}/outbound`,sourceUrl:p.url,shopAvailable:isProductUrl(p.url)&&p.productPage!==false};
}
function pages(items,url) {const offset=Math.max(0,Number(url.searchParams.get('offset'))||0),limit=Math.max(1,Math.min(48,Number(url.searchParams.get('limit'))||24));return {items:items.slice(offset,offset+limit).map(publicProduct),total:items.length,nextOffset:offset+limit<items.length?offset+limit:null};}
async function product(key) {return await store.get('product',key)||alwaysListingById.get(key)||explorePinProductById.get(key)||curatedProducts.find(x=>x.id===key)||(config().demo?sampleProducts.find(x=>x.id===key):null);}
async function searchView(job,p,lib,url) {
  const all=await catalog(),subset=all.filter(x=>job.productIds.includes(x.id)&&(config().demo||!x.demo&&x.image));
  const ranked=rankProducts(subset,{...p,preferences:job.preferences},interactions(lib),onboarding,job.filters,job.query,false,all);
  return {...pages(config().demo?ranked:await checkAvailability(ranked),url),jobId:job.id,status:job.status,phase:job.phase,processed:job.processed||0,discovered:job.productIds.length,canAdvance:!['complete','error'].includes(job.status),analyzing:(job.analyzingUntil||0)>Date.now(),warnings:job.warnings||[],demo:job.demo};
}
async function advance(job,uid) {
  if(['complete','error'].includes(job.status))return job;
  if(job.status==='running'&&Date.now()-(job.lockedAt||0)<90000)return job;
  const locked={...job,version:job.version+1,status:'running',lockedAt:Date.now()};
  if(!await store.compareAndSwap('job',job.id,uid,job.version,locked))return await store.get('job',job.id,uid);
  let next={...locked,version:locked.version+1};
  try {
    if(next.phase==='discovery') {
      const styleKey=next.filters?.style||'';
      const cacheKey=hash(`images-v2:${discoveryProvider()}:${styleKey}:`+next.discoveryQuery.toLowerCase());
      const cache=await store.get('cache',cacheKey);
      if(cache&&cache.expires>Date.now())next.analysisIds=cache.productIds;
      else {
        const found=await discover(next.discoveryQuery,1,{hint:coverageHint(next.preferences,next.filters.category)});
        // Brand-backed aesthetic Serper: style retailers + broad queries (URL-hash deduped).
        let extras=[];
        let styleStamp='';
        if(styleKey){
          try{
            const { discoverAestheticExtras } = await import('./aesthetic-sources.mjs');
            const { isClassifierStyle, classifierStyle } = await import('./taxonomy.mjs');
            styleStamp=classifierStyle(styleKey)||'';
            if(isClassifierStyle(styleKey)) extras=await discoverAestheticExtras(styleKey,{limit:Number(process.env.AESTHETIC_EXTRA_LIMIT||12)});
          }catch(e){next.warnings=[...new Set([...(next.warnings||[]),'Aesthetic source search unavailable; using the main query only.'])];}
        }
        const stamped=found.map(p=>styleStamp?{...p,aestheticQuery:p.aestheticQuery||styleStamp}:p);
        const merged=[...new Map([...stamped,...extras].map(p=>[p.id,p])).values()];
        for(const p of merged) {
          const existing=await store.get('product',p.id);
          if(existing&&Date.now()-Date.parse(existing.analyzedAt||'')<analysisTtlMs()){
            await store.put('product',p.id,{...existing,aestheticQuery:existing.aestheticQuery||p.aestheticQuery});
          }else{
            await store.put('product',p.id,{...p,...(existing?.humanModesty?{humanModesty:existing.humanModesty}:{}),...(existing?.styleClassification?{styleClassification:existing.styleClassification,styleImageHash:existing.styleImageHash}:{}),aestheticQuery:p.aestheticQuery||existing?.aestheticQuery});
          }
        }
        next.analysisIds=merged.map(x=>x.id);
        await store.put('cache',cacheKey,{productIds:next.analysisIds,expires:Date.now()+Number(process.env.SEARCH_TTL_HOURS||6)*3600000});
      }
      next.productIds=[...new Set([...next.productIds,...next.analysisIds])];
    }
    // Results show now; photo checks finish in the background and the page refreshes the ranking twice.
    const analysisIds=next.analysisIds||next.productIds;
    if(analysisIds.length){background(analyzeAll(analysisIds,{style:!!next.filters?.style}));next.analyzingUntil=Date.now()+30000;}
    next.phase='analysis';next.processed=analysisIds.length;next.status='complete';
  } catch(e) {next.status='error';next.warnings=[...next.warnings,e instanceof HttpError?e.message:'Search could not finish. Cached results are still available.'];}
  next.lockedAt=0;
  await store.compareAndSwap('job',next.id,uid,locked.version,next);
  return await store.get('job',next.id,uid);
}
// Interaction log for future learning-to-rank / collaborative filtering. Separate kind, so click metrics stay clean.
async function logInteraction(uid,data){try{await store.put('interaction',id(),{...data,userId:uid,at:now()},uid);}catch{}}
async function logImpressions(uid,feedId,url,items){
  if(!items.length)return;const offset=Math.max(0,Number(url.searchParams.get('offset'))||0);
  await logInteraction(uid,{type:'impressions',feedId,offset,productIds:items.map(x=>x.id),explore:items.filter(x=>x.match?.explore).map(x=>x.id)});
}
// Vercel's edge overwrites x-forwarded-for / x-real-ip, so they are trustworthy there. Elsewhere, only a
// caller-supplied context.clientIp is trusted; otherwise everyone shares one conservative bucket.
export function clientIp(request,context={}) {
  if(typeof context.clientIp==='string'&&context.clientIp)return context.clientIp;
  if(process.env.VERCEL||process.env.TRUST_PROXY_IP==='true'){
    const forwarded=(request.headers.get('x-real-ip')||request.headers.get('x-forwarded-for')||'').split(',')[0].trim();
    if(forwarded)return forwarded;
  }
  return 'deployment';
}
// Plain-language coverage needs, so Claude searches for pieces the shopper can actually wear.
export function coverageHint(preferences,category) {
  const rule=preferences?.rules?.[category||'dress']||{},parts=[];
  if(rule.sleeves&&rule.sleeves!=='any')parts.push(rule.sleeves==='long'?'long sleeves':rule.sleeves==='elbow'?'at least elbow-length sleeves':rule.sleeves==='short'?'sleeves (not sleeveless)':'');
  if(rule.neckline==='high')parts.push('high neckline');else if(rule.neckline==='medium')parts.push('no low or open neckline');
  if(rule.length==='maxi')parts.push('maxi / ankle length');else if(rule.length==='midi')parts.push('at least midi length');else if(rule.length==='knee')parts.push('at least knee length');
  if(rule.fit==='loose'||rule.fit==='wide')parts.push('loose, non-clingy fit');
  if(rule.transparency==='opaque')parts.push('opaque fabric');
  if(rule.slits==='none')parts.push('no slits');
  if(rule.cutouts==='none')parts.push('no cutouts');
  if(preferences?.pantsAllowed===false)parts.push('no pants');
  if(preferences?.budgetMax)parts.push(`under $${preferences.budgetMax}`);
  return parts.filter(Boolean).join(', ');
}
function csrf(request) {
  if(['GET','HEAD','OPTIONS'].includes(request.method))return;
  const origin=request.headers.get('origin');
  if(origin&&origin!==new URL(config().origin).origin)throw new HttpError(403,'Cross-origin request blocked');
  const type=request.headers.get('content-type')||'';
  if(!type.startsWith('application/json'))throw new HttpError(415,'Use application/json');
}
export async function handle(request, context={}) {
  try {
    assertEnvironment();csrf(request);
    const url=new URL(request.url),path=url.pathname.replace(/\/$/,''),method=request.method;
    if(path==='/api/health'&&method==='GET'){
      const { styleWorkerConfigured, expectedModelVersion } = await import('./style-classifier.mjs');
      return json({ok:true,authMode:config().auth,storage:config().storage,discovery:config().demo?'sample':'live',discoveryProvider:discoveryProvider(),vision:!!visionProvider(),visionProvider:visionProvider(),strictStock:strictStock(),styleWorker:styleWorkerConfigured(),styleFilter:'gemini-vision+exemplars',styleModelVersion:expectedModelVersion(),revision:process.env.VERCEL_GIT_COMMIT_SHA?.slice(0,12)||null});
    }
    if(['/api/auth/google','/api/auth/callback'].includes(path))throw new HttpError(404,'Use email and password to sign in');
    if(['/api/auth/signup','/api/auth/signin'].includes(path)&&method==='POST') {
      const ip=clientIp(request,context);
      if(!await store.reserve(`auth:${hash(ip).slice(0,20)}`,80,1000000))throw new HttpError(429,'Too many sign-in attempts today');
      return await signIn(await body(request),path.endsWith('signup'));
    }
    if(path==='/api/auth/signout'&&method==='POST')return await signOut(request);
    if(path==='/api/auth/refresh'&&method==='POST')return await refresh(request);
    // Daily starter-pool rebuild (vercel.json cron). Vercel sends "Authorization: Bearer $CRON_SECRET".
    if(path==='/api/cron/starter'&&method==='GET'){
      if(!process.env.CRON_SECRET)throw new HttpError(503,'Set CRON_SECRET to enable the scheduled starter pool');
      if(request.headers.get('authorization')!==`Bearer ${process.env.CRON_SECRET}`)throw new HttpError(401,'Unauthorized');
      const pool=await buildStarterPool({force:true});return json({ok:true,products:pool?.products?.length||0,queries:pool?.queries||[],builtAt:pool?.builtAt||null});
    }
    if(path==='/api/reviews/form'&&method==='GET')return json(SURVEY);
    if(path==='/api/reviews'&&method==='POST'){
      const account=await user(request).catch(()=>null);
      return await submitReview(await body(request),{userAccount:account,ip:clientIp(request,context),userAgent:request.headers.get('user-agent')});
    }
    // Community outfits: approved posts are public; signed-in viewers also see their own pending posts.
    const outfit=['/api/outfits/following','/api/outfits/liked'].includes(path)?null:path.match(/^\/api\/outfits\/([\w-]+)(?:\/(image|like|report))?$/);
    if(path==='/api/outfits'&&method==='GET'){
      const viewer=await user(request).catch(()=>null);
      return json({items:await listOutfits(viewer,{style:url.searchParams.get('style')||'',occasion:url.searchParams.get('occasion')||'',mine:url.searchParams.get('mine')==='1'}),occasions:OCCASIONS});
    }
    if(outfit&&method==='GET'&&outfit[2]==='image'){const viewer=await user(request).catch(()=>null);return await outfitImage(outfit[1],viewer,isAdmin(viewer));}
    if(outfit&&method==='GET'&&!outfit[2]){
      const viewer=await user(request).catch(()=>null),prof=viewer?await store.get('profile',viewer.id,viewer.id):null;
      const look=await getOutfit(outfit[1],viewer,{admin:isAdmin(viewer),catalog:await catalog(),prefs:prof?.onboarded?prof.preferences:null});
      return json({...look,pieces:look.pieces.map(p=>({...p,products:p.products.map(publicProduct)}))});
    }
    const person=path.match(/^\/api\/people\/([\w-]+)(\/follow)?$/);
    if(person&&!person[2]&&method==='GET'){
      const viewer=await user(request).catch(()=>null),view=await personView(person[1],viewer,new Map((await catalog()).map(x=>[x.id,x])));
      return json({...view,collections:view.collections.map(c=>({...c,cover:c.cover.map(publicProduct)}))});
    }
    const u=await user(request);
    if(person&&person[2]&&method==='POST')return json(await follow(person[1],u,(await body(request)).follow!==false));
    if(path==='/api/following'&&method==='GET')return json({people:await followingList(u)});
    if(path==='/api/outfits/following'&&method==='GET'){const feed=await followingFeed(u,new Map((await catalog()).map(x=>[x.id,x])));return json({...feed,collections:feed.collections.map(c=>({...c,cover:c.cover.map(publicProduct)}))});}
    if(path==='/api/outfits/liked'&&method==='GET')return json({items:await listOutfits(u,{liked:true})});
    if(path==='/api/outfits'&&method==='POST')return json(await createOutfit(await uploadBody(request),u,{autoApprove:isAdmin(u)}),201);
    if(outfit&&outfit[2]==='like'&&method==='POST')return json(await likeOutfit(outfit[1],u,(await body(request)).like!==false));
    if(outfit&&outfit[2]==='report'&&method==='POST')return json(await reportOutfit(outfit[1],u,(await body(request)).reason));
    if(outfit&&!outfit[2]&&method==='DELETE')return json(await deleteOutfit(outfit[1],u,isAdmin(u)));
    if(path.startsWith('/api/admin/outfits')){
      if(!isAdmin(u))throw new HttpError(403,'Admin access required. Add your account email to ADMIN_EMAILS.');
      if(path==='/api/admin/outfits'&&method==='GET')return json({items:await moderationQueue()});
      const m=path.match(/^\/api\/admin\/outfits\/([\w-]+)$/);
      if(m&&method==='POST')return json(await moderateOutfit(m[1],(await body(request)).decision));
    }
    if(path==='/api/admin/status'&&method==='GET')return json({admin:isAdmin(u)});
    if(path==='/api/admin/reviews'&&method==='GET'){
      if(!isAdmin(u))throw new HttpError(403,'Admin access required. Add your account email to ADMIN_EMAILS.');
      const reviews=await store.list('review',undefined,5000);
      if(url.searchParams.get('format')==='csv')return new Response(reviewsCsv(reviews),{headers:{'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="yousra-reviews-${now().slice(0,10)}.csv"`,'cache-control':'no-store'}});
      return json({summary:summarize(reviews),reviews});
    }
    if(path==='/api/me'&&method==='GET')return json({user:u,profile:await profile(u.id),localTest:config().auth==='local'});
    if(path==='/api/onboarding'&&method==='GET')return json({photos:onboarding,required:15});
    if(path==='/api/profile'&&method==='PUT') {
      const data=await body(request);
      const updated=await mutate('profile',u.id,u.id,{...(await profile(u.id))},p=>{
        if(data.preferences)p.preferences=validatePreferences(data.preferences);
        if(data.coveragePreset!==undefined){if(!['Conservative','Moderate','Relaxed'].includes(data.coveragePreset))throw new HttpError(400,'Invalid coverage preset');p.coveragePreset=data.coveragePreset;}
        if(data.swipes!==undefined) {
          if(!Array.isArray(data.swipes)||data.swipes.length!==15||new Set(data.swipes.map(s=>s.id)).size!==15||data.swipes.some(s=>!onboarding.some(p=>p.id===s.id)||typeof s.like!=='boolean'))throw new HttpError(400,'Complete all 15 unique swipes');
          p.swipes=data.swipes.map(s=>({id:s.id,like:s.like}));
        }
        if(data.styleVotes!==undefined){
          if(!Array.isArray(data.styleVotes)||data.styleVotes.length>5||new Set(data.styleVotes.map(v=>v.id)).size!==data.styleVotes.length||data.styleVotes.some(v=>!curatedProducts.some(x=>x.id===v.id)||typeof v.like!=='boolean'))throw new HttpError(400,'Use up to five unique style choices');
          p.styleVotes=data.styleVotes.map(v=>({id:v.id,like:v.like}));
        }
        if(data.completeOnboarding){if((data.styleVotes===undefined&&p.swipes.length!==15)||!data.preferences)throw new HttpError(400,'Style choices and preferences required');p.onboarded=true;}
        return p;
      });
      // Onboarding just finished: start the first two feed searches now, while the For You page is loading.
      if(data.completeOnboarding&&updated.onboarded&&!config().demo&&process.env.FEED_PREWARM!=='false')background(library(u.id).then(lib=>Promise.allSettled([warmRound(updated,lib,0),warmRound(updated,lib,1)])));
      return json({profile:updated});
    }
    if(path==='/api/admin/labels'&&method==='GET'){
      if(!isAdmin(u))throw new HttpError(403,'Admin access required. Add your account email to ADMIN_EMAILS.');
      const labels=await store.list('modesty_label',undefined,10000),format=url.searchParams.get('format');
      const stamp=now().slice(0,10);
      if(format==='jsonl')return new Response(labelsJsonl(labels),{headers:{'content-type':'application/x-ndjson; charset=utf-8','content-disposition':`attachment; filename="yousra-modesty-labels-${stamp}.jsonl"`,'cache-control':'no-store'}});
      if(format==='csv')return new Response(labelsCsv(labels),{headers:{'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="yousra-modesty-labels-${stamp}.csv"`,'cache-control':'no-store'}});
      return json({summary:labelAgreement(labels),recent:labels.slice(0,50)});
    }
    if(path==='/api/labeling/items'&&method==='GET')return json(await labelingItems(u.id,url.searchParams.get('count')));
    if(path==='/api/labeling'&&method==='POST')return json(await submitLabels(await body(request),u),201);
    // Aesthetic classifier review on real catalog images (/admin/style-review).
    if(path.startsWith('/api/admin/style-review')){
      if(!isAdmin(u))throw new HttpError(403,'Admin access required. Add your account email to ADMIN_EMAILS.');
      const { styleReviewQueue, submitStyleLabel, styleLabelSummary } = await import('./style-review.mjs');
      const { classifyAndStore } = await import('./style-classifier.mjs');
      if(path==='/api/admin/style-review/items'&&method==='GET')return json(await styleReviewQueue({limit:url.searchParams.get('count')}));
      if(path==='/api/admin/style-review/labels'&&method==='POST')return json(await submitStyleLabel(await body(request),u),201);
      if(path==='/api/admin/style-review/stats'&&method==='GET')return json(styleLabelSummary(await store.list('style_label',undefined,20000)));
      if(path==='/api/admin/style-review/reclassify'&&method==='POST'){
        const data=await body(request),pid=text(data.productId,80);if(!pid)throw new HttpError(400,'productId required');
        return json(await classifyAndStore(pid,{force:!!data.force}));
      }
    }
    // Team labeling queue (/admin/label): attribute-by-attribute checks of the AI, admins only.
    if(path.startsWith('/api/admin/label-queue')){
      if(!isAdmin(u))throw new HttpError(403,'Admin access required. Add your account email to ADMIN_EMAILS.');
      if(path==='/api/admin/label-queue/items'&&method==='GET')return json(await labelQueueItems(u.id,url.searchParams.get('count')));
      if(path==='/api/admin/label-queue/labels'&&method==='POST')return json(await submitAttributeLabel(await body(request),u),201);
      if(path==='/api/admin/label-queue/stats'&&method==='GET'){
        const labels=await store.list('attribute_label',undefined,20000),queue=(await store.list(QUEUE_KIND,undefined,20000)).length;
        const format=url.searchParams.get('format'),stamp=now().slice(0,10);
        if(format==='jsonl')return new Response(attributeLabelsJsonl(labels),{headers:{'content-type':'application/x-ndjson; charset=utf-8','content-disposition':`attachment; filename="yousra-attribute-labels-${stamp}.jsonl"`,'cache-control':'no-store'}});
        if(format==='csv')return new Response(attributeLabelsCsv(labels),{headers:{'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="yousra-attribute-labels-${stamp}.csv"`,'cache-control':'no-store'}});
        return json(labelQueueStats(labels,queue));
      }
    }
    const photo=path.match(/^\/api\/products\/([\w-]+)\/image$/);
    if(photo&&method==='GET'){const item=await product(photo[1])||await store.get(QUEUE_KIND,photo[1]);if(!item)throw new HttpError(404,'Product not found');return productImage(item,Math.max(0,Math.min(5,Number(url.searchParams.get('index'))||0)),{full:url.searchParams.get('full')==='1'});}
    const [p,lib]=await Promise.all([profile(u.id),library(u.id)]);
    const libraryAction=path.startsWith('/api/collections')||path==='/api/reactions'||/^\/api\/products\/[\w-]+\/reaction$/.test(path);
    if(path==='/api/account'&&method==='DELETE')return await deleteAccount(request,u,await body(request));
    if(path==='/api/modesty-quiz'&&method==='GET'){
      const picked=quizItems(await catalog(),`${u.id}:${now().slice(0,10)}`);
      return json({items:picked.map(({p})=>publicProduct(p)),yes:YES_REASONS,no:NO_REASONS});
    }
    if(path==='/api/modesty-quiz'&&method==='POST'){
      const answers=validateAnswers((await body(request)).answers),levels=new Map();
      for(const a of answers){const item=await product(a.productId);const level=item&&knownLevel(item);if(level)levels.set(a.productId,level);}
      const result=scoreQuiz(answers,levels);background(saveQuiz(u.id,answers,result));return json(result);
    }
    if(path==='/api/public-collections'&&method==='GET'){const byId=new Map((await catalog()).map(x=>[x.id,x]));return json({collections:(await markSaved(u,await listPublic(byId))).map(c=>({...c,cover:c.cover.map(publicProduct)}))});}
    if(path==='/api/saved-collections'&&method==='GET'){const byId=new Map((await catalog()).map(x=>[x.id,x]));return json({collections:(await savedCollections(u,byId)).map(c=>({...c,cover:c.cover.map(publicProduct)}))});}
    const shared=path.match(/^\/api\/public-collections\/([\w-]+)(\/save)?$/);
    if(shared&&shared[2]&&method==='POST')return json(await saveCollection(shared[1],u,(await body(request)).save!==false));
    if(shared&&!shared[2]&&method==='GET'){const byId=new Map((await catalog()).map(x=>[x.id,x]));const view=await getPublic(shared[1],byId);const [mark]=await markSaved(u,[view.collection]);return json({...view,collection:{...view.collection,saved:mark.saved,mine:view.collection.ownerId===personId(u.id)},items:view.items.map(publicProduct)});}
    if(path==='/api/brand-previews'&&method==='GET'){
      const previews=brandPreviews(parseBrands(url.searchParams.get('brands')),await catalog(),p,interactions(lib),Math.max(1,Math.min(8,Number(url.searchParams.get('n'))||4)));
      return json({brands:Object.fromEntries(Object.entries(previews).map(([d,v])=>[d,{items:v.items.map(publicProduct),total:v.total}]))});
    }
    if(!p.onboarded&&!libraryAction)throw new HttpError(409,'Complete onboarding first');
    if(path==='/api/feed'&&method==='GET') {
      const {session,ranked}=await createFeed(p,lib,filtersFrom(Object.fromEntries(url.searchParams)));
      const view=await feedView(session,p,lib,url,{ranked});background(logImpressions(u.id,session.id,url,view.items));return json({...view,items:view.items.map(publicProduct)});
    }
    const feedMatch=path.match(/^\/api\/feed\/([\w-]+)(\/advance)?$/);
    if(feedMatch&&((feedMatch[2]&&method==='POST')||(!feedMatch[2]&&method==='GET'))){
      let session=await readFeed(feedMatch[1],u.id);
      if(feedMatch[2])session=await advanceFeed(session,p,lib);
      const view=await feedView(session,p,lib,url);if(!feedMatch[2])background(logImpressions(u.id,session.id,url,view.items));return json({...view,items:view.items.map(publicProduct)});
    }
    if(path==='/api/search'&&method==='POST') {
      if(!await store.reserve(`search:${u.id}`,40,100000))throw new HttpError(429,'Daily search limit reached');
      const data=await body(request),query=text(data.query,300);
      if(!query)throw new HttpError(400,'Enter something to search for');
      const preferences=data.preferences?validatePreferences(data.preferences):p.preferences;
      const filters=queryFilters(query,data.filters||{});
      const key=id(),job={id:key,owner:u.id,query,discoveryQuery:searchBarQuery(query,filters,preferences),filters,preferences,phase:'discovery',status:'pending',productIds:[],processed:0,warnings:[],createdAt:now(),demo:config().demo,version:0};
      if(config().demo) {job.productIds=sampleProducts.map(x=>x.id);job.status='complete';job.phase='analysis';job.warnings=['Sample catalog only. Add ANTHROPIC_API_KEY (or SERPER_API_KEY) for live web discovery.'];}
      // Return cached catalog immediately; advancing the job performs network work.
      else {job.productIds=(await catalog()).map(x=>x.id);}
      await store.put('job',key,job,u.id);
      await store.put('search',id(),{userId:u.id,query,at:now(),demo:config().demo},u.id);
      return json(await searchView(job,p,lib,url),201);
    }
    const searchMatch=path.match(/^\/api\/search\/([\w-]+)(\/advance)?$/);
    if(searchMatch&&searchMatch[1]!=='suggestions'&&((searchMatch[2]&&method==='POST')||(!searchMatch[2]&&method==='GET'))) {
      let job=await store.get('job',searchMatch[1],u.id);if(!job)throw new HttpError(404,'Search not found');
      if(searchMatch[2])job=await advance(job,u.id);
      return json(await searchView(job,p,lib,url));
    }
    if(path==='/api/search/suggestions'&&method==='GET') {
      const recent=[...new Set((await store.list('search',u.id,30)).map(x=>x.query))].slice(0,6);
      return json({recent,suggested:[`${p.preferences.styles[0]||'clean_girl'} maxi dress`,'wide-leg trousers','long sleeve blouse'],trending:[],note:'Trending stays empty until there is enough real search activity.'});
    }
    if(path==='/api/collections'&&method==='GET')return json({collections:lib.collections});
    if(path==='/api/collections'&&method==='POST') {
      const name=text((await body(request)).name,60);if(!name)throw new HttpError(400,'Collection name required');const created={id:id(),name,productIds:[],system:false};
      await mutate('library',u.id,u.id,libraryInitial(),l=>{if(l.collections.length>=50)throw new HttpError(400,'Collection limit reached');l.collections.push(created);return l;});return json({collection:created},201);
    }
    const coll=path.match(/^\/api\/collections\/([\w-]+)$/);
    if(coll) {
      const collection=lib.collections.find(c=>c.id===coll[1]);if(!collection)throw new HttpError(404,'Collection not found');
      if(method==='GET') {const all=await catalog();return json({collection,items:all.filter(p=>collection.productIds.includes(p.id)).map(publicProduct)});}
      if(method==='DELETE') {if(collection.system)throw new HttpError(400,'The Likes collection cannot be deleted');await mutate('library',u.id,u.id,libraryInitial(),l=>{l.collections=l.collections.filter(c=>c.id!==coll[1]);return l;});await unpublish(u.id,coll[1]);return json({ok:true});}
      if(method==='PATCH') {const data=await body(request);if(data.productId&&!await product(data.productId))throw new HttpError(404,'Product not found');
        const updated=await mutate('library',u.id,u.id,libraryInitial(),l=>{const c=l.collections.find(x=>x.id===coll[1]);if(!c)throw new HttpError(404,'Collection not found');if(c.system)throw new HttpError(400,'Use product like/unlike for the Likes collection');
          if(data.name!==undefined){const n=text(data.name,60);if(!n)throw new HttpError(400,'Name required');c.name=n;}
          // Sharing: public collections appear in "Public collections" and can be opened from a link.
          if(data.public!==undefined){if(typeof data.public!=='boolean')throw new HttpError(400,'Invalid sharing setting');c.public=data.public;}
          if(data.ownerName!==undefined)c.ownerName=shareName(data.ownerName);
          if(data.productId){if(data.remove)c.productIds=c.productIds.filter(x=>x!==data.productId);else if(!c.productIds.includes(data.productId)){if(c.productIds.length>=500)throw new HttpError(400,'Collection item limit reached');c.productIds.push(data.productId);}}return l;});
        const changed=updated.collections.find(x=>x.id===coll[1]);if(changed?.public||data.public===false)await syncPublic(u.id,changed);
        return json({collections:updated.collections});}
    }
    const prod=path.match(/^\/api\/products\/([\w-]+)(?:\/(reaction|outbound|image|price))?$/);
    if(prod) {
      let item=await product(prod[1]);if(!item)throw new HttpError(404,'Product not found');
      if(prod[2]==='price'&&method==='POST'){item=await refreshProductPrice(item);return json({product:publicProduct(item)});}
      if(!prod[2]&&method==='GET') {
        const eligible=rankProducts((await catalog()).filter(x=>config().demo||!x.demo&&x.image&&x.productPage!==false),p,interactions(lib),onboarding,{},'',true);
        return json({product:publicProduct(item),reaction:lib.reactions[item.id]||{},similar:(config().demo?similarProducts(item,eligible):await checkAvailability(similarProducts(item,eligible))).map(publicProduct)});
      }
      if(prod[2]==='reaction'&&method==='POST') {
        const {action}=await body(request);if(!['like','dislike','clear'].includes(action))throw new HttpError(400,'Unknown reaction');
        const updated=await mutate('library',u.id,u.id,libraryInitial(),l=>{
          l.reactions[item.id]={...l.reactions[item.id],liked:action==='like',disliked:action==='dislike',at:now()};
          const likes=l.collections.find(c=>c.id==='likes');likes.productIds=likes.productIds.filter(x=>x!==item.id);if(action==='like')likes.productIds.push(item.id);return l;
        });
        await logInteraction(u.id,{type:'reaction',action,productId:item.id});return json({reaction:updated.reactions[item.id],collections:updated.collections});
      }
      if(prod[2]==='outbound'&&method==='GET') {
        if(!['card','detail'].includes(url.searchParams.get('surface')))throw new HttpError(400,'Specify surface=card or surface=detail');
        if(!await store.reserve(`click:${u.id}`,500,1000000))throw new HttpError(429,'Click limit reached');
        if(item.availability==='out_of_stock')throw new HttpError(410,'This item is no longer available at the retailer.');
        if(!isProductUrl(item.url)||item.productPage===false)throw new HttpError(410,'This reference has no current individual product link. Search for a current listing instead.');
        // Reject redirects to home/category pages. Blocked retailers keep their indexed product URL.
        if(!item.demo&&await allowedByRobots(item.url)){
          try{const checked=await external(item.url,{maxBytes:1500000,accept:'text/html'});
            if([404,410].includes(checked.status)||!isProductUrl(checked.url))throw new HttpError(410,'The retailer no longer has this product page. Please choose another listing.');
          }catch(e){if(e instanceof HttpError)throw e;}
        }
        const shop=shopUrl(item),surface=url.searchParams.get('surface');
        await store.put('event',id(),{type:'outbound_click',userId:u.id,productId:item.id,store:item.store,at:now(),surface,affiliate:shop.affiliate,demo:!!item.demo},u.id);
        await mutate('library',u.id,u.id,libraryInitial(),l=>{const r=l.reactions[item.id]||{};l.reactions[item.id]={...r,clicks:(r.clicks||0)+1};return l;});
        return new Response(null,{status:302,headers:{location:shop.url,'cache-control':'no-store'}});
      }
    }
    if(path==='/api/reactions'&&method==='GET')return json({reactions:lib.reactions});
    if(path==='/api/metrics'&&method==='GET') {
      const events=await store.list('event',u.id,1000);return json({clicks:events.filter(e=>!e.demo).length,sampleClicks:events.filter(e=>e.demo).length,likes:Object.values(lib.reactions).filter(r=>r.liked).length,collections:lib.collections.length});
    }
    if(path==='/api/admin/metrics'&&method==='GET') {
      if(!isAdmin(u))throw new HttpError(403,'Admin access required');
      const events=(await store.list('event',undefined,10000)).filter(e=>!e.demo);
      const brands={};for(const e of events){brands[e.store]??={clicks:0,users:new Set()};brands[e.store].clicks++;brands[e.store].users.add(e.userId);}
      return json({outboundClicks:events.length,uniqueClickers:new Set(events.map(e=>e.userId)).size,byStore:Object.entries(brands).map(([store,m])=>({store,clicks:m.clicks,uniqueClickers:m.users.size})),providerUsage:await store.usage(),window:'Most recent 10,000 events; clicks are not purchases.'});
    }
    throw new HttpError(404,'Endpoint not found');
  } catch(e) {
    if(!(e instanceof HttpError))console.error('API error:',e.message);
    return json({error:e instanceof HttpError?e.message:'Something went wrong. Please try again.'},e instanceof HttpError?e.status:500);
  }
}
