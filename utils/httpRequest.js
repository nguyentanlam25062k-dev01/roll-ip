const http = require("http");
const https = require("https");
const axios = require("axios");
const { SocksProxyAgent } = require("socks-proxy-agent");

const HTTP_PROXY_PROVIDERS = ["fproxy", "ctproxy", "kiotproxy", "nestproxy"];

/**
 * Build Axios proxy request config and cleanup callback for HTTP or SOCKS5 proxies.
 */
function buildProxyRequestConfig(proxy, provider, timeout = 10000) {
    if (!proxy || !/^\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}$/.test(String(proxy).trim())) {
        throw new Error("Proxy không hợp lệ");
    }

    const cleanProxy = String(proxy).trim();
    if (HTTP_PROXY_PROVIDERS.includes(provider)) {
        const [host, port] = cleanProxy.split(":");
        const httpAgent = new http.Agent({ keepAlive: false });
        const httpsAgent = new https.Agent({ keepAlive: false });
        return {
            requestConfig: {
                proxy: {
                    host,
                    port: Number(port)
                },
                httpAgent,
                httpsAgent
            },
            onCleanup: () => {
                httpAgent.destroy();
                httpsAgent.destroy();
            }
        };
    }

    const socksAgent = new SocksProxyAgent(`socks5h://${cleanProxy}`, { timeout });
    return {
        requestConfig: {
            httpAgent: socksAgent,
            httpsAgent: socksAgent,
            proxy: false
        },
        onCleanup: () => socksAgent.destroy()
    };
}

/**
 * Execute an HTTP GET request with both AbortController cancellation and a hard Promise.race timeout
 * so stalled TCP/CONNECT/TLS proxy handshakes cannot hang indefinitely.
 */
async function getWithHardTimeout(url, requestConfig = {}, timeoutMs = 10000, onCleanup = null) {
    const effectiveTimeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : 10000;
    const controller = new AbortController();
    let aborted = false;
    let requestTimer = null;
    let hardTimer = null;

    const cleanup = () => {
        if (requestTimer) {
            clearTimeout(requestTimer);
            requestTimer = null;
        }
        if (hardTimer) {
            clearTimeout(hardTimer);
            hardTimer = null;
        }
    };

    const abortRequest = () => {
        if (!aborted) {
            aborted = true;
            controller.abort();
        }
        if (typeof onCleanup === "function") {
            try {
                onCleanup();
            } catch {}
        }
    };

    requestTimer = setTimeout(abortRequest, effectiveTimeout);

    const requestPromise = axios.get(url, {
        ...requestConfig,
        timeout: effectiveTimeout,
        signal: controller.signal
    });
    requestPromise.catch(() => {});

    const hardTimeoutPromise = new Promise((_, reject) => {
        hardTimer = setTimeout(() => {
            abortRequest();
            const err = new Error(`Request hard timeout after ${effectiveTimeout}ms`);
            err.code = "ETIMEDOUT";
            reject(err);
        }, effectiveTimeout + 500);
    });

    try {
        return await Promise.race([requestPromise, hardTimeoutPromise]);
    } finally {
        cleanup();
        if (typeof onCleanup === "function") {
            try {
                onCleanup();
            } catch {}
        }
    }
}

module.exports = {
    HTTP_PROXY_PROVIDERS,
    buildProxyRequestConfig,
    getWithHardTimeout
};
