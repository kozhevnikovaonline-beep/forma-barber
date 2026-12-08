import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {dateKey,DAY,timestamp} from '../dist/catalog.js';
import {createBot} from '../dist/bot.js';
import {demoApi} from '../dist/browser-demo.js';
import {allows,editOffer,editRole,editService,hourlyLoad,initialOperations,loadPeriod,periodLoad} from '../dist/operations.js';
import {initialTeam} from '../dist/schedule.js';
import {openStore} from '../dist/store.js';

const owner = {id:'120',name:'Николай',username:'neformat_owner'};
const serviceInput = {name:'Укладка',description:'Мытьё, сушка и укладка',minutes:30,price:900,leadPrice:1100,active:true};
const promoInput = {name:'Тихие часы',description:'Дневная скидка',percent:20,cashback:0,active:true};
const date = '2026-12-08';
const now = timestamp('2026-12-06','10:00');

test('managed catalog controls booking, and historical visits retain the price, name and duration', t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.customer(owner);
  const item = store.editOperations('',state => editService(state,serviceInput,randomUUID()));
  const promo = store.editOperations('',state => editOffer(state,{...promoInput,service:item.id},randomUUID()));
  const input = {master:'anton',service:item.id,date,requestId:randomUUID(),start:timestamp(date,'11:00'),spend:false};
  const booking = store.book(owner,input,now);
  assert.equal(booking.price,880);
  assert.equal(booking.offer_name,'Тихие часы');
  store.editOperations('',state => {
    editOffer(state,{...promoInput,id:promo.id,service:item.id,active:false},randomUUID());
    editService(state,{...serviceInput,id:item.id,name:'Укладка новая',minutes:45,active:false},randomUUID());
  });
  assert.throws(() => store.slots('anton',item.id,date,now),{status:400});
  const original = store.upcoming(owner.id)[0];
  assert.equal(original.service_name,'Укладка');
  assert.equal(original.end-original.start,30*60_000);
  assert.equal(original.price,880);
  assert.equal(store.moveWindows(booking.id,date,'',now).find(row => row.status === 'free').end -
    store.moveWindows(booking.id,date,'',now).find(row => row.status === 'free').start,30*60_000);
});

test('wait list exposes a matching window after cancellation, and its item closes on booking',t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const guest = {id:'121',name:'Павел'};
  store.customer(owner);
  store.customer(guest);
  const request = {master:'anton',service:'hair',date,start:timestamp(date,'11:00'),spend:false,requestId:randomUUID()};
  const booked = store.book(owner,request,now);
  const wait = store.joinWait(guest,{...request,from:'11:00',until:'12:00'},'',now);
  assert.equal(store.currentWait('',now,guest.id)[0].start,undefined);
  store.change(booked.id,'cancelled',owner.id,now);
  assert.equal(store.currentWait('',now,guest.id)[0].start,request.start);
  store.book(guest,{...request,requestId:randomUUID()},now);
  assert.equal(store.currentWait('',now,guest.id).find(item => item.id === wait.id).state,'booked');
});

test('Telegram callback uses the client identity and the unchanged visit time',async t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  store.customer(owner,owner.id);
  const start = timestamp(date,'11:00');
  const booking = store.book(owner,{master:'anton',service:'hair',date,start,spend:false,requestId:randomUUID()},now);
  t.mock.method(Date,'now',() => now);
  const updates = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    updates.push(JSON.parse(options.body)); return new Response('{}',{status:200});
  });
  const bot = createBot(store,{token:'testing',url:'https://example.invalid',admins:new Set()});
  await bot.processJobs();
  const button = updates[0].reply_markup.inline_keyboard[0][0].callback_data;
  assert.ok(button.length <= 64);
  await bot.update({callback_query:{id:'foreign',from:{id:333},data:button}});
  assert.equal(store.upcoming(owner.id)[0].attendance,'pending');
  await bot.update({callback_query:{id:'own',from:{id:Number(owner.id)},data:button}});
  assert.equal(store.upcoming(owner.id)[0].attendance,'confirmed');
  store.move({id:booking.id,date,start:start + 2*3_600_000},'',now);
  await bot.update({callback_query:{id:'old',from:{id:Number(owner.id)},data:button}});
  assert.equal(store.upcoming(owner.id)[0].attendance,'pending');
});

test('hourly loading accounts for overlap, and assigned roles restrict branch or master', () => {
  const team = initialTeam();
  const operations = initialOperations();
  editRole(operations,team,{id:'456',role:'admin',branch:'center'});
  editRole(operations,team,{id:'457',role:'master',master:'anton'});
  assert.equal(allows(operations.roles[0],{branch:'patriki',master:'mark'}),false);
  assert.equal(allows(operations.roles[1],{branch:'center',master:'ilya'}),false);
  const rows = hourlyLoad(team,[{master:'anton',status:'confirmed',start:timestamp(date,'10:45'),end:timestamp(date,'11:30')}],date);
  assert.deepEqual(rows[0].values.slice(0,2),[{hour:10,scheduled:60,booked:15},{hour:11,scheduled:60,booked:30}]);
});

