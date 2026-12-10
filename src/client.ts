import { branches, dateKey, DAY, discountOffer, inviteCodePattern, offerAvailable, priceLines, quote, referralReward, rub, services, tiers, timestamp, type Offer,type Referral,type Service } from './catalog.js';
import type { Booking } from './store.js';
import type { Master, Team } from './schedule.js';
import type { crmSummary } from './crm-summary.js';
import { crmBookingForm, crmClients, crmInsights, crmMasters, crmSchedule, escapeHtml, shiftValues } from './crm-view.js';
import { journal,loadTable,offerEditor,permissions,roleName,serviceEditor,waitList,type CrmSettings } from './crm-operations.js';
import type { Attendance,Contact,Wait,periodLoad } from './operations.js';

type NativeButton = {
  setText(text: string): void; show(): void; hide(): void; enable(): void; disable(): void;
  showProgress(): void; hideProgress(): void; onClick(callback: () => void): void;
};
type Telegram = {
  initData: string; colorScheme?: string; isFullscreen?: boolean;
  initDataUnsafe?: {user?:{first_name?:string;last_name?:string}};
  safeAreaInset?: {top: number; bottom: number};
  contentSafeAreaInset?: {top: number; bottom: number};
  ready(): void; expand(): void; requestFullscreen?(): void; disableVerticalSwipes?(): void;
  isVersionAtLeast(version: string): boolean;
  setHeaderColor?(color: string): void; setBackgroundColor?(color: string): void; setBottomBarColor?(color: string): void;
  MainButton: NativeButton; BackButton: Pick<NativeButton, 'show' | 'hide' | 'onClick'>;
  HapticFeedback?: {selectionChanged(): void; notificationOccurred(kind: 'success' | 'error'): void};
  showConfirm?(text: string, callback: (confirmed: boolean) => void): void;
  onEvent?(event: string, callback: () => void): void;
};
type Screen = 'home' | 'services' | 'booking' | 'profile';
const crmSections = [
  {id:'appointments',label:'Записи',title:'Календарь записей',icon:'calendar'},
  {id:'schedule',label:'Графики',title:'Графики мастеров',icon:'clock'},
  {id:'masters',label:'Мастера',title:'Мастера',icon:'scissors'},
  {id:'clients',label:'Клиенты',title:'Клиенты',icon:'user'},
  {id:'analytics',label:'Аналитика',title:'Аналитика',icon:'chart'},
  {id:'load',label:'Загрузка',title:'Загрузка по часам',icon:'chart'},
  {id:'wait',label:'Лист ожидания',title:'Лист ожидания',icon:'clock'},
  {id:'services',label:'Услуги',title:'Услуги и цены',icon:'scissors'},
  {id:'offers',label:'Акции',title:'Акции',icon:'spark'},
  {id:'roles',label:'Роли',title:'Роли и доступ',icon:'user'},
  {id:'journal',label:'Журнал',title:'Журнал изменений',icon:'check'},
] as const;
const visibleCrmSections = () => crmSections.filter(section =>
  !['services','offers','roles','journal'].includes(section.id) || !settings || settings.access.role === 'owner')
  .filter(section => settings?.access.role !== 'master' || !['masters','clients'].includes(section.id));
const masterSections = ['masters','schedule','load'];
const currentCrmSection = () => visibleCrmSections().find(section => '#crm-' + section.id ===
  (settings?.access.role === 'master' && location.hash === '#crm-masters' ? '#crm-schedule' : location.hash)) ?? crmSections[0];
type Slot = {start: number; end:number; status: 'past' | 'busy' | 'free'};
type Bootstrap = {demo:boolean;today:string;last:string;masters:Master[];services:Service[];offers:Offer[];contact:Contact;wait:Wait[];
  profile:{name:string;balance:number;visits:number};bookings:Booking[];referral:Referral;botUsername?:string};

const tg = (window as Window & {Telegram?: {WebApp?: Telegram}}).Telegram?.WebApp;
const insideTelegram = Boolean(tg?.initData);
const root = document.querySelector<HTMLDivElement>('#app')!;
const staticDemo = document.documentElement.dataset.demo === 'pages';
const demoTelegramUser = staticDemo && insideTelegram ? tg?.initDataUnsafe?.user : undefined;
const demoTelegramName = [demoTelegramUser?.first_name,demoTelegramUser?.last_name]
  .filter(part => typeof part === 'string').join(' ').trim().slice(0,100);
const crm = location.pathname.endsWith('/crm') || (staticDemo && new URLSearchParams(location.search).get('screen') === 'crm');
const homeUrl = staticDemo ? './' : '/';
const query = new URLSearchParams(location.search);
const requested = query.get('screen');
let screen: Screen = requested === 'booking' || requested === 'profile' ? requested : 'home';
let data: Bootstrap;
const profileName = () => demoTelegramName || data.profile.name;
let date = '';
let month = '';
let branch = branches[0].id;
let master = '';
let service = services[0].id;
let step = 1;
let selected = 0;
let slots: Slot[] = [];
let fullDays = new Set<string>();
let slotVersion = 0;
let slotsLoading = false;
let slotError = '';
let notice = '';
let toast = '';
let toastTimer = 0;
let masterChosen = false;
let saving = false;
let spend = false;
let key = '';
let confirmed: Booking | undefined;
let crmRows: Booking[] = [];
let crmDate = '';
let crmMonth = '';
let crmBranch = '';
let crmKey = sessionStorage.getItem('forma-crm-key') ?? '';
let crmLoading = false;
let crmError = '';
let crmVersion = 0;
let team:Team | undefined;
let activeMaster = '';
let insights:ReturnType<typeof crmSummary> | undefined;
let moving:Booking | undefined;
let settings:CrmSettings | undefined;
let crmWait:Wait[] = [];
let crmLoad:ReturnType<typeof periodLoad> | undefined;
let loadFrom = '';
let loadTo = '';
let loadError = '';

const icons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-13 5h2m4 0h2"/>',
  scissors: '<circle cx="5.5" cy="6" r="2.5"/><circle cx="5.5" cy="18" r="2.5"/><path d="m8 7.5 13 12m-13-3L21 4m-9 8 2-2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  pin: '<path d="M20 10c0 5-8 11-8 11s-8-6-8-11a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  spark: '<path d="m12 2 2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  chart: '<path d="M4 4v16h16M8 16v-4m4 4V8m4 8v-6m4 6V5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};
const icon = (name: string) => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + icons[name] + '</svg>';
const safe = (value: string) => value.replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char] ?? char));
const trimPeriod = (value:string) => value.replace(/([^\.])\.$/, '$1');
const titleText = (value:string) => safe(trimPeriod(value.trimEnd()));
const sentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ru',{granularity:'sentence'}) : undefined;
const copyText = (value:string) => {
  const text = value.trimEnd();
  const single = sentences ? Array.from(sentences.segment(text)).length === 1 : !/[.!?]\s+\S/.test(text);
  return safe(single ? trimPeriod(text) : text);
};
const formatter = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('ru-RU', {...options, timeZone: 'Europe/Moscow'});
const clock = formatter({hour:'2-digit',minute:'2-digit'});
const fullDate = formatter({day:'numeric',month:'long',weekday:'short'});
const monthDate = formatter({month:'long'});
const pickedMaster = () => data.masters.find(item => item.id === master)!;
const activeServices = () => data.services.filter(item => item.active !== false);
const pickedService = () => activeServices().find(item => item.id === service) ?? activeServices()[0];
const branchName = (id: string) => branches.find(item => item.id === id)?.name ?? '';
const stateLabel = {confirmed:'Запланирована',completed:'Завершена',cancelled:'Отменена',no_show:'Не пришёл'};
const attendanceLabel = {pending:'Ожидает подтверждения',confirmed:'Клиент подтвердил',move_requested:'Клиент просит перенос'};
const message = (error: unknown) => error instanceof Error ? error.message : 'Попробуйте ещё раз';

