import {branches,rub,services,tiers,type Service} from './catalog.js';
import {defaultShift,shiftOn,type Shift,type Team} from './schedule.js';
import type {crmSummary} from './crm-summary.js';
import type {Booking} from './store.js';

export const escapeHtml = (value:string) => value.replace(/[&<>"']/g, char => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
}[char] ?? char));

const days = ['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье'];
const fields = ([['open','Начало'],['close','Конец'],['breakStart','Перерыв с'],['breakEnd','Перерыв до']] as const);
const headings = (options:readonly {id:string;name:string}[],selected = '') => options.map(item =>
  '<option value="' + escapeHtml(item.id) + '"' + (item.id === selected ? ' selected' : '') + '>' + escapeHtml(item.name) + '</option>').join('');

function shiftFields(key:string,shift:Shift | null) {
  const value = shift ?? defaultShift;
  return fields.map(([field, title]) => `<label>${title}<input type="time" step="${field === 'open' || field === 'close' ? 900 : 60}"
    name="${key}-${field}" value="${value[field]}"></label>`).join('');
}

export function shiftValues(form:FormData,key:string):Shift {
  const value = (field:string) => String(form.get(key + '-' + field) ?? '');
  return {open:value('open'),close:value('close'),breakStart:value('breakStart'),breakEnd:value('breakEnd')};
}

export function crmSchedule(team:Team, active:string, date:string) {
  const selected = team.masters.find(item => item.id === active) ?? team.masters[0];
  const selectedId = selected.id;
  const week = team.weekly[selectedId] ?? Array<Shift>(7).fill(defaultShift);
  const shift = shiftOn(team,selectedId,date);
  const override = Object.hasOwn(team.dates[selectedId] ?? {},date);
  const cycle = team.cycles?.[selectedId];
  return `<section class="panel crm-schedule">
      <label>Мастер<select id="schedule-master">${headings(team.masters,selectedId)}</select></label>
      <form id="date-shift" class="crm-form">
        <h3>Смена на ${date.split('-').reverse().join('.')}</h3>
        <label>Режим<select name="mode"><option value="week"${!override ? ' selected' : ''}>По основному графику</option>
          <option value="shift"${override && shift ? ' selected' : ''}>Своя смена</option>
          <option value="off"${override && !shift ? ' selected' : ''}>Выходной</option></select></label>
        <div class="shift-fields">${shiftFields('date',shift)}</div>
        <button class="secondary">Сохранить дату</button>
      </form>
      <details class="weekly"><summary>Повторяющийся график по дням недели</summary>
        <form id="weekly-shift" class="crm-form">
          ${week.map((shift,index) => `<fieldset class="shift-row"><legend>${days[index]}</legend>
            <label class="crm-check"><input type="checkbox" name="enabled-${index}"${shift ? ' checked' : ''}> Рабочий день</label>
            <div class="shift-fields">${shiftFields(String(index),shift)}</div></fieldset>`).join('')}
          <button class="secondary">Сохранить неделю</button>
        </form>
      </details>
      <details class="weekly"><summary>График 2/2${cycle ? ' · активен' : ''}</summary>
        <form id="cycle-shift" class="crm-form">
          <label>Первый рабочий день цикла<input type="date" name="anchor" value="${cycle?.anchor ?? date}" required></label>
          <div class="shift-fields">${shiftFields('cycle',cycle?.shift ?? defaultShift)}</div>
          <button class="secondary">Сохранить график 2/2</button>
        </form>
      </details>
    </section>`;
}

export function crmMasters(team:Team, active:string,onlyBranch?:string) {
  const selected = team.masters.find(item => item.id === active) ?? team.masters[0];
  return `<div class="crm-section-grid">
    <section class="panel"><h2>Команда</h2>
      <ul class="crm-team">${team.masters.map(master => `<li><div><strong>${escapeHtml(master.name)}</strong>
        <small>${tiers[master.tier]} · ${branches.find(branch => branch.id === master.branch)?.name ?? ''}</small></div>
        <a href="#crm-schedule" data-master-schedule="${escapeHtml(master.id)}">График</a></li>`).join('')}</ul>
    </section>
    <section class="panel"><h2>Добавить мастера</h2>
      <form id="create-master" class="crm-form">
        <label>Имя мастера<input name="name" required minlength="2" maxlength="80"></label>
        <label>Филиал<select name="branch">${headings(branches.filter(item => !onlyBranch || item.id === onlyBranch),selected?.branch)}</select></label>
        <label>Категория<select name="tier">${headings(tiers.map((name,index) => ({id:String(index),name})))}</select></label>
        <button class="secondary">Добавить мастера</button>
      </form>
    </section>
  </div>`;
}

