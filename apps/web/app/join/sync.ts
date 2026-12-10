'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {io,type Socket} from 'socket.io-client';
import {api,ApiError,denied,sessionPath} from '../api';
import {acceptSnapshot,parseHint,parseSnapshot,type JoinResult,type LiveSnapshot,type Hint} from './state';

export type Connection='connecting'|'syncing'|'live'|'http'|'offline';
export type Terminal='ended'|'denied'|'expired';
function transportOrigin(value:string){
  if(!value)return window.location.origin;
  const u=new URL(value);
  const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||
    (u.protocol!=='https:'&&!(u.protocol==='http:'&&local&&window.location.protocol==='http:')))throw Error('Invalid realtime origin');
  return u.origin;
}

export function useParticipantSync(join:JoinResult,socketOrigin:string,terminate:(reason:Terminal)=>void){
  const [snapshot,setSnapshot]=useState<LiveSnapshot>(join.snapshot);
  const [connection,setConnection]=useState<Connection>('connecting');
  const [accessReady,setAccessReady]=useState(false);
  const refreshRef=useRef<()=>void>(()=>{});
  const accessRef=useRef<(error:unknown)=>void>(()=>{});
  const refresh=useCallback(()=>refreshRef.current(),[]);
  const accessError=useCallback((error:unknown)=>accessRef.current(error),[]);
  useEffect(()=>{
    const {token,sessionId}=join;
    let current=join.snapshot,watermark=current.sequence;
    let stopped=false,running=false,dirty=false,socketReady=false,failures=0,lastAttempt=0,nextConnectAt=0;
    let retry:ReturnType<typeof setTimeout>|undefined;
    let controller:AbortController|undefined;
    let socket:Socket|undefined;
    let expiredTimer:ReturnType<typeof setTimeout>|undefined;
    const isExpired=()=>Date.now()>=Date.parse(join.expiresAt);
    function finish(reason:Terminal){
      if(stopped)return;
      stopped=true;setAccessReady(false);
      controller?.abort();
      socket?.disconnect();
      if(retry)clearTimeout(retry);
      if(expiredTimer)clearTimeout(expiredTimer);
      terminate(reason);
    }
    function retryLater(){
      if(stopped||retry||!navigator.onLine)return;
      // Bounded backoff even if a higher hint arrives before its snapshot.
      retry=setTimeout(()=>{retry=undefined;requestRefresh();},Math.min(4000,250*2**Math.min(failures,4)));
    }
    function connect(){
      if(!stopped&&navigator.onLine&&socket&&!socket.connected&&!socket.active&&Date.now()>=nextConnectAt){nextConnectAt=Date.now()+2000;socket.connect();}
    }
    function requestRefresh(){
      if(stopped)return;
      if(isExpired()){finish('expired');return;}
      if(!navigator.onLine){setAccessReady(false);setConnection('offline');return;}
      dirty=true;
      if(!running)void drain();
    }
    async function drain(){
      running=true;
      try{
        // Coalesce overlapping ready/events/focus requests. At most two
        // immediate fetches per drain; a stale response never changes UI.
        for(let i=0;i<2&&dirty&&!stopped;i++){
          dirty=false;lastAttempt=Date.now();
          controller=new AbortController();
          try{
            const raw=await api<unknown>(token,sessionPath(sessionId,'snapshot'),undefined,controller.signal);
            if(stopped)return;
            if(!navigator.onLine){setAccessReady(false);setConnection('offline');return;}
            if(isExpired()){finish('expired');return;}
            const next=acceptSnapshot(current,parseSnapshot(raw,sessionId),watermark);
            if(!next){failures++;setConnection('syncing');retryLater();continue;}
            failures=0;
            if(retry){clearTimeout(retry);retry=undefined;}
            if(next.state==='ended'){finish('ended');return;}
            current=next;watermark=Math.max(watermark,next.sequence);
            setSnapshot(next);setAccessReady(true);setConnection(socketReady?'live':'http');
            connect();
          }catch(error){
            if(stopped)return;
            if(denied(error)){finish(isExpired()?'expired':'denied');return;}
            failures++;setAccessReady(false);setConnection('offline');retryLater();
          }
        }
      }finally{running=false;if(dirty&&!stopped)retryLater();}
    }
    function hint(kind:Hint['kind'],raw:unknown){
      if(stopped)return;
      const event=parseHint(raw,sessionId,kind);
      if(!event||event.sequence<=watermark)return;
      watermark=event.sequence;setConnection('syncing');requestRefresh();
    }
    function lost(){
      if(stopped)return;
      socketReady=false;setAccessReady(false);nextConnectAt=Date.now()+2000;
      setConnection(navigator.onLine?'syncing':'offline');requestRefresh();
    }
    function online(){
      if(stopped)return;
      nextConnectAt=0;setAccessReady(false);setConnection('syncing');requestRefresh();connect();
    }
    function offline(){
      if(stopped)return;
      socketReady=false;setAccessReady(false);setConnection('offline');controller?.abort();socket?.disconnect();
    }
    function visible(){if(document.visibilityState==='visible')requestRefresh();}
    refreshRef.current=requestRefresh;
    accessRef.current=error=>{
      if(stopped)return;
      if(error instanceof ApiError){
        if(error.status===401||error.status===403){finish(isExpired()?'expired':'denied');return;}
        if(error.status===404||error.status===409)requestRefresh();
      }
    };
    try{
      socket=io(transportOrigin(socketOrigin),{autoConnect:false,transports:['websocket'],forceNew:true,
        reconnection:true,reconnectionDelay:1000,reconnectionDelayMax:4000,timeout:5000,withCredentials:false,
        auth:{token,sessionId}});
      socket.on('session.ready',(ready:unknown)=>{
        if(stopped||typeof ready!=='object'||ready===null||!('sessionId'in ready)||ready.sessionId!==sessionId)return;
        socketReady=true;setConnection('syncing');requestRefresh();
      });
      socket.on('session.changed',raw=>hint('session.changed',raw));
      socket.on('session.ended',raw=>hint('session.ended',raw));
      socket.on('disconnect',lost);
      socket.on('connect_error',lost);
      connect();
    }catch{
      // Invalid/unavailable transport configuration: HTTP fallback only.
      socket=undefined;
    }
    const tick=setInterval(()=>{
      if(stopped)return;
      if(isExpired()){finish('expired');return;}
      if(document.visibilityState==='visible'&&Date.now()-lastAttempt>=(socketReady?10000:4000))requestRefresh();
    },1000);
    expiredTimer=setTimeout(()=>finish('expired'),Math.max(0,Math.min(2147483647,Date.parse(join.expiresAt)-Date.now())));
    window.addEventListener('online',online);window.addEventListener('offline',offline);window.addEventListener('focus',visible);
    document.addEventListener('visibilitychange',visible);
    requestRefresh();
    return()=>{
      stopped=true;clearInterval(tick);if(retry)clearTimeout(retry);if(expiredTimer)clearTimeout(expiredTimer);
      controller?.abort();socket?.removeAllListeners();socket?.disconnect();
      refreshRef.current=()=>{};accessRef.current=()=>{};
      window.removeEventListener('online',online);window.removeEventListener('offline',offline);window.removeEventListener('focus',visible);
      document.removeEventListener('visibilitychange',visible);
    };
  },[join,socketOrigin,terminate]);
  return {snapshot,connection,refresh,accessError,accessReady};
}
