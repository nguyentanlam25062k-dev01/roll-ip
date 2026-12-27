const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");

let apiRequestNumber = 0;

async function ctproxyRequest(method, url, options = {}) {
	const requestNumber = String(++apiRequestNumber).padStart(2, "0");
	const endpoint = new URL(url).pathname.replace(/^\/api/, "") || "/";
	const values = { ...(options.params || {}), ...(options.data || {}) };
	const details = Object.entries(values).map(([key, value]) => `${key}=${value}`).join(", ");
	console.log(`[API ${requestNumber}] ${method} ${endpoint}${details ? ` | ${details}` : ""}`);
	let response;
	try {
		response = await axios({ method, url, timeout: 20000, ...options });
	} catch (error) {
		throw new Error(error.response?.data?.message || error.response?.data?.msg || error.message);
	}
	if (response.data?.success === false) {
		throw new Error(response.data.message || response.data.msg || "CTProxy API trả về lỗi");
	}
	return response.data;
}

async function rotateCTProxyProxies(targetsOverride) {
	const { email, password, apiBaseUrl, ipAllow, routing } = config.ctproxy;
	const { clickDelay } = config.rotate;
	const targets = targetsOverride ?? config.rotate.targets;
	const defaultRouting = routing?.default || {};
	const routingRows = new Map(
		(routing?.rows || [])
			.filter(item => item && Number.isInteger(item.target))
			.map(item => [item.target, item])
	);

	if (!email || !password) {
		throw new Error("Chưa cấu hình CTPROXY_EMAIL hoặc CTPROXY_PASSWORD");
	}

	const baseUrl = apiBaseUrl || "https://catruc.site/api";
	console.log("Đang đăng nhập CTProxy bằng API...");
	const login = await ctproxyRequest("POST", `${baseUrl}/auth/login`, {
		data: { username: email, password }
	});
	const token = login.token;
	const buyerId = login.user?.id;
	if (!token || !buyerId) throw new Error("Login API không trả token hoặc buyer id");
	const auth = { Authorization: `Bearer ${token}` };

	const ordersResponse = await ctproxyRequest("GET", `${baseUrl}/orders`, {
		params: { buyer_id: buyerId, t: Date.now() }, headers: auth
	});
	// API trả order mới nhất trước, còn web hiển thị từ STT 1 đến cuối.
	const orders = [...ordersResponse].reverse();
	const oldProxies = orders.map(order => order.proxy_orders && order.port_orders
		? `${order.proxy_orders}:${order.port_orders}` : null);
	const newProxies = [...oldProxies];
	const rotateAll = targets === "all";

	console.log("\n");
	console.log(`Tìm thấy ${orders.length} proxy trên CTProxy.`);

	for (let i = 0; i < orders.length; i++) {
		console.log(`[${i + 1}/${orders.length}] Proxy cũ: ${oldProxies[i] || "Chưa có IP"}`);
	}

	console.log();

	for (let i = 0; i < orders.length; i++) {
		const shouldRotate = rotateAll || (Array.isArray(targets) && targets.includes(i + 1));
		if (!shouldRotate) {
			console.log(`[${i + 1}/${orders.length}] Bỏ qua`);
			console.log();
			continue;
		}

		try {
			const rowRouting = { ...defaultRouting, ...(routingRows.get(i + 1) || {}) };
			const region = Number.isInteger(rowRouting.region) ? rowRouting.region : 0;
			const params = { api_key: orders[i].api_key, location: region };
			const rowIpAllow = rowRouting.ipAllow || ipAllow;
			if (rowIpAllow) params.ip_allow = rowIpAllow;

			const result = await ctproxyRequest("GET", `${baseUrl}/getnew`, {
				params
			});
			const proxy = result.data?.proxy || result.data?.http ||
				(result.data?.ip && result.data?.port ? `${result.data.ip}:${result.data.port}` : null);
			if (!proxy) throw new Error(`API không trả về proxy. Response: ${JSON.stringify(result)}`);
			newProxies[i] = proxy;
			console.log(`[${i + 1}/${orders.length}] getnew location=${region} - ` +
				`${result.data.location || "Không rõ"} -> ${proxy}`);
			console.log("\n");
		} catch (error) {
			console.log(`[${i + 1}/${orders.length}] Không lấy được proxy qua API: ${error.message}`);
		}
		await sleep(clickDelay);
	}
	return newProxies;
}

module.exports = { rotateCTProxyProxies };
