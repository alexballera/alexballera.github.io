import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const raiz = join(__dirname, '..');
const menuJs = readFileSync(join(raiz, 'src', 'scripts', 'menu.js'), 'utf8');
const switcherAstro = readFileSync(join(raiz, 'src', 'components', 'ui', 'LanguageSwitcher.astro'), 'utf8');

type Listener = (e: Record<string, unknown>) => void;

class FakeElement {
  classes = new Set<string>();
  attrs: Record<string, string> = {};
  listeners: Record<string, Listener[]> = {};
  focused = false;
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  classList = {
    add: (...c: string[]) => c.forEach((x) => this.classes.add(x)),
    remove: (...c: string[]) => c.forEach((x) => this.classes.delete(x)),
    contains: (c: string) => this.classes.has(c),
    toggle: (c: string) => (this.classes.delete(c) ? false : (this.classes.add(c), true)),
  };
  addEventListener(tipo: string, fn: Listener) {
    (this.listeners[tipo] ||= []).push(fn);
  }
  setAttribute(n: string, v: string) {
    this.attrs[n] = String(v);
  }
  getAttribute(n: string) {
    return this.attrs[n] ?? null;
  }
  contains(o: unknown) {
    return o === this || this.children.some((c) => c.contains(o));
  }
  focus() {
    this.focused = true;
  }
  closest() {
    return this.parentElement;
  }
  dispatch(tipo: string, extra: Record<string, unknown> = {}) {
    const e = { type: tipo, target: this, stopPropagation() {}, preventDefault() {}, ...extra };
    (this.listeners[tipo] || []).forEach((fn) => fn(e));
  }
}

describe('menu.js: consola limpia sin .hamburger ni #moreProjects', () => {
  it('se carga sin lanzar cuando document no tiene esos elementos', () => {
    const document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null };
    expect(() => runInNewContext(menuJs, { document, window: {} })).not.toThrow();
  });

  it('sigue registrando los listeners cuando los elementos existen', () => {
    const hamburger = new FakeElement();
    const more = new FakeElement();
    const mapa: Record<string, FakeElement> = {
      '.hamburger': hamburger,
      '#moreProjects': more,
      '.nav-links': new FakeElement(),
      '#containerProjects': new FakeElement(),
    };
    const document = { querySelector: (s: string) => mapa[s] ?? null };
    runInNewContext(menuJs, { document, window: {} });
    expect(hamburger.listeners.click?.length).toBe(1);
    expect(more.listeners.click?.length).toBe(1);
    hamburger.dispatch('click');
    expect(mapa['.nav-links'].classes.has('expanded')).toBe(true);
    more.dispatch('click');
    expect(more.classes.has('hidden')).toBe(true);
  });
});

function montarSwitcher() {
  const script = /<script>([\s\S]*?)<\/script>/.exec(switcherAstro)?.[1] ?? '';
  const js = script.replace(/\(abierto: boolean\)/g, '(abierto)').replace(/ as Node/g, '');
  const contenedor = new FakeElement();
  const switcher = new FakeElement();
  const menu = new FakeElement();
  switcher.parentElement = contenedor;
  menu.parentElement = contenedor;
  contenedor.children = [switcher, menu];
  menu.classes = new Set(['opacity-0', 'invisible']);
  switcher.attrs['aria-expanded'] = 'false';
  const docListeners: Record<string, Listener[]> = {};
  const document = {
    getElementById: (id: string) => (id === 'language-switcher' ? switcher : id === 'language-menu' ? menu : null),
    addEventListener: (t: string, fn: Listener) => (docListeners[t] ||= []).push(fn),
  };
  runInNewContext(js, { document, window: {} });
  (docListeners.DOMContentLoaded || []).forEach((fn) => fn({}));
  const emitirDoc = (t: string, e: Record<string, unknown>) => (docListeners[t] || []).forEach((fn) => fn(e));
  return { switcher, menu, contenedor, emitirDoc };
}

describe('LanguageSwitcher.astro: selector accesible (comportamiento)', () => {
  it('el click del botón abre y cierra el menú y actualiza aria-expanded', () => {
    const { switcher, menu } = montarSwitcher();
    switcher.dispatch('click');
    expect(menu.classes.has('visible')).toBe(true);
    expect(switcher.getAttribute('aria-expanded')).toBe('true');
    switcher.dispatch('click');
    expect(menu.classes.has('visible')).toBe(false);
    expect(switcher.getAttribute('aria-expanded')).toBe('false');
  });

  it('Escape cierra el menú, devuelve el foco al botón y deja aria-expanded=false', () => {
    const { switcher, menu, emitirDoc } = montarSwitcher();
    switcher.dispatch('click');
    emitirDoc('keydown', { key: 'Escape', target: menu });
    expect(menu.classes.has('visible')).toBe(false);
    expect(switcher.getAttribute('aria-expanded')).toBe('false');
    expect(switcher.focused).toBe(true);
  });

  it('otras teclas no cierran el menú', () => {
    const { switcher, menu, emitirDoc } = montarSwitcher();
    switcher.dispatch('click');
    emitirDoc('keydown', { key: 'a', target: menu });
    expect(menu.classes.has('visible')).toBe(true);
  });

  it('un click fuera del selector cierra el menú', () => {
    const { switcher, menu, emitirDoc } = montarSwitcher();
    switcher.dispatch('click');
    emitirDoc('click', { target: new FakeElement() });
    expect(menu.classes.has('visible')).toBe(false);
    expect(switcher.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('LanguageSwitcher.astro: aria-expanded coherente con la apertura por hover', () => {
  const marcado = switcherAstro.split('<script>')[0];
  const script = /<script>([\s\S]*?)<\/script>/.exec(switcherAstro)?.[1] ?? '';

  it('el menú no se abre solo por CSS (group-hover) o hay listeners que sincronizan aria-expanded', () => {
    const abrePorCss = /group-hover:(visible|opacity-100)/.test(marcado);
    const sincroniza =
      /mouseenter/.test(script) && /mouseleave/.test(script) && /focusin/.test(script) && /focusout/.test(script);
    expect(abrePorCss && !sincroniza, 'hover abre el menú con aria-expanded="false"').toBe(false);
  });

  it('ejecutable: mouseenter abre el menú con aria-expanded=true y mouseleave lo cierra', () => {
    const { switcher, menu } = montarSwitcher();
    const contenedor = switcher.parentElement as FakeElement;
    contenedor.dispatch('mouseenter');
    expect(switcher.getAttribute('aria-expanded')).toBe('true');
    expect(menu.classes.has('visible')).toBe(true);
    expect(menu.classes.has('invisible')).toBe(false);
    contenedor.dispatch('mouseleave');
    expect(switcher.getAttribute('aria-expanded')).toBe('false');
    expect(menu.classes.has('visible')).toBe(false);
  });

  it('el foco por teclado (focusin) no abre el menú; un click posterior sí', () => {
    const { switcher, menu, contenedor } = montarSwitcher();
    contenedor.dispatch('focusin');
    expect(switcher.getAttribute('aria-expanded')).toBe('false');
    expect(menu.classes.has('visible')).toBe(false);
    switcher.dispatch('click');
    expect(switcher.getAttribute('aria-expanded')).toBe('true');
    expect(menu.classes.has('visible')).toBe(true);
  });
});
