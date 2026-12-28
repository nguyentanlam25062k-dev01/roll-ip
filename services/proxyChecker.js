const net = require("net");

const config = require("../config/config");
const sleep = require("../utils/sleep");
const { buildProxyRequestConfig, getWithHardTimeout } = require("../utils/httpRequest");

const {
    getCheckIPLocation
} = require("./checkip");

const {
    getIP2Location
} = require("./ip2location");

const {
    getIPApiLocation
} = require("./extraGeoIp");

const GEO_CACHE_TTL_MS = 15 * 60 * 1000;
const GEO_CACHE_MAX = 500;
const geoCache = new Map();

function getCachedGeo(ip) {
    const entry = geoCache.get(ip);
    if (!entry) return null;
    if (Date.now() - entry.ts > GEO_CACHE_TTL_MS) {
        geoCache.delete(ip);
        return null;
    }
    return entry.value;
}

function setCachedGeo(ip, value) {
    if (geoCache.size >= GEO_CACHE_MAX) {
        const oldestKey = geoCache.keys().next().value;
        geoCache.delete(oldestKey);
    }
    geoCache.set(ip, { ts: Date.now(), value });
}

function createStatusResult(stt, proxy, status) {
    return {
        stt,
        proxy,
        publicIP: status,
        checkIP: status,
        ip2Location: status,
        ipApi: status,
        organization: status
    };
}

const IP_CHECK_ENDPOINTS = [
    {
        url: "https://api.ipify.org?format=json",
        extract: data => data?.ip
    },
    {
        url: "https://api64.ipify.org?format=json",
        extract: data => data?.ip
    },
    {
        url: "http://ip-api.com/json/?fields=query",
        extract: data => data?.query
    },
    {
        url: "https://checkip.amazonaws.com",
        extract: data => (typeof data === "string" ? data.trim() : null)
    }
];


async function getPublicIP(proxy, providerOverride = null, options = {}) {

    const maxAttempts = options.proxyRetry ?? config.proxy.retry ?? 3;
    const retryDelay = options.proxyRetryDelay ?? config.proxy.retryDelay ?? 3000;
    const timeout = options.proxyTimeout ?? config.proxy.timeout;
    const activeProvider = providerOverride || config.rotate.provider;

    for (
        let attempt = 1;
        attempt <= maxAttempts;
        attempt++
    ) {
        try {

            const { requestConfig, onCleanup } = buildProxyRequestConfig(
                proxy,
                activeProvider,
                timeout
            );

            const endpoint =
                IP_CHECK_ENDPOINTS[(attempt - 1) % IP_CHECK_ENDPOINTS.length];

            const response = await getWithHardTimeout(
                endpoint.url,
                requestConfig,
                timeout,
                onCleanup
            );

            const ip = endpoint.extract(response.data);

            if (!ip || net.isIP(String(ip).trim()) === 0) {
                throw new Error(
                    "Không lấy được Public IP"
                );
            }


            return String(ip).trim();

        } catch (error) {
            if (attempt < maxAttempts) {
                await sleep(retryDelay);
            }
        } finally {
            if (timer) clearTimeout(timer);
            for (const agent of agentsToDestroy) {
                try {
                    if (typeof agent.destroy === "function") agent.destroy();
                } catch {
                    // ignore
                }
            }
        }
    }


    throw new Error(
        `Không lấy được Public IP sau ${maxAttempts} lần`
    );
}


