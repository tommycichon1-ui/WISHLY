const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl=u=>/^https?:\/\//i.test(u||'')?u:'';
const fmt=n=>Number(n||0).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2})+' zł';
const PH='<svg class="ph" aria-hidden="true"><use href="#gift"/></svg>';
window.ph=()=>{const t=document.createElement('div');t.innerHTML=PH;return t.firstChild};

/* ===== Backend: Supabase (konta, potwierdzanie maili, baza PostgreSQL) =====
   Logowanie jest obowiązkowe - bez konta (i potwierdzonego e-maila) nie da się niczego zobaczyć. */
const CFG=window.WISHLY_CONFIG||{};
const CONFIGURED=/^https:\/\/\S+$/.test(CFG.SUPABASE_URL||'')&&!/WKLEJ/i.test(CFG.SUPABASE_URL+(CFG.SUPABASE_ANON_KEY||''))&&(CFG.SUPABASE_ANON_KEY||'').length>20;
const HASH0=location.hash||'';
const sb=CONFIGURED?supabase.createClient(CFG.SUPABASE_URL,CFG.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}):null;
const REDIRECT=location.origin+location.pathname;
const MSG={
  invalid_credentials:'Nieprawidłowy e-mail lub hasło.',
  email_not_confirmed:'Najpierw potwierdź adres e-mail – kliknij link z wiadomości, którą wysłaliśmy po rejestracji.',
  weak_password:'Hasło jest zbyt słabe (co najmniej 8 znaków).',
  over_email_send_rate_limit:'Wysłaliśmy już niedawno wiadomość na ten adres albo limit maili jest wyczerpany. Spróbuj za kilka minut.',
  over_request_rate_limit:'Za dużo prób w krótkim czasie. Spróbuj za chwilę.',
  user_already_exists:'Konto z tym adresem e-mail już istnieje.',
  email_exists:'Konto z tym adresem e-mail już istnieje.',
  signup_disabled:'Rejestracja jest wyłączona.',
  email_address_invalid:'Podaj poprawny adres e-mail.',
  email_address_not_authorized:'Serwer maili nie może wysłać wiadomości na ten adres. W Supabase włącz własny SMTP (patrz JAK-WYSTAWIC-VERCEL.txt).',
  PGRST202:'Baza nie jest zaktualizowana – uruchom ponownie plik supabase-setup.sql w Supabase (SQL Editor).'
};
function fail(err,fallback){
  const code=err.code||err.error_code||'';
  const e=new Error(MSG[code]||fallback||err.message||'Błąd');
  e.status=(err.status===401||code==='PGRST301'||code==='28000'||/JWT/i.test(err.message||''))?401:(err.status||400);
  e.code=code==='email_not_confirmed'?'not_verified':code;
  throw e}
const err400=(m,s=400)=>Object.assign(new Error(m),{status:s});
const BAD_DATA='Nie udało się zapisać – sprawdź wprowadzone dane.';
const NICK_RE=/^[\p{L}\p{N}_.\-]{3,30}$/u;
const okUrl=u=>/^https?:\/\//i.test(u||'')&&u.length<=500?u:'';
const clampPrice=p=>{p=parseFloat(p)||0;return p<0||p>99999999?0:Math.round(p*100)/100};
async function profileOf(u){
  const {data}=await sb.from('profiles').select('display_name,first_name,last_name').eq('id',u.id).maybeSingle();
  const fb=(u.email||'').split('@')[0];
  return {id:u.id,email:u.email,display_name:data?.display_name||fb,first_name:data?.first_name||'',last_name:data?.last_name||''}}

