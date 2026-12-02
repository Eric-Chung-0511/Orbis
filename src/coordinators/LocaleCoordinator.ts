import {
  SUPPORTED_LOCALES,
  type LocaleCode,
  type TranslationKey,
} from "../domain/types.ts";
import { TranslationDictionary } from "../i18n/index.ts";

const LOCALE_STORAGE_KEY = "my_world_map.locale";
const DEFAULT_LOCALE: LocaleCode = "zh-TW";

export interface LocaleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LocaleCoordinatorOptions {
  readonly dictionary?: TranslationDictionary;
  readonly storage?: LocaleStorageLike | null;
  readonly storageKey?: string;
  readonly defaultLocale?: LocaleCode;
  readonly browserLanguages?: readonly string[] | null;
}

/**
 * Pure helper resolving the best initial UI/map locale from BCP 47 browser
 * language preferences. Any Chinese tag (`zh`, `zh-TW`, `zh-Hant`, `zh-HK`, etc.)
 * maps to `zh-TW`; any other explicit language tag (`en-US`, `ja-JP`, `fr-FR`, ...)
 * maps to `en` so international visitors immediately see English.
 */
export function detectPreferredLocale(
  languages?: readonly string[] | null,
  fallback: LocaleCode = DEFAULT_LOCALE,
): LocaleCode {
  if (!languages || languages.length === 0) {
    return fallback;
  }

  for (const raw of languages) {
    if (typeof raw !== "string") {
      continue;
    }
    const normalized = raw.trim().toLowerCase();
    if (!normalized) {
      continue;
    }
    if (normalized === "zh" || normalized.startsWith("zh-") || normalized.startsWith("zh_")) {
      return "zh-TW";
    }
    return "en";
  }

  return fallback;
}

/**
 * Layer 2 Coordinator:
 * Manages active UI/map locale state with automatic browser-language detection
 * on first launch (English for non-Chinese browsers, zh-TW for Chinese browsers),
 * persists user preference safely to localStorage, and delegates translation
 * lookup to TranslationDictionary.
 */
export class LocaleCoordinator {
  private readonly dictionary: TranslationDictionary;
  private readonly storage: LocaleStorageLike | null;
  private readonly storageKey: string;
  private locale: LocaleCode;

  public constructor(options: LocaleCoordinatorOptions = {}) {
    this.dictionary = options.dictionary ?? new TranslationDictionary();
    this.storageKey = options.storageKey ?? LOCALE_STORAGE_KEY;
    this.storage =
      options.storage !== undefined ? options.storage : this.resolveBrowserStorage();
    const browserLanguages =
      options.browserLanguages !== undefined
        ? options.browserLanguages
        : this.resolveBrowserLanguages();
    const fallbackLocale =
      options.defaultLocale ?? detectPreferredLocale(browserLanguages, DEFAULT_LOCALE);
    this.locale = this.loadInitialLocale(fallbackLocale);
    this.syncDocumentLang(this.locale);
  }

  public getLocale(): LocaleCode {
    return this.locale;
  }

  public setLocale(locale: LocaleCode): LocaleCode {
    if (!this.isValidLocale(locale)) {
      return this.locale;
    }
    this.locale = locale;
    this.persistLocale(locale);
    this.syncDocumentLang(locale);
    return this.locale;
  }

  public toggleLocale(): LocaleCode {
    const next: LocaleCode = this.locale === "zh-TW" ? "en" : "zh-TW";
    return this.setLocale(next);
  }

  public translate(
    key: TranslationKey,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return this.dictionary.get(this.locale, key, params);
  }

  public getTranslations(): Readonly<Record<TranslationKey, string>> {
    return this.dictionary.getDictionary(this.locale);
  }

  private loadInitialLocale(fallback: LocaleCode): LocaleCode {
    if (!this.storage) {
      return fallback;
    }
    try {
      const saved = this.storage.getItem(this.storageKey);
      if (saved && this.isValidLocale(saved)) {
        return saved;
      }
    } catch {
      // Ignore storage access errors in restricted environments.
    }
    return fallback;
  }

  private persistLocale(locale: LocaleCode): void {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(this.storageKey, locale);
    } catch {
      // Ignore storage quota/privacy mode failures gracefully.
    }
  }

  private resolveBrowserStorage(): LocaleStorageLike | null {
    try {
      if (typeof globalThis !== "undefined" && "localStorage" in globalThis) {
        return globalThis.localStorage;
      }
    } catch {
      return null;
    }
    return null;
  }

  private resolveBrowserLanguages(): readonly string[] | null {
    try {
      if (typeof window === "undefined" || !window.navigator) {
        return null;
      }
      if (Array.isArray(window.navigator.languages) && window.navigator.languages.length > 0) {
        return window.navigator.languages;
      }
      if (typeof window.navigator.language === "string" && window.navigator.language.trim()) {
        return [window.navigator.language];
      }
    } catch {
      return null;
    }
    return null;
  }

  private syncDocumentLang(locale: LocaleCode): void {
    try {
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.lang = locale === "zh-TW" ? "zh-Hant" : "en";
      }
    } catch {
      // Ignore DOM sync errors in non-browser environments.
    }
  }

  private isValidLocale(value: string): value is LocaleCode {
    return (SUPPORTED_LOCALES as readonly string[]).includes(value);
  }
}
