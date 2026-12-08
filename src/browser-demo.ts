import { dateKey, DAY, discountOffer, inviteCodePattern, quote, referralReward, timestamp, type Referral } from './catalog.js';
import { addMaster, configureShift, demoBusy, enumerateSlots, initialTeam, isOnlineSlot, personName, type Team } from './schedule.js';
import { crmSummary, sampleHistory } from './crm-summary.js';
import type { Booking } from './store.js';
import {contact,demoOccupancyForPeriod,editOffer,editRole,editService,emptyContact,initialOperations,loadPeriod,log,periodLoad,waitRequest,type Access,type Contact,type Operations} from './operations.js';

const storageKey = 'forma-pages-v1';
const ownerName = 'Владелец';
type DemoState = { balances:Record<string,number>; codes:Record<string,string>;
  referrals:Record<string,{inviter:string;awarded:boolean}>; bookings:Booking[]; team:Team; operations:Operations; contacts:Record<string,Contact> };

function read(): DemoState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as (Partial<DemoState> & {balance?:number}) | null;
    if (saved && Array.isArray(saved.bookings)) return {
      ...saved,team:saved.team ?? initialTeam(true),operations:{...initialOperations(),...saved.operations},contacts:saved.contacts ?? {},
      bookings:saved.bookings,balances:saved.balances ?? {demo:saved.balance ?? 480},codes:saved.codes ?? {},referrals:saved.referrals ?? {},
    };
  } catch { /* Start with a new demo session if browser data cannot be read. */ }
  return {balances:{demo:480},codes:{},referrals:{},bookings:[],team:initialTeam(true),operations:initialOperations(),contacts:{}};
}

