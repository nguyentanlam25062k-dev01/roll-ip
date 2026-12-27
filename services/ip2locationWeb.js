const { chromium } = require("playwright");

const sleep = require("../utils/sleep");


async function fetchDistrictFromPage(page, ip) {

    try {

        console.log(
            `[IP2LOCATION WEB] Đang kiểm tra ${ip}...`
        );


        const url =
            `https://www.ip2location.com/${encodeURIComponent(ip)}`;


        const response = await page.goto(
            url,
            {
                waitUntil: "domcontentloaded",
                timeout: 30000
            }
        );

        const status = response ? response.status() : 0;
        const title = await page.title();

        if (status === 403 || /just a moment/i.test(title)) {
            console.log(
                `[IP2LOCATION WEB] ${ip}: bị chặn bởi Cloudflare (HTTP ${status})`
            );
            return { district: "Unknown", blocked: true };
        }


        // Chờ website render dữ liệu
        await sleep(2000);


        const district = await page.evaluate(() => {

            const rows =
                Array.from(
                    document.querySelectorAll("tr")
                );


            for (const row of rows) {

                const cells =
                    Array.from(
                        row.querySelectorAll(
                            "td, th"
                        )
                    );


                if (cells.length < 2) {
                    continue;
                }


                const label =
                    cells[0]
                        .innerText
                        .replace(/\s+/g, " ")
                        .replace(/:/g, "")
                        .trim()
                        .toLowerCase();


                const value =
                    cells[1]
                        .innerText
                        .replace(/\s+/g, " ")
                        .trim();


                if (label === "district") {

                    return value;

                }

            }


            return null;

        });


        if (!district) {

            console.log(
                `[IP2LOCATION WEB] ${ip}: ` +
                `không tìm thấy District`
            );

            return { district: "Unknown", blocked: false };

        }


        console.log(
            `[IP2LOCATION WEB] ${ip}: ` +
            `District = ${district}`
        );


        return { district, blocked: false };


    } catch (error) {

        console.log(
            `[IP2LOCATION WEB] ${ip}: ` +
            `LỖI: ${error.message}`
        );


        return { district: "ERROR", blocked: false };

    }

}

async function getDistrictFromPage(page, ip) {
    const { district } = await fetchDistrictFromPage(page, ip);
    return district;
}


async function getDistrictFromIP2Location(ip) {

    const browser =
        await chromium.launch({
            // Tạm thời false để nhìn browser
            headless: false
        });


    const page =
        await browser.newPage();


    try {

        return await getDistrictFromPage(
            page,
            ip
        );

    } finally {

        await browser.close();

    }

}


async function getDistrictsFromIP2Location(
    results
) {

    const browser =
        await chromium.launch({
            headless: true
        });


    const page =
        await browser.newPage();


    const districts = [];
    let isBlocked = false;


    try {

        for (
            let i = 0;
            i < results.length;
            i++
        ) {

            const result =
                results[i];


            const ip =
                result.publicIP;


            if (ip === "SKIPPED") {
                districts.push("SKIPPED");
                continue;
            }

            if (
                !ip ||
                ip === "ERROR"
            ) {

                districts.push(
                    "ERROR"
                );

                continue;

            }

            if (isBlocked) {
                districts.push("Unknown");
                continue;
            }


            console.log();

            console.log(
                `[${i + 1}/${results.length}] ` +
                `Lấy District cho ${ip}`
            );


            const { district, blocked } =
                await fetchDistrictFromPage(
                    page,
                    ip
                );

            if (blocked) {
                isBlocked = true;
                console.log(
                    "[IP2LOCATION WEB] Dừng tra cứu District các IP còn lại do bị Cloudflare chặn."
                );
            }


            districts.push(
                district
            );


            // Chờ trước khi lookup IP tiếp theo
            if (
                !isBlocked &&
                i < results.length - 1
            ) {

                await sleep(1000);

            }

        }


        return districts;


    } finally {

        await browser.close();

    }

}


module.exports = {
    getDistrictFromIP2Location,
    getDistrictsFromIP2Location
};