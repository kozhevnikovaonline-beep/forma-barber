import {dateKey,DAY,masters,services,timestamp} from './catalog.js';
import type {Booking} from './store.js';
import {emptyContact,type Contact} from './operations.js';

type Visit = Pick<Booking,'customer'|'name'|'branch'|'service'|'master'|'start'|'price'|'status'|'service_name'> & {balance?:number} & Partial<Contact>;
type Client = Contact & {name:string; visits:number; last:number; total:number; lastCompleted:number|null; next:number|null; balance:number; history:Visit[]};

export function crmSummary(visits:Visit[],branch:string,now:number,team:Pick<typeof masters[number],'id'|'name'|'branch'>[] = masters) {
  const start = timestamp(dateKey(now - 29 * DAY));
  const end = timestamp(dateKey(now + DAY));
  const directory = visits.filter(visit => (!branch || visit.branch === branch) && visit.start >= timestamp(dateKey(now - 364 * DAY)) && visit.start < timestamp(dateKey(now + 31 * DAY)));
  const rows = directory.filter(visit => visit.start >= start && visit.start < end);
  const completed = rows.filter(visit => visit.status === 'completed');
  const totals = new Map<string,Client>();
  for (const visit of directory) {
    const client = totals.get(visit.customer) ?? {...emptyContact,username:visit.username ?? '',phone:visit.phone ?? '',city:visit.city ?? '',
      name:visit.name,visits:0,last:visit.start,total:0,lastCompleted:null,next:null,balance:visit.balance ?? 0,history:[]};
    if (visit.start >= client.last) {
      client.last = visit.start;
      client.name = visit.name;
    }
    if (visit.status === 'completed') {
      client.visits++;
      client.total += visit.price;
      client.lastCompleted = Math.max(client.lastCompleted ?? 0,visit.start);
    }
    if (visit.status === 'confirmed' && visit.start > now) client.next = Math.min(client.next ?? visit.start,visit.start);
    client.history.push(visit);
    totals.set(visit.customer,client);
  }
  const revenue = completed.reduce((sum,row) => sum + row.price,0);
  const masterStats = new Map(team.filter(master => !branch || master.branch === branch).map(master => [master.id,
    {id:master.id,name:master.name,count:0,completed:0,cancelled:0,noShow:0,revenue:0}]));
  for (const visit of rows) {
    const stats = masterStats.get(visit.master);
    if (!stats) continue;
    stats.count++;
    if (visit.status === 'completed') { stats.completed++; stats.revenue += visit.price; }
    if (visit.status === 'cancelled') stats.cancelled++;
    if (visit.status === 'no_show') stats.noShow++;
  }
  const completedClients = new Set(directory.filter(visit => visit.status === 'completed' && visit.start < start).map(visit => visit.customer));
  return {
    count:rows.length, completed:completed.length,
    revenue, average:completed.length ? Math.round(revenue / completed.length) : 0,
    returning:new Set(completed.filter(visit => completedClients.has(visit.customer)).map(visit => visit.customer)).size,
    cancelled:rows.filter(row => row.status === 'cancelled').length,
    noShow:rows.filter(row => row.status === 'no_show').length,
    masters:[...masterStats.values()].map(stats => ({...stats,average:stats.completed ? Math.round(stats.revenue / stats.completed) : 0})),
    clients:[...totals.values()].sort((a,b) => b.last - a.last).slice(0,100).map(client => ({
      ...client, history:client.history.sort((a,b) => b.start - a.start).slice(0,8)
        .map(({start,service,branch,status,price,service_name}) => ({start,service,branch,status,price,service_name})),
    })),
  };
}

export function sampleHistory(now:number): Visit[] {
  const names = ['Виктор Соколов','Павел Орлов','Михаил Крылов','Роман Чернов','Сергей Новиков','Тимур Лавров'];
  return Array.from({length:24},(_,index) => {
    const customer = index % names.length;
    const master = masters[index % masters.length];
    const service = services[(index + Math.floor(index / 4)) % services.length];
    return {
      customer:'sample-' + customer,name:names[customer],branch:master.branch,master:master.id,service:service.id,
      start:timestamp(dateKey(now - (index < 18 ? index + 1 : index + 17) * DAY),'13:00'),
      price:service.prices[master.tier],balance:120 + customer * 65,status:index % 7 === 0 ? 'cancelled' : 'completed',
      username:'neformat_guest_' + (customer + 1),phone:'000 000 00 ' + String(customer + 1).padStart(2,'0'),city:'Москва',
    };
  });
}
