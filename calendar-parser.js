import * as cheerio from 'cheerio';

const BASE = 'https://h43lund.web.sportadmin.se';
const MONTHS = ['Januari', 'Februari', 'Mars', 'April', 'Maj', 'Juni',
  'Juli', 'Augusti', 'September', 'Oktober', 'November', 'December'];
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function parseCalendar(html, { year, month }) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('Invalid calendar period');
  }
  const $ = cheerio.load(html);
  const root = $('.sa-calendar');
  const expected = `${MONTHS[month - 1]} ${year}`.toLocaleLowerCase('sv-SE');
  if (root.length !== 1 || clean(root.find('.sa-calendar__month').text()).toLocaleLowerCase('sv-SE') !== expected) {
    throw new Error('Missing calendar or unexpected month heading');
  }
  const events = [];
  const seen = new Set();
  root.find('.sa-calendar__date-group').each((_, group) => {
    const day = Number(clean($(group).find('.sa-calendar__date-number').first().text()));
    const weekday = clean($(group).find('.sa-calendar__date-day').first().text()).replace(/^tors$/i, 'tor');
    $(group).find('.sa-calendar__event').each((_, node) => {
      const row = $(node);
      const team = clean(row.find('.sa-calendar__event-label').text());
      const heading = clean(row.find('.sa-calendar__event-heading').text());
      const location = clean(row.find('.sa-calendar__event-location').text()).replace(/^,\s*/, '');
      const source = new URL(row.find('.sa-calendar__event-link').attr('href') || '', BASE);
      const eventId = source.searchParams.get('AID');
      const sectionId = source.searchParams.get('ID');
      const startTime = clean(row.find('.sa-calendar__time-start').text());
      const endTime = clean(row.find('.sa-calendar__time-end').text());
      const validTime = time => !time || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
      if (!Number.isInteger(day) || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()
        || !weekday || !team || !heading || !/^\d+$/.test(eventId || '') || !/^\d+$/.test(sectionId || '')
        || source.origin !== BASE || source.pathname !== '/kalender/' || !validTime(startTime) || !validTime(endTime)) {
        throw new Error('Malformed calendar event');
      }
      const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const key = `${sectionId}:${eventId}:${isoDate}`;
      if (seen.has(key)) return;
      seen.add(key);
      const homeAway = heading.match(/\s+(hemma|borta)$/i)?.[1].toLowerCase() || '';
      const isMatch = row.hasClass('sa-calendar__event--game');
      events.push({
        date: `${weekday} ${String(day).padStart(2, '0')}`, month: MONTHS[month - 1], year, isoDate,
        startTime, endTime, team, location, type: isMatch ? 'Match' : '',
        title: isMatch ? '' : heading,
        opponent: isMatch ? heading.replace(/\s+(hemma|borta)$/i, '') : '',
        homeAway, meetingTime: '', info: '', eventId, sourceUrl: source.href
      });
    });
  });
  // An empty or redesigned response must never erase the last working feed.
  if (!events.length) throw new Error('No calendar events found; refusing to replace saved data');
  return events;
}

export function parseActivityDetails(html) {
  const $ = cheerio.load(html);
  const root = $('.sa-activity-detail');
  if (root.length !== 1) throw new Error('Missing activity details');
  const meta = new Map();
  root.find('.sa-activity-detail__meta dt').each((_, node) => {
    meta.set(clean($(node).text()), clean($(node).next('dd').text()));
  });
  const team = clean(root.find('.sa-activity-detail__section').text());
  const sourceType = root.find('.sa-activity-detail__matchup').length ? 'Match' : meta.get('Typ');
  const type = ['Flerdagsaktivitet', 'Möte'].includes(sourceType) ? 'Övrigt' : sourceType;
  if (!team || !meta.get('När') || !['Träning', 'Match', 'Övrigt'].includes(type)) {
    throw new Error('Incomplete activity details or unknown activity type');
  }
  const description = root.find('.sa-activity-detail__description').clone();
  description.find('br').replaceWith('\n');
  description.find('p,div,li').append('\n');
  const info = description.text().replace(/\r/g, '').split('\n')
    .map(line => line.replace(/[\t ]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { team, type, sourceType, location: meta.get('Plats') || '', meetingTime: meta.get('Samling') || '', info };
}
