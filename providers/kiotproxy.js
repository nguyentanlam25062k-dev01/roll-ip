const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");

let apiRequestNumber = 0;

async function kiotproxyRequest(method, url, options = {}) {
	const requestNumber = String(++apiRequestNumber).padStart(2, "0");
	const endpoint = new URL(url).pathname.replace(/^\/api/, "") || "/";
	const values = { ...(options.params || {}), ...(options.data || {}) };
	const details = Object.entries(values)
		.map(([key, value]) => {
			const safeValue = /token|password/i.test(key) ? "***" : value;
			return `${key}=${safeValue}`;
		})
		.join(", ");
	console.log(`[API ${requestNumber}] ${method} ${endpoint}${details ? ` | ${details}` : ""}`);
	let response;
	try {
		response = await axios({ method, url, timeout: 20000, ...options });
	} catch (error) {
		throw new Error(error.response?.data?.message || error.message);
	}
	if (!response.data?.success) {
		throw new Error(response.data?.message || "KiotProxy API trả về lỗi");
	}
	return response.data;
}

async function rotateKiotProxyProxies(targetsOverride) {
	const { username, password, apiBaseUrl, routing } = config.kiotproxy;
	const { clickDelay } = config.rotate;
	const targets = targetsOverride ?? config.rotate.targets;
	const defaultRouting = routing?.default || {};
	const routingRows = new Map(
		(routing?.rows || [])
			.filter(item => item && Number.isInteger(item.target))
			.map(item => [item.target, item])
	);

	if (!username || !password) {
		throw new Error("Chưa cấu hình KIOTPROXY_USERNAME hoặc KIOTPROXY_PASSWORD");
	}

	const baseUrl = apiBaseUrl || "https://api.kiotproxy.com/api";
	console.log("Đang đăng nhập KiotProxy bằng API...");
	const login = await kiotproxyRequest("POST", `${baseUrl}/authenticate`, {
		data: { username, password, rememberMe: false }
	});
	const token = login.data?.accessToken;
	if (!token) throw new Error("Login API không trả accessToken");
	const auth = { Authorization: `Bearer ${token}` };

	console.log("Đang lấy danh sách keys...");
	const keysResponse = await kiotproxyRequest("GET", `${baseUrl}/my/keys`, {
		params: { pageIndex: 1, pageSize: 100 },
		headers: auth
	});
	const keys = keysResponse.data || [];
	const oldProxies = new Array(keys.length).fill(null);
	const newProxies = [...oldProxies];
	const rotateAll = targets === "all";

	console.log("\n");
	console.log(`Tìm thấy ${keys.length} key trên KiotProxy.`);

	for (let i = 0; i < keys.length; i++) {
		console.log(`[${i + 1}/${keys.length}] Key: ${keys[i].value} (${keys[i].packageName})`);
	}

	console.log();

	for (let i = 0; i < keys.length; i++) {
		const shouldRotate = rotateAll || (Array.isArray(targets) && targets.includes(i + 1));
		if (!shouldRotate) {
			console.log(`[${i + 1}/${keys.length}] Bỏ qua`);
			console.log();
			continue;
		}

		try {
			const rowRouting = { ...defaultRouting, ...(routingRows.get(i + 1) || {}) };
			const params = { key: keys[i].value };
			if (rowRouting.region) params.region = rowRouting.region;

			const result = await kiotproxyRequest("GET", `${baseUrl}/v1/proxies/new`, {
				params, headers: auth
			});
			const proxyData = result.data;
			const proxy = proxyData?.http || proxyData?.socks5 || (proxyData?.ip && proxyData?.httpPort 
				? `${proxyData.ip}:${proxyData.httpPort}` : null);
			if (!proxy) throw new Error(`API không trả về proxy. Response: ${JSON.stringify(result)}`);
			newProxies[i] = proxy;
			console.log(`[${i + 1}/${keys.length}] ${proxyData.location || "Không rõ"} ` +
				`${rowRouting.region ? `(${rowRouting.region})` : ""} -> ${proxy}`);
			console.log("\n");
		} catch (error) {
			console.log(`[${i + 1}/${keys.length}] Không lấy được proxy qua API: ${error.message}`);
		}
		await sleep(clickDelay);
	}
	return newProxies;
}

module.exports = { rotateKiotProxyProxies };
