# Vérifier les transitions du blog

Lancer `npm test` pour reconstruire les pages statiques et tester leur script intégré avec un double du SDK PostHog. Le test ne transmet aucune visite. Après une publication, vérifier que le HTML servi contient `navigation_version`. La règle de cache explicite de Vercel concerne les images.

## Contrôle dans le navigateur

1. Ouvrir directement la page d’accueil. La vue `$pageview` conserve `application = blog`, `suivi_application_version = 1`, `ecran = recettes`, `page = /` et porte `navigation_version = 1`. Le champ `ecran_precedent` est absent.
2. Suivre le lien Métier, puis Newsletter. Quand le navigateur confirme la provenance, les paires `ecran_precedent` et `page` valent successivement `/` → `/metier` et `/metier` → `/newsletter`. Pour un article, `ecran` vaut `article` et `page` contient son chemin publié.
3. Recharger la page, puis revenir en arrière. Aucun de ces gestes ne crée de transition. Une restauration depuis le cache de navigation ne génère pas de seconde vue.
4. Vérifier que les vues omettent les paramètres, les fragments, le référent brut et les identifiants de session, d’appareil et de fenêtre. La mesure utilise la mémoire de la page. Les événements de clic et de temps visible restent séparés des transitions.

## Lecture dans PostHog

Filtrer les vues du blog sur `navigation_version = 1`. Pour compter les passages observés, regrouper les vues qui disposent d’un précédent par `ecran_precedent` et `page`. Chaque paire décrit un passage entre deux pages publiées. Elle ne permet pas de reconstituer le trajet d’une personne.

Une vue sans précédent peut correspondre à une entrée directe, une origine externe, un rechargement ou une provenance masquée, privée ou incertaine. Certains navigateurs masquent à la fois le référent et l’URL précédente de l’API de navigation. Dans ce cas, seule la destination est connue.
