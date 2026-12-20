'use strict';

/**
 * Date helpers that work on 'YYYY-MM-DD' strings in UTC, so results never
 * depend on the server's local time zone.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function toUtcDate(iso) {
  return new Date(`${iso}T00:00:00Z`);
}

function toIso(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(iso, days) {
  return toIso(new Date(toUtcDate(iso).getTime() + days * DAY_MS));
}

/** Whole days from a to b (b - a). */
function diffDays(a, b) {
  return Math.round((toUtcDate(b).getTime() - toUtcDate(a).getTime()) / DAY_MS);
}

/** Every calendar day from start to end, inclusive. */
function eachDay(start, end) {
  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  return days;
}

function isWeekend(iso) {
  const day = toUtcDate(iso).getUTCDay();
  return day === 0 || day === 6;
}

/** Working days (Mon–Fri, minus holidays) from start to end, inclusive. */
function workingDays(start, end, holidays = []) {
  const holidaySet = new Set(holidays);
  return eachDay(start, end).filter((d) => !isWeekend(d) && !holidaySet.has(d));
}

/** Groups working days by calendar year: { 2026: 2, 2027: 1 }. */
function countByYear(days) {
  return days.reduce((acc, d) => {
    const year = Number(d.slice(0, 4));
    acc[year] = (acc[year] || 0) + 1;
    return acc;
  }, {});
}

/** Today's date as 'YYYY-MM-DD' in the given IANA time zone. */
function todayInTimeZone(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function weekdayName(iso) {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(toUtcDate(iso));
}

module.exports = {
  isValidIsoDate,
  addDays,
  diffDays,
  eachDay,
  isWeekend,
  workingDays,
  countByYear,
  todayInTimeZone,
  weekdayName,
};
