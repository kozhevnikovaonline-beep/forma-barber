import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { dateKey, DAY, discountOffer, inviteCodePattern, quote, referralReward, timestamp, type Referral } from './catalog.js';
import { addMaster, configureShift, demoBusy, enumerateSlots, initialTeam, isOnlineSlot, personName, validDay, type Team } from './schedule.js';
import type { Identity } from './telegram-auth.js';
import {contact,initialOperations,log,waitRequest,type Attendance,type Contact,type Operations,type Wait} from './operations.js';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type Booking = {
  id: string; customer: string; name: string; branch: string; master: string; service: string;
  start: number; end: number; price: number; used: number; earned: number;
  list_price: number | null; discount: number | null;
  first_discount?: number;
  attendance?:Attendance; service_name?:string | null; offer_name?:string | null;
  status: 'confirmed' | 'completed' | 'cancelled' | 'no_show'; request_id: string;
};

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS customers(id TEXT PRIMARY KEY, name TEXT NOT NULL, balance INTEGER NOT NULL, chat TEXT);
    CREATE TABLE IF NOT EXISTS bookings(
      id TEXT PRIMARY KEY, customer TEXT NOT NULL REFERENCES customers(id), name TEXT NOT NULL,
      branch TEXT NOT NULL, master TEXT NOT NULL, service TEXT NOT NULL, start INTEGER NOT NULL,
      end INTEGER NOT NULL, price INTEGER NOT NULL, used INTEGER NOT NULL, earned INTEGER NOT NULL,
      status TEXT NOT NULL, request_id TEXT NOT NULL, list_price INTEGER, discount INTEGER, first_discount INTEGER NOT NULL DEFAULT 0,
      UNIQUE(customer, request_id)
    );
    CREATE INDEX IF NOT EXISTS booking_slot ON bookings(master, start, end);
    CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY, booking TEXT NOT NULL REFERENCES bookings(id), kind TEXT NOT NULL,
      due INTEGER NOT NULL, expires INTEGER NOT NULL, next INTEGER NOT NULL, sent INTEGER, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS blocked(id TEXT PRIMARY KEY, master TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS schedules(scope TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operations(scope TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invite_codes(customer TEXT PRIMARY KEY REFERENCES customers(id), code TEXT NOT NULL UNIQUE, scope TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS referrals(friend TEXT PRIMARY KEY REFERENCES customers(id), inviter TEXT NOT NULL REFERENCES customers(id),
      awarded INTEGER NOT NULL DEFAULT 0, CHECK(friend<>inviter));
    CREATE INDEX IF NOT EXISTS referrals_inviter ON referrals(inviter);
  `);

  function transaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (err) { db.exec('ROLLBACK'); throw err; }
  }

  transaction(() => {
    const columns = db.prepare('PRAGMA table_info(bookings)').all();
    if (!columns.some(column => column.name === 'list_price')) db.exec('ALTER TABLE bookings ADD COLUMN list_price INTEGER');
    if (!columns.some(column => column.name === 'discount')) db.exec('ALTER TABLE bookings ADD COLUMN discount INTEGER');
    if (!columns.some(column => column.name === 'first_discount')) db.exec('ALTER TABLE bookings ADD COLUMN first_discount INTEGER NOT NULL DEFAULT 0');
    if (!columns.some(column => column.name === 'attendance')) db.exec("ALTER TABLE bookings ADD COLUMN attendance TEXT NOT NULL DEFAULT 'pending'");
    if (!columns.some(column => column.name === 'service_name')) db.exec('ALTER TABLE bookings ADD COLUMN service_name TEXT');
    if (!columns.some(column => column.name === 'offer_name')) db.exec('ALTER TABLE bookings ADD COLUMN offer_name TEXT');
    const people = db.prepare('PRAGMA table_info(customers)').all();
    for (const column of ['username','phone','city']) {
      if (!people.some(item => item.name === column)) db.exec("ALTER TABLE customers ADD COLUMN " + column + " TEXT NOT NULL DEFAULT ''");
    }
  });

  function customer(identity: Identity, chat?: string) {
    db.prepare(`INSERT INTO customers(id,name,balance,chat,username) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, chat=coalesce(excluded.chat, customers.chat), username=excluded.username`).run(identity.id, identity.name,
        identity.id.startsWith('demo-') && !identity.id.includes(':manual:') ? 480 : 0, chat ?? null,identity.username ?? '');
  }

  function profile(id: string) {
    return db.prepare(`SELECT c.name,c.balance,(SELECT count(*) FROM bookings b WHERE b.customer=c.id
      AND b.status='completed') AS visits FROM customers c WHERE c.id=?`).get(id) as { name: string; balance: number; visits: number };
  }

  function referral(id:string,scope:string):Referral {
    const existing = db.prepare('SELECT code FROM invite_codes WHERE customer=?').get(id);
    if (!existing) db.prepare('INSERT INTO invite_codes VALUES (?,?,?) ON CONFLICT(customer) DO NOTHING')
      .run(id,randomUUID().replaceAll('-',''),scope);
    const code = db.prepare('SELECT code FROM invite_codes WHERE customer=?').get(id)!.code as string;
    const totals = db.prepare('SELECT count(*) AS invited,coalesce(sum(awarded),0) AS rewarded FROM referrals WHERE inviter=?')
      .get(id) as Pick<Referral,'invited'|'rewarded'>;
    const joined = db.prepare('SELECT awarded FROM referrals WHERE friend=?').get(id);
    return {code,...totals,joined:joined ? (joined.awarded ? 'awarded' : 'pending') : null};
  }

  function claimReferral(id:string,code:unknown,scope:string):Referral {
    if (typeof code !== 'string' || !inviteCodePattern.test(code)) throw new AppError(400,'Проверьте код приглашения');
    return transaction(() => {
      const owner = db.prepare('SELECT customer FROM invite_codes WHERE code=? AND scope=?').get(code,scope);
      if (!owner) throw new AppError(404,'Приглашение не найдено');
      const inviter = String(owner.customer);
      if (inviter === id) throw new AppError(409,'Используйте приглашение от друга');
      const previous = db.prepare('SELECT inviter FROM referrals WHERE friend=?').get(id);
      if (previous?.inviter === inviter) return referral(id,scope);
      if (previous || db.prepare("SELECT 1 FROM bookings WHERE customer=? AND status IN ('confirmed','completed','no_show') LIMIT 1").get(id)) {
        throw new AppError(409,'Приглашение можно принять до первой записи');
      }
      db.prepare('INSERT INTO referrals(friend,inviter) VALUES (?,?)').run(id,inviter);
      return referral(id,scope);
    });
  }

  function customerContact(id:string) {
    return db.prepare('SELECT username,phone,city FROM customers WHERE id=?').get(id) as Contact;
  }

  function updateContact(id:string,input:Record<string,unknown>) {
    const fields = contact(input);
    db.prepare('UPDATE customers SET phone=?,city=? WHERE id=?').run(fields.phone,fields.city,id);
    return customerContact(id);
  }

  function operations(scope = ''):Operations {
    const saved = db.prepare('SELECT content FROM operations WHERE scope=?').get(scope);
    return saved ? {...initialOperations(),...JSON.parse(String(saved.content))} as Operations : initialOperations();
  }

  function saveOperations(scope:string, state:Operations) {
    db.prepare('INSERT INTO operations VALUES (?,?) ON CONFLICT(scope) DO UPDATE SET content=excluded.content').run(scope,JSON.stringify(state));
  }

  function editOperations<T>(scope:string,edit:(state:Operations) => T) {
    return transaction(() => {
      const state = operations(scope);
      const value = edit(state);
      saveOperations(scope,state);
      return value;
    });
  }

  function audit(scope:string,actor:string,action:string,detail:string) {
    const state = operations(scope);
    log(state,actor,action,detail);
    saveOperations(scope,state);
  }

  function firstVisit(id:string) {
    return !db.prepare("SELECT 1 FROM bookings WHERE customer=? AND status!='cancelled' LIMIT 1").get(id);
  }

  function team(scope = ''): Team {
    const saved = db.prepare('SELECT content FROM schedules WHERE scope=?').get(scope);
    return saved ? JSON.parse(String(saved.content)) as Team : initialTeam(Boolean(scope));
  }

  function saveTeam(scope:string, value:Team) {
    db.prepare('INSERT INTO schedules VALUES (?,?) ON CONFLICT(scope) DO UPDATE SET content=excluded.content')
      .run(scope,JSON.stringify(value));
  }

  function createMaster(input:Record<string,unknown>,scope = '',actor = '') {
    return transaction(() => {
      const value = team(scope);
      const master = addMaster(value,input,randomUUID());
      saveTeam(scope,value);
      if (actor) audit(scope,actor,'Добавлен мастер',master.name);
      return master;
    });
  }

  function shift(input:Record<string,unknown>,scope = '',now = Date.now(),actor = '') {
    return transaction(() => {
      const value = team(scope);
      const master = typeof input.master === 'string' ? input.master : '';
      const rows = db.prepare(`SELECT start,end FROM bookings WHERE master=? AND status='confirmed' AND end>?
        AND (?='' OR customer=? OR instr(customer,? || ':')=1)`).all(master,now,scope,scope,scope) as {start:number;end:number}[];
      configureShift(value,input,rows);
      saveTeam(scope,value);
      if (actor) audit(scope,actor,'Изменён график',value.masters.find(item => item.id === master)?.name ?? master);
      return value;
    });
  }

  function selection(masterId: unknown, serviceId: unknown, configuration:Team,state:Operations,moving = false) {
    const master = configuration.masters.find(item => item.id === masterId);
    const service = state.services.find(item => item.id === serviceId && (moving || item.active !== false));
    if (!master || !service) throw new AppError(400, 'Выберите мастера и услугу');
    return { master, service };
  }

  function validateDate(date: unknown, now: number): asserts date is string {
    if (!validDay(date) || date < dateKey(now) || date > dateKey(now + 30 * DAY)) {
      throw new AppError(400, 'Выберите дату в пределах ближайших 30 дней');
    }
  }

  function slots(masterId: unknown, serviceId: unknown, date: unknown, now = Date.now(), scope = '',
    configuration = team(scope), moving?:Booking,state = operations(scope)) {
    const { master, service } = selection(masterId,serviceId,configuration,state,Boolean(moving));
    validateDate(date, now);
    const open = timestamp(date);
    const close = open + DAY;
    const intervals = db.prepare(`SELECT start,end FROM bookings WHERE master=? AND start<? AND end>? AND status IN ('confirmed','completed')
      AND id!=? AND (?='' OR customer=? OR instr(customer,? || ':')=1)
      UNION ALL SELECT start,end FROM blocked WHERE master=? AND start<? AND end>? AND ?=''`)
      .all(master.id,close,open,moving?.id ?? '',scope,scope,scope,master.id,close,open,scope) as {start: number; end: number}[];
    if (scope) intervals.push(...demoBusy(date,now,master.id));
    return enumerateSlots(configuration,master.id,date,moving ? (moving.end-moving.start)/60_000 : service.minutes,now,intervals);
  }

  function calendar(master:unknown,service:unknown,now = Date.now(),scope = '') {
    const configuration = team(scope);
    const state = operations(scope);
    return Array.from({length:31},(_, index) => dateKey(now + index * DAY)).filter(day =>
      !slots(master,service,day,now,scope,configuration,undefined,state).some(slot => slot.status === 'free' && isOnlineSlot(slot)));
  }

  function job(booking: string, kind: string, due: number, expires: number) {
    db.prepare('INSERT OR IGNORE INTO jobs(id,booking,kind,due,expires,next) VALUES(?,?,?,?,?,?)')
      .run(booking + ':' + kind + ':' + due, booking, kind, due, expires, due);
  }

  function scheduleReminders(booking:Booking,now:number, immediate = 'confirmation') {
    const {id,start} = booking;
    job(id,immediate,now,start);
    if (start - DAY > now) job(id,'day',start - DAY,start - 2 * 3_600_000);
    if (start - 2 * 3_600_000 > now) job(id,'hour',start - 2 * 3_600_000,start);
  }

  function book(identity: Identity, input: Record<string, unknown>, now = Date.now(), demo = false, scope = '', manual = false,actor = '') {
    const { date, start, requestId, spend } = input;
    if (typeof start !== 'number' || !Number.isSafeInteger(start) ||
        typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(requestId) || typeof spend !== 'boolean') {
      throw new AppError(400, 'Проверьте данные записи');
    }
    return transaction(() => {
      const configuration = team(scope);
      const state = operations(scope);
      const existing = db.prepare('SELECT * FROM bookings WHERE customer=? AND request_id=?').get(identity.id, requestId) as Booking | undefined;
      if (existing) {
        if (existing.master !== input.master || existing.service !== input.service || existing.start !== start) throw new AppError(409, 'Параметры записи изменились. Выберите время повторно');
        return existing;
      }
      const { master, service } = selection(input.master,input.service,configuration,state);
      validateDate(date, now);
      if ((!manual && !isOnlineSlot({start})) ||
          !slots(master.id, service.id, date, now, scope, configuration,undefined,state).some(slot => slot.start === start && slot.status === 'free')) {
        throw new AppError(409, 'Это время уже недоступно. Выберите другое');
      }
      if (manual) { customer(identity); updateContact(identity.id,input); }
      const { balance, visits } = profile(identity.id);
      const first = !manual && firstVisit(identity.id);
      const offer = quote(service, master, date, visits, balance,first,state.offers);
      const promotion = discountOffer(state.offers,service.id,date,first);
      const used = spend ? offer.maxBonus : 0;
      const booking: Booking = {
        id: randomUUID(), customer: identity.id, name: identity.name, branch: master.branch, master: master.id,
        service: service.id, start, end: start + service.minutes * 60_000, price: offer.price - used,
        list_price: offer.listPrice, discount: offer.discount, first_discount:Number(promotion?.first === true),
        service_name:service.name,offer_name:promotion && !['first','winter'].includes(promotion.id) ? promotion.name : null,attendance:'pending',
        used, earned: Math.floor((offer.price - used) * offer.rate), status: 'confirmed', request_id: requestId,
      };
      db.prepare('UPDATE customers SET balance=balance-? WHERE id=?').run(used, identity.id);
      db.prepare(`INSERT INTO bookings
        (id,customer,name,branch,master,service,start,end,price,used,earned,status,request_id,list_price,discount,first_discount,service_name,offer_name)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        booking.id, booking.customer, booking.name, booking.branch, booking.master, booking.service,
        booking.start, booking.end, booking.price, booking.used, booking.earned, booking.status, booking.request_id,
        booking.list_price, booking.discount, booking.first_discount ?? 0,booking.service_name ?? null,booking.offer_name ?? null);
      if (!demo && !manual) scheduleReminders(booking,now);
      for (const row of state.wait) {
        if (row.customer === identity.id && row.date === date && row.service === service.id &&
            ['waiting','offered'].includes(row.state)) row.state = 'booked';
      }
      log(state,actor || identity.name,'Создана запись',booking.id,now);
      saveOperations(scope,state);
      return booking;
    });
  }

  function manualBooking(input:Record<string,unknown>,scope = '', now = Date.now(),actor = '') {
    const name = personName(input.name);
    const requestId = input.requestId;
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(requestId)) throw new AppError(400,'Проверьте данные записи');
    return book({id:scope + ':manual:' + requestId,name},{...input,spend:false},now,Boolean(scope),scope,true,actor);
  }

  function crmBooking(id:unknown,scope = '') {
    if (typeof id !== 'string') throw new AppError(400,'Выберите запись');
    const row = db.prepare(`SELECT * FROM bookings WHERE id=? AND (?='' OR customer=? OR instr(customer,? || ':')=1)`)
      .get(id,scope,scope,scope) as Booking | undefined;
    if (!row) throw new AppError(404,'Запись не найдена');
    return row;
  }

  function moveWindows(id:unknown,date:unknown,scope = '',now = Date.now()) {
    const row = crmBooking(id,scope);
    if (row.status !== 'confirmed' || row.start <= now) throw new AppError(409,'Можно перенести только предстоящий визит');
    return slots(row.master,row.service,date,now,scope,team(scope),row);
  }

  function move(input:Record<string,unknown>,scope = '',now = Date.now(),actor = '') {
    return transaction(() => {
      const row = crmBooking(input.id,scope);
      const slot = moveWindows(row.id,input.date,scope,now).find(item => item.start === input.start && item.status === 'free');
      if (!slot) throw new AppError(409,'Это время уже недоступно. Выберите другое');
      if (slot.start === row.start) return row;
      const updated = {...row,start:slot.start,end:slot.end,attendance:'pending' as const};
      db.prepare("UPDATE bookings SET start=?,end=?,attendance='pending' WHERE id=?").run(updated.start,updated.end,row.id);
      db.prepare('DELETE FROM jobs WHERE booking=?').run(row.id);
      if (!scope && !row.customer.includes(':manual:')) scheduleReminders(updated,now,'moved');
      if (actor) audit(scope,actor,'Перенесена запись',row.id);
      return updated;
    });
  }

  function change(id: string, action: unknown, owner?: string, now = Date.now(),scope = '',actor = '') {
    return transaction(() => {
      const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(id) as Booking | undefined;
      if (!booking || (owner && booking.customer !== owner)) throw new AppError(404, 'Запись не найдена');
      if (action !== 'cancelled' && action !== 'completed' && action !== 'no_show') throw new AppError(400, 'Неизвестное действие');
      if (booking.status === action) return booking;
      if (booking.status !== 'confirmed' || (owner && (action !== 'cancelled' || booking.start <= now)) ||
          (action !== 'cancelled' && booking.end > now)) {
        throw new AppError(409, 'Статус записи сейчас нельзя изменить');
      }
      db.prepare('UPDATE bookings SET status=? WHERE id=?').run(action, id);
      db.prepare('UPDATE customers SET balance=balance+? WHERE id=?')
        .run(action === 'completed' ? booking.earned : booking.used, booking.customer);
      if (action === 'completed') {
        const reward = db.prepare('UPDATE referrals SET awarded=1 WHERE friend=? AND awarded=0 RETURNING inviter').get(booking.customer);
        if (reward) {
          const credit = db.prepare('UPDATE customers SET balance=balance+? WHERE id=?');
          credit.run(referralReward.inviter,String(reward.inviter));
          credit.run(referralReward.friend,booking.customer);
        }
      }
      if (action === 'completed' && !booking.customer.startsWith('demo-') && !booking.customer.includes(':manual:')) {
        const due = booking.end + 21 * DAY;
        job(id, 'return', due, due + 7 * DAY);
      }
      if (actor) audit(scope,actor,action === 'cancelled' ? 'Отменена запись' : action === 'no_show' ? 'Отмечена неявка' : 'Завершён визит',id);
      return { ...booking, status: action };
    });
  }

  function attendance(id:string,customerId:string,start:number,value:Attendance,now=Date.now(),scope='') {
    return transaction(() => {
      const row = db.prepare("SELECT * FROM bookings WHERE id=? AND customer=? AND start=? AND start>? AND status='confirmed'")
        .get(id,customerId,start,now) as Booking | undefined;
      if (!row) throw new AppError(409,'Эта запись уже изменилась. Откройте «Мои записи».');
      if (row.attendance === value) return row;
      db.prepare('UPDATE bookings SET attendance=? WHERE id=?').run(value,id);
      audit(scope,row.name, value === 'confirmed' ? 'Клиент подтвердил визит' : 'Клиент запросил перенос',id);
      return {...row,attendance:value};
    });
  }

  function availableWait(scope:string,state:Operations,row:Wait,now:number) {
    if (row.date < dateKey(now) || !state.services.some(item => item.id === row.service && item.active !== false)) return undefined;
    return slots(row.master,row.service,row.date,now,scope,team(scope),undefined,state).find(item =>
      item.status === 'free' && isOnlineSlot(item) && item.start >= timestamp(row.date,row.from) && item.end <= timestamp(row.date,row.until));
  }

  function joinWait(identity:Identity,input:Record<string,unknown>,scope:string,now=Date.now()) {
    return editOperations(scope,state => {
      state.wait = state.wait.filter(row => row.date >= dateKey(now - 30 * DAY));
      const row = waitRequest(state,team(scope),identity,input,randomUUID(),now);
      log(state,identity.name,'Добавлена заявка ожидания',row.id,now);
      return row;
    });
  }

  function currentWait(scope:string,now=Date.now(),customerId?:string) {
    const state = operations(scope);
    return state.wait.filter(row => row.date >= dateKey(now) && (!customerId || row.customer === customerId)).map(row => {
      const slot = ['waiting','offered'].includes(row.state) ? availableWait(scope,state,row,now) : undefined;
      return {...row,start:slot?.start};
    });
  }

  function upcoming(id: string) {
    return db.prepare('SELECT * FROM bookings WHERE customer=? ORDER BY start DESC').all(id) as Booking[];
  }

  return { db, customer, profile,referral,claimReferral,customerContact,updateContact,firstVisit, slots, calendar, book, manualBooking, crmBooking, moveWindows, move,
    change,upcoming,team,createMaster,shift,operations,editOperations,attendance,joinWait,currentWait };
}
