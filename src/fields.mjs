// What every file with tools uses: a calendar date and a currency code as input, and an answer or a refusal as text.
import { z } from 'zod';

const realDate = (s) => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
export const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD').refine(realDate, 'not a calendar date');
export const CURRENCY = z.string().regex(/^[A-Za-z]{3}$/, 'a 3-letter currency code');
export const text = (t) => ({ type: 'text', text: t });
export const fail = (msg) => ({ isError: true, content: [text(msg)] });
