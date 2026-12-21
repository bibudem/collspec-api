const express = require('express');
const axios = require('axios');
const http = require('http');
const https = require('https');
const winston = require('winston');
const config = require('./config');
const cors = require('cors');
// AJOUTER pour Lambda
const serverless = require('serverless-http');

const isLambda = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);

const app = express();

// Utilisez CORS middleware
const corsOptions = {
    origin: config.uiCollspecUrl,
    methods: 'GET,PUT,POST,DELETE',
    credentials: true,
    optionsSuccessStatus: 204,
    allowedHeaders: 'Content-Type, x-correlation-id, x-referrer, Authorization'
};

app.use(cors(corsOptions));

app.use(express.json());

// Configuration des logs avec winston :
// console partout (CloudWatch sur Lambda), fichier seulement en local (le disque de Lambda est en lecture seule)
const logFormat = winston.format.combine(
    winston.format.errors({ stack: true }),
    winston.format.timestamp(),
    winston.format.json()
);
const transports = [new winston.transports.Console({ level: 'warn', format: logFormat })];
if (!isLambda) {
    transports.push(new winston.transports.File({ level: 'error', filename: config.logsRep, format: logFormat }));
}
const logger = winston.createLogger({ transports });

// Client HTTP partagé : délai maximal et réutilisation des connexions (keep-alive)
const dspace = axios.create({
    timeout: config.requestTimeoutMs,
    httpAgent: new http.Agent({ keepAlive: true }),
    httpsAgent: new https.Agent({ keepAlive: true })
});

// Cache en mémoire des items vedettes, par URL de recherche
const cache = new Map();

function errorMessage(error) {
    return error && error.message ? error.message : String(error);
}


// Endpoint pour récupérer les items vedettes
app.get('/api/vedette', async (req, res) => {
    const apiUrl = `${config.apiCollspecUrl}${config.vedetteGlobale}`;

    try {
        const featuredItems = await getFeaturedItems(apiUrl, null);
        // Mélanger le tableau d'items vedettes
        res.json({ items: shuffleArray(featuredItems) });
    } catch (error) {
        handleRequestError(res, 'Erreur lors de la récupération des données', error);
    }
});


// Endpoint pour récupérer les items vedettes pour une collection ou communité donnée
app.get('/api/vedette/:scope', async (req, res) => {
    const scope = req.params.scope;
    const apiUrl = `${config.apiCollspecUrl}/api/discover/search/objects?query=collspec.vedette:true&scope=${encodeURIComponent(scope)}`;

    try {
        const featuredItems = await getFeaturedItems(apiUrl, scope);
        // Mélanger le tableau d'items vedettes
        res.json({ items: shuffleArray(featuredItems) });
    } catch (error) {
        handleRequestError(res, `Erreur lors de la récupération des données avec le scope ${scope}`, error);
    }
});

// Endpoint pour récupérer un nombre spécifié d'items vedettes au hasard pour une collection donnée
app.get('/api/vedette/:limit/:scope', async (req, res) => {
    const scope = req.params.scope;

    if (!/^\d+$/.test(req.params.limit)) {
        return res.status(400).json({ error: 'Le paramètre limit doit être un entier positif' });
    }
    const limit = parseInt(req.params.limit, 10);

    const apiUrl = `${config.apiCollspecUrl}${config.vedetteScope}&scope=${encodeURIComponent(scope)}`;

    try {
        const featuredItems = await getFeaturedItems(apiUrl, scope);

        // Mélanger le tableau d'items vedettes, puis limiter leur nombre en fonction du paramètre "limit"
        const limitedShuffledFeaturedItems = shuffleArray(featuredItems).slice(0, limit);

        res.json({ items: limitedShuffledFeaturedItems, totalCount: featuredItems.length });
    } catch (error) {
        handleRequestError(res, `Erreur lors de la récupération des données avec le scope ${scope}`, error);
    }
});


// Fonction pour récupérer les informations du bundle depuis un objet
async function getBundleInfo(obj) {
    const idItem = obj._embedded.indexableObject.id;
    const bundlesUrl = obj._embedded.indexableObject._links.bundles.href;

    try {
        const bundlesResponse = await dspace.get(bundlesUrl);
        const bundles = bundlesResponse.data?._embedded?.bundles || [];
        const featuredBundle = bundles.find(bundle => bundle.name === 'VEDETTE');

        if (!featuredBundle) {
            logger.warn(`Aucun bundle VEDETTE trouvé pour l'objet ${idItem}`);
            return { idItem, group: null };
        }

        const bitstreamsUrl = featuredBundle._links.bitstreams.href;
        const bitstreamsResponse = await dspace.get(bitstreamsUrl);
        const bitstreams = bitstreamsResponse.data?._embedded?.bitstreams || [];

        if (bitstreams.length === 0) {
            logger.warn(`Aucun bitstream trouvé pour le bundle VEDETTE de l'objet ${idItem}`);
            return { idItem, group: null };
        }

        const group = {
            name: featuredBundle.name,
            image: bitstreams.map(bitstream => ({
                id: bitstream.id,
                name: bitstream.name,
                url: bitstream._links.content.href,
                sizeBytes: bitstream.sizeBytes
            })),
        };

        return { idItem, group };
    } catch (error) {
        logger.error(`Erreur lors de la récupération des bundles pour l'objet ${idItem}: ${errorMessage(error)}`);
        return { idItem, group: null };
    }
}

