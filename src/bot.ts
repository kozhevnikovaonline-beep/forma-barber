import { readFile } from 'node:fs/promises';
import { branches, dateKey, DAY, offerAvailable } from './catalog.js';
import { bookingNotice, welcomePost, type NoticeKind } from './telegram-copy.js';
import type { Booking, openStore } from './store.js';

type Store = ReturnType<typeof openStore>;
export type BotConfig = { token: string; url: string; admins: Set<string> };
type BotMarkup = {inline_keyboard: {text:string;web_app?:{url:string};callback_data?:string}[][]};
type TelegramUser = {id:number;first_name:string;last_name?:string;username?:string};

export function createBot(store: Store, config: BotConfig) {
  const endpoint = 'https://api.telegram.org/bot' + config.token;
  const button = (text: string, path = '/'):BotMarkup => ({ inline_keyboard: [[{ text, web_app: { url: config.url + path } }]] });
  async function send(chat: string, text: string, markup:BotMarkup = button('Открыть НЕФОРМАТ')) {
    const response = await fetch(endpoint + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ chat_id: chat, text, parse_mode:'HTML',reply_markup: markup }),
    });
    return response.status;
  }

  let cover:Blob | undefined;
  async function sendWelcome(chat:string, text:string,markup:ReturnType<typeof button>) {
    try {
      cover ??= new Blob([new Uint8Array(await readFile(new URL('../assets/telegram/welcome.png',import.meta.url)))],{type:'image/png'});
      const form = new FormData();
      form.set('chat_id',chat);
      form.set('caption',text);
      form.set('parse_mode','HTML');
      form.set('reply_markup',JSON.stringify(markup));
      form.set('photo',cover,'neformat-welcome.png');
      const response = await fetch(endpoint + '/sendPhoto',{method:'POST',body:form,signal:AbortSignal.timeout(15_000)});
      if (response.ok || response.status === 403 || response.status === 429 || response.status >= 500) return response.status;
    } catch (error) {
      if (cover) throw error;
    }
    return send(chat,text,markup);
  }

  async function update(payload: unknown) {
    const update = payload as {message?: {text?:string;chat?:{type:string;id:number};from?:TelegramUser};
      callback_query?:{id:string;from:TelegramUser;data?:string}};
    if (update?.callback_query) {
      const query = update.callback_query;
      const match = /^visit:([a-f0-9-]{36}):([0-9a-z]+):([cm])$/.exec(query.data ?? '');
      if (!match) return;
      let text: string;
      try {
        const action = match[3] === 'c' ? 'confirmed' : 'move_requested';
        store.attendance(match[1],String(query.from.id),parseInt(match[2],36)*60_000,action);
        text = action === 'confirmed' ? 'Визит подтверждён. До встречи!' : 'Запрос передан администратору. Текущее время пока за вами.';
      } catch (error) { text = error instanceof Error ? error.message : 'Не удалось обновить запись'; }
      await fetch(endpoint + '/answerCallbackQuery',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({callback_query_id:query.id,text}),signal:AbortSignal.timeout(10_000)});
      return;
    }
    const message = update?.message;
    if (!message?.from || message.chat?.type !== 'private' || typeof message.text !== 'string') return;
    const id = String(message.from.id);
    const chat = String(message.chat.id);
    const command = message.text.split(/\s/)[0].split('@')[0];
    if (!['/start', '/book', '/crm', '/help'].includes(command)) return;
    store.customer({id, name: [message.from.first_name, message.from.last_name].filter(Boolean).join(' ').slice(0, 100),
      username:message.from.username},chat);
    const operations = store.operations();
    const crm = command === '/crm' && (config.admins.has(id) || operations.roles.some(role => role.id === id));
    const offer = operations.offers.find(item => item.first && item.percent > 0 && Array.from({length:31},(_,index) => dateKey(Date.now() + index * DAY))
      .some(date => offerAvailable(item,date)));
    const greeting = welcomePost(Boolean(offer) && store.firstVisit(id),offer ? 'На первый визит — скидка ' + offer.percent + '%. ' + offer.description : undefined);
    const status = crm ? await send(chat,'Календарь и записи барбершопа «НЕФОРМАТ».',button('Открыть CRM','/crm')) :
      command === '/start' ? await sendWelcome(chat,greeting,button('Записаться','/?screen=booking')) :
      await send(chat,greeting,button('Записаться','/?screen=booking'));
    if (status >= 400 && status !== 403) throw new Error('Telegram API: ' + status);
  }

  let active = false;
  async function processJobs() {
    if (active) return;
    active = true;
    try {
      const now = Date.now();
      const pending = store.db.prepare(`
        SELECT j.id AS job_id,j.kind,j.attempts,b.*,c.chat FROM jobs j
        JOIN bookings b ON b.id=j.booking JOIN customers c ON c.id=b.customer
        WHERE j.sent IS NULL AND j.next<=? AND j.expires>? AND c.chat IS NOT NULL
        AND ((j.kind='return' AND b.status='completed' AND NOT EXISTS (
          SELECT 1 FROM bookings n WHERE n.customer=b.customer AND n.start>b.start AND n.status IN ('confirmed','completed')
        )) OR (j.kind!='return' AND b.status='confirmed'))
        ORDER BY j.due LIMIT 30
      `).all(now, now) as (Booking & {job_id: string; kind: NoticeKind; attempts: number; chat: string})[];
      for (const row of pending) {
        if (!store.db.prepare(`SELECT 1 FROM jobs j JOIN bookings b ON b.id=j.booking
          WHERE j.id=? AND j.sent IS NULL AND b.status=? AND b.start=?`)
          .get(row.job_id,row.kind === 'return' ? 'completed' : 'confirmed',row.start)) continue;
        const service = row.service_name ?? store.operations().services.find(item => item.id === row.service)?.name ?? '';
        const master = store.team().masters.find(item => item.id === row.master)?.name ?? '';
        const address = branches.find(item => item.id === row.branch)?.address ?? '';
        const returning = row.kind === 'return';
        const body = bookingNotice(row.kind,row,{service,master,address});
        const path = returning ? '/?screen=booking&repeat=' + encodeURIComponent(row.id) : '/?screen=profile';
        try {
          const markup = button(returning ? 'Повторить запись' : 'Мои записи',path);
          if (!returning) {
            const key = 'visit:' + row.id + ':' + Math.floor(row.start/60_000).toString(36) + ':';
            markup.inline_keyboard.unshift([{text:'Подтверждаю',callback_data:key + 'c'},{text:'Запросить перенос',callback_data:key + 'm'}]);
          }
          const status = await send(row.chat,body,markup);
          if (status < 300 || status === 403) {
            store.db.prepare('UPDATE jobs SET sent=? WHERE id=?').run(Date.now(), row.job_id);
            continue;
          }
        } catch { /* A transient network failure leaves the job pending. */ }
        const delay = Math.min(3_600_000, 30_000 * (2 ** Math.min(7, row.attempts)));
        store.db.prepare('UPDATE jobs SET next=?,attempts=attempts+1 WHERE id=?').run(Date.now() + delay, row.job_id);
      }
      for (const row of store.currentWait('',now).filter(item => item.state === 'waiting' && item.start && !item.notified).slice(0,20)) {
        const chat = store.db.prepare('SELECT chat FROM customers WHERE id=?').get(row.customer)?.chat;
        if (!chat) continue;
        try {
          const when = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'}).format(row.start!);
          const status = await send(String(chat),'<b>В «НЕФОРМАТЕ» освободилось время</b>\n\n' + when + ' (МСК). Откройте запись, чтобы проверить окно и выбрать время.',
            button('Посмотреть окно','/?screen=booking&wait=' + encodeURIComponent(row.id)));
          if (status < 300 || status === 403) store.editOperations('',state => {
            const item = state.wait.find(item => item.id === row.id && item.state === 'waiting');
            if (item) { item.state = 'offered'; item.start = row.start; item.notified = Date.now(); }
          });
        } catch { /* Retry on the next queue pass if Telegram is temporarily unavailable. */ }
      }
    } finally { active = false; }
  }
  return { update, processJobs };
}
