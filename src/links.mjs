// Links that Claude saves (booking pages, sources, answers) are shown as buttons in the planner and written into
// calendar files. Only plain web addresses are kept: never javascript:, data: or file: links, and never a link with
// spaces or line breaks, which could break out of a calendar line.
import { z } from 'zod';

export const isWebLink = (u) => typeof u === 'string' && /^https?:\/\/[^\s\x00-\x1f\x7f]+$/i.test(u) && URL.canParse(u);

export const webLink = (max = 2000) => z.string().max(max).refine(isWebLink, 'An http or https link');