async function api<T>(path: string, payload?: object): Promise<T> {
  if (staticDemo) {
    const { demoApi } = await import('./browser-demo.js');
    return demoApi(path, payload) as T;
  }
  let response: Response;
  try {
    response = await fetch(path, {
      method: payload ? 'POST' : 'GET', signal: AbortSignal.timeout(12_000),
      headers: {
        ...(payload ? {'Content-Type':'application/json'} : {}),
        ...(tg?.initData ? {Authorization:'tma ' + tg.initData} : {}),
        ...(crmKey && crm ? {'x-demo-crm-key':crmKey} : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
  } catch { throw new Error('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз'); }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Не удалось выполнить запрос');
  return result;
}

const tabs: [Screen, string, string][] = [
  ['home','Главная','home'], ['services','Услуги','scissors'], ['booking','Запись','calendar'], ['profile','Профиль','user'],
];

function navigation() {
  return '<nav class="nav" aria-label="Основное меню">' + tabs.map(([id, title, glyph]) =>
    '<button data-screen="' + id + '" ' + (screen === id ? 'aria-current="page"' : '') + '>' + icon(glyph) + title + '</button>').join('') + '</nav>';
}

function header(crmLinks = '', menuOpen = false) {
  return '<header class="top' + (crm ? ' crm-top' : '') + '"><button class="brand" data-screen="home" aria-label="НЕФОРМАТ, главная"><span class="brand-mark">' + icon('scissors') +
    '</span><span>НЕФОРМАТ<small>БАРБЕРШОП</small></span></button><div class="header-right">' +
    (crm ? '<span class="location crm-label">Панель управления</span><details class="crm-mobile-menu"' + (menuOpen ? ' open' : '') +
      '><summary aria-label="Меню разделов CRM">' + icon('menu') + '</summary><div class="crm-menu-panel">' + crmLinks + '</div></details>' :
      '<button class="location" data-action="location">' + icon('pin') + 'Москва</button><button class="avatar" data-screen="profile" aria-label="Личный кабинет">' +
      safe(profileName().slice(0, 1).toUpperCase()) + '</button>') + '</div></header>';
}

function serviceCard(item: typeof services[number]) {
  return '<button class="service-card" data-service="' + item.id + '">' +
    (servicePhoto(item,'service-thumb') || '<span class="tile-icon">' + safe(item.mark) + '</span>') +
    '<span><strong>' + titleText(item.name) + '</strong><small>' + copyText(item.description) + '</small></span>' +
    '<span class="service-price"><b>от ' + rub(item.prices[0]) + '</b><small>' + item.minutes + ' мин</small></span></button>';
}

const servicePhotos = new Set(['hair','beard','combo','machine']);

function servicePhoto(item:Service,className:string) {
  return servicePhotos.has(item.id) ? '<img class="' + className + '" src="./service-' + item.id +
    '.webp' + (item.id === 'hair' ? '?v=4' : item.id === 'beard' ? '?v=2' : '') + '" alt="" width="800" height="' +
    (item.id === 'hair' ? '450' : '550') + '" loading="lazy" decoding="async">' : '';
}

const masterPhotos = new Set(['anton','ilya','mark','denis']);
const stockMasterPhotos = ['stock-1','stock-2','stock-3'];

function masterPhoto(master:Master) {
  const hasPhoto = masterPhotos.has(master.id);
  const stockIndex = Array.from(master.id).reduce((sum,char) => sum + char.charCodeAt(0),0) % stockMasterPhotos.length;
  const photo = hasPhoto ? master.id : stockMasterPhotos[stockIndex];
  return '<img class="master-photo" src="./master-' + photo +
    '.webp" alt=""' + (hasPhoto ? '' : ' title="Стоковый портрет"') + ' width="40" height="40" decoding="async">';
}

function visibleOffers() {
  const first = !data.bookings.some(row => row.status !== 'cancelled');
  return data.offers.filter(offer => (!offer.first || first) && (!offer.service || activeServices().some(item => item.id === offer.service)) &&
    Array.from({length:31},(_,index) => dateKey(timestamp(data.today) + index * DAY)).some(day => offerAvailable(offer,day)));
}

const offerPeriod = (offer:Offer) => offer.annual ? '15 ДЕКАБРЯ — 10 ЯНВАРЯ' :
  [offer.from ? 'с ' + fullDate.format(timestamp(offer.from)) : '',offer.until ? 'до ' + fullDate.format(timestamp(offer.until)) : ''].filter(Boolean).join(' ') ||
  (offer.first ? 'Первый визит' : 'Акция');

function offerCards(offers = visibleOffers()) {
  return offers.map(offer => `<button class="winter-card ${offer.first ? 'first-offer' : ''}" data-offer="${offer.id}"><span>
    <span class="eyebrow">${safe(offerPeriod(offer))}</span><strong>${titleText(offer.name)}</strong><small>${copyText(offer.description)}</small></span>${icon('right')}</button>`).join('');
}

function home() {
  const offers = visibleOffers();
  const featured = offers.find(offer => offer.id === 'winter') ?? offers[0];
  return `<section class="hero">
    <div class="hero-inner"><div><span class="eyebrow hero-label"><i></i> МОСКВА · БАРБЕРШОП</span>
        <h1>СТРИЖКА<br>С <em>ХАРАКТЕРОМ</em></h1>
        <p>Мужские стрижки, борода и уход<br>Два филиала в центре Москвы</p>
        <button class="primary" data-action="start">${icon('calendar')} Записаться на стрижку</button></div>
      ${featured ? '<div class="hero-offer">' + offerCards([featured]) + '</div>' : ''}
    </div>
  </section>
  <div class="feature-row">
    ${offerCards(offers.filter(offer => offer !== featured))}
    <button class="club-card" data-screen="profile"><span class="tile-icon">${icon('spark')}</span><span class="club-copy"><strong>Бонусы за визиты</strong><small>Ваш баланс</small></span><span class="club-value">${data.profile.balance}<small>бонусов</small></span>${icon('right')}</button>
  </div>
  <section class="popular"><div class="section-head"><h2>Популярные услуги</h2><button class="text-button" data-screen="services">Весь каталог ${icon('right')}</button></div>
  <div class="service-grid">${activeServices().slice(0, 2).map(serviceCard).join('')}</div></section>`;
}

function catalog() {
  return `<section class="page-head compact-heading"><h1>Услуги</h1><p>Стоимость зависит от категории мастера</p></section>
    <div class="catalog-grid">${activeServices().map(item => `<article class="panel catalog-card">${servicePhoto(item,'catalog-photo') || '<span class="tile-icon">' + safe(item.mark) + '</span>'}
      <h2>${titleText(item.name)}</h2><p>${copyText(item.description)}</p><small class="muted">${item.minutes} мин</small>
      <dl>${tiers.map((tier, index) => '<div><dt>' + tier + '</dt><dd>' + rub(item.prices[index]) + '</dd></div>').join('')}</dl>
      <button class="primary" data-service="${item.id}">Выбрать услугу</button></article>`).join('')}</div>
    ${visibleOffers().map(offer => `<section class="panel promo" id="offer-${offer.id}"><span class="eyebrow">${safe(offerPeriod(offer))}</span>
      <h2>${titleText(offer.name)}</h2><p>${copyText(offer.description)}</p>
      <button class="primary" ${offer.service ? 'data-service="' + offer.service + '"' : 'data-action="start"'}>Выбрать время</button></section>`).join('')}`;
}

function priceBreakdown(price: Parameters<typeof priceLines>[0], totalLabel: string) {
  return '<dl class="price-breakdown">' + priceLines(price).map(line =>
    '<div class="price-' + line.kind + '"><dt>' + safe(line.label) + '</dt><dd>' + line.amount + '</dd></div>').join('') +
    '<div class="total"><dt>' + totalLabel + '</dt><dd>' + rub(price.price) + '</dd></div></dl>';
}

function visit(item: Booking, admin = false) {
  const svc = data.services.find(entry => entry.id === item.service);
  const employee = data.masters.find(entry => entry.id === item.master);
  const actions = item.status === 'confirmed' ? (admin && item.end <= Date.now() ?
    '<button class="secondary" data-complete="' + item.id + '">Завершить</button>' +
    '<button class="text-button" data-no-show="' + item.id + '">Не пришёл</button>' : '') +
    (admin && item.start > Date.now() ? '<button class="secondary" data-move="' + item.id + '">Перенести</button>' : '') +
    (admin || item.start > Date.now() ? '<button class="text-button" data-cancel="' + item.id + '">Отменить</button>' : '') : '';
  return `<article class="visit"><div><span class="eyebrow">${fullDate.format(item.start)} · ${clock.format(item.start)} МСК</span>
    <h3>${admin ? safe(item.service_name ?? svc?.name ?? 'Визит') : titleText(item.service_name ?? svc?.name ?? 'Визит')}</h3>
    <p class="visit-master">${!admin && employee ? masterPhoto(employee) : ''}<span>${safe(employee?.name ?? '')} · ${branchName(item.branch)}${admin ? ' · ' + safe(item.name) : ''} · до ${clock.format(item.end)}</span></p>
    <small>${stateLabel[item.status]}${item.status === 'completed' ? ' · начислено ' + item.earned + ' бонусов' : ''}</small>
    ${item.status === 'confirmed' ? '<span class="crm-badge">' + attendanceLabel[item.attendance ?? 'pending'] + '</span>' : ''}
    ${priceBreakdown(item, item.status === 'confirmed' ? 'К оплате в барбершопе' : 'Итог по записи')}</div>
    <div class="visit-actions">${actions}${!admin && svc?.active !== false && svc ? '<button class="secondary" data-repeat="' + item.id + '">Повторить</button>' : ''}
      ${!admin && item.status === 'confirmed' && item.start > Date.now() ?
        '<button class="secondary" data-attend="' + item.id + '" data-attend-action="confirmed">Подтвердить визит</button><button class="text-button" data-attend="' + item.id + '" data-attend-action="move_requested">Запросить перенос</button>' : ''}
    </div></article>`;
}

function inviteLink() {
  const url = new URL(homeUrl,location.href);
  if (data.botUsername) return new URL('https://t.me/' + data.botUsername + '?startapp=ref_' + data.referral.code).href;
  if (!data.demo) return '';
  url.searchParams.set('ref',data.referral.code);
  return url.href;
}

function referralCard() {
  const reward = data.referral;
  const link = inviteLink();
  return `<section class="panel referral-card"><span class="eyebrow">Бонусы за рекомендацию</span>
    <h2>Приведи друга</h2>
    <div class="referral-rewards"><div><strong>+${referralReward.inviter.toLocaleString('ru')}</strong><small>бонусов вам</small></div>
    <div><strong>+${referralReward.friend}</strong><small>бонусов другу</small></div></div>
    <p>Пусть друг откроет приглашение до первой записи. Бонусы начислятся после его первого завершённого визита</p>
    ${reward.invited ? '<p class="referral-progress">Приглашений принято: ' + reward.invited + ' · Бонусных визитов: ' + reward.rewarded + '</p>' : ''}
    <label class="invite-link">${link ? 'Ваша ссылка' : 'Ваш код приглашения'}<input readonly id="invite-link" value="${safe(link || reward.code)}"></label>
    <div class="referral-actions"><button class="primary" data-action="copy-invite">${link ? 'Скопировать ссылку' : 'Скопировать код'}</button>
    ${staticDemo ? '<a class="secondary" target="_blank" rel="noopener" href="' + safe(link) + '">Открыть как друг</a>' : ''}</div>
    <span class="referral-copy-status" role="status"></span>
    ${reward.joined ? '<p class="referral-progress">' + (reward.joined === 'pending' ? 'Вы приняли приглашение · Бонусы после первого визита' :
      'Бонусы за первый визит по приглашению начислены') + '</p>' : !data.bookings.some(row => row.status !== 'cancelled') ?
      '<details><summary>Есть приглашение от друга?</summary><form id="referral-claim" class="crm-form"><label>Код приглашения<input name="code" required maxlength="32" autocomplete="off" autocapitalize="off"></label><button class="secondary">Принять приглашение</button></form></details>' : ''}
    ${staticDemo ? '<small class="muted">В демо приглашение работает в этом браузере</small>' : ''}</section>`;
}

function profile() {
  const level = data.profile.visits >= 5 ? 'Постоянный · 10%' : data.profile.visits >= 2 ? 'Свой · 7%' : 'Участник · 5%';
  return `<section class="page-head compact-heading"><span class="eyebrow">ЛИЧНЫЙ КАБИНЕТ</span><h1>${safe(profileName())}</h1></section>
    <div class="profile-benefits">${offerCards()}
      <section class="panel membership"><span class="eyebrow">Бонусы за визиты</span><h2>${data.profile.balance} бонусов</h2><p>${level} · ${data.profile.visits} завершённых визитов</p>
      <small>1 бонус = 1 ₽. Оплачивайте бонусами до 30% визита в любом филиале. Кешбэк начисляется после визита на оплаченную сумму.</small></section>
      ${referralCard()}</div>
    <details class="panel profile-contacts"><summary>Контакты</summary>
      <form id="client-contact" class="crm-form"><label>Телефон<input name="phone" type="tel" maxlength="30" value="${safe(data.contact.phone)}"></label>
      <label>Город<input name="city" maxlength="80" value="${safe(data.contact.city)}"></label><button class="secondary">Сохранить контакты</button></form></details>
    ${data.wait.some(row => ['waiting','offered'].includes(row.state)) ? '<section class="panel profile-contacts"><h2>Лист ожидания</h2>' +
      data.wait.filter(row => ['waiting','offered'].includes(row.state)).map(row =>
        '<div class="wait-entry"><strong>' + safe(data.services.find(item => item.id === row.service)?.name ?? 'Услуга') + ' · ' + fullDate.format(timestamp(row.date)) + '</strong>' +
        (row.start ? '<button class="secondary" data-wait-book="' + row.id + '">Посмотреть окно</button>' : '<small>Ожидаем свободное время</small>') +
        '<button class="text-button" data-wait-cancel="' + row.id + '">Убрать из ожидания</button></div>').join('') + '</section>' : ''}
    <section class="popular"><div class="section-head"><h2>Мои записи</h2><button class="text-button" data-action="start">Новая запись</button></div>
      ${data.bookings.length ? data.bookings.map(item => visit(item)).join('') : '<div class="panel empty">Здесь появятся предстоящие визиты и история записей</div>'}</section>`;
}

function calendar(admin = false) {
  const visibleMonth = admin ? crmMonth : month;
  const chosen = admin ? crmDate : date;
  const first = timestamp(visibleMonth + '-01');
  const weekday = (new Date(first + 3 * 3_600_000).getUTCDay() + 6) % 7;
  const next = dateKey(first + 32 * DAY).slice(0, 7);
  const previous = dateKey(first - DAY).slice(0, 7);
  const days = [];
  for (let index = 0; index < weekday; index++) days.push('<span></span>');
  for (let value = first; dateKey(value).slice(0, 7) === visibleMonth; value += DAY) {
    const day = dateKey(value);
    const unavailable = !admin && fullDays.has(day);
    days.push('<button data-date="' + day + '" class="' + (unavailable ? 'no-windows' : '') + '" aria-label="' + fullDate.format(value) +
      (unavailable ? ', нет свободных окон' : '') + '" ' + (day === chosen ? 'aria-pressed="true" ' : 'aria-pressed="false" ') +
      (!admin && (day < data.today || day > data.last) ? 'disabled' : '') + '>' + Number(day.slice(-2)) + '</button>');
  }
  return `<section class="panel calendar"><div class="calendar-head"><h2>${monthDate.format(first)} ${visibleMonth.slice(0,4)}</h2><div>
    <button class="square" aria-label="Предыдущий месяц" data-month="${previous}" ${!admin && month <= data.today.slice(0, 7) ? 'disabled' : ''}>${icon('left')}</button>
    <button class="square" aria-label="Следующий месяц" data-month="${next}" ${!admin && month >= data.last.slice(0, 7) ? 'disabled' : ''}>${icon('right')}</button></div></div>
    <div class="days">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(item => '<small>' + item + '</small>').join('')}${days.join('')}</div>
    ${!admin ? '<small class="muted">Заштрихованные дни без свободных окон для этой услуги</small>' : ''}</section>`;
}

function booking() {
  if (confirmed) return `<section class="panel success"><span class="tile-icon">${icon('check')}</span><h1>Вы записаны</h1>
    <p>${fullDate.format(confirmed.start)} · ${clock.format(confirmed.start)} МСК</p>${visit(confirmed)}
    <button class="primary" data-screen="profile">Мои записи</button></section>`;
  const first = !data.bookings.some(item => item.status !== 'cancelled');
  const chosenService = pickedService();
  if (!chosenService) return '<div class="panel empty">Активных услуг пока нет</div>';
  const offer = quote(chosenService,pickedMaster(),date,data.profile.visits,data.profile.balance,first,data.offers);
  const promotion = discountOffer(data.offers,chosenService.id,date,first);
  const used = spend ? offer.maxBonus : 0;
  const due = offer.price - used;
  const picker = `<section class="panel picker">
    <label>Выбери филиал<select id="branch">${branches.map(item => '<option value="' + item.id + '" ' + (branch === item.id ? 'selected' : '') + '>' + item.address + '</option>').join('')}</select></label>
    <label>Выбери услугу<select id="service">${activeServices().map(item => '<option value="' + item.id + '" ' + (service === item.id ? 'selected' : '') + '>' + titleText(item.name) + '</option>').join('')}</select></label>
    <fieldset><legend>Мастер</legend>${data.masters.filter(item => item.branch === branch).map(item =>
      `<button class="choice" aria-pressed="${item.id === master}" data-master="${item.id}"><span class="master-label">${masterPhoto(item)}<span><strong>${safe(item.name)}</strong><small>${tiers[item.tier]}</small></span></span><b>${rub(chosenService.prices[item.tier])}</b></button>`).join('')}</fieldset></section>`;
  const freeSlots = slots.filter(slot => slot.status === 'free');
  const blockedStarts = slots.filter(slot => slot.status === 'busy');
  const timetable = `<section class="panel times" id="visit-time"><h2>Время визита</h2><p>${fullDate.format(timestamp(date))} · Москва · ${chosenService.minutes} мин</p>
    ${slotsLoading ? '<div role="status" class="empty">Проверяем свободное время…</div>' :
      slotError ? '<div role="alert" class="error">' + safe(slotError) + ' <button class="text-button" data-action="retry-slots">Повторить</button></div>' :
      '<div class="slots">' + freeSlots.map(slot => '<button data-slot="' + slot.start + '" aria-pressed="' + (slot.start === selected) + '">' +
        clock.format(slot.start) + '<small>до ' + clock.format(slot.end) + '</small></button>').join('') + '</div>' +
      (!freeSlots.length ? '<p class="muted">Нет окон нужной длительности. Выберите другой день.</p>' : '') +
      (blockedStarts.length ? '<details class="unavailable-times"><summary>Занято или недостаточно времени</summary><p>' +
        blockedStarts.map(slot => clock.format(slot.start)).join(' · ') + '</p></details>' : '')}
    ${!slotError && !slotsLoading ? '<details class="wait-join"><summary>Встать в лист ожидания</summary><form id="join-wait" class="crm-form">' +
      '<p>Укажите удобный интервал. Если окно освободится, бот предложит записаться.</p><div class="shift-fields">' +
      '<label>Не раньше<input type="time" name="from" value="10:00" required></label><label>Не позже<input type="time" name="until" value="21:00" required></label></div>' +
      '<button class="secondary">Добавить в лист ожидания</button></form></details>' : ''}</section>`;
  return `<section class="page-head booking-heading"><h1>Ваш визит</h1>
    <div class="step-row"><button data-action="edit" ${step === 1 ? 'aria-current="step"' : ''}>Филиал и мастер</button><span>·</span><button data-action="next" ${step === 2 ? 'aria-current="step"' : ''}>Дата и время</button></div></section>
    <div class="booking-grid${step === 2 ? ' booking-timing' : ''}">${step === 1 ? picker : '<div class="schedule">' + calendar() + timetable + '</div>'}
      <aside class="panel summary" id="booking-summary"><div class="summary-service"><div><span class="eyebrow">ВАША ЗАПИСЬ</span><h2>${titleText(chosenService.name)}</h2></div>
      ${servicePhoto(chosenService,'summary-photo')}</div>
      <p class="visit-master">${masterPhoto(pickedMaster())}<span>${safe(pickedMaster().name)} · ${branchName(branch)}</span></p><p>${chosenService.minutes} мин${selected ? ' · ' + fullDate.format(selected) + ', ' + clock.format(selected) : ''}</p>
      ${step === 1 ? '<div class="total"><span>Полная стоимость</span><strong>' + rub(offer.listPrice) + '</strong></div>' :
        priceBreakdown({list_price:offer.listPrice,discount:offer.discount,first_discount:Number(promotion?.first === true),
          offer_name:promotion && !['first','winter'].includes(promotion.id) ? promotion.name : null, used,price:due}, 'К оплате в барбершопе')}
      ${step === 2 && offer.maxBonus ? '<label class="bonus-switch"><input type="checkbox" id="spend" ' + (spend ? 'checked' : '') + '> Списать ' + offer.maxBonus + ' бонусов</label>' : ''}
      ${step === 2 ? '<small class="muted">+' + Math.floor(due * offer.rate) + ' бонусов после визита</small>' : ''}
      <button class="primary" data-action="${step === 1 ? 'next' : 'confirm'}" ${saving || (step === 2 && (!selected || slotsLoading)) ? 'disabled' : ''}>${step === 1 ? 'Выбрать дату и время' : saving ? 'Подтверждаем…' : 'Подтвердить запись'}</button>
      </aside></div>`;
}

function branchFilter() {
  return settings?.access.role !== 'master' ? '<label>Филиал<select id="crm-branch" name="branch">' +
      (settings?.access.role !== 'admin' ? '<option value="">Все филиалы</option>' : '') +
      branches.filter(item => settings?.access.role !== 'admin' || item.id === settings.access.branch)
        .map(item => '<option value="' + item.id + '" ' + (crmBranch === item.id ? 'selected' : '') + '>' + item.name + '</option>').join('') + '</select></label>' : '';
}

function crmFilters(showDate:boolean, showBranch:boolean) {
  return `<div class="panel crm-filters">
    ${showDate ? '<label>Дата<input type="date" id="crm-date" value="' + crmDate + '"></label>' : ''}
    ${showBranch ? branchFilter() : ''}
    <button class="secondary" data-action="crm-refresh">Обновить</button></div>`;
}

function loadFilters() {
  return `<form id="load-filters" class="panel crm-filters">
    <label>С<input type="date" name="from" value="${safe(loadFrom)}" required></label>
    <label>По<input type="date" name="to" value="${safe(loadTo)}" required></label>
    ${branchFilter()}<button class="primary" type="submit">Показать</button>
    <button class="secondary" type="button" data-action="load-month">Текущий месяц</button></form>`;
}

function crmContent(section:ReturnType<typeof currentCrmSection>['id']) {
  if (crmLoading) return '<div class="panel empty" role="status">Загружаем данные…</div>';
  if (crmError) return '<div class="panel error" role="alert">' + safe(crmError) +
    (data.demo ? '<form id="crm-key"><label>Ключ доступа к CRM<input type="password" name="key" required></label><button class="secondary">Войти</button></form>' : '') +
    '<button class="text-button" data-action="crm-refresh">Повторить</button></div>';
  if (!team || !insights || !settings) return '';
  if (section === 'services') return serviceEditor(settings.services);
  if (section === 'offers') return offerEditor(settings.offers,settings.services);
  if (section === 'roles') return permissions(settings,team);
  if (section === 'journal') return crmFilters(false,false) + journal(settings.audit);
  if (section === 'wait') return crmFilters(false,false) + waitList(crmWait,team,settings.services);
  if (section === 'load') return loadFilters() + (loadError ? '<div class="panel error" role="alert">' + safe(loadError) + '</div>' : crmLoad ? loadTable(crmLoad) : '');
  if (section === 'masters') return crmMasters(team,activeMaster,settings.access.role === 'admin' ? settings.access.branch : undefined);
  if (section === 'schedule') {
    if (!team.masters.length) return '<div class="panel empty">Сначала добавьте мастера.</div>';
    const schedule = crmSchedule(team,activeMaster,crmDate);
    return '<div class="crm-grid">' + calendar(true) + '<div>' + crmFilters(true,false) +
      (settings.access.role === 'master' ? '<fieldset disabled>' + schedule + '</fieldset>' : schedule) + '</div></div>';
  }
  if (section === 'clients') return crmFilters(false,true) + crmClients(insights);
  if (section === 'analytics') return crmFilters(false,true) + crmInsights(insights);
  return '<div class="crm-grid">' + calendar(true) + '<section>' + crmFilters(true,true) +
    (team.masters.length ? crmBookingForm(team,activeMaster,crmDate,moving,data.today,data.last,settings.services) : '') +
    (crmRows.length ? crmRows.map(item => visit(item,true)).join('') : '<div class="panel empty">На выбранную дату записей нет.</div>') +
    '</section></div>';
}

function crmNavigation() {
  const section = currentCrmSection();
  const inMasters = masterSections.includes(section.id);
  const navLinks = visibleCrmSections().filter(item => item.id !== 'load' &&
    (item.id !== 'schedule' || settings?.access.role === 'master')).map(item => {
    const grouped = masterSections.includes(item.id);
    const active = grouped ? inMasters : section.id === item.id;
    return '<a href="#crm-' + item.id + '" ' + (active ? 'aria-current="page"' : '') + '>' +
      icon(grouped ? 'scissors' : item.icon) + (grouped ? 'Мастера' : item.label) + '</a>';
  }).join('');
  return '<nav aria-label="Разделы CRM">' + navLinks + '</nav>' +
    (data.demo ? '<a class="crm-exit" href="' + homeUrl + '">Клиентское приложение</a>' : '');
}

function crmPage(links:string) {
  const section = currentCrmSection();
  const inMasters = masterSections.includes(section.id);
  const tabs = inMasters ? '<nav class="crm-master-tabs" aria-label="Работа мастеров">' +
    masterSections.map(id => visibleCrmSections().find(item => item.id === id)).filter(item => item !== undefined)
      .map(item => '<a href="#crm-' + item.id + '" ' + (section.id === item.id ? 'aria-current="page"' : '') + '>' +
        (item.id === 'masters' ? 'Команда' : item.label) + '</a>').join('') + '</nav>' : '';
  return `<div class="crm-layout">
    <aside class="crm-sidebar">${links}</aside>
    <div class="crm-workspace"><header class="page-head crm-heading"><span class="eyebrow">НЕФОРМАТ CRM${settings ? ' · ' + roleName[settings.access.role] : ''}</span>
      <h1 id="crm-heading" tabindex="-1">${inMasters ? 'Мастера' : section.title}</h1>
      ${section.id === 'appointments' || section.id === 'schedule' ? '<p>Время указано по Москве.</p>' : ''}</header>
    ${tabs}${noticeBanner()}${crmContent(section.id)}</div></div>`;
}

function noticeBanner() {
  return notice ? '<div class="notice" role="status">' + (crm ? safe(notice) : copyText(notice)) +
    '<button data-action="dismiss" aria-label="Закрыть сообщение">×</button></div>' : '';
}

function toastBanner() {
  return '<div class="toast-region" role="status" aria-live="polite">' +
    (toast ? '<p>' + copyText(toast) + '</p>' : '') + '</div>';
}

function showToast(text:string) {
  toast = text;
  const region = root.querySelector('.toast-region');
  if (region) region.innerHTML = '<p>' + copyText(text) + '</p>';
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast = '';
    root.querySelector('.toast-region')?.replaceChildren();
  },5200);
}

function revealBooking(id:'booking-summary'|'visit-time') {
  requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (!target || screen !== 'booking') return;
    const position = target.getBoundingClientRect();
    if (position.top >= 12 && position.bottom <= window.innerHeight - 86) return;
    target.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  });
}