function save(state: DemoState) {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

function referral(state:DemoState,id:string):Referral {
  if (!state.codes[id]) {
    state.codes[id] = crypto.randomUUID().replaceAll('-','');
    save(state);
  }
  const invitations = Object.values(state.referrals).filter(entry => entry.inviter === id);
  const joined = state.referrals[id];
  return {code:state.codes[id],invited:invitations.length,rewarded:invitations.filter(row => row.awarded).length,
    joined:joined ? (joined.awarded ? 'awarded' : 'pending') : null};
}

function availability(state: DemoState, master: string, service: string, date: string, now: number, moving?:Booking) {
  const item = state.operations.services.find(entry => entry.id === service && (moving || entry.active !== false));
  if (!item || !state.team.masters.some(entry => entry.id === master) || date < dateKey(now) || date > dateKey(now + 30 * DAY)) {
    throw new Error('Выберите услугу, мастера и дату в пределах 30 дней');
  }
  const intervals = state.bookings.filter(row => row.master === master && ['confirmed','completed'].includes(row.status) && row.id !== moving?.id);
  const duration = moving ? (moving.end - moving.start) / 60_000 : item.minutes;
  return enumerateSlots(state.team,master,date,duration,now,[...intervals,...demoBusy(date,now,master)]);
}

function handle(path: string, payload?: object): unknown {
  const { pathname:route, searchParams:params } = new URL(path, location.origin);
  const now = Date.now();
  const state = read();
  const ops = state.operations;
  const invite = new URLSearchParams(location.search).get('ref') ?? '';
  const client = inviteCodePattern.test(invite) && Object.values(state.codes).includes(invite) ? 'friend:' + invite : 'demo';
  const name = client === 'demo' ? 'Александр' : 'Гость по приглашению';
  const defaultContact = client === 'demo' ? {...emptyContact,username:'alex_neformat',city:'Москва'} : emptyContact;
  const input = payload as Record<string,unknown> | undefined;
  const wait = () => ops.wait.filter(row => row.date >= dateKey(now)).map(row => {
    const start = ['waiting','offered'].includes(row.state) && ops.services.some(item => item.id === row.service && item.active !== false) ?
      availability(state,row.master,row.service,row.date,now).find(slot => slot.status === 'free' && isOnlineSlot(slot) &&
        slot.start >= timestamp(row.date,row.from) && slot.end <= timestamp(row.date,row.until))?.start : undefined;
    return {...row,start};
  });
  const clientBookings = state.bookings.filter(row => row.customer === client);
  const visits = clientBookings.filter(row => row.status === 'completed').length;
  if (route === '/api/bootstrap') return {
    demo:true,today:dateKey(now),last:dateKey(now + 30 * DAY),masters:state.team.masters,profile:{name,balance:state.balances[client] ?? 0,visits},
    services:ops.services,offers:ops.offers.filter(item => item.active),wait:wait().filter(row => row.customer === client),
    contact:state.contacts[client] ?? defaultContact,referral:referral(state,client),botUsername:'',
    bookings:clientBookings.sort((a,b) => b.start-a.start),
  };
  if (route === '/api/referral/claim' && input) {
    if (typeof input.code !== 'string' || !inviteCodePattern.test(input.code)) throw new Error('Проверьте код приглашения');
    const inviter = Object.keys(state.codes).find(id => state.codes[id] === input.code);
    if (!inviter) throw new Error('Приглашение не найдено');
    if (inviter === client) throw new Error('Используйте приглашение от друга');
    if (state.referrals[client]?.inviter === inviter) return referral(state,client);
    if (state.referrals[client] || clientBookings.some(row => row.status !== 'cancelled')) throw new Error('Приглашение можно принять до первой записи');
    state.referrals[client] = {inviter,awarded:false};
    save(state); return referral(state,client);
  }
  if (route === '/api/profile/contact' && input) {
    state.contacts[client] = {...(state.contacts[client] ?? defaultContact),...contact(input)};
    save(state); return state.contacts[client];
  }
  if (route === '/api/crm/settings') return {...ops,access:{role:'owner'} as Access,wait:undefined,
    audit:ops.audit.map(row => ['Демо-владелец','Демо'].includes(row.actor) ? {...row,actor:ownerName} : row)};
  if (route === '/api/crm/services' && input) {
    const row = editService(ops,input,crypto.randomUUID());
    log(ops,ownerName,'Изменена услуга',row.name); save(state); return row;
  }
  if (route === '/api/crm/offers' && input) {
    const row = editOffer(ops,input,crypto.randomUUID());
    log(ops,ownerName,'Изменена акция',row.name); save(state); return row;
  }
  if (route === '/api/crm/roles' && input) {
    const id = editRole(ops,state.team,input);
    log(ops,ownerName,'Изменена роль',id); save(state); return {id};
  }
  if (route === '/api/crm/load') {
    const date = params.get('date') ?? '';
    const period = loadPeriod(params.get('from') ?? date,params.get('to') ?? date);
    const branch = params.get('branch');
    const filtered = {...state.team,masters:state.team.masters.filter(item => !branch || item.branch === branch)};
    const report = periodLoad(filtered,[...state.bookings,...demoOccupancyForPeriod(filtered,period,now)],period);
    return params.has('from') || params.has('to') ? report : report.hourly;
  }
  if (route === '/api/wait' && input) {
    const row = waitRequest(ops,state.team,{id:client,name},input,crypto.randomUUID(),now);
    log(ops,name,'Добавлена заявка ожидания',row.id); save(state); return row;
  }
  if (route === '/api/crm/wait' && !input) return wait();
  if ((route === '/api/wait/cancel' || route === '/api/crm/wait') && input) {
    const row = ops.wait.find(item => item.id === input.id && (route === '/api/crm/wait' || item.customer === client));
    if (!row || !['waiting','offered'].includes(row.state)) throw new Error('Заявка не найдена');
    row.state = 'cancelled'; log(ops,route === '/api/crm/wait' ? ownerName : name,'Отменена заявка ожидания',row.id); save(state); return row;
  }
  if (route === '/api/bookings/attendance' && input) {
    const row = clientBookings.find(item => item.id === input.id && item.start === input.start && item.start > now && item.status === 'confirmed');
    if (!row || (input.action !== 'confirmed' && input.action !== 'move_requested')) throw new Error('Эта запись уже изменилась');
    if (row.attendance === input.action) return row;
    row.attendance = input.action;
    log(ops,name,input.action === 'confirmed' ? 'Клиент подтвердил визит' : 'Клиент запросил перенос',row.id); save(state); return row;
  }
  if (route === '/api/slots' || route === '/api/crm/manual-slots') {
    const windows = availability(state,params.get('master') ?? '',params.get('service') ?? '',params.get('date') ?? '',now);
    return route === '/api/slots' ? windows.filter(isOnlineSlot) : windows;
  }
  if (route === '/api/calendar') return Array.from({length:31},(_,index) => dateKey(now + index * DAY)).filter(day =>
    !availability(state,params.get('master') ?? '',params.get('service') ?? '',day,now).some(slot => slot.status === 'free' && isOnlineSlot(slot)));
  if (route === '/api/crm/team') return state.team;
  if (route === '/api/crm/summary') {
    const balances = new Map<string,number>();
    for (const visit of state.bookings) {
      if (visit.status === 'completed') balances.set(visit.customer,(balances.get(visit.customer) ?? 0) + visit.earned);
    }
    for (const [id,balance] of Object.entries(state.balances)) balances.set(id,balance);
    return crmSummary([
      ...state.bookings.map(row => ({...row,...(state.contacts[row.customer] ?? (row.customer === 'demo' ?
        {...emptyContact,username:'alex_neformat',city:'Москва'} : emptyContact)),balance:balances.get(row.customer) ?? 0})),
      ...sampleHistory(now),
    ],params.get('branch') ?? '',now,state.team.masters);
  }
  if (route === '/api/crm/masters' && payload) {
    const master = addMaster(state.team,payload as Record<string,unknown>,crypto.randomUUID());
    log(ops,ownerName,'Добавлен мастер',master.name);
    save(state);
    return master;
  }
  if (route === '/api/crm/shift' && payload) {
    const input = payload as Record<string,unknown>;
    configureShift(state.team,input,state.bookings.filter(row => row.master === input.master && row.status === 'confirmed' && row.end > now));
    log(ops,ownerName,'Изменён график',state.team.masters.find(item => item.id === input.master)?.name ?? '');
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
    row.start = selected.start; row.end = selected.end; row.attendance = 'pending';
    log(ops,ownerName,'Перенесена запись',row.id);
    save(state);
    return row;
  }
  if ((route === '/api/bookings' || route === '/api/crm/manual') && payload) {
    const input = payload as {master:string; service:string; date:string; start:number; requestId:string; spend:boolean; name?:string;phone?:string;city?:string};
    const manual = route === '/api/crm/manual';
    const customer = manual ? 'manual-' + input.requestId : client;
    const bookingName = manual ? personName(input.name) : name;
    const previous = state.bookings.find(row => row.request_id === input.requestId && row.customer === customer);
    if (previous) {
      if (previous.master !== input.master || previous.service !== input.service || previous.start !== input.start) {
        throw new Error('Параметры записи изменились. Выберите время повторно');
      }
      return previous;
    }
    const master = state.team.masters.find(entry => entry.id === input.master);
    const service = ops.services.find(entry => entry.id === input.service && entry.active !== false);
    if (!master || !service || (!manual && !isOnlineSlot(input)) ||
        !availability(state, master.id, service.id, input.date, now).some(slot => slot.start === input.start && slot.status === 'free')) {
      throw new Error('Это время уже недоступно. Выберите другое');
    }
    const first = !manual && !clientBookings.some(row => row.status !== 'cancelled');
    const offer = quote(service,master,input.date,manual ? 0 : visits,manual ? 0 : state.balances[client] ?? 0,first,ops.offers);
    const promotion = discountOffer(ops.offers,service.id,input.date,first);
    const used = !manual && input.spend ? offer.maxBonus : 0;
    const row: Booking = {
      id:crypto.randomUUID(), customer, name:bookingName, branch:master.branch, master:master.id, service:service.id,
      start:input.start, end:input.start + service.minutes * 60_000, price:offer.price - used, used,
      list_price:offer.listPrice,discount:offer.discount,first_discount:Number(promotion?.first === true),
      offer_name:promotion && !['first','winter'].includes(promotion.id) ? promotion.name : null,service_name:service.name,attendance:'pending',
      earned:Math.floor((offer.price - used) * offer.rate), status:'confirmed', request_id:input.requestId,
    };
    if (!manual) state.balances[client] = (state.balances[client] ?? 0) - used;
    state.bookings.push(row);
    if (manual) state.contacts[customer] = {...emptyContact,...contact(input)};
    for (const wait of ops.wait) {
      if (wait.customer === customer && wait.date === input.date && wait.service === service.id &&
          ['waiting','offered'].includes(wait.state)) wait.state = 'booked';
    }
    log(ops,manual ? ownerName : name,'Создана запись',row.id);
    save(state);
    return row;
  }
  if (route === '/api/crm/bookings') return state.bookings.filter(row =>
    dateKey(row.start) === params.get('date') && (!params.get('branch') || row.branch === params.get('branch')))
    .sort((a,b) => a.start-b.start);
  const cancel = /^\/api\/bookings\/([a-f0-9-]{36})\/cancel$/.exec(route);
  if (cancel || (route === '/api/crm/status' && payload)) {
    const input = payload as {id:string; action:'completed' | 'cancelled' | 'no_show'};
    const id = cancel ? cancel[1] : input.id;
    const action = cancel ? 'cancelled' : input.action;
    const row = state.bookings.find(item => item.id === id);
    if (!row || (cancel && row.customer !== client)) throw new Error('Запись не найдена');
    if (row.status === action) return row;
    if (row.status !== 'confirmed' || (cancel && row.start <= now) ||
        (action !== 'cancelled' && row.end > now) || !['completed', 'cancelled','no_show'].includes(action)) {
      throw new Error('Статус записи сейчас нельзя изменить');
    }
    row.status = action;
    if (!row.customer.startsWith('manual-')) {
      state.balances[row.customer] = (state.balances[row.customer] ?? 0) + (action === 'completed' ? row.earned : row.used);
    }
    const reward = state.referrals[row.customer];
    if (action === 'completed' && reward && !reward.awarded) {
      reward.awarded = true;
      state.balances[row.customer] += referralReward.friend;
      state.balances[reward.inviter] = (state.balances[reward.inviter] ?? 0) + referralReward.inviter;
    }
    log(ops,cancel ? name : ownerName,action === 'cancelled' ? 'Отменена запись' : action === 'no_show' ? 'Отмечена неявка' : 'Завершён визит',row.id);
    save(state);
    return row;
  }
  throw new Error('Адрес не найден');
}

export function demoApi(path: string, payload?: object): Promise<unknown> {
  const run = async () => handle(path,payload);
  return navigator.locks?.request(storageKey,run) ?? run();
}
