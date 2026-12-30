import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';

const choice = 'anto:blog:choix:v1';
const visit = 'anto:blog:parcours:v1';
function storage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
    get length() { return entries.size; },
  };
}

// Test du script effectivement rendu par Astro. Le double du SDK n’a ni
// réseau ni stockage et ajoute les métadonnées sensibles d’une visite.
function blog(path = '/', {
  search = '', visible = true, pwa = false, referrer = '', activation,
  navigation = [{ type: 'navigate', redirectCount: 0 }],
  localStorage = storage(), sessionStorage = storage(), crypto = { randomUUID },
  clock = { time: 1_800_000_000_000 }, delayed = false, opener = false,
} = {}) {
  const file = 'dist' + (path === '/' ? '' : path) + '/index.html';
  const html = readFileSync(file, 'utf8');
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
    .filter(match => match[1].includes('suivi_application_version'));
  assert.equal(scripts.length, 1, file);
  const location = new URL('https://blog.heyanto.fr' + path + search);
  const events = [];
  const handlers = {};
  const addEventListener = (name, fn) => (handlers[name] ??= []).push(fn);
  const emit = (name, data = {}) => handlers[name]?.forEach(fn => fn(data));
  const elements = {};
  for (const name of ['mesure', 'cookies', 'refuser', 'accepter', 'retrait']) {
    assert.ok(html.includes('id="blog-' + name + '"'));
    elements[name] = {
      hidden: true, setAttribute() {}, focus() {},
      addEventListener(type, fn) { addEventListener(name + '-' + type, fn); },
      click() { emit(name + '-click'); },
    };
  }
  let now = 0;
  let context;
  let config;
  const posthog = {
    __SV: 1,
    init(_, options) {
      config = options;
      options.loaded(this);
      if (options.capture_pageview && !delayed) this.capture('$pageview');
    },
    register(properties) { context = properties; },
    capture(event, properties, options) {
      const result = config.before_send({
        event, $set: { email: 'private' }, $set_once: { $initial_current_url: 'private' },
        properties: {
          ...context, ...properties, distinct_id: 'anonymous', token: 'test',
          $session_id: 'private', $device_id: 'private', $window_id: 'private',
          ecran_precedent: 'private', navigation_version: 99, parcours_id: 'private',
          $current_url: location.href, $referrer: 'https://other.invalid/?token=private',
          utm_source: 'private', $set_once: { $initial_referrer: 'private' }, email: 'private',
        },
      });
      if (result) events.push({ ...result, options });
    },
  };
  const document = { referrer, addEventListener, visibilityState: visible ? 'visible' : 'hidden',
    getElementById: id => elements[id.replace(/^blog-/, '')] };
  const window = { posthog, document, location, opener, history: { length: 1 }, addEventListener, matchMedia: () => ({ matches: pwa }),
    navigation: activation ? { activation } : undefined };
  window.top = window;
  runInNewContext(scripts[0][1], {
    window, posthog, document, location, URL, navigator: {},
    localStorage, sessionStorage, crypto, Date: { now: () => clock.time },
    performance: { now: () => now, getEntriesByType: type => type === 'navigation' ? navigation : [] },
  });
  emit('DOMContentLoaded');
  return {
    config, context, events, emit, posthog, elements, localStorage, sessionStorage, clock,
    tick(ms) { now += ms; clock.time += ms; },
    visible(state) {
      document.visibilityState = state ? 'visible' : 'hidden';
      emit('visibilitychange');
    },
    click(href, cta, target = '') {
      const link = { href, target, getAttribute: () => cta, hasAttribute: () => false, textContent: 'private' };
      emit('click', { button: 0, target: { closest: () => link } });
    },
    exits: () => events.filter(e => e.event === 'ecran_quitte')
      .map(e => [e.properties.motif, e.properties.secondes_visibles]),
  };
}

test('chaque page statique a une seule vue, un écran stable et son chemin canonique', () => {
  const articles = readdirSync('dist/articles');
  assert.ok(articles.length > 0);
  for (const [path, ecran] of [
    ['/', 'recettes'], ['/metier', 'metier'], ['/newsletter', 'newsletter'],
    ...articles.map(slug => ['/articles/' + slug, 'article']),
  ]) {
    const { context, events, config, elements, localStorage, sessionStorage } = blog(path);
    assert.equal(elements.mesure.hidden, false);
    assert.equal(elements.cookies.hidden, false);
    assert.equal(localStorage.length, 0);
    assert.equal(sessionStorage.length, 0);
    assert.equal('parcours_id' in events[0].properties, false);
    assert.deepEqual({ ...context }, {
      application: 'blog', suivi_application_version: 1, surface: 'blog', app_native: false,
      plateforme: 'web', mode_affichage: 'navigateur', ecran, page: path,
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].event, '$pageview');
    assert.equal(events[0].properties.ecran, ecran);
    assert.equal(events[0].properties.navigation_version, 1);
    assert.equal('ecran_precedent' in events[0].properties, false);
    assert.equal(config.persistence, 'memory');
    assert.equal(config.disable_persistence, true);
    assert.equal(config.autocapture, false);
    assert.equal(config.disable_session_recording, true);
    assert.equal(config.person_profiles, 'identified_only');
  }
  assert.equal(blog('/', { pwa: true }).context.mode_affichage, 'pwa');
});

