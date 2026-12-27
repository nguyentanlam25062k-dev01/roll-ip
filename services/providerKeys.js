const axios = require("axios");

const config = require("../config/config");
const { getDevicePublicIP, checkProxies } = require("./proxyChecker");
const { getFastHideTokens } = require("./fasthideTokens");

const PROXY_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}$/;
const PREVIEW_CHECK_OPTIONS = {
    proxyTimeout: 6000,
    proxyRetry: 2,
    proxyRetryDelay: 400,
    locationTimeout: 6000,
    locationRetry: 2,
    locationRetryDelay: 500,
    useGeoCache: true
};

let cachedNestApiKey = "";

async function getFastHideKeys({ forceRefresh = false } = {}) {
    const { apiUrl, deviceIp } = config.fasthide;
    const tokens = await getFastHideTokens({ forceRefresh });
    if (!Array.isArray(tokens) || tokens.length === 0) {
        throw new Error("Không lấy được danh sách token FastHideProxy");
    }

    const baseUrl = apiUrl || "http://api.fasthideproxy.com/socks5";
    const resolvedIp = deviceIp || await getDevicePublicIP();

    const items = await Promise.all(
        tokens.map(async (token, index) => {
            const stt = index + 1;
            const keyLabel = `${token.slice(0, 8)}...${token.slice(-4)}`;
            try {
                const res = await axios.get(baseUrl, {
                    params: { apikey: token, ip: resolvedIp },
                    timeout: 10000
                });
                const msg = String(res.data?.message || "").trim();
                const proxy = res.data?.code === 1 && PROXY_REGEX.test(msg) ? msg : null;
                return {
                    stt,
                    keyLabel,
                    proxy,
                    status: proxy ? "ready" : "unassigned",
                    info: res.data?.code === 1 ? "FastHide SOCKS5" : (msg || "Chưa có IP")
                };
            } catch (error) {
                return {
                    stt,
                    keyLabel,
                    proxy: null,
                    status: "error",
                    info: error.message
                };
            }
        })
    );

    return items;
}

async function loginNestProxyApiKey(baseUrl, email, password) {
    if (!email || !password) {
        throw new Error("Chưa cấu hình NESTPROXY_EMAIL hoặc NESTPROXY_PASSWORD");
    }
    const login = await axios.post(
        `${baseUrl}/auth/login`,
        {
            identifier: email,
            password,
            loginMethod: "password",
            forceResendOtp: false
        },
        { timeout: 15000 }
    );
    const key = login.data?.apiKey;
    if (!key) {
        throw new Error("Không lấy được apiKey từ NestProxy");
    }
    cachedNestApiKey = key;
    return key;
}

async function getNestProxyKeys() {
    const { email, password, apiKey: configuredApiKey, apiBaseUrl } = config.nestproxy;
    const baseUrl = apiBaseUrl || "https://nestproxy.com/api";
    let userApiKey = configuredApiKey || cachedNestApiKey;

    if (!userApiKey) {
        userApiKey = await loginNestProxyApiKey(baseUrl, email, password);
    }

    let keysRes;
    try {
        keysRes = await axios.get(`${baseUrl}/client/key/list-v2`, {
            headers: { "user-api-key": userApiKey },
            timeout: 15000
        });
    } catch (err) {
        if (!configuredApiKey && (err.response?.status === 401 || err.response?.status === 403)) {
            userApiKey = await loginNestProxyApiKey(baseUrl, email, password);
            keysRes = await axios.get(`${baseUrl}/client/key/list-v2`, {
                headers: { "user-api-key": userApiKey },
                timeout: 15000
            });
        } else {
            throw err;
        }
    }

    const allKeys = Array.isArray(keysRes.data) ? keysRes.data : (keysRes.data?.data || []);
    const activeKeys = allKeys.filter(item => item && item.isActive !== false);

    return activeKeys.map((item, index) => ({
        stt: index + 1,
        keyLabel: item.proxyKey,
        proxy: item.currentProxy || null,
        status: item.currentProxy ? "ready" : "unassigned",
        info: [item.keyType, item.currentProvince].filter(Boolean).join(" • ") || "NestProxy"
    }));
}

async function getKiotProxyKeys() {
    const { username, password, apiBaseUrl } = config.kiotproxy;
    if (!username || !password) {
        throw new Error("Chưa cấu hình KIOTPROXY_USERNAME hoặc KIOTPROXY_PASSWORD");
    }

    const baseUrl = apiBaseUrl || "https://api.kiotproxy.com/api";
    const login = await axios.post(
        `${baseUrl}/authenticate`,
        { username, password, rememberMe: false },
        { timeout: 15000 }
    );
    const token = login.data?.data?.accessToken;
    if (!token) {
        throw new Error("Không lấy được accessToken từ KiotProxy");
    }

    const keysRes = await axios.get(`${baseUrl}/my/keys`, {
        params: { pageIndex: 1, pageSize: 100 },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15000
    });

    const keys = keysRes.data?.data || [];
    return keys.map((item, index) => ({
        stt: index + 1,
        keyLabel: item.value,
        proxy: null,
        status: item.status === "ACTIVE" ? "ready" : "expired",
        info: [item.packageName, item.status].filter(Boolean).join(" • ")
    }));
}

