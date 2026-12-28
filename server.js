const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");

const config = require("./config/config");
const { runPipeline, PROVIDERS } = require("./services/runner");
const { getProviderKeys, PREVIEW_CHECK_OPTIONS } = require("./services/providerKeys");
const { checkProxy } = require("./services/proxyChecker");

const PORT = Number(process.env.PORT) || 3000;
const HOST = "127.0.0.1";
const PUBLIC_DIR = path.join(__dirname, "public");
const OUTPUT_FILE = path.join(__dirname, "output", "get-ip.txt");
const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const FPROXY_REGIONS = [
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

const jobs = new Map();
const jobSubscribers = new Map();
let activeJobId = null;
let cachedNestProvinces = null;
let cachedOutputIndex = null;

function serializeJob(job) {
    return {
        ...job,
        durationMs: (job.finishedAt || Date.now()) - job.startedAt
    };
}

function writeSseEvent(res, eventName, payload) {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function broadcastJobEvent(jobId, eventName, payload, { closeAfter = false } = {}) {
    const subs = jobSubscribers.get(jobId);
    if (!subs || subs.size === 0) return;
    for (const res of [...subs]) {
        try {
            writeSseEvent(res, eventName, payload);
            if (closeAfter && !res.writableEnded) {
                res.end();
            }
        } catch {
            subs.delete(res);
        }
    }
    if (closeAfter) {
        jobSubscribers.delete(jobId);
    }
}

const autoRollState = {
    enabled: false,
    provider: null,
    targets: null,
    routing: null,
    districtEnabled: false,
    intervalSeconds: config.autoRoll?.intervalSeconds ?? 120,
    durationHours: config.autoRoll?.durationHours ?? 0,
    runsCompleted: 0,
    startedAt: null,
    endAt: null,
    nextRunAt: null,
    lastJobId: null,
    lastRunAt: null,
    lastError: null,
    timer: null
};

function getAutoRollSnapshot() {
    return {
        enabled: autoRollState.enabled,
        provider: autoRollState.provider,
        targets: autoRollState.targets,
        districtEnabled: autoRollState.districtEnabled,
        intervalSeconds: autoRollState.intervalSeconds,
        durationHours: autoRollState.durationHours,
        runsCompleted: autoRollState.runsCompleted,
        startedAt: autoRollState.startedAt,
        endAt: autoRollState.endAt,
        nextRunAt: autoRollState.nextRunAt,
        lastJobId: autoRollState.lastJobId,
        lastRunAt: autoRollState.lastRunAt,
        lastError: autoRollState.lastError,
        serverTime: Date.now()
    };
}

function stopAutoRoll() {
    if (autoRollState.timer) {
        clearTimeout(autoRollState.timer);
        autoRollState.timer = null;
    }
    autoRollState.enabled = false;
    autoRollState.nextRunAt = null;
    autoRollState.endAt = null;
}

function createAndStartJob({ provider, targets, districtEnabled, saveToFile, routing }) {
    const jobId = crypto.randomUUID();
    const job = {
        id: jobId,
        status: "running",
        provider,
        targets,
        districtEnabled,
        saveToFile,
        startedAt: Date.now(),
        finishedAt: null,
        logs: [],
        results: null,
        error: null
    };

    jobs.set(jobId, job);
    activeJobId = jobId;

    if (jobs.size > 20) {
        const oldestKey = jobs.keys().next().value;
        if (oldestKey !== activeJobId) {
            jobs.delete(oldestKey);
        }
    }

    const promise = runJobWithCapturedLogs(job, {
        provider,
        targets,
        districtEnabled,
        saveToFile,
        routing
    });

    return { job, promise };
}

function scheduleNextAutoRollTick(delayMs) {
    if (!autoRollState.enabled) return;
    if (autoRollState.timer) {
        clearTimeout(autoRollState.timer);
    }
    const safeDelay = Math.max(1000, delayMs);
    autoRollState.nextRunAt = Date.now() + safeDelay;
    autoRollState.timer = setTimeout(executeAutoRollTick, safeDelay);
}

async function executeAutoRollTick() {
    autoRollState.timer = null;
    if (!autoRollState.enabled) return;

    if (autoRollState.endAt && Date.now() >= autoRollState.endAt) {
        stopAutoRoll();
        return;
    }

    if (activeJobId) {
        scheduleNextAutoRollTick(3000);
        return;
    }

    autoRollState.nextRunAt = null;
    const { job, promise } = createAndStartJob({
        provider: autoRollState.provider,
        targets: autoRollState.targets,
        districtEnabled: autoRollState.districtEnabled,
        saveToFile: true,
        routing: autoRollState.routing
    });

    autoRollState.lastJobId = job.id;
    await promise;

    if (!autoRollState.enabled) return;

    autoRollState.runsCompleted += 1;
    autoRollState.lastRunAt = Date.now();
    autoRollState.lastError = job.status === "failed" ? (job.error || "Lỗi không xác định") : null;

    const nextDelayMs = autoRollState.intervalSeconds * 1000;
    if (autoRollState.endAt && Date.now() + nextDelayMs >= autoRollState.endAt) {
        stopAutoRoll();
        return;
    }

    scheduleNextAutoRollTick(nextDelayMs);
}

function sendJson(res, statusCode, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
    });
    res.end(body);
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let raw = "";
        req.on("data", chunk => {
            raw += chunk;
            if (raw.length > 1024 * 1024) {
                reject(new Error("Request body quá lớn"));
                req.destroy();
            }
        });
        req.on("end", () => {
            if (!raw.trim()) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch {
                reject(new Error("JSON không hợp lệ"));
            }
        });
        req.on("error", reject);
    });
}

