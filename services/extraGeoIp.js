const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");

function formatRegionCity(region, city) {
    const cleanRegion = String(region || "").trim();
    const cleanCity = String(city || "").trim();

    if (cleanRegion && cleanCity) {
        return `${cleanRegion} - ${cleanCity}`;
    }

    return cleanRegion || cleanCity || "Unknown";
}

async function fetchWithRetry(label, ip, requestFn) {
    const { retry, retryDelay } = config.location;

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

async function getIPApiLocation(ip) {
    return fetchWithRetry("IP-API", ip, async targetIp => {
        const response = await axios.get(
            `http://ip-api.com/json/${encodeURIComponent(targetIp)}`,
            {
                params: {
                    fields: "status,message,regionName,city"
                },
                timeout: config.location.timeout
            }
        );

        const data = response.data;
        if (data?.status !== "success") {
            throw new Error(data?.message || "IP-API trả về lỗi");
        }

        return formatRegionCity(data.regionName, data.city);
    });
}

async function getIPInfoLocation(ip) {
    return fetchWithRetry("IPINFO", ip, async targetIp => {
        const response = await axios.get(
            `https://ipinfo.io/${encodeURIComponent(targetIp)}/json`,
            {
                timeout: config.location.timeout
            }
        );

        const data = response.data;
        return formatRegionCity(data?.region, data?.city);
    });
}

module.exports = {
    getIPApiLocation,
    getIPInfoLocation
};
