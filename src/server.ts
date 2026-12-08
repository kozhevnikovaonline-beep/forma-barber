import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { branches, dateKey, DAY, tiers, timestamp } from './catalog.js';
import { isOnlineSlot, ScheduleError, validDay, type Team } from './schedule.js';
import {allows,demoOccupancyForPeriod,editOffer,editRole,editService,loadPeriod,log,periodLoad,type Access,type Attendance,type Contact} from './operations.js';
import { crmSummary, sampleHistory } from './crm-summary.js';
import { verifyInitData, equal, type Identity } from './telegram-auth.js';
import { AppError, openStore, type Booking } from './store.js';
import { createBot } from './bot.js';

const port = Number(process.env.PORT || 3439);
const demo = process.env.DEMO_MODE === 'true';
const sharedDemo = demo && process.env.DEMO_SHARED === 'true';
const token = process.env.BOT_TOKEN ?? '';
const configuredBot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/,'') ?? '';
const botUsername = /^[a-zA-Z0-9_]{5,32}$/.test(configuredBot) ? configuredBot : '';
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET ?? '';
const publicUrl = process.env.PUBLIC_URL?.replace(/\/$/, '') ?? '';
const admins = new Set((process.env.CRM_ADMIN_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean));
const demoCrmKey = process.env.DEMO_CRM_KEY ?? '';
if (sharedDemo && demoCrmKey.length < 16) throw new Error('Для общего демо задайте DEMO_CRM_KEY длиной от 16 символов');
if (!demo && (!token || !/^https:\/\/[^/]+$/.test(publicUrl) || !/^[\w-]{16,256}$/.test(webhookSecret) || !admins.size)) {
  throw new Error('Для рабочего режима задайте BOT_TOKEN, PUBLIC_URL, TELEGRAM_WEBHOOK_SECRET и CRM_ADMIN_IDS');
}
const path = resolve(process.env.DATABASE_PATH || 'data/forma.sqlite');
await mkdir(dirname(path), {recursive: true});
const store = openStore(path);
const bot = !demo ? createBot(store, {token, url: publicUrl, admins}) : undefined;
const requests = new Map<string, {count: number; until: number}>();
setInterval(() => {
  for (const [key, item] of requests) if (item.until < Date.now()) requests.delete(key);
}, 60_000).unref();

function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(data));
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new AppError(415, 'Ожидается JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64_000) throw new AppError(413, 'Запрос слишком большой');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
    return value;
  } catch { throw new AppError(400, 'Проверьте формат запроса'); }
}

