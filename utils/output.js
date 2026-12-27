const fs = require("fs");
const path = require("path");
const config = require("../config/config");

function formatDate(date) {

    const pad = value =>
        String(value).padStart(2, "0");


    return (
        `${pad(date.getDate())}/` +
        `${pad(date.getMonth() + 1)}/` +
        `${date.getFullYear()} ` +
        `${pad(date.getHours())}:` +
        `${pad(date.getMinutes())}:` +
        `${pad(date.getSeconds())}`
    );
}


function createTable(results) {
    const providerName = {
        fproxy: "FPROXY",
        ctproxy: "CTPROXY",
        kiotproxy: "KIOTPROXY",
        nestproxy: "NESTPROXY"
    }[config.rotate.provider] || "FASTHIDEPROXY";
    const targets = config.rotate.targets;
    const outputResults = targets === "all"
        ? results
        : results.filter(result =>
            Array.isArray(targets) && targets.includes(result.stt)
        );

    let header =
        "STT".padEnd(6) +
        "PROXY".padEnd(30) +
        "IP GỐC".padEnd(20) +
        "CHECKIP".padEnd(25) +
        "IP2LOCATION".padEnd(40) +
        "IP-API".padEnd(40) +
        "IPINFO".padEnd(46);

    if (config.district.enabled) {
        header +=
            "DISTRICT".padEnd(30);
    }

    header += "ĐƠN VỊ";

    const separator =
        "=".repeat(header.length);


    const rows = outputResults.map(result => {

        let row =
            String(
                result.stt
            ).padEnd(6) +

            String(
                result.proxy
            ).padEnd(30) +

            String(
                result.publicIP
            ).padEnd(20) +

            String(
                result.checkIP || "Unknown"
            ).padEnd(25) +

            String(
                result.ip2Location || "Unknown"
            ).padEnd(40) +

            String(
                result.ipApi || "Unknown"
            ).padEnd(40) +

            String(
                result.ipInfo || "Unknown"
            ).padEnd(46);


        if (config.district.enabled) {
            row += String(
                result.district || "Unknown"
            ).padEnd(30);
        }


        row += String(
            result.organization || "Unknown"
        );


        return row;
    });

    return [
        `THỜI GIAN: ${formatDate(new Date())} - ${providerName}`,
        separator,
        header,
        separator,
        ...rows,
    ].join("\n");
}


async function printAndSaveResults(results) {

    const table =
        createTable(results);


    console.log();
    console.log(table);


    const outputDir = path.join(
        __dirname,
        "..",
        "output"
    );


    const outputFile = path.join(
        outputDir,
        "get-ip.txt"
    );


    await fs.promises.mkdir(
        outputDir,
        {
            recursive: true
        }
    );


    let prefix = "";


    try {

        const stat =
            await fs.promises.stat(outputFile);

        if (stat.size > 0) {
            prefix = "\n\n";
        }

    } catch {
        // File chưa tồn tại
    }


    await fs.promises.appendFile(
        outputFile,
        prefix + table + "\n",
        "utf8"
    );


    console.log();
    console.log(
        `Đã lưu kết quả: ${outputFile}`
    );
}


module.exports = {
    printAndSaveResults,
    createTable
};