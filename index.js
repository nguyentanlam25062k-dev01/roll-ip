const { runPipeline } = require("./services/runner");

async function main() {
    try {
        await runPipeline();
        console.log();
        console.log("HOÀN THÀNH");
    } catch (error) {
        console.error();
        console.error("LỖI:");
        console.error(error.message);
        process.exit(1);
    }
}

main();
