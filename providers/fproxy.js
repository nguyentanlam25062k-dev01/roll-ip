const axios = require("axios");

const config = require("../config/config");
const sleep = require("../utils/sleep");
const regionNames = [
	"Ngẫu nhiên", "Hưng Yên", "Hải Phòng", "Vĩnh Phúc", "Hòa Bình",
	"Hà Nội", "Khánh Hòa", "Thanh Hóa", "Ninh Bình", "Thái Bình",
	"Sơn La", "Bắc Giang", "Quảng Ninh", "TT Huế", "Lào Cai",
	"Tuyên Quang", "Bắc Ninh", "Bình Dương", "Hồ Chí Minh", "Hà Nam",
	"Lạng Sơn", "Nghệ An", "Đà Nẵng", "Hải Dương", "Phú Thọ",
	"Thái Nguyên", "Yên Bái", "Quảng Nam", "Dak Lak", "Phú Yên",
	"Lâm Đồng", "Gia Lai", "Quảng Ngãi", "Kon Tum", "Quy Nhơn",
	"Dak Nông", "Bình Thuận", "Ninh Thuận", "Lai Châu", "Điện Biên",
	"Cần Thơ", "Đồng Nai", "Cà Mau", "Quảng Bình", "Tây Ninh",
	"An Giang", "Vĩnh Long"
];

function getApiError(response, fallback) {
	return response?.data?.message || response?.data?.msg || fallback;
}

let apiRequestNumber = 0;

function formatApiDetails(options) {
	const values = { ...(options.params || {}), ...(options.data || {}) };
	return Object.entries(values)
		.map(([key, value]) => {
			const safeValue = /api_key|password|token/i.test(key) ? value : value;
			// const safeValue = /api_key|password|token/i.test(key) ? "***" : value;
			return `${key}=${safeValue}`;
		})
		.join(", ");
}

async function fproxyRequest(method, url, options = {}) {
	const requestNumber = String(++apiRequestNumber).padStart(2, "0");
	const endpoint = new URL(url).pathname.replace(/^\/api/, "") || "/";
	const details = formatApiDetails(options);
	console.log(`[API ${requestNumber}] ${method} ${endpoint}${details ? ` | ${details}` : ""}`);
	const response = await axios({ method, url, timeout: 20000, ...options });
	if (response.data?.success === false) {
		throw new Error(getApiError(response, "FProxy API trả về lỗi"));
	}
	return response.data;
}

async function rotateFProxyProxies(targetsOverride) {
	const { email, password, apiBaseUrl, ispDomain } = config.fproxy;
	const { clickDelay } = config.rotate;
	const targets = targetsOverride ?? config.rotate.targets;
	const defaultRouting = config.fproxy.routing?.default || {};
	const routingRows = new Map(
		(config.fproxy.routing?.rows || [])
			.filter(item => item && Number.isInteger(item.target))
			.map(item => [item.target, item])
	);

	if (!email || !password) {
		throw new Error("Chưa cấu hình FPROXY_EMAIL hoặc FPROXY_PASSWORD");
	}

	const baseUrl = apiBaseUrl || "https://fproxy.me/api";
	console.log("Đang đăng nhập FProxy bằng API...");
	const login = await fproxyRequest("POST", `${baseUrl}/auth/login`, {
		data: { username: email, password }
	});
	const token = login.token;
	const buyerId = login.user?.id;
	if (!token || !buyerId) throw new Error("Login API không trả token hoặc buyer id");
	const auth = { Authorization: `Bearer ${token}` };

	const ordersResponse = await fproxyRequest("GET", `${baseUrl}/orders`, {
		params: { buyer_id: buyerId, t: Date.now() }, headers: auth
	});
	// API trả order từ cuối danh sách, còn web hiển thị từ STT 1 đến cuối.
	const orders = [...ordersResponse].reverse();
	const usageResponse = await fproxyRequest("GET", `${baseUrl}/proxy/usage`, {
		headers: auth
	});
	const usageById = new Map((usageResponse.usage || []).map(item => [item.id, item]));
	const oldProxies = orders.map(order => order.proxy_orders && order.port_orders
		? `${order.proxy_orders}:${order.port_orders}` : null);
	const newProxies = [...oldProxies];
	const rotateAll = targets === "all";

	console.log('\n');
	console.log(`Tìm thấy ${orders.length} proxy trên FProxy.`);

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
			const rowRouting = routingRows.get(i + 1) || {};
			const routing = { ...defaultRouting, ...rowRouting };
			const order = orders[i];
			const usage = usageById.get(order.id);
			if (!usage) throw new Error(`Không tìm thấy usage cho id ${order.id}`);
			const domain = ispDomain?.[routing.isp];
			if (domain !== undefined && routing.isp !== "ALL ISP") {
				const settings = await fproxyRequest("POST", `${baseUrl}/proxy/update-settings`, {
					data: { id: order.id, field: "domain", value: String(domain) }, headers: auth
				});
				if (settings.success === false) throw new Error("Không setting được ISP");
			}
			const result = await fproxyRequest("GET", `${baseUrl}/getnew`, {
				params: {
					api_key: order.api_key,
					location: routing.region
				},
				headers: auth
			});
			const proxy = result.data?.proxy || result.data?.http;
			if (!proxy) throw new Error("API không trả về proxy");
			newProxies[i] = proxy;
			const locationName = Number.isInteger(routing.region)
				? (regionNames[routing.region] || "Không rõ")
				: "Ngẫu nhiên";
			console.log(`[${i + 1}/${orders.length}] Setting ${routing.isp}(domain=${domain ?? "giữ nguyên"})/` +
				`${routing.region} - ${locationName} ` +
				`getnew location=${routing.region} -> ${proxy}`);
			console.log('\n');
		} catch (error) {
			console.log(`[${i + 1}/${orders.length}] Không lấy được proxy qua API: ${error.message}`);
		}
		await sleep(clickDelay);
	}
	return newProxies;
}

module.exports = { rotateFProxyProxies };