function parseTargets(input) {
    if (input === "all") return "all";
    if (Array.isArray(input)) {
        const list = input
            .map(n => Number(n))
            .filter(n => Number.isInteger(n) && n > 0);
        return list.length > 0 ? [...new Set(list)] : "all";
    }
    if (typeof input === "string") {
        const trimmed = input.trim().toLowerCase();
        if (!trimmed || trimmed === "all") return "all";
        const list = trimmed
            .split(/[\s,;]+/)
            .map(s => Number(s))
            .filter(n => Number.isInteger(n) && n > 0);
        return list.length > 0 ? [...new Set(list)] : "all";
    }
    return config.rotate.targets;
}

function sanitizeLogLine(line) {
    return String(line).replace(
        /\b(api_key|apikey|password|token|user-api-key)=([^,\s|]+)/gi,
        "$1=***"
    );
}

function formatArgs(args) {
    return args
        .map(arg => (typeof arg === "string" ? arg : JSON.stringify(arg)))
        .join(" ");
}

async function runJobWithCapturedLogs(job, options) {
    const origLog = console.log;
    const origError = console.error;

    const pushLog = (level, args) => {
        const text = sanitizeLogLine(formatArgs(args));
        for (const line of text.split(/\r?\n/)) {
            if (line.trim() !== "") {
                const entry = {
                    time: new Date().toLocaleTimeString("vi-VN", { hour12: false }),
                    level,
                    text: line
                };
                job.logs.push(entry);
                if (job.logs.length > 500) {
                    job.logs.shift();
                }
                broadcastJobEvent(job.id, "log", entry);
            }
        }
    };

    console.log = (...args) => {
        pushLog("info", args);
        origLog.apply(console, args);
    };
    console.error = (...args) => {
        pushLog("error", args);
        origError.apply(console, args);
    };

    try {
        const output = await runPipeline(options);
        const indexAfterRun = await loadIndexedOutputFile();
        const savedInCurrentRun = options.saveToFile !== false;
        job.results = (output.results || []).map(row => ({
            ...row,
            duplicateCheck: buildDuplicateCheckFromIndex(indexAfterRun, row.publicIP, {
                savedInCurrentRun
            })
        }));
        job.status = "completed";
    } catch (error) {
        job.error = error.message || "Lỗi không xác định";
        job.status = "failed";
        pushLog("error", [job.error]);
    } finally {
        console.log = origLog;
        console.error = origError;
        job.finishedAt = Date.now();
        activeJobId = null;
        broadcastJobEvent(job.id, "done", serializeJob(job), { closeAfter: true });
    }
}

