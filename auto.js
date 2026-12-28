const config = require("./config/config");
const { runPipeline } = require("./services/runner");
const sleep = require("./utils/sleep");

let stopped = false;

process.on("SIGINT", () => {
    stopped = true;
    console.log("\nĐang dừng tự động roll IP...");
});

function formatTime(date) {
    return date.toLocaleTimeString("vi-VN", { hour12: false });
}

async function main() {
    const argInterval = Number(process.argv[2]);
    const argDurationHours = Number(process.argv[3]);

    const intervalSeconds = Number.isFinite(argInterval) && argInterval >= 10
        ? Math.floor(argInterval)
        : (config.autoRoll?.intervalSeconds ?? 120);
    const durationHours = Number.isFinite(argDurationHours) && argDurationHours >= 0
        ? argDurationHours
        : (config.autoRoll?.durationHours ?? 0);

    const startTimeMs = Date.now();
    const endTimeMs = durationHours > 0
        ? startTimeMs + durationHours * 3600 * 1000
        : null;

    console.log("========================================");
    console.log("BẮT ĐẦU TỰ ĐỘNG ROLL IP");
    console.log(`Provider  : ${config.rotate.provider}`);
    console.log(`Chu kỳ    : ${intervalSeconds} giây`);
    console.log(
        `Thời gian : ${durationHours > 0 ? `${durationHours} giờ (kết thúc lúc ${formatTime(new Date(endTimeMs))})` : "Liên tục (Ctrl+C để dừng)"}`
    );
    console.log("========================================");

    let runCount = 0;

    while (!stopped) {
        if (endTimeMs && Date.now() >= endTimeMs) {
            break;
        }

        runCount++;
        console.log();
        console.log(`--- LẦN ${runCount} (${formatTime(new Date())}) ---`);

        try {
            await runPipeline({ saveToFile: true });
        } catch (error) {
            console.error(`Lỗi lần ${runCount}: ${error.message}`);
        }

        if (stopped) {
            break;
        }

        const nextRunMs = Date.now() + intervalSeconds * 1000;
        if (endTimeMs && nextRunMs >= endTimeMs) {
            break;
        }

        console.log();
        console.log(`Chờ ${intervalSeconds} giây — lần tiếp theo lúc ${formatTime(new Date(nextRunMs))}...`);

        for (let elapsed = 0; elapsed < intervalSeconds && !stopped; elapsed++) {
            if (endTimeMs && Date.now() >= endTimeMs) {
                stopped = true;
                break;
            }
            await sleep(1000);
        }
    }

    console.log();
    console.log(`ĐÃ DỪNG TỰ ĐỘNG ROLL IP (Tổng số lần đã chạy: ${runCount})`);
}

main();
