export const branches = [
  { id: 'center', name: 'Тверская', address: 'Москва, Тверская, 18' },
  { id: 'patriki', name: 'Патрики', address: 'Москва, Большая Бронная, 23' },
];

export type Service = {id:string;name:string;description:string;minutes:number;prices:number[];mark:string;active?:boolean};
export const services:Service[] = [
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

export type Offer = {id:string;name:string;description:string;active:boolean;percent:number;cashback:number;cashbackAll?:boolean;service:string;first:boolean;from:string;until:string;annual?:boolean};
export const offers:Offer[] = [
  {id:'winter',name:'−10% на стрижку с бородой',description:'12% бонусами за завершённый визит.',active:true,percent:10,cashback:12,cashbackAll:true,service:'combo',first:false,from:'12-15',until:'01-10',annual:true},
  {id:'first',name:'−15% на первое посещение',description:'Скидка применяется автоматически. Оплата в барбершопе.',active:true,percent:15,cashback:0,service:'',first:true,from:'',until:''},
];

export function offerAvailable(offer:Offer,date:string) {
  if (!offer.active) return false;
  if (offer.annual) return date.slice(5) >= offer.from || date.slice(5) <= offer.until;
  return (!offer.from || date >= offer.from) && (!offer.until || date <= offer.until);
}

export function discountOffer(all:Offer[],service:string,date:string,first:boolean) {
  return all.filter(offer => offerAvailable(offer,date) && offer.percent > 0 && (!offer.service || service === offer.service) && (!offer.first || first))
    .sort((a,b) => b.percent - a.percent)[0];
}

export function quote(service: Service, master: (typeof masters)[number], date: string, visits: number, balance: number, first = false, all = offers) {
  const list = service.prices[master.tier];
  const discount = Math.round(list * (discountOffer(all,service.id,date,first)?.percent ?? 0) / 100);
  const price = list - discount;
  const rate = Math.max(visits >= 5 ? .1 : visits >= 2 ? .07 : .05,
    ...all.filter(offer => offerAvailable(offer,date) && (!offer.first || first) && (!offer.service || (offer.cashbackAll ?? offer.id === 'winter') || offer.service === service.id))
      .map(offer => offer.cashback / 100));
  return { listPrice: list, price, discount, rate, maxBonus: Math.min(balance, Math.floor(price * .3)) };
}

type VisitPrice = { list_price?: number | null; discount?: number | null; first_discount?: number; offer_name?:string | null; used: number; price: number };

export function priceLines({ list_price, discount, first_discount, offer_name, used, price }: VisitPrice) {
  const lines = [{
    label: list_price == null && used > 0 ? 'Стоимость до списания бонусов' :
      list_price == null ? 'Стоимость по записи' : 'Полная стоимость',
    amount: rub(list_price ?? price + used),
    kind: 'base',
  }];
  if (discount) lines.push({ label:offer_name || (first_discount ? 'Скидка на первый визит' : 'Праздничная скидка'), amount:'−' + rub(discount), kind:'discount' });
  if (used) lines.push({ label:'Списанные бонусы', amount:'−' + rub(used), kind:'bonus' });
  return lines;
}
export const referralReward = {inviter:1000,friend:500} as const;
export const inviteCodePattern = /^[a-f0-9]{32}$/;
export type Referral = {code:string; invited:number; rewarded:number; joined:'pending'|'awarded'|null};