function identity(req: IncomingMessage, res: ServerResponse): Identity {
  if (!demo) {
    const account = verifyInitData(String(req.headers.authorization ?? '').replace(/^tma /, ''), token);
    if (!account) throw new AppError(401, 'Откройте приложение из Telegram или перезапустите его');
    return account;
  }
  const session = /(?:^|;\s*)forma_demo=([a-f0-9-]{36})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
  const id = session ?? randomUUID();
  if (!session) {
    res.setHeader('Set-Cookie', 'forma_demo=' + id + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000' + (publicUrl ? '; Secure' : ''));
  }
  return {id: (sharedDemo ? 'demo-network:' : 'demo-') + id, name: 'Александр'};
}

const types: Record<string, string> = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.jpg':'image/jpeg', '.webp':'image/webp'};
const publicFiles = new Map([
  ['/', 'public/index.html'], ['/crm', 'public/index.html'], ['/style.css', 'public/style.css'],
  ['/client.js', 'dist/client.js'], ['/catalog.js', 'dist/catalog.js'],
  ['/schedule.js', 'dist/schedule.js'], ['/crm-view.js', 'dist/crm-view.js'], ['/crm-summary.js', 'dist/crm-summary.js'],
  ['/operations.js', 'dist/operations.js'], ['/crm-operations.js', 'dist/crm-operations.js'],
  ['/hero-interior.webp', 'public/hero-interior.webp'], ['/winter.jpg', 'public/winter.jpg'],
  ['/service-hair.webp', 'public/service-hair.webp'], ['/service-beard.webp', 'public/service-beard.webp'],
  ['/service-combo.webp', 'public/service-combo.webp'], ['/service-machine.webp', 'public/service-machine.webp'],
  ...['anton','ilya','mark','denis'].map(id => ['/master-' + id + '.webp','public/master-' + id + '.webp'] as const),
]);

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://images.unsplash.com; base-uri 'none'; object-src 'none'");
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const route = url.pathname;
    const method = req.method;
    if (method === 'GET' && route === '/api/health') return json(res, {ok: true});
    if (method === 'POST' && route === '/api/telegram') {
      if (!bot || !equal(String(req.headers['x-telegram-bot-api-secret-token'] ?? ''), webhookSecret)) throw new AppError(403, 'Доступ закрыт');
      await bot.update(await body(req));
      return json(res, {ok: true});
    }
    if (route.startsWith('/api/')) {
      const now = Date.now();
      const ip = req.socket.remoteAddress ?? '';
      const key = demo ? ip : String(req.headers['x-forwarded-for'] ?? ip).split(',').at(-1)?.trim() ?? ip;
      const rate = requests.get(key);
      if (!rate || rate.until <= now) requests.set(key, {count: 1, until: now + 60_000});
      else if (++rate.count > 240) throw new AppError(429, 'Слишком много запросов. Подождите минуту');
      if (method === 'POST') {
        const origin = req.headers.origin;
        if (origin && origin !== (publicUrl || 'http://' + req.headers.host)) throw new AppError(403, 'Недопустимый источник запроса');
      }
      const user = identity(req, res);
      const scope = sharedDemo ? 'demo-network' : demo ? user.id : '';
      store.customer(user, demo ? undefined : user.id);
      if (method === 'GET' && route === '/api/bootstrap') {
        const state = store.operations(scope);
        return json(res, {branches, masters:store.team(scope).masters, services:state.services,offers:state.offers.filter(offer => offer.active),tiers,demo,
          today:dateKey(now),last:dateKey(now + 30 * DAY),profile:store.profile(user.id),contact:store.customerContact(user.id),
          referral:store.referral(user.id,scope),botUsername:demo ? '' : botUsername,
          bookings:store.upcoming(user.id),wait:store.currentWait(scope,now,user.id)});
      }
      if (method === 'POST' && route === '/api/referral/claim') {
        const {code} = await body(req);
        return json(res,store.claimReferral(user.id,code,scope));
      }
      if (method === 'POST' && route === '/api/profile/contact') return json(res,store.updateContact(user.id,await body(req)));
      if (method === 'POST' && route === '/api/wait') return json(res,store.joinWait(user,await body(req),scope),201);
      if (method === 'POST' && route === '/api/wait/cancel') {
        const {id} = await body(req);
        return json(res,store.editOperations(scope,state => {
          const row = state.wait.find(item => item.id === id && item.customer === user.id && ['waiting','offered'].includes(item.state));
          if (!row) throw new AppError(404,'Заявка не найдена');
          row.state = 'cancelled';
          log(state,user.name,'Отменена заявка ожидания',row.id);
          return row;
        }));
      }
      if (method === 'POST' && route === '/api/bookings/attendance') {
        const input = await body(req);
        if (input.action !== 'confirmed' && input.action !== 'move_requested') throw new AppError(400,'Выберите действие');
        return json(res,store.attendance(String(input.id),user.id,Number(input.start),input.action as Attendance,now,scope));
      }
      if (method === 'GET' && route === '/api/slots') {
        const fields = url.searchParams;
        return json(res, store.slots(fields.get('master'), fields.get('service'), fields.get('date'),now,scope).filter(isOnlineSlot));
      }
      if (method === 'GET' && route === '/api/calendar') {
        return json(res, store.calendar(url.searchParams.get('master'),url.searchParams.get('service'),now,scope));
      }
      if (method === 'POST' && route === '/api/bookings') {
        const booking = store.book(user, await body(req), Date.now(), demo,scope);
        void bot?.processJobs().catch(() => console.error('Ошибка обработки очереди Telegram'));
        return json(res, booking, 201);
      }
      const cancel = /^\/api\/bookings\/([a-f0-9-]{36})\/cancel$/.exec(route);
      if (method === 'POST' && cancel) {
        const booking = store.change(cancel[1],'cancelled',user.id,now,scope,user.name);
        void bot?.processJobs().catch(() => console.error('Ошибка обработки очереди Telegram'));
        return json(res,booking);
      }
      if (route.startsWith('/api/crm/')) {
        const canManage = demo ? ((!sharedDemo && !publicUrl) ||
          (demoCrmKey.length >= 16 && equal(String(req.headers['x-demo-crm-key'] ?? ''), demoCrmKey))) : admins.has(user.id);
        const state = store.operations(scope);
        const access:Access | undefined = canManage ? {role:'owner'} : demo ? undefined : state.roles.find(item => item.id === user.id);
        if (!access) throw new AppError(403,'Откройте CRM командой /crm из аккаунта сотрудника');
        const denied = () => { throw new AppError(403,'Недостаточно прав для этого действия'); };
        const team = store.team(scope);
        const permitted = (master:unknown) => {
          const entry = team.masters.find(item => item.id === master);
          if (!entry || !allows(access,{branch:entry.branch,master:entry.id})) denied();
        };
        const allowedTeam:Team = {masters:team.masters.filter(item => allows(access,{branch:item.branch,master:item.id})),weekly:{},dates:{},cycles:{}};
        for (const master of allowedTeam.masters) {
          if (team.weekly[master.id]) allowedTeam.weekly[master.id] = team.weekly[master.id];
          if (team.dates[master.id]) allowedTeam.dates[master.id] = team.dates[master.id];
          if (team.cycles?.[master.id]) allowedTeam.cycles![master.id] = team.cycles[master.id];
        }
        const actor = user.name + ' · ' + user.id;
        if (method === 'GET' && route === '/api/crm/team') return json(res,allowedTeam);
        if (method === 'GET' && route === '/api/crm/settings') {
          return json(res,{access,services:state.services,offers:state.offers,roles:access.role === 'owner' ? state.roles : [],audit:access.role === 'owner' ? state.audit : []});
        }
        if (method === 'POST' && ['/api/crm/services','/api/crm/offers','/api/crm/roles'].includes(route)) {
          if (access.role !== 'owner') denied();
          const input = await body(req);
          return json(res,store.editOperations(scope,current => {
            if (route === '/api/crm/services') {
              const item = editService(current,input,randomUUID()); log(current,actor,'Изменена услуга',item.name); return item;
            }
            if (route === '/api/crm/offers') {
              const item = editOffer(current,input,randomUUID()); log(current,actor,'Изменена акция',item.name); return item;
            }
            const id = editRole(current,team,input); log(current,actor,'Изменена роль',id); return {id};
          }));
        }
        if (method === 'GET' && route === '/api/crm/wait') {
          return json(res,store.currentWait(scope,now).filter(row => allows(access,row)));
        }
        if (method === 'POST' && route === '/api/crm/wait') {
          const input = await body(req);
          return json(res,store.editOperations(scope,current => {
            const row = current.wait.find(item => item.id === input.id);
            if (!row || !allows(access,row)) return denied();
            if (row.state === 'booked' || row.state === 'cancelled') throw new AppError(409,'Заявка уже закрыта');
            row.state = 'cancelled'; log(current,actor,'Закрыта заявка ожидания',row.id); return row;
          }));
        }
        if (method === 'POST' && route === '/api/crm/masters') {
          const input = await body(req);
          if (access.role === 'master' || (access.role === 'admin' && input.branch !== access.branch)) denied();
          return json(res,store.createMaster(input,scope,actor),201);
        }
        if (method === 'POST' && route === '/api/crm/shift') {
          const input = await body(req);
          if (access.role === 'master') denied();
          permitted(input.master);
          return json(res,store.shift(input,scope,now,actor));
        }
        if (method === 'POST' && route === '/api/crm/manual') {
          const input = await body(req); permitted(input.master);
          return json(res,store.manualBooking(input,scope,now,actor),201);
        }
        if (method === 'GET' && route === '/api/crm/manual-slots') {
          const fields = url.searchParams;
          permitted(fields.get('master'));
          return json(res,store.slots(fields.get('master'),fields.get('service'),fields.get('date'),now,scope));
        }
        if (method === 'GET' && route === '/api/crm/move-slots') {
          const row = store.crmBooking(url.searchParams.get('id'),scope);
          permitted(row.master);
          return json(res,store.moveWindows(row.id,url.searchParams.get('date'),scope));
        }
        if (method === 'POST' && route === '/api/crm/move') {
          const input = await body(req);
          permitted(store.crmBooking(input.id,scope).master);
          const booking = store.move(input,scope,now,actor);
          void bot?.processJobs().catch(() => console.error('Ошибка обработки очереди Telegram'));
          return json(res,booking);
        }
        if (method === 'GET' && route === '/api/crm/summary') {
          const branch = url.searchParams.get('branch') ?? '';
          if (branch && !branches.some(item => item.id === branch)) throw new AppError(400,'Выберите филиал');
          const rows = store.db.prepare(`SELECT b.customer,c.name,b.branch,b.service,b.service_name,b.master,b.start,b.price,b.status,c.balance,c.username,c.phone,c.city
            FROM bookings b JOIN customers c ON c.id=b.customer
            WHERE b.start>=? AND b.start<? AND (?='' OR b.customer=? OR instr(b.customer,? || ':')=1)`)
            .all(timestamp(dateKey(now - 364 * DAY)),timestamp(dateKey(now + 31 * DAY)),scope,scope,scope) as (Booking & {balance:number} & Contact)[];
          const filtered = (demo ? [...rows,...sampleHistory(now)] : rows).filter(row => allows(access,row));
          const summary = crmSummary(filtered,branch,now,allowedTeam.masters);
          return json(res,access.role === 'master' ? {...summary,clients:[]} : summary);
        }
        if (method === 'GET' && (route === '/api/crm/bookings' || route === '/api/crm/load')) {
          const scheduleLoad = route === '/api/crm/load';
          const date = url.searchParams.get('date') ?? '';
          const period = scheduleLoad ? loadPeriod(url.searchParams.get('from') ?? date,url.searchParams.get('to') ?? date) : loadPeriod(date,date);
          const branch = url.searchParams.get('branch') ?? '';
          if (branch && !branches.some(item => item.id === branch)) throw new AppError(400, 'Выберите филиал');
          const rows = store.db.prepare(`SELECT * FROM bookings WHERE end>? AND start<? AND (?='' OR branch=?)
            AND (?='' OR customer=? OR instr(customer,? || ':')=1)
            ORDER BY start`).all(period.start,period.end,branch,branch,scope,scope,scope) as Booking[];
          const available = rows.filter(row => allows(access,row));
          if (scheduleLoad) {
            const filtered = {...allowedTeam,masters:allowedTeam.masters.filter(item => !branch || item.branch === branch)};
            const report = periodLoad(filtered,demo ? [...available,...demoOccupancyForPeriod(filtered,period,now)] : available,period);
            return json(res,url.searchParams.has('from') || url.searchParams.has('to') ? report : report.hourly);
          }
          return json(res,available.filter(row => row.start >= period.start));
        }
        if (method === 'POST' && route === '/api/crm/status') {
          const input = await body(req);
          const booking = store.crmBooking(input.id,scope);
          permitted(booking.master);
          const result = store.change(booking.id,input.action,undefined,now,scope,actor);
          void bot?.processJobs().catch(() => console.error('Ошибка обработки очереди Telegram'));
          return json(res,result);
        }
      }
      throw new AppError(404, 'Адрес не найден');
    }
    const file = publicFiles.get(route);
    if ((method !== 'GET' && method !== 'HEAD') || !file) throw new AppError(404, 'Страница не найдена');
    const data = await readFile(resolve(file));
    res.writeHead(200, {'Content-Type': types[extname(file)], 'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=3600'});
    res.end(method === 'HEAD' ? undefined : data);
  } catch (error) {
    if (error instanceof AppError || error instanceof ScheduleError) return json(res, {error: error.message}, error.status);
    console.error('Ошибка обработки запроса', error instanceof Error ? error.name : 'Unknown');
    json(res, {error: 'Не удалось выполнить запрос. Попробуйте ещё раз'}, 500);
  }
});
server.listen(port, process.env.HOST || (demo && !publicUrl ? '127.0.0.1' : '0.0.0.0'), () => console.log('НЕФОРМАТ · http://localhost:' + port));
if (bot) {
  const tick = () => void bot.processJobs().catch(() => console.error('Ошибка обработки очереди Telegram'));
  tick();
  setInterval(tick, 15_000).unref();
}
