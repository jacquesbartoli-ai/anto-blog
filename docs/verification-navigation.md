# Vérifier les transitions du blog

Lancer `npm test` pour reconstruire les pages statiques et tester leur script intégré avec un double du SDK PostHog. Le test ne transmet aucune visite. Après une publication, vérifier que le HTML servi contient `navigation_version`. La règle de cache explicite de Vercel concerne les images.

## Contrôle dans le navigateur

1. Ouvrir directement la page d’accueil. La vue `$pageview` conserve `application = blog`, `suivi_application_version = 1`, `ecran = recettes`, `page = /` et porte `navigation_version = 1`. Le champ `ecran_precedent` est absent.
2. Suivre le lien Métier, puis Newsletter. Quand le navigateur confirme la provenance, les paires `ecran_precedent` et `page` valent successivement `/` → `/metier` et `/metier` → `/newsletter`. Pour un article, `ecran` vaut `article` et `page` contient son chemin publié.
3. Recharger la page, puis revenir en arrière. Aucun de ces gestes ne crée de transition. Une restauration depuis le cache de navigation ne génère pas de seconde vue.
4. Vérifier que les vues omettent les paramètres, les fragments, le référent brut et les identifiants de session, d’appareil et de fenêtre du SDK. PostHog fonctionne en mémoire, sans enregistrement de session. Les événements de clic et de temps visible restent séparés des transitions.

## Vérifier le choix de mesure

1. Utiliser un profil de test vierge et intercepter les envois PostHog avant de naviguer. Sans réponse ou après « Refuser », les comptages continuent sans `parcours_id`. Un lien privé, par exemple une URL avec un paramètre `token`, ne doit charger ni mesure ni demande.
2. Ouvrir « Cookies » en pied de page et sélectionner « OK ». Vérifier qu’un seul `parcours_debut` reprend la page et l’écran en cours, sans nouvelle vue. Le blog conserve uniquement le choix et sa date d’expiration pendant 180 jours dans le stockage local de son origine.
3. Vérifier que les événements autorisés suivants comportent le même `parcours_id` dans cet onglet. Cette référence aléatoire UUIDv4 est conservée dans le stockage de session de l’onglet. Elle change après 30 minutes sans événement mesuré et diffère dans un nouvel onglet. Sans stockage utilisable, aucun identifiant de parcours ne doit être transmis.
4. Sélectionner « Cookies » puis « Refuser ». Vérifier la suppression de la référence dans les onglets ouverts et l’absence de `parcours_id` sur les événements suivants. Le retrait ne supprime pas les événements déjà envoyés.

## Lecture dans PostHog

Filtrer les vues du blog sur `navigation_version = 1`. Pour compter les passages observés, regrouper les vues qui disposent d’un précédent par `ecran_precedent` et `page`. Chaque paire décrit un passage entre deux pages publiées. Pour étudier les suites de pages après accord, regrouper uniquement les événements avec un `parcours_id` par cette référence. Éviter de compter `parcours_debut` comme une deuxième vue.

Une vue sans précédent peut correspondre à une entrée directe, une origine externe, un rechargement ou une provenance masquée, privée ou incertaine. Certains navigateurs masquent à la fois le référent et l’URL précédente de l’API de navigation. Dans ce cas, seule la destination est connue.