async function api(action,b={}){
  if(!CONFIGURED)throw err400('Strona nie jest połączona z bazą danych (uzupełnij config.js).',500);
  let r;
  switch(action){
    case 'register':{
      const email=(b.email||'').trim().toLowerCase(),pass=b.password||'',nick=(b.display_name||'').trim();
      if(!/^\S+@\S+\.\S+$/.test(email))throw err400('Podaj poprawny adres e-mail.');
      if(!(b.first_name||'').trim()||!(b.last_name||'').trim()||!nick)throw err400('Uzupełnij imię, nazwisko i nick.');
      if(!NICK_RE.test(nick))throw err400('Nick: 3–30 znaków – litery, cyfry oraz _ . - (bez spacji).');
      if(pass.length<8)throw err400('Hasło musi mieć co najmniej 8 znaków.');
      r=await sb.rpc('nick_available',{nick});
      if(r.error)fail(r.error);
      if(r.data!==true)throw err400('Ten nick jest już zajęty – wybierz inny.',409);
      r=await sb.auth.signUp({email,password:pass,options:{emailRedirectTo:REDIRECT,data:{
        display_name:nick.slice(0,40),first_name:b.first_name.trim().slice(0,50),last_name:b.last_name.trim().slice(0,60)}}});
      if(r.error){
        if(/database error/i.test(r.error.message||''))throw err400('Nie udało się utworzyć konta – ten nick mógł zostać właśnie zajęty. Spróbuj z innym.',409);
        fail(r.error)}
      if(r.data.session){await sb.auth.signOut();throw err400('Konto powstało, ale potwierdzanie e-mail jest wyłączone w Supabase. Włącz „Confirm email” (Authentication → Providers → Email).',500)}
      if(r.data.user&&Array.isArray(r.data.user.identities)&&r.data.user.identities.length===0)throw err400('Konto z tym adresem e-mail już istnieje.',409);
      return {pending:true,email}}
    case 'resend':{
      r=await sb.auth.resend({type:'signup',email:(b.email||'').trim().toLowerCase(),options:{emailRedirectTo:REDIRECT}});
      if(r.error&&/rate|limit/i.test((r.error.code||'')+(r.error.message||'')))fail(r.error);
      return {sent:true}}
    case 'login':{
      r=await sb.auth.signInWithPassword({email:(b.email||'').trim().toLowerCase(),password:b.password||''});
      if(r.error)fail(r.error);
      if(!r.data.user||!r.data.user.email_confirmed_at){await sb.auth.signOut();throw Object.assign(err400(MSG.email_not_confirmed),{code:'not_verified'})}
      return {user:await profileOf(r.data.user)}}
    case 'logout':
      await sb.auth.signOut();return {ok:true};
    case 'me':{
      r=await sb.auth.getSession();
      if(r.error||!r.data.session)return {user:null};
      const g=await sb.auth.getUser();
      if(g.error||!g.data.user||!g.data.user.email_confirmed_at)return {user:null};
      return {user:await profileOf(g.data.user)}}
    case 'search':{
      r=await sb.rpc('search_profiles',{q:b.q});
      if(r.error)fail(r.error);
      return {users:r.data||[]}}
    case 'profile':{
      r=await sb.rpc('get_public_profile',{uid:b.id});
      if(r.error)fail(r.error);
      if(!r.data)throw err400('Nie znaleziono użytkownika.',404);
      return {profile:{id:r.data.id,display_name:r.data.display_name,lists:(r.data.lists||[]).map(l=>({id:l.id,name:l.name,items:(l.items||[]).map(i=>({id:i.id,title:i.title,url:i.url,img:i.img,price:Number(i.price)||0}))}))}}}
    case 'data':{
      r=await sb.from('wishlists').select('id,name,items(id,title,url,image_url,price,bought)').order('id',{ascending:true});
      if(r.error)fail(r.error);
      return {lists:r.data.map(l=>({id:l.id,name:l.name,items:(l.items||[]).map(i=>({id:i.id,title:i.title,url:i.url,img:i.image_url,price:Number(i.price),bought:!!i.bought})).sort((x,y)=>y.id-x.id)}))}}
    case 'list_add':{
      const name=(b.name||'').trim().slice(0,60);if(!name)throw err400('Podaj nazwę listy.');
      r=await sb.from('wishlists').insert({name}).select('id').single();
      if(r.error)fail(r.error,BAD_DATA);return {id:r.data.id}}
    case 'list_delete':{
      r=await sb.from('wishlists').select('id',{count:'exact',head:true});
      if(r.error)fail(r.error);
      if((r.count||0)<2)throw err400('Musisz mieć co najmniej jedną listę.');
      r=await sb.from('wishlists').delete().eq('id',b.id);
      if(r.error)fail(r.error);return {ok:true}}
    case 'item_add':{
      const title=(b.title||'').trim().slice(0,150);if(!title)throw err400('Podaj nazwę prezentu.');
      r=await sb.from('items').insert({wishlist_id:b.list_id,title,url:okUrl((b.url||'').trim()),image_url:okUrl((b.img||'').trim()),price:clampPrice(b.price)}).select('id').single();
      if(r.error)fail(r.error,BAD_DATA);return {id:r.data.id}}
    case 'item_update':{
      const title=(b.title||'').trim().slice(0,150);if(!title)throw err400('Podaj nazwę prezentu.');
      r=await sb.from('items').update({title,url:okUrl((b.url||'').trim()),image_url:okUrl((b.img||'').trim()),price:clampPrice(b.price)}).eq('id',b.id);
      if(r.error)fail(r.error,BAD_DATA);return {ok:true}}
    case 'item_toggle':{
      r=await sb.from('items').select('bought').eq('id',b.id).single();
      if(r.error)fail(r.error);
      r=await sb.from('items').update({bought:!r.data.bought}).eq('id',b.id);
      if(r.error)fail(r.error);return {ok:true}}
    case 'item_delete':
      r=await sb.from('items').delete().eq('id',b.id);
      if(r.error)fail(r.error);return {ok:true};
  }
  throw new Error('Nieznana akcja.')}