test('load report includes both dates, counts shifts without breaks and merges overlapping reservations', () => {
  const team = initialTeam();
  team.masters = team.masters.slice(0,1);
  const shift = {open:'10:00',close:'18:00',breakStart:'13:00',breakEnd:'14:00'};
  team.cycles = {anton:{anchor:'2026-12-30',shift}};
  team.dates = {anton:{'2026-12-31':null,'2027-01-02':shift}};
  const period = loadPeriod('2026-12-30','2027-01-03');
  const visit = (day,from,to,status='confirmed') => ({master:'anton',start:timestamp(day,from),end:timestamp(day,to),status});
  const bookings = [
    visit('2026-12-30','10:00','11:00'),
    visit('2026-12-30','10:30','11:30'),
    visit('2027-01-02','15:00','16:00','cancelled'),
    visit('2027-01-03','15:00','16:00','completed'),
    visit('2027-01-04','15:00','16:00','completed'),
  ];
  const report = periodLoad(team,bookings,period);
  assert.deepEqual(report,{days:5,scheduled:3*7*60,booked:150,rows:[{name:'Антон Волков',scheduled:3*7*60,booked:150}],hourly:[]});
  const single = periodLoad(team,bookings,loadPeriod('2026-12-30','2026-12-30'));
  assert.equal(single.hourly[0].values.reduce((sum,hour) => sum + hour.booked,0),90);
  assert.throws(() => loadPeriod('2027-01-03','2026-12-30'),{status:400});
});

test('browser CRM edits a service and offer in the same data used by online booking', async t => {
  const values = new Map();
  Object.defineProperty(globalThis,'location',{value:{origin:'https://example.invalid'},configurable:true});
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:key => values.get(key),setItem:(key,value) => values.set(key,value)},configurable:true});
  t.after(() => {delete globalThis.location; delete globalThis.localStorage;});
  const app = await demoApi('/api/bootstrap');
  const item = await demoApi('/api/crm/services',serviceInput);
  const offer = await demoApi('/api/crm/offers',{...promoInput,service:item.id});
  assert.ok((await demoApi('/api/bootstrap')).offers.some(row => row.id === offer.id));
  await demoApi('/api/crm/offers',{...promoInput,id:offer.id,service:item.id,active:false});
  assert.ok(!(await demoApi('/api/bootstrap')).offers.some(row => row.id === offer.id));
  await demoApi('/api/crm/services',{...serviceInput,id:item.id,active:false});
  const day = dateKey(timestamp(app.today)+DAY);
  await assert.rejects(demoApi('/api/slots?' + new URLSearchParams({master:'anton',service:item.id,date:day})));
  const history = await demoApi('/api/crm/summary');
  assert.ok(history.clients.every(client => client.city && client.username));
  assert.equal(history.masters.reduce((total,master) => total + master.revenue,0),history.revenue);
  const branchHistory = await demoApi('/api/crm/summary?branch=center');
  assert.equal(branchHistory.masters.length,2);
  assert.equal(branchHistory.masters.reduce((total,master) => total + master.count,0),branchHistory.count);
  assert.ok((await demoApi('/api/crm/settings')).audit.length >= 4);
  const report = await demoApi('/api/crm/load?' + new URLSearchParams({from:app.today,to:dateKey(timestamp(app.today) + 89 * DAY),branch:'center'}));
  assert.equal(report.days,90);
  assert.ok(report.scheduled > report.booked);
  assert.equal(report.rows.length,2);
});

test('browser demo invitation opens a separate client and rewards both balances', async t => {
  const values = new Map();
  const demoLocation = {origin:'https://example.invalid',search:''};
  Object.defineProperty(globalThis,'location',{value:demoLocation,configurable:true});
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:key => values.get(key),setItem:(key,value) => values.set(key,value)},configurable:true});
  t.after(() => {delete globalThis.location; delete globalThis.localStorage;});
  const inviter = await demoApi('/api/bootstrap');
  demoLocation.search = '?ref=' + inviter.referral.code;
  const friend = await demoApi('/api/bootstrap');
  assert.notEqual(friend.profile.name,inviter.profile.name);
  await demoApi('/api/referral/claim',{code:inviter.referral.code});
  const date = dateKey(timestamp(inviter.today) + 20 * DAY);
  const shift = {open:'10:00',close:'19:00',breakStart:'14:00',breakEnd:'14:30'};
  await demoApi('/api/crm/shift',{master:'anton',kind:'date',date,shift});
  const params = new URLSearchParams({master:'anton',service:'hair',date});
  const slot = (await demoApi('/api/slots?' + params)).find(row => row.status === 'free');
  const booking = await demoApi('/api/bookings',{master:'anton',service:'hair',date,start:slot.start,requestId:crypto.randomUUID()});
  const clock = Date.now;
  Date.now = () => booking.end;
  try {
    await demoApi('/api/crm/status',{id:booking.id,action:'completed'});
    await demoApi('/api/crm/status',{id:booking.id,action:'completed'});
    assert.equal((await demoApi('/api/bootstrap')).profile.balance,500 + booking.earned);
    demoLocation.search = '';
    assert.equal((await demoApi('/api/bootstrap')).profile.balance,1000 + inviter.profile.balance);
  } finally { Date.now = clock; }
});