async function readRecentHistory(limit = 10) {
    let stat;
    try {
        stat = await fs.promises.stat(OUTPUT_FILE);
    } catch {
        return [];
    }

    if (stat.size === 0) return [];

    const chunkSize = Math.min(stat.size, 200 * 1024);
    const startOffset = Math.max(0, stat.size - chunkSize);
    const handle = await fs.promises.open(OUTPUT_FILE, "r");

    let text = "";
    try {
        const buffer = Buffer.alloc(chunkSize);
        await handle.read(buffer, 0, chunkSize, startOffset);
        text = buffer.toString("utf8");
    } finally {
        await handle.close();
    }

    if (startOffset > 0) {
        const firstHeaderIdx = text.indexOf("THỜI GIAN:");
        if (firstHeaderIdx !== -1) {
            text = text.slice(firstHeaderIdx);
        }
    }

    const blocks = text
        .split(/(?=^THỜI GIAN:\s)/m)
        .map(block => block.trim())
        .filter(block => block.startsWith("THỜI GIAN:"));

    return blocks
        .slice(-limit)
        .reverse()
        .map(block => {
            const lines = block.split(/\r?\n/);
            return {
                title: lines[0].replace(/^THỜI GIAN:\s*/, ""),
                raw: block
            };
        });
}

function normalizeSearchText(text) {
    return String(text || "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function getIpCheckPrefixes(ip) {
    const text = String(ip ?? "").trim();
    const match = text.match(IPV4_REGEX);
    if (!match) return [];
    const [, a, b, c] = match;
    const base = `${a}.${b}.`;
    const prefixes = [];
    for (let len = c.length; len >= 1; len--) {
        prefixes.push(`${base}${c.slice(0, len)}`);
    }
    prefixes.push(base);
    return prefixes;
}

function buildDuplicateCheckFromIndex(index, ip, { savedInCurrentRun = false } = {}) {
    const text = String(ip ?? "").trim();
    const prefixes = getIpCheckPrefixes(text);
    if (!prefixes.length) return null;

    const exact = index?.exactIpStats?.get(text) || null;
    const checks = prefixes.map(prefix => {
        const stat = index?.prefixStats?.get(prefix) || null;
        return {
            prefix,
            count: stat ? stat.count : 0,
            lastRunTitle: stat ? stat.lastRunTitle : "",
            lastIp: stat ? stat.lastIp : ""
        };
    });

    return {
        ip: text,
        exactCount: exact ? exact.count : 0,
        exactLastRunTitle: exact ? exact.lastRunTitle : "",
        savedInCurrentRun,
        checks
    };
}

async function loadIndexedOutputFile() {
    let stat;
    try {
        stat = await fs.promises.stat(OUTPUT_FILE);
    } catch {
        return {
            fileSizeBytes: 0,
            totalLines: 0,
            entries: [],
            prefixStats: new Map(),
            exactIpStats: new Map()
        };
    }

    if (
        cachedOutputIndex &&
        cachedOutputIndex.mtimeMs === stat.mtimeMs &&
        cachedOutputIndex.size === stat.size
    ) {
        return cachedOutputIndex;
    }

    const raw = await fs.promises.readFile(OUTPUT_FILE, "utf8");
    const lines = raw.split(/\r?\n/);
    const entries = [];
    const prefixStats = new Map();
    const exactIpStats = new Map();
    let currentRunTitle = "";

    for (let i = 0; i < lines.length; i++) {
        const text = lines[i];
        if (text.startsWith("THỜI GIAN:")) {
            currentRunTitle = text.replace(/^THỜI GIAN:\s*/, "").trim();
        }
        if (text.trim() === "") {
            continue;
        }
        entries.push({
            lineNumber: i + 1,
            runTitle: currentRunTitle,
            text,
            searchLower: normalizeSearchText(`${currentRunTitle} ${text}`)
        });

        if (/^\d+\s{2,}/.test(text)) {
            const parts = text.trim().split(/\s{2,}/);
            const publicIP = parts[2];
            if (publicIP && IPV4_REGEX.test(publicIP)) {
                const exactPrev = exactIpStats.get(publicIP);
                if (exactPrev) {
                    exactPrev.count += 1;
                    exactPrev.lastRunTitle = currentRunTitle;
                    exactPrev.lastLineNumber = i + 1;
                } else {
                    exactIpStats.set(publicIP, {
                        count: 1,
                        lastRunTitle: currentRunTitle,
                        lastLineNumber: i + 1
                    });
                }

                for (const prefix of getIpCheckPrefixes(publicIP)) {
                    const prev = prefixStats.get(prefix);
                    if (prev) {
                        prev.count += 1;
                        prev.lastRunTitle = currentRunTitle;
                        prev.lastIp = publicIP;
                        prev.lastLineNumber = i + 1;
                    } else {
                        prefixStats.set(prefix, {
                            count: 1,
                            lastRunTitle: currentRunTitle,
                            lastIp: publicIP,
                            lastLineNumber: i + 1
                        });
                    }
                }
            }
        }
    }

    cachedOutputIndex = {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        fileSizeBytes: stat.size,
        totalLines: lines.length,
        entries,
        prefixStats,
        exactIpStats
    };

    return cachedOutputIndex;
}

async function searchOutputFile({ query = "", page = 1, limit = 200, order = "desc" }) {
    const index = await loadIndexedOutputFile();
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 10), 500);
    const normalized = normalizeSearchText(query);

    const matched = normalized
        ? index.entries.filter(item => item.searchLower.includes(normalized))
        : index.entries;

    const totalMatches = matched.length;
    const totalPages = Math.max(1, Math.ceil(totalMatches / safeLimit));
    const safePage = Math.min(Math.max(Number(page) || 1, 1), totalPages);

    const items = [];
    if (order === "asc") {
        const start = (safePage - 1) * safeLimit;
        const end = Math.min(totalMatches, start + safeLimit);
        for (let i = start; i < end; i++) {
            const { lineNumber, runTitle, text } = matched[i];
            items.push({ lineNumber, runTitle, text });
        }
    } else {
        const startFromEnd = (safePage - 1) * safeLimit;
        const endIdx = totalMatches - 1 - startFromEnd;
        const startIdx = Math.max(0, endIdx - safeLimit + 1);
        for (let i = endIdx; i >= startIdx; i--) {
            const { lineNumber, runTitle, text } = matched[i];
            items.push({ lineNumber, runTitle, text });
        }
    }

    return {
        fileSizeBytes: index.fileSizeBytes,
        totalLines: index.totalLines,
        totalMatches,
        page: safePage,
        totalPages,
        limit: safeLimit,
        order,
        query: String(query || "").trim(),
        items
    };
}