function native() {
  if (!tg || !insideTelegram) return;
  if (crm || screen === 'home') tg.BackButton.hide(); else tg.BackButton.show();
  if (crm || screen !== 'booking' || confirmed || !activeServices().length) { tg.MainButton.hide(); return; }
  tg.MainButton.setText(step === 1 ? 'Выбрать дату и время' : 'Подтвердить запись');
  if (step === 2 && !selected) { tg.MainButton.hide(); return; }
  tg.MainButton.show();
  if (saving) tg.MainButton.showProgress();
  else { tg.MainButton.hideProgress(); tg.MainButton.enable(); }
}

function render() {
  const links = crm ? crmNavigation() : '';
  const menuOpen = root.querySelector<HTMLDetailsElement>('.crm-mobile-menu')?.open;
  const content = crm ? crmPage(links) : ({home, services:catalog, booking, profile})[screen]();
  root.classList.toggle('home-screen', !crm && screen === 'home');
  root.innerHTML = header(links,menuOpen) + '<main id="main" class="main ' + (crm ? 'crm-main' : insideTelegram ? 'telegram' : '') + '">' +
    (crm ? '' : noticeBanner()) +
    content + '</main>' + (crm ? '' : navigation() + toastBanner());
  native();
  if (crm) void loadManualSlots();
}

