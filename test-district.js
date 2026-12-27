const {
    getDistrictFromIP2Location
} = require(
    "./services/ip2locationWeb"
);


async function main() {

    const ip =
        "116.108.11.238";


    console.log(
        `Đang test IP: ${ip}`
    );


    const district =
        await getDistrictFromIP2Location(
            ip
        );


    console.log();

    console.log(
        "============================"
    );

    console.log(
        `IP: ${ip}`
    );

    console.log(
        `DISTRICT: ${district}`
    );

    console.log(
        "============================"
    );

}


main();