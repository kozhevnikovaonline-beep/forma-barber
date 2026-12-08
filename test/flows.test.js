import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { openStore } from '../dist/store.js';
import { dateKey, DAY, timestamp, priceLines, quote, rub, services, masters } from '../dist/catalog.js';
import { verifyInitData } from '../dist/telegram-auth.js';

const now = timestamp('2026-12-03', '09:00');
const date = '2026-12-06';
const user = { id:'100', name:'Александр' };
const other = { id:'200', name:'Илья' };
const input = {
  master:'anton', service:'hair', date, start:timestamp(date, '11:00'),
  requestId:'b341c352-a762-4f96-b82b-77524af9afbd', spend:true,
};
function database(t) {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.customer(user, user.id);
  store.customer(other, other.id);
  return store;
}

test('booking is idempotent and blocks overlapping intervals for the same master', t => {
  const store = database(t);
  const visit = store.book(user, input, now);
  assert.equal(store.book(user, input, now).id, visit.id);
  assert.equal(store.slots('anton', 'beard', date, now).find(slot => slot.start === input.start + 1_800_000).status, 'busy');
  assert.throws(() => store.book(other, { ...input, start: input.start + 1_800_000 }, now), { status:409 });
  assert.equal(store.book(other, { ...input, master:'ilya' }, now).price, 2040);
  assert.throws(() => store.change(visit.id, 'cancelled', other.id, now), { status:404 });
  assert.throws(() => store.change(visit.id, 'completed', undefined, now), { status:409 });
  assert.equal(store.change(visit.id, 'cancelled', user.id, now).status, 'cancelled');
  assert.equal(store.slots('anton', 'hair', date, now).find(slot => slot.start === input.start).status, 'free');
});

test('booking spends points once, cancellation refunds them, completion credits once and schedules repeat', t => {
  const store = database(t);
  store.db.prepare('UPDATE customers SET balance=1000 WHERE id=?').run(user.id);
  const visit = store.book(user, input, now);
  assert.equal(visit.used, 816);
  assert.equal(store.profile(user.id).balance, 184);
  store.change(visit.id, 'cancelled', user.id, now);
  store.change(visit.id, 'cancelled', user.id, now);
  assert.equal(store.profile(user.id).balance, 1000);
  const next = store.book(user, {...input, requestId:'a543c352-a762-4f96-b82b-77524af9afbd', spend:false}, now);
  store.change(next.id, 'completed', undefined, next.end);
  store.change(next.id, 'completed', undefined, next.end);
  assert.deepEqual({...store.profile(user.id)}, {name:user.name, balance:1136, visits:1});
  const jobs = store.db.prepare('SELECT kind,due FROM jobs WHERE booking=? ORDER BY due').all(next.id);
  assert.deepEqual(jobs.map(job => [job.kind, job.due]), [
    ['confirmation', now], ['day', next.start - DAY], ['hour',next.start - 7_200_000], ['return',next.end + 21 * DAY],
  ]);
});

test('Moscow calendar validates dates and excludes elapsed slots', t => {
  const store = database(t);
  for (const invalid of ['2026-02-30', '2026-12-02', dateKey(now + 31 * DAY), '']) {
    assert.throws(() => store.slots('anton', 'hair', invalid, now), {status:400});
  }
  const midday = timestamp('2026-12-03', '12:00');
  const slots = store.slots('anton', 'combo', '2026-12-03', midday);
  assert.equal(slots[0].status, 'past');
  assert.equal(slots.at(-1).start, timestamp('2026-12-03', '19:30'));
});

test('referrals reward both clients once after the first completed visit', t => {
  const store = database(t);
  const invite = store.referral(user.id,'');
  assert.throws(() => store.claimReferral(user.id,invite.code,''),{status:409});
  assert.throws(() => store.claimReferral(other.id,invite.code,'separate-demo'),{status:404});
  assert.equal(store.claimReferral(other.id,invite.code,'').joined,'pending');
  const cancelled = store.book(other,{...input,spend:false},now);
  store.change(cancelled.id,'cancelled',other.id,now);
  assert.equal(store.profile(user.id).balance,0);
  const visit = store.book(other,{...input,requestId:randomUUID(),spend:false},now);
  store.change(visit.id,'completed',undefined,visit.end);
  store.change(visit.id,'completed',undefined,visit.end);
  assert.equal(store.referral(user.id,'').rewarded,1);
  assert.equal(store.claimReferral(other.id,invite.code,'').joined,'awarded');
  assert.equal(store.profile(user.id).balance,1000);
  assert.equal(store.profile(other.id).balance,500 + visit.earned);
});

test('holiday offers and loyalty tiers are priced server-side', () => {
  const combo = services.find(item => item.id === 'combo');
  const lead = masters.find(item => item.tier === 1);
  assert.deepEqual(quote(combo, lead, '2026-12-15', 5, 5000), {listPrice:4600, price:4140, discount:460, rate:.12, maxBonus:1242});
  assert.equal(quote(combo, lead, '2027-01-11', 5, 0).rate, .1);
  assert.equal(quote(combo, lead, '2027-01-11', 2, 0).rate, .07);
});

test('a booking preserves the list price, holiday discount and bonus deduction', t => {
  const store = database(t);
  store.db.prepare('UPDATE customers SET balance=480 WHERE id=?').run(user.id);
  const first = store.book(user,{...input,spend:false},now);
  assert.equal(first.first_discount,1);
  assert.equal(first.discount,480);
  const holiday = '2026-12-15';
  store.book(user, {...input, service:'combo', date:holiday, start:timestamp(holiday, '11:00'),requestId:randomUUID()}, now);
  const [visit] = store.upcoming(user.id);
  assert.equal(visit.price, 3660);
  assert.deepEqual(priceLines(visit), [
    {label:'Полная стоимость', amount:rub(4600), kind:'base'},
    {label:'Праздничная скидка', amount:'−' + rub(460), kind:'discount'},
    {label:'Списанные бонусы', amount:'−' + rub(480), kind:'bonus'},
  ]);
  assert.deepEqual(priceLines({...visit, list_price:null, discount:null}), [
    {label:'Стоимость до списания бонусов', amount:rub(4140), kind:'base'},
    {label:'Списанные бонусы', amount:'−' + rub(480), kind:'bonus'},
  ]);
});

test('Telegram identity requires a valid recent signature', () => {
  const token = 'test-only-bot-token';
  const params = new URLSearchParams({auth_date:String(now / 1000), user:JSON.stringify({id:123, first_name:'Александр'})});
  const entries = [...params].sort(([a],[b]) => a.localeCompare(b));
  const secret = createHmac('sha256','WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256',secret).update(entries.map(([k,v]) => k + '=' + v).join('\n')).digest('hex'));
  assert.deepEqual(verifyInitData(params.toString(), token, now), {id:'123',name:'Александр'});
  assert.equal(verifyInitData(params.toString(), token, now + DAY), null);
  assert.equal(verifyInitData(params.toString(), 'wrong', now), null);
  assert.equal(verifyInitData(params.toString() + '&user=duplicate', token, now), null);
});
