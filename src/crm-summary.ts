import {dateKey,DAY,masters,services,timestamp} from './catalog.js';
import type {Booking} from './store.js';

type Visit = Pick<Booking,'customer'|'name'|'branch'|'service'|'master'|'start'|'price'|'status'>;

export function crmSummary(visits:Visit[],branch:string,now:number) {
  const start = timestamp(dateKey(now - 29 * DAY));
  const end = timestamp(dateKey(now + DAY));
  const rows = visits.filter(visit => (!branch || visit.branch === branch) && visit.start >= start && visit.start < end);
  const completed = rows.filter(visit => visit.status === 'completed');
  const totals = new Map<string,{name:string; visits:number; last:number; total:number}>();
  for (const visit of rows) {
    const client = totals.get(visit.customer) ?? {name:visit.name,visits:0,last:visit.start,total:0};
    if (visit.start >= client.last) {
      client.last = visit.start;
      client.name = visit.name;
    }
    if (visit.status === 'completed') {
      client.visits++;
      client.total += visit.price;
    }
    totals.set(visit.customer,client);
  }
  return {
    count:rows.length, completed:completed.length,
    revenue:completed.reduce((sum,row) => sum + row.price,0),
    cancelled:rows.filter(row => row.status === 'cancelled').length,
    clients:[...totals.values()].sort((a,b) => b.last - a.last).slice(0,50),
  };
}

export function sampleHistory(now:number): Visit[] {
  const names = ['Виктор Соколов','Павел Орлов','Михаил Крылов','Роман Чернов','Сергей Новиков','Тимур Лавров'];
  return Array.from({length:18},(_,index) => {
    const customer = index % names.length;
    const master = masters[index % masters.length];
    const service = services[(index + Math.floor(index / 4)) % services.length];
    return {
      customer:'sample-' + customer,name:names[customer],branch:master.branch,master:master.id,service:service.id,
      start:timestamp(dateKey(now - (index + 1) * DAY),'13:00'),
      price:service.prices[master.tier],status:index % 7 === 0 ? 'cancelled' : 'completed',
    };
  });
}
