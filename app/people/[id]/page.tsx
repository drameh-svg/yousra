'use client';
// A shopper's public profile: her shared outfits and public collections, with likes and followers.
import {useEffect,useState,type CSSProperties} from 'react';
import {useParams} from 'next/navigation';
import Link from 'next/link';
import {ArrowLeft} from 'lucide-react';
import {api} from '@/lib/api';
import {useSession} from '@/components/session-provider';
import {FollowButton} from '@/components/follow-button';
import {OutfitGrid} from '@/components/outfit-grid';
import {CollectionGrid,type PublicCollection} from '@/components/collection-grid';
import type {OutfitCard,PersonSummary} from '@/lib/outfits';

interface Profile{person:Required<PersonSummary>;mine:boolean;following:boolean;signedIn:boolean;outfits:OutfitCard[];collections:PublicCollection[]}
const serif:CSSProperties={fontFamily:"var(--font-serif,'Instrument Serif',Georgia,serif)",fontWeight:400};
const fmt=(n:number)=>n>=1000?`${(n/1000).toFixed(n>=10000?0:1)}K`:String(n);

export default function PersonPage(){
 const {id}=useParams<{id:string}>(),{user}=useSession();
 const [data,setData]=useState<Profile|null>(null),[error,setError]=useState(''),[tab,setTab]=useState<'outfits'|'collections'>('outfits'),[notice,setNotice]=useState('');
 useEffect(()=>{let live=true;api<Profile>(`/people/${id}`).then(d=>{if(live)setData(d)}).catch(e=>{if(live)setError((e as Error).message)});return()=>{live=false};},[id,user]);
 if(error)return <main className="mx-auto max-w-lg px-5 py-20 text-center"><p className="text-sm text-stone-500">{error}</p><Link href="/explore" className="mt-4 inline-block text-sm underline">Back to Explore</Link></main>;
 if(!data)return <main className="py-24 text-center text-sm text-stone-400">Loading…</main>;
 const p=data.person;
 const stats:[string,number][]=[['outfits',p.outfitCount],['likes',p.likeCount],['followers',p.followerCount],['following',p.followingCount]];
 return <main style={{minHeight:'100vh',background:'var(--bg)'}}><div className="mx-auto max-w-6xl px-5 py-8">
  <Link href="/explore" className="mb-6 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800"><ArrowLeft size={15}/>Outfit inspo</Link>
  <header className="mb-8 flex flex-wrap items-center gap-6 rounded-3xl border border-stone-100 bg-white p-6 shadow-sm">
   <div aria-hidden className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[#352D27] text-4xl text-[#BFD8D8]" style={serif}>{p.name.trim().charAt(0).toUpperCase()||'Y'}</div>
   <div className="min-w-0 flex-1">
    <h1 style={serif} className="truncate text-4xl text-[#352D27]">{p.name}</h1>
    <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-stone-500">{stats.map(([label,n])=><div key={label} className="flex items-baseline gap-1"><dt className="sr-only">{label}</dt><dd className="font-semibold text-stone-800">{fmt(n)}</dd><span>{label}</span></div>)}</dl>
   </div>
   {data.mine?<span className="rounded-full bg-stone-100 px-4 py-2 text-xs text-stone-500">This is your profile</span>
    :<FollowButton personId={p.id} following={data.following} onChange={(f,n)=>setData(d=>d?{...d,following:f,person:{...d.person,followerCount:n}}:d)}/>}
  </header>
  <div role="tablist" className="mb-6 inline-flex rounded-full border border-stone-200 bg-white p-1">{([['outfits',`Outfits · ${p.outfitCount}`],['collections',`Collections · ${p.collectionCount}`]] as const).map(([t,label])=><button key={t} role="tab" aria-selected={tab===t} onClick={()=>setTab(t)} className={`rounded-full px-4 py-1.5 text-sm ${tab===t?'bg-stone-900 text-white':'text-stone-500 hover:text-stone-800'}`}>{label}</button>)}</div>
  {notice?<p role="status" className="mb-4 text-sm text-stone-600">{notice}</p>:null}
  {tab==='outfits'?(data.outfits.length?<OutfitGrid items={data.outfits} showAuthor={false} setItems={f=>setData(d=>d?{...d,outfits:f(d.outfits)}:d)} onError={setNotice}/>:<p className="py-16 text-center text-sm text-stone-500">No outfits shared yet.</p>)
   :!data.signedIn?<p className="py-16 text-center text-sm text-stone-500"><Link href="/profile" className="underline">Sign in</Link> to see her collections.</p>
   :data.collections.length?<CollectionGrid list={data.collections} canSave={!data.mine}/>:<p className="py-16 text-center text-sm text-stone-500">No public collections yet.</p>}
 </div></main>;
}
