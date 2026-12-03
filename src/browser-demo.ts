import { dateKey, DAY, quote, services } from './catalog.js';
import { addMaster, configureShift, demoBusy, enumerateSlots, initialTeam, personName, type Team } from './schedule.js';
import { crmSummary, sampleHistory } from './crm-summary.js';
import type { Booking } from './store.js';

const storageKey = 'forma-pages-v1';
const name = 'Александр';
type DemoState = { balance:number; bookings:Booking[]; team:Team };

function read(): DemoState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as DemoState | null;
    if (saved && Number.isFinite(saved.balance) && Array.isArray(saved.bookings)) return {...saved,team:saved.team ?? initialTeam(true)};
  } catch { /* Start with a new demo session if browser data cannot be read. */ }
  return {balance:480, bookings:[],team:initialTeam(true)};
}

function save(state: DemoState) {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

function availability(state: DemoState, master: string, service: string, date: string, now: number, moving?:Booking) {
  const item = services.find(entry => entry.id === service);
  if (!item || !state.team.masters.some(entry => entry.id === master) || date < dateKey(now) || date > dateKey(now + 30 * DAY)) {
    throw new Error('Выберите услугу, мастера и дату в пределах 30 дней');
  }
  const intervals = state.bookings.filter(row => row.master === master && row.status !== 'cancelled' && row.id !== moving?.id);
  const duration = moving ? (moving.end - moving.start) / 60_000 : item.minutes;
  return enumerateSlots(state.team,master,date,duration,now,[...intervals,...demoBusy(date,now,master)]);
}

function handle(path: string, payload?: object): unknown {
  const { pathname:route, searchParams:params } = new URL(path, location.origin);
  const now = Date.now();
  const state = read();
  const clientBookings = state.bookings.filter(row => row.customer === 'demo');
  const visits = clientBookings.filter(row => row.status === 'completed').length;
  if (route === '/api/bootstrap') return {
    demo:true, today:dateKey(now), last:dateKey(now + 30 * DAY), masters:state.team.masters, profile:{name, balance:state.balance, visits},
    bookings:clientBookings.sort((a,b) => b.start-a.start),
  };
  if (route === '/api/slots') return availability(state, params.get('master') ?? '', params.get('service') ?? '', params.get('date') ?? '', now);
  if (route === '/api/calendar') return Array.from({length:31},(_,index) => dateKey(now + index * DAY)).filter(day =>
    !availability(state,params.get('master') ?? '',params.get('service') ?? '',day,now).some(slot => slot.status === 'free'));
  if (route === '/api/crm/team') return state.team;
  if (route === '/api/crm/summary') {
    const balances = new Map<string,number>();
    for (const visit of state.bookings) {
      if (visit.status === 'completed') balances.set(visit.customer,(balances.get(visit.customer) ?? 0) + visit.earned);
    }
    balances.set('demo',state.balance);
    return crmSummary([
      ...state.bookings.map(row => ({...row,balance:balances.get(row.customer) ?? 0})),
      ...sampleHistory(now),
    ],params.get('branch') ?? '',now);
  }
  if (route === '/api/crm/masters' && payload) {
    const master = addMaster(state.team,payload as Record<string,unknown>,crypto.randomUUID());
    save(state);
    return master;
  }
  if (route === '/api/crm/shift' && payload) {
    const input = payload as Record<string,unknown>;
    configureShift(state.team,input,state.bookings.filter(row => row.master === input.master && row.status === 'confirmed' && row.end > now));
    save(state);
    return state.team;
  }
  if (route === '/api/crm/move-slots' || (route === '/api/crm/move' && payload)) {
    const input = payload as {id:string;date:string;start:number} | undefined;
    const row = state.bookings.find(visit => visit.id === (input?.id ?? params.get('id')));
    if (!row || row.status !== 'confirmed' || row.start <= now) throw new Error('Можно перенести только предстоящий визит');
    const windows = availability(state,row.master,row.service,input?.date ?? params.get('date') ?? '',now,row);
    if (route === '/api/crm/move-slots') return windows;
    const selected = windows.find(slot => slot.start === input?.start && slot.status === 'free');
    if (!selected) throw new Error('Это время уже недоступно. Выберите другое');
    row.start = selected.start; row.end = selected.end;
    save(state);
    return row;
  }
  if ((route === '/api/bookings' || route === '/api/crm/manual') && payload) {
    const input = payload as {master:string; service:string; date:string; start:number; requestId:string; spend:boolean; name?:string};
    const manual = route === '/api/crm/manual';
    const customer = manual ? 'manual-' + input.requestId : 'demo';
    const bookingName = manual ? personName(input.name) : name;
    const previous = state.bookings.find(row => row.request_id === input.requestId && row.customer === customer);
    if (previous) {
      if (previous.master !== input.master || previous.service !== input.service || previous.start !== input.start) {
        throw new Error('Параметры записи изменились. Выберите время повторно');
      }
      return previous;
    }
    const master = state.team.masters.find(entry => entry.id === input.master);
    const service = services.find(entry => entry.id === input.service);
    if (!master || !service || !availability(state, master.id, service.id, input.date, now).some(slot => slot.start === input.start && slot.status === 'free')) {
      throw new Error('Это время уже недоступно. Выберите другое');
    }
    const first = !manual && !clientBookings.some(row => row.status !== 'cancelled');
    const offer = quote(service, master, input.date, manual ? 0 : visits, manual ? 0 : state.balance,first);
    const used = !manual && input.spend ? offer.maxBonus : 0;
    const row: Booking = {
      id:crypto.randomUUID(), customer, name:bookingName, branch:master.branch, master:master.id, service:service.id,
      start:input.start, end:input.start + service.minutes * 60_000, price:offer.price - used, used,
      list_price:offer.listPrice, discount:offer.discount, first_discount:Number(first),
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
    if (!row || (cancel && row.customer !== 'demo')) throw new Error('Запись не найдена');
    if (row.status === action) return row;
    if (row.status !== 'confirmed' || (cancel && row.start <= now) ||
        (action === 'completed' && row.end > now) || !['completed', 'cancelled'].includes(action)) {
      throw new Error('Статус записи сейчас нельзя изменить');
    }
    row.status = action;
    if (row.customer === 'demo') state.balance += action === 'completed' ? row.earned : row.used;
    save(state);
    return row;
  }
  throw new Error('Адрес не найден');
}

export function demoApi(path: string, payload?: object): Promise<unknown> {
  const run = () => handle(path, payload);
  return navigator.locks?.request(storageKey, run) ?? Promise.resolve().then(run);
}