function go(target: Screen) {
  screen = target;
  notice = '';
  if (target === 'booking' && confirmed) { confirmed = undefined; step = 1; resetSelection(); }
  render();
  window.scrollTo(0, 0);
}
function resetSelection() { selected = 0; key = ''; }

function start(svc?: string, item?: Booking) {
  confirmed = undefined;
  spend = false;
  masterChosen = Boolean(item);
  resetSelection();
  service = activeServices().find(entry => entry.id === (svc ?? item?.service ?? service))?.id ?? activeServices()[0]?.id ?? '';
  if (item && data.masters.some(person => person.id === item.master)) { master = item.master; branch = item.branch; }
  step = item ? 2 : 1;
  go('booking');
  if (step === 2 && service) void loadSlots();
}

async function loadSlots(preserve = false, showTimes = false) {
  const version = ++slotVersion;
  if (!preserve) resetSelection();
  slotsLoading = true;
  slotError = '';
  render();
  try {
    const [result,unavailable] = await Promise.all([
      api<Slot[]>('/api/slots?' + new URLSearchParams({date,master,service})),
      api<string[]>('/api/calendar?' + new URLSearchParams({master,service})),
    ]);
    if (version === slotVersion) {
      slots = result; fullDays = new Set(unavailable);
      if (selected && !result.some(slot => slot.start === selected && slot.status === 'free')) resetSelection();
    }
  } catch (error) { if (version === slotVersion) slotError = message(error); }
  finally {
    if (version === slotVersion) {
      slotsLoading = false;
      render();
      if (showTimes) revealBooking('visit-time');
    }
  }
}

