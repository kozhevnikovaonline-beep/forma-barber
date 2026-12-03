import {branches,rub,tiers,type Offer,type Service} from './catalog.js';
import {escapeHtml} from './crm-view.js';
import type {Access,Audit,Role,Wait,periodLoad} from './operations.js';
import type {Team} from './schedule.js';

export type CrmSettings = {access:Access;services:Service[];offers:Offer[];roles:Role[];audit:Audit[]};
export const roleName = {owner:'Владелец',admin:'Администратор филиала',master:'Мастер'};
const checked = (value:boolean) => value ? ' checked' : '';
const option = (id:string,name:string,selected?:string) => '<option value="' + escapeHtml(id) + '"' + (id === selected ? ' selected' : '') + '>' + escapeHtml(name) + '</option>';
const input = (name:string,label:string,value:string|number = '',attr = '') => '<label>' + label + '<input name="' + name + '" value="' + escapeHtml(String(value)) + '" ' + attr + '></label>';
const detail = (title:string,body:string,open=false) => '<details class="panel crm-editor" ' + (open ? 'open' : '') + '><summary>' + title + '</summary>' + body + '</details>';
const dateText = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
const checkbox = (name:string,label:string,value:boolean) => '<label class="crm-check"><input type="checkbox" name="' + name + '"' + checked(value) + '> ' + label + '</label>';
const visibilityButton = (kind:string,id:string,name:string,active:boolean) => '<button class="secondary" data-toggle-' + kind + '="' + id +
  '" aria-label="' + (active ? 'Скрыть: ' : 'Показать: ') + escapeHtml(name) + '">' + (active ? 'Скрыть' : 'Показать') + '</button>';

export function serviceEditor(services:Service[]) {
  const editor = (row?:Service) => `<form data-crm-editor="services" class="crm-form">
    <input type="hidden" name="id" value="${row?.id ?? ''}">
    ${input('name','Название',row?.name,'required maxlength="90"')}
    <label>Описание<textarea name="description" required maxlength="600" rows="3">${escapeHtml(row?.description ?? '')}</textarea></label>
    <div class="shift-fields">
      ${input('minutes','Длительность, мин',row?.minutes ?? 60,'required type="number" min="15" max="480"')}
      ${input('price',tiers[0] + ', ₽',row?.prices[0],'required type="number" min="0" max="1000000"')}
      ${input('leadPrice',tiers[1] + ', ₽',row?.prices[1],'required type="number" min="0" max="1000000"')}
    </div>
    ${checkbox('active','Показывать в приложении',row?.active !== false)}
    <button class="primary">${row ? 'Сохранить услугу' : 'Добавить услугу'}</button>
  </form>`;
  return '<div class="crm-stack">' + detail('Новая услуга',editor()) + services.map(row => '<div class="crm-editor-row">' + detail(escapeHtml(row.name) +
    ' · ' + row.minutes + ' мин · от ' + rub(row.prices[0]) + ' <span class="crm-badge">' + (row.active !== false ? 'Активна' : 'Скрыта') + '</span>',editor(row)) +
    visibilityButton('service',row.id,row.name,row.active !== false) + '</div>').join('') + '</div>';
}

export function offerEditor(offers:Offer[],services:Service[]) {
  const editor = (row?:Offer) => `<form data-crm-editor="offers" class="crm-form">
    <input type="hidden" name="id" value="${row?.id ?? ''}">
    ${input('name','Название',row?.name,'required maxlength="100"')}
    <label>Описание<textarea name="description" required maxlength="600" rows="3">${escapeHtml(row?.description ?? '')}</textarea></label>
    <label>На какую услугу действует<select name="service">${option('','Все услуги',row?.service)}${services.map(item => option(item.id,item.name,row?.service)).join('')}</select></label>
    <div class="shift-fields">
      ${input('percent','Скидка, %',row?.percent ?? 0,'required type="number" min="0" max="100"')}
      ${input('cashback','Кешбэк, %',row?.cashback ?? 0,'required type="number" min="0" max="100"')}
      ${input('from','Начало',row?.annual ? '' : row?.from,'type="date"')}
      ${input('until','Окончание',row?.annual ? '' : row?.until,'type="date"')}
    </div>
    ${row?.annual ? checkbox('annual','Ежегодно с 15 декабря по 10 января',true) : ''}
    ${checkbox('cashbackAll','Начислять кешбэк акции на все услуги',row?.cashbackAll ?? row?.id === 'winter')}
    ${checkbox('first','Только на первый визит',row?.first ?? false)}
    ${checkbox('active','Показывать в приложении',row?.active ?? true)}
    <button class="primary">${row ? 'Сохранить акцию' : 'Добавить акцию'}</button>
  </form>`;
  return '<div class="crm-stack">' + detail('Новая акция',editor()) + offers.map(row => '<div class="crm-editor-row">' + detail(escapeHtml(row.name) +
    ' <span class="crm-badge">' + (row.active ? 'Активна' : 'Скрыта') + '</span>',editor(row)) +
    visibilityButton('offer',row.id,row.name,row.active) + '</div>').join('') + '</div>';
}

