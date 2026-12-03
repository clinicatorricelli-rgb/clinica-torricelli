import React,{useEffect,useState} from 'react';import {supabase} from './supabase';
import {catalog} from './catalog.mjs';import {duration} from './booking.mjs';

// Antecedência mínima por serviço (pedido do usuário em 03/12): a Eduarda escolhe aqui e vale na
// hora nos horários do site, no agendamento e na remarcação. Em branco, vale a regra geral.
const options=[0,30,60,90,120,180,240,360,720,1440,2880];
const label=m=>m===0?'Sem antecedência':duration(m);

export default function ServiceNotice({globalNotice}){
 const [values,setValues]=useState(null),[busy,setBusy]=useState(null),[message,setMessage]=useState('');
 useEffect(()=>{let alive=true;
  supabase.from('services').select('id,min_notice_minutes').then(({data,error})=>{if(alive)setValues(error?{}:Object.fromEntries((data||[]).map(s=>[s.id,s.min_notice_minutes])));});
  return()=>{alive=false;};
 },[]);
 async function change(service,raw){
  const minutes=raw===''?null:Number(raw);setBusy(service.id);setMessage('');
  try{
   const {data,error}=await supabase.rpc('admin_set_service_notice',{p_service_id:service.id,p_minutes:minutes});
   if(error||!data?.ok)throw error||new Error(data?.reason);
   setValues(v=>({...v,[service.id]:minutes}));
   setMessage(`${service.name} · ${service.variant}: ${minutes===null?`volta à regra geral (${label(globalNotice)})`:`antecedência de ${label(minutes)}`}. Já vale no site.`);
  }catch{setMessage('Não foi possível salvar. Confira a sessão e o segundo fator.');}
  finally{setBusy(null);}
 }
 return <section className="service-notice" aria-labelledby="service-notice-title">
  <h3 id="service-notice-title">Antecedência por serviço</h3>
  <p className="account-details-hint">Com quanto tempo de antecedência a cliente pode marcar cada serviço. "Regra geral" usa a antecedência mínima acima ({label(globalNotice)}). A mudança vale na hora no site.</p>
  {message&&<p className="message" role="status">{message}</p>}
  {!values?<p role="status">Carregando…</p>:<div className="notice-list">{catalog.map(s=><label key={s.id} className="notice-row">
   <span>{s.name} · {s.variant}</span>
   <select value={values[s.id]??''} disabled={busy===s.id} onChange={e=>change(s,e.target.value)}>
    <option value="">Regra geral ({label(globalNotice)})</option>
    {options.map(m=><option key={m} value={m}>{label(m)}</option>)}
   </select></label>)}</div>}
 </section>;
}
