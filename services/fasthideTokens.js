const { chromium } = require("playwright");

const config = require("../config/config");

const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;

let cachedTokens = null;
let cachedAt = 0;
let inFlightFetch = null;

async function fetchTokensFromDashboard() {
    const {
        loginUrl = "https://fasthideproxy.com/Account/Login?ReturnUrl=%2Fmember-dashboard",
        dashboardUrl = "https://fasthideproxy.com/member-dashboard",
        email,
        password
    } = config.fasthide;

    if (!email || !password) {
        throw new Error(
            "Chưa cấu hình FASTHIDE_EMAIL hoặc FASTHIDE_PASSWORD trong .env"
        );
    }

    const browser = await chromium.launch({ headless: true });

    try {
        const context = await browser.newContext();
        const page = await context.newPage();

        await page.route("**/*", route => {
            const type = route.request().resourceType();
            if (type === "image" || type === "media" || type === "font") {
                return route.abort();
            }
            return route.continue();
        });

        await page.goto(loginUrl, {
            waitUntil: "domcontentloaded",
            timeout: 25000
        });

        const emailInput = page.locator('input[name="Input.Email"]');
        if (await emailInput.count() > 0) {
            await emailInput.fill(email);
            await page.locator('input[name="Input.Password"]').fill(password);
            await page.locator('button[type="submit"]').click();
            await page.waitForLoadState("domcontentloaded");
        }

        await page.goto(dashboardUrl, {
            waitUntil: "domcontentloaded",
            timeout: 25000
        });

        await page.waitForSelector("tbody.ant-table-tbody tr.ant-table-row", {
            timeout: 20000
        });

        const tokens = await page.evaluate(() => {
            return Array.from(
                document.querySelectorAll(
                    'tbody.ant-table-tbody tr.ant-table-row td[data-label="Token"]'
                )
            )
                .map(cell => cell.innerText.trim())
                .filter(Boolean);
        });

        if (tokens.length === 0) {
            throw new Error("Không tìm thấy token nào trên bảng FastHideProxy");
        }

        cachedTokens = tokens;
        cachedAt = Date.now();
        return tokens;
    } finally {
        await browser.close();
    }
}

async function getFastHideTokens({ forceRefresh = false } = {}) {
    const manualTokens = config.fasthide?.tokens;
    if (Array.isArray(manualTokens) && manualTokens.length > 0 && !forceRefresh) {
        return manualTokens;
    }

    const ttl = config.fasthide?.tokenCacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    if (!forceRefresh && Array.isArray(cachedTokens) && Date.now() - cachedAt < ttl) {
        return cachedTokens;
    }

    if (!inFlightFetch) {
        inFlightFetch = fetchTokensFromDashboard().finally(() => {
            inFlightFetch = null;
        });
    }

    return inFlightFetch;
}

module.exports = {
    getFastHideTokens
};
