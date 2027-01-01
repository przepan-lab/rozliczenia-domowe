'use strict';

function setupReports({clientId,currentVersions,upload,read}) {
  const dialog = $('dispatch');
  const body = $('dispatchBody');
  const configName = 'ustawienia-rozliczen.json';
  const moduleIds = ['dom','czarnocin','ursus'];
  const labels = {mail:'E-mail',paper:'Wydruk',off:'Wyłączone'};
  let config, revision, period, sources, reports;
  let working = false;

  function status(message) {
    $('dispatchStatus').textContent = message;
  }

  async function run(task) {
    if (working) return;
    working = true;
    body.inert = true;
    $('reportSettings').disabled = $('backReports').disabled = $('closeReports').disabled = true;
    status('Proszę czekać…');
    try {
      await task();
    } catch (error) {
      status(error.message);
    } finally {
      working = false;
      body.inert = false;
      $('reportSettings').disabled = $('backReports').disabled = $('closeReports').disabled = false;
      dialog.scrollTop = 0;
    }
  }

  dialog.oncancel = event => { if (working) event.preventDefault(); };
  $('closeReports').onclick = () => dialog.close();
  $('monthlyReports').onclick = () => {
    period = month;
    dialog.showModal();
    run(load);
  };
  $('backReports').onclick = () => run(load);
  $('reportSettings').onclick = () => run(async () => {
    await load();
    settings();
  });

  async function head(name) {
    const {heads} = await currentVersions(name);
    if (heads.length > 1) throw Error('Kilka wersji pliku '+name+' na Dysku. Sprawdź synchronizację.');
    return heads[0];
  }

  async function checkRevision() {
    const latest = await head(configName);
    if (latest?.id !== revision?.id) throw Error('Ustawienia zmieniono na innym urządzeniu. Otwórz ponownie Rozliczenia.');
  }

  async function save(next) {
    await checkRevision();
    revision = await upload(next,revision ? [revision] : [],configName);
    await checkRevision();
    config = next;
  }

  function defaults(name,i) {
    const home = [null,1,2,0,null][i] ?? null;
    const mode = ['mail','off','mail','paper','mail'][i] || 'off';
    return {name,home,mode,fund:true,workshop:i===3,email:'',hello:'Cześć,'};
  }

  async function load() {
    body.replaceChildren();
    $('dispatchTitle').textContent = 'Rozliczenia · '+periodName(period);
    sources = {};
    const loaded = {};
    await Promise.all(moduleIds.map(async id => {
      const file = await head(dashboardModules[id].file);
      if (!file) return;
      const data = await read(file.id);
      const storage = 'rozliczenia-domowe:'+id+':v1';
      const local = localStorage.getItem(storage);
      const base = JSON.parse(localStorage.getItem(storage+':drive-base'));
      if (local && local !== JSON.stringify(data) && local !== base?.json) {
        throw Error('Najpierw zsynchronizuj moduł '+dashboardModules[id].name+'.');
      }
      loaded[id] = {file,data,local};
    }));
    sources = loaded;
    if (!sources.czarnocin) throw Error('Zsynchronizuj Czarnocin z Dyskiem Google, aby pobrać listę rodzin.');
    if (sources.dom) {
      const home = validate(sources.dom.data);
      effective(home.residents,start).groups.forEach((g,i) => people[i]=g[0] || 'Rodzina '+(i+1));
    }
    revision = await head(configName);
    config = revision ? await read(revision.id) : {
      recipients:[],history:{},account:'',signature:'Przemek',intro:'Przesyłam rozliczenie za {miesiąc}.'
    };
    const names = sources.czarnocin.data.families;
    config.recipients = names.map((name,i) => {
      const old = config.recipients[i];
      if (!old) return defaults(name,i);
      if (old.name !== name) return {...old,name,mode:'off',email:''};
      return old;
    });
    overview();
  }

  function settings() {
    status('Sprawdź przypisanie rodzin. Zmiany zapiszą się w prywatnym folderze aplikacji na Dysku Google.');
    const input = (id,label,value,type='text') => '<label>'+label+'<input id="'+id+'" type="'+type+
      '" value="'+esc(value)+'" maxlength="240" multiple></label>';
    const checkbox = (id,label,on) => '<label><input id="'+id+'" type="checkbox" '+(on?'checked':'')+'>'+label+'</label>';
    body.innerHTML = '<form id="recipients">'+input('bankNumber','Konto do wspólnego przelewu (opcjonalnie)',config.account)+
      input('intro','Treść wiadomości · {miesiąc} oznacza wybrany okres',config.intro)+
      input('signature','Podpis',config.signature)+config.recipients.map((r,i) =>
        '<fieldset><legend>'+esc(r.name)+'</legend>'+sel('mode'+i,'Sposób przekazania',Object.entries(labels),r.mode)+
        input('email'+i,'Adresy e-mail oddzielone przecinkiem',r.email,'email')+
        input('hello'+i,'Powitanie',r.hello)+
        sel('home'+i,'Dom · udziałowiec',[['','Pomiń Dom'],...people.map((n,j)=>[j,n])],r.home ?? '')+
        '<div class="parts">'+checkbox('fund'+i,'Czarnocin',r.fund)+checkbox('workshop'+i,'Ursus',r.workshop)+'</div></fieldset>'
      ).join('')+'<button class="primary">Zapisz ustawienia</button></form>';
    $('recipients').onsubmit = event => {
      event.preventDefault();
      run(async () => {
        const recipients = config.recipients.map(({name},i) => ({
          name,mode:$('mode'+i).value,email:$('email'+i).value.trim(),hello:$('hello'+i).value.trim(),
          home:$('home'+i).value === '' ? null : Number($('home'+i).value),
          fund:$('fund'+i).checked,workshop:$('workshop'+i).checked
        }));
        for (const r of recipients) {
          if (r.mode !== 'off' && !r.fund && !r.workshop && r.home === null) throw Error('Wybierz zakres dla '+r.name+'.');
        }
        await save({...config,recipients,account:$('bankNumber').value.trim(),signature:$('signature').value.trim(),intro:$('intro').value.trim()});
        overview();
        status('Zapisano ustawienia na Dysku Google.');
      });
    };
  }

  function workshop(data,m) {
    const earlier = row => row.m < m;
    const opening = fundSum(data.bills,earlier)-fundSum(data.payments,earlier);
    const costs = expenseLabels.ursus.map((_,c) => fundSum(data.bills,b => b.m===m && b.c===c));
    const total = costs.reduce((a,b) => a+b,0);
    const paid = fundSum(data.payments,p => p.m===m);
    return {opening,costs,total,paid,end:opening+total-paid};
  }

  function calculate(r,i) {
    const parts = [];
    function add(id,due,rows) {
      if (!Number.isSafeInteger(due)) throw Error('Sprawdź saldo '+id);
      parts.push({id,due:due || 0,rows:rows.map(([label,value]) => [label,value || 0]),name:dashboardModules[id].name});
    }
    if (r.home !== null) {
      const home = sources.dom?.data;
      if (!home) throw Error('Brak danych Domu na Dysku.');
      const b = balance(home,period,r.home);
      const items = home.bills.filter(row => row.m===period).map(row =>
        [cats[row.c]+(row.c===10 && row.desc?' · '+row.desc:''),detail(home,row).shares[r.home]]);
      add('dom',b.total,[['Z poprzednich miesięcy',b.prior],...items,['Suma udziałów',b.cost],
        ['Opłacono prywatnie',-b.paid],['Wpłaty po zwrotach',-b.transfer]]);
    }
    if (r.fund) {
      const fund = sources.czarnocin.data;
      const t = fundTotals(fund,period);
      add('czarnocin',-familyBalance(period,i,fund),[
        ['Z poprzednich miesięcy',-familyBalance(shiftMonth(period,-1),i,fund)],
        ['Składka',monthlyDue(i,period,fund)],
        ['Potrącenia ze składki',-fundSum(fund.bills,b => b.offset===i && b.m===period)],
        ['Wpłaty',-fundSum(fund.payments,p => p.person===i && p.m===period)],
        ['Koszty całego funduszu',t.bills],['Saldo całego funduszu',t.closing]]);
    }
    if (r.workshop) {
      const data = sources.ursus?.data;
      if (!data || period<data.from) throw Error('Brak danych Ursusa za ten miesiąc. Sprawdź zakres w ustawieniach.');
      const w = workshop(data,period);
      add('ursus',w.end,[['Z poprzednich miesięcy',w.opening],
        ...expenseLabels.ursus.map((name,c)=>[name,w.costs[c]]),['Wpłaty po zwrotach',-w.paid]]);
    }
    const total = parts.reduce((sum,p)=>sum+p.due,0);
    const title = 'Rozliczenie za '+periodName(period);
    const due = total>0 ? 'Jeden przelew · '+money(total) : total<0 ? 'Do zwrotu · '+money(-total) : 'Rozliczono · 0,00 zł';
    const bank = total>0 && config.account ? 'Konto · '+config.account : '';
    const message = [r.hello,config.intro.replaceAll('{miesiąc}',periodName(period)),
      parts.map(p=>p.name+' · '+money(p.due)).join('\n'),due,bank,
      'W załącznikach znajdziecie raport miesięczny PDF i historię rozliczeń w Excelu.',config.signature].filter(Boolean).join('\n\n');
    return {r,i,parts,total,title,due,bank,message};
  }

  function overview() {
    status(revision ? 'Raporty uwzględniają zapisane operacje. Przed przygotowaniem szkiców potwierdź wszystkie rachunki cykliczne.' : 'Najpierw otwórz Ustawienia i potwierdź przypisanie rodzin.');
    reports = [];
    const cards = config.recipients.map((r,i) => {
      if (r.mode==='off') return '';
      try {
        const report = calculate(r,i);
        reports.push(report);
        const saved = config.history[period]?.[i];
        const stale = saved && (saved.total!==report.total || saved.name!==r.name);
        const buttons = report.parts.map(p=>'<button data-task="'+p.id+'">'+p.name+' XLSX</button>').join('');
        return '<article data-index="'+i+'"><h3>'+esc(r.name)+'</h3><div class="note">'+labels[r.mode]+
          (r.mode==='mail' ? ' · '+esc(r.email || 'Uzupełnij adres w ustawieniach') : '')+'</div>'+
          report.parts.map(p=>line(p.name,money(p.due))).join('')+'<p class="due">'+esc(report.due)+'</p>'+
          (saved ? '<p>'+esc(saved.label+' · '+saved.date+' · '+money(saved.total))+(stale?' · Kwota lub odbiorca po zmianie':'')+'</p>' : '')+
          '<div class="btns"><button class="primary" data-task="pdf">PDF do wydruku</button>'+
          (r.mode==='mail' ? '<button data-task="mail">Przygotuj szkic</button>' : '')+'</div>'+
          '<details><summary>Szczegóły i pliki Excel</summary>'+
          (r.mode==='mail'?'<pre>'+esc(report.message)+'</pre>':'')+'<div class="btns">'+buttons+'</div></details>'+
          '<div class="btns"><button data-task="done">'+(r.mode==='mail'?'Oznacz jako wysłane':'Oznacz jako przekazane')+'</button>'+
          (saved?'<button data-task="reset">Wyczyść status</button>':'')+'</div></article>';
      } catch (e) {
        return '<article>'+esc(r.name+' · '+e.message)+'</article>';
      }
    }).join('');
    body.innerHTML = '<button class="primary" data-task="all">Przygotuj wszystkie szkice Gmail</button>'+cards+
      '<details><summary>Historia przekazania</summary>'+Object.entries(config.history).sort().reverse().map(([m,entries]) =>
        Object.values(entries).map(entry => '<p>'+esc([m,entry.name,money(entry.total),entry.label,entry.date].join(' · '))+'</p>').join('')
      ).join('')+'</details>';
  }

  async function record(report,label) {
    const next = structuredClone(config);
    const entries = next.history[period] ??= {};
    if (label) entries[report.i] = {label,name:report.r.name,date:today(),total:report.total};
    else delete entries[report.i];
    await save(next);
  }

  function pdf(report) {
    const doc = new window.jspdf.jsPDF({compress:true});
    doc.addFileToVFS('Report.ttf',reportFont);
    doc.addFont('Report.ttf','Report','normal');
    doc.setFont('Report');
    const ink = '#153742', green = '#146858';
    let y;
    function header() {
      doc.setFillColor(ink).rect(0,0,210,29,'F');
      doc.setTextColor('#ffffff').setFontSize(16).text(report.title,15,13);
      const name = doc.setFontSize(11).splitTextToSize(report.r.name,180);
      if (name.length>1) doc.setFillColor(ink).rect(0,27,210,(name.length-1)*6,'F');
      doc.text(name,15,22);
      y = 41+(name.length-1)*6;
    }
    function space(height) {
      if (y+height>283) { doc.addPage(); header(); }
    }
    header();
    doc.setTextColor(green).setFontSize(17).text(report.due,15,y);
    y += 8;
    if (report.bank) {
      const account = doc.setFontSize(11).splitTextToSize(report.bank,178);
      doc.text(account,15,y);
      y += account.length*6;
    }
    for (const part of report.parts) {
      space(23);
      doc.setFillColor('#e5f3ee').rect(14,y,182,10,'F');
      doc.setTextColor(green).setFontSize(12).text(part.name,17,y+7).text(money(part.due),193,y+7,{align:'right'});
      y += 16;
      for (const [label,value] of part.rows) {
        const texts = doc.setFontSize(10).splitTextToSize(label,127);
        for (const [index,text] of texts.entries()) {
          space(6);
          doc.setTextColor(ink).setFontSize(10).text(text,17,y);
          if (!index) doc.text(money(value),193,y,{align:'right'});
          y+=6;
        }
      }
      y+=4;
    }
    return doc.output('blob');
  }

  async function attachment(report,id) {
    const slug = report.r.name.replace(/[^\p{L}\p{N}]+/gu,'-');
    if (id==='pdf') return new File([pdf(report)],'Rozliczenie-'+slug+'-'+period+'.pdf',{type:'application/pdf'});
    const data = structuredClone(sources[id].data);
    for (const list of ['bills','payments','interest']) {
      if (data[list]) data[list] = data[list].filter(row=>row.m<=period);
    }
    const sheets = {
      dom: () => historySheet(data,[report.r.home],period),
      czarnocin: () => fundHistory(data,[report.i],expenseLabels.czarnocin,period),
      ursus: () => workshopHistory({...data,closedThrough:period},expenseLabels.ursus,m=>workshop(data,m))
    };
    const name = dashboardModules[id].name;
    const blob = await historyWorkbook(data,[],sheets[id],name);
    return new File([blob],name+'-'+slug+'-'+period+'.xlsx',{type:historyMime});
  }

  function encode(bytes) {
    let binary = '';
    for (let i=0;i<bytes.length;i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }

  async function mime(report) {
    const utf8 = text => encode(new TextEncoder().encode(text));
    const wrap = value => value.match(/.{1,76}/g).join('\r\n');
    const boundary = crypto.randomUUID();
    const lines = ['To: '+report.r.email,'Subject: =?UTF-8?B?'+utf8(report.title)+'?=',
      'MIME-Version: 1.0','Content-Type: multipart/mixed; boundary="'+boundary+'"','',
      '--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',wrap(utf8(report.message))];
    for (const id of ['pdf',...report.parts.map(p=>p.id)]) {
      const file = await attachment(report,id);
      const filename = file.name.normalize('NFD').replace(/ł/g,'l').replace(/Ł/g,'L').replace(/[^a-zA-Z0-9.-]/g,'');
      lines.push('--'+boundary,'Content-Type: '+file.type,'Content-Disposition: attachment; filename="'+filename+'"',
        'Content-Transfer-Encoding: base64','',wrap(encode(new Uint8Array(await file.arrayBuffer()))));
    }
    lines.push('--'+boundary+'--','');
    return utf8(lines.join('\r\n')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }

  function authorize() {
    return new Promise((resolve,reject) => {
      if (!window.google?.accounts?.oauth2) return reject(Error('Odśwież stronę, aby połączyć z Google.'));
      const fail = () => reject(Error('Brak zgody na tworzenie szkiców Gmail lub zamknięte okno logowania.'));
      const client = google.accounts.oauth2.initTokenClient({
        client_id:clientId,include_granted_scopes:false,
        scope:'https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/drive.appdata',
        callback:response=>response.access_token ? resolve(response.access_token) : fail(),
        error_callback:fail
      });
      client.requestAccessToken({prompt:'select_account'});
    });
  }

  async function verifySources() {
    await checkRevision();
    for (const [id,s] of Object.entries(sources)) {
      if ((await head(dashboardModules[id].file))?.id !== s.file.id ||
          localStorage.getItem('rozliczenia-domowe:'+id+':v1') !== s.local) {
        throw Error('Dane się zmieniły. Otwórz ponownie Rozliczenia.');
      }
    }
  }

  async function drafts(list) {
    if (!revision) throw Error('Zapisz najpierw ustawienia odbiorców.');
    if (!list.length) throw Error('Brak nowych szkiców do przygotowania.');
    for (const {r} of list) {
      if (!r.email.split(',').every(address => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address.trim()))) {
        throw Error('Sprawdź adres e-mail w ustawieniach · '+r.name);
      }
    }
    if (!confirm('Utworzyć szkice Gmail za '+periodName(period)+'?\n\n'+list.map(t=>t.r.name+' · '+t.r.email+' · '+t.due).join('\n')+
      '\n\nWybierz to samo konto co na Dysku. Wysyłkę zatwierdzisz w poczcie.')) return status('');
    const token = await authorize();
    const headers = {Authorization:'Bearer '+token};
    const check = await fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(revision.id)+'?fields=id',{headers,cache:'no-store'});
    if (!check.ok) throw Error('Wybierz konto Google używane do synchronizacji i przyznaj dostęp do danych aplikacji.');
    let count = 0;
    for (const report of list) {
      status('Przygotowuję szkic · '+report.r.name);
      const raw = await mime(report);
      await verifySources();
      await record(report,'Sprawdź szkic w Gmailu');
      let response;
      try {
        response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts',{
          method:'POST',headers:{...headers,'Content-Type':'application/json'},
          body:JSON.stringify({message:{raw}}),signal:AbortSignal.timeout(45000)
        });
        if (response.ok) {
          await record(report,'Szkic Gmail');
          count++;
        } else if (response.status < 500) {
          await record(report,'Błąd szkicu');
          const error = await response.json().catch(()=>null);
          const disabled = error?.error?.details?.some(item=>item.reason==='SERVICE_DISABLED');
          throw Error(disabled ? 'Włącz Gmail API w projekcie Google Cloud i spróbuj ponownie.' :
            'Gmail odrzucił szkic · '+response.status+'. Sprawdź dostęp i adresy.');
        } else throw Error('Gmail nie potwierdził zapisu.');
      } catch (e) {
        overview();
        throw Error(report.r.name+' · '+e.message+' Sprawdź wersje robocze przed ponowieniem.');
      }
      overview();
    }
    status('Utworzono szkice · '+count+'. Sprawdź je w poczcie i wyślij.');
  }

  body.onclick = event => {
    const task = event.target.dataset.task;
    if (!task) return;
    const index = Number(event.target.closest('article')?.dataset.index);
    const report = reports.find(t=>t.i===index);
    run(async () => {
      if (task==='all') {
        const mail = config.recipients.filter(r=>r.mode==='mail');
        const ready = reports.filter(t=>t.r.mode==='mail');
        if (mail.length!==ready.length) throw Error('Sprawdź brakujące dane przy rodzinach.');
        return drafts(ready.filter(t=>[undefined,'Błąd szkicu'].includes(config.history[period]?.[t.i]?.label)));
      }
      if (task==='mail') {
        if (config.history[period]?.[index] && !confirm('Ten miesiąc ma już status. Utworzyć kolejny szkic?')) return status('');
        return drafts([report]);
      }
      if (task==='done' || task==='reset') {
        if (!revision) throw Error('Najpierw zapisz ustawienia odbiorców.');
        await record(report,task==='reset'?null:report.r.mode==='mail'?'Wysłano':'Przekazano wydruk');
        overview();
        return;
      }
      const file = await attachment(report,task);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      status('Przygotowano '+file.name);
    });
  };
}