export function crmBookingForm(team:Team,active:string,date:string,moving:Booking | undefined,today:string,last:string,catalog:Service[]) {
  return `<details class="panel crm-manual" ${moving ? 'open' : ''}><summary>${moving ? 'Перенос записи' : 'Записать клиента вручную'}</summary>
      <form id="manual-booking" class="crm-form">
        ${moving ? `<p>${escapeHtml(moving.name)} · ${escapeHtml(moving.service_name ?? catalog.find(item => item.id === moving.service)?.name ?? 'Визит')}</p>
          <label>Новая дата<input type="date" name="move-date" value="${date}" min="${today}" max="${last}" required></label>` :
          `<label>Имя клиента<input name="name" required minlength="2" maxlength="80"></label>
          <div class="shift-fields"><label>Телефон<input name="phone" type="tel" maxlength="30"></label><label>Город<input name="city" maxlength="80"></label></div>
          <label>Мастер<select name="master">${headings(team.masters,active)}</select></label>
          <label>Услуга<select name="service">${headings(catalog.filter(item => item.active !== false).map(item => ({...item,name:item.name + ' · ' + item.minutes + ' мин'})))}</select></label>`}
        <label>${moving ? 'Новое время' : 'Свободное время на ' + date.split('-').reverse().join('.')}<select name="start" required><option value="">Проверяем расписание…</option></select></label>
        <button class="primary" disabled>${moving ? 'Перенести запись' : 'Создать запись'}</button>
        ${moving ? '<button type="button" class="secondary" data-action="stop-move">Отказаться от переноса</button>' : ''}
      </form>
    </details>`;
}

export function crmInsights(summary: ReturnType<typeof crmSummary>, demo:boolean) {
  const stats = [['Записи',summary.count],['Завершено',summary.completed],['Отменено',summary.cancelled],['Неявки',summary.noShow],
    ['Сумма завершённых визитов',rub(summary.revenue)],['Средний чек',rub(summary.average)],['Вернулись из прошлых периодов',summary.returning]];
  return `<section class="crm-insights"><div class="section-head"><h2>Последние 30 дней</h2></div>
    <div class="crm-metrics">${stats.map(([title,value]) => `<div class="panel"><span>${title}</span><strong>${value}</strong></div>`).join('')}</div>
    ${demo ? '<small class="muted">В демо есть вымышленные прошлые визиты.</small>' : ''}</section>
    <section class="panel master-analytics"><h2>По мастерам</h2>
      ${summary.masters.length ? '<div class="crm-table-wrap"><table class="crm-table"><thead><tr>' +
        ['Мастер','Записи','Завершено','Отменено','Неявки','Сумма визитов','Средний чек'].map(label => '<th scope="col">' + label + '</th>').join('') +
        '</tr></thead><tbody>' + summary.masters.map(row => `<tr><th scope="row">${escapeHtml(row.name)}</th><td>${row.count}</td>
          <td>${row.completed}</td><td>${row.cancelled}</td><td>${row.noShow}</td><td>${rub(row.revenue)}</td><td>${rub(row.average)}</td></tr>`).join('') +
        '</tbody></table></div>' : '<p class="muted">В выбранном филиале пока нет мастеров.</p>'}</section>`;
}

export function crmClients(summary: ReturnType<typeof crmSummary>, demo:boolean) {
  const when = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
  const label = (date:number|null) => date === null ? '—' : when.format(date);
  const statuses = {confirmed:'Запланирована',completed:'Завершена',cancelled:'Отменена',no_show:'Не пришёл'};
  return `<section class="panel client-directory">
      ${summary.clients.length ? '<p class="muted">До 100 клиентов с записями за год или предстоящим визитом.</p><label>Поиск по имени, Telegram или телефону<input type="search" id="crm-client-search"></label><div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Имя и фамилия</th><th>Бонусы</th><th>Ник в Telegram</th><th>Телефон</th><th>Город</th></tr></thead><tbody>' +
        summary.clients.map(client => `<tr class="client-card" data-client="${escapeHtml([client.name,client.username,client.phone,client.city].join(' ').toLocaleLowerCase('ru'))}"><td><details>
          <summary>${escapeHtml(client.name)}</summary>
          <p>Завершено визитов за год: ${client.visits} · ${rub(client.total)}</p>
          <p>Последний визит: ${label(client.lastCompleted)} · Следующая запись: ${label(client.next)}</p>
          <ul class="client-history">${client.history.map(visit => `<li>${when.format(visit.start)} ·
            ${escapeHtml(visit.service_name ?? services.find(service => service.id === visit.service)?.name ?? 'Визит')} ·
            ${branches.find(branch => branch.id === visit.branch)?.name ?? ''} · ${statuses[visit.status]} · ${rub(visit.price)}</li>`).join('')}</ul>
        </details></td><td>${client.balance}</td><td>${client.username ? '@' + escapeHtml(client.username) : '—'}</td>
          <td>${escapeHtml(client.phone || '—')}</td><td>${escapeHtml(client.city || '—')}</td></tr>`).join('') + '</tbody></table></div><p id="crm-search-empty" hidden>Клиенты не найдены.</p>' : '<p>Записей пока нет.</p>'}
      ${demo ? '<small class="muted">В демонстрационной аналитике есть вымышленные прошлые визиты.</small>' : ''}
    </section>`;
}
