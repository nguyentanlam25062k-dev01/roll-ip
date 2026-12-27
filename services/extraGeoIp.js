const http = require("http");
const https = require("https");
const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");
const { createLimiter } = require("../utils/concurrency");

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 6 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 8 });
const limitIpApi = createLimiter(6);
const limitIpInfo = createLimiter(8);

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

async function getIPApiLocation(ip, options = {}) {
    const timeout = options.timeout ?? config.location.timeout;
    return fetchWithRetry("IP-API", ip, targetIp =>
        limitIpApi(async () => {
            const response = await axios.get(
                `http://ip-api.com/json/${encodeURIComponent(targetIp)}`,
                {
                    params: {
                        fields: "status,message,regionName,city"
                    },
                    httpAgent,
                    timeout
                }
            );

            const data = response.data;
            if (data?.status !== "success") {
                throw new Error(data?.message || "IP-API trả về lỗi");
            }

            return formatRegionCity(data.regionName, data.city);
        }),
        options
    );
}

async function getIPInfoLocation(ip, options = {}) {
    const timeout = options.timeout ?? config.location.timeout;
    return fetchWithRetry("IPINFO", ip, targetIp =>
        limitIpInfo(async () => {
            const response = await axios.get(
                `https://ipinfo.io/${encodeURIComponent(targetIp)}/json`,
                {
                    httpsAgent,
                    timeout
                }
            );

            const data = response.data;
            return formatRegionCity(data?.region, data?.city);
        }),
        options
    );
}

module.exports = {
    getIPApiLocation,
    getIPInfoLocation
};