const origin = 'https://blog.heyanto.fr';

test('chaque chemin publié peut être la source, sans requête ni identifiant', () => {
  const sources = ['/', '/metier', '/newsletter', ...readdirSync('dist/articles').map(slug => '/articles/' + slug)];
  for (const path of sources) {
    const referrer = origin + path + (path === '/' ? '' : '/') + '?utm_source=private&gclid=private';
    const destination = path === '/' ? '/metier' : '/';
    const { events, context } = blog(destination, { referrer });
    assert.equal(events.length, 1);
    assert.equal(events[0].properties.page, destination);
    assert.equal(events[0].properties.ecran, destination === '/' ? 'recettes' : 'metier');
    assert.equal(events[0].properties.suivi_application_version, 1);
    assert.equal(events[0].properties.navigation_version, 1);
    assert.equal(events[0].properties.ecran_precedent, path);
    assert.equal('ecran_precedent' in context, false);
    assert.doesNotMatch(JSON.stringify(events), /private|utm_source|gclid/);
  }
});

test('le navigateur peut confirmer la page précédente sans référent, uniquement sur la vue', () => {
  const activation = { navigationType: 'push', from: { url: origin + '/metier/?utm_source=private' } };
  const b = blog('/newsletter', { activation });
  assert.equal(b.events[0].properties.ecran_precedent, '/metier');
  b.click('https://heyanto.fr/', 'nav_decouvrir', '_blank');
  b.posthog.capture('$pageleave');
  b.emit('pagehide', { persisted: true });
  b.emit('pageshow', { persisted: true });
  assert.equal(b.events.filter(event => event.event === '$pageview').length, 1);
  for (const { properties } of b.events.slice(1)) {
    assert.equal('ecran_precedent' in properties, false);
    assert.equal('navigation_version' in properties, false);
  }
  assert.doesNotMatch(JSON.stringify(b.events), /private/);
});

test('ignore les sources externes, privées, non publiées ou ambiguës', () => {
  for (const referrer of [
    'mal formé', 'https://heyanto.fr/', 'https://blog.heyanto.fr.autre.invalid/metier',
    'http://blog.heyanto.fr/metier', 'https://private@blog.heyanto.fr/metier',
    origin + '/fr/signup', origin + '/articles/private', origin + '/articles/%61bondance',
    origin + '/private/../metier', origin + '//', origin + '/metier?token=private',
    origin + '/metier?email=private', origin + '/metier#private', origin + '/newsletter/',
  ]) {
    for (const options of [{ referrer }, { activation: { navigationType: 'push', from: { url: referrer } } }]) {
      const { events } = blog('/newsletter', options);
      assert.equal(events.length, 1);
      assert.equal(events[0].properties.navigation_version, 1);
      assert.equal('ecran_precedent' in events[0].properties, false, referrer);
      assert.doesNotMatch(JSON.stringify(events), /private/);
    }
  }
});

test('ne déduit aucune transition lors des rechargements, retours ou navigations incertaines', () => {
  const referrer = origin + '/metier';
  for (const navigation of [[], null, [{ type: 'reload' }], [{ type: 'back_forward' }],
    [{ type: 'prerender' }], [{ type: 'navigate', redirectCount: 1 }], [{ type: 'navigate' }, { type: 'navigate' }]]) {
    const { events } = blog('/', { referrer, navigation });
    assert.equal('ecran_precedent' in events[0].properties, false);
  }
  for (const navigationType of ['reload', 'traverse']) {
    const activation = { navigationType, from: { url: referrer } };
    const { events } = blog('/', { activation });
    assert.equal('ecran_precedent' in events[0].properties, false);
  }
  for (const url of [origin + '/newsletter', referrer + '#access_token=private', 'https://other.invalid/metier']) {
    const { events } = blog('/', { referrer, activation: { navigationType: 'push', from: { url } } });
    assert.equal('ecran_precedent' in events[0].properties, false);
  }
});

