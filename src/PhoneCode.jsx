import React,{useEffect,useState} from 'react';
import {supabase} from './supabase';
import Turnstile,{turnstileSiteKey} from './Turnstile';
import {formatPhone} from './phone.mjs';
import {authError} from './auth-errors.mjs';

// Código de 6 números enviado pelo WhatsApp da clínica (cadastro confirmado pelo WhatsApp e
// recuperação de senha de quem entra pelo número). O Supabase Auth gera e confere o código.
// step: {phone:'+55…', purpose:'signup'|'recovery', pending?:true (nenhum código enviado ainda)}
const WAIT=60;
export default function PhoneCode({step,onDone,onBack}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[left,setLeft]=useState(step.pending?0:WAIT);
 const [captcha,setCaptcha]=useState(null),[round,setRound]=useState(0);
 const needsCaptcha=Boolean(turnstileSiteKey);
 useEffect(()=>{if(left<=0)return;const t=setTimeout(()=>setLeft(v=>v-1),1000);return()=>clearTimeout(t);},[left]);
 async function verify(e){e.preventDefault();const token=String(new FormData(e.currentTarget).get('code')||'').replace(/\D/g,'');
  if(token.length!==6){setMessage('Digite os 6 números do código.');return;}
  setBusy(true);setMessage('');
  try{const {error}=await supabase.auth.verifyOtp({phone:step.phone,token,type:'sms'});if(error)throw error;onDone(step.purpose);}
  catch(error){setMessage(error?.code==='otp_expired'?'Código incorreto ou vencido. Confira os números ou peça outro código.':authError(error));}
  finally{setBusy(false);}
 }
 async function resend(){
  if(needsCaptcha&&!captcha){setMessage(authError({code:'captcha_pending'}));return;}
  const captchaToken=needsCaptcha?captcha:undefined;if(needsCaptcha){setCaptcha(null);setRound(n=>n+1);}
  setBusy(true);setMessage('');
  try{
   let r=step.purpose==='recovery'
    ?await supabase.auth.signInWithOtp({phone:step.phone,options:{shouldCreateUser:false,captchaToken}})
    :await supabase.auth.resend({type:'sms',phone:step.phone,options:{captchaToken}});
   // Recuperação: não revela se o número tem conta.
   if(step.purpose==='recovery'&&['otp_disabled','signup_disabled','user_not_found'].includes(r.error?.code))r={error:null};
   if(r.error)throw r.error;
   setLeft(WAIT);setMessage('Código enviado. Confira o WhatsApp.');
  }catch(error){setMessage(authError(error));}finally{setBusy(false);}
 }
 const number=formatPhone(step.phone);
 return <div className="phone-code">
  <h2>{step.purpose==='recovery'?'Recuperar acesso':'Confirme seu WhatsApp'}</h2>
  <p>{step.pending?`O WhatsApp ${number} ainda não foi confirmado. Toque em "Enviar código" para receber um código de 6 números.`
   :step.purpose==='recovery'?`Se o WhatsApp ${number} tiver conta, enviamos um código de 6 números numa conversa com a Clínica Torricelli. Se você criou a conta com e-mail, recupere pelo e-mail.`
   :`Enviamos um código de 6 números para o WhatsApp ${number}, numa conversa com a Clínica Torricelli. Ele vale por 10 minutos.`}</p>
  <form onSubmit={verify}><fieldset disabled={busy}><legend>Código do WhatsApp</legend>
   <label>Código de 6 números<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} required autoFocus/></label>
   <button className="primary">{busy?'Aguarde…':step.purpose==='recovery'?'Continuar':'Confirmar cadastro'}</button>
  </fieldset></form>
  <div className="phone-code-actions">
   {needsCaptcha&&left<=0&&<Turnstile key={`code-${round}`} action="code" onToken={setCaptcha}/>}
   <button onClick={resend} disabled={busy||left>0||(needsCaptcha&&!captcha)}>{left>0?`Reenviar código em ${left} s`:step.pending?'Enviar código':'Reenviar código'}</button>
   <button onClick={onBack} disabled={busy}>Voltar e corrigir o número</button>
  </div>
  <p role="status" aria-live="polite">{message}</p>
 </div>;
}
