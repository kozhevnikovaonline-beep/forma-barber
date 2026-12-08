import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {dateKey,DAY,timestamp} from '../dist/catalog.js';
import {demoBusy,initialTeam} from '../dist/schedule.js';
import {openStore} from '../dist/store.js';
import {demoApi} from '../dist/browser-demo.js';

const shift = {open:'10:00',close:'13:00',breakStart:'11:00',breakEnd:'11:30'};
const form = (master, date, extra) => ({master,date,kind:'date',...extra});

test('SQLite CRM and booking share shifts, breaks, visit durations and manual reservations', t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const date = '2026-12-08';
  const now = timestamp('2026-12-07','09:00');
  const scope = 'demo-test';
  const {id:master} = store.createMaster({name:'Артём Новиков',branch:'center',tier:0},scope);
  assert.ok(!store.team().masters.some(item => item.id === master));
  assert.deepEqual(store.slots(master,'hair',date,now,scope),[]);
  store.shift(form(master,date,{shift}),scope,now);
  const slots = (service) => store.slots(master,service,date,now,scope);
  assert.equal(slots('hair').find(item => item.start === timestamp(date,'10:30')).status,'busy');
  assert.equal(slots('beard').find(item => item.start === timestamp(date,'10:30')).status,'busy');
  assert.equal(slots('machine').find(item => item.start === timestamp(date,'10:30')).status,'free');
  assert.equal(slots('combo').find(item => item.start === timestamp(date,'11:30')).status,'free');
  assert.equal(slots('combo').some(item => item.start === timestamp(date,'11:45')),false);
  const manual = store.manualBooking({name:'Роман Чернов',master,date,service:'beard',start:timestamp(date,'10:00'),requestId:randomUUID()},scope,now);
  assert.equal(manual.end-manual.start,45*60_000);
  assert.equal(slots('hair').find(item => item.start === manual.start).status,'busy');
  assert.throws(() => store.shift(form(master,date,{shift:null}),scope,now),{status:409});
  assert.throws(() => store.crmBooking(manual.id,'demo-other'),{status:404});
  const moved = store.move({id:manual.id,date,start:timestamp(date,'11:30')},scope,now);
  assert.equal(moved.start,timestamp(date,'11:30'));
  assert.equal(slots('hair').find(item => item.start === manual.start).status,'free');
  assert.equal(slots('hair').find(item => item.start === moved.start).status,'busy');
  store.change(manual.id,'cancelled',undefined,now);
  store.shift(form(master,date,{shift:null}),scope,now);
  assert.ok(store.calendar(master,'hair',now,scope).includes(date));
});

test('online booking, manual booking and moves use the same half-hour starts', t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const date = '2026-12-08';
  const now = timestamp('2026-12-07','09:00');
  const user = {id:'100',name:'Александр'};
  store.customer(user);
  const master = 'anton';
  const start = timestamp(date,'10:15');
  store.shift(form(master,date,{shift:{open:'10:15',close:'11:15',breakStart:'',breakEnd:''}}),'',now);
  const visit = {master,date,service:'hair',start,spend:false,requestId:randomUUID()};
  assert.ok(store.calendar(master,'hair',now).includes(date));
  assert.throws(() => store.book(user,visit,now),{status:409});
  assert.throws(() => store.manualBooking({...visit,name:'Глеб Макаров'},'',now),{status:409});
  const booking = store.manualBooking({...visit,service:'beard',start:timestamp(date,'10:30'),name:'Глеб Макаров'},'',now);
  assert.equal(booking.end,timestamp(date,'11:15'));
  assert.throws(() => store.move({id:booking.id,date,start},'',now),{status:409});
  assert.deepEqual(store.moveWindows(booking.id,date,'',now).map(row => row.start),[booking.start]);
});

test('cycle 2/2 and an override drive the same customer calendar', t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const now = timestamp('2026-12-07','09:00');
  const anchor = dateKey(now + DAY);
  const offDay = dateKey(now + 3 * DAY);
  store.shift({kind:'cycle',master:'anton',anchor,shift},'',now);
  assert.ok(store.slots('anton','hair',anchor,now).some(slot => slot.status === 'free'));
  assert.deepEqual(store.slots('anton','hair',offDay,now),[]);
  store.shift(form('anton',offDay,{shift}),'',now);
  assert.ok(store.slots('anton','hair',offDay,now).some(slot => slot.status === 'free'));
  store.shift(form('anton',offDay,{useWeekly:true}),'',now);
  assert.deepEqual(store.slots('anton','hair',offDay,now),[]);
});

