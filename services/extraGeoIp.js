const http = require("http");

const config = require("../config/config");
const sleep = require("../utils/sleep");
const { createLimiter } = require("../utils/concurrency");
const { buildProxyRequestConfig, getWithHardTimeout } = require("../utils/httpRequest");

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 6 });
const limitIpApi = createLimiter(6);

const IPAPI_RATE_LIMIT_COOLDOWN_MS = 60 * 1000;
let directIpApiBlockedUntil = 0;

function formatRegionCity(region, city) {
    const cleanRegion = String(region || "").trim();
    const cleanCity = String(city || "").trim();

    if (cleanRegion && cleanCity) {
        return `${cleanRegion} - ${cleanCity}`;
    }

    return cleanRegion || cleanCity || "Unknown";
}

async function fetchWithRetry(label, ip, requestFn, options = {}) {
    const retry = options.retry ?? config.location.retry;
    const retryDelay = options.retryDelay ?? config.location.retryDelay;

    for (let attempt = 1; attempt <= retry; attempt++) {
        try {
            return await requestFn(ip);
        } catch (error) {
            if (attempt === retry) {
                return "ERROR";
            }

            await sleep(retryDelay);
        }
    }

    return "ERROR";
}

async function requestIpApi(targetIp, extraConfig, timeout, onCleanup = null) {
    const response = await getWithHardTimeout(
        `http://ip-api.com/json/${encodeURIComponent(targetIp)}`,
        {
            ...extraConfig,
            params: {
                fields: "status,message,regionName,city"
            }
        },
        timeout,
        onCleanup
    );

    const data = response.data;
    if (data?.status !== "success") {
        throw new Error(data?.message || "IP-API trả về lỗi");
    }

    return formatRegionCity(data.regionName, data.city);
}

async function getIPApiLocation(ip, options = {}) {
    const timeout = options.timeout ?? config.location.timeout;
    return fetchWithRetry("IP-API", ip, async targetIp => {
        const directBlocked = Date.now() < directIpApiBlockedUntil;

        if (!directBlocked) {
            try {
                return await limitIpApi(() =>
                    requestIpApi(targetIp, { httpAgent }, timeout)
                );
            } catch (error) {
                if (error?.response?.status === 429) {
                    directIpApiBlockedUntil = Date.now() + IPAPI_RATE_LIMIT_COOLDOWN_MS;
                }
                if (!options.proxy) {
                    throw error;
                }
            }
        }

        if (options.proxy) {
            try {
                const { requestConfig, onCleanup } = buildProxyRequestConfig(
                    options.proxy,
                    options.provider || config.rotate.provider,
                    timeout
                );
                return await requestIpApi(targetIp, requestConfig, timeout, onCleanup);
            } catch (proxyError) {
                if (directBlocked) {
                    return limitIpApi(() =>
                        requestIpApi(targetIp, { httpAgent }, timeout)
                    );
                }
                throw proxyError;
            }
        }

        return limitIpApi(() =>
            requestIpApi(targetIp, { httpAgent }, timeout)
        );
    }, options);
}

module.exports = {
    getIPApiLocation
};