async function loadCrm() {
  const version = ++crmVersion;
  crmLoading = true;
  crmError = '';
  render();
  try {
    const [rows,configuration,summary,nextSettings,waitData,load] = await Promise.all([
      api<Booking[]>('/api/crm/bookings?' + new URLSearchParams({date:crmDate,branch:crmBranch})),
      api<Team>('/api/crm/team'),
      api<ReturnType<typeof crmSummary>>('/api/crm/summary?' + new URLSearchParams({branch:crmBranch})),
      api<CrmSettings>('/api/crm/settings'),
      api<Wait[]>('/api/crm/wait'),
      api<ReturnType<typeof periodLoad>>('/api/crm/load?' + new URLSearchParams({from:loadFrom,to:loadTo,branch:crmBranch}))
        .then(report => ({report,error:''})).catch(error => ({report:undefined,error:message(error)})),
    ]);
    if (version === crmVersion) {
      crmRows = rows; team = configuration; insights = summary; data.masters = configuration.masters;
      settings = nextSettings; crmWait = waitData; crmLoad = load.report; loadError = load.error; data.services = settings.services;
      if (settings.access.role === 'admin') crmBranch = settings.access.branch;
      if (!configuration.masters.some(item => item.id === activeMaster)) activeMaster = configuration.masters[0]?.id ?? '';
    }
  } catch (error) { if (version === crmVersion) crmError = message(error); }
  finally { if (version === crmVersion) { crmLoading = false; render(); } }
}

