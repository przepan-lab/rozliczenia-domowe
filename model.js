const people=['Rodzina A','Rodzina B','Rodzina C'];
const cats=['Prąd · dom','Prąd · pracownia','Śmieci','Woda','Gaz','SOLID','Internet','Ubezpieczenie','Podatek','Dekoder TV','INNE dom'];
const rules={r:'Mieszkańcy część A',all:'Mieszkańcy całego Domu',half:'Połowa na część A i część B',two:'Po połowie: rodziny B i C',own:'Własne proporcje'};
const start='2026-11';
const base=['r','r','r','all','r','half','two','r','half','two','all'];
const effective=(items,m)=>items.filter(x=>x.m<=m).sort((a,b)=>a.m.localeCompare(b.m)).at(-1);
function initial(){
 const config=base.map((rule,c)=>[{m:start,rule,payer:[6,9].includes(c)?2:1,weights:[1,1,1]}]);
 return {version:1,config,residents:[{m:start,groups:people.map(name=>[name])}],bills:[],payments:[]};
}
// W starych kopiach 1 oznaczało rachunek obsługiwany przez Przemka.
const bankPayer = 1;
const payerName = payer => payer===bankPayer ? 'Subkonto Domu' : people[payer===3 ? 1 : payer]+' · prywatnie';
function validDay(date) {
 return typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
   Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date;
}
function detail(db,b){
 const setting={...effective(db.config[b.c],b.m),...b.override};
 const [k,p,m]=effective(db.residents,b.m).groups.map(g=>g.length);
 const w=({r:[k,p,0],all:[k,p,m],half:[k,p,k+p],two:[0,1,1],own:setting.weights})[setting.rule];
 const t=w.reduce((a,b)=>a+b,0);
 if(!t)throw Error('Podział wymaga co najmniej jednej osoby lub dodatniej wagi.');
 const shares=w.map(n=>Math.floor(b.amount*n/t));
 const order=w.map((n,i)=>({i,rest:(b.amount*n)%t})).sort((a,b)=>b.rest-a.rest);
 for(let i=0,left=b.amount-shares.reduce((a,b)=>a+b,0);i<left;i++)shares[order[i].i]++;
 const fromBank=setting.payer===bankPayer;
 // Dawne rachunki prywatne były już zaliczone w rozrachunkach.
 const paid=!!b.paidOn || (b.paidOn===undefined && !fromBank);
 const creditTo=fromBank || !paid ? -1 : (setting.payer===3 ? 1 : setting.payer);
 return {...setting,w,t,shares,fromBank,paid,creditTo};
}
function balance(db,month,i){
 let prior=0,cost=0,paid=0,transfer=0;
 for(const b of db.bills.filter(b=>b.m<=month)){const d=detail(db,b),credit=d.creditTo===i?b.amount:0;
 if(b.m===month){cost+=d.shares[i];paid+=credit}else prior+=d.shares[i]-credit;}
 for(const p of db.payments.filter(p=>p.person===i&&p.m<=month)){if(p.m===month)transfer+=p.amount;else prior-=p.amount;}
 return {prior,cost,paid,transfer,total:prior+cost-paid-transfer};
}
function validate(d){
 const month=m=>typeof m==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(m)&&m>=start;
 const int=Number.isSafeInteger, amt=n=>int(n)&&n>0&&n<=1e10;
 const setting=x=>x&&Object.hasOwn(rules,x.rule)&&[0,1,2,3].includes(x.payer)&&Array.isArray(x.weights)&&x.weights.length===3&&x.weights.every(n=>int(n)&&n>=0&&n<=10000)&&x.weights.some(Boolean);
 const timeline=(a,test)=>Array.isArray(a)&&a.some(x=>x.m===start)&&new Set(a.map(x=>x.m)).size===a.length&&a.every(x=>month(x.m)&&test(x));
 if(d?.version!==1||!Array.isArray(d.config)||d.config.length!==cats.length||!d.config.every(a=>timeline(a,setting))||!timeline(d.residents,x=>Array.isArray(x.groups)&&x.groups.length===3&&x.groups.every(g=>Array.isArray(g)&&g.every(n=>typeof n==='string'&&n.trim()))))throw Error('Niepoprawna konfiguracja.');
 for(const [a,test] of [[d.bills,b=>int(b.c)&&b.c>=0&&b.c<cats.length&&amt(b.amount)&&(b.paidOn===undefined||b.paidOn===''||validDay(b.paidOn))&&typeof b.desc==='string'&&(!b.override||setting(b.override))],[d.payments,p=>[0,1,2].includes(p.person)&&amt(Math.abs(p.amount))&&/^\d{4}-\d{2}-\d{2}$/.test(p.date)]]){
 if(!Array.isArray(a)||new Set(a.map(x=>x.id)).size!==a.length||!a.every(x=>typeof x.id==='string'&&month(x.m)&&test(x)))throw Error('Niepoprawne wpisy.');
 }
 if(d.openingCash!==undefined && !int(d.openingCash))throw Error('Niepoprawne saldo początkowe.');
 if(d.bankChecks!==undefined && (!d.bankChecks || typeof d.bankChecks!=='object' || Array.isArray(d.bankChecks) ||
    !Object.entries(d.bankChecks).every(([m,v])=>month(m)&&int(v))))throw Error('Sprawdź salda bankowe.');
 validatePeriods(d, month);
 for(const b of d.bills){
   if(b.dueOn!==undefined && !validDay(b.dueOn)) throw Error('Sprawdź termin płatności.');
   detail(d,b);
 }
 return d;
}
