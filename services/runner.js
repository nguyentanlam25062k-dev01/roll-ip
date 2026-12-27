const config = require("../config/config");

const { rotateFastHideProxies } = require("../providers/fasthideproxy");
const { rotateFProxyProxies } = require("../providers/fproxy");
const { rotateCTProxyProxies } = require("../providers/ctproxy");
const { rotateKiotProxyProxies } = require("../providers/kiotproxy");
const { rotateNestProxyProxies } = require("../providers/nestproxy");

const { checkProxies } = require("./proxyChecker");
const { getDistrictsFromIP2Location } = require("./ip2locationWeb");
const { printAndSaveResults } = require("../utils/output");

const PROVIDERS = {
    fasthideproxy: rotateFastHideProxies,
    fproxy: rotateFProxyProxies,
    ctproxy: rotateCTProxyProxies,
    kiotproxy: rotateKiotProxyProxies,
    nestproxy: rotateNestProxyProxies
};

async function runPipeline(options = {}) {
    const prevProvider = config.rotate.provider;
    const prevTargets = config.rotate.targets;
    const prevDistrictEnabled = config.district.enabled;

    const provider = options.provider || prevProvider;
    const targets = options.targets ?? prevTargets;
    const districtEnabled =
        typeof options.districtEnabled === "boolean"
            ? options.districtEnabled
            : prevDistrictEnabled;
    const saveToFile = options.saveToFile !== false;

    const routingOverrides = options.routing || null;
    const providerConfig = config[provider];
    const prevRoutingDefault =
        providerConfig?.routing?.default ? { ...providerConfig.routing.default } : null;

    try {
        config.rotate.provider = provider;
        config.rotate.targets = targets;
        config.district.enabled = districtEnabled;

        if (routingOverrides && providerConfig?.routing) {
            providerConfig.routing.default = {
                ...(providerConfig.routing.default || {}),
                ...routingOverrides
            };
        }

        const rotate = PROVIDERS[provider] || rotateFastHideProxies;
        const proxies = await rotate(targets);
        const results = await checkProxies(proxies, targets);

        if (districtEnabled) {
            console.log();
            console.log("Đang lấy District từ IP2Location...");
            const districts = await getDistrictsFromIP2Location(results);
            for (let i = 0; i < results.length; i++) {
                results[i].district = districts[i];
            }
        }

        if (saveToFile) {
            await printAndSaveResults(results);
        }

        return {
            provider,
            targets,
            districtEnabled,
            results
        };
    } finally {
        config.rotate.provider = prevProvider;
        config.rotate.targets = prevTargets;
        config.district.enabled = prevDistrictEnabled;
        if (prevRoutingDefault && providerConfig?.routing) {
            providerConfig.routing.default = prevRoutingDefault;
        }
    }
}

module.exports = {
    runPipeline,
    PROVIDERS: Object.keys(PROVIDERS)
};
