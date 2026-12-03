import {branches,dateKey,DAY,offers,services,timestamp,type Offer,type Service} from './catalog.js';
import {demoBusy,ScheduleError,shiftOn,validDay,type Team} from './schedule.js';

export type Access = {role:'owner'} | {role:'admin';branch:string} | {role:'master';master:string};
export type Role = Exclude<Access,{role:'owner'}> & {id:string};
export type Audit = {at:number;actor:string;action:string;detail:string};
export type Wait = {id:string;customer:string;name:string;master:string;branch:string;service:string;date:string;from:string;until:string;
  state:'waiting'|'offered'|'booked'|'cancelled';start?:number;notified?:number};
export type Operations = {services:Service[];offers:Offer[];roles:Role[];audit:Audit[];wait:Wait[]};
export type Contact = {username:string;phone:string;city:string};
export type Attendance = 'pending' | 'confirmed' | 'move_requested';

export const emptyContact:Contact = {username:'',phone:'',city:''};
export const initialOperations = ():Operations => ({
  services:services.map(service => ({...service,active:true})),offers:offers.map(offer => ({...offer})),roles:[],audit:[],wait:[],
});

export const allows = (access:Access,scope:{branch:string;master?:string}) =>
  access.role === 'owner' || (access.role === 'admin' ? access.branch === scope.branch : access.master === scope.master);

export function log(operations:Operations,actor:string,action:string,detail:string,now=Date.now()) {
  operations.audit.unshift({at:now,actor,action,detail});
  operations.audit.length = Math.min(operations.audit.length,1000);
}

function string(value:unknown,max:number,message:string,empty=false) {
  if (typeof value !== 'string' || value.trim().length > max || (!empty && !value.trim())) throw new ScheduleError(400,message);
  return value.trim();
}

function number(value:unknown,min:number,max:number,message:string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new ScheduleError(400,message);
  return value;
}

export function contact(input:Record<string,unknown>) {
  const phone = string(input.phone ?? '',30,'Проверьте телефон',true);
  if (phone && !/^\+?[\d ()-]{7,30}$/.test(phone)) throw new ScheduleError(400,'Проверьте телефон');
  return {phone,city:string(input.city ?? '',80,'Проверьте название города',true)};
}

export function editService(state:Operations,input:Record<string,unknown>,newId:string) {
  const existing = state.services.find(item => item.id === input.id);
  if (input.id && !existing) throw new ScheduleError(404,'Услуга не найдена');
  const active = input.active === true;
  const row:Service = {
    id:existing?.id ?? newId,name:string(input.name,90,'Введите название услуги'),
    description:string(input.description,600,'Введите описание услуги'),
    minutes:number(input.minutes,15,480,'Укажите длительность от 15 до 480 минут'), prices:[
      number(input.price,0,1_000_000,'Проверьте цену мастера'),number(input.leadPrice,0,1_000_000,'Проверьте цену ведущего мастера'),
    ],mark:existing?.mark ?? '✦',active,
  };
  if (existing) Object.assign(existing,row);
  else state.services.push(row);
  return row;
}

export function editOffer(state:Operations,input:Record<string,unknown>,newId:string) {
  const existing = state.offers.find(item => item.id === input.id);
  if (input.id && !existing) throw new ScheduleError(404,'Акция не найдена');
  const service = string(input.service ?? '',75,'Выберите услугу',true);
  if (service && !state.services.some(item => item.id === service)) throw new ScheduleError(400,'Выберите услугу');
  const annual = existing?.annual === true && input.annual === true;
  const from = annual ? existing!.from : string(input.from ?? '',10,'Проверьте дату начала',true);
  const until = annual ? existing!.until : string(input.until ?? '',10,'Проверьте дату окончания',true);
  if (!annual && ((from && !validDay(from)) || (until && !validDay(until)) || (from && until && from > until))) {
    throw new ScheduleError(400,'Проверьте срок действия акции');
  }
  const row:Offer = {id:existing?.id ?? newId,service,from,until,annual,
    name:string(input.name,100,'Введите название акции'),description:string(input.description,600,'Введите описание акции'),
    percent:number(input.percent,0,100,'Проверьте процент скидки'),cashback:number(input.cashback,0,100,'Проверьте процент кешбэка'),
    first:input.first === true,active:input.active === true,cashbackAll:input.cashbackAll === true,
  };
  if (existing) Object.assign(existing,row);
  else state.offers.push(row);
  return row;
}

