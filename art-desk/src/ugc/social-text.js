import { getLang } from './i18n.js';
import { msg } from './fluent.js';

// A solo edit was historically stored with the owner's id in both columns.
// Real collaborators may legitimately share a display name.
export function soloCredit(work) {
  return !!work?.ownerId && work.agentId === work.ownerId && work.agentName === work.ownerName;
}

export function socialText(key, lang = getLang(), vars) {
  return msg(lang, 'ui-' + key, vars);
}
