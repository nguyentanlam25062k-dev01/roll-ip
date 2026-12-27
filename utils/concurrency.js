function createLimiter(maxConcurrent = 5) {
    const limit = Math.max(1, Number(maxConcurrent) || 1);
    let active = 0;
    const queue = [];

    const next = () => {
        if (active >= limit || queue.length === 0) return;
        active++;
        const { fn, resolve, reject } = queue.shift();
        Promise.resolve()
            .then(fn)
            .then(resolve, reject)
            .finally(() => {
                active--;
                next();
            });
    };

    return function runLimited(fn) {
        return new Promise((resolve, reject) => {
            queue.push({ fn, resolve, reject });
            next();
        });
    };
}

module.exports = {
    createLimiter
};
