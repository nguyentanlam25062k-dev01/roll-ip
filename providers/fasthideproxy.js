const axios = require("axios");

const config = require("../config/config");
const { getDevicePublicIP } = require("../services/proxyChecker");
const { getFastHideTokens } = require("../services/fasthideTokens");

const PROXY_FORMAT_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}$/;

async function rotateSingleFastHideProxy(apiUrl, token, deviceIp) {
    const response = await axios.get(apiUrl, {
        params: {
            apikey: token,
            ip: deviceIp,
            changenow: 1
        },
        timeout: 20000
    });

    const data = response.data;
    if (data?.code !== 1) {
        throw new Error(data?.message || "FastHideProxy API trả về lỗi");
    }

    const proxy = String(data.message || "").trim();
    if (!PROXY_FORMAT_REGEX.test(proxy)) {
        throw new Error(`API không trả về proxy hợp lệ: ${JSON.stringify(data)}`);
    }

    return proxy;
}

async function rotateFastHideProxies(targetsOverride) {
    const { apiUrl, deviceIp } = config.fasthide;
    const targets = targetsOverride ?? config.rotate.targets;
    const tokens = await getFastHideTokens();

    if (!Array.isArray(tokens) || tokens.length === 0) {
        throw new Error("Không lấy được danh sách token FastHideProxy");
    }

    const baseUrl = apiUrl || "http://api.fasthideproxy.com/socks5";
    const resolvedDeviceIp = deviceIp || await getDevicePublicIP();
    const total = tokens.length;
    const rotateAll = targets === "all";

    console.log("Đang xoay FastHideProxy qua API...");
    console.log(`IP gốc của thiết bị: ${resolvedDeviceIp}`);
    console.log(`Tìm thấy ${total} token FastHideProxy.`);
    console.log();

    const outcomes = await Promise.all(
        tokens.map(async (token, index) => {
            const stt = index + 1;
            const shouldRotate =
                rotateAll || (Array.isArray(targets) && targets.includes(stt));

            if (!shouldRotate) {
                return { stt, status: "skipped", proxy: null };
            }

            try {
                const proxy = await rotateSingleFastHideProxy(
                    baseUrl,
                    token,
                    resolvedDeviceIp
                );
                return { stt, status: "ok", proxy };
            } catch (error) {
                return {
                    stt,
                    status: "error",
                    proxy: null,
                    message: error.response?.data?.message || error.message
                };
            }
        })
    );

    const proxies = outcomes.map(outcome => {
        if (outcome.status === "skipped") {
            console.log(`[${outcome.stt}/${total}] Bỏ qua`);
        } else if (outcome.status === "ok") {
            console.log(`[${outcome.stt}/${total}] OK -> ${outcome.proxy}`);
        } else {
            console.log(`[${outcome.stt}/${total}] Lỗi xoay API: ${outcome.message}`);
        }
        return outcome.proxy;
    });

    return proxies;
}

module.exports = {
    rotateFastHideProxies
};
