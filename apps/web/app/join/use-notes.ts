'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api,ApiError,explain,sessionPath} from '../api';
import type {JoinResult} from './state';
import {fresh,dirty,edit,parseNote,readResult,beginSave,saved,resolve,type Entry} from './notes-state';

type Entries=Record<string,Entry>;
type Access=(e:unknown)=>void;
// One store per mounted participant membership/session. Slide changes never
// remount it. No token or draft is persisted outside this component.
export function useNotes(join:JoinResult,online:boolean,accessError:Access){
  const [entries,setEntries]=useState<Entries>({});
  const cache=useRef<Entries>({});
  const active=useRef(false),inFlight=useRef(false),network=useRef(online);
  const controller=useRef<AbortController|null>(null);
  const change=useCallback((id:string,fn:(entry:Entry)=>Entry)=>{
    if(!active.current)return;
    const old=cache.current[id]??fresh(),next=fn(old);
    cache.current={...cache.current,[id]:next};setEntries(cache.current);
  },[]);
  const open=useCallback((id:string)=>{
    if(!cache.current[id])change(id,e=>e);
  },[change]);
  const write=useCallback((id:string,value:string)=>change(id,e=>edit(e,value,Date.now())),[change]);
  const flush=useCallback((id:string)=>change(id,e=>({...e,due:0,blocked:false,needsRead:e.blocked||e.needsRead,error:''})),[change]);
  const choose=useCallback((id:string,value:'server'|'draft')=>change(id,e=>resolve(e,value,Date.now())),[change]);
  useEffect(()=>{
    network.current=online;
    if(!online){controller.current?.abort();return;}
    // On reconnect re-read touched notes before any pending write, even when
    // the prior request may have committed but its response was lost.
    for(const id of Object.keys(cache.current))change(id,e=>({...e,needsRead:true,due:0}));
  },[online,change]);
  useEffect(()=>{
    active.current=true;
    let stopped=false;
    async function tick(){
      if(stopped||inFlight.current||!network.current||!navigator.onLine)return;
      const now=Date.now();
      const pair=Object.entries(cache.current).find(([,e])=>!e.busy&&!e.blocked&&e.due<=now&&(e.needsRead||(!e.conflict&&dirty(e))));
      if(!pair)return;
      const [id,entry]=pair;
      const reading=entry.needsRead;
      const next=reading?{...entry,busy:true}:beginSave(entry);
      change(id,()=>next);
      if(!next.busy)return;
      inFlight.current=true;
      const abort=new AbortController();controller.current=abort;
      try{
        const path=sessionPath(join.sessionId,'slides/'+id+'/note');
        const remote=parseNote(await api<unknown>(join.token,path,reading?undefined:next.pending!,abort.signal,reading?undefined:'PUT'));
        if(stopped||abort.signal.aborted)return;
        change(id,e=>reading?readResult(e,remote,Date.now()):saved(e,remote,Date.now()));
      }catch(e){
        if(stopped)return;
        if(e instanceof ApiError&&[401,403,404].includes(e.status)){
          // 404 can be missing note feature flag or release/session denial;
          // retain local draft but do not send again until an explicit retry.
          accessError(e);
          change(id,x=>({...x,busy:false,blocked:true,error:explain(e)}));
        }else if(e instanceof ApiError&&e.code==='SESSION_ENDED'){
          accessError(e);change(id,x=>({...x,busy:false,blocked:true,error:explain(e)}));
        }else if(e instanceof ApiError&&e.code==='NOTE_VERSION_CONFLICT'){
          change(id,x=>({...x,busy:false,needsRead:true,due:0,error:'Đang đối chiếu phiên bản mới.'}));
        }else if(e instanceof ApiError&&[422,409].includes(e.status)){
          change(id,x=>({...x,busy:false,blocked:true,error:explain(e)}));
        }else{
          // Ambiguous outcome: keep the exact pending payload and reconcile
          // through GET before retry. Never substitute a more recent draft.
          change(id,x=>({...x,busy:false,needsRead:true,due:Date.now()+2000,error:'Chưa xác nhận lưu. Bản nháp vẫn còn; sẽ đối chiếu lại khi có kết nối.'}));
        }
      }finally{
        if(!stopped){inFlight.current=false;controller.current=null;
          // Cancellation can occur after commit; force a GET on recovery.
          if(abort.signal.aborted)change(id,e=>({...e,busy:false,needsRead:true,due:0}));}
      }
    }
    const timer=setInterval(()=>void tick(),200);
    return()=>{stopped=true;active.current=false;clearInterval(timer);controller.current?.abort();controller.current=null;inFlight.current=false;};
  },[join,change,accessError]);
  const unsaved=Object.values(entries).some(dirty);
  useEffect(()=>{
    if(!unsaved)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
  },[unsaved]);
  return {entries,open,write,flush,choose,unsaved};
}
export type NotesController=ReturnType<typeof useNotes>;