async function getNestProvinces() {
    if (cachedNestProvinces) return cachedNestProvinces;
    const baseUrl = config.nestproxy?.apiBaseUrl || "https://nestproxy.com/api";
    const response = await axios.get(`${baseUrl}/client/provinces`, { timeout: 10000 });
    const list = Array.isArray(response.data) ? response.data : [];
    cachedNestProvinces = list
        .filter(item => item && item.isActive !== false)
        .map(item => ({ id: item.id, name: item.name }));
    return cachedNestProvinces;
}

const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = reqUrl.pathname;

    try {
        if (req.method === "GET" && pathname === "/") {
            const html = await fs.promises.readFile(path.join(PUBLIC_DIR, "index.html"), "utf8");
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            res.end(html);
            return;
        }

        if (req.method === "GET" && pathname === "/api/config") {
            sendJson(res, 200, {
                provider: config.rotate.provider,
                targets: config.rotate.targets,
                districtEnabled: config.district.enabled,
                providers: PROVIDERS,
                activeJobId,
                autoRoll: getAutoRollSnapshot(),
                defaults: {
                    fasthideproxy: {
                        totalTokens: Array.isArray(config.fasthide?.tokens) ? config.fasthide.tokens.length : 0
                    },
                    nestproxy: {
                        provinceId: config.nestproxy?.routing?.default?.provinceId ?? 0
                    },
                    fproxy: {
                        isp: config.fproxy?.routing?.default?.isp || "ALL ISP",
                        region: config.fproxy?.routing?.default?.region ?? 0,
                        isps: Object.keys(config.fproxy?.ispDomain || {}),
                        regions: FPROXY_REGIONS
                    },
                    ctproxy: {
                        region: config.ctproxy?.routing?.default?.region ?? 0
                    },
                    kiotproxy: {
                        region: config.kiotproxy?.routing?.default?.region || ""
                    }
                }
            });
            return;
        }

        if (req.method === "GET" && pathname === "/api/nestproxy/provinces") {
            const provinces = await getNestProvinces();
            sendJson(res, 200, { provinces });
            return;
        }

        if (req.method === "GET" && /^\/api\/providers\/[^/]+\/keys$/.test(pathname)) {
            const provider = pathname.split("/")[3];
            const forceRefresh = reqUrl.searchParams.get("refresh") === "1";
            const skipCheck = reqUrl.searchParams.get("skipCheck") === "1";
            const [keyData, index] = await Promise.all([
                getProviderKeys(provider, { forceRefresh, skipCheck }),
                loadIndexedOutputFile()
            ]);
            keyData.items = (keyData.items || []).map(item => ({
                ...item,
                duplicateCheck: buildDuplicateCheckFromIndex(index, item.publicIP, {
                    savedInCurrentRun: false
                })
            }));
            sendJson(res, 200, keyData);
            return;
        }

        if (req.method === "POST" && pathname === "/api/check-proxies/stream") {
            const body = await readJsonBody(req);
            const provider = PROVIDERS.includes(body.provider)
                ? body.provider
                : config.rotate.provider;
            const rawItems = Array.isArray(body.items) ? body.items : [];
            const validItems = rawItems
                .filter(item => item && Number.isInteger(Number(item.stt)) && item.proxy)
                .slice(0, 50);

            res.writeHead(200, {
                "Content-Type": "application/x-ndjson; charset=utf-8",
                "Cache-Control": "no-store",
                "X-Accel-Buffering": "no"
            });

            const index = await loadIndexedOutputFile();
            let clientClosed = false;
            req.on("close", () => {
                clientClosed = true;
            });

            await Promise.all(
                validItems.map(async item => {
                    const checked = await checkProxy(
                        String(item.proxy),
                        Number(item.stt) - 1,
                        validItems.length,
                        provider,
                        PREVIEW_CHECK_OPTIONS
                    );
                    if (clientClosed || res.writableEnded || res.destroyed) return;
                    const row = {
                        ...checked,
                        duplicateCheck: buildDuplicateCheckFromIndex(index, checked.publicIP, {
                            savedInCurrentRun: false
                        })
                    };
                    res.write(JSON.stringify(row) + "\n");
                })
            );

            if (!res.writableEnded) {
                res.end();
            }
            return;
        }

        if (req.method === "POST" && pathname === "/api/check-proxies") {
            const body = await readJsonBody(req);
            const provider = PROVIDERS.includes(body.provider)
                ? body.provider
                : config.rotate.provider;
            const rawItems = Array.isArray(body.items) ? body.items : [];
            const validItems = rawItems
                .filter(item => item && Number.isInteger(Number(item.stt)) && item.proxy)
                .slice(0, 50);

            const [checkedList, index] = await Promise.all([
                Promise.all(
                    validItems.map(item =>
                        checkProxy(
                            String(item.proxy),
                            Number(item.stt) - 1,
                            validItems.length,
                            provider,
                            PREVIEW_CHECK_OPTIONS
                        )
                    )
                ),
                loadIndexedOutputFile()
            ]);

            const results = checkedList.map(row => ({
                ...row,
                duplicateCheck: buildDuplicateCheckFromIndex(index, row.publicIP, {
                    savedInCurrentRun: false
                })
            }));

            sendJson(res, 200, { results });
            return;
        }

        if (req.method === "GET" && pathname === "/api/history") {
            const history = await readRecentHistory(10);
            sendJson(res, 200, { history });
            return;
        }

        if (req.method === "GET" && pathname === "/api/get-ip-file") {
            const result = await searchOutputFile({
                query: reqUrl.searchParams.get("q") || "",
                page: reqUrl.searchParams.get("page") || 1,
                limit: reqUrl.searchParams.get("limit") || 200,
                order: reqUrl.searchParams.get("order") === "asc" ? "asc" : "desc"
            });
            sendJson(res, 200, result);
            return;
        }

        if (req.method === "GET" && pathname === "/api/get-ip-file/download") {
            try {
                await fs.promises.access(OUTPUT_FILE);
                res.writeHead(200, {
                    "Content-Type": "text/plain; charset=utf-8",
                    "Content-Disposition": 'attachment; filename="get-ip.txt"'
                });
                fs.createReadStream(OUTPUT_FILE).pipe(res);
            } catch {
                sendJson(res, 404, { error: "Chưa có file output/get-ip.txt" });
            }
            return;
        }

        if (req.method === "GET" && pathname === "/api/auto-roll") {
            sendJson(res, 200, getAutoRollSnapshot());
            return;
        }

        if (req.method === "POST" && pathname === "/api/auto-roll/start") {
            const body = await readJsonBody(req);
            const provider = PROVIDERS.includes(body.provider)
                ? body.provider
                : config.rotate.provider;
            const targets = parseTargets(body.targets);
            const districtEnabled = Boolean(body.districtEnabled);
            const routing = body.routing && typeof body.routing === "object" ? body.routing : null;
            const rawInterval = Number(body.intervalSeconds);
            const intervalSeconds = Number.isFinite(rawInterval)
                ? Math.max(15, Math.min(86400, Math.floor(rawInterval)))
                : (config.autoRoll?.intervalSeconds ?? 120);
            const rawDurationHours = Number(body.durationHours);
            const durationHours = Number.isFinite(rawDurationHours) && rawDurationHours >= 0
                ? Math.min(720, rawDurationHours)
                : (config.autoRoll?.durationHours ?? 0);

            stopAutoRoll();
            const now = Date.now();
            autoRollState.enabled = true;
            autoRollState.provider = provider;
            autoRollState.targets = targets;
            autoRollState.routing = routing;
            autoRollState.districtEnabled = districtEnabled;
            autoRollState.intervalSeconds = intervalSeconds;
            autoRollState.durationHours = durationHours;
            autoRollState.runsCompleted = 0;
            autoRollState.startedAt = now;
            autoRollState.endAt = durationHours > 0 ? now + durationHours * 3600 * 1000 : null;
            autoRollState.lastError = null;

            if (body.runImmediately !== false) {
                executeAutoRollTick();
            } else {
                scheduleNextAutoRollTick(intervalSeconds * 1000);
            }

            sendJson(res, 200, getAutoRollSnapshot());
            return;
        }

        if (req.method === "POST" && pathname === "/api/auto-roll/stop") {
            stopAutoRoll();
            sendJson(res, 200, getAutoRollSnapshot());
            return;
        }

        if (req.method === "POST" && pathname === "/api/run") {
            if (activeJobId) {
                sendJson(res, 409, {
                    error: "Đang có một tiến trình chạy. Vui lòng đợi hoàn tất.",
                    activeJobId
                });
                return;
            }

            const body = await readJsonBody(req);
            const provider = PROVIDERS.includes(body.provider)
                ? body.provider
                : config.rotate.provider;
            const targets = parseTargets(body.targets);
            const districtEnabled = Boolean(body.districtEnabled);
            const saveToFile = body.saveToFile !== false;
            const routing = body.routing && typeof body.routing === "object" ? body.routing : null;

            const { job } = createAndStartJob({
                provider,
                targets,
                districtEnabled,
                saveToFile,
                routing
            });

            sendJson(res, 202, { jobId: job.id });
            return;
        }

        if (req.method === "POST" && pathname === "/api/rotate-one") {
            if (activeJobId) {
                sendJson(res, 409, {
                    error: "Đang có một tiến trình chạy. Vui lòng đợi hoàn tất.",
                    activeJobId
                });
                return;
            }

            const body = await readJsonBody(req);
            const provider = PROVIDERS.includes(body.provider)
                ? body.provider
                : config.rotate.provider;
            const stt = Number(body.stt);
            if (!Number.isInteger(stt) || stt <= 0) {
                sendJson(res, 400, { error: "STT không hợp lệ" });
                return;
            }

            const districtEnabled = Boolean(body.districtEnabled);
            const saveToFile = body.saveToFile !== false;
            const routing = body.routing && typeof body.routing === "object" ? body.routing : null;

            const jobId = crypto.randomUUID();
            const job = {
                id: jobId,
                status: "running",
                provider,
                targets: [stt],
                districtEnabled,
                saveToFile,
                startedAt: Date.now(),
                finishedAt: null,
                logs: [],
                results: null,
                error: null
            };

            jobs.set(jobId, job);
            activeJobId = jobId;

            await runJobWithCapturedLogs(job, {
                provider,
                targets: [stt],
                districtEnabled,
                saveToFile,
                routing
            });

            if (job.status === "failed") {
                sendJson(res, 500, {
                    error: job.error || "Không xoay được proxy",
                    logs: job.logs
                });
                return;
            }

            const rowResult = (job.results || []).find(item => item.stt === stt) || null;
            const warningLog = job.logs.find(l =>
                /không lấy được proxy|lỗi xoay|đợi thêm|quá nhanh/i.test(l.text)
            );

            sendJson(res, 200, {
                result: rowResult,
                warning: warningLog ? warningLog.text : null,
                logs: job.logs,
                durationMs: (job.finishedAt || Date.now()) - job.startedAt
            });
            return;
        }

        if (req.method === "GET" && /^\/api\/jobs\/[^/]+\/stream$/.test(pathname)) {
            const jobId = pathname.split("/")[3];
            const job = jobs.get(jobId);
            if (!job) {
                sendJson(res, 404, { error: "Không tìm thấy job" });
                return;
            }

            res.writeHead(200, {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no"
            });

            if (job.status !== "running") {
                writeSseEvent(res, "done", serializeJob(job));
                res.end();
                return;
            }

            writeSseEvent(res, "init", {
                id: job.id,
                status: job.status,
                provider: job.provider,
                startedAt: job.startedAt,
                durationMs: Date.now() - job.startedAt,
                logs: job.logs
            });

            let subs = jobSubscribers.get(jobId);
            if (!subs) {
                subs = new Set();
                jobSubscribers.set(jobId, subs);
            }
            subs.add(res);

            const heartbeat = setInterval(() => {
                if (res.writableEnded || res.destroyed) {
                    clearInterval(heartbeat);
                    return;
                }
                res.write(": ping\n\n");
            }, 15000);

            const cleanup = () => {
                clearInterval(heartbeat);
                const set = jobSubscribers.get(jobId);
                if (set) {
                    set.delete(res);
                    if (set.size === 0) jobSubscribers.delete(jobId);
                }
            };
            req.on("close", cleanup);
            res.on("close", cleanup);
            return;
        }

        if (req.method === "GET" && pathname.startsWith("/api/jobs/")) {
            const jobId = pathname.slice("/api/jobs/".length);
            const job = jobs.get(jobId);
            if (!job) {
                sendJson(res, 404, { error: "Không tìm thấy job" });
                return;
            }

            sendJson(res, 200, serializeJob(job));
            return;
        }

        sendJson(res, 404, { error: "Không tìm thấy route" });
    } catch (error) {
        sendJson(res, 500, { error: error.message || "Lỗi server" });
    }
});

server.on("error", error => {
    if (error.code === "EADDRINUSE") {
        console.error(
            `Cổng ${PORT} đang được sử dụng. Có thể web đã chạy sẵn tại http://${HOST}:${PORT}, ` +
            `hoặc bạn có thể chạy ở cổng khác: $env:PORT=${PORT + 1}; npm run web`
        );
    } else {
        console.error("Lỗi khởi động server:", error.message);
    }
    process.exit(1);
});

server.listen(PORT, HOST, () => {
    console.log(`Get IP Web UI đang chạy tại: http://${HOST}:${PORT}`);
});
