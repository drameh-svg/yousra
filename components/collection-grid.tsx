'use client';
// Grid of shared (public) collections: four-piece cover, owner's profile link and a bookmark to save it.
import {useState} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {Bookmark} from 'lucide-react';
import {api,type ApiProduct} from '@/lib/api';

export interface PublicCollection{id:string;name:string;ownerName:string;ownerId:string|null;count:number;updatedAt:string;cover:ApiProduct[];saved?:boolean}

export function SaveCollectionButton({id,saved,onChange,label=false}:{id:string;saved:boolean;onChange?:(saved:boolean)=>void;label?:boolean}){
 const [on,setOn]=useState(saved),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function toggle(){setBusy(true);setError('');const next=!on;setOn(next);
  try{await api(`/public-collections/${id}/save`,'POST',{save:next});onChange?.(next);}catch(e){setOn(!next);setError(e instanceof Error?e.message:'Could not save');}finally{setBusy(false);}}
 return <span className="inline-flex items-center gap-2"><button type="button" disabled={busy} aria-pressed={on} aria-label={on?'Remove from saved collections':'Save this collection'} onClick={e=>{e.preventDefault();e.stopPropagation();void toggle();}}
  className={label?`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm ${on?'border-stone-300 bg-white text-stone-700':'border-[#352D27] bg-[#352D27] text-white'}`:'flex h-8 w-8 items-center justify-center rounded-full bg-white/95 text-stone-700 shadow-sm'}>
  <Bookmark size={label?14:15} className={on?'fill-current':''}/>{label?(on?'Saved':'Save collection'):null}</button>{error?<span role="alert" className="text-xs text-red-700">{error}</span>:null}</span>;
}

export function CollectionGrid({list,canSave=true,onUnsave}:{list:PublicCollection[];canSave?:boolean;onUnsave?:(id:string)=>void}){
 return <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">{list.map(c=><div key={c.id} className="group relative rounded-2xl border border-stone-100 bg-white p-2 shadow-sm hover:shadow-md">
  <Link href={`/collections/${c.id}`} className="block">
   <div className="grid aspect-square grid-cols-2 gap-1 overflow-hidden rounded-xl bg-stone-100">{Array.from({length:4},(_,i)=>c.cover[i]?.image?<div key={i} className="relative"><Image src={c.cover[i].image!} alt="" fill unoptimized sizes="120px" className="object-cover"/></div>:<div key={i} className="bg-stone-100"/>)}</div>
   <p className="mt-2 truncate px-1 text-sm font-medium text-stone-800 group-hover:underline">{c.name}</p></Link>
  <p className="truncate px-1 pb-1 text-[11px] text-stone-400">by {c.ownerId?<Link href={`/people/${c.ownerId}`} className="hover:underline">{c.ownerName}</Link>:c.ownerName} · {c.count} piece{c.count===1?'':'s'}</p>
  {canSave&&c.saved!==undefined?<div className="absolute right-3 top-3"><SaveCollectionButton id={c.id} saved={!!c.saved} onChange={s=>{if(!s)onUnsave?.(c.id)}}/></div>:null}
 </div>)}</div>;
}
