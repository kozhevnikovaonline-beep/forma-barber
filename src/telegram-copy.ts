import { FIRST_VISIT_RATE, priceLines, rub } from './catalog.js';

export const botDescription = 'Запись в барбершоп «НЕФОРМАТ». Выберите филиал, мастера и время для стрижки или оформления бороды. Здесь же бонусы и напоминания о визитах. Оплата в барбершопе.';
export const firstVisitOffer = 'На первый визит — скидка ' + Math.round(FIRST_VISIT_RATE * 100) + '%. Она применится автоматически при записи. Оплата в барбершопе.';

const html = (text:string) => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');

export function welcomePost(first:boolean,offerText = firstVisitOffer) {
  return [
    '<b>Добро пожаловать в «НЕФОРМАТ» ✂️</b>',
    'Мужские стрижки, моделирование бороды и уход. Выберите филиал, мастера и удобное время. Стоимость и бонусы видны до подтверждения записи.',
    ...(first ? ['<b>' + html(offerText) + '</b>'] : []),
    'Подтверждение и напоминания придут в этот чат.',
  ].join('\n\n');
}

const visitTime = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
const headings = {
  confirmation:'✅ Запись подтверждена',
  moved:'🔄 Запись перенесена',
  day:'📅 Завтра ждём вас в «НЕФОРМАТЕ»',
  hour:'⏰ До визита осталось 2 часа',
};

export type NoticeKind = keyof typeof headings | 'return';

export function bookingNotice(kind:NoticeKind, visit:Parameters<typeof priceLines>[0] & {start:number;service:string},
  display:{service:string;master:string;address:string}) {
  if (kind === 'return') return '<b>Прошло три недели с вашего визита</b>\n\n' +
    (visit.service === 'beard' ? 'Пора освежить контур бороды? Выберите мастера и удобное время.' :
      'Освежим стрижку или приведём в порядок бороду? Выберите мастера и удобное время.');
  return [
    '<b>' + headings[kind] + '</b>',
    '',
    '📅 ' + visitTime.format(visit.start) + ' (МСК)',
    '✂️ ' + html(display.service) + ' · ' + html(display.master),
    '📍 ' + html(display.address),
    '',
    ...priceLines(visit).map(line => html(line.label) + ' — ' + line.amount),
    '<b>К оплате в барбершопе — ' + rub(visit.price) + '</b>',
  ].join('\n');
}
