import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { dateKey, DAY, quote, services, timestamp } from './catalog.js';
import { addMaster, configureShift, demoBusy, enumerateSlots, initialTeam, personName, validDay, type Team } from './schedule.js';
import type { Identity } from './telegram-auth.js';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type Booking = {
  id: string; customer: string; name: string; branch: string; master: string; service: string;
  start: number; end: number; price: number; used: number; earned: number;
  list_price: number | null; discount: number | null;
  first_discount?: number;
  status: 'confirmed' | 'completed' | 'cancelled'; request_id: string;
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
  });

  function customer(identity: Identity, chat?: string) {
    db.prepare(`INSERT INTO customers VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, chat=coalesce(excluded.chat, customers.chat)`).run(identity.id, identity.name,
        identity.id.startsWith('demo-') && !identity.id.includes(':manual:') ? 480 : 0, chat ?? null);
  }

  function profile(id: string) {
    return db.prepare(`SELECT c.name,c.balance,(SELECT count(*) FROM bookings b WHERE b.customer=c.id
      AND b.status='completed') AS visits FROM customers c WHERE c.id=?`).get(id) as { name: string; balance: number; visits: number };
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

  function createMaster(input:Record<string,unknown>,scope = '') {
    return transaction(() => {
      const value = team(scope);
      const master = addMaster(value,input,randomUUID());
      saveTeam(scope,value);
      return master;
    });
  }

  function shift(input:Record<string,unknown>,scope = '',now = Date.now()) {
    return transaction(() => {
      const value = team(scope);
      const master = typeof input.master === 'string' ? input.master : '';
      const rows = db.prepare(`SELECT start,end FROM bookings WHERE master=? AND status='confirmed' AND end>?
        AND (?='' OR customer=? OR instr(customer,? || ':manual:')=1)`).all(master,now,scope,scope,scope) as {start:number;end:number}[];
      configureShift(value,input,rows);
      saveTeam(scope,value);
      return value;
    });
  }

  function selection(masterId: unknown, serviceId: unknown, configuration:Team) {
    const master = configuration.masters.find(item => item.id === masterId);
    const service = services.find(item => item.id === serviceId);
    if (!master || !service) throw new AppError(400, 'Выберите мастера и услугу');
    return { master, service };
  }

  function validateDate(date: unknown, now: number): asserts date is string {
    if (!validDay(date) || date < dateKey(now) || date > dateKey(now + 30 * DAY)) {
      throw new AppError(400, 'Выберите дату в пределах ближайших 30 дней');
    }
  }

  function slots(masterId: unknown, serviceId: unknown, date: unknown, now = Date.now(), scope = '',
    configuration = team(scope), moving?:Booking) {
    const { master, service } = selection(masterId, serviceId, configuration);
    validateDate(date, now);
    const open = timestamp(date);
    const close = open + DAY;
    const intervals = db.prepare(`SELECT start,end FROM bookings WHERE master=? AND start<? AND end>? AND status!='cancelled'
      AND id!=? AND (?='' OR customer=? OR instr(customer,? || ':manual:')=1)
      UNION ALL SELECT start,end FROM blocked WHERE master=? AND start<? AND end>? AND ?=''`)
      .all(master.id,close,open,moving?.id ?? '',scope,scope,scope,master.id,close,open,scope) as {start: number; end: number}[];
    if (scope) intervals.push(...demoBusy(date,now,master.id));
    return enumerateSlots(configuration,master.id,date,moving ? (moving.end-moving.start)/60_000 : service.minutes,now,intervals);
  }

  function calendar(master:unknown,service:unknown,now = Date.now(),scope = '') {
    const configuration = team(scope);
    return Array.from({length:31},(_, index) => dateKey(now + index * DAY)).filter(day =>
      !slots(master,service,day,now,scope,configuration).some(slot => slot.status === 'free'));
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

  function book(identity: Identity, input: Record<string, unknown>, now = Date.now(), demo = false, scope = '', manual = false) {
    const { date, start, requestId, spend } = input;
    if (typeof start !== 'number' || !Number.isSafeInteger(start) ||
        typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(requestId) || typeof spend !== 'boolean') {
      throw new AppError(400, 'Проверьте данные записи');
    }
    return transaction(() => {
      const configuration = team(scope);
      const { master, service } = selection(input.master, input.service, configuration);
      const existing = db.prepare('SELECT * FROM bookings WHERE customer=? AND request_id=?').get(identity.id, requestId) as Booking | undefined;
      if (existing) {
        if (existing.master !== master.id || existing.service !== service.id || existing.start !== start) throw new AppError(409, 'Параметры записи изменились. Выберите время повторно');
        return existing;
      }
      validateDate(date, now);
      if (!slots(master.id, service.id, date, now, scope, configuration).some(slot => slot.start === start && slot.status === 'free')) {
        throw new AppError(409, 'Это время уже недоступно. Выберите другое');
      }
      if (manual) customer(identity);
      const { balance, visits } = profile(identity.id);
      const first = !manual && firstVisit(identity.id);
      const offer = quote(service, master, date, visits, balance,first);
      const used = spend ? offer.maxBonus : 0;
      const booking: Booking = {
        id: randomUUID(), customer: identity.id, name: identity.name, branch: master.branch, master: master.id,
        service: service.id, start, end: start + service.minutes * 60_000, price: offer.price - used,
        list_price: offer.listPrice, discount: offer.discount, first_discount:Number(first),
        used, earned: Math.floor((offer.price - used) * offer.rate), status: 'confirmed', request_id: requestId,
      };
      db.prepare('UPDATE customers SET balance=balance-? WHERE id=?').run(used, identity.id);
      db.prepare(`INSERT INTO bookings
        (id,customer,name,branch,master,service,start,end,price,used,earned,status,request_id,list_price,discount,first_discount)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        booking.id, booking.customer, booking.name, booking.branch, booking.master, booking.service,
        booking.start, booking.end, booking.price, booking.used, booking.earned, booking.status, booking.request_id,
        booking.list_price, booking.discount, Number(first));
      if (!demo && !manual) scheduleReminders(booking,now);
      return booking;
    });
  }

  function manualBooking(input:Record<string,unknown>,scope = '', now = Date.now()) {
    const name = personName(input.name);
    const requestId = input.requestId;
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(requestId)) throw new AppError(400,'Проверьте данные записи');
    return book({id:scope + ':manual:' + requestId,name},{...input,spend:false},now,Boolean(scope),scope,true);
  }

  function crmBooking(id:unknown,scope = '') {
    if (typeof id !== 'string') throw new AppError(400,'Выберите запись');
    const row = db.prepare(`SELECT * FROM bookings WHERE id=? AND (?='' OR customer=? OR instr(customer,? || ':manual:')=1)`)
      .get(id,scope,scope,scope) as Booking | undefined;
    if (!row) throw new AppError(404,'Запись не найдена');
    return row;
  }

  function moveWindows(id:unknown,date:unknown,scope = '',now = Date.now()) {
    const row = crmBooking(id,scope);
    if (row.status !== 'confirmed' || row.start <= now) throw new AppError(409,'Можно перенести только предстоящий визит');
    return slots(row.master,row.service,date,now,scope,team(scope),row);
  }

  function move(input:Record<string,unknown>,scope = '',now = Date.now()) {
    return transaction(() => {
      const row = crmBooking(input.id,scope);
      const slot = moveWindows(row.id,input.date,scope,now).find(item => item.start === input.start && item.status === 'free');
      if (!slot) throw new AppError(409,'Это время уже недоступно. Выберите другое');
      if (slot.start === row.start) return row;
      const updated = {...row,start:slot.start,end:slot.end};
      db.prepare('UPDATE bookings SET start=?,end=? WHERE id=?').run(updated.start,updated.end,row.id);
      db.prepare('DELETE FROM jobs WHERE booking=?').run(row.id);
      if (!scope && !row.customer.includes(':manual:')) scheduleReminders(updated,now,'moved');
      return updated;
    });
  }

  function change(id: string, action: unknown, owner?: string, now = Date.now()) {
    return transaction(() => {
      const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(id) as Booking | undefined;
      if (!booking || (owner && booking.customer !== owner)) throw new AppError(404, 'Запись не найдена');
      if (action !== 'cancelled' && action !== 'completed') throw new AppError(400, 'Неизвестное действие');
      if (booking.status === action) return booking;
      if (booking.status !== 'confirmed' || (owner && (action !== 'cancelled' || booking.start <= now)) ||
          (action === 'completed' && booking.end > now)) {
        throw new AppError(409, 'Статус записи сейчас нельзя изменить');
      }
      db.prepare('UPDATE bookings SET status=? WHERE id=?').run(action, id);
      db.prepare('UPDATE customers SET balance=balance+? WHERE id=?')
        .run(action === 'completed' ? booking.earned : booking.used, booking.customer);
      if (action === 'completed' && !booking.customer.startsWith('demo-') && !booking.customer.includes(':manual:')) {
        const due = booking.end + 21 * DAY;
        job(id, 'return', due, due + 7 * DAY);
      }
      return { ...booking, status: action };
    });
  }

  function upcoming(id: string) {
    return db.prepare('SELECT * FROM bookings WHERE customer=? ORDER BY start DESC').all(id) as Booking[];
  }

  return { db, customer, profile, firstVisit, slots, calendar, book, manualBooking, crmBooking, moveWindows, move, change, upcoming, team, createMaster, shift };
}
