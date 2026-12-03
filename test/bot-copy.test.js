import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../dist/store.js';
import { createBot } from '../dist/bot.js';
import { DAY, timestamp } from '../dist/catalog.js';

async function telegramStub(t) {
  const sent = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const method = String(url).split('/').at(-1);
    const data = options.body instanceof FormData ? Object.fromEntries(options.body) : JSON.parse(options.body);
    sent.push({method,data});
    return new Response('{}',{status:200});
  });
  return sent;
}

test('Telegram welcome includes the real cover and first-visit offer', async t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const sent = await telegramStub(t);
  const bot = createBot(store,{token:'test-only',url:'https://example.invalid',admins:new Set()});
  await bot.update({message:{text:'/start',chat:{type:'private',id:10},from:{id:10,first_name:'Павел'}}});
  assert.equal(sent[0].method,'sendPhoto');
  assert.ok(sent[0].data.photo.size > 1000);
  assert.match(sent[0].data.caption,/скидка 15%/i);
  assert.equal(JSON.parse(sent[0].data.reply_markup).inline_keyboard[0][0].web_app.url,'https://example.invalid/?screen=booking');
});

test('Telegram queue delivers confirmation, two reminders and a three-week beard invitation', async t => {
  const store = openStore(':memory:');
  t.after(() => store.db.close());
  const sent = await telegramStub(t);
  const bot = createBot(store,{token:'test-only',url:'https://example.invalid',admins:new Set()});
  const user = {id:'10',name:'Павел'};
  store.customer(user,'10');
  const date = '2026-12-10';
  const start = timestamp(date,'11:00');
  let current = start - 3 * DAY;
  t.mock.method(Date,'now',() => current);
  const visit = store.book(user,{master:'anton',service:'beard',date,start,spend:false,requestId:'b9e1ad5c-a0bc-41c6-8e1b-fd49884b5c8b'},current);
  for (const time of [current,start-DAY,start-2*3_600_000]) {
    current = time; await bot.processJobs();
  }
  current = visit.end;
  store.change(visit.id,'completed',undefined,current);
  current += 21 * DAY;
  await bot.processJobs();
  assert.equal(sent.length,4);
  assert.match(sent[0].data.text,/Запись подтверждена/);
  assert.match(sent[1].data.text,/Завтра ждём/);
  assert.match(sent[2].data.text,/осталось 2 часа/);
  assert.match(sent[3].data.text,/контур бороды/);
  assert.ok(sent.every(entry => entry.data.parse_mode === 'HTML'));
});