async function loadManualSlots() {
  const form = root.querySelector<HTMLFormElement>('#manual-booking');
  if (!form) return;
  const start = form.elements.namedItem('start') as HTMLSelectElement;
  const submit = form.querySelector<HTMLButtonElement>('button')!;
  const params = new FormData(form);
  const day = String(params.get('move-date') ?? crmDate);
  const selection = new URLSearchParams(moving ? {date:day,id:moving.id} :
    {date:day,master:String(params.get('master')),service:String(params.get('service'))});
  form.dataset.availability = selection.toString();
  submit.disabled = true;
  if (!moving && !params.get('service')) { start.innerHTML = '<option value="">Активных услуг пока нет</option>'; return; }
  start.innerHTML = '<option value="">Проверяем расписание…</option>';
  if (day < data.today || day > data.last) {
    start.innerHTML = '<option value="">Выберите дату в пределах ближайших 30 дней</option>';
    return;
  }
  try {
    const rows = await api<Slot[]>((moving ? '/api/crm/move-slots?' : '/api/crm/manual-slots?') + selection);
    if (!form.isConnected || form.dataset.availability !== selection.toString()) return;
    const free = rows.filter(row => row.status === 'free');
    start.innerHTML = free.map(row => '<option value="' + row.start + '">' + clock.format(row.start) + '–' + clock.format(row.end) + '</option>').join('') ||
      '<option value="">Свободных окон нет</option>';
    submit.disabled = !free.length;
  } catch (error) {
    if (form.isConnected) start.innerHTML = '<option value="">' + escapeHtml(message(error)) + '</option>';
  }
}

async function saveCrmForm(form:HTMLFormElement) {
  if (saving) return;
  const values = new FormData(form);
  const text = (name:string) => String(values.get(name) ?? '');
  const submit = form.querySelector<HTMLButtonElement>('button')!;
  saving = true;
  submit.disabled = true;
  try {
    if (form.id === 'create-master') {
      const added = await api<Master>('/api/crm/masters',{name:text('name'),branch:text('branch'),tier:Number(text('tier'))});
      activeMaster = added.id;
      notice = 'Мастер добавлен. Назначьте ему смену или недельный график';
    }
    if (form.id === 'date-shift') {
      await api('/api/crm/shift',{master:activeMaster,kind:'date',date:crmDate,useWeekly:text('mode') === 'week',
        shift:text('mode') === 'off' ? null : shiftValues(values,'date')});
      notice = 'Смена сохранена. Свободное время пересчитано';
    }
    if (form.id === 'weekly-shift') {
      await api('/api/crm/shift',{master:activeMaster,kind:'week',week:Array.from({length:7},(_, index) =>
        values.has('enabled-' + index) ? shiftValues(values,String(index)) : null)});
      notice = 'Недельный график сохранён';
    }
    if (form.id === 'cycle-shift') {
      await api('/api/crm/shift',{master:activeMaster,kind:'cycle',anchor:text('anchor'),shift:shiftValues(values,'cycle')});
      notice = 'График 2/2 сохранён';
    }
    if (form.id === 'manual-booking') {
      if (moving) {
        await api('/api/crm/move',{id:moving.id,date:text('move-date'),start:Number(text('start'))});
        crmDate = text('move-date'); crmMonth = crmDate.slice(0,7); moving = undefined;
        notice = 'Запись перенесена. Клиентский календарь обновлён';
      } else {
        const id = form.dataset.requestId ??= crypto.randomUUID();
        await api('/api/crm/manual',{name:text('name'),phone:text('phone'),city:text('city'),master:text('master'),
          service:text('service'),date:crmDate,start:Number(text('start')),requestId:id});
        notice = 'Запись создана. Это время занято в клиентском календаре';
      }
    }
    await loadCrm();
  } catch (error) {
    let feedback = form.querySelector<HTMLParagraphElement>('[role="alert"]');
    if (!feedback) { feedback = document.createElement('p'); feedback.className = 'error'; feedback.setAttribute('role','alert'); form.append(feedback); }
    feedback.textContent = message(error);
  } finally { saving = false; if (submit.isConnected) submit.disabled = false; }
}

async function reserve() {
  if (saving || slotsLoading || !selected || confirmed) return;
  const chosen = selected;
  saving = true;
  notice = '';
  key ||= crypto.randomUUID();
  render();
  try {
    const item = await api<Booking>('/api/bookings', {master, service, date, start: chosen, requestId:key, spend});
    confirmed = item;
    data.bookings = [item, ...data.bookings.filter(row => row.id !== item.id)];
    data.wait = data.wait.map(row => row.date === date && row.service === service &&
      (row.state === 'waiting' || row.state === 'offered') ? {...row,state:'booked'} : row);
    data.profile.balance -= item.used;
    tg?.HapticFeedback?.notificationOccurred('success');
    window.scrollTo(0, 0);
  } catch (error) {
    notice = message(error);
    tg?.HapticFeedback?.notificationOccurred('error');
    if (notice.includes('недоступно')) await loadSlots();
  } finally { saving = false; render(); }
}

function confirmAction(text: string) {
  return new Promise<boolean>(resolve => {
    if (insideTelegram && tg?.isVersionAtLeast('6.2') && tg.showConfirm) tg.showConfirm(text, resolve);
    else resolve(window.confirm(text));
  });
}

async function changeStatus(id: string, action: 'completed' | 'cancelled' | 'no_show') {
  if (saving) return;
  saving = true;
  try {
    if (!await confirmAction(action === 'completed' ? 'Отметить визит завершённым и начислить бонусы?' :
      action === 'no_show' ? 'Отметить, что клиент не пришёл?' : 'Отменить эту запись?')) return;
    if (crm) {
      await api('/api/crm/status', {id, action});
      await loadCrm();
    } else {
      const updated = await api<Booking>('/api/bookings/' + id + '/cancel', {});
      const previous = data.bookings.find(item => item.id === id);
      if (previous?.status === 'confirmed') data.profile.balance += updated.used;
      data.bookings = data.bookings.map(item => item.id === id ? updated : item);
      if (confirmed?.id === id) {
        confirmed = undefined;
        screen = 'profile';
      }
    }
    notice = action === 'completed' ? 'Визит завершён, бонусы начислены' : action === 'no_show' ? 'Неявка отмечена' : 'Запись отменена';
  } catch (error) { notice = message(error); }
  finally { saving = false; render(); }
}