async function getFProxyKeys() {
    const { email, password, apiBaseUrl } = config.fproxy;
    if (!email || !password) {
        throw new Error("Chưa cấu hình FPROXY_EMAIL hoặc FPROXY_PASSWORD");
    }

    const baseUrl = apiBaseUrl || "https://fproxy.me/api";
    const login = await axios.post(
        `${baseUrl}/auth/login`,
        { username: email, password },
        { timeout: 15000 }
    );
    const token = login.data?.token;
    const buyerId = login.data?.user?.id;
    if (!token || !buyerId) {
        throw new Error("Không lấy được token từ FProxy");
    }

    const ordersRes = await axios.get(`${baseUrl}/orders`, {
        params: { buyer_id: buyerId, t: Date.now() },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15000
    });

    const orders = [...(Array.isArray(ordersRes.data) ? ordersRes.data : [])].reverse();
    return orders.map((order, index) => {
        const proxy = order.proxy_orders && order.port_orders
            ? `${order.proxy_orders}:${order.port_orders}`
            : null;
        const isExpired = order.trangthai_hethan === "1" || order.status !== "1";
        return {
            stt: index + 1,
            keyLabel: order.name_decoded || order.name || `#${order.id}`,
            proxy,
            status: isExpired ? "expired" : (proxy ? "ready" : "unassigned"),
            info: `Order #${order.id}`
        };
    });
}

async function getCTProxyKeys() {
    const { email, password, apiBaseUrl } = config.ctproxy;
    if (!email || !password) {
        throw new Error("Chưa cấu hình CTPROXY_EMAIL hoặc CTPROXY_PASSWORD");
    }

    const baseUrl = apiBaseUrl || "https://catruc.site/api";
    const login = await axios.post(
        `${baseUrl}/auth/login`,
        { username: email, password },
        { timeout: 15000 }
    );
    const token = login.data?.token;
    const buyerId = login.data?.user?.id;
    if (!token || !buyerId) {
        throw new Error("Không lấy được token từ CTProxy");
    }

    const ordersRes = await axios.get(`${baseUrl}/orders`, {
        params: { buyer_id: buyerId, t: Date.now() },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15000
    });

    const orders = [...(Array.isArray(ordersRes.data) ? ordersRes.data : [])].reverse();
    return orders.map((order, index) => {
        const proxy = order.proxy_orders && order.port_orders
            ? `${order.proxy_orders}:${order.port_orders}`
            : null;
        const isExpired = order.status === "expired" || order.status_orders === "0";
        return {
            stt: index + 1,
            keyLabel: order.name_orders || order.name || `#${order.id}`,
            proxy,
            status: isExpired ? "expired" : (proxy ? "ready" : "unassigned"),
            info: [order.location_hientai, order.status].filter(Boolean).join(" • ")
        };
    });
}

const KEY_FETCHERS = {
    fasthideproxy: getFastHideKeys,
    nestproxy: getNestProxyKeys,
    kiotproxy: getKiotProxyKeys,
    fproxy: getFProxyKeys,
    ctproxy: getCTProxyKeys
};

async function getProviderKeys(provider, options = {}) {
    const fetcher = KEY_FETCHERS[provider];
    if (!fetcher) {
        throw new Error(`Provider không hợp lệ: ${provider}`);
    }

    const items = await fetcher(options);
    const targets = items.map(item => item.stt);

    if (options.skipCheck) {
        return {
            provider,
            total: items.length,
            targets,
            items: items.map(item => ({
                ...item,
                publicIP: "-",
                checkIP: "-",
                ip2Location: "-",
                ipApi: "-",
                ipInfo: "-",
                organization: "-"
            }))
        };
    }

    const proxyList = items.map(item => item.proxy || null);
    const checkTargets = items
        .filter(item => Boolean(item.proxy))
        .map(item => item.stt);

    let checkedByStt = new Map();
    if (checkTargets.length > 0) {
        const checked = await checkProxies(proxyList, checkTargets, provider, PREVIEW_CHECK_OPTIONS);
        checkedByStt = new Map(checked.map(row => [row.stt, row]));
    }

    const enrichedItems = items.map(item => {
        const checked = checkedByStt.get(item.stt);
        if (!checked) {
            return {
                ...item,
                publicIP: "-",
                checkIP: "-",
                ip2Location: "-",
                ipApi: "-",
                ipInfo: "-",
                organization: "-"
            };
        }
        return {
            ...item,
            publicIP: checked.publicIP,
            checkIP: checked.checkIP,
            ip2Location: checked.ip2Location,
            ipApi: checked.ipApi,
            ipInfo: checked.ipInfo,
            organization: checked.organization
        };
    });

    return {
        provider,
        total: enrichedItems.length,
        targets,
        items: enrichedItems
    };
}

module.exports = {
    getProviderKeys,
    PREVIEW_CHECK_OPTIONS
};
