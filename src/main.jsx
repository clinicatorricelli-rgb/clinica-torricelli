import React, {useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {catalog,money} from './catalog.mjs';
import {supabase,redirectUrl,publicSignupEnabled,signupClient} from './supabase';
import PopupDialog from './PopupDialog';
import AccountArea from './AccountArea';
import {maskPhone,toE164,formatPhone,isMobile,loginId} from './phone.mjs';
import PhoneCode from './PhoneCode';
import {emailCallback} from './auth-callback.mjs';
import {authError} from './auth-errors.mjs';
import {existingTotp} from './mfa.mjs';
import './style.css';
import {useReducedMotion} from './HeroVideo';
import AdminDashboard from './AdminDashboard';
import {AvailabilityPreview} from './AvailabilityPanel';
import UnsubscribePanel from './UnsubscribePanel';
import WelcomePresentation from './WelcomePresentation';
import Turnstile,{turnstileSiteKey} from './Turnstile';
import LegalPage from './LegalPage';
import ResultsCarousel from './ResultsCarousel';
import {groupServices,visibleGroups} from './services-view.mjs';
import {legalDocs,LEGAL_VERSION} from './legal.mjs';
import './intake.css';

// Aviso quando o link do e-mail não abre aqui (outro navegador, já usado ou vencido).
const linkFailedDialog=code=>({title:code==='other_browser'?'Quase lá':'Este link não vale mais',text:code==='other_browser'
  ?'Não deu para abrir este link aqui, mas se ele era de confirmação de cadastro, seu e-mail já está confirmado.\nEntre com seu e-mail e senha em Minha conta. Se você pediu uma nova senha, peça de novo em Recuperar senha.'
  :'Ele já foi usado ou venceu. Se você já confirmou seu cadastro, é só entrar com seu e-mail e senha.\nSe precisar, peça um novo link em Minha conta.'});
function App(){
 const [page,setPage]=useState(()=>{const view=new URLSearchParams(location.search).get('view');return ['services','account','admin','unsubscribe','privacidade','termos'].includes(view)?view:'home';}),[session,setSession]=useState(null),[message,setMessage]=useState(''),[mode,setMode]=useState('login'),[busy,setBusy]=useState(false),[rows,setRows]=useState(catalog),[profile,setProfile]=useState(null),[booking,setBooking]=useState(null),[bookingsVersion,setBookingsVersion]=useState(0),[adminUserId,setAdminUserId]=useState(null),[detailsOpen,setDetailsOpen]=useState(false),[dialog,setDialog]=useState(null),[aal,setAal]=useState(false),[factor,setFactor]=useState(null),[qr,setQr]=useState(''),[query,setQuery]=useState(''),[ready,setReady]=useState(!supabase);
 const motion=useReducedMotion();
 const [passwordLength,setPasswordLength]=useState(0);
 const [captcha,setCaptcha]=useState(null),[captchaRound,setCaptchaRound]=useState(0);
 // Cadastro: confirmar pelo WhatsApp (código) ou pelo e-mail (link). codeStep: tela do código do WhatsApp.
 const [signupVia,setSignupVia]=useState('whatsapp'),[codeStep,setCodeStep]=useState(null);
 const [showAllServices,setShowAllServices]=useState(false);
 const serviceGroups=useMemo(()=>groupServices(rows),[rows]);
 const needsCaptcha=Boolean(turnstileSiteKey)&&mode!=='password';
 const [selectedService,setSelectedService]=useState(1);
 useEffect(()=>{
  if(!supabase)return;
  let alive=true;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((event,s)=>{if(!alive)return;setSession(s);if(event==='PASSWORD_RECOVERY'){setMode('password');setPage('account');}});
  (async()=>{try{
   const callback=emailCallback(location.search,location.hash);
   if(callback){
    history.replaceState({},'', '/');
    setPage('account');
    if(callback.kind==='error')setDialog(linkFailedDialog(callback.code));
    else{
    const result=callback.kind==='session'?await supabase.auth.setSession({access_token:callback.access_token,refresh_token:callback.refresh_token}):callback.kind==='otp'?await supabase.auth.verifyOtp({token_hash:callback.token_hash,type:callback.type}):await supabase.auth.exchangeCodeForSession(callback.code);
    // Link aberto em outro navegador ou já usado: o e-mail pode já estar confirmado; explica em vez de mostrar erro.
    if(result.error){if(callback.kind!=='session')setDialog(linkFailedDialog('other_browser'));else throw result.error;}
    else if(!callback.requiresPassword){if(callback.kind==='pkce')setMessage('Acesso confirmado.');else setDialog({title:'Cadastro confirmado!',text:'Pronto, você já está na sua conta.'});}
    }
    if(callback.requiresPassword&&callback.kind!=='error'){sessionStorage.setItem('torriceli-password-setup','pending');setMode('password');setPage('account');}
   }
   const {data,error}=await supabase.auth.getSession();if(error)throw error;if(alive){setSession(data.session);if(data.session&&sessionStorage.getItem('torriceli-password-setup')==='pending'){setMode('password');setPage('account');}}
   const result=await supabase.from('services').select('*').eq('active',true).order('id');if(result.error)throw result.error;if(alive)setRows(result.data);
   const info=await supabase.rpc('booking_info');if(alive&&!info.error)setBooking(info.data);
  }catch{if(alive)setMessage('Não foi possível carregar a conexão. Tente novamente.');}finally{if(alive)setReady(true);}})();
  return()=>{alive=false;subscription.unsubscribe();};
 },[]);
 useEffect(()=>{let alive=true;setAdminUserId(null);setAal(false);setProfile(null);setQr('');setFactor(null);
  if(session&&supabase)(async()=>{const [p,r,l]=await Promise.all([supabase.from('profiles').select('*').eq('id',session.user.id).single(),supabase.rpc('has_admin_role'),supabase.auth.mfa.getAuthenticatorAssuranceLevel()]);if(!alive)return;setProfile(p.data);setAdminUserId(r.data===true?session.user.id:null);setAal(l.data?.currentLevel==='aal2');})();
  return()=>{alive=false;};
 },[session]);
 async function action(fn){setBusy(true);setMessage('');try{await fn();}catch(error){setMessage(authError(error));}finally{setBusy(false);}}
 async function auth(e){e.preventDefault();const form=e.currentTarget,f=new FormData(form);await action(async()=>{
  let result;
  if(mode==='signup'&&!publicSignupEnabled)throw new Error('Cadastro temporariamente fechado');
  // Erros de digitação antes do captcha, para não gastar a verificação.
  const id=mode==='login'||mode==='recovery'?loginId(f.get('id')):null;
  if((mode==='login'||mode==='recovery')&&!id)throw Object.assign(new Error('invalid id'),{code:'invalid_login_id'});
  const phone=mode==='signup'?toE164(f.get('phone')):null;
  if(mode==='signup'&&!isMobile(phone))throw Object.assign(new Error('invalid phone'),{code:'invalid_mobile'});
  if(needsCaptcha&&!captcha)throw Object.assign(new Error('captcha pending'),{code:'captcha_pending'});
  // Each Turnstile token is single-use: whatever happens, the next attempt gets a fresh one.
  const captchaToken=needsCaptcha?captcha:undefined;if(needsCaptcha){setCaptcha(null);setCaptchaRound(n=>n+1);}
  if(mode==='signup'){
   // Nome, WhatsApp e a permissão de mensagens já entram no cadastro (o banco preenche Meus dados).
   const data={legal_version:LEGAL_VERSION,display_name:String(f.get('name')||'').trim().slice(0,100),phone,whatsapp_consent:f.get('whatsapp_consent')==='on'};
   result=signupVia==='email'
    ?await signupClient().auth.signUp({email:f.get('email'),password:f.get('password'),options:{emailRedirectTo:redirectUrl(),captchaToken,data}})
    :await supabase.auth.signUp({phone,password:f.get('password'),options:{captchaToken,data}});
  }
  else if(mode==='recovery'){
   if(id.email)result=await signupClient().auth.resetPasswordForEmail(id.email,{redirectTo:redirectUrl(),captchaToken});
   else{
    result=await supabase.auth.signInWithOtp({phone:id.phone,options:{shouldCreateUser:false,captchaToken}});
    // Não revela se o número tem conta: sem conta, a tela é a mesma e o código só não chega.
    if(['otp_disabled','signup_disabled','user_not_found'].includes(result.error?.code))result={error:null};
   }
  }
  else if(mode==='password'){result=await supabase.auth.updateUser({password:f.get('password')});if(!result.error){sessionStorage.removeItem('torriceli-password-setup');await supabase.auth.signOut();setMode('login');setPasswordLength(0);}}
  else{
   result=await supabase.auth.signInWithPassword({...id,password:f.get('password'),options:{captchaToken}});
   // Criou a conta pelo WhatsApp e não digitou o código: abre a tela do código.
   if(id.phone&&result.error?.code==='phone_not_confirmed'){setCodeStep({phone:id.phone,purpose:'signup',pending:true});return;}
  }
  if(result.error)throw result.error;
  const email=String((mode==='signup'?f.get('email'):id?.email)||'').trim();
  if(mode==='signup'){
   if(signupVia==='email')setDialog({title:'Confira seu e-mail',text:`Enviamos um link de confirmação para ${email}.\nAbra seu e-mail (veja também as pastas Spam e Promoções) e toque no link para ativar sua conta. Pode abrir no celular ou no computador.`});
   else setCodeStep({phone,purpose:'signup'});
   form.reset();setPasswordLength(0);
  }
  else if(mode==='recovery'){if(id.email)setDialog({title:'Confira seu e-mail',text:`Se ${email} estiver cadastrado, enviamos um link para criar uma nova senha.\nAbra seu e-mail (veja também Spam e Promoções) e toque no link. Pode abrir no celular ou no computador.`});else setCodeStep({phone:id.phone,purpose:'recovery'});}
  else setMessage(mode==='password'?'Senha atualizada. Entre novamente.':'Acesso realizado.');
 });}
 // Código do WhatsApp conferido: cadastro confirmado (já entra na conta) ou recuperação (cria senha nova).
 function codeDone(purpose){setCodeStep(null);
  if(purpose==='recovery'){sessionStorage.setItem('torriceli-password-setup','pending');setMode('password');setMessage('Código confirmado. Crie uma senha nova.');}
  else{setMode('login');setDialog({title:'Cadastro confirmado!',text:'Pronto, você já está na sua conta.'});}
 }
 // Mesma máscara e conferência do WhatsApp no cadastro e em Meus dados.
 const phoneInput=mobileOnly=>e=>{const el=e.currentTarget;el.value=maskPhone(el.value);const v=toE164(el.value);el.setCustomValidity(v&&(!mobileOnly||isMobile(v))?'':'Digite o DDD e o número do celular, por exemplo (19) 98385-1726.');};
 async function prepareMfa(){await action(async()=>{
  const list=await supabase.auth.mfa.listFactors();if(list.error)throw list.error;
  const existing=existingTotp(list.data);
  if(existing&&(existing.status==='verified'||qr)){setFactor(existing.id);setFactorVerified(existing.status==='verified');return;}
  // Configuração começada e não confirmada (ex.: a pessoa saiu da tela): gera um QR Code novo
  // sozinho, com link e chave, em vez de pedir "Gerar novo QR Code" (pedido do usuário em 30/11).
  if(existing){for(const f of list.data.all??[]){if(f.factor_type==='totp'&&f.status==='unverified'){const r=await supabase.auth.mfa.unenroll({factorId:f.id});if(r.error)throw r.error;}}}
  const {data,error}=await supabase.auth.mfa.enroll({factorType:'totp',friendlyName:'Clínica Torriceli'});if(error)throw error;setFactor(data.id);setQr(data.totp.qr_code);setTotpLink({uri:data.totp.uri,secret:data.totp.secret});
 });}
 async function restartMfa(){await action(async()=>{
  const list=await supabase.auth.mfa.listFactors();if(list.error)throw list.error;
  const existing=existingTotp(list.data);if(existing?.status==='verified'){setFactor(existing.id);setMessage('Seu autenticador já está confirmado. Digite o código dele para acessar.');return;}
  for(const f of list.data.all??[]){if(f.factor_type==='totp'&&f.status==='unverified'){const result=await supabase.auth.mfa.unenroll({factorId:f.id});if(result.error)throw result.error;}}
  setQr('');setFactor(null);
  const {data,error}=await supabase.auth.mfa.enroll({factorType:'totp',friendlyName:'Clínica Torriceli'});if(error)throw error;setFactor(data.id);setQr(data.totp.qr_code);setTotpLink({uri:data.totp.uri,secret:data.totp.secret});setMessage('Novo QR gerado. Escaneie este QR no aplicativo; a configuração pendente anterior não será mais válida.');
 });}
 async function verify(e){e.preventDefault();const code=new FormData(e.currentTarget).get('code');await action(async()=>{const {error}=await supabase.auth.mfa.challengeAndVerify({factorId:factor,code});if(error)throw error;const {data}=await supabase.auth.getSession();setSession(data.session);setMessage('Segundo fator validado.');});}
 // Troca de tela animada: desliza para o lado na ordem do menu (avança para a direita, volta para a esquerda).
 // Usa a View Transitions API quando o navegador tem; senão, uma animação de entrada equivalente.
 const navOrder=['home','services','account','admin','privacidade','termos','unsubscribe'];
 const [navDir,setNavDir]=useState('forward');
 function navigate(p){
  if(p===page){window.scrollTo({top:0,behavior:motion.reduced?'auto':'smooth'});return;}
  const dir=navOrder.indexOf(p)>=navOrder.indexOf(page)?'forward':'back';
  const apply=()=>{setNavDir(dir);setPage(p);setMessage('');window.scrollTo({top:0});};
  if(document.startViewTransition&&!motion.reduced){
   document.documentElement.dataset.nav=dir;
   const t=document.startViewTransition(()=>flushSync(apply));
   t.finished.finally(()=>{delete document.documentElement.dataset.nav;});
  }else apply();
 }
 async function refreshBooking(){const info=await supabase.rpc('booking_info');if(!info.error)setBooking(info.data);}
 const connected=!!supabase;
 const bookingOpen=connected&&!!booking?.enabled;
 const admin=!!session&&adminUserId===session.user.id;
 const profileReady=!!session&&profile?.id===session.user.id;
 // Cliente logada (não é a conta da clínica): o site vira a área dela, com um menu só.
 const clientMode=profileReady&&!admin;
 const [accountSection,setAccountSection]=useState(null);
 const [factorVerified,setFactorVerified]=useState(false);
 // QR Code no próprio celular: link que abre o aplicativo autenticador e chave para copiar.
 const [totpLink,setTotpLink]=useState(null),[keyCopied,setKeyCopied]=useState(false);
 // Pedido para refazer o autenticador (troca ou perda de celular).
 const [resetInfo,setResetInfo]=useState(null);
 const whenSP=iso=>{const d=new Date(iso),f=o=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',...o}).format(d);return `${f({weekday:'long',day:'2-digit',month:'2-digit'})}, às ${f({hour:'2-digit',minute:'2-digit',hourCycle:'h23'})}`;};
 // Link do e-mail "refazer o autenticador": confirma o pedido em qualquer navegador, sem login.
 useEffect(()=>{
  const params=new URLSearchParams(location.search),token=params.get('mfa_reset');
  if(!token||!supabase)return;
  params.delete('mfa_reset');history.replaceState(null,'',location.pathname+(params.toString()?`?${params}`:'')+location.hash);
  supabase.rpc('confirm_mfa_reset',{p_token:token}).then(({data,error})=>{
   if(error||!data?.ok)setDialog({title:'Este link não vale mais',text:data?.reason==='expired'?'O link venceu (vale por 1 hora). Entre no painel e peça de novo para refazer o autenticador.':'Não foi possível confirmar o pedido. Entre no painel e peça de novo.'});
   else setDialog({title:'Pedido confirmado',text:`O autenticador antigo será desligado ${whenSP(data.eligible_at)}, ou antes, se outro administrador aprovar no painel. Os outros administradores foram avisados por e-mail.\nDepois disso, ao entrar no painel, aparece um QR Code novo para configurar.`});
  });
 },[]);
 async function requestReset(){await action(async()=>{const {data,error}=await supabase.rpc('request_mfa_reset');if(error)throw error;
  if(!data.ok){setMessage(data.reason==='too_many'?'Muitos pedidos nas últimas 24 horas. Tente amanhã ou fale com o suporte.':'Não foi possível pedir agora.');return;}
  setResetInfo({status:data.status,eligible_at:data.eligible_at});
  setMessage(data.status==='pending'?'Seu pedido já está confirmado.':'Enviamos um link para o seu e-mail. Abra e confirme em até 1 hora (veja também o Spam).');});}
 async function cancelReset(id){await action(async()=>{const {data,error}=await supabase.rpc('cancel_mfa_reset',{p_id:id});if(error)throw error;
  if(data.ok){setResetInfo(null);setMessage('Pedido cancelado. Seu autenticador continua o mesmo.');}});}
 async function copyKey(){try{await navigator.clipboard.writeText(totpLink.secret);setKeyCopied(true);}catch{setKeyCopied(false);setMessage('Não deu para copiar. Selecione a chave e copie manualmente.');}}
 useEffect(()=>{setAccountSection(null);},[session?.user?.id]);
 // Ao entrar (ou abrir o site já logada), a cliente cai na área dela, não na apresentação;
 // a Eduarda cai direto no pedido do código do autenticador.
 const landed=React.useRef(null);
 useEffect(()=>{
  if(!profileReady){landed.current=null;return;}
  if(landed.current===session.user.id)return;
  landed.current=session.user.id;
  if(admin){if(page==='home'||page==='account')setPage('admin');}
  else if(page==='home')setPage('account');
 },[profileReady,admin]);
 const autoMfa=React.useRef(null);
 useEffect(()=>{
  if(page!=='admin'||!admin||aal||factor||busy||!session)return;
  if(autoMfa.current===session.user.id)return;
  autoMfa.current=session.user.id;
  (async()=>{const r=await supabase.rpc('mfa_reset_status');
   if(!r.error&&r.data){
    if(r.data.status==='done'){setFactor(null);setFactorVerified(false);setResetInfo(null);await prepareMfa();setMessage('Seu autenticador antigo foi desligado. Configure o novo abaixo.');return;}
    setResetInfo(r.data.status==='none'?null:r.data);
   }
   await prepareMfa();})();
 },[page,admin,aal,factor,busy]);
 useEffect(()=>{
  const get=(st,k)=>{try{return st.getItem(k);}catch{return null;}},put=(st,k,v)=>{try{st.setItem(k,v);}catch{}};
  if(session){put(localStorage,'torricelli-aviso-cadastro','oculto');return;}
  if(!ready||dialog||!['home','services'].includes(page)||get(localStorage,'torricelli-aviso-cadastro')==='oculto'||get(sessionStorage,'torricelli-aviso-visto')==='1')return;
  put(sessionStorage,'torricelli-aviso-visto','1');
  setDialog({title:'Bem-vinda à Clínica Torricelli',text:'Para agendar seu horário, crie sua conta em Minha conta → Criar conta.\nÉ rápido: nome, WhatsApp, senha e a confirmação por um código no WhatsApp ou por um link no e-mail.',
   checkbox:{label:'Não mostrar esta mensagem novamente',onChecked:()=>put(localStorage,'torricelli-aviso-cadastro','oculto')},
   actions:[{label:'Criar minha conta',primary:true,onClick:()=>{setMode('signup');navigate('account');}},{label:'Já tenho conta',onClick:()=>{setMode('login');navigate('account');}},{label:'Agora não'}]});
 },[ready,session,page,dialog]);
 if(page==='unsubscribe')return <UnsubscribePanel/>;
  const profileComplete=profileReady&&!!profile?.display_name?.trim()&&!!profile?.phone_e164;
 const firstName=(profile?.display_name||'').trim().split(/\s+/)[0]||'';
 const signOut=()=>action(async()=>{const {error}=await supabase.auth.signOut();if(error)throw error;});
 // Conta criada pelo WhatsApp: o número é o login, então não muda por Meus dados.
 const phoneLogin=Boolean(session?.user?.phone&&!session?.user?.email);
 const profileForm=session&&<form key={session.user.id} onSubmit={e=>{e.preventDefault();if(!profileReady)return;const f=new FormData(e.currentTarget);action(async()=>{const {data,error}=await supabase.from('profiles').update({display_name:f.get('name'),phone_e164:toE164(f.get('phone'))}).eq('id',session.user.id).select('*').single();if(error)throw error;setProfile(data);setMessage('Cadastro atualizado.');});}}><><label>Como deseja ser chamada?<input key={profile?.id} name="name" defaultValue={profile?.display_name||''} maxLength={100} required/></label><label>WhatsApp para contato<input name="phone" type="tel" inputMode="tel" autoComplete="tel-national" defaultValue={formatPhone(profile?.phone_e164)} maxLength={16} required readOnly={phoneLogin} placeholder="(19) 99999-9999" onInput={e=>{const el=e.currentTarget;el.value=maskPhone(el.value);el.setCustomValidity(toE164(el.value)?'':'Digite o DDD e o número do WhatsApp, por exemplo (19) 98385-1726.');}}/><small>{phoneLogin?'É o número com que você entra no site. Para trocar, fale com a clínica.':'Só o DDD e o número. O +55 do Brasil é colocado automaticamente.'}</small></label><button className="primary" disabled={busy}>Salvar cadastro</button></></form>;
 const clientAccountProps={session,profile,profileComplete,profileForm,bookingsVersion,onBookingsChanged:()=>setBookingsVersion(v=>v+1),onBook:()=>navigate('services'),onSignOut:signOut,onChangePassword:()=>setMode('password'),focus:detailsOpen?'ficha':null,section:accountSection,onSection:setAccountSection};
 const homeContent=<><section className="hero"><div className="hero-text"><p className="eyebrow">BELEZA COM LEVEZA E INTENÇÃO</p><h1>Um cuidado só seu.<br/><em>Em cada detalhe.</em></h1><p>Um espaço para valorizar a sua beleza, com o olhar atento e o cuidado de Eduarda.</p></div><ResultsCarousel reduced={motion.reduced}/><div className="hero-cta"><button className="primary" onClick={()=>navigate('services')}>Agendar meu horário <span>↗</span></button><small>{bookingOpen?'Escolha o serviço e o horário. Não há pagamento para agendar.':'Conheça os serviços. A agenda online está temporariamente fechada.'}</small><p className="hero-tags">CÍLIOS · SOBRANCELHAS · PELE · LÁBIOS</p></div></section><section className="booking-journey"><div><p className="eyebrow">DO PRIMEIRO OLÁ AO SEU CUIDADO</p><h2>Um caminho simples.<br/>Um atendimento pessoal.</h2><p>Conheça os serviços, prepare sua ficha e conte para a Eduarda um pouco sobre você.</p></div><ol><li><span>01</span><div><h3>Encontre seu cuidado</h3><p>Veja os procedimentos, os valores e os horários livres.</p></div></li><li><span>02</span><div><h3>Prepare sua ficha</h3><p>Para extensão de cílios, preencha a sua ficha em Minha conta antes do primeiro agendamento.</p><button onClick={()=>navigate('account')}>Minha conta e ficha ↗</button></div></li><li><span>03</span><div><h3>Revise com a Eduarda</h3><p>{bookingOpen?'As informações ficam disponíveis para a avaliação individual antes do seu horário.':'As informações ficam disponíveis para a avaliação individual. A agenda online está temporariamente fechada.'}</p></div></li></ol></section><section className="intro"><p className="eyebrow">ESCOLHA SEU MOMENTO</p><h2>Pequenos detalhes.<br/>Uma nova forma de se olhar.</h2><div className="features">{['Cílios & olhar','Sobrancelhas','Pele & lábios'].map((x,i)=><button onClick={()=>navigate('services')} key={x}><span>0{i+1}</span><h3>{x}</h3><p>Veja os cuidados, valores e tempo reservado.</p><b>Explorar ↗</b></button>)}</div></section><section className="split"><div><p className="eyebrow">RESULTADOS</p><h2>Beleza nos detalhes.</h2><p>As fotos do início da página são resultados reais de clientes da clínica, publicadas com autorização. Cada atendimento respeita as características de cada cliente.</p></div><div><p className="eyebrow">CONHEÇA EDUARDA</p><h2>Presença em cada cuidado.</h2><WelcomePresentation/><p>Na Clínica Torricelli, todos os atendimentos são realizados pela Eduarda.</p><p>Segunda a sexta, das 7h às 22h. Sábado, das 7h às 18h. Domingo fechado.<br/>WhatsApp da clínica: <a href="https://wa.me/5519990347698" target="_blank" rel="noopener noreferrer">(19) 99034-7698</a>.</p></div></section></>;
 const servicesContent=<section><p className="eyebrow">CATÁLOGO</p><h1>Escolha o seu cuidado.</h1><p>{bookingOpen?'Valores e duração por opção. Não há pagamento para agendar; antes de confirmar, você lê e aceita a regra de faltas e cancelamentos.':'Valores e duração por opção. A agenda online está temporariamente fechada.'}</p><label className="search">Buscar serviço<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Ex.: volume, fox, sobrancelha, lábios"/></label>{!query&&<p className="catalog-hint">{showAllServices?`Todos os ${serviceGroups.length} serviços`:'Mais procurados'} · <button className="inline-link" onClick={()=>setShowAllServices(v=>!v)}>{showAllServices?'Ver só os destaques':`Ver todos os ${serviceGroups.length} serviços`}</button></p>}<div className="catalog">{visibleGroups(serviceGroups,query,{showAll:showAllServices}).map((g,i)=><article key={g.name} className="service-card" style={{'--i':i}}><h3>{g.name}</h3>{g.options.map(s=><div className="service-option" key={s.id}><div className="service-info"><p className="eyebrow">{s.variant}</p><p>{s.duration_minutes} minutos reservados</p>{s.maintenance_max_days&&<small>Manutenção entre {s.maintenance_min_days} e {s.maintenance_max_days} dias; depois disso, nova aplicação.</small>}</div><div className="price">{money(s.price_cents)}</div><button disabled={!connected} onClick={()=>{setSelectedService(s.id);document.getElementById("availability-preview")?.scrollIntoView({behavior:motion.reduced?"auto":"smooth"});}}>{bookingOpen?'Ver horários e agendar':'Ver horários livres'}</button></div>)}</article>)}{query&&!visibleGroups(serviceGroups,query).length&&<p className="catalog-empty">Nenhum serviço encontrado para “{query}”. Tente outra palavra, como cílios, sobrancelha ou lábios.</p>}</div><div id="availability-preview"><AvailabilityPreview selectedService={selectedService} session={session} booking={booking} onBooked={()=>setBookingsVersion(v=>v+1)} onAccount={reason=>{if(reason==='intake_required')setDetailsOpen(true);navigate('account');}} onRuleChanged={refreshBooking}/></div><p>Capping: reservamos 120 minutos para a aplicação.</p></section>;
 const clientShell=content=><section className="account client-shell"><AccountArea {...clientAccountProps} sitePage={page} onSite={navigate}>{content}</AccountArea></section>;
 return <><header><a href="#" className="brand" onClick={e=>{e.preventDefault();navigate(clientMode?'account':'home');}}><img className="brand-mark" src="/media/marca/monograma-176.webp" alt="" width="39" height="44"/><span className="brand-words">TORRICELLI<small>CLÍNICA DE ESTÉTICA</small></span></a>{!clientMode&&<nav aria-label="Principal"><button onClick={()=>navigate('home')} aria-current={page==='home'?'page':undefined}>A clínica</button><button onClick={()=>navigate('services')} aria-current={page==='services'?'page':undefined}>Serviços</button><button onClick={()=>navigate('account')} aria-current={page==='account'?'page':undefined}>Minha conta</button>{admin&&<button onClick={()=>navigate('admin')} aria-current={page==='admin'?'page':undefined}>Eduarda</button>}</nav>}</header>
 {/* Faixa do topo só quando há algo a avisar (pedido do usuário em 27/11: com a agenda aberta, sem faixa). */}
 {!(connected&&bookingOpen)&&<div className="notice">{connected?"Agenda online temporariamente fechada · fale com a clínica pelo WhatsApp":"Demonstração · sem conexão, cadastros ou reservas reais"}</div>}
 {message&&<div className="message" role="status">{message}</div>}
 <main key={page} className={`page enter-${navDir}`}>{legalDocs[page]?<LegalPage doc={legalDocs[page]} otherLabel={page==='termos'?'Ler o Aviso de privacidade':'Ler os Termos de uso'} onOther={()=>navigate(page==='termos'?'privacidade':'termos')}/>:page==='home'?(clientMode?clientShell(homeContent):homeContent):page==='services'?(clientMode?clientShell(servicesContent):servicesContent):page==='account'?<section className={`account${clientMode&&mode!=='password'?' client-shell':''}`}>{!(clientMode&&mode!=='password')&&<><p className="eyebrow">SEU ESPAÇO</p><h1>Minha conta</h1></>}{session&&mode!=='password'?(!profileReady?<p role="status">Carregando sua conta…</p>:admin?<div className="account-clinic"><p>Conta da clínica · {session.user.email}</p><p>Agenda do dia e da semana, reservas, taxas, fichas e horários ficam no painel da Eduarda.</p><button className="primary" onClick={()=>navigate('admin')}>Abrir o painel da Eduarda <span>↗</span></button><p><button onClick={signOut}>Sair da conta</button></p></div>:<AccountArea {...clientAccountProps} sitePage="account" onSite={navigate}/>):codeStep&&mode!=='password'?<PhoneCode key={codeStep.phone+codeStep.purpose} step={codeStep} onDone={codeDone} onBack={()=>{setCodeStep(null);setMessage('');}}/>:<><div className="tabs">{[['login','Entrar'],['signup','Criar conta'],['recovery','Recuperar senha']].map(([k,l])=><button key={k} aria-pressed={mode===k} onClick={()=>setMode(k)}>{l}</button>)}</div>{mode==='signup'&&<p>{publicSignupEnabled?'Crie sua conta com seu WhatsApp e uma senha. Para confirmar, você escolhe: um código no WhatsApp ou um link no e-mail.':'Cadastro de novas clientes temporariamente fechado.'}</p>}<form onSubmit={auth}><fieldset disabled={!connected||busy||!ready||(mode==='signup'&&!publicSignupEnabled)}><legend>{mode==='password'?'Definir nova senha':mode==='signup'?'Criar sua conta':mode==='recovery'?'Recuperar acesso':'Bem-vinda de volta'}</legend>{(mode==='login'||mode==='recovery')&&<label>E-mail ou WhatsApp<input name="id" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={254}/><small>{mode==='login'?'O e-mail ou o WhatsApp com DDD que você usou no cadastro.':'Quem entra pelo WhatsApp recebe um código lá; quem entra pelo e-mail recebe um link.'}</small></label>}{mode==='signup'&&<><label>Como deseja ser chamada?<input name="name" autoComplete="given-name" required maxLength={100}/></label><label>WhatsApp<input name="phone" type="tel" inputMode="tel" autoComplete="tel-national" required maxLength={16} placeholder="(19) 99999-9999" onInput={phoneInput(true)}/><small>Celular com DDD. O +55 do Brasil é colocado automaticamente.</small></label><fieldset className="signup-via"><legend>Confirmar meu cadastro por</legend><label><input type="radio" name="via" value="whatsapp" checked={signupVia==='whatsapp'} onChange={()=>setSignupVia('whatsapp')}/><span>WhatsApp <small>você recebe um código</small></span></label><label><input type="radio" name="via" value="email" checked={signupVia==='email'} onChange={()=>setSignupVia('email')}/><span>E-mail <small>você recebe um link</small></span></label></fieldset>{signupVia==='email'&&<label>E-mail<input name="email" type="email" autoComplete="email" required maxLength={254}/></label>}</>}{mode!=='recovery'&&<label>{mode==='password'?'Nova senha':'Senha'}<input name="password" type="password" onInput={e=>setPasswordLength(e.currentTarget.value.length)} minLength={mode==='login'?undefined:12} maxLength={128} autoComplete={mode==='login'?'current-password':'new-password'} required/>{mode!=='login'&&<small aria-live="polite">{passwordLength<12?`Pelo menos 12 caracteres · faltam ${12-passwordLength}.`:'Comprimento mínimo atendido.'}</small>}</label>}{mode==='signup'&&<label className="accept"><input type="checkbox" name="whatsapp_consent"/><span>Quero receber no WhatsApp a confirmação, os avisos e os lembretes dos meus horários.{signupVia==='whatsapp'&&' Sem esta opção você não recebe aviso nenhum dos horários, porque a conta não terá e-mail.'}</span></label>}{mode==='signup'&&<label className="accept"><input type="checkbox" name="legal" required/><span>Li e aceito os <a href="?view=termos" target="_blank" rel="noopener">Termos de uso</a> e o <a href="?view=privacidade" target="_blank" rel="noopener">Aviso de privacidade</a>.</span></label>}{needsCaptcha&&<><Turnstile key={`${mode}-${captchaRound}`} action={mode} onToken={setCaptcha}/>{!captcha&&<small className="captcha-wait" aria-live="polite">Confirmando que você não é um robô…</small>}</>}<button className="primary" disabled={needsCaptcha&&!captcha}>{busy?'Aguarde…':mode==='recovery'?'Enviar instruções':mode==='signup'?'Cadastrar':mode==='password'?'Salvar nova senha':'Entrar'}</button></fieldset></form><p>Seus dados são tratados conforme o <a href="?view=privacidade" onClick={e=>{e.preventDefault();navigate('privacidade');}}>Aviso de privacidade</a>.</p></>}</section>:<section className="account"><p className="eyebrow">ÁREA RESTRITA</p><h1>Olá, Eduarda.</h1>{!session?<><p>Entre com a conta autorizada para continuar.</p><button className="primary" onClick={()=>navigate('account')}>Entrar</button></>:!admin?<p>Esta conta não tem autorização administrativa.</p>:!aal?<><p>Digite o código de 6 números do seu aplicativo autenticador para abrir o painel.</p>{!factor&&<button onClick={prepareMfa} disabled={busy}>{busy?'Aguarde…':'Preparar autenticador'}</button>}{factor&&!qr&&!factorVerified&&<button onClick={restartMfa} disabled={busy}>Gerar novo QR Code</button>}{qr&&<img className="qr" src={qr} alt="QR Code para configurar seu autenticador. Mantenha em sigilo."/>}
{qr&&totpLink&&<div className="totp-alt"><p><strong>Está no celular?</strong> Toque no botão para abrir direto no aplicativo autenticador. Se não abrir, copie a chave e cole no aplicativo, em "Inserir chave de configuração".</p>
 <div className="actions"><a className="primary" href={totpLink.uri}>Abrir no aplicativo autenticador</a><button type="button" onClick={copyKey}>{keyCopied?'Chave copiada':'Copiar chave'}</button></div>
 <p className="totp-key" aria-label="Chave de configuração">{(totpLink.secret||'').replace(/(.{4})/g,'$1 ').trim()}</p></div>}{factor&&<form onSubmit={verify}><label>Código do autenticador<input name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required maxLength={6} autoFocus/></label><button className="primary" disabled={busy}>Validar segundo fator</button></form>}
{factorVerified&&<div className="mfa-lost">{resetInfo?.status==='pending'?<p>Pedido para refazer o autenticador confirmado. Ele será liberado {whenSP(resetInfo.eligible_at)}, ou antes, se outro administrador aprovar no painel. <button type="button" className="inline-link" disabled={busy} onClick={()=>cancelReset(resetInfo.request_id)}>Cancelar pedido</button></p>
 :resetInfo?.status==='awaiting_email'?<p>Enviamos um link para o seu e-mail. Abra e confirme em até 1 hora (veja também o Spam).</p>
 :<details><summary>Troquei de celular ou perdi o autenticador</summary>
  <p>Se o celular antigo ainda funciona, passe os códigos para o novo pelo próprio aplicativo (no Google Authenticator: "Transferir contas"). Se não tem mais o celular antigo, peça para refazer:</p>
  <ol><li>Enviamos um link para o seu e-mail; confirme em até 1 hora.</li><li>O autenticador antigo é desligado em 24 horas, ou antes, se outro administrador aprovar no painel. Os outros administradores recebem um aviso.</li><li>Depois, ao entrar, aparece um QR Code novo para configurar.</li></ol>
  <button type="button" disabled={busy} onClick={requestReset}>Pedir para refazer meu autenticador</button></details>}</div>}</>:<><AdminDashboard onSignOut={signOut}/></>}</section>}</main><footer><label className="motion-preference"><input type="checkbox" checked={motion.reduced} disabled={motion.system} onChange={e=>motion.setManual(e.target.checked)}/> Reduzir animações</label><img className="footer-logo" src="/media/marca/logo-completo-640.webp" alt="Clínica Torricelli" width="200" height="200" loading="lazy" decoding="async"/><p className="footer-tagline">CUIDADO QUE REALÇA VOCÊ</p><p>Clínica Torricelli · Atendimento com Eduarda</p><small><a href="?view=privacidade" onClick={e=>{e.preventDefault();navigate('privacidade');}}>Aviso de privacidade</a> · <a href="?view=termos" onClick={e=>{e.preventDefault();navigate('termos');}}>Termos de uso</a>.{!bookingOpen&&' Agenda online temporariamente fechada.'}</small></footer><PopupDialog dialog={dialog} onClose={()=>setDialog(null)}/></>;
}
createRoot(document.getElementById('root')).render(<App/>);






