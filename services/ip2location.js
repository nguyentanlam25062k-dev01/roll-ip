const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");


async function requestIP2Location(ip) {

    const response = await axios.get(
        "https://api.ip2location.io/",
        {
            params: {
                key: config.ip2location.apiKey,
                ip,
                format: "json"
            },

            timeout: config.location.timeout
        }
    );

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


async function getIP2Location(ip) {

    const {
        retry,
        retryDelay
    } = config.location;


    for (let attempt = 1; attempt <= retry; attempt++) {

        try {

            return await requestIP2Location(ip);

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