// Récupère tous les résultats d'une recherche DSpace, page par page
async function getAllSearchObjects(apiUrl) {
    const objects = [];
    let page = 0;
    let totalPages = 1;

    do {
        const response = await dspace.get(`${apiUrl}&size=${config.pageSize}&page=${page}`);
        const searchResult = response.data?._embedded?.searchResult;
        objects.push(...(searchResult?._embedded?.objects || []));
        totalPages = searchResult?.page?.totalPages || 1;
        page++;
    } while (page < totalPages);

    return objects;
}

// Applique fn à chaque élément, avec au plus "limit" appels en parallèle (l'ordre est conservé)
async function mapWithLimit(items, limit, fn) {
    const results = new Array(items.length);
    let next = 0;

    async function worker() {
        while (next < items.length) {
            const index = next++;
            results[index] = await fn(items[index]);
        }
    }

    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
}

// Construit la liste des items vedettes à partir de DSpace (sans cache)
async function fetchFeaturedItems(apiUrl, scope) {
    const objects = await getAllSearchObjects(apiUrl);

    const discoverObjects = await mapWithLimit(objects, config.maxConcurrentRequests, async obj => {
        const indexableObject = obj?._embedded?.indexableObject;
        try {
            const { idItem, group } = await getBundleInfo(obj);

            // Exclure les items qui n'ont pas un bundle VEDETTE
            if (group === null) {
                logger.warn(`Aucune information d'item vedette pour l'objet ${idItem}`);
                return null;
            }

            return {
                id: idItem,
                title: indexableObject.metadata['dc.title']?.[0]?.value || null,
                description: indexableObject.metadata['dc.description']?.[0]?.value || null,
                group,
                ...(scope !== null && { scope })
            };
        } catch (error) {
            logger.error(`Erreur lors de la récupération des informations pour l'objet ${indexableObject?.id}: ${errorMessage(error)}`);
            return null;
        }
    });

    return discoverObjects.filter(item => item !== null);
}

// Fonction pour récupérer les items vedettes (avec cache).
// Retourne toujours une nouvelle copie du tableau, qui peut donc être mélangée sans toucher au cache.
async function getFeaturedItems(apiUrl, scope) {
    if (config.cacheTtlMs <= 0) {
        return fetchFeaturedItems(apiUrl, scope);
    }

    const cached = cache.get(apiUrl);
    if (cached && cached.expires > Date.now()) {
        return [...(await cached.promise)];
    }

    // La promesse est mise en cache tout de suite : des requêtes simultanées partagent le même appel à DSpace
    const promise = fetchFeaturedItems(apiUrl, scope);
    cache.set(apiUrl, { promise, expires: Date.now() + config.cacheTtlMs });

    try {
        return [...(await promise)];
    } catch (error) {
        // Ne pas garder une erreur en cache
        if (cache.get(apiUrl)?.promise === promise) {
            cache.delete(apiUrl);
        }
        throw error;
    }
}

// Fonction pour mélanger les éléments d'un tableau de manière aléatoire
function shuffleArray(array) {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}

// Fonction pour gérer les erreurs de requête
function handleRequestError(res, message, error) {
    logger.error(`${message}: ${errorMessage(error)}`, { stack: error && error.stack });
    res.status(500).json({ error: 'Erreur serveur' });
}


// Route de test
app.get('/health', (req, res) => {
    res.json({
        status: 'Hello',
        timestamp: new Date().toISOString(),
        service: 'API Vedette'
    });
});

// AJOUTER pour Lambda
app.use('*', (req, res) => {
    res.status(404).json({ error: 'Route non trouvée' });
});

// Middleware d'erreur (doit être déclaré après les routes)
app.use((err, req, res, next) => {
    logger.error(`Erreur globale : ${errorMessage(err)}`, { stack: err && err.stack });
    if (res.headersSent) {
        return next(err);
    }
    res.status(err.status || 500).json({ error: 'Erreur serveur' });
});

module.exports.handler = serverless(app);
module.exports.app = app;
module.exports.clearCache = () => cache.clear();

// Démarrer le serveur en local
if (require.main === module) {
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => {
        console.log(`🚀 Serveur démarré sur le port ${PORT}`);
        console.log(`📡 URL: http://localhost:${PORT}`);
    });
}