async function checkProxy(
    proxy,
    index,
    total,
    providerOverride = null,
    options = {}
) {
    let publicIP = "ERROR";

    // =========================
    // PUBLIC IP
    // =========================
    try {
        publicIP = await getPublicIP(proxy, providerOverride, options);
    } catch (error) {
        // Giữ publicIP = "ERROR"
    }


    // Không có Public IP thì không có IP
    // để tra các dịch vụ phía sau
    if (publicIP === "ERROR") {
        return createStatusResult(index + 1, proxy, "ERROR");
    }

    if (options.useGeoCache !== false) {
        const cached = getCachedGeo(publicIP);
        if (cached) {
            return {
                stt: index + 1,
                proxy,
                publicIP,
                ...cached
            };
        }
    }

    const locOptions = {
        timeout: options.locationTimeout ?? config.location.timeout,
        retry: options.locationRetry ?? config.location.retry,
        retryDelay: options.locationRetryDelay ?? config.location.retryDelay,
        proxy,
        provider: providerOverride || config.rotate.provider
    };


    // =========================
    // GIÁ TRỊ MẶC ĐỊNH
    // =========================
    let checkIPText = "ERROR";
    let ip2LocationText = "ERROR";
    let ipApiText = "ERROR";
    let organization = "ERROR";


    // =========================
    // CHECKIP + IP2LOCATION + IP-API
    // chạy độc lập
    // =========================
    const [
        checkIPResult,
        ip2LocationResult,
        ipApiResult
    ] = await Promise.allSettled([
        getCheckIPLocation(publicIP, locOptions),
        getIP2Location(publicIP, locOptions),
        getIPApiLocation(publicIP, locOptions)
    ]);


    // =========================
    // CHECKIP
    // =========================
    if (
        checkIPResult.status === "fulfilled"
    ) {
        const data = checkIPResult.value;

        if (
            data &&
            data.location &&
            data.location !== "ERROR"
        ) {
            checkIPText = data.location;
        }
    }


    // =========================
    // IP2LOCATION
    // =========================
    if (
        ip2LocationResult.status === "fulfilled"
    ) {
        const data =
            ip2LocationResult.value;


        // REGION / CITY
        if (
            data &&
            data.region !== "ERROR" &&
            data.city !== "ERROR"
        ) {
            ip2LocationText =
                `${data.region} - ${data.city}`;
        }


        // ĐƠN VỊ
        if (
            data &&
            data.as !== "ERROR" &&
            data.as !== "Unknown" &&
            data.asn !== "ERROR" &&
            data.asn !== "Unknown"
        ) {
            organization =
                `${data.as} - AS${data.asn}`;
        }
    }


    if (
        ipApiResult.status === "fulfilled" &&
        ipApiResult.value
    ) {
        ipApiText = ipApiResult.value;
    }


    // =========================
    // KẾT QUẢ
    // =========================
    if (
        options.useGeoCache !== false &&
        checkIPText !== "ERROR" &&
        ip2LocationText !== "ERROR"
    ) {
        setCachedGeo(publicIP, {
            checkIP: checkIPText,
            ip2Location: ip2LocationText,
            ipApi: ipApiText,
            organization
        });
    }

    return {
        stt: index + 1,
        proxy,
        publicIP,
        checkIP: checkIPText,
        ip2Location: ip2LocationText,
        ipApi: ipApiText,
        organization
    };
}

async function checkProxies(proxies, targets = "all", providerOverride = null, options = {}) {
    const shouldCheck =
        targets === "all"
            ? () => true
            : index => Array.isArray(targets) && targets.includes(index + 1);

    const tasks = proxies.map(
        (proxy, index) => !shouldCheck(index)
            ? Promise.resolve(
                createStatusResult(index + 1, proxy || "ERROR", "SKIPPED")
            )
            : proxy
                ? checkProxy(proxy, index, proxies.length, providerOverride, options)
                : Promise.resolve(
                    createStatusResult(index + 1, "ERROR", "ERROR")
                )
    );

    return Promise.all(tasks);
}


async function getDevicePublicIP() {
    for (const endpoint of IP_CHECK_ENDPOINTS) {
        try {
            const response = await getWithHardTimeout(endpoint.url, {}, config.proxy.timeout);
            const ip = endpoint.extract(response.data);
            if (ip && net.isIP(String(ip).trim()) !== 0) {
                return String(ip).trim();
            }
        } catch {
            // Thử endpoint tiếp theo
        }
    }
    throw new Error("Không lấy được IP gốc của thiết bị");
}

module.exports = {
    checkProxies,
    checkProxy,
    getDevicePublicIP
};