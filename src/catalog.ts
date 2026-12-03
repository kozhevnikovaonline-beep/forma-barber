export const branches = [
  { id: 'center', name: 'Тверская', address: 'Москва, Тверская, 18' },
  { id: 'patriki', name: 'Патрики', address: 'Москва, Большая Бронная, 23' },
];

export const services = [
  { id: 'hair', name: 'Мужская стрижка', description: 'Консультация, мытьё, стрижка и укладка.', minutes: 60, prices: [2400, 3200], mark: '✂' },
  { id: 'beard', name: 'Моделирование бороды', description: 'Чёткий контур, горячее полотенце и уход.', minutes: 45, prices: [1500, 2100], mark: '◇' },
  { id: 'combo', name: 'Стрижка + борода', description: 'Полный уход за волосами и бородой за один визит.', minutes: 90, prices: [3500, 4600], mark: '✦' },
  { id: 'machine', name: 'Стрижка машинкой', description: 'Одна или две насадки и аккуратная окантовка.', minutes: 30, prices: [1300, 1800], mark: '✧' },
];

export const masters = [
  { id: 'anton', branch: 'center', name: 'Антон Волков', tier: 1 },
  { id: 'ilya', branch: 'center', name: 'Илья Морозов', tier: 0 },
  { id: 'mark', branch: 'patriki', name: 'Марк Белов', tier: 1 },
  { id: 'denis', branch: 'patriki', name: 'Денис Романов', tier: 0 },
];

export const tiers = ['Мастер', 'Ведущий мастер'];
export const DAY = 86_400_000;
const moscow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
export const dateKey = (timestamp = Date.now()) => moscow.format(timestamp);
export const timestamp = (date: string, time = '00:00') => Date.parse(date + 'T' + time + ':00+03:00');
export const rub = (amount: number) => new Intl.NumberFormat('ru-RU').format(amount) + ' ₽';

export const FIRST_VISIT_RATE = .15;

export function quote(service: (typeof services)[number], master: (typeof masters)[number], date: string, visits: number, balance: number, first = false) {
  const list = service.prices[master.tier];
  const winter = date.slice(5) >= '12-15' || date.slice(5) <= '01-10';
  const discount = Math.round(list * (first ? FIRST_VISIT_RATE : winter && service.id === 'combo' ? .1 : 0));
  const price = list - discount;
  const rate = winter ? .12 : visits >= 5 ? .1 : visits >= 2 ? .07 : .05;
  return { listPrice: list, price, discount, rate, maxBonus: Math.min(balance, Math.floor(price * .3)) };
}

type VisitPrice = { list_price?: number | null; discount?: number | null; first_discount?: number; used: number; price: number };

export function priceLines({ list_price, discount, first_discount, used, price }: VisitPrice) {
  const lines = [{
    label: list_price == null && used > 0 ? 'Стоимость до списания бонусов' :
      list_price == null ? 'Стоимость по записи' : 'Полная стоимость',
    amount: rub(list_price ?? price + used),
    kind: 'base',
  }];
  if (discount) lines.push({ label:first_discount ? 'Скидка на первый визит' : 'Праздничная скидка', amount:'−' + rub(discount), kind:'discount' });
  if (used) lines.push({ label:'Списанные бонусы', amount:'−' + rub(used), kind:'bonus' });
  return lines;
}
