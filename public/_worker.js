// Sky Dream — серверная часть (Cloudflare Worker).
// Привязки (Settings → Bindings / Variables):
//   KV namespace  -> имя переменной: DB
//   Secret        -> ADMIN_PASSWORD  (пароль для /admin и режима редактирования)
//   (необязательно) Variable SITE_ORIGIN -> https://myskydream.pl  (ограничить, с каких сайтов принимаются заявки)

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });

function cors(req, env) {
  const origin = req.headers.get('origin') || '*';
  const allow = env.SITE_ORIGIN ? (origin === env.SITE_ORIGIN || origin.endsWith('.pages.dev') || origin.endsWith('.workers.dev') ? origin : env.SITE_ORIGIN) : '*';
  return {
    'access-control-allow-origin': allow,
    'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

function isAdmin(req, env) {
  const h = req.headers.get('authorization') || '';
  const got = h.startsWith('Bearer ') ? h.slice(7) : '';
  const want = env.ADMIN_PASSWORD || '';
  if (!want || got.length !== want.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return d === 0;
}

const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
async function body(req) {
  const t = await req.text();
  if (t.length > 20000) throw new Error('too large');
  return JSON.parse(t || '{}');
}

// Отправка заявки на почту через Resend (ключ: Secret RESEND_API_KEY). Без ключа — тихо пропускаем.
async function sendLeadMail(env, lead) {
  try {
    const keyR = env.RESEND_API_KEY;
    if (!keyR) return;
    const to = env.LEAD_EMAIL || 'skydream.tandem@gmail.com';
    const from = env.LEAD_FROM || 'Sky Dream <onboarding@resend.dev>';
    const safe = (s) => String(s == null || s === '' ? '—' : s).replace(/[<>&]/g, '');
    const rows = [
      ['Imię i nazwisko', (lead.firstName || '') + ' ' + (lead.lastName || '')],
      ['Telefon', lead.phone], ['E-mail', lead.email], ['Typ', lead.type === 'voucher' ? 'Voucher' : 'Lot'],
      ['Osoby', lead.qty], ['Waga', lead.weight], ['Film GoPro', lead.video ? 'tak' : 'nie'],
      ['Data', lead.date], ['Kwota', (lead.total || '') + ' zł'], ['Status', lead.status],
      ['Zgoda RODO', lead.consent ? 'tak' : 'nie'],
    ];
    const html = '<h2>Nowe zgłoszenie — Sky Dream</h2><table cellpadding="6" style="border-collapse:collapse;font-family:sans-serif">'
      + rows.map((r) => '<tr><td style="color:#555"><b>' + safe(r[0]) + '</b></td><td>' + safe(r[1]) + '</td></tr>').join('')
      + '</table><p style="color:#888;font-size:12px">myskydream.pl · panel: /admin</p>';
    const subject = 'Nowe zgłoszenie: ' + safe((lead.firstName || '') + ' ' + (lead.lastName || '')) + ' (' + safe(lead.phone) + ')';
    const payload = { from, to, subject, html };
    if (lead.email) payload.reply_to = lead.email;
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + keyR, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {}
}

const API = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, '') || '/';
    const H = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: H });
    try {
      if (p === '/admin' || p === '/') return new Response(ADMIN_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

      // ---------- публичное ----------
      if (p === '/api/lead' && req.method === 'POST') {
        const b = await body(req);
        const id = clip(b.id, 64);
        if (!id || !/^[\w-]{8,64}$/.test(id)) return json({ error: 'bad id' }, 400, H);
        if (!b.phone || String(b.phone).replace(/\D/g, '').length < 9) return json({ error: 'bad phone' }, 400, H);
        const key = 'lead:' + id;
        const old = JSON.parse((await env.DB.get(key)) || 'null');
        const now = new Date().toISOString();
        const lead = {
          id, type: clip(b.type, 10), firstName: clip(b.firstName, 60), lastName: clip(b.lastName, 60), phone: clip(b.phone, 30),
          email: clip(b.email, 120) || (old && old.email) || null, consent: !!b.consent || !!(old && old.consent),
          weight: clip(b.weight, 5), qty: Math.min(20, Math.max(1, parseInt(b.qty, 10) || 1)), location: clip(b.location, 30),
          video: !!b.video, voucherForm: clip(b.voucherForm, 10), voucherFor: clip(b.voucherFor, 120), date: clip(b.date, 20),
          payment: clip(b.payment, 20), total: parseInt(b.total, 10) || null, status: clip(b.status, 20), lang: clip(b.lang, 5),
          createdAt: (old && old.createdAt) || now, updatedAt: now, called: (old && old.called) || false,
        };
        await env.DB.put(key, JSON.stringify(lead));
        if (!old) { const mt = sendLeadMail(env, lead); if (ctx && ctx.waitUntil) ctx.waitUntil(mt); else await mt; }
        return json({ ok: true }, 200, H);
      }
      if (p === '/api/review' && req.method === 'POST') {
        const b = await body(req);
        const name = clip(b.name, 60), text = clip(b.text, 1000), rating = Math.min(5, Math.max(1, parseInt(b.rating, 10) || 0));
        if (!name || !text || text.length < 3 || !rating) return json({ error: 'bad review' }, 400, H);
        const key = 'review:pending:' + Date.now() + ':' + crypto.randomUUID().slice(0, 8);
        await env.DB.put(key, JSON.stringify({ key, name, text, rating, lang: clip(b.lang, 5), createdAt: new Date().toISOString() }));
        return json({ ok: true }, 200, H);
      }
      if (p === '/api/reviews' && req.method === 'GET') {
        return json(JSON.parse((await env.DB.get('reviews:approved')) || '[]'), 200, { ...H, 'cache-control': 'public, max-age=60' });
      }
      if (p === '/api/content' && req.method === 'GET') {
        return json(JSON.parse((await env.DB.get('content')) || '{"ru":{},"pl":{},"en":{}}'), 200, { ...H, 'cache-control': 'public, max-age=30' });
      }

      // ---------- админ ----------
      if (p.startsWith('/api/admin')) {
        if (!isAdmin(req, env)) return json({ error: 'unauthorized' }, 401, H);
        if (p === '/api/admin/ping') return json({ ok: true }, 200, H);
        if (p === '/api/admin/leads' && req.method === 'GET') {
          const out = [];
          let cursor;
          do {
            const l = await env.DB.list({ prefix: 'lead:', cursor });
            for (const k of l.keys) { const v = await env.DB.get(k.name); if (v) out.push(JSON.parse(v)); }
            cursor = l.list_complete ? null : l.cursor;
          } while (cursor && out.length < 2000);
          out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
          return json(out, 200, H);
        }
        if (p === '/api/admin/lead' && req.method === 'POST') {
          const b = await body(req);
          const key = 'lead:' + clip(b.id, 64);
          const v = JSON.parse((await env.DB.get(key)) || 'null');
          if (!v) return json({ error: 'not found' }, 404, H);
          if (b.delete) { await env.DB.delete(key); return json({ ok: true }, 200, H); }
          v.called = !!b.called; v.note = clip(b.note, 500) ?? v.note ?? null;
          await env.DB.put(key, JSON.stringify(v));
          return json({ ok: true }, 200, H);
        }
        if (p === '/api/admin/reviews' && req.method === 'GET') {
          const l = await env.DB.list({ prefix: 'review:pending:' });
          const pending = [];
          for (const k of l.keys) { const v = await env.DB.get(k.name); if (v) pending.push(JSON.parse(v)); }
          return json({ pending, approved: JSON.parse((await env.DB.get('reviews:approved')) || '[]') }, 200, H);
        }
        if (p === '/api/admin/review' && req.method === 'POST') {
          const b = await body(req);
          const approved = JSON.parse((await env.DB.get('reviews:approved')) || '[]');
          if (b.action === 'approve' || b.action === 'reject') {
            const key = clip(b.key, 120);
            if (!key || !key.startsWith('review:pending:')) return json({ error: 'bad key' }, 400, H);
            const v = JSON.parse((await env.DB.get(key)) || 'null');
            if (v && b.action === 'approve') { approved.unshift({ name: v.name, text: v.text, rating: v.rating, lang: v.lang, createdAt: v.createdAt }); await env.DB.put('reviews:approved', JSON.stringify(approved.slice(0, 100))); }
            await env.DB.delete(key);
          } else if (b.action === 'unpublish') {
            approved.splice(parseInt(b.index, 10), 1);
            await env.DB.put('reviews:approved', JSON.stringify(approved));
          }
          return json({ ok: true }, 200, H);
        }
        if (p === '/api/admin/content' && req.method === 'PUT') {
          const b = await body(req);
          const lang = ['ru', 'pl', 'en'].includes(b.lang) ? b.lang : null;
          if (!lang || typeof b.strings !== 'object') return json({ error: 'bad content' }, 400, H);
          const all = JSON.parse((await env.DB.get('content')) || '{"ru":{},"pl":{},"en":{}}');
          const clean = {};
          for (const [k, v] of Object.entries(b.strings)) if (typeof v === 'string' && k.length <= 600) clean[k.slice(0, 600)] = v.slice(0, 2000);
          all[lang] = clean;
          await env.DB.put('content', JSON.stringify(all));
          return json({ ok: true, count: Object.keys(clean).length }, 200, H);
        }
      }
      return json({ error: 'not found' }, 404, H);
    } catch (e) {
      return json({ error: 'server error' }, 500, H);
    }
  },
};

