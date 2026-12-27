const https = require("https");
const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");
const { createLimiter } = require("../utils/concurrency");

const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 8 });
const limitIP2Location = createLimiter(8);

async function requestIP2Location(ip, timeout) {

    const response = await limitIP2Location(() => axios.get(
        "https://api.ip2location.io/",
        {
            params: {
                key: config.ip2location.apiKey,
                ip,
                format: "json"
            },
            httpsAgent,
            timeout: timeout ?? config.location.timeout
        }
    ));

    const data = response.data;


    return {
        region:
            data.region_name ||
            "Unknown",

        city:
            data.city_name ||
            "Unknown",

        district:
            data.district ||
            "Unknown",

        isp:
            data.isp ||
            "Unknown",

        asn:
            data.asn ||
            "Unknown",

        as:
            data.as ||
            "Unknown"
    };
}


async function getIP2Location(ip, options = {}) {

    const retry = options.retry ?? config.location.retry;
    const retryDelay = options.retryDelay ?? config.location.retryDelay;
    const timeout = options.timeout ?? config.location.timeout;


    for (let attempt = 1; attempt <= retry; attempt++) {

        try {

            return await requestIP2Location(ip, timeout);

        } catch (error) {

            if (attempt === retry) {
                return {
                    region: "ERROR",
                    city: "ERROR",
                    district: "ERROR",
                    isp: "ERROR",
                    asn: "ERROR",
                    as: "ERROR"
                };
            }

            await sleep(retryDelay);
        }
    }


    return {
        region: "ERROR",
        city: "ERROR",
        district: "ERROR",
        isp: "ERROR",
        asn: "ERROR",
        as: "ERROR"
    };
}


module.exports = {
    getIP2Location
};