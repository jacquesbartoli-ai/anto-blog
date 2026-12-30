import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Test du script effectivement rendu par Astro. Le double du SDK n’a ni
// réseau ni stockage et ajoute les métadonnées sensibles d’une visite.
function blog(path = '/', { search = '', visible = true, pwa = false } = {}) {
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
  let now = 0;
  let context;
  let config;
  const posthog = {
    __SV: 1,
    init(_, options) {
      config = options;
      options.loaded(this);
      if (options.capture_pageview) this.capture('$pageview');
    },
    register(properties) { context = properties; },
    capture(event, properties, options) {
      const result = config.before_send({
        event, $set: { email: 'private' }, $set_once: { $initial_current_url: 'private' },
        properties: {
          ...context, ...properties, distinct_id: 'anonymous', token: 'test',
          $current_url: location.href, $referrer: 'https://other.invalid/?token=private',
          utm_source: 'private', $set_once: { $initial_referrer: 'private' }, email: 'private',
        },
      });
      if (result) events.push({ ...result, options });
    },
  };
  const document = { addEventListener, visibilityState: visible ? 'visible' : 'hidden' };
  const window = { posthog, document, location, addEventListener, matchMedia: () => ({ matches: pwa }) };
  runInNewContext(scripts[0][1], {
    window, posthog, document, location, URL, navigator: {}, performance: { now: () => now },
  });
  return {
    config, context, events, emit, posthog,
    tick(ms) { now += ms; },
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
    const { context, events, config } = blog(path);
    assert.deepEqual({ ...context }, {
      application: 'blog', suivi_application_version: 1, surface: 'blog', app_native: false,
      plateforme: 'web', mode_affichage: 'navigateur', ecran, page: path,
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].event, '$pageview');
    assert.equal(events[0].properties.ecran, ecran);
    assert.equal(config.persistence, 'memory');
    assert.equal(config.autocapture, false);
    assert.equal(config.disable_session_recording, true);
    assert.equal(config.person_profiles, 'identified_only');
  }
  assert.equal(blog('/', { pwa: true }).context.mode_affichage, 'pwa');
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