test('pas de doublon après masquage, fermeture ou restauration depuis le cache', () => {
  const b = blog('/newsletter', { visible: false });
  b.tick(50000);
  b.visible(true);
  b.tick(2000);
  b.emit('pageshow');
  b.tick(1000);
  b.visible(false);
  b.emit('pagehide', { persisted: true });
  b.tick(100000);
  b.emit('pageshow', { persisted: true });
  b.visible(true);
  b.tick(6000);
  b.emit('pagehide');
  b.visible(false);
  assert.deepEqual(b.exits(), [['arriere_plan', 3], ['fermeture', 6]]);
  for (const { properties, options } of b.events.slice(1)) {
    assert.equal(properties.ecran, 'newsletter');
    assert.equal(options.transport, 'sendBeacon');
    assert.equal(options.send_instantly, true);
  }
});

test('navigation interne et retour au premier plan', () => {
  const b = blog();
  b.tick(4000);
  b.click('/metier');
  b.emit('pagehide', { persisted: true });
  b.emit('pageshow', { persisted: true });
  b.tick(1000);
  b.visible(false);
  b.tick(30000);
  b.visible(true);
  b.tick(5000);
  b.click('/newsletter');
  b.visible(false);
  b.emit('pagehide');
  assert.deepEqual(b.exits(), [['navigation', 4], ['arriere_plan', 1], ['navigation', 5]]);
});

test('aucune initialisation via un lien privé', () => {
  for (const search of ['?token=private', '?utm_source=social&email=private', '#access_token=private']) {
    const b = blog('/newsletter', { search });
    b.emit('pagehide');
    assert.equal(b.config, undefined);
    assert.equal(b.events.length, 0);
  }
});

test('URL canoniques, CTA publics et aucune saisie, même dans les métadonnées du SDK', () => {
  const b = blog('/newsletter', { search: '?utm_source=private' });
  b.click('https://heyanto.fr/?utm_source=private', 'nav_decouvrir', '_blank');
  b.click('https://heyanto.fr/a-propos.html', 'article_auteur', '_blank');
  b.click('https://heyanto.fr/?token=private', 'nav_decouvrir');
  b.click('https://heyanto.fr/private', 'footer_logo');
  b.click('https://private.heyanto.fr/', 'footer_essayer');
  b.click('https://heyanto.fr/', 'private');
  b.emit('input', { value: 'private' });
  b.posthog.capture('$autocapture', { value: 'private' });
  b.visible(false);
  assert.deepEqual(b.events.map(e => e.event), ['$pageview', 'blog_cta_clic', 'blog_cta_clic', 'ecran_quitte']);
  assert.equal(b.events[1].properties.href, 'https://heyanto.fr/');
  assert.equal(b.events[2].properties.cta, 'article_auteur');
  assert.equal(b.events[3].properties.motif, 'arriere_plan');
  for (const { properties } of b.events) {
    assert.equal(properties.$current_url, 'https://blog.heyanto.fr/newsletter');
    assert.equal(properties.distinct_id, 'anonymous');
    assert.equal(properties.token, 'test');
  }
  assert.doesNotMatch(JSON.stringify(b.events), /private/);
});

test('OK marque le début sur la page en cours, sans doubler une vue ni recopier les données du SDK', () => {
  const b = blog('/metier');
  b.posthog.capture('parcours_debut', { parcours_id: randomUUID() });
  assert.equal(b.events.length, 1);
  b.elements.accepter.click();
  const id = b.events[1].properties.parcours_id;
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(b.elements.mesure.hidden, true);
  assert.deepEqual(b.events.map(e => e.event), ['$pageview', 'parcours_debut']);
  assert.equal(b.events[1].properties.page, '/metier');
  assert.equal(b.events[1].properties.ecran, 'metier');
  assert.equal(b.events[0].properties.parcours_id, undefined);
  assert.equal(b.context.parcours_id, undefined);
  assert.deepEqual(JSON.parse(b.localStorage.getItem(choice)), {
    yes: true, expires: b.clock.time + 180 * 86400000,
  });
  assert.equal(b.localStorage.length, 1);
  assert.equal(b.sessionStorage.length, 1);
  assert.equal(JSON.parse(b.sessionStorage.getItem(visit)).id, id);
  b.elements.cookies.click();
  b.elements.accepter.click();
  b.posthog.capture('parcours_debut');
  b.posthog.capture('blog_cta_clic', { cta: 'private', href: 'private' });
  b.posthog.capture('ecran_quitte', { motif: 'private', secondes_visibles: 'private' });
  b.posthog.capture('inconnu');
  b.click('https://heyanto.fr/', 'nav_decouvrir', '_blank');
  b.emit('pagehide');
  assert.deepEqual(b.events.map(e => e.event), ['$pageview', 'parcours_debut', 'blog_cta_clic', 'ecran_quitte']);
  for (const { properties } of b.events.slice(1)) assert.equal(properties.parcours_id, id);
  assert.doesNotMatch(JSON.stringify(b.events), /private|accord_blog/);

  const next = blog('/newsletter', b);
  assert.equal(next.events[0].properties.parcours_id, id);
  assert.equal(next.elements.mesure.hidden, true);
  const tab = blog('/', { localStorage: b.localStorage });
  assert.notEqual(tab.events[0].properties.parcours_id, id);
  const copied = storage();
  copied.setItem(visit, b.sessionStorage.getItem(visit));
  const child = blog('/', { localStorage: b.localStorage, sessionStorage: copied, opener: true });
  assert.notEqual(child.events[0].properties.parcours_id, id);
});

