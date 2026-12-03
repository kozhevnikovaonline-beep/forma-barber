import { branches, priceLines, rub, services } from './catalog.js';
import type { Booking, openStore } from './store.js';

type Store = ReturnType<typeof openStore>;
export type BotConfig = { token: string; url: string; admins: Set<string> };

export const visitTime = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });

export function createBot(store: Store, config: BotConfig) {
  const button = (text: string, path = '/') => ({ inline_keyboard: [[{ text, web_app: { url: config.url + path } }]] });
  async function send(chat: string, text: string, markup = button('Открыть НЕФОРМАТ')) {
    const response = await fetch('https://api.telegram.org/bot' + config.token + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ chat_id: chat, text, reply_markup: markup }),
    });
    return response.status;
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
    const status = await send(chat, crm ? 'Календарь и записи барбершопа «НЕФОРМАТ».' :
      'Добро пожаловать в барбершоп «НЕФОРМАТ». Здесь можно выбрать мастера, записаться на стрижку или оформление бороды и посмотреть бонусы.' +
      (store.firstVisit(id) ? '\n\nНа первый визит дарим скидку 15%. Она применится автоматически при записи. Оплата в барбершопе.' : '') +
      '\n\nПодтверждение и напоминания о визите придут сюда.',
      crm ? button('Открыть CRM', '/crm') : button('Записаться', '/?screen=booking'));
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
      `).all(now, now) as (Booking & {job_id: string; kind: string; attempts: number; chat: string})[];
      for (const row of pending) {
        if (!store.db.prepare(`SELECT 1 FROM jobs j JOIN bookings b ON b.id=j.booking
          WHERE j.id=? AND j.sent IS NULL AND b.status=? AND b.start=?`)
          .get(row.job_id,row.kind === 'return' ? 'completed' : 'confirmed',row.start)) continue;
        const service = services.find(item => item.id === row.service)?.name ?? '';
        const master = store.team().masters.find(item => item.id === row.master)?.name ?? '';
        const address = branches.find(item => item.id === row.branch)?.address ?? '';
        const labels: Record<string,string> = { confirmation: 'Запись подтверждена', moved:'Запись перенесена',
          day: 'Завтра ваш визит в барбершоп «НЕФОРМАТ»', hour: 'До визита осталось два часа' };
        const returning = row.kind === 'return';
        const body = returning ? 'С последнего визита в «НЕФОРМАТ» прошло три недели. ' +
          (row.service === 'beard' ? 'Пора освежить контур бороды? Выберите удобное время.' :
            'Хотите освежить стрижку или привести бороду в порядок? Выберите удобное время.') :
          [labels[row.kind], visitTime.format(row.start) + ' (МСК)', service + ' · ' + master, address,
            ...priceLines(row).map(line => line.label + ' ' + line.amount), 'В барбершопе к оплате ' + rub(row.price)].join('\n');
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