export function permissions(settings:CrmSettings,team:Team) {
  return `<div class="crm-stack"><section class="panel"><h2>Назначить доступ</h2>
    <form data-crm-editor="roles" class="crm-form">
    ${input('id','Telegram ID сотрудника','','required inputmode="numeric" pattern="[0-9]{1,20}"')}
    <label>Роль<select name="role">${option('admin',roleName.admin)}${option('master',roleName.master)}${option('remove','Отозвать доступ')}</select></label>
    <label>Филиал администратора<select name="branch">${branches.map(item => option(item.id,item.name)).join('')}</select></label>
    <label>Карточка мастера<select name="master">${team.masters.map(item => option(item.id,item.name)).join('')}</select></label>
    <button class="primary">Сохранить доступ</button></form></section>
    <section class="panel"><h2>Назначенные роли</h2>${settings.roles.length ? '<ul>' + settings.roles.map(row =>
      '<li>' + escapeHtml(row.id) + ' · ' + roleName[row.role] + ' · ' + escapeHtml(row.role === 'admin' ?
        branches.find(item => item.id === row.branch)?.name ?? '' : team.masters.find(item => item.id === row.master)?.name ?? '') + '</li>').join('') + '</ul>' :
      '<p>Роли сотрудников пока не назначены.</p>'}</section></div>`;
}

export function journal(rows:Audit[]) {
  return rows.length ? '<div class="panel crm-table-wrap"><table class="crm-table"><thead><tr><th>Время, МСК</th><th>Кто</th><th>Действие</th><th>Детали</th></tr></thead><tbody>' +
    rows.slice(0,100).map(row => '<tr><td>' + dateText.format(row.at) + '</td><td>' + escapeHtml(row.actor) + '</td><td>' +
      escapeHtml(row.action) + '</td><td>' + escapeHtml(row.detail) + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="panel empty">Изменений пока нет.</div>';
}

const waitingLabel = {waiting:'Ожидает',offered:'Окно предложено',booked:'Записан',cancelled:'Закрыта'};

export function waitList(rows:Wait[],team:Team,services:Service[]) {
  return rows.length ? '<div class="crm-stack">' + rows.map(row => `<article class="panel visit">
    <div><h3>${escapeHtml(row.name)} · ${waitingLabel[row.state]}</h3>
      <p>${escapeHtml(services.find(item => item.id === row.service)?.name ?? 'Услуга')} · ${escapeHtml(team.masters.find(item => item.id === row.master)?.name ?? '')}</p>
      <p>${row.date.split('-').reverse().join('.')} · ${row.from}–${row.until}${row.start ? ' · есть окно ' + dateText.format(row.start) : ''}</p></div>
      ${row.state === 'waiting' || row.state === 'offered' ? '<button class="secondary" data-crm-wait-close="' + row.id + '">Закрыть заявку</button>' : ''}
    </article>`).join('') + '</div>' : '<div class="panel empty">Заявок на ожидание пока нет.</div>';
}

export function loadTable(report:ReturnType<typeof periodLoad>) {
  const duration = (minutes:number) => Math.floor(minutes / 60) + ' ч' + (minutes % 60 ? ' ' + minutes % 60 + ' мин' : '');
  return report.rows.length ? `<div class="crm-stack"><section class="crm-metrics" aria-label="Итого за период">
    <div class="panel"><span>Дней в периоде</span><strong>${report.days}</strong></div>
    <div class="panel"><span>Занято по записям</span><strong>${duration(report.booked)}</strong></div>
    <div class="panel"><span>По рабочему графику</span><strong>${duration(report.scheduled)}</strong></div>
    </section>` + report.rows.map((row,index) => `<section class="panel"><h2>${escapeHtml(row.name)}</h2>
    <p class="muted">Занято ${duration(row.booked)} · по графику ${duration(row.scheduled)}</p>
    ${report.hourly[index]?.values.length ? '<div class="load-hours">' + report.hourly[index].values.map(hour => `<div><span>${String(hour.hour).padStart(2,'0')}:00</span>
      <meter min="0" max="${Math.max(hour.scheduled,hour.booked,1)}" value="${hour.booked}" aria-label="Минут занято в ${hour.hour}:00"></meter>
      <small>${hour.booked} / ${hour.scheduled} мин</small></div>`).join('') + '</div>' : ''}</section>`).join('') + '</div>' :
    '<div class="panel empty">Нет мастеров по этому фильтру.</div>';
}