let user=null,lists=[],cur=0,editId=null,regMode=false;
let other=null,ocur=0;
const list=()=>lists[cur]||lists[0];

function mode(reg){regMode=reg;$('sReg').classList.toggle('on',reg);$('sLogin').classList.toggle('on',!reg);
  $('regOnly').classList.toggle('hide',!reg);$('aGo').textContent=reg?'Utwórz konto':'Zaloguj się';
  $('aTitle').textContent=reg?'Załóż konto':'Zaloguj się';
  $('aPass').autocomplete=reg?'new-password':'current-password';$('aErr').textContent='';info();$('aResend').classList.add('hide')}
$('sLogin').onclick=()=>mode(false);$('sReg').onclick=()=>mode(true);
function info(msg){const i=$('aInfo');
  if(!msg){i.classList.add('hide');return}
  i.textContent=msg;i.classList.remove('hide')}
async function submitAuth(){
  if(!CONFIGURED)return;
  $('aErr').textContent='';info();$('aResend').classList.add('hide');
  const b={email:$('aEmail').value,password:$('aPass').value};
  $('aGo').disabled=true;
  try{
    if(regMode){
      Object.assign(b,{first_name:$('rFn').value,last_name:$('rLn').value,display_name:$('rDn').value});
      const r=await api('register',b);$('aPass').value='';mode(false);
      info('Konto utworzone! Wysłaliśmy link potwierdzający na '+r.email+'. Kliknij go (sprawdź też spam), a potem zaloguj się tutaj.');
      return}
    const r=await api('login',b);$('aPass').value='';user=r.user;await enter();
  }catch(e){$('aErr').textContent=e.message;if(e.code==='not_verified')$('aResend').classList.remove('hide')}
  finally{$('aGo').disabled=false}}
$('aResend').onclick=async()=>{
  try{await api('resend',{email:$('aEmail').value});$('aErr').textContent='';$('aResend').classList.add('hide');
    info('Jeśli to konto czeka na potwierdzenie, wysłaliśmy nowy link. Sprawdź skrzynkę (także spam).')}
  catch(e){$('aErr').textContent=e.message}};
$('aGo').onclick=submitAuth;
['aEmail','aPass','rFn','rLn','rDn'].forEach(i=>$(i).addEventListener('keydown',e=>{if(e.key==='Enter')submitAuth()}));
$('logout').onclick=async()=>{try{await api('logout')}catch(e){}user=null;lists=[];showAuth()};

function showAuth(){
  other=null;closeSearch();$('q').value='';
  $('app').classList.add('hide');$('me').classList.add('hide');$('auth').classList.remove('hide');mode(false)}
