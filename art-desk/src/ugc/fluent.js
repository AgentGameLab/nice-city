import { FluentBundle, FluentResource } from '../../vendor/fluent/bundle/index.js';
import { resources } from './locales/resources.generated.js';

const bundles = new Map();

function resolveLocale(lang) {
  if (typeof lang !== 'string' || !lang) return 'en';
  if (Object.hasOwn(resources, lang)) return lang;
  try {
    const locale = new Intl.Locale(lang.replaceAll('_', '-'));
    for (const tag of [locale.baseName, locale.language, locale.maximize().baseName]) {
      if (Object.hasOwn(resources, tag)) return tag;
    }
    if (locale.language === 'zh') return 'zh-CN';
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return 'en';
}

function bundleFor(locale) {
  if (!bundles.has(locale)) {
    const bundle = new FluentBundle(locale, { useIsolating: true });
    const errors = bundle.addResource(new FluentResource(resources[locale]));
    if (errors.length) throw new AggregateError(errors, 'Invalid Fluent resource: ' + locale);
    bundles.set(locale, bundle);
  }
  return bundles.get(locale);
}

// Returns plain text, including Fluent's directional isolates. Escape it at the output boundary.
// Pass raw numbers for CLDR plural selection and a Date or epoch milliseconds for DATETIME.
export function msg(lang, id, vars = {}, attr) {
  const locale = resolveLocale(lang);
  const bundle = bundleFor(locale);
  const entry = bundle.getMessage(id);
  const path = locale + '/' + id + (attr === undefined ? '' : '.' + attr);
  const pattern = attr === undefined ? entry?.value
    : entry && Object.hasOwn(entry.attributes, attr) ? entry.attributes[attr] : null;
  if (pattern == null) throw new ReferenceError('Missing Fluent message: ' + path);
  try {
    // Do not pass an errors array. A missing variable must throw, never render a placeholder.
    return bundle.formatPattern(pattern, vars);
  } catch (error) {
    throw new Error('Fluent ' + path + ': ' + error.message, { cause: error });
  }
}