test('shared demo blocks a short gap across two independent customers, only CRM can see both bookings', t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const scope = 'demo-network';
  const now = timestamp('2026-12-07','09:00');
  const date = dateKey(now + DAY);
  const first = {id:scope + ':one',name:'Александр'};
  const second = {id:scope + ':two',name:'Михаил'};
  store.customer(first);
  store.customer(second);
  const {id:master} = store.createMaster({name:'Иван Романов',branch:'patriki',tier:0},scope);
  store.shift(form(master,date,{shift:{open:'10:00',close:'13:00',breakStart:'',breakEnd:''}}),scope,now);
  const input = (service,time) => ({master,service,date,start:timestamp(date,time),requestId:randomUUID(),spend:false});
  const one = store.book(first,input('hair','10:30'),now,true,scope);
  assert.equal(store.slots(master,'machine',date,now,scope)[0].status,'free');
  assert.equal(store.slots(master,'hair',date,now,scope)[0].status,'busy');
  assert.throws(() => store.book(second,input('hair','10:00'),now,true,scope),{status:409});
  assert.throws(() => store.manualBooking({...input('hair','10:00'),name:'Роман'},scope,now),{status:409});
  const two = store.book(second,input('machine','10:00'),now,true,scope);
  assert.equal(two.end,one.start);
  assert.deepEqual(store.upcoming(second.id).map(row => row.id),[two.id]);
  assert.equal(store.crmBooking(one.id,scope).id,one.id);
  assert.equal(store.crmBooking(two.id,scope).id,two.id);
});

test('demo includes fully occupied and partially occupied days over the next two weeks', () => {
  const now = timestamp('2026-12-07','09:00');
  const intervals = Array.from({length:14},(_, day) => demoBusy(dateKey(now + (day + 1)*DAY),now,'anton'));
  assert.ok(intervals.some(rows => rows[0].end - rows[0].start === DAY));
  assert.ok(intervals.some(rows => rows[0].end - rows[0].start === 30*60_000));
  assert.equal(initialTeam(true).masters.length,4);
});

test('Pages demo shares CRM mutations with the client without leaking manually booked customers', async t => {
  const values = new Map();
  Object.defineProperty(globalThis,'location',{value:{origin:'https://example.invalid'},configurable:true});
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:key => values.get(key),setItem:(key,value) => values.set(key,value)},configurable:true});
  t.after(() => { delete globalThis.location; delete globalThis.localStorage; });
  const {today} = await demoApi('/api/bootstrap');
  const date = dateKey(timestamp(today) + DAY);
  const {id:master} = await demoApi('/api/crm/masters',{name:'Иван Сафонов',branch:'patriki',tier:1});
  await demoApi('/api/crm/shift',form(master,date,{shift}));
  const endpoint = '/api/slots?' + new URLSearchParams({master,service:'hair',date});
  const crmEndpoint = endpoint.replace('/api/slots','/api/crm/manual-slots');
  assert.ok((await demoApi(endpoint)).every(row => row.start % (30 * 60_000) === 0));
  assert.deepEqual(await demoApi(crmEndpoint),await demoApi(endpoint));
  const start = timestamp(date,'10:00');
  assert.equal((await demoApi(endpoint)).find(row => row.start === start).status,'free');
  const booking = await demoApi('/api/crm/manual',{master,service:'hair',date,start,requestId:randomUUID(),name:'Глеб Макаров'});
  const moveEndpoint = '/api/crm/move-slots?' + new URLSearchParams({id:booking.id,date});
  assert.ok((await demoApi(moveEndpoint)).every(row => row.start % (30 * 60_000) === 0));
  assert.equal((await demoApi(endpoint)).find(row => row.start === start).status,'busy');
  assert.ok((await demoApi('/api/crm/bookings?date=' + date)).some(row => row.id === booking.id));
  assert.ok(!(await demoApi('/api/bootstrap')).bookings.some(row => row.id === booking.id));
  await demoApi('/api/crm/status',{id:booking.id,action:'cancelled'});
  assert.equal((await demoApi(endpoint)).find(row => row.start === start).status,'free');
  assert.ok((await demoApi('/api/crm/summary')).clients.length > 0);
});