export function editRole(state:Operations,team:Team,input:Record<string,unknown>) {
  const id = string(input.id,20,'Введите числовой Telegram ID');
  if (!/^\d{1,20}$/.test(id)) throw new ScheduleError(400,'Введите числовой Telegram ID');
  if (input.role === 'remove') { state.roles = state.roles.filter(role => role.id !== id); return id; }
  const branch = branches.find(item => item.id === input.branch)?.id;
  const master = team.masters.find(item => item.id === input.master)?.id;
  const row = input.role === 'admin' && branch ? {id,role:'admin' as const,branch} :
    input.role === 'master' && master ? {id,role:'master' as const,master} : null;
  if (!row) throw new ScheduleError(400,'Выберите филиал администратора или мастера');
  state.roles = [...state.roles.filter(role => role.id !== id),row];
  return id;
}

export function waitRequest(state:Operations,team:Team,identity:{id:string;name:string},input:Record<string,unknown>,id:string,now:number) {
  const master = team.masters.find(item => item.id === input.master);
  const service = state.services.find(item => item.id === input.service && item.active !== false);
  const date = input.date;
  const from = input.from ?? '00:00';
  const until = input.until ?? '23:59';
  const isTime = (value:unknown):value is string => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!master || !service || !validDay(date) || date < dateKey(now) || date > dateKey(now + 30 * DAY) ||
      !isTime(from) || !isTime(until) || timestamp(date,until) - timestamp(date,from) < service.minutes * 60_000) {
    throw new ScheduleError(400,'Проверьте дату, услугу и длительность желаемого интервала');
  }
  const open = state.wait.filter(row => row.customer === identity.id && row.date >= dateKey(now) && ['waiting','offered'].includes(row.state));
  const previous = open.find(row => row.master === master.id && row.service === service.id && row.date === date && row.from === from && row.until === until);
  if (previous) return previous;
  if (open.length >= 5) throw new ScheduleError(409,'Можно оставить до пяти заявок в листе ожидания');
  const row:Wait = {id,customer:identity.id,name:identity.name,branch:master.branch,master:master.id,service:service.id,date,from,until,state:'waiting'};
  state.wait.push(row);
  return row;
}

type LoadBooking = {master:string;start:number;end:number;status:string};
const timeOverlap = (start:number,end:number,a:number,b:number) => Math.max(0,Math.min(end,b)-Math.max(start,a));

export function hourlyLoad(team:Team,bookings:LoadBooking[],day:string) {
  const hours = Array.from({length:24},(_,index) => timestamp(day) + index * 3_600_000);
  return team.masters.map(master => {
    const shift = shiftOn(team,master.id,day);
    const visits = bookings.filter(row => row.master === master.id && !['cancelled','no_show'].includes(row.status));
    const values = hours.map((start,hour) => {
      const end = start + 3_600_000;
      const scheduled = shift ? timeOverlap(start,end,timestamp(day,shift.open),timestamp(day,shift.close)) -
        (shift.breakStart ? timeOverlap(start,end,timestamp(day,shift.breakStart),timestamp(day,shift.breakEnd)) : 0) : 0;
      const booked = visits.reduce((sum,row) => sum + timeOverlap(start,end,row.start,row.end),0);
      return {hour,scheduled:Math.round(scheduled/60_000),booked:Math.round(booked/60_000)};
    }).filter(hour => hour.scheduled || hour.booked);
    return {name:master.name,values};
  });
}

