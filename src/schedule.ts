import { branches, dateKey, DAY, masters, timestamp, tiers } from './catalog.js';

export type Master = (typeof masters)[number];
export type Shift = { open:string; close:string; breakStart:string; breakEnd:string };
export type Interval = {start:number; end:number};
export type Team = { masters:Master[]; weekly:Record<string, (Shift | null)[]>; dates:Record<string, Record<string, Shift | null>>;
  cycles?:Record<string,{anchor:string;shift:Shift}> };
export const defaultShift: Shift = {open:'10:00', close:'21:00', breakStart:'', breakEnd:''};

export class ScheduleError extends Error {
  constructor(public status:number, message:string) { super(message); }
}

const validTime = (time:unknown): time is string => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
export const validDay = (day:unknown): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(timestamp(day)) && dateKey(timestamp(day)) === day;

export function initialTeam(demo = false): Team {
  const weekly: Team['weekly'] = {};
  if (demo) for (const [index, master] of masters.entries()) {
    weekly[master.id] = Array.from({length:7}, (_, day) => day === (index + 2) % 7 ? null : {
      open:index % 2 ? '11:00' : '10:00', close:index % 2 ? '20:00' : '21:00',
      breakStart:'15:00', breakEnd:'15:30',
    });
  }
  return {masters:[...masters], weekly, dates:{}};
}

export function shiftOn(team: Team, master: string, day: string): Shift | null {
  const overrides = team.dates[master];
  if (overrides && Object.hasOwn(overrides, day)) return overrides[day];
  const cycle = team.cycles?.[master];
  if (cycle) {
    const offset = Math.round((timestamp(day) - timestamp(cycle.anchor)) / DAY);
    return ((offset % 4) + 4) % 4 < 2 ? cycle.shift : null;
  }
  const week = team.weekly[master];
  if (!week) return defaultShift;
  const weekday = new Date(timestamp(day, '12:00')).getUTCDay();
  return week[(weekday + 6) % 7];
}

export const overlaps = (a:Interval, b:Interval) => a.start < b.end && a.end > b.start;

function lunch(shift: Shift, day:string) {
  return {start:timestamp(day, shift.breakStart), end:timestamp(day, shift.breakEnd)};
}

export function shiftFits(shift: Shift | null, day:string, visit:Interval) {
  return Boolean(shift && visit.start >= timestamp(day, shift.open) && visit.end <= timestamp(day, shift.close) &&
    (!shift.breakStart || !overlaps(visit, lunch(shift, day))));
}

export function enumerateSlots(team:Team, master:string, day:string, duration:number, now:number, busy:Interval[]) {
  const shift = shiftOn(team,master,day);
  const result: {start:number; end:number; status:'free' | 'busy' | 'past'}[] = [];
  if (!shift) return result;
  const step = 30 * 60_000;
  const firstStart = Math.ceil(timestamp(day,shift.open) / step) * step;
  const lastStart = timestamp(day,shift.close) - duration * 60_000;
  for (let start = firstStart; start <= lastStart; start += step) {
    const end = start + duration * 60_000;
    const interval = {start,end};
    const status = start <= now ? 'past' : !shiftFits(shift,day,interval) || busy.some(item => overlaps(item,interval)) ? 'busy' : 'free';
    result.push({...interval,status});
  }
  return result;
}

export function demoBusy(day:string, now:number, master:string): Interval[] {
  if (day < dateKey(now) || day > dateKey(now + 14 * DAY) || !masters.some(item => item.id === master)) return [];
  const dayIndex = Math.round(timestamp(day) / DAY);
  const offset = [...master].reduce((sum,char) => sum + char.charCodeAt(0),0);
  if (day > dateKey(now) && (dayIndex + offset) % 7 === 2) {
    return [{start:timestamp(day),end:timestamp(day) + DAY}];
  }
  const hours = (dayIndex + offset) % 2 ? ['11:30','14:00','17:30'] : ['12:00','16:30'];
  return hours.map(time => ({start:timestamp(day,time),end:timestamp(day,time) + 30 * 60_000}));
}

export function personName(value:unknown) {
  if (typeof value !== 'string' || value.trim().length < 2 || value.trim().length > 80) {
    throw new ScheduleError(400,'Введите имя от 2 до 80 символов');
  }
  return value.trim();
}

export function addMaster(team:Team, input:Record<string,unknown>, id:string) {
  const branch = branches.find(item => item.id === input.branch);
  const tier = input.tier;
  if (!branch || (tier !== 0 && tier !== 1) || !tiers[tier]) throw new ScheduleError(400,'Укажите филиал и категорию');
  const name = personName(input.name);
  const existing = team.masters.find(item => item.id === id);
  if (existing) return existing;
  const master = {id,name,branch:branch.id,tier};
  team.masters.push(master);
  team.weekly[id] = Array(7).fill(null);
  return master;
}

function parseShift(value:unknown): Shift | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object') throw new ScheduleError(400,'Проверьте часы смены');
  const {open,close,breakStart,breakEnd} = value as Record<string,unknown>;
  if (!validTime(open) || !validTime(close) || open >= close || ![open,close].every(time => Number(time.slice(3)) % 15 === 0) ||
      !((breakStart === '' && breakEnd === '') ||
        (validTime(breakStart) && validTime(breakEnd) && open <= breakStart && breakStart < breakEnd && breakEnd <= close))) {
    throw new ScheduleError(400,'Укажите смену с шагом 15 минут и перерыв внутри неё');
  }
  return {open,close,breakStart:breakStart as string,breakEnd:breakEnd as string};
}

export function configureShift(team:Team,input:Record<string,unknown>,confirmed:Interval[]) {
  const master = team.masters.find(item => item.id === input.master)?.id;
  if (!master) throw new ScheduleError(400,'Выберите мастера');
  if (input.kind === 'week') {
    if (!Array.isArray(input.week) || input.week.length !== 7) throw new ScheduleError(400,'Заполните график на неделю');
    team.weekly[master] = input.week.map(parseShift);
    if (team.cycles) delete team.cycles[master];
  } else if (input.kind === 'cycle' && validDay(input.anchor)) {
    const cycle = parseShift(input.shift);
    if (!cycle) throw new ScheduleError(400,'Укажите рабочую смену для цикла 2/2');
    (team.cycles ??= {})[master] = {anchor:input.anchor,shift:cycle};
  } else if (input.kind === 'date' && validDay(input.date)) {
    const dates = team.dates[master] ??= {};
    if (input.useWeekly === true) delete dates[input.date];
    else dates[input.date] = parseShift(input.shift);
  } else throw new ScheduleError(400,'Проверьте дату смены');
  for (const visit of confirmed) {
    const day = dateKey(visit.start);
    if (!shiftFits(shiftOn(team,master,day),day,visit)) {
      throw new ScheduleError(409,'Изменение пересекается с записью на ' + day.split('-').reverse().join('.') + '. Сначала перенесите или отмените запись');
    }
  }
}
