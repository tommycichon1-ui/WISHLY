
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl=u=>/^https?:\/\//i.test(u||'')?u:'';
const fmt=n=>Number(n||0).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2})+' zł';
const PH='<svg class="ph" aria-hidden="true"><use href="#gift"/></svg>';
window.ph=()=>{const t=document.createElement('div');t.innerHTML=PH;return t.firstChild};

/* ===== Backend: Supabase (konta, potwierdzanie maili, baza PostgreSQL) =====
   Ten sam interfejs api(akcja, dane) co w wersji PHP - reszta strony zostaje bez zmian. */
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
  email_address_not_authorized:'Serwer maili nie może wysłać wiadomości na ten adres. W Supabase włącz własny SMTP (patrz JAK-WYSTAWIC.txt).'
};
function fail(err,fallback){
  const code=err.code||err.error_code||'';
  const e=new Error(MSG[code]||fallback||err.message||'Błąd');
  e.status=(err.status===401||code==='PGRST301'||/JWT/i.test(err.message||''))?401:(err.status||400);
  e.code=code==='email_not_confirmed'?'not_verified':code;
  throw e}
const BAD_DATA='Nie udało się zapisać – sprawdź wprowadzone dane.';
const okUrl=u=>/^https?:\/\//i.test(u||'')&&u.length<=500?u:'';
const clampPrice=p=>{p=parseFloat(p)||0;return p<0||p>99999999?0:Math.round(p*100)/100};
async function profileOf(u){
  const {data}=await sb.from('profiles').select('display_name,first_name,last_name').eq('id',u.id).maybeSingle();
  const fb=(u.email||'').split('@')[0];
  return {id:u.id,email:u.email,display_name:data?.display_name||fb,first_name:data?.first_name||'',last_name:data?.last_name||''}}

/* ===== Tryb lokalny (domyślny, bez bazy i bez kont): listy zapisują się w przeglądarce odwiedzającego ===== */
const LKEY='wishly_local_v1',MEM={v:null};let LDB=null;
function lload(){
  if(LDB)return LDB;
  let raw=null;try{raw=localStorage.getItem(LKEY)}catch(e){raw=MEM.v}
  try{const d=JSON.parse(raw||'null');if(d&&Array.isArray(d.lists)&&d.lists.length&&Number.isFinite(d.seq))LDB=d}catch(e){}
  if(!LDB)LDB={seq:2,lists:[{id:1,name:'Główna',items:[]}]};
  return LDB}
function lsave(){const s=JSON.stringify(LDB);try{localStorage.setItem(LKEY,s)}catch(e){MEM.v=s}}
const bad=(m,s=400)=>Object.assign(new Error(m),{status:s});
function localApi(a,b){
  const d=lload();
  const find=id=>{for(const l of d.lists){const i=l.items.find(x=>x.id===id);if(i)return {l,i}}return {}};
  switch(a){
    case 'me':return {user:{id:'local',email:'',display_name:'Gość',first_name:'',last_name:''}};
    case 'data':return {lists:d.lists.map(l=>({id:l.id,name:l.name,items:l.items.map(i=>({...i})).sort((x,y)=>y.id-x.id)}))};
    case 'list_add':{const name=(b.name||'').trim().slice(0,60);if(!name)throw bad('Podaj nazwę listy.');
      if(d.lists.length>=50)throw bad('Maksymalnie 50 list.');const id=d.seq++;d.lists.push({id,name,items:[]});lsave();return {id}}
    case 'list_delete':{if(d.lists.length<2)throw bad('Musisz mieć co najmniej jedną listę.');d.lists=d.lists.filter(l=>l.id!==b.id);lsave();return {ok:true}}
    case 'item_add':{const title=(b.title||'').trim().slice(0,150);if(!title)throw bad('Podaj nazwę prezentu.');
      const l=d.lists.find(x=>x.id===b.list_id);if(!l)throw bad('Nie znaleziono listy.',404);
      if(l.items.length>=500)throw bad('Maksymalnie 500 prezentów na liście.');
      const id=d.seq++;l.items.push({id,title,url:okUrl((b.url||'').trim()),img:okUrl((b.img||'').trim()),price:clampPrice(b.price),bought:false});lsave();return {id}}
    case 'item_update':{const title=(b.title||'').trim().slice(0,150);if(!title)throw bad('Podaj nazwę prezentu.');
      const {i}=find(b.id);if(!i)throw bad('Nie znaleziono prezentu.',404);
      Object.assign(i,{title,url:okUrl((b.url||'').trim()),img:okUrl((b.img||'').trim()),price:clampPrice(b.price)});lsave();return {ok:true}}
    case 'item_toggle':{const {i}=find(b.id);if(!i)throw bad('Nie znaleziono prezentu.',404);i.bought=!i.bought;lsave();return {ok:true}}
    case 'item_delete':{const {l,i}=find(b.id);if(l)l.items=l.items.filter(x=>x!==i);lsave();return {ok:true}}
  }
  throw bad('Ta funkcja wymaga kont (Supabase) – patrz JAK-WYSTAWIC.txt.')}

