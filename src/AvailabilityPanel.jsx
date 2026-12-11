import React,{useEffect,useState} from 'react';import {supabase} from './supabase';import {catalog,money,lateFee} from './catalog.mjs';
import {when,reasonMessage,ruleSummary,duration,addDays} from './booking.mjs';
import DatePicker from './DatePicker';
// Até quantos dias à frente a agenda aceita consulta (clinic_settings.availability_horizon_days).
const HORIZON_DAYS=90;
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const clock=s=>new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(new Date(s));
export function AvailabilityPreview({selectedService=1,session=null,booking=null,onBooked=()=>{},onAccount=()=>{},onRuleChanged=()=>{}}){
 const [day,setDay]=useState(today),[service,setService]=useState(selectedService),[slots,setSlots]=useState([]),[loading,setLoading]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const [chosen,setChosen]=useState(null),[accepted,setAccepted]=useState(false),[request,setRequest]=useState(null),[busy,setBusy]=useState(false),[result,setResult]=useState(null);
 // WhatsApp da confirmação e dos lembretes: escolha da cliente, lembrada para os próximos agendamentos.
 const [wa,setWa]=useState(null);
 useEffect(()=>{let alive=true;setWa(null);if(!supabase||!session)return;supabase.rpc('my_whatsapp_consent').then(({data,error})=>{if(alive)setWa(error?{saved:false,checked:false,unavailable:true}:{saved:!!data?.enabled,checked:!!data?.enabled});});return()=>{alive=false;};},[session?.user?.id]);
 useEffect(()=>setService(selectedService),[selectedService]);
 useEffect(()=>setChosen(null),[day,service]);
 useEffect(()=>{let alive=true;if(!supabase)return;setLoading(true);setError('');supabase.rpc('available_slots',{p_service_id:Number(service),p_day:day}).then(({data,error})=>{if(!alive)return;if(error){setError('Não foi possível consultar os horários.');setSlots([]);}else setSlots(data||[]);setLoading(false);});return()=>{alive=false;};},[day,service,reload]);
 const canBook=!!(supabase&&booking?.enabled&&booking.rule);
 const svc=catalog.find(s=>s.id===Number(service));
 // Antecedência do serviço escolhido (ou a geral), definida pela Eduarda no painel.
 const notice=booking?.service_notice?.[String(service)]??booking?.min_notice_minutes;
 function choose(slot){setChosen(slot);setAccepted(false);setRequest(crypto.randomUUID());setResult(null);}
 async function confirm(e){e.preventDefault();if(!chosen||!accepted||busy)return;setBusy(true);setResult(null);
  try{
   // A escolha precisa estar salva antes do agendamento, que já programa as mensagens.
   if(wa&&!wa.unavailable&&wa.checked!==wa.saved){const r=await supabase.rpc('set_whatsapp_consent',{p_enabled:wa.checked});if(!r.error)setWa(w=>({...w,saved:w.checked}));}
   const {data,error}=await supabase.rpc('book_appointment',{p_service_id:Number(service),p_start:chosen.starts_at,p_rule_version:booking.rule.version,p_request_id:request});
   if(error)throw error;
   if(data.ok){setResult({ok:true,text:`Agendamento confirmado: ${svc?.name} · ${svc?.variant}, ${when(data.appointment.starts_at)}. Para remarcar ou cancelar, use Minha conta.`});setChosen(null);onBooked();}
   else{setResult({ok:false,reason:data.reason,text:reasonMessage(data)});if(data.reason==='rule_changed'){setChosen(null);onRuleChanged();}if(data.reason==='slot_unavailable')setChosen(null);}
   setReload(v=>v+1);
  }catch{setResult({ok:false,text:'Não foi possível concluir o agendamento. Confira a conexão e tente de novo.'});}finally{setBusy(false);}
 }
 const slotText=s=>`${clock(s.starts_at)}–${clock(s.ends_at)}`;
 return <section className="availability-preview"><p className="eyebrow">{canBook?'AGENDAMENTO':'CONSULTA DE DISPONIBILIDADE'}</p><h2>Encontre seu horário</h2>
 <p>{canBook?`Escolha um horário para agendar. Não há pagamento para agendar.${notice?` Este serviço pode ser agendado com pelo menos ${duration(notice)} de antecedência.`:''} Horários de São Paulo.`:'A agenda online está temporariamente fechada. Esta consulta não reserva horário. Horários de São Paulo.'}</p>
 <div className="form-grid"><label>Serviço<select value={service} onChange={e=>setService(e.target.value)}>{catalog.map(s=><option key={s.id} value={s.id}>{s.name} · {s.variant} · {s.duration_minutes} min</option>)}</select></label><DatePicker label="Dia" value={day} onChange={setDay} min={today()} max={addDays(today(),HORIZON_DAYS)}/></div>
 {!supabase?<p>Consulta disponível só com o site conectado.</p>:loading?<p role="status">Consultando horários…</p>:error?<p role="alert">{error}</p>:slots.length?<>
  <p>{money(slots[0].price_cents)}. {canBook?'Sem pagamento para agendar.':'Nenhuma cobrança nesta consulta.'}{canBook&&svc?.requires_intake?' Este serviço exige a ficha preenchida em Minha conta.':''}</p>
  <ul className="slots">{slots.map(s=><li key={s.starts_at}>{canBook&&session?<button type="button" aria-pressed={chosen?.starts_at===s.starts_at} onClick={()=>choose(s)}>{slotText(s)}</button>:<span>{slotText(s)}</span>}</li>)}</ul>
  {canBook&&!session&&<p>Para agendar um destes horários, <button type="button" className="inline-link" onClick={onAccount}>entre em Minha conta</button>.</p>}
 </>:<p>Nenhum horário disponível para esse serviço nessa data. Consulta limitada aos próximos {HORIZON_DAYS} dias.</p>}
 {chosen&&canBook&&session&&<form className="booking-confirm" onSubmit={confirm} aria-labelledby="booking-confirm-title">
  <h3 id="booking-confirm-title">Confirmar agendamento</h3>
  <p><strong>{svc?.name} · {svc?.variant}</strong><br/>{when(chosen.starts_at)} até {clock(chosen.ends_at)} · {money(chosen.price_cents)}</p>
  <p className="rule-summary">{ruleSummary(booking.rule,chosen.fee_cents??lateFee(chosen.price_cents))}</p>
  <div className="rule-box" tabIndex={0} aria-label="Regra completa de faltas e cancelamentos">{booking.rule.body}</div>
  <label className="accept"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} required/><span>Li e aceito a regra de faltas e cancelamentos acima.</span></label>
  {wa&&!wa.unavailable&&<label className="accept"><input type="checkbox" checked={wa.checked} onChange={e=>{const c=e.target.checked;setWa(w=>({...w,checked:c}));}}/><span>Quero receber pelo WhatsApp a confirmação e os lembretes deste e dos próximos horários (27 horas, 2 horas e 20 minutos antes). Posso desligar quando quiser em Minha conta.</span></label>}
  <div className="actions"><button className="primary" disabled={!accepted||busy}>{busy?'Aguarde…':'Confirmar agendamento'}</button><button type="button" onClick={()=>setChosen(null)} disabled={busy}>Escolher outro horário</button></div>
 </form>}
 {result&&<div className="message" role={result.ok?'status':'alert'}>{result.text}{['intake_required','profile_incomplete','outstanding_fee'].includes(result.reason)&&<> <button type="button" className="inline-link" onClick={()=>onAccount(result.reason)}>Ir para Minha conta</button></>}</div>}
 </section>;
}
export default function AvailabilityPanel(){
 const [day,setDay]=useState(today),[kind,setKind]=useState('block'),[from,setFrom]=useState('14:00'),[until,setUntil]=useState('16:00'),[reason,setReason]=useState(''),[drafts,setDrafts]=useState([]),[pubs,setPubs]=useState([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[conflicts,setConflicts]=useState([]),[revision,setRevision]=useState(0);
 useEffect(()=>{let alive=true;Promise.all([supabase.from('availability_drafts').select('*').gte('day',today()).order('day').limit(100),supabase.from('availability_publications').select('id,draft_id,withdrawn_at').order('published_at',{ascending:false}).limit(200)]).then(([d,p])=>{if(!alive)return;if(d.error||p.error){setMessage('Não foi possível carregar a gestão de horários. Confira a sessão e o segundo fator.');return;}setDrafts(d.data);setPubs(p.data);});return()=>{alive=false;};},[revision]);
 async function perform(fn){setBusy(true);setMessage('');setConflicts([]);try{await fn();setRevision(v=>v+1);}catch{setMessage('Não foi possível concluir. Confira data, período e segundo fator. Atualize antes de repetir uma publicação.');}finally{setBusy(false);}}
 async function save(e){e.preventDefault();await perform(async()=>{const {error}=await supabase.rpc('save_availability_draft',{p_day:day,p_kind:kind,p_from:kind==='closed_day'?null:from,p_until:kind==='closed_day'?null:until,p_reason:reason});if(error)throw error;setReason('');setMessage('Rascunho salvo. Nada foi publicado e nenhuma mensagem foi enviada.');});}
 async function publish(d){await perform(async()=>{const {data,error}=await supabase.rpc('publish_availability_draft',{p_id:d.id,p_revision:d.revision});if(error)throw error;if(!data.published){setConflicts(data.conflicts||[]);setMessage(data.message||'Há conflitos; publicação não realizada.');return;}setMessage(data.already_published?'Essa alteração já estava publicada. Nenhum aviso duplicado foi criado.':data.notice_pending?'Novas vagas publicadas. Aviso registrado para envio por e-mail conforme as autorizações e o limite diário.':'Alteração publicada. Nenhum aviso de novas vagas foi gerado e nenhuma mensagem foi enviada.');});}
 async function withdraw(id){await perform(async()=>{const {data,error}=await supabase.rpc('withdraw_availability_publication',{p_id:id});if(error)throw error;if(!data.withdrawn){setConflicts(data.conflicts||[]);setMessage('Não foi possível retirar a abertura: existem atendimentos. Nenhum compromisso foi alterado.');return;}setMessage('Alteração retirada. Pendência de aviso cancelada; nenhum atendimento foi cancelado.');});}
 return <section className="availability-admin"><p className="eyebrow">GESTÃO DE DISPONIBILIDADE</p><h2>Bloqueios de horário</h2><p>Segunda a sexta: 7h–22h; sábado: 7h–18h. Domingo fechado. Aqui você fecha um período ou um dia inteiro (compromissos, folgas, feriados).</p><form onSubmit={save}><fieldset disabled={busy}><legend>Preparar alteração</legend><div className="form-grid"><label>Data<input type="date" min={today()} value={day} onChange={e=>setDay(e.target.value)} required/></label><label>Alteração<select value={kind} onChange={e=>setKind(e.target.value)}><option value="block">Bloquear período</option><option value="closed_day">Bloquear dia inteiro</option></select></label>{kind!=='closed_day'&&<><label>De<input type="time" value={from} onChange={e=>setFrom(e.target.value)} required/></label><label>Até<input type="time" value={until} onChange={e=>setUntil(e.target.value)} required/></label></>}</div><label>Motivo interno<input value={reason} onChange={e=>setReason(e.target.value)} maxLength={200} required placeholder="Ex.: compromisso, folga, feriado"/></label><button className="primary">Salvar rascunho</button></fieldset></form><p role="status">{message}</p>{conflicts.length>0&&<div role="alert"><h3>Conflitos que precisam de resolução</h3>{conflicts.map(c=><p key={c.id}>{clock(c.starts_at)} · {c.status}</p>)}<p>O horário original foi preservado.</p></div>}<h3>Alterações preparadas e publicadas</h3>{drafts.length?drafts.map(d=>{const pub=pubs.find(p=>p.draft_id===d.id&&!p.withdrawn_at);return <article className="availability-change" key={d.id}><strong>{d.day} · {d.kind==='open'?'Abertura':d.kind==='block'?'Bloqueio':'Dia fechado'}</strong><p>{d.kind==='closed_day'?'Todo o período de atendimento':`${d.from_time.slice(0,5)}–${d.until_time.slice(0,5)}`} · {d.reason}</p><small>{d.status==='draft'?'Rascunho: ainda não afeta horários':d.status==='published'?'Publicado':'Retirado'}</small>{d.status==='draft'&&<button disabled={busy} onClick={()=>publish(d)}>Publicar horários</button>}{pub&&<button disabled={busy} onClick={()=>withdraw(pub.id)}>Retirar alteração publicada</button>}</article>;}):<p>Nenhuma alteração preparada.</p>}<p>Se já houver cliente marcada no período, o bloqueio não é publicado: remarque ou cancele antes.</p></section>;
}