async function saveExtraForm(form:HTMLFormElement) {
  if (saving) return;
  const values = new FormData(form);
  const text = (name:string) => String(values.get(name) ?? '');
  const submit = form.querySelector<HTMLButtonElement>('button')!;
  saving = true; submit.disabled = true;
  try {
    const kind = form.dataset.crmEditor;
    if (kind === 'services') {
      await api('/api/crm/services',{id:text('id'),name:text('name'),description:text('description'),minutes:Number(text('minutes')),
        price:Number(text('price')),leadPrice:Number(text('leadPrice')),active:values.has('active')});
      notice = 'Услуга сохранена'; await loadCrm();
    } else if (kind === 'offers') {
      await api('/api/crm/offers',{id:text('id'),name:text('name'),description:text('description'),service:text('service'),
        percent:Number(text('percent')),cashback:Number(text('cashback')),from:text('from'),until:text('until'),
        annual:values.has('annual'),cashbackAll:values.has('cashbackAll'),first:values.has('first'),active:values.has('active')});
      notice = 'Акция сохранена'; await loadCrm();
    } else if (kind === 'roles') {
      await api('/api/crm/roles',{id:text('id'),role:text('role'),branch:text('branch'),master:text('master')});
      notice = 'Доступ сохранён'; await loadCrm();
    } else if (form.id === 'join-wait') {
      const row = await api<Wait>('/api/wait',{date,master,service,from:text('from'),until:text('until')});
      data.wait = [row,...data.wait.filter(item => item.id !== row.id)];
      notice = 'Вы добавлены в лист ожидания'; render();
    } else if (form.id === 'client-contact') {
      data.contact = await api<Contact>('/api/profile/contact',{phone:text('phone'),city:text('city')});
      notice = 'Контакты сохранены'; render();
    }
  } catch (error) {
    let feedback = form.querySelector<HTMLElement>('[role="alert"]');
    if (!feedback) { feedback = document.createElement('p'); feedback.className = 'error'; feedback.setAttribute('role','alert'); form.append(feedback); }
    feedback.textContent = message(error);
  } finally { saving = false; if (submit.isConnected) submit.disabled = false; }
}

async function toggleCatalog(kind:'service'|'offer',id:string) {
  if (saving || !settings) return;
  const service = kind === 'service' ? settings.services.find(item => item.id === id) : undefined;
  const offer = kind === 'offer' ? settings.offers.find(item => item.id === id) : undefined;
  if (!service && !offer) return;
  saving = true;
  try {
    if (service) await api('/api/crm/services',{...service,price:service.prices[0],leadPrice:service.prices[1],active:service.active === false});
    if (offer) await api('/api/crm/offers',{...offer,active:!offer.active,cashbackAll:offer.cashbackAll ?? offer.id === 'winter'});
    notice = 'Видимость обновлена';
    await loadCrm();
  } catch (error) { notice = message(error); }
  finally { saving = false; render(); }
}

async function closeWait(id:string,admin:boolean) {
  if (saving) return;
  saving = true;
  try {
    await api(admin ? '/api/crm/wait' : '/api/wait/cancel',{id});
    if (admin) await loadCrm();
    else data.wait = data.wait.filter(item => item.id !== id);
    notice = 'Заявка ожидания закрыта';
  } catch (error) { notice = message(error); }
  finally { saving = false; render(); }
}

async function updateAttendance(id:string,action:Attendance) {
  const item = data.bookings.find(row => row.id === id);
  if (!item || saving) return;
  saving = true;
  let feedback: string;
  try {
    const updated = await api<Booking>('/api/bookings/attendance',{id,start:item.start,action});
    data.bookings = data.bookings.map(row => row.id === id ? updated : row);
    if (confirmed?.id === id) confirmed = updated;
    feedback = action === 'confirmed' ? 'Визит подтверждён' : 'Запрос на перенос передан в CRM';
  } catch (error) { feedback = message(error); }
  saving = false;
  render();
  showToast(feedback);
}

async function openWait(row:Wait) {
  const employee = data.masters.find(item => item.id === row.master);
  if (!employee || !activeServices().some(item => item.id === row.service)) return;
  confirmed = undefined; spend = false; resetSelection();
  branch = employee.branch; master = row.master; service = row.service;
  date = row.date; month = date.slice(0,7); step = 2;
  go('booking');
  await loadSlots();
  if (row.start && slots.some(slot => slot.start === row.start && slot.status === 'free')) { selected = row.start; render(); }
}

async function claimReferral(code:string) {
  if (!inviteCodePattern.test(code)) throw new Error('Проверьте код приглашения');
  data.referral = await api<Referral>('/api/referral/claim',{code});
  notice = 'Приглашение принято. Бонусы начислятся после первого завершённого визита';
}

async function copyInvite() {
  const field = root.querySelector<HTMLInputElement>('#invite-link');
  if (!field) return;
  try {
    await navigator.clipboard.writeText(field.value);
    const status = root.querySelector('.referral-copy-status');
    if (status) status.textContent = inviteLink() ? 'Ссылка скопирована' : 'Код скопирован';
  } catch {
    field.focus();
    field.select();
  }
}

const actions: Record<string, () => void> = {
  start: () => start(),
  location: () => start(),
  edit: () => { step = 1; resetSelection(); render(); },
  next: () => { if (screen === 'booking' && step === 1 && activeServices().length) { step = 2; void loadSlots(); window.scrollTo(0, 0); } },
  confirm: () => void reserve(),
  'copy-invite': () => void copyInvite(),
  'retry-slots': () => void loadSlots(),
  'crm-refresh': () => void loadCrm(),
  'load-month': () => {
    loadFrom = data.today.slice(0,7) + '-01';
    const next = dateKey(timestamp(loadFrom) + 32 * DAY).slice(0,7) + '-01';
    loadTo = dateKey(timestamp(next) - DAY);
    const form = root.querySelector<HTMLFormElement>('#load-filters');
    crmBranch = String(form ? new FormData(form).get('branch') ?? crmBranch : crmBranch);
    void loadCrm();
  },
  'stop-move': () => { moving = undefined; render(); },
  dismiss: () => { notice = ''; render(); },
};