function sanitizeImport(raw){
  let o;try{o=JSON.parse(raw)}catch(e){throw bad('To nie jest poprawny plik kopii.')}
  if(!o||!Array.isArray(o.lists)||!o.lists.length)throw bad('To nie jest plik kopii wishly.');
  let seq=1;
  const lists=o.lists.slice(0,50).map(l=>({id:seq++,name:String((l&&l.name)||'Lista').slice(0,60)||'Lista',
    items:(Array.isArray(l&&l.items)?l.items:[]).slice(0,500).map(i=>({id:seq++,title:String((i&&i.title)||'').trim().slice(0,150),
      url:okUrl(String((i&&i.url)||'')),img:okUrl(String((i&&(i.img||i.image_url))||'')),price:clampPrice(i&&i.price),bought:!!(i&&i.bought)})).filter(i=>i.title)}));
  return {seq,lists}}

async function api(action,b={}){
  if(!CONFIGURED)return localApi(action,b);
  let r;
  switch(action){
    case 'register':{
      const email=(b.email||'').trim().toLowerCase(),pass=b.password||'';
      if(!/^\S+@\S+\.\S+$/.test(email))throw Object.assign(new Error('Podaj poprawny adres e-mail.'),{status:400});
      if(!(b.first_name||'').trim()||!(b.last_name||'').trim()||!(b.display_name||'').trim())throw Object.assign(new Error('Uzupełnij imię, nazwisko i nazwę wyświetlaną.'),{status:400});
      if(pass.length<8)throw Object.assign(new Error('Hasło musi mieć co najmniej 8 znaków.'),{status:400});
      r=await sb.auth.signUp({email,password:pass,options:{emailRedirectTo:REDIRECT,data:{
        display_name:b.display_name.trim().slice(0,40),first_name:b.first_name.trim().slice(0,50),last_name:b.last_name.trim().slice(0,60)}}});
      if(r.error)fail(r.error);
      if(r.data.session){await sb.auth.signOut();throw Object.assign(new Error('Konto powstało, ale potwierdzanie e-mail jest wyłączone w Supabase. Włącz „Confirm email” (Authentication → Providers → Email).'),{status:500})}
      if(r.data.user&&Array.isArray(r.data.user.identities)&&r.data.user.identities.length===0)throw Object.assign(new Error('Konto z tym adresem e-mail już istnieje.'),{status:409});
      return {pending:true,email}}
    case 'resend':{
      r=await sb.auth.resend({type:'signup',email:(b.email||'').trim().toLowerCase(),options:{emailRedirectTo:REDIRECT}});
      if(r.error&&/rate|limit/i.test((r.error.code||'')+(r.error.message||'')))fail(r.error);
      return {sent:true}}
    case 'login':{
      r=await sb.auth.signInWithPassword({email:(b.email||'').trim().toLowerCase(),password:b.password||''});
      if(r.error)fail(r.error);
      return {user:await profileOf(r.data.user)}}
    case 'logout':
      await sb.auth.signOut();return {ok:true};
    case 'me':{
      r=await sb.auth.getSession();
      if(r.error||!r.data.session)return {user:null};
      const g=await sb.auth.getUser();
      if(g.error||!g.data.user||!g.data.user.email_confirmed_at)return {user:null};
      return {user:await profileOf(g.data.user)}}
    case 'data':{
      r=await sb.from('wishlists').select('id,name,items(id,title,url,image_url,price,bought)').order('id',{ascending:true});
      if(r.error)fail(r.error);
      return {lists:r.data.map(l=>({id:l.id,name:l.name,items:(l.items||[]).map(i=>({id:i.id,title:i.title,url:i.url,img:i.image_url,price:Number(i.price),bought:!!i.bought})).sort((x,y)=>y.id-x.id)}))}}
    case 'list_add':{
      const name=(b.name||'').trim().slice(0,60);if(!name)throw Object.assign(new Error('Podaj nazwę listy.'),{status:400});
      r=await sb.from('wishlists').insert({name}).select('id').single();
      if(r.error)fail(r.error,BAD_DATA);return {id:r.data.id}}
    case 'list_delete':{
      r=await sb.from('wishlists').select('id',{count:'exact',head:true});
      if(r.error)fail(r.error);
      if((r.count||0)<2)throw Object.assign(new Error('Musisz mieć co najmniej jedną listę.'),{status:400});
      r=await sb.from('wishlists').delete().eq('id',b.id);
      if(r.error)fail(r.error);return {ok:true}}
    case 'item_add':{
      const title=(b.title||'').trim().slice(0,150);if(!title)throw Object.assign(new Error('Podaj nazwę prezentu.'),{status:400});
      r=await sb.from('items').insert({wishlist_id:b.list_id,title,url:okUrl((b.url||'').trim()),image_url:okUrl((b.img||'').trim()),price:clampPrice(b.price)}).select('id').single();
      if(r.error)fail(r.error,BAD_DATA);return {id:r.data.id}}
    case 'item_update':{
      const title=(b.title||'').trim().slice(0,150);if(!title)throw Object.assign(new Error('Podaj nazwę prezentu.'),{status:400});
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
const list=()=>lists[cur]||lists[0];

function mode(reg){regMode=reg;$('sReg').classList.toggle('on',reg);$('sLogin').classList.toggle('on',!reg);
  $('regOnly').classList.toggle('hide',!reg);$('aGo').textContent=reg?'Utwórz konto':'Zaloguj się';
  $('aTitle').textContent=reg?'Załóż konto':'Zaloguj się';
  $('aPass').autocomplete=reg?'new-password':'current-password';$('aErr').textContent='';info();$('aResend').classList.add('hide')}
$('sLogin').onclick=()=>mode(false);$('sReg').onclick=()=>mode(true);
function info(msg,link){const i=$('aInfo');
  if(!msg){i.classList.add('hide');return}
  i.textContent=msg;
  if(safeUrl(link)){i.append(document.createElement('br'));const a=document.createElement('a');a.href=link;
    a.textContent='Tryb testowy (bez SMTP) – kliknij tutaj, aby potwierdzić konto';i.append(a);
    i.append(document.createElement('br'));const s=document.createElement('a');s.href='setup.php';s.textContent='Chcę, żeby maile naprawdę wychodziły – skonfiguruj';i.append(s)}
  i.classList.remove('hide')}
async function submitAuth(){
  $('aErr').textContent='';info();$('aResend').classList.add('hide');
  const b={email:$('aEmail').value,password:$('aPass').value};
  try{
    if(regMode){
      Object.assign(b,{first_name:$('rFn').value,last_name:$('rLn').value,display_name:$('rDn').value});
      const r=await api('register',b);$('aPass').value='';mode(false);
      if(r.mail_failed){$('aErr').textContent='Konto utworzone, ale nie udało się wysłać maila. Kliknij „Wyślij link ponownie”.';$('aResend').classList.remove('hide')}
      else if(r.dev_link)info('Konto utworzone, ale maile są wyłączone (tryb testowy), więc nic nie wysłaliśmy na '+r.email+'. Potwierdź konto linkiem poniżej, a potem zaloguj się.',r.dev_link);
      else info('Konto utworzone! Wysłaliśmy link potwierdzający na '+r.email+'. Kliknij go, a potem zaloguj się tutaj.');
      return}
    const r=await api('login',b);$('aPass').value='';user=r.user;await enter();
  }catch(e){$('aErr').textContent=e.message;if(e.code==='not_verified')$('aResend').classList.remove('hide')}}
$('aResend').onclick=async()=>{
  try{const r=await api('resend',{email:$('aEmail').value});$('aErr').textContent='';$('aResend').classList.add('hide');
    info('Jeśli to konto czeka na potwierdzenie, wysłaliśmy nowy link. Sprawdź skrzynkę (także spam).',r.dev_link)}
  catch(e){$('aErr').textContent=e.message}};
$('aGo').onclick=submitAuth;
['aEmail','aPass','rFn','rLn','rDn'].forEach(i=>$(i).addEventListener('keydown',e=>{if(e.key==='Enter')submitAuth()}));
$('logout').onclick=async()=>{try{await api('logout')}catch(e){}user=null;lists=[];showAuth()};

function showAuth(){$('app').classList.add('hide');$('me').classList.add('hide');$('auth').classList.remove('hide');mode(false)}
async function enter(){
  $('auth').classList.add('hide');$('app').classList.remove('hide');$('me').classList.remove('hide');
  $('ini').textContent=(user.display_name[0]||'?').toUpperCase();$('dn').textContent=user.display_name;
  $('hello').textContent='Cześć, '+user.display_name;
  $('who').textContent=user.first_name+' '+user.last_name+' · '+user.email;
  cur=0;setCount();await refresh()}

async function refresh(keepId){
  try{const r=await api('data');lists=r.lists;
    if(keepId){const i=lists.findIndex(l=>l.id===keepId);cur=i>=0?i:0}
    if(cur>=lists.length)cur=0;render()}
  catch(e){if(e.status===401){user=null;showAuth()}else alert(e.message)}}
async function act(a,b,keepId){try{await api(a,b);await refresh(keepId??list()?.id)}catch(e){if(e.status===401){user=null;showAuth()}else alert(e.message)}}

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
  try{const r=await api('list_add',{name:n});await refresh(r.id)}catch(e){alert(e.message)}};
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

function localUi(){
  $('logout').classList.add('hide');$('localBanner').classList.remove('hide');
  $('hello').textContent='Twoje listy życzeń';$('who').textContent='Zapisane w tej przeglądarce';
  ['expBtn','impBtn'].forEach(i=>$(i).classList.remove('hide'))}
$('expBtn').onclick=()=>{
  const d=lload(),blob=new Blob([JSON.stringify({app:'wishly',version:1,lists:d.lists},null,2)],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='wishly-kopia-'+new Date().toISOString().slice(0,10)+'.json';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000)};
$('impBtn').onclick=()=>$('impFile').click();
$('impFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  try{
    if(f.size>2e6)throw bad('Plik jest za duży.');
    const nd=sanitizeImport(await f.text());
    if(!confirm('Zastąpić obecne listy ('+lload().lists.length+') zaimportowanymi ('+nd.lists.length+')?'))return;
    LDB=nd;lsave();cur=0;await refresh();notice('Zaimportowano listy z pliku.')
  }catch(err){alert(err.message)}};

(async()=>{
  const fromMail=/type=(signup|email)/.test(HASH0);
  const linkErr=/error_code=|error=access_denied/.test(HASH0);
  try{
    const r=await api('me');
    if(r.user){user=r.user;await enter();if(!CONFIGURED)localUi();if(fromMail)notice('Adres e-mail potwierdzony – konto gotowe. Miłego tworzenia list!')}
    else{showAuth();if(linkErr){$('aErr').textContent='Link potwierdzający wygasł albo został już użyty. Wpisz e-mail i hasło, zaloguj się i kliknij „Wyślij link potwierdzający ponownie”.';$('aResend').classList.remove('hide')}
      else if(fromMail)info('Adres e-mail potwierdzony! Możesz się teraz zalogować.')}
    if(HASH0)history.replaceState(null,'',location.pathname+location.search);
  }catch(e){showAuth();$('aErr').textContent=e.message}
})();
