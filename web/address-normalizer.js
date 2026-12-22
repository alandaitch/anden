(function exposeAddressNormalizer(root) {
  'use strict';

  const ACRONYMS = new Set([
    'AMBA', 'AU', 'AX', 'CABA', 'GBA', 'RN', 'RP', 'TC', 'UBA', 'UNLP', 'UTN', 'YPF',
  ]);
  const CONNECTORS = new Set([
    'A', 'AL', 'AND', 'DA', 'DAS', 'DE', 'DEL', 'DO', 'DOS', 'E', 'EL', 'EM',
    'LA', 'LAS', 'LOS', 'OF', 'THE', 'Y',
  ]);
  const ABBREVIATIONS = new Map([
    ['ALMTE', 'Almte.'], ['CNEL', 'Cnel.'], ['DR', 'Dr.'], ['DRA', 'Dra.'],
    ['GRAL', 'Gral.'], ['ING', 'Ing.'], ['INT', 'Int.'], ['PRES', 'Pres.'],
    ['PTE', 'Pte.'], ['TTE', 'Tte.'],
  ]);
  const ROAD_TYPES = new Map([
    ['AV', 'Av.'], ['AVENIDA', 'Av.'],
    ['CALLE', 'Calle'],
    ['DIAG', 'Diagonal'], ['DIAGONAL', 'Diagonal'],
    ['PASAJE', 'Pje.'], ['PJE', 'Pje.'],
  ]);
  const GIVEN_NAMES = new Set([
    'ALBERTO', 'ALEJANDRO', 'ALFREDO', 'ANDRES', 'ANGEL', 'ANTONIO', 'ARTURO',
    'BARTOLOME', 'BERNARDINO', 'CARLOS', 'DOMINGO', 'EDUARDO', 'EMILIO',
    'ENRIQUE', 'ERNESTO', 'ESTANISLAO', 'EVA', 'FACUNDO', 'FELIPE', 'FERNANDO',
    'FRANCISCO', 'GUILLERMO', 'HIPOLITO', 'IGNACIO', 'JACINTO', 'JOAQUIN',
    'JOSE', 'JUAN', 'JULIAN', 'JULIO', 'JUSTO', 'LEANDRO', 'LORENZO', 'LUIS', 'MANUEL',
    'MARCOS', 'MARIANO', 'MARIO', 'MARTIN', 'MIGUEL', 'NICOLAS', 'OSVALDO',
    'PEDRO', 'RAFAEL', 'RAMON', 'RAUL', 'RICARDO', 'ROBERTO', 'ROQUE', 'SANTIAGO',
    'TOMAS', 'VICENTE',
  ]);
  const ROLE_WORDS = new Map([
    ['ALMIRANTE', 'Almirante'], ['CORONEL', 'Coronel'], ['DOCTOR', 'Doctor'],
    ['FRAY', 'Fray'], ['GENERAL', 'General'], ['INGENIERO', 'Ingeniero'],
    ['PRESIDENTE', 'Presidente'],
  ]);
  const TERMINAL_RE = /^(?:ESTACI[OÓ]N|METROB[UÚ]S|PARADOR|TERMINAL)\b/iu;
  const CROSSING_RE = /\s+(Y|X|\/)\s+/iu;
  const WORD_RE = /\p{L}+(?:[.'’]\p{L}+)*\.?/gu;

  function plainWord(value) {
    return String(value || '').replace(/[.'’]/g, '').toLocaleUpperCase('es-AR');
  }

  function wordKey(value) {
    return plainWord(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function canonicalRoadType(value) {
    return ROAD_TYPES.get(wordKey(value)) || null;
  }

  function humanizeWords(value) {
    const source = String(value || '');
    return source.replace(WORD_RE, (word, offset) => {
      const plain = plainWord(word);
      const key = wordKey(word);
      const atStart = !/[\p{L}\p{N}]/u.test(source.slice(0, offset));
      const roadType = canonicalRoadType(word);
      if (roadType) return roadType;
      if (ACRONYMS.has(key) || /^(?:[IVXLCDM]+)$/u.test(key)) return plain;
      if (ABBREVIATIONS.has(key)) return ABBREVIATIONS.get(key);
      if (ROLE_WORDS.has(key)) return ROLE_WORDS.get(key);
      if (!atStart && CONNECTORS.has(key)) return plain.toLocaleLowerCase('es-AR');

      const letters = word.replace(/\./g, '');
      if (letters !== letters.toLocaleUpperCase('es-AR')) return word;
      if (plain.length === 1) return plain + (word.endsWith('.') ? '.' : '');
      return plain[0].toLocaleUpperCase('es-AR') + plain.slice(1).toLocaleLowerCase('es-AR') + (word.endsWith('.') ? '.' : '');
    });
  }

  function normalizeLegacyPersonName(value) {
    const words = String(value || '').trim().split(/\s+/u);
    if (words.length < 2) return value;

    const isRole = (word) => ROLE_WORDS.has(wordKey(word)) || ABBREVIATIONS.has(wordKey(word));
    const canonicalRole = (word) => ROLE_WORDS.get(wordKey(word)) || ABBREVIATIONS.get(wordKey(word));
    const prefixRoles = [];
    let cursor = 0;
    while (cursor < words.length && isRole(words[cursor])) {
      prefixRoles.push(canonicalRole(words[cursor]));
      cursor += 1;
    }

    const core = words.slice(cursor);
    const trailingRoleAt = core.findIndex((word, index) => index > 0 && isRole(word));
    const base = trailingRoleAt > 0 ? core.slice(0, trailingRoleAt) : core;
    const descriptor = trailingRoleAt > 0 ? core.slice(trailingRoleAt + 1) : [];
    if (trailingRoleAt > 0) prefixRoles.push(canonicalRole(core[trailingRoleAt]));

    const givenAt = base.findIndex((word, index) => index > 0 && GIVEN_NAMES.has(wordKey(word)));
    const person = givenAt > 0 ? [...base.slice(givenAt), ...base.slice(0, givenAt)] : base;
    const output = [...prefixRoles, ...person].join(' ');
    return descriptor.length ? `${output} - ${descriptor.join(' ')}` : output;
  }

  function normalizeRoadComponent(value) {
    let text = String(value || '').trim().replace(/\s+/gu, ' ');
    if (!text) return '';

    let houseNumber = '';
    let legacyOrder = false;
    const leading = text.match(/^(\d{1,5}(?:-\d{1,5})?[A-Z]?)\s+(.+)$/iu);
    if (leading) {
      const rest = leading[2];
      const typedRoad = /^(?:AV(?:ENIDA)?\.?|CALLE|DIAG(?:ONAL)?\.?|PASAJE|PJE\.?)\s/iu.test(rest)
        || /\s(?:AV(?:ENIDA)?\.?|CALLE|DIAG(?:ONAL)?\.?|PASAJE|PJE\.?)$/iu.test(rest);
      const alreadyHasHouseNumber = /\s\d{1,5}(?:-\d{1,5})?[A-Z]?$/iu.test(rest);
      const calendarStreet = /^(?:(?:DE|DEL)\s+)?(?:ABRIL|AGOSTO|DICIEMBRE|ENERO|FEBRERO|JULIO|JUNIO|MARZO|MAYO|NOVIEMBRE|OCTUBRE|SEPTIEMBRE)\b/iu.test(rest);
      if (typedRoad || (!alreadyHasHouseNumber && !calendarStreet)) {
        houseNumber = leading[1];
        text = rest;
        legacyOrder = true;
      }
    }

    const trailingType = text.match(/^(.*\S)\s+(AV(?:ENIDA)?\.?|CALLE|DIAG(?:ONAL)?\.?|PASAJE|PJE\.?)$/iu);
    if (trailingType) {
      text = `${canonicalRoadType(trailingType[2])} ${trailingType[1]}`;
      legacyOrder = true;
    } else {
      const leadingType = text.match(/^(AV(?:ENIDA)?\.?|CALLE|DIAG(?:ONAL)?\.?|PASAJE|PJE\.?)\s+(.+)$/iu);
      if (leadingType) text = `${canonicalRoadType(leadingType[1])} ${leadingType[2]}`;
    }

    if (legacyOrder) {
      const type = text.match(/^(Av\.|Calle|Diagonal|Pje\.)\s+(.+)$/u);
      if (type) text = `${type[1]} ${normalizeLegacyPersonName(type[2])}`;
      else text = normalizeLegacyPersonName(text);
    }

    text = humanizeWords(text);
    return houseNumber ? `${text} ${houseNumber}` : text;
  }

  function normalizeSegment(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    if (TERMINAL_RE.test(text)) return humanizeWords(text);

    const parts = text.split(CROSSING_RE);
    if (parts.length === 1) return normalizeRoadComponent(text);
    let output = normalizeRoadComponent(parts[0]);
    for (let index = 1; index < parts.length; index += 2) {
      const separator = parts[index] === '/' ? ' / ' : ` ${parts[index].toLocaleLowerCase('es-AR')} `;
      output += separator + normalizeRoadComponent(parts[index + 1]);
    }
    return output;
  }

  function classifyArgentineAddress(value) {
    const text = String(value || '').trim();
    if (!text) return 'properName';
    if (TERMINAL_RE.test(text)) return 'terminal';
    if (CROSSING_RE.test(text)) return 'crossing';
    if (/^\d{1,5}(?:-\d{1,5})?\s+\S/u.test(text)
      || /\s\d{1,5}(?:-\d{1,5})?[A-Z]?$/iu.test(text)
      || /(?:^|\s)(?:AV(?:ENIDA)?\.?|CALLE|DIAG(?:ONAL)?\.?|PASAJE|PJE\.?)(?:\s|$)/iu.test(text)) return 'postal';
    return 'properName';
  }

  function normalizeArgentineAddress(value) {
    return String(value || '')
      .trim()
      .replace(/\s+/gu, ' ')
      .split(/\s*,\s*/u)
      .map(normalizeSegment)
      .filter(Boolean)
      .join(', ');
  }

  const api = { classifyArgentineAddress, normalizeArgentineAddress };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AndenAddress = api;
}(typeof globalThis === 'object' ? globalThis : this));
