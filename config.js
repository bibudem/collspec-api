module.exports = {
    port: 3000,
    apiCollspecUrl: 'http://localhost:8080/server',
    uiCollspecUrl: 'http://localhost:4000',
    logsRep: 'logs/error.log',
    vedetteGlobale: '/api/discover/search/objects?query=collspec%2Evedette%3Atrue',
    vedetteScope: '/api/discover/search/objects?query=collspec%2Evedettecoll%3Atrue',

    // Appels à DSpace
    requestTimeoutMs: 10000,
    pageSize: 100,
    maxConcurrentRequests: 5,

    // Durée du cache des items vedettes en millisecondes (0 pour désactiver)
    cacheTtlMs: 5 * 60 * 1000
};
