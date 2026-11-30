'use client';
// Masonry grid of community outfits with likes and a link to each author's profile. Used on Explore,
// profiles and Saved → Liked outfits.
import Image from 'next/image';
import Link from 'next/link';
import {Heart} from 'lucide-react';
import {api} from '@/lib/api';
import {useSession} from '@/components/session-provider';
import type {OutfitCard} from '@/lib/outfits';

export function OutfitGrid({items,setItems,onError,showAuthor=true}:{items:OutfitCard[];setItems:(update:(old:OutfitCard[])=>OutfitCard[])=>void;onError?:(message:string)=>void;showAuthor?:boolean}){
 const {user}=useSession();
 const like=async(o:OutfitCard)=>{if(!user){onError?.('Sign in to like outfits');return;}
  setItems(c=>c.map(x=>x.id===o.id?{...x,liked:!o.liked,likeCount:x.likeCount+(o.liked?-1:1)}:x));
  try{await api(`/outfits/${o.id}/like`,'POST',{like:!o.liked});}catch{setItems(c=>c.map(x=>x.id===o.id?o:x));onError?.('Could not update the like');}};
 return <div className="masonry">{items.map(o=><div key={o.id} className="group relative overflow-hidden rounded-2xl bg-white shadow-sm">
  <Link href={`/explore/outfit/${o.id}`} className="block"><div className="relative aspect-[3/4] w-full bg-stone-100"><Image src={o.image} alt={o.caption||`Outfit by ${o.authorName}`} fill unoptimized sizes="(max-width:600px) 50vw, 33vw" className="object-cover transition-transform duration-500 group-hover:scale-[1.02]"/>
   {o.status!=='approved'?<span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] text-stone-700">{o.status==='rejected'?'Not approved':'Waiting for review'}</span>:null}</div></Link>
  <div className="flex items-center justify-between gap-2 px-3 py-2.5"><div className="min-w-0">
    {showAuthor?(o.authorId?<Link href={`/people/${o.authorId}`} className="block truncate text-xs font-medium text-stone-800 hover:underline">{o.authorName}</Link>:<p className="truncate text-xs font-medium text-stone-800">{o.authorName}</p>):null}
    <p className="truncate text-[11px] text-stone-400">{o.pieceCount?`${o.pieceCount} pieces to shop`:o.detection==='pending'?'Finding pieces…':(o.caption||'Outfit')}</p></div>
   <button aria-label={o.liked?'Unlike':'Like'} onClick={()=>void like(o)} disabled={o.status!=='approved'} className="flex shrink-0 items-center gap-1 text-xs text-stone-500 disabled:opacity-30"><Heart size={15} className={o.liked?'fill-[#C0504D] text-[#C0504D]':''}/>{o.likeCount||''}</button></div>
 </div>)}</div>;
}
