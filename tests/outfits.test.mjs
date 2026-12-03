import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.AUTH_MODE='local';process.env.STORAGE='local';process.env.NODE_ENV='test';process.env.PRIORITY_SITES='';process.env.STARTER_POOL='false';process.env.APP_ORIGIN='http://localhost:3000';
for(const k of ['SERPER_API_KEY','GEMINI_API_KEY','ANTHROPIC_API_KEY','DISCOVERY_PROVIDER','VISION_PROVIDER'])delete process.env[k];
process.env.ADMIN_EMAILS='team@example.com';process.env.OUTFIT_REPORTS_TO_HIDE='2';
process.env.LOCAL_DB_PATH=join(await mkdtemp(join(tmpdir(),'yousra-outfits-')),'test.sqlite');
const {handle}=await import('../src/api.mjs');
const {similarProducts}=await import('../src/outfits.mjs');
const {settleBackground}=await import('../src/background.mjs');
// Tiny JPEG sharp can re-encode (the old 1x1 PNG fixture fails libpng in this environment).
const photo='data:image/jpeg;base64,/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKWAAc//2Q==';
const client=()=>{let jar='';return async(path,method='GET',data)=>{const r=await handle(new Request('http://localhost:3000/api'+path,{method,headers:{cookie:jar,...(method!=='GET'?{'content-type':'application/json',origin:'http://localhost:3000'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})}));const set=r.headers.getSetCookie();if(set.length)jar=set.map(x=>x.split(';')[0]).join('; ');return {status:r.status,type:r.headers.get('content-type'),data:r.headers.get('content-type')?.includes('json')?await r.json():null};};};
const community=x=>!String(x.id).startsWith('explore-');

test('similar products: category, colour and words decide; coverage rules filter',()=>{
  const base={image:'x',attributes:{},evidence:{},confidence:0.9};
  const catalog=[{...base,id:'a',title:'Beige oversized knit cardigan',category:'outerwear',colors:['beige']},{...base,id:'b',title:'Black knit cardigan',category:'outerwear',colors:['black']},{...base,id:'c',title:'Beige linen trousers',category:'pants',colors:['beige']}];
  const got=similarProducts({label:'Beige cardigan',category:'outerwear',colors:['beige'],query:'beige oversized knit cardigan'},catalog,null,4).map(p=>p.id);
  assert.deepEqual(got.slice(0,2),['a','b']);assert.ok(!got.includes('c'));
});

test('outfit posts: private until approved, then likeable; reports hide them',async()=>{
  const ana=client(),team=client(),other=client(),anon=client();
  await ana('/auth/signup','POST',{email:'ana@example.com',password:'test-password-1'});
  await team('/auth/signup','POST',{email:'team@example.com',password:'test-password-1'});
  await other('/auth/signup','POST',{email:'other@example.com',password:'test-password-1'});
  assert.equal((await ana('/outfits','POST',{image:photo,caption:'Eid look'})).status,400,'consent required');
  const made=await ana('/outfits','POST',{image:photo,caption:'Eid look',styles:['earthy','nope'],occasion:'eid & events',consent:true,pieces:[{label:'Cream abaya',url:'javascript:alert(1)'}]});
  assert.equal(made.status,201);const id=made.data.post.id;assert.equal(made.data.post.status,'pending');
  await settleBackground();
  assert.equal((await other(`/outfits/${id}`)).status,404,'pending is private');
  assert.equal((await anon(`/outfits/${id}/image`)).status,404);
  assert.ok((await ana('/outfits')).data.items.some(x=>x.id===id),'author sees her own pending post');
  assert.equal((await other('/outfits')).data.items.filter(community).length,0,'pending community post stays private');
  const own=await ana(`/outfits/${id}`);assert.deepEqual(own.data.styles,['earthy']);assert.equal(own.data.tagged[0].url,null,'unsafe link dropped');
  assert.equal((await ana(`/admin/outfits`)).status,403);
  assert.equal((await team('/admin/outfits')).data.items.length,1);
  assert.equal((await team(`/admin/outfits/${id}`,'POST',{decision:'approved'})).status,200);
  assert.equal((await anon(`/outfits/${id}`)).status,200,'approved is public');
  const img=await anon(`/outfits/${id}/image`);assert.equal(img.status,200);assert.match(img.type,/^image\/(jpeg|png)$/);
  assert.equal((await other(`/outfits/${id}/like`,'POST',{like:true})).data.likeCount,1);
  assert.equal((await other('/outfits')).data.items.find(x=>x.id===id)?.liked,true);
  await other(`/outfits/${id}/report`,'POST',{reason:'not an outfit'});await team(`/outfits/${id}/report`,'POST',{reason:'x'});
  assert.equal((await anon('/outfits')).data.items.filter(community).length,0,'two reports hide community post');
  assert.equal((await other(`/outfits/${id}`,'DELETE')).status,404,'only the author or team can delete');
  assert.equal((await ana(`/outfits/${id}`,'DELETE')).status,200);
  const teamPost=await team('/outfits','POST',{image:photo,consent:true});assert.equal(teamPost.data.post.status,'approved','team posts skip review');
  await settleBackground();
});

test('curated localboard pins seed Explore (streetwear + y2k + earthy)',async()=>{
  const {defaultPreferences}=await import('../src/preferences.mjs');
  const anon=client(),other=client();
  await other('/auth/signup','POST',{email:'viewer@example.com',password:'test-password-1'});
  const swipes=Array.from({length:15},(_,i)=>({id:`onboard-${i+1}`,like:i%2===0}));
  await other('/profile','PUT',{swipes,completeOnboarding:true,preferences:defaultPreferences()});
  const all=(await anon('/outfits')).data.items;
  const street=all.filter(x=>x.styles?.includes('streetwear')&&String(x.id).startsWith('explore-streetwear-'));
  const y2k=all.filter(x=>x.styles?.includes('y2k')&&String(x.id).startsWith('explore-y2k-'));
  const earthy=all.filter(x=>x.styles?.includes('earthy')&&String(x.id).startsWith('explore-earthy-'));
  const coquette=all.filter(x=>String(x.id).startsWith('explore-coquette-'));
  assert.ok(street.length>=16,'streetwear board pins are on Explore');
  assert.ok(y2k.length>=18,'y2k board pins are on Explore');
  assert.ok(earthy.length>=10,'earthy board pins are on Explore');
  assert.ok(coquette.length>=19,'attachment coquette looks are on Explore');
  const coq=await anon(`/outfits/${coquette[0].id}`);
  assert.equal(coq.status,200);
  assert.ok(coq.data.pieces?.[0]?.products?.[0]?.description,'pre-described listing text is present');
  assert.ok(coq.data.pieces[0].products[0].shopAvailable);
  assert.ok(street[0].image.startsWith('/explore/streetwear/'),'curated cards use public image URLs');
  const filtered=(await anon('/outfits?style=streetwear')).data.items;
  assert.ok(filtered.length&&filtered.every(x=>x.styles.includes('streetwear')));
  const pin=street[0];
  const detail=await anon(`/outfits/${pin.id}`);
  assert.equal(detail.status,200);
  assert.equal(detail.data.status,'approved');
  assert.ok(detail.data.image.startsWith('/explore/'));
  assert.ok(detail.data.pieceCount>=1,'curated pins are shoppable');
  assert.ok(detail.data.pieces?.length>=1);
  const shop=detail.data.pieces[0].products[0];
  assert.ok(shop,'pin photo is exposed as a product card');
  assert.ok(String(shop.id).startsWith('product-explore-'));
  assert.ok(shop.image.startsWith('/explore/'),'product card uses the localboard photo');
  assert.equal(shop.shopAvailable,true,'shop link is a real retailer product page');
  assert.ok(shop.sourceUrl.startsWith('https://'));
  assert.ok(detail.data.tagged?.some(t=>t.url),'tagged shop link present');
  const productPage=await other(`/products/${shop.id}`);
  assert.equal(productPage.status,200);
  assert.ok(productPage.data.product.image.startsWith('/explore/'));
  const photoRes=await anon(`/outfits/${pin.id}/image`);
  assert.equal(photoRes.status,200);assert.match(photoRes.type,/^image\/jpeg/);
  assert.equal((await other(`/outfits/${pin.id}/like`,'POST',{like:true})).data.likeCount,1);
  assert.equal((await other(`/outfits/${pin.id}`,'DELETE')).status,403,'curated pins are not deletable by shoppers');
  const earthyImg=await anon(`/outfits/${earthy[0].id}/image`);
  assert.equal(earthyImg.status,200);assert.match(earthyImg.type,/^image\/jpeg/);
});

test('curated owner id is a UUID (Supabase records.owner)',async()=>{
  const {CURATED_OUTFIT_OWNER}=await import('../src/explore-pins.mjs');
  assert.match(CURATED_OUTFIT_OWNER,/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
});

test('short feedback form (v3) is validated and summarised',async()=>{
  const {validateReview,summarize}=await import('../src/reviews.mjs');
  assert.throws(()=>validateReview({version:3,solution:4,overall:5,sentence:'Love it'}),/how hard/);
  assert.equal(validateReview({version:3,problem:2,solution:3,overall:4}).sentence,'','review text is optional');
  const r=validateReview({version:3,problem:5,solution:4,overall:5,sentence:'Love it',quoteOk:true});
  assert.equal(r.version,3);
  const s=summarize([r,{...r,problem:3,solution:2}]);
  assert.equal(s.problem,4);assert.equal(s.solution,3);assert.equal(s.problemHigh,50);assert.equal(s.v3,2);
});