export function loadPeriod(from:unknown,to:unknown) {
  if (!validDay(from) || !validDay(to) || from > to) throw new ScheduleError(400,'Укажите период: дата начала должна быть не позже даты окончания');
  const start = timestamp(from);
  const end = timestamp(to) + DAY;
  return {from,to,start,end,days:(end-start)/DAY};
}

export function demoOccupancyForPeriod(team:Team,period:ReturnType<typeof loadPeriod>,now:number) {
  const start = Math.max(period.start,timestamp(dateKey(now)));
  const end = Math.min(period.end,timestamp(dateKey(now + 15 * DAY)));
  const rows:LoadBooking[] = [];
  for (let day = start; day < end; day += DAY) rows.push(...demoOccupancy(team,dateKey(day),now));
  return rows;
}

export function periodLoad(team:Team,bookings:LoadBooking[],period:ReturnType<typeof loadPeriod>) {
  const repeating:Team = {...team,dates:{}};
  const minutes = (value:string) => Number(value.slice(0,2)) * 60 + Number(value.slice(3));
  const shiftMinutes = (configuration:Team,master:string,day:string) => {
    const shift = shiftOn(configuration,master,day);
    return shift ? minutes(shift.close) - minutes(shift.open) -
      (shift.breakStart ? minutes(shift.breakEnd) - minutes(shift.breakStart) : 0) : 0;
  };
  const byMaster = new Map<string,LoadBooking[]>();
  const merged:LoadBooking[] = [];
  for (const booking of bookings) {
    if (!['confirmed','completed'].includes(booking.status) || booking.end <= period.start || booking.start >= period.end) continue;
    const rows = byMaster.get(booking.master) ?? [];
    rows.push(booking);
    byMaster.set(booking.master,rows);
  }
  const rows = team.masters.map(master => {
    const cycleLength = team.cycles?.[master.id] ? 4 : 7;
    const pattern = Array.from({length:Math.min(cycleLength,period.days)},(_,index) => shiftMinutes(repeating,master.id,dateKey(period.start + index * DAY)));
    let scheduled = pattern.reduce((sum,value) => sum + value,0) * Math.floor(period.days / cycleLength) +
      pattern.slice(0,period.days % cycleLength).reduce((sum,value) => sum + value,0);
    for (const day of Object.keys(team.dates[master.id] ?? {})) {
      if (day >= period.from && day <= period.to) scheduled += shiftMinutes(team,master.id,day) - shiftMinutes(repeating,master.id,day);
    }
    // Merge overlaps so an actual demo booking and a simulated block never count the same minute twice.
    let booked = 0;
    let lastEnd = period.start;
    for (const row of (byMaster.get(master.id) ?? []).sort((a,b) => a.start-b.start)) {
      const end = Math.min(period.end,row.end);
      const start = Math.max(period.start,row.start,lastEnd);
      if (end > start) {
        booked += end-start;
        if (period.days === 1) merged.push({...row,start,end});
      }
      lastEnd = Math.max(lastEnd,end);
    }
    return {name:master.name,scheduled,booked:Math.round(booked / 60_000)};
  });
  return {
    rows,days:period.days,
    scheduled:rows.reduce((sum,row) => sum + row.scheduled,0),
    booked:rows.reduce((sum,row) => sum + row.booked,0),
    hourly:period.days === 1 ? hourlyLoad(team,merged,period.from) : [],
  };
}

export function demoOccupancy(team:Team,day:string,now:number) {
  if (!validDay(day)) return [];
  return team.masters.flatMap(master => {
    const shift = shiftOn(team,master.id,day);
    if (!shift) return [];
    const open = timestamp(day,shift.open);
    const close = timestamp(day,shift.close);
    const segments = shift.breakStart ? [[open,timestamp(day,shift.breakStart)],[timestamp(day,shift.breakEnd),close]] : [[open,close]];
    return demoBusy(day,now,master.id).flatMap(interval => segments.map(([from,until]) => ({
      master:master.id,start:Math.max(interval.start,from),end:Math.min(interval.end,until),status:'confirmed',
    })).filter(interval => interval.end > interval.start));
  });
}
