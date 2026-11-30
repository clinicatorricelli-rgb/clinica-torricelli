import React,{useEffect,useState} from 'react';import {supabase} from './supabase';

// Pedidos de outros administradores para refazer o autenticador (troca ou perda de celular).
// Aparece no topo do painel só quando há pedido. Aprovar libera na hora; cancelar barra o pedido.
const when=iso=>{const d=new Date(iso),f=o=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',...o}).format(d);return `${f({weekday:'long',day:'2-digit',month:'2-digit'})}, às ${f({hour:'2-digit',minute:'2-digit',hourCycle:'h23'})}`;};

export default function AdminMfaRequests(){
 const [items,setItems]=useState([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{let alive=true;supabase.rpc('admin_mfa_reset_requests').then(({data,error})=>{if(alive&&!error)setItems(data||[]);});return()=>{alive=false;};},[reload]);
 async function act(item,fn,question,done){
  if(!window.confirm(question))return;setBusy(true);setMessage('');
  try{const {data,error}=await supabase.rpc(fn,{p_id:item.id});if(error)throw error;setMessage(data.ok?done:'Não foi possível: atualize a página e tente de novo.');}
  catch{setMessage('Não foi possível concluir. Confira a sessão e o segundo fator.');}
  finally{setBusy(false);setReload(v=>v+1);}
 }
 if(!items.length&&!message)return null;
 return <section className="mfa-requests" aria-labelledby="mfa-requests-title">
  <h2 id="mfa-requests-title">Pedido para refazer o autenticador</h2>
  {message&&<p className="message" role="status">{message}</p>}
  {items.map(item=><article className="confirm-box" key={item.id}>
   <p><strong>{item.name}</strong>{item.email&&item.email!==item.name?` (${item.email})`:''} pediu para refazer o autenticador do painel e confirmou pelo e-mail.</p>
   <p>Se ninguém fizer nada, o autenticador antigo será desligado {when(item.eligible_at)}.</p>
   <p className="account-details-hint">Só aprove depois de falar com a pessoa (ligação ou pessoalmente) e confirmar a troca de celular. Se não reconhece o pedido, cancele.</p>
   <div className="actions"><button className="primary" disabled={busy} onClick={()=>act(item,'admin_approve_mfa_reset',`Aprovar agora o pedido de ${item.name}? O autenticador antigo dela é desligado e, no próximo acesso, aparece um QR Code novo.`,'Aprovado. No próximo acesso, a pessoa configura o autenticador novo.')}>Aprovar agora</button>
    <button disabled={busy} onClick={()=>act(item,'cancel_mfa_reset',`Cancelar o pedido de ${item.name}? O autenticador continua o mesmo.`,'Pedido cancelado.')}>Cancelar pedido</button></div>
  </article>)}
 </section>;
}
