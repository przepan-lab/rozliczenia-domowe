'use strict';

function rateAt(m,data=db) {
  return data.rates.filter(r => r.m <= m).at(-1)?.amount ?? 0;
}

function monthIndex(m) {
  return Number(m.slice(0,4))*12 + Number(m.slice(5));
}

// Family indices are permanent, including after a break in contributions.
function newMember(from) {
  return {periods:[{from}],rates:[]};
}

function memberAt(i,data=db) {
  return data.memberships?.[i] ?? newMember(baseline);
}

function activeAt(i,m,data=db) {
  return memberAt(i,data).periods.some(p => p.from <= m && (!p.to || p.to >= m));
}

function individualRate(i,m,data=db) {
  return memberAt(i,data).rates.filter(r => r.m <= m).at(-1)?.amount ?? null;
}

function monthlyDue(i,m,data=db) {
  if (!activeAt(i,m,data)) return 0;
  return individualRate(i,m,data) ?? rateAt(m,data);
}

function totalDue(m,data=db) {
  return data.families.reduce((total,_,i) => total + monthlyDue(i,m,data),0);
}

function dues(m,i,data=db) {
  const member = memberAt(i,data);
  const changes = [...new Set([...data.rates,...member.rates].map(r => r.m))].sort();
  let total = 0;
  for (const period of member.periods) {
    const end = period.to && period.to < m ? period.to : m;
    if (period.from > end) break;
    const boundaries = [period.from,...changes.filter(date => date > period.from && date <= end)];
    boundaries.forEach((date,index) => {
      const next = boundaries[index+1];
      const length = (next ? monthIndex(next) : monthIndex(end)+1) - monthIndex(date);
      total += length * monthlyDue(i,date,data);
    });
  }
  return total;
}

function familyBalance(m,i,data=db) {
  const paid = fundSum(data.payments, r => r.person === i && r.m >= baseline && r.m <= m);
  return paid + fundSum(data.bills,b => b.offset === i && b.m <= m) - dues(m,i,data);
}

