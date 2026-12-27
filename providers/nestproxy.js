const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");

let apiRequestNumber = 0;

function formatApiDetails(options) {
	const values = { ...(options.params || {}), ...(options.data || {}) };
	return Object.entries(values)
		.map(([key, value]) => {
			const safeValue = /password|token|apikey|user-api-key/i.test(key) ? "***" : value;
			return `${key}=${safeValue}`;
		})
		.join(", ");
}

async function nestproxyRequest(method, url, options = {}) {
	const requestNumber = String(++apiRequestNumber).padStart(2, "0");
	const endpoint = new URL(url).pathname.replace(/^\/api/, "") || "/";
	const details = formatApiDetails(options);
	console.log(`[API ${requestNumber}] ${method} ${endpoint}${details ? ` | ${details}` : ""}`);

	let response;
	try {
		response = await axios({ method, url, timeout: 20000, ...options });
	} catch (error) {
		const data = error.response?.data;
		throw new Error(data?.message || data?.error || error.message);
	}

	return response.data;
}

async function rotateNestProxyProxies(targetsOverride) {
	const { email, password, apiKey: configuredApiKey, apiBaseUrl, routing } = config.nestproxy;
	const { clickDelay } = config.rotate;
	const targets = targetsOverride ?? config.rotate.targets;
	const defaultRouting = routing?.default || {};
	const routingRows = new Map(
		(routing?.rows || [])
			.filter(item => item && Number.isInteger(item.target))
			.map(item => [item.target, item])
	);

	const baseUrl = apiBaseUrl || "https://nestproxy.com/api";
	let userApiKey = configuredApiKey;

	if (!userApiKey) {
		if (!email || !password) {
			throw new Error("Chưa cấu hình NESTPROXY_EMAIL hoặc NESTPROXY_PASSWORD");
		}

		console.log("Đang đăng nhập NestProxy bằng API...");
		const login = await nestproxyRequest("POST", `${baseUrl}/auth/login`, {
			data: {
				identifier: email,
				password,
				loginMethod: "password",
				forceResendOtp: false
			}
		});

		userApiKey = login?.apiKey;
		if (!userApiKey) {
			throw new Error("Login API không trả apiKey");
		}
	}

	const authHeaders = { "user-api-key": userApiKey };

	console.log("Đang lấy danh sách keys...");
	const keysResponse = await nestproxyRequest("GET", `${baseUrl}/client/key/list-v2`, {
		headers: authHeaders
	});

	const allKeys = Array.isArray(keysResponse) ? keysResponse : (keysResponse?.data || []);
	const keys = allKeys.filter(item => item && item.isActive !== false);
	const oldProxies = keys.map(item => item.currentProxy || null);
	const newProxies = [...oldProxies];
	const rotateAll = targets === "all";

	console.log("\n");
	console.log(`Tìm thấy ${keys.length} key trên NestProxy.`);

	for (let i = 0; i < keys.length; i++) {
		console.log(`[${i + 1}/${keys.length}] Key: ${keys[i].proxyKey} (${keys[i].keyType})`);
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
			const provinceId = rowRouting.provinceId ?? rowRouting.region;
			const params = { proxy_key: keys[i].proxyKey };
			if (Number.isInteger(provinceId) && provinceId > 0) {
				params.province_id = provinceId;
			}

			const result = await nestproxyRequest("GET", `${baseUrl}/client/proxy/available`, {
				params,
				headers: authHeaders
			});

			const proxy = result?.proxy;
			if (!proxy) {
				throw new Error(`API không trả về proxy. Response: ${JSON.stringify(result)}`);
			}

			newProxies[i] = proxy;
			console.log(
				`[${i + 1}/${keys.length}] ${result.province || "Ngẫu nhiên"} -> ${proxy}`
			);
			console.log("\n");
		} catch (error) {
			console.log(`[${i + 1}/${keys.length}] Không lấy được proxy qua API: ${error.message}`);
		}

		if (clickDelay > 0 && i < keys.length - 1) {
			await sleep(clickDelay);
		}
	}

	return newProxies;
}

module.exports = { rotateNestProxyProxies };
