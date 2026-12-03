import { dateKey, DAY, masters, quote, services, timestamp } from './catalog.js';
import type { Booking } from './store.js';

const storageKey = 'forma-pages-v1';
const name = 'Александр';
type DemoState = { balance:number; bookings:Booking[] };

function read(): DemoState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as DemoState | null;
    if (saved && Number.isFinite(saved.balance) && Array.isArray(saved.bookings)) return saved;
  } catch { /* Start with a new demo session if browser data cannot be read. */ }
  return {balance:480, bookings:[]};
}

function save(state: DemoState) {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

function availability(state: DemoState, master: string, service: string, date: string, now: number) {
  const item = services.find(entry => entry.id === service);
  if (!item || !masters.some(entry => entry.id === master) || date < dateKey(now) || date > dateKey(now + 30 * DAY)) {
    throw new Error('Выберите услугу, мастера и дату в пределах 30 дней');
  }
  const duration = item.minutes * 60_000;
  const intervals = state.bookings.filter(row => row.master === master && row.status !== 'cancelled');
  const demoTimes = date === dateKey(now + DAY) ? ['11:30','14:00','17:30'].map(time => timestamp(date, time)) : [];
  const result = [];
  for (let start = timestamp(date, '10:00'); start + duration <= timestamp(date, '21:00'); start += 1_800_000) {
    const end = start + duration;
    const busy = demoTimes.some(time => start < time + 1_800_000 && end > time) ||
      intervals.some(row => row.start < end && row.end > start);
    result.push({start, status:start <= now ? 'past' : busy ? 'busy' : 'free'});
  }
  return result;
}

function handle(path: string, payload?: object): unknown {
  const { pathname:route, searchParams:params } = new URL(path, location.origin);
  const now = Date.now();
  const state = read();
  const visits = state.bookings.filter(row => row.status === 'completed').length;
  if (route === '/api/bootstrap') return {
    demo:true, today:dateKey(now), last:dateKey(now + 30 * DAY), profile:{name, balance:state.balance, visits},
    bookings:[...state.bookings].sort((a,b) => b.start-a.start),
  };
  if (route === '/api/slots') return availability(state, params.get('master') ?? '', params.get('service') ?? '', params.get('date') ?? '', now);
  if (route === '/api/bookings' && payload) {
    const input = payload as {master:string; service:string; date:string; start:number; requestId:string; spend:boolean};
    const previous = state.bookings.find(row => row.request_id === input.requestId);
    if (previous) return previous;
    const master = masters.find(entry => entry.id === input.master);
    const service = services.find(entry => entry.id === input.service);
    if (!master || !service || !availability(state, master.id, service.id, input.date, now).some(slot => slot.start === input.start && slot.status === 'free')) {
      throw new Error('Это время уже недоступно. Выберите другое');
    }
    const offer = quote(service, master, input.date, visits, state.balance);
    const used = input.spend ? offer.maxBonus : 0;
    const row: Booking = {
      id:crypto.randomUUID(), customer:'demo', name, branch:master.branch, master:master.id, service:service.id,
      start:input.start, end:input.start + service.minutes * 60_000, price:offer.price - used, used,
      list_price:offer.listPrice, discount:offer.discount,
      earned:Math.floor((offer.price - used) * offer.rate), status:'confirmed', request_id:input.requestId,
    };
    state.balance -= used;
    state.bookings.push(row);
    save(state);
    return row;
  }
  if (route === '/api/crm/bookings') return state.bookings.filter(row =>
    dateKey(row.start) === params.get('date') && (!params.get('branch') || row.branch === params.get('branch')))
    .sort((a,b) => a.start-b.start);
  const cancel = /^\/api\/bookings\/([a-f0-9-]{36})\/cancel$/.exec(route);
  if (cancel || (route === '/api/crm/status' && payload)) {
    const input = payload as {id:string; action:'completed' | 'cancelled'};
    const id = cancel ? cancel[1] : input.id;
    const action = cancel ? 'cancelled' : input.action;
    const row = state.bookings.find(item => item.id === id);
    if (!row) throw new Error('Запись не найдена');
    if (row.status === action) return row;
    if (row.status !== 'confirmed' || (cancel && row.start <= now) ||
        (action === 'completed' && row.end > now) || !['completed', 'cancelled'].includes(action)) {
      throw new Error('Статус записи сейчас нельзя изменить');
    }
    row.status = action;
    state.balance += action === 'completed' ? row.earned : row.used;
    save(state);
    return row;
  }
  throw new Error('Адрес не найден');
}

export function demoApi(path: string, payload?: object): Promise<unknown> {
  const run = () => handle(path, payload);
  return navigator.locks?.request(storageKey, run) ?? Promise.resolve().then(run);
}
