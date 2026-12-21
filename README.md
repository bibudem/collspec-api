# API Collspec

API Express.js qui expose les items vedettes de Collspec (DSpace) : items marqués vedette, avec les images de leur bundle `VEDETTE`.

## Installation

Prérequis : [Node.js](https://nodejs.org/) et l'accès à un serveur DSpace Collspec.

```bash
git clone https://github.com/bibudem/collspec-api.git
cd collspec-api
npm install
```

## Configuration

Dans `config.js` :

| Clé                     | Rôle                                                  |
| ----------------------- | ----------------------------------------------------- |
| `apiCollspecUrl`        | URL de l'API REST DSpace (ex. `http://localhost:8080/server`) |
| `uiCollspecUrl`         | Origine autorisée par CORS (interface Collspec)        |
| `logsRep`               | Fichier des journaux d'erreurs (local seulement)       |
| `requestTimeoutMs`      | Délai maximal d'un appel à DSpace (10 s)               |
| `pageSize`              | Taille des pages de recherche DSpace (100)             |
| `maxConcurrentRequests` | Appels simultanés à DSpace (5)                         |
| `cacheTtlMs`            | Durée du cache des items vedettes (5 min, `0` = sans cache) |

Le port d'écoute est lu dans la variable d'environnement `PORT` (3000 par défaut). Les erreurs sont écrites dans la console ; en local, elles sont aussi écrites dans `logsRep`.

## Démarrage

```bash
npm start
```

L'application exporte aussi `handler` (via `serverless-http`) pour un déploiement AWS Lambda.

## Tests

```bash
npm test
```

Les tests simulent un serveur DSpace ; ils ne demandent aucun accès réseau.

## Endpoints

| Route                         | Réponse                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /api/vedette`            | Tous les items vedettes (`collspec.vedette:true`), dans un ordre aléatoire               |
| `GET /api/vedette/:scope`     | Items vedettes (`collspec.vedette:true`) d'une collection ou communauté (UUID `scope`)   |
| `GET /api/vedette/:limit/:scope` | Au plus `limit` items vedettes de collection (`collspec.vedettecoll:true`) pour `scope`, avec `totalCount` |
| `GET /health`                 | Vérification de l'état du service                                                        |

Exemple : `http://localhost:3000/api/vedette/3/<UUID_DE_LA_COLLECTION>`

`limit` doit être un entier positif, sinon l'API répond `400`. Les résultats sont gardés en cache (voir `cacheTtlMs`), mais l'ordre est mélangé à chaque appel.

## Crédits

Projet des [Bibliothèques de l'Université de Montréal](https://bib.umontreal.ca).

- Développé par : Natalia Jabinschi
- Équipe responsable : DRIN

## Licence

[MIT](LICENSE) © Université de Montréal (Bibliothèques)
