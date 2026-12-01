import {useEffect,useRef,useState,useCallback} from "react";
import {quickOrderPayment} from "@/data/quickOrderPayment";
// Only the existing explicitly scoped Sandbox tenant is offered the new
// payment API. This client filter is not an authorization boundary.
const TEST_TENANT="13c9bb08-927b-4f9c-a2ef-b320ef7eed99";
const blank={ready:false,enabled:false,methods:[],preference:"",payment:null,error:""};
export function useQuickOrderPayment(tenantId,displayId,allowed){
 const active=Boolean(allowed&&tenantId===TEST_TENANT&&/^quick-order-[A-Za-z0-9_-]{1,128}$/.test(displayId||""));
 const scope=active?tenantId+":"+displayId:"";
 const [record,setRecord]=useState(null);
 const current=record?.scope===scope?record:blank;
 const alive=useRef(""),working=useRef(false),serial=useRef(0);
 const apply=useCallback((result,error="",seq=serial.current)=>{
  if(alive.current!==scope||seq!==serial.current)return;
  setRecord(previous=>({...(previous?.scope===scope?previous:blank),...result,scope,ready:true,error}));
 },[scope]);
 const run=useCallback(async(action,extra={})=>{
  if(!scope||(working.current&&(working.current!=="status"||action==="status")))throw Error("POS_PAYMENT_BUSY");
  working.current=action;const seq=++serial.current;
  try{
   const data=await quickOrderPayment(tenantId,displayId,action,extra);
   apply(data,"",seq);return data;
  }catch(e){
   // Never re-display a potentially payable QR when the read is uncertain.
   apply({},String(e?.message||"POS_PAYMENT_UNAVAILABLE"),seq);throw e;
  }finally{if(alive.current===scope&&seq===serial.current)working.current=false;}
 },[scope,tenantId,displayId,apply]);
 useEffect(()=>{
  alive.current=scope;working.current=false;++serial.current;
  if(!scope)return;
  let stopped=false,timer;
  const poll=async()=>{
   if(stopped)return;
   let delay=4000;
   if(!working.current){
    try{const result=await run("status");if(!result.enabled)delay=30000;}catch{delay=8000;}
   }
   if(!stopped)timer=setTimeout(poll,delay);
  };
  poll();return()=>{stopped=true;clearTimeout(timer);alive.current="";++serial.current;working.current=false;};
 },[scope,run]);
 return {...current,active,run};
}