async function enter(){
  $('auth').classList.add('hide');$('app').classList.remove('hide');$('me').classList.remove('hide');
  $('ini').textContent=(user.display_name[0]||'?').toUpperCase();$('dn').textContent=user.display_name;
  $('hello').textContent='Cześć, '+user.display_name;
  $('who').textContent=user.first_name+' '+user.last_name+' · '+user.email;
  showMine();cur=0;setCount();await refresh()}
function expired(e){if(e.status===401){user=null;showAuth();return true}return false}

async function refresh(keepId){
  try{const r=await api('data');lists=r.lists;
    if(keepId){const i=lists.findIndex(l=>l.id===keepId);cur=i>=0?i:0}
    if(cur>=lists.length)cur=0;render()}
  catch(e){if(!expired(e))alert(e.message)}}
async function act(a,b,keepId){try{await api(a,b);await refresh(keepId??list()?.id)}catch(e){if(!expired(e))alert(e.message)}}

function render(){
  $('tabs').innerHTML=lists.map((l,i)=>`<div class="tab ${i===cur?'on':''}" data-i="${i}">${esc(l.name)} <small>${l.items.length}</small></div>`).join('')+'<div class="tab add" id="newTab">+ nowa lista</div>';
  const l=list(); if(!l)return;
  const left=l.items.filter(i=>!i.bought);
  $('stats').innerHTML=`${l.items.length} pozycji · do kupienia <b>${left.length}</b> · razem <b>${fmt(left.reduce((a,i)=>a+i.price,0))}</b>`;
  $('delList').classList.toggle('hide',lists.length<2);
  $('grid').innerHTML=l.items.length?l.items.map(i=>`
    <article class="item ${i.bought?'bought':''}">
      <div class="pic">${safeUrl(i.img)?`<img src="${esc(i.img)}" alt="" loading="lazy" data-fb="ph" referrerpolicy="no-referrer">`:PH}${i.bought?'<span class="tag">Pod choinką</span>':''}</div>
      <div class="body"><div class="title">${esc(i.title)}</div><div class="pr">${i.price?fmt(i.price):'bez ceny'}</div>
        <div class="foot">
          ${safeUrl(i.url)?`<a class="btn sm" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">Do sklepu</a>`:''}
          <button class="btn sm ghost" data-act="buy" data-id="${i.id}" type="button">${i.bought?'Cofnij':'Kupione'}</button>
          <div class="lk"><button class="link" data-act="edit" data-id="${i.id}" type="button">Edytuj</button>
          <button class="link danger" data-act="del" data-id="${i.id}" type="button">Usuń</button></div>
        </div></div></article>`).join('')
    :`<div class="empty"><svg class="tree" aria-hidden="true"><use href="#tree"/></svg><p>Pod choinką jeszcze pusto.</p><button class="btn" data-act="new" type="button">Dodaj pierwszy prezent</button></div>`}

/* ===== Wyszukiwarka użytkowników i podgląd cudzych list (tylko do odczytu) ===== */
let qTimer=null,qSeq=0;
function closeSearch(){$('qres').classList.add('hide');$('qres').innerHTML='';qSeq++}
function showMine(){other=null;$('other').classList.add('hide');$('mine').classList.remove('hide')}
async function runSearch(){
  const q=$('q').value.trim(),box=$('qres'),my=++qSeq;
  if(q.length<2){box.classList.add('hide');box.innerHTML='';return}
  box.classList.remove('hide');box.innerHTML='<div class="qmsg">Szukam…</div>';
  try{
    const r=await api('search',{q});
    if(my!==qSeq)return;
    box.innerHTML=r.users.length
      ?r.users.map(u=>`<button type="button" class="qrow" data-uid="${esc(u.id)}"><span class="ini">${esc((u.display_name[0]||'?').toUpperCase())}</span><span>${esc(u.display_name)}${u.id===user.id?' <small>(to Ty)</small>':''}</span></button>`).join('')
      :'<div class="qmsg">Nikt o takim nicku się nie znalazł.</div>'
  }catch(e){if(my!==qSeq)return;if(expired(e))return;box.innerHTML=`<div class="qmsg">${esc(e.message)}</div>`}}
$('q').addEventListener('input',()=>{clearTimeout(qTimer);qTimer=setTimeout(runSearch,250)});
$('q').addEventListener('focus',()=>{if($('q').value.trim().length>=2)runSearch()});
$('q').addEventListener('keydown',e=>{if(e.key==='Escape'){closeSearch();$('q').blur()}});
document.addEventListener('mousedown',e=>{if(!e.target.closest('.search'))closeSearch()});
$('qres').onclick=async e=>{const b=e.target.closest('[data-uid]');if(!b)return;
  const id=b.dataset.uid;closeSearch();
  if(id===user.id){$('q').value='';showMine();return}
  try{const r=await api('profile',{id});other=r.profile;ocur=0;$('q').value='';
    $('mine').classList.add('hide');$('other').classList.remove('hide');renderOther();window.scrollTo(0,0)}
  catch(err){if(!expired(err))alert(err.message)}};
$('oBack').onclick=showMine;
function renderOther(){
  if(!other)return;
  $('oName').textContent=other.display_name;
  const ls=other.lists;if(ocur>=ls.length)ocur=0;
  $('oTabs').innerHTML=ls.map((l,i)=>`<div class="tab ${i===ocur?'on':''}" data-i="${i}">${esc(l.name)} <small>${l.items.length}</small></div>`).join('');
  const l=ls[ocur];
  if(!l){$('oStats').textContent='';$('oGrid').innerHTML='<div class="empty"><svg class="tree" aria-hidden="true"><use href="#tree"/></svg><p>Ten użytkownik nie ma jeszcze żadnych list.</p></div>';return}
  $('oStats').innerHTML=`${l.items.length} pozycji · razem <b>${fmt(l.items.reduce((a,i)=>a+i.price,0))}</b>`;
  $('oGrid').innerHTML=l.items.length?l.items.map(i=>`
    <article class="item">
      <div class="pic">${safeUrl(i.img)?`<img src="${esc(i.img)}" alt="" loading="lazy" data-fb="ph" referrerpolicy="no-referrer">`:PH}</div>
      <div class="body"><div class="title">${esc(i.title)}</div><div class="pr">${i.price?fmt(i.price):'bez ceny'}</div>
        <div class="foot">${safeUrl(i.url)?`<a class="btn sm" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">Do sklepu</a>`:''}</div>
      </div></article>`).join('')
    :'<div class="empty"><svg class="tree" aria-hidden="true"><use href="#tree"/></svg><p>Ta lista jest jeszcze pusta.</p></div>'}
$('oTabs').onclick=e=>{const t=e.target.closest('.tab');if(!t)return;ocur=+t.dataset.i;renderOther()};

const open=id=>$(id).classList.add('show'),close=()=>document.querySelectorAll('.modal').forEach(m=>m.classList.remove('show'));
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=close);
document.querySelectorAll('.modal').forEach(m=>m.addEventListener('mousedown',e=>{if(e.target===m)close()}));
document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});

function prev(){const u=$('fImg').value.trim(),p=$('prev');
  if(safeUrl(u)){p.style.display='block';p.innerHTML=`<img src="${esc(u)}" alt="" data-fb="hide" referrerpolicy="no-referrer">`}else p.style.display='none'}
$('fImg').oninput=prev;

function newItem(){editId=null;$('mTitle').textContent='Nowy prezent';['fTitle','fUrl','fImg','fPrice'].forEach(i=>$(i).value='');prev();open('mItem');$('fTitle').focus()}
$('addBtn').onclick=newItem;
$('saveItem').onclick=async()=>{
  const t=$('fTitle').value.trim();if(!t){$('fTitle').focus();return}
  const d={title:t,url:$('fUrl').value.trim(),img:$('fImg').value.trim(),price:parseFloat($('fPrice').value)||0};
  close();
  await act(editId?'item_update':'item_add',editId?{...d,id:editId}:{...d,list_id:list().id})};

$('grid').onclick=e=>{const b=e.target.closest('[data-act]');if(!b)return;
  if(b.dataset.act==='new')return newItem();
  const id=+b.dataset.id;
  if(b.dataset.act==='buy')act('item_toggle',{id});
  if(b.dataset.act==='del')act('item_delete',{id});
  if(b.dataset.act==='edit'){const it=list().items.find(i=>i.id===id);editId=id;$('mTitle').textContent='Edytuj prezent';
    $('fTitle').value=it.title;$('fUrl').value=it.url;$('fImg').value=it.img;$('fPrice').value=it.price||'';prev();open('mItem')}};

$('tabs').onclick=e=>{const t=e.target.closest('.tab');if(!t)return;
  if(t.id==='newTab'){$('fList').value='';open('mList');$('fList').focus();return}
  cur=+t.dataset.i;render()};
$('saveList').onclick=async()=>{const n=$('fList').value.trim();if(!n)return;close();
  try{const r=await api('list_add',{name:n});await refresh(r.id)}catch(e){if(!expired(e))alert(e.message)}};
$('delList').onclick=()=>{const b=$('delList');
  if(!b.dataset.sure){b.dataset.sure=1;b.textContent='Na pewno usunąć?';
    setTimeout(()=>{delete b.dataset.sure;b.textContent='Usuń listę'},2500);return}
  delete b.dataset.sure;b.textContent='Usuń listę';
  const id=list().id;cur=0;act('list_delete',{id},lists[0].id===id&&lists[1]?lists[1].id:lists[0].id)};

function setCount(){
  const n=new Date(),t=new Date(n.getFullYear(),n.getMonth(),n.getDate());
  let d=Math.round((new Date(n.getFullYear(),11,24)-t)/864e5);
  if(d<-2)d=Math.round((new Date(n.getFullYear()+1,11,24)-t)/864e5);
  $('count').textContent=d>0?'Do Wigilii: '+d+(d===1?' dzień':' dni'):d===0?'Dziś jest Wigilia!':'Wesołych Świąt!'}
function snow(){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const box=$('snow');
  for(let i=0;i<38;i++){const f=document.createElement('i'),s=3+Math.random()*5;
    f.style.cssText=`left:${Math.random()*100}%;width:${s}px;height:${s}px;opacity:${.35+Math.random()*.5};--dx:${(Math.random()*80-40).toFixed(0)}px;animation-duration:${9+Math.random()*11}s;animation-delay:-${Math.random()*20}s`;
    box.appendChild(f)}}
snow();
document.addEventListener('error',e=>{
  const t=e.target;if(!t||t.tagName!=='IMG'||!t.dataset.fb)return;
  if(t.dataset.fb==='ph')t.replaceWith(ph());else if(t.parentNode)t.parentNode.style.display='none'},true);

function notice(msg){const n=$('notice');n.textContent=msg;n.classList.remove('hide');setTimeout(()=>n.classList.add('hide'),9000)}
if(sb)sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'&&user){user=null;lists=[];showAuth()}});

(async()=>{
  if(!CONFIGURED){showAuth();$('aErr').textContent='Strona nie jest jeszcze połączona z bazą danych (uzupełnij config.js – patrz JAK-WYSTAWIC-VERCEL.txt).';$('aGo').disabled=true;return}
  const fromMail=/type=(signup|email)/.test(HASH0);
  const linkErr=/error_code=|error=access_denied/.test(HASH0);
  try{
    const r=await api('me');
    if(r.user){user=r.user;await enter();if(fromMail)notice('Adres e-mail potwierdzony – konto gotowe. Miłego tworzenia list!')}
    else{showAuth();if(linkErr){$('aErr').textContent='Link potwierdzający wygasł albo został już użyty. Wpisz e-mail i hasło, zaloguj się i kliknij „Wyślij link potwierdzający ponownie”.';$('aResend').classList.remove('hide')}
      else if(fromMail)info('Adres e-mail potwierdzony! Możesz się teraz zalogować.')}
    if(HASH0)history.replaceState(null,'',location.pathname+location.search);
  }catch(e){showAuth();$('aErr').textContent=e.message}
})();
