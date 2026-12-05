import { describe, expect, it } from 'vitest';

import { detectLocale, interpolate, resolveLocale, translate, translatePlural } from './core';
import { en } from './en';
import { isMessageKey, metricLabel } from './labels';
import { ptBR } from './pt-BR';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('dictionaries', () => {
  it('pt-BR defines exactly the same keys as en', () => {
    expect(Object.keys(ptBR).sort()).toEqual(Object.keys(en).sort());
  });

  it('every translation keeps the same placeholders', () => {
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      expect({ key, vars: placeholders(ptBR[key]) }).toEqual({ key, vars: placeholders(en[key]) });
    }
  });

  it('has no empty strings', () => {
    for (const [key, value] of Object.entries(ptBR)) expect({ key, empty: value.trim() === '' }).toEqual({ key, empty: false });
    for (const [key, value] of Object.entries(en)) expect({ key, empty: value.trim() === '' }).toEqual({ key, empty: false });
  });

  it('defines plural forms in pairs', () => {
    const keys = Object.keys(en);
    for (const key of keys.filter((k) => k.endsWith('.one'))) expect(keys).toContain(key.replace(/\.one$/, '.other'));
    for (const key of keys.filter((k) => k.endsWith('.other'))) expect(keys).toContain(key.replace(/\.other$/, '.one'));
  });
});

describe('translate', () => {
  it('interpolates known placeholders and keeps unknown ones', () => {
    expect(interpolate('Get {name}', { name: 'LM Studio' })).toBe('Get LM Studio');
    expect(interpolate('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    expect(interpolate('plain')).toBe('plain');
  });

  it('translates per locale', () => {
    expect(translate('en', 'engine.get', { name: 'LM Studio' })).toBe('Get LM Studio');
    expect(translate('pt-BR', 'engine.get', { name: 'LM Studio' })).toBe('Baixar LM Studio');
  });

  it('picks plural forms with Intl.PluralRules', () => {
    expect(translatePlural('en', 'common.models', 1)).toBe('1 model');
    expect(translatePlural('en', 'common.models', 3)).toBe('3 models');
    expect(translatePlural('pt-BR', 'common.models', 1)).toBe('1 modelo');
    expect(translatePlural('pt-BR', 'common.models', 0)).toBe('0 modelo');
    expect(translatePlural('pt-BR', 'common.models', 2)).toBe('2 modelos');
  });

  it('labels metrics and falls back to the raw key', () => {
    const t = (key: keyof typeof en) => translate('en', key);
    expect(metricLabel(t, 'tg_tps')).toBe('Generation');
    expect(metricLabel(t, 'load_s')).toBe('Load time');
    expect(metricLabel(t, 'unknown_metric')).toBe('unknown_metric');
    expect(isMessageKey('nav.models')).toBe(true);
    expect(isMessageKey('nav.nope')).toBe(false);
  });
});

describe('locale detection', () => {
  it('maps browser languages to supported locales', () => {
    expect(detectLocale(['pt-BR', 'en-US'])).toBe('pt-BR');
    expect(detectLocale(['pt-PT'])).toBe('pt-BR');
    expect(detectLocale(['de-DE', 'en-GB'])).toBe('en');
    expect(detectLocale(['fr-FR'])).toBe('en');
    expect(detectLocale([])).toBe('en');
  });

  it('lets an explicit preference win over detection', () => {
    expect(resolveLocale('en', ['pt-BR'])).toBe('en');
    expect(resolveLocale('auto', ['pt-BR'])).toBe('pt-BR');
  });
});
