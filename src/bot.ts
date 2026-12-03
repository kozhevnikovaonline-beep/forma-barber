import { readFile } from 'node:fs/promises';
import { branches, services } from './catalog.js';
import { bookingNotice, welcomePost, type NoticeKind } from './telegram-copy.js';
import type { Booking, openStore } from './store.js';

type Store = ReturnType<typeof openStore>;
export type BotConfig = { token: string; url: string; admins: Set<string> };

export function createBot(store: Store, config: BotConfig) {
  const endpoint = 'https://api.telegram.org/bot' + config.token;
  const button = (text: string, path = '/') => ({ inline_keyboard: [[{ text, web_app: { url: config.url + path } }]] });
  async function send(chat: string, text: string, markup = button('Открыть НЕФОРМАТ')) {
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
    const message = (payload as {message?: {text?: string; chat?: {type: string; id: number}; from?: {id: number; first_name: string; last_name?: string}}})?.message;
    if (!message?.from || message.chat?.type !== 'private' || typeof message.text !== 'string') return;
    const id = String(message.from.id);
    const chat = String(message.chat.id);
    const command = message.text.split(/\s/)[0].split('@')[0];
    if (!['/start', '/book', '/crm', '/help'].includes(command)) return;
    store.customer({id, name: [message.from.first_name, message.from.last_name].filter(Boolean).join(' ').slice(0, 100)}, chat);
    const crm = command === '/crm' && config.admins.has(id);
    const status = crm ? await send(chat,'Календарь и записи барбершопа «НЕФОРМАТ».',button('Открыть CRM','/crm')) :
      command === '/start' ? await sendWelcome(chat,welcomePost(store.firstVisit(id)),button('Записаться','/?screen=booking')) :
      await send(chat,welcomePost(store.firstVisit(id)),button('Записаться','/?screen=booking'));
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
        const service = services.find(item => item.id === row.service)?.name ?? '';
        const master = store.team().masters.find(item => item.id === row.master)?.name ?? '';
        const address = branches.find(item => item.id === row.branch)?.address ?? '';
        const returning = row.kind === 'return';
        const body = bookingNotice(row.kind,row,{service,master,address});
        const path = returning ? '/?screen=booking&repeat=' + encodeURIComponent(row.id) : '/?screen=profile';
        try {
          const status = await send(row.chat, body, button(returning ? 'Повторить запись' : 'Мои записи', path));
          if (status < 300 || status === 403) {
            store.db.prepare('UPDATE jobs SET sent=? WHERE id=?').run(Date.now(), row.job_id);
            continue;
          }
        } catch { /* A transient network failure leaves the job pending. */ }
        const delay = Math.min(3_600_000, 30_000 * (2 ** Math.min(7, row.attempts)));
        store.db.prepare('UPDATE jobs SET next=?,attempts=attempts+1 WHERE id=?').run(Date.now() + delay, row.job_id);
      }
    } finally { active = false; }
  }
  return { update, processJobs };
}