root.addEventListener('click', event => {
  const target = (event.target as HTMLElement);
  const menu = root.querySelector<HTMLDetailsElement>('.crm-mobile-menu[open]');
  if (menu && (!menu.contains(target) || target.closest('.crm-menu-panel a'))) {
    menu.open = false;
    if (target.closest('.crm-menu-panel a[href]')?.getAttribute('href') === location.hash) {
      root.querySelector<HTMLElement>('#crm-heading')?.focus();
    }
  }
  const scheduleLink = (event.target as HTMLElement).closest<HTMLAnchorElement>('[data-master-schedule]');
  if (scheduleLink) activeMaster = scheduleLink.dataset.masterSchedule ?? activeMaster;
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!button || button.disabled || (saving && !button.dataset.complete && !button.dataset.cancel)) return;
  const fields = button.dataset;
  if (fields.screen) { if (crm) location.href = homeUrl; else go(fields.screen as Screen); }
  else if (fields.action) actions[fields.action]?.();
  else if (fields.service) start(fields.service);
  else if (fields.offer) { go('services'); document.getElementById('offer-' + fields.offer)?.scrollIntoView(); }
  else if (fields.master) { master = fields.master; masterChosen = true; resetSelection(); render(); revealBooking('booking-summary'); }
  else if (fields.month) { if (crm) crmMonth = fields.month; else month = fields.month; render(); }
  else if (fields.date) {
    if (crm) { crmDate = fields.date; void loadCrm(); }
    else { date = fields.date; void loadSlots(false,true); }
  }
  else if (fields.slot) {
    selected = Number(fields.slot); key = ''; tg?.HapticFeedback?.selectionChanged(); render(); revealBooking('booking-summary');
  }
  else if (fields.complete) void changeStatus(fields.complete, 'completed');
  else if (fields.noShow) void changeStatus(fields.noShow,'no_show');
  else if (fields.cancel) void changeStatus(fields.cancel, 'cancelled');
  else if (fields.crmWaitClose) void closeWait(fields.crmWaitClose,true);
  else if (fields.waitCancel) void closeWait(fields.waitCancel,false);
  else if (fields.waitBook) {
    const row = data.wait.find(item => item.id === fields.waitBook);
    if (row) void openWait(row);
  }
  else if (fields.attend) void updateAttendance(fields.attend,fields.attendAction as Attendance);
  else if (fields.toggleService) void toggleCatalog('service',fields.toggleService);
  else if (fields.toggleOffer) void toggleCatalog('offer',fields.toggleOffer);
  else if (fields.move) {
    moving = crmRows.find(row => row.id === fields.move);
    render();
    root.querySelector('#manual-booking')?.scrollIntoView({block:'center'});
  }
  else if (fields.repeat) {
    const item = data.bookings.find(entry => entry.id === fields.repeat);
    if (item) {
      start(undefined, item);
      showToast('Услуга и мастер подставлены. Выберите удобную дату и время');
    }
  }
});
root.addEventListener('keydown',event => {
  if (event.key !== 'Escape') return;
  const menu = root.querySelector<HTMLDetailsElement>('.crm-mobile-menu[open]');
  if (!menu) return;
  menu.open = false;
  menu.querySelector('summary')?.focus();
});
root.addEventListener('change', event => {
  const input = event.target as HTMLInputElement;
  if (saving) return;
  if (input.id === 'branch') { branch = input.value; master = data.masters.find(item => item.branch === branch)!.id; masterChosen = false; resetSelection(); render(); }
  if (input.id === 'service') { service = input.value; resetSelection(); render(); if (masterChosen) revealBooking('booking-summary'); }
  if (input.id === 'spend') { spend = input.checked; key = ''; render(); }
  if (input.id === 'crm-date' && input.value) { crmDate = input.value; crmMonth = crmDate.slice(0, 7); void loadCrm(); }
  if (input.id === 'crm-branch' && input.form?.id !== 'load-filters') { crmBranch = input.value; void loadCrm(); }
  if (input.form?.id === 'load-filters') (input.form.elements.namedItem('to') as HTMLInputElement).setCustomValidity('');
  if (input.id === 'schedule-master') { activeMaster = input.value; render(); }
  const form = input.form;
  if (form?.id === 'manual-booking') {
    delete form.dataset.requestId;
    if (['master','service','move-date'].includes(input.name)) void loadManualSlots();
  }
});
root.addEventListener('input',event => {
  const input = event.target as HTMLInputElement;
  if (input.id !== 'crm-client-search') return;
  const query = input.value.trim().toLocaleLowerCase('ru');
  let found = false;
  for (const card of root.querySelectorAll<HTMLElement>('.client-card')) {
    card.hidden = !card.dataset.client?.includes(query);
    if (!card.hidden) found = true;
  }
  root.querySelector<HTMLElement>('#crm-search-empty')!.hidden = found;
});
root.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target as HTMLFormElement;
  if (form.id === 'load-filters') {
    const values = new FormData(form);
    const from = String(values.get('from') ?? '');
    const to = String(values.get('to') ?? '');
    if (from > to) {
      const end = form.elements.namedItem('to') as HTMLInputElement;
      end.setCustomValidity('Дата окончания должна быть не раньше даты начала');
      end.reportValidity();
      return;
    }
    loadFrom = from; loadTo = to; crmBranch = String(values.get('branch') ?? crmBranch);
    void loadCrm();
    return;
  }
  if (form.id === 'crm-key') {
    crmKey = String(new FormData(form).get('key') ?? '');
    sessionStorage.setItem('forma-crm-key', crmKey);
    void loadCrm();
  } else if (form.id === 'referral-claim') {
    if (saving) return;
    saving = true;
    void claimReferral(String(new FormData(form).get('code') ?? '').trim().toLowerCase())
      .catch(error => { notice = message(error); })
      .finally(() => { saving = false; render(); });
  } else if (['create-master','date-shift','weekly-shift','cycle-shift','manual-booking'].includes(form.id)) void saveCrmForm(form);
  else if (form.dataset.crmEditor || form.id === 'join-wait' || form.id === 'client-contact') void saveExtraForm(form);
});

function syncTelegram() {
  if (!insideTelegram || !tg) return;
  document.documentElement.dataset.telegramTheme = tg.colorScheme ?? 'dark';
  const color = tg.colorScheme === 'light' ? '#191915' : '#131310';
  tg.setHeaderColor?.(color);
  tg.setBackgroundColor?.(color);
  if (tg.isVersionAtLeast('7.10')) tg.setBottomBarColor?.(color);
  const top = (tg.safeAreaInset?.top ?? 0) + (tg.contentSafeAreaInset?.top ?? 0);
  const bottom = (tg.safeAreaInset?.bottom ?? 0) + (tg.contentSafeAreaInset?.bottom ?? 0);
  document.documentElement.style.setProperty('--tg-top', (tg.isFullscreen ? top : 0) + 'px');
  document.documentElement.style.setProperty('--tg-bottom', (tg.isFullscreen ? bottom : 0) + 'px');
}

async function init() {
  try {
    data = await api<Bootstrap>('/api/bootstrap');
    service = activeServices()[0]?.id ?? '';
    master = data.masters.find(item => item.branch === branch)!.id;
    date = (query.get('repeat') ? dateKey(timestamp(data.today) + DAY) : data.today);
    month = date.slice(0, 7);
    crmDate = data.today;
    loadFrom = data.today; loadTo = data.today;
    crmMonth = crmDate.slice(0, 7);
    if (crm) { void loadCrm(); return; }
    const startParam = new URLSearchParams(tg?.initData).get('start_param') ?? '';
    const invitation = startParam.startsWith('ref_') ? startParam.slice(4) : query.get('ref');
    if (invitation) {
      screen = 'profile';
      if (!data.referral.joined) {
        try { await claimReferral(invitation); }
        catch (error) { notice = message(error); }
      }
    }
    const repeat = data.bookings.find(item => item.id === query.get('repeat'));
    const waiting = data.wait.find(item => item.id === query.get('wait'));
    if (waiting && activeServices().some(item => item.id === waiting.service)) void openWait(waiting);
    else if (repeat) start(undefined, repeat);
    else render();
  } catch (error) {
    root.innerHTML = '<main class="main"><section class="panel empty" role="alert"><h1>НЕФОРМАТ</h1><p>' +
      safe(message(error)) + '</p><button class="primary" id="retry">Повторить</button></section></main>';
    document.querySelector('#retry')?.addEventListener('click', () => void init());
  }
}

if (insideTelegram && tg) {
  tg.ready();
  tg.expand();
  if (tg.isVersionAtLeast('7.7')) tg.disableVerticalSwipes?.();
  if (tg.isVersionAtLeast('8.0')) {
    try { tg.requestFullscreen?.(); } catch { tg.expand(); }
  }
  for (const event of ['themeChanged','safeAreaChanged','contentSafeAreaChanged','fullscreenChanged','fullscreenFailed']) tg.onEvent?.(event, syncTelegram);
  syncTelegram();
  tg.BackButton.onClick(() => { if (saving) return; if (screen === 'booking' && step === 2 && !confirmed) actions.edit(); else go('home'); });
  tg.MainButton.onClick(() => { if (step === 1) actions.next(); else void reserve(); });
}
void init();

async function syncViews() {
  if (!data || saving || document.visibilityState !== 'visible') return;
  if (crm) {
    if (!root.querySelector('form :focus')) await loadCrm();
    return;
  }
  try {
    const current = await api<Bootstrap>('/api/bootstrap');
    if (saving) return;
    data = current;
    if (!activeServices().some(item => item.id === service)) {
      service = activeServices()[0]?.id ?? ''; resetSelection();
      if (!service) step = 1;
    }
    if (confirmed) {
      const updated = data.bookings.find(item => item.id === confirmed?.id);
      if (updated?.status === 'confirmed') confirmed = updated;
      else {
        confirmed = undefined;
        screen = 'profile';
      }
    }
    if (screen === 'booking' && step === 2 && !confirmed) await loadSlots(true);
    else render();
  } catch { /* Keep the current view if background refresh cannot reach the API. */ }
}

window.addEventListener('storage',event => { if (staticDemo && event.key === 'forma-pages-v1') void syncViews(); });
document.addEventListener('visibilitychange',() => void syncViews());
window.addEventListener('hashchange',() => {
  if (!crm || !data) return;
  root.querySelector('.crm-mobile-menu')?.removeAttribute('open');
  render();
  window.scrollTo(0,0);
  root.querySelector<HTMLElement>('#crm-heading')?.focus({preventScroll:true});
});
