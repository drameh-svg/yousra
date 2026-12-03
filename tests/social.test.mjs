import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.AUTH_MODE='local';process.env.STORAGE='local';process.env.NODE_ENV='test';process.env.PRIORITY_SITES='';process.env.STARTER_POOL='false';process.env.APP_ORIGIN='http://localhost:3000';
for(const k of ['SERPER_API_KEY','GEMINI_API_KEY','ANTHROPIC_API_KEY','DISCOVERY_PROVIDER','VISION_PROVIDER'])delete process.env[k];
process.env.ADMIN_EMAILS='team@example.com';
process.env.LOCAL_DB_PATH=join(await mkdtemp(join(tmpdir(),'yousra-social-')),'test.sqlite');
const {handle}=await import('../src/api.mjs');
const {settleBackground}=await import('../src/background.mjs');
const {curatedProducts}=await import('../src/curated.mjs');
const photo='data:image/jpeg;base64,/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKWAAc//2Q==';
const client=()=>{let jar='';return async(path,method='GET',data)=>{const r=await handle(new Request('http://localhost:3000/api'+path,{method,headers:{cookie:jar,...(method!=='GET'?{'content-type':'application/json',origin:'http://localhost:3000'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})}));const set=r.headers.getSetCookie();if(set.length)jar=set.map(x=>x.split(';')[0]).join('; ');return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():null};};};

test('profiles, follows, saved collections and liked outfits',async()=>{
  const sara=client(),lina=client(),anon=client();
  await sara('/auth/signup','POST',{email:'team@example.com',password:'test-password-1'});
  await lina('/auth/signup','POST',{email:'lina@example.com',password:'test-password-1'});
  // Sara (auto-approved as admin) shares an outfit and a public collection.
  const post=(await sara('/outfits','POST',{image:photo,caption:'Eid look',authorName:'Sara',consent:true})).data.post;
  await settleBackground();
  const card=(await anon('/outfits')).data.items.find(x=>x.id===post.id);
  assert.ok(card.authorId,'cards link to the author');assert.ok(!JSON.stringify(card).includes('team@example.com'));
  const made=(await sara('/collections','POST',{name:'Eid'})).data.collection;
  await sara(`/collections/${made.id}`,'PATCH',{productId:curatedProducts[0].id});
  await sara(`/collections/${made.id}`,'PATCH',{public:true,ownerName:'Sara'});

  // Profile: visible signed out (outfits only), with collections for signed-in viewers.
  const out=(await anon(`/people/${card.authorId}`)).data;
  assert.equal(out.person.name,'Sara');assert.equal(out.outfits.length,1);assert.equal(out.collections.length,0);assert.equal(out.signedIn,false);
  let view=(await lina(`/people/${card.authorId}`)).data;
  assert.equal(view.collections.length,1);assert.equal(view.collections[0].ownerId,card.authorId);assert.equal(view.following,false);
  assert.equal((await anon(`/people/${card.authorId}/follow`,'POST',{follow:true})).status,401);
  assert.equal((await sara(`/people/${card.authorId}/follow`,'POST',{follow:true})).status,400,'no self-follow');
  assert.equal((await lina('/people/nobody123/follow','POST',{follow:true})).status,404);

  // Follow → counts, following list and the Following tab.
  assert.equal((await lina('/outfits/following')).data.items.length,0);
  const f=(await lina(`/people/${card.authorId}/follow`,'POST',{follow:true})).data;assert.equal(f.following,true);assert.equal(f.followerCount,1);
  await lina(`/people/${card.authorId}/follow`,'POST',{follow:true});
  view=(await lina(`/people/${card.authorId}`)).data;assert.equal(view.following,true);assert.equal(view.person.followerCount,1,'following twice counts once');
  assert.deepEqual((await lina('/following')).data.people.map(p=>p.name),['Sara']);
  const feed=(await lina('/outfits/following')).data;assert.equal(feed.items.length,1);assert.equal(feed.collections.length,1);

  // Likes show on the profile and in Saved → Liked outfits.
  await lina(`/outfits/${post.id}/like`,'POST',{like:true});
  assert.equal((await lina(`/people/${card.authorId}`)).data.person.likeCount,1);
  assert.deepEqual((await lina('/outfits/liked')).data.items.map(x=>x.id),[post.id]);
  assert.equal((await sara('/outfits/liked')).data.items.length,0);

  // Bookmark her collection: it stays hers, keeps updating, and goes away if she makes it private.
  assert.equal((await sara(`/public-collections/${made.id}/save`,'POST',{save:true})).status,400,'not your own');
  assert.equal((await lina(`/public-collections/${made.id}/save`,'POST',{save:true})).data.saved,true);
  assert.equal((await lina(`/public-collections/${made.id}`)).data.collection.saved,true);
  assert.equal((await lina('/public-collections')).data.collections[0].saved,true);
  await sara(`/collections/${made.id}`,'PATCH',{productId:curatedProducts[1].id});
  assert.equal((await lina('/saved-collections')).data.collections[0].count,2,'stays in sync');
  await sara(`/collections/${made.id}`,'PATCH',{public:false});
  assert.equal((await lina('/saved-collections')).data.collections.length,0,'private again');
  assert.equal((await lina(`/public-collections/${made.id}/save`,'POST',{save:true})).status,404);

  // Unfollow, then account deletion takes her out of follower counts.
  await lina(`/people/${card.authorId}/follow`,'POST',{follow:false});
  assert.equal((await lina(`/people/${card.authorId}`)).data.person.followerCount,0);
  await lina(`/people/${card.authorId}/follow`,'POST',{follow:true});
  await lina('/account','DELETE',{confirm:'DELETE'});
  assert.equal((await anon(`/people/${card.authorId}`)).data.person.followerCount,0);
});
