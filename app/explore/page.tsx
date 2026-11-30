'use client';
// Explore: outfit inspiration posted by the Yusra community. Each outfit links to similar pieces so shoppers
// can recreate it. The Following tab shows outfits and collections from people she follows.
import {useEffect,useState,type CSSProperties} from 'react';
import Link from 'next/link';
import {Plus,Shirt,Users} from 'lucide-react';
import {api} from '@/lib/api';
import {useSession} from '@/components/session-provider';
import {ShareOutfit,STYLES,OCCASIONS} from '@/components/share-outfit';
import type {OutfitCard} from '@/lib/outfits';
import {OutfitGrid} from '@/components/outfit-grid';
import {CollectionGrid,type PublicCollection} from '@/components/collection-grid';

const serif:CSSProperties={fontFamily:"var(--font-serif,'Instrument Serif',Georgia,serif)",fontWeight:400};
const chip=(on:boolean)=>`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs transition-colors ${on?'border-[#352D27] bg-[#352D27] text-white':'border-stone-200 bg-white text-stone-600 hover:border-stone-400'}`;

export default function ExplorePage(){
 const {user}=useSession();
 const [tab,setTab]=useState<'all'|'following'>('all');
 const [items,setItems]=useState<OutfitCard[]|null>(null),[style,setStyle]=useState(''),[occasion,setOccasion]=useState(''),[sharing,setSharing]=useState(false),[notice,setNotice]=useState(''),[tick,setTick]=useState(0);
 const [feed,setFeed]=useState<{people:number;items:OutfitCard[];collections:PublicCollection[]}|null>(null);
 useEffect(()=>{if(tab!=='all')return;let live=true;const q=new URLSearchParams();if(style)q.set('style',style);if(occasion)q.set('occasion',occasion);
  api<{items:OutfitCard[]}>(`/outfits?${q}`).then(d=>{if(live)setItems(d.items)}).catch(()=>{if(live)setItems([])});return()=>{live=false};},[tab,style,occasion,tick,user]);
 useEffect(()=>{if(tab!=='following'||!user)return;let live=true;
  api<{people:number;items:OutfitCard[];collections:PublicCollection[]}>('/outfits/following').then(d=>{if(live)setFeed(d)}).catch(()=>{if(live)setFeed({people:0,items:[],collections:[]})});return()=>{live=false};},[tab,user,tick]);
 return <main style={{minHeight:'100vh',background:'var(--bg)'}}>
  <section className="mx-auto max-w-6xl px-5 pb-16 pt-8">
   <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
    <div><p className="text-[10px] font-bold uppercase tracking-[0.1em] text-stone-400">Community</p><h1 style={serif} className="text-4xl text-[#352D27] sm:text-5xl">Outfit inspo</h1><p className="mt-1 max-w-md text-sm text-stone-500">Real outfits from Yusra girls. Tap one to shop similar pieces and recreate the look.</p></div>
    <button onClick={()=>user?setSharing(true):setNotice('Sign in to share your outfit')} className="inline-flex items-center gap-1.5 rounded-full bg-[#352D27] px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-700"><Plus size={15}/>Share your outfit</button>
   </div>
   <div role="tablist" className="mb-5 inline-flex rounded-full border border-stone-200 bg-white p-1">{([['all','For you'],['following','Following']] as const).map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>setTab(id)} className={`rounded-full px-4 py-1.5 text-sm ${tab===id?'bg-stone-900 text-white':'text-stone-500 hover:text-stone-800'}`}>{label}</button>)}</div>
   {notice?<p role="status" className="mb-4 text-sm text-stone-600">{notice} {!user?<Link href="/profile" className="underline">Sign in</Link>:null}</p>:null}
   {tab==='following'?<Following signedIn={!!user} feed={feed} setFeed={setFeed} onError={setNotice}/>:<>
   <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1"><button className={chip(!style)} onClick={()=>setStyle('')}>All styles</button>{STYLES.map(s=><button key={s.id} className={chip(style===s.id)} onClick={()=>setStyle(c=>c===s.id?'':s.id)}>{s.label}</button>)}</div>
   <div className="mb-6 flex gap-1.5 overflow-x-auto pb-1"><button className={chip(!occasion)} onClick={()=>setOccasion('')}>Any occasion</button>{OCCASIONS.map(o=><button key={o.id} className={chip(occasion===o.id)} onClick={()=>setOccasion(c=>c===o.id?'':o.id)}>{o.label}</button>)}</div>

   {items===null?<p className="py-16 text-center text-sm text-stone-400">Loading outfits…</p>
   :!items.length?<div className="rounded-3xl border border-stone-100 bg-white px-6 py-14 text-center shadow-sm"><Shirt className="mx-auto mb-3 text-stone-300" size={32}/><h2 style={serif} className="text-2xl text-[#352D27]">{style||occasion?'No outfits here yet':'Be the first to share an outfit'}</h2><p className="mx-auto mt-1 max-w-sm text-sm text-stone-500">Post a look you love. We&apos;ll find similar pieces so other girls can recreate it.</p></div>
   :<OutfitGrid items={items} setItems={f=>setItems(c=>c?f(c):c)} onError={setNotice}/>}
   </>}
  </section>
  {sharing?<ShareOutfit onClose={()=>setSharing(false)} onShared={approved=>{setSharing(false);setNotice(approved?'Your outfit is live!':'Thanks! Your outfit will appear once the team has had a look.');setTick(t=>t+1);}}/>:null}
 </main>;
}

function Following({signedIn,feed,setFeed,onError}:{signedIn:boolean;feed:{people:number;items:OutfitCard[];collections:PublicCollection[]}|null;setFeed:(update:(old:{people:number;items:OutfitCard[];collections:PublicCollection[]}|null)=>{people:number;items:OutfitCard[];collections:PublicCollection[]}|null)=>void;onError:(m:string)=>void}){
 if(!signedIn)return <div className="rounded-3xl border border-stone-100 bg-white px-6 py-14 text-center shadow-sm"><Users className="mx-auto mb-3 text-stone-300" size={32}/><h2 style={serif} className="text-2xl text-[#352D27]">See outfits from people you follow</h2><p className="mx-auto mt-1 max-w-sm text-sm text-stone-500">Sign in, then tap Follow on anyone&apos;s profile.</p><Link href="/profile" className="mt-5 inline-block rounded-full bg-[#352D27] px-5 py-2.5 text-sm font-medium text-white">Sign in</Link></div>;
 if(!feed)return <p className="py-16 text-center text-sm text-stone-400">Loading…</p>;
 if(!feed.people)return <div className="rounded-3xl border border-stone-100 bg-white px-6 py-14 text-center shadow-sm"><Users className="mx-auto mb-3 text-stone-300" size={32}/><h2 style={serif} className="text-2xl text-[#352D27]">You&apos;re not following anyone yet</h2><p className="mx-auto mt-1 max-w-sm text-sm text-stone-500">Tap a name on any outfit to open her profile, then tap Follow.</p></div>;
 return <div className="space-y-10">
  {feed.collections.length?<section><h2 style={serif} className="mb-3 text-2xl text-[#352D27]">Their collections</h2><CollectionGrid list={feed.collections}/></section>:null}
  <section>{feed.collections.length?<h2 style={serif} className="mb-3 text-2xl text-[#352D27]">Their outfits</h2>:null}
   {feed.items.length?<OutfitGrid items={feed.items} setItems={f=>setFeed(c=>c?{...c,items:f(c.items)}:c)} onError={onError}/>:<p className="py-10 text-center text-sm text-stone-500">No outfits from the people you follow yet.</p>}</section>
 </div>;
}