const ADMIN_HTML = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sky Dream — админка</title><meta name="robots" content="noindex">
<style>
:root{--navy:#061c4d;--blue:#1c63c4;--gold:#f5b82e;--red:#d32f2f;--line:#d9e5f3;--bg:#f6fafd;--ink2:#4a5f78}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--navy)}
header{background:var(--navy);color:#fff;padding:14px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}
header b{font-size:18px;margin-right:auto}header button{background:none;border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:10px;padding:8px 14px;cursor:pointer;font:inherit}
header button.on{background:#fff;color:var(--navy)}
main{max-width:1100px;margin:0 auto;padding:20px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:10px}
.badge{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:4px 10px;background:#e6f1fc}
.hot{background:#fdecec;color:#9e1c1c}.ok{background:#e3f4e8;color:#17652a}
.meta{color:var(--ink2);font-size:14px}a{color:var(--blue)}
.btn{border:0;border-radius:10px;padding:9px 14px;font:600 14px system-ui;cursor:pointer;background:#e6f1fc;color:var(--navy)}
.btn.red{background:var(--red);color:#fff}.btn.gold{background:var(--gold)}
input,textarea{font:inherit;border:2px solid var(--line);border-radius:10px;padding:10px 12px;width:100%}
.login{max-width:360px;margin:12vh auto;text-align:center}.login .btn{width:100%;margin-top:10px;padding:12px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}.filters{margin-bottom:14px}
.err{color:var(--red);font-weight:600}
</style></head><body>
<div id="app"></div>
<script>
const API=location.origin;let PW=sessionStorage.getItem('sd_pw')||'';let TAB='leads';let FILTER='all';
const app=document.getElementById('app');
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function call(path,opt={}){const r=await fetch(API+path,{...opt,headers:{'content-type':'application/json',authorization:'Bearer '+PW}});if(r.status===401){PW='';sessionStorage.removeItem('sd_pw');render();throw new Error('401')}return r.json()}
function login(){app.innerHTML='<div class="login card"><h2>Sky Dream · админка</h2><p class="meta">Введите пароль администратора</p><form id="lf"><input id="pw" type="password" autocomplete="current-password" placeholder="Пароль"><button class="btn red">Войти</button><p class="err" id="le"></p></form></div>';
 document.getElementById('lf').onsubmit=async e=>{e.preventDefault();PW=document.getElementById('pw').value;const r=await fetch(API+'/api/admin/ping',{headers:{authorization:'Bearer '+PW}});if(r.ok){sessionStorage.setItem('sd_pw',PW);render()}else document.getElementById('le').textContent='Неверный пароль'}}
function shell(inner){return '<header><b>Sky Dream · админка</b>'+[['leads','Заявки'],['reviews','Отзывы'],['texts','Тексты']].map(t=>'<button data-t="'+t[0]+'" class="'+(TAB===t[0]?'on':'')+'">'+t[1]+'</button>').join('')+'<button id="out">Выйти</button></header><main>'+inner+'</main>'}
function bind(){app.querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{TAB=b.dataset.t;render()});const o=document.getElementById('out');if(o)o.onclick=()=>{sessionStorage.removeItem('sd_pw');PW='';render()}}
const ST={started:['Начата — перезвонить','hot'],details:['Без оплаты — перезвонить','hot'],submitted:['Отправлена','ok']};
async function leads(){app.innerHTML=shell('<p class="meta">Загрузка…</p>');bind();const a=await call('/api/admin/leads');
 const list=a.filter(l=>FILTER==='all'||(FILTER==='call'&&l.status!=='submitted'&&!l.called)||(FILTER==='done'&&l.status==='submitted'));
 const f='<div class="row filters">'+[['all','Все ('+a.length+')'],['call','Перезвонить'],['done','Отправленные']].map(x=>'<button class="btn '+(FILTER===x[0]?'gold':'')+'" data-f="'+x[0]+'">'+x[1]+'</button>').join('')+'</div>';
 app.innerHTML=shell(f+(list.length?list.map(l=>{const s=ST[l.status]||[l.status,''];return '<div class="card"><span class="badge '+s[1]+'">'+esc(s[0])+'</span> '+(l.called?'<span class="badge ok">Перезвонили</span> ':'')+'<span class="meta">'+esc((l.updatedAt||'').replace('T',' ').slice(0,16))+'</span>'
  +'<div style="font-weight:700;margin-top:6px">'+esc(l.firstName)+' '+esc(l.lastName)+' · <a href="tel:'+esc(String(l.phone||'').replace(/[^\\d+]/g,''))+'">'+esc(l.phone)+'</a>'+(l.email?' · <a href="mailto:'+esc(l.email)+'">'+esc(l.email)+'</a>':'')+'</div>'
  +'<div class="meta">'+(l.type==='voucher'?'🎁 Ваучер':'🪂 Полёт')+' · людей: '+esc(l.qty)+' · вес: '+esc(l.weight||'—')+' · место: '+esc(l.location||'—')+' · видео: '+(l.video?'да':'нет')+' · дата: '+esc(l.date||'—')+' · оплата: '+esc(l.payment||'—')+' · сумма: '+esc(l.total||'—')+' zł · язык: '+esc(l.lang||'')+(l.voucherFor?' · для: '+esc(l.voucherFor):'')+'</div>'
  +'<div class="row"><button class="btn" data-call="'+esc(l.id)+'" data-v="'+(l.called?0:1)+'">'+(l.called?'Снять отметку':'✓ Перезвонили')+'</button><button class="btn" data-del="'+esc(l.id)+'">Удалить</button></div></div>'}).join(''):'<p class="meta">Заявок нет.</p>'));bind();
 app.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{FILTER=b.dataset.f;leads()});
 app.querySelectorAll('[data-call]').forEach(b=>b.onclick=async()=>{await call('/api/admin/lead',{method:'POST',body:JSON.stringify({id:b.dataset.call,called:b.dataset.v==='1'})});leads()});
 app.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{if(b.dataset.sure){await call('/api/admin/lead',{method:'POST',body:JSON.stringify({id:b.dataset.del,delete:true})});leads()}else{b.dataset.sure=1;b.textContent='Точно удалить?';b.classList.add('red')}})}
async function reviews(){app.innerHTML=shell('<p class="meta">Загрузка…</p>');bind();const d=await call('/api/admin/reviews');
 app.innerHTML=shell('<h2>На проверке</h2>'+(d.pending.length?d.pending.map(r=>'<div class="card"><b>'+esc(r.name)+'</b> · '+'★'.repeat(r.rating)+' <span class="meta">'+esc(r.lang||'')+' · '+esc((r.createdAt||'').slice(0,10))+'</span><p>'+esc(r.text)+'</p><div class="row"><button class="btn gold" data-a="approve" data-k="'+esc(r.key)+'">Опубликовать</button><button class="btn" data-a="reject" data-k="'+esc(r.key)+'">Отклонить</button></div></div>').join(''):'<p class="meta">Новых отзывов нет.</p>')
  +'<h2>Опубликованные на сайте</h2>'+(d.approved.length?d.approved.map((r,i)=>'<div class="card"><b>'+esc(r.name)+'</b> · '+'★'.repeat(r.rating)+'<p>'+esc(r.text)+'</p><button class="btn" data-un="'+i+'">Снять с сайта</button></div>').join(''):'<p class="meta">Пока нет. Отзывы из Google встроены в сайт отдельно.</p>'));bind();
 app.querySelectorAll('[data-a]').forEach(b=>b.onclick=async()=>{await call('/api/admin/review',{method:'POST',body:JSON.stringify({action:b.dataset.a,key:b.dataset.k})});reviews()});
 app.querySelectorAll('[data-un]').forEach(b=>b.onclick=async()=>{await call('/api/admin/review',{method:'POST',body:JSON.stringify({action:'unpublish',index:b.dataset.un})});reviews()})}
function texts(){app.innerHTML=shell('<div class="card"><h2>Редактирование текстов</h2><p>Тексты меняются прямо на сайте, как в Тильде:</p><ol><li>Откройте сайт и добавьте в конце адреса <b>#edit</b> (например, <b>myskydream.pl/#edit</b>).</li><li>Введите тот же пароль администратора.</li><li>Выберите язык (RU / PL / EN) на панели внизу, кликните по любому тексту и исправьте его.</li><li>Нажмите <b>Сохранить</b>. Изменения сразу видят все посетители.</li></ol><p class="meta">Чтобы вернуть исходный текст, сотрите поле целиком и сохраните.</p></div>');bind()}
function render(){if(!PW)return login();({leads,reviews,texts})[TAB]()}
render();
</script></body></html>`;

// Pages: /api/* и /admin обрабатывает бэкенд, остальное — статика сайта.
export default {
  async fetch(req, env, ctx) {
    const p = new URL(req.url).pathname;
    if (p.startsWith('/api/') || p === '/admin' || p === '/admin/') {
      if (!env.DB) return new Response('KV не подключён: Settings → Bindings → KV namespace, имя переменной DB', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      return API.fetch(req, env, ctx);
    }
    return env.ASSETS.fetch(req);
  },
};
