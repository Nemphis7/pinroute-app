// Letters with no accent to take off, written the way English speakers and timetables write them: Tromsø is "tromso",
// Łódź "lodz", Đà Nẵng "da nang". Pure: the server and the planner share this one table.
const PLAIN = { đ: 'd', Đ: 'D', ħ: 'h', Ħ: 'H', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', ı: 'i', ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'Ae', œ: 'oe', Œ: 'Oe', þ: 'th', Þ: 'Th', ð: 'd', Ð: 'D' };
const LETTERS = new RegExp(`[${Object.keys(PLAIN).join('')}]`, 'g');
export const plainLetters = (s) => s.replace(LETTERS, (c) => PLAIN[c]);
