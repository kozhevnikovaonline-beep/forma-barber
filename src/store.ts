import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { branches, dateKey, DAY, masters, quote, services, timestamp } from './catalog.js';
import type { Identity } from './telegram-auth.js';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type Booking = {
  id: string; customer: string; name: string; branch: string; master: string; service: string;
  start: number; end: number; price: number; used: number; earned: number;
  list_price: number | null; discount: number | null;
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
      status TEXT NOT NULL, request_id TEXT NOT NULL, list_price INTEGER, discount INTEGER,
      UNIQUE(customer, request_id)
    );
    CREATE INDEX IF NOT EXISTS booking_slot ON bookings(master, start, end);
    CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY, booking TEXT NOT NULL REFERENCES bookings(id), kind TEXT NOT NULL,
      due INTEGER NOT NULL, expires INTEGER NOT NULL, next INTEGER NOT NULL, sent INTEGER, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS blocked(id TEXT PRIMARY KEY, master TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL);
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
  });

  function customer(identity: Identity, chat?: string) {
    db.prepare(`INSERT INTO customers VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, chat=coalesce(excluded.chat, customers.chat)`).run(identity.id, identity.name, identity.id.startsWith('demo-') ? 480 : 0, chat ?? null);
  }

  function profile(id: string) {
    return db.prepare(`SELECT c.name,c.balance,(SELECT count(*) FROM bookings b WHERE b.customer=c.id
      AND b.status='completed') AS visits FROM customers c WHERE c.id=?`).get(id) as { name: string; balance: number; visits: number };
  }

  function selection(masterId: unknown, serviceId: unknown) {
    const master = masters.find(item => item.id === masterId);
    const service = services.find(item => item.id === serviceId);
    if (!master || !service) throw new AppError(400, 'Выберите мастера и услугу');
    return { master, service };
  }

  function validateDate(date: unknown, now: number): asserts date is string {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(timestamp(date)) || dateKey(timestamp(date)) !== date ||
        date < dateKey(now) || date > dateKey(now + 30 * DAY)) {
      throw new AppError(400, 'Выберите дату в пределах ближайших 30 дней');
    }
  }

  function slots(masterId: unknown, serviceId: unknown, date: unknown, now = Date.now()) {
    const { master, service } = selection(masterId, serviceId);
    validateDate(date, now);
    const open = timestamp(date, '10:00');
    const close = timestamp(date, '21:00');
    const intervals = db.prepare(`SELECT start,end FROM bookings WHERE master=? AND start<? AND end>? AND status!='cancelled'
      UNION ALL SELECT start,end FROM blocked WHERE master=? AND start<? AND end>?`)
      .all(master.id, close, open, master.id, close, open) as {start: number; end: number}[];
    const result = [];
    for (let start = open; start + service.minutes * 60_000 <= close; start += 30 * 60_000) {
      const end = start + service.minutes * 60_000;
      const status = start <= now ? 'past' : intervals.some(item => item.start < end && item.end > start) ? 'busy' : 'free';
      result.push({ start, status });
    }
    return result;
  }

  function job(booking: string, kind: string, due: number, expires: number) {
    db.prepare('INSERT OR IGNORE INTO jobs(id,booking,kind,due,expires,next) VALUES(?,?,?,?,?,?)')
      .run(booking + ':' + kind, booking, kind, due, expires, due);
  }

  function book(identity: Identity, input: Record<string, unknown>, now = Date.now(), demo = false) {
    const { master, service } = selection(input.master, input.service);
    const { date, start, requestId, spend } = input;
    if (typeof start !== 'number' || !Number.isSafeInteger(start) ||
        typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(requestId) || typeof spend !== 'boolean') {
      throw new AppError(400, 'Проверьте данные записи');
    }
    return transaction(() => {
      const existing = db.prepare('SELECT * FROM bookings WHERE customer=? AND request_id=?').get(identity.id, requestId) as Booking | undefined;
      if (existing) {
        if (existing.master !== master.id || existing.service !== service.id || existing.start !== start) throw new AppError(409, 'Параметры записи изменились. Выберите время повторно');
        return existing;
      }
      validateDate(date, now);
      if (!slots(master.id, service.id, date, now).some(slot => slot.start === start && slot.status === 'free')) {
        throw new AppError(409, 'Это время уже недоступно. Выберите другое');
      }
      const { balance, visits } = profile(identity.id);
      const offer = quote(service, master, date, visits, balance);
      const used = spend ? offer.maxBonus : 0;
      const booking: Booking = {
        id: randomUUID(), customer: identity.id, name: identity.name, branch: master.branch, master: master.id,
        service: service.id, start, end: start + service.minutes * 60_000, price: offer.price - used,
        list_price: offer.listPrice, discount: offer.discount,
        used, earned: Math.floor((offer.price - used) * offer.rate), status: 'confirmed', request_id: requestId,
      };
      db.prepare('UPDATE customers SET balance=balance-? WHERE id=?').run(used, identity.id);
      db.prepare(`INSERT INTO bookings
        (id,customer,name,branch,master,service,start,end,price,used,earned,status,request_id,list_price,discount)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        booking.id, booking.customer, booking.name, booking.branch, booking.master, booking.service,
        booking.start, booking.end, booking.price, booking.used, booking.earned, booking.status, booking.request_id,
        booking.list_price, booking.discount);
      if (!demo) {
        job(booking.id, 'confirmation', now, start);
        if (start - DAY > now) job(booking.id, 'day', start - DAY, start - 2 * 3_600_000);
        if (start - 2 * 3_600_000 > now) job(booking.id, 'hour', start - 2 * 3_600_000, start);
      }
      return booking;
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
      if (action === 'completed' && !booking.customer.startsWith('demo-') && booking.service !== 'beard') {
        const due = booking.end + 21 * DAY;
        job(id, 'return', due, due + 7 * DAY);
      }
      return { ...booking, status: action };
    });
  }

  function upcoming(id: string) {
    return db.prepare('SELECT * FROM bookings WHERE customer=? ORDER BY start DESC').all(id) as Booking[];
  }

  function seed(now = Date.now()) {
    const day = dateKey(now + DAY);
    const insert = db.prepare('INSERT OR IGNORE INTO blocked VALUES(?,?,?,?)');
    for (const master of masters) for (const time of ['11:30', '14:00', '17:30']) {
      const start = timestamp(day, time);
      insert.run(master.id + day + time, master.id, start, start + 30 * 60_000);
    }
  }

  return { db, customer, profile, slots, book, change, upcoming, seed, branches };
}