test('la vue initiale reste indépendante si le SDK prend du retard', () => {
  const b = blog('/', { delayed: true });
  b.elements.accepter.click();
  b.posthog.capture('$pageview');
  assert.deepEqual(b.events.map(e => e.event), ['parcours_debut', '$pageview']);
  assert.equal(b.events[1].properties.parcours_id, undefined);
});

test('refus, retrait dans un autre onglet et retour du cache coupent la liaison sans supprimer les vues', () => {
  const b = blog();
  b.elements.refuser.click();
  assert.equal(b.sessionStorage.length, 0);
  assert.deepEqual(JSON.parse(b.localStorage.getItem(choice)), { yes: false, expires: b.clock.time + 180 * 86400000 });
  const denied = blog('/newsletter', b);
  assert.equal(denied.elements.mesure.hidden, true);
  assert.equal(denied.events[0].properties.parcours_id, undefined);
  denied.elements.cookies.click();
  denied.elements.accepter.click();
  const id = denied.events[1].properties.parcours_id;
  const other = blog('/metier', { localStorage: b.localStorage });
  other.elements.cookies.click();
  assert.equal(other.elements.retrait.hidden, false);
  other.elements.refuser.click();
  assert.equal(other.sessionStorage.length, 0);
  denied.emit('storage', { key: choice });
  assert.equal(denied.sessionStorage.length, 0);
  denied.emit('pageshow', { persisted: true });
  denied.click('https://heyanto.fr/', 'footer_essayer');
  assert.equal(denied.events.at(-1).properties.parcours_id, undefined);
  denied.elements.cookies.click();
  denied.elements.accepter.click();
  assert.notEqual(denied.events.at(-1).properties.parcours_id, id);
  denied.localStorage.removeItem(choice);
  denied.emit('storage', { key: null });
  assert.equal(denied.elements.mesure.hidden, false);
  assert.equal(denied.sessionStorage.length, 0);
});

test('renouvelle après 30 minutes sans événement, expiration du choix après 180 jours', () => {
  const b = blog();
  b.elements.accepter.click();
  const initial = b.events.at(-1).properties.parcours_id;
  b.tick(30 * 60000 - 1);
  b.click('https://heyanto.fr/', 'footer_logo');
  assert.equal(b.events.at(-1).properties.parcours_id, initial);
  b.tick(30 * 60000);
  b.click('https://heyanto.fr/', 'footer_logo');
  assert.notEqual(b.events.at(-1).properties.parcours_id, initial);
  assert.ok(b.events.at(-1).properties.parcours_id);
  b.tick(180 * 86400000);
  const expired = blog('/metier', b);
  assert.equal(expired.events[0].properties.parcours_id, undefined);
  assert.equal(expired.elements.mesure.hidden, false);
  assert.equal(b.localStorage.length + b.sessionStorage.length, 0);
});

test('stockage ou génération indisponibles, pas de liaison de secours', () => {
  const fail = () => { throw new Error('blocked'); };
  const broken = { getItem: fail, setItem: fail, removeItem: fail };
  for (const options of [{ localStorage: broken }, { sessionStorage: broken }, { crypto: {} },
    { crypto: { randomUUID: () => 'private' } }]) {
    const b = blog('/', options);
    b.elements.accepter.click();
    b.emit('pagehide');
    assert.deepEqual(b.events.map(e => e.event), ['$pageview', 'ecran_quitte']);
    assert.doesNotMatch(JSON.stringify(b.events), /private|parcours_id/);
  }
  const b = blog();
  b.elements.accepter.click();
  b.localStorage.setItem = fail;
  b.elements.cookies.click();
  b.elements.refuser.click();
  b.emit('pagehide');
  assert.equal(b.events.at(-1).properties.parcours_id, undefined);
  assert.equal(b.sessionStorage.length, 0);
});

test('les liens privés ne montrent ni demande ni réglage, même avec un accord antérieur', () => {
  const b = blog();
  b.elements.accepter.click();
  const previous = b.sessionStorage.getItem(visit);
  const blocked = blog('/newsletter', { ...b, search: '?email=private' });
  assert.equal(blocked.elements.mesure.hidden, true);
  assert.equal(blocked.elements.cookies.hidden, true);
  assert.equal(blocked.events.length, 0);
  assert.equal(b.sessionStorage.getItem(visit), previous);
});
