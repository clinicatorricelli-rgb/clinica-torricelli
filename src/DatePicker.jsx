import React,{useEffect,useId,useRef,useState} from 'react';
import {monthGrid,monthLabel,monthStart,shiftMonth} from './calendar.mjs';
import {todayInClinic} from './booking.mjs';
import {formatBR,longBR,maskBR,parseBR,validIso} from './date-br.mjs';

// Escolha de dia no padrão brasileiro, igual em qualquer celular. O campo de data nativo segue
// o idioma do aparelho e, em celulares em inglês, mostrava mês/dia/ano no agendamento (relato de
// clientes em 11/12/2026). Este mostra "terça-feira, 15/12/2026" e abre um calendário do próprio
// site, com a semana de segunda a domingo, como a agenda da Eduarda.
// value/onChange/min/max: dias 'AAAA-MM-DD'.
const WEEK=['seg','ter','qua','qui','sex','sáb','dom'];
export default function DatePicker({label,value,onChange,min,max,disabled=false}){
 const today=todayInClinic();
 const [open,setOpen]=useState(false),[month,setMonth]=useState(()=>monthStart(validIso(value)?value:(min||today)));
 const field=useRef(null),panel=useRef(null),id=useId();
 // Abre sempre no mês do dia escolhido.
 useEffect(()=>{if(validIso(value))setMonth(monthStart(value));},[value,open]);
 useEffect(()=>{if(!open)return;
  const onKey=e=>{if(e.key==='Escape'){setOpen(false);field.current?.focus();}};
  const onDown=e=>{if(!panel.current?.contains(e.target)&&!field.current?.contains(e.target))setOpen(false);};
  document.addEventListener('keydown',onKey);document.addEventListener('pointerdown',onDown);
  // Foco no dia escolhido; se ele não estiver no mês aberto, no primeiro dia disponível.
  const t=setTimeout(()=>{const p=panel.current;(p?.querySelector('button.day[aria-pressed=true]:not(:disabled)')||p?.querySelector('button.day:not(:disabled)'))?.focus();},0);
  return()=>{clearTimeout(t);document.removeEventListener('keydown',onKey);document.removeEventListener('pointerdown',onDown);};
 },[open]);
 const outside=d=>(min&&d<min)||(max&&d>max);
 const firstMonth=min?monthStart(min):null,lastMonth=max?monthStart(max):null;
 function pick(d){onChange(d);setOpen(false);field.current?.focus();}
 return <div className="date-br">
  <span className="date-br-label" id={`${id}-label`}>{label}</span>
  <button type="button" ref={field} className="date-br-field" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} onClick={()=>setOpen(o=>!o)}>
   <span id={`${id}-value`}>{validIso(value)?longBR(value):'Escolha o dia'}</span><span className="date-br-icon" aria-hidden="true">▾</span>
  </button>
  {open&&<div className="date-br-panel" ref={panel} role="dialog" aria-label={`${label}: escolha no calendário`}>
   <div className="date-br-head">
    <button type="button" onClick={()=>setMonth(m=>shiftMonth(m,-1))} disabled={!!firstMonth&&month<=firstMonth} aria-label="Mês anterior">‹</button>
    <strong aria-live="polite">{monthLabel(month)}</strong>
    <button type="button" onClick={()=>setMonth(m=>shiftMonth(m,1))} disabled={!!lastMonth&&month>=lastMonth} aria-label="Próximo mês">›</button>
   </div>
   <div className="date-br-days">
    {WEEK.map(w=><span key={w} className="date-br-weekday" aria-hidden="true">{w}</span>)}
    {monthGrid(month).map(d=>d.slice(0,7)!==month.slice(0,7)?<span key={d} aria-hidden="true"/>
     :<button type="button" key={d} className={`day${d===today?' is-today':''}`} disabled={outside(d)} aria-pressed={d===value} aria-label={`${longBR(d)}${d===today?' (hoje)':''}`} onClick={()=>pick(d)}>{Number(d.slice(8))}</button>)}
   </div>
  </div>}
 </div>;
}

// Data digitada no padrão brasileiro (dd/mm/aaaa), com as barras colocadas sozinhas; para datas
// distantes, como a de nascimento, em que um calendário atrapalha. value/onChange em 'AAAA-MM-DD'
// ('' quando vazio ou incompleto). Data incompleta, inexistente ou fora de min/max impede o envio
// do formulário com uma mensagem clara.
export function DateTextInput({value,onChange,min,max,rangeMessage='Data fora do permitido.',...rest}){
 const [text,setText]=useState(()=>formatBR(value));
 const sent=useRef(value||''),input=useRef(null);
 // Valor trocado por fora (ficha carregada, formulário limpo): mostra o novo.
 useEffect(()=>{if((value||'')!==sent.current){sent.current=value||'';setText(formatBR(value));}},[value]);
 const problem=t=>{if(!t)return '';const iso=parseBR(t);if(!iso)return 'Digite a data completa no formato dia/mês/ano, por exemplo 15/03/1990.';if((min&&iso<min)||(max&&iso>max))return rangeMessage;return '';};
 useEffect(()=>{input.current?.setCustomValidity(problem(text));});
 function change(e){
  const masked=maskBR(e.target.value);setText(masked);
  const iso=problem(masked)?'':(parseBR(masked)||'');
  sent.current=iso;onChange(iso);
 }
 return <input {...rest} ref={input} type="text" inputMode="numeric" placeholder="dd/mm/aaaa" maxLength={10} value={text} onChange={change}/>;
}
