'use client';
// Follow / Following toggle for a public profile. Signed-out shoppers are sent to sign in.
import {useState} from 'react';
import Link from 'next/link';
import {api} from '@/lib/api';
import {useSession} from '@/components/session-provider';

export function FollowButton({personId,following,onChange,size='md'}:{personId:string;following:boolean;onChange?:(following:boolean,followerCount:number)=>void;size?:'sm'|'md'}){
 const {user}=useSession();
 const [on,setOn]=useState(following),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const pad=size==='sm'?'px-3 py-1 text-xs':'px-5 py-2 text-sm';
 if(!user)return <Link href="/profile" className={`inline-flex items-center rounded-full bg-[#352D27] font-medium text-white ${pad}`}>Sign in to follow</Link>;
 async function toggle(){setBusy(true);setError('');const next=!on;setOn(next);
  try{const d=await api<{following:boolean;followerCount:number}>(`/people/${personId}/follow`,'POST',{follow:next});setOn(d.following);onChange?.(d.following,d.followerCount);}
  catch(e){setOn(!next);setError(e instanceof Error?e.message:'Could not update');}finally{setBusy(false);}}
 return <span className="inline-flex items-center gap-2"><button disabled={busy} aria-pressed={on} onClick={()=>void toggle()} className={`rounded-full border font-medium transition-colors ${pad} ${on?'border-stone-300 bg-white text-stone-700 hover:border-stone-500':'border-[#352D27] bg-[#352D27] text-white hover:bg-stone-700'}`}>{on?'Following':'Follow'}</button>{error?<span role="alert" className="text-xs text-red-700">{error}</span>:null}</span>;
}
