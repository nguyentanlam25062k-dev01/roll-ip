const https = require("https");
const cheerio = require("cheerio");

const config = require("../config/config");
const sleep = require("../utils/sleep");
const { createLimiter } = require("../utils/concurrency");
const { getWithHardTimeout } = require("../utils/httpRequest");

const httpsAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 5
});
const limitCheckIP = createLimiter(5);

async function requestCheckIP(ip, timeout) {
    const effectiveTimeout = timeout ?? config.location.timeout;
    const response = await limitCheckIP(() => getWithHardTimeout(
        `https://checkip.com.vn/locator?host=${encodeURIComponent(ip)}`,
        {
            httpsAgent,

            headers: {
                "User-Agent":
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
                    "AppleWebKit/537.36 (KHTML, like Gecko) " +
                    "Chrome/153.0.0.0 Safari/537.36"
            }
        },
        effectiveTimeout
    ));

    const $ = cheerio.load(response.data);

    const result = {
        location: "Unknown",
        provider: "Unknown",
        organization: "Unknown"
    };


    $("tr").each((index, element) => {

        const cells = $(element).find("td");

        if (cells.length < 2) {
            return;
        }

        const label = $(cells[0])
            .text()
            .trim();

        const value = $(cells[1])
            .text()
            .trim();


        if (label === "Khu vực") {
            result.location = value;
        }

        if (label === "Nhà cung cấp") {
            result.provider = value;
        }

        if (label === "Đơn vị") {
            result.organization = value;
        }
    });


    // Ít nhất phải lấy được Khu vực
    if (result.location === "Unknown") {
        throw new Error(
            "Không tìm thấy trường Khu vực"
        );
    }


    return result;
}


async function getCheckIPLocation(ip, options = {}) {

    const retry = options.retry ?? config.location.retry;
    const retryDelay = options.retryDelay ?? config.location.retryDelay;
    const timeout = options.timeout ?? config.location.timeout;


    for (let attempt = 1; attempt <= retry; attempt++) {

        try {

            return await requestCheckIP(ip, timeout);

        } catch (error) {

            if (attempt === retry) {
                return {
                    location: "ERROR",
                    provider: "ERROR",
                    organization: "ERROR"
                };
            }

            await sleep(retryDelay);
        }
    }


    return {
        location: "ERROR",
        provider: "ERROR",
        organization: "ERROR"
    };
}


module.exports = {
    getCheckIPLocation
};