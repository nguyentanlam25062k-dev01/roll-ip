const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "..", ".env") });

module.exports = {
    ip2location: {
        apiKey: process.env.IP2LOCATION_API_KEY
    },
    fasthide: {
        apiUrl: "http://api.fasthideproxy.com/socks5",
        loginUrl: "https://fasthideproxy.com/Account/Login?ReturnUrl=%2Fmember-dashboard",
        dashboardUrl: "https://fasthideproxy.com/member-dashboard",
        email: process.env.FASTHIDE_EMAIL,
        password: process.env.FASTHIDE_PASSWORD,
        deviceIp: process.env.FASTHIDE_DEVICE_IP || "",
        // Để trống [] để tự động lấy danh sách token từ dashboard (cache 15 phút)
        tokens: []
    },

    fproxy: {
        apiBaseUrl: "https://fproxy.me/api",
        email: process.env.FPROXY_EMAIL || process.env.FPROXY_USERNAME || process.env.FASTHIDE_EMAIL,
        password: process.env.FPROXY_PASSWORD || process.env.FASTHIDE_PASSWORD,

        // Mã domain dùng bởi API update-settings của FProxy.
        ispDomain: {
            "ALL ISP": "0",
            "VNPT": "1",
            "VIETTEL": "2",
            "FPT": "3",
            "4G": "4"
        },

        routing: {
            // Mỗi phần tử cấu hình một row theo STT.
            // ISP có thể chọn:
            // ALL ISP | VNPT | VIETTEL | FPT | 4G
            //
            // Khu vực có thể chọn:
            // 0. Ngẫu nhiên       1. Hưng Yên        2. Hải Phòng
            // 3. Vĩnh Phúc         4. Hòa Bình        5. Hà Nội
            // 6. Khánh Hòa         7. Thanh Hóa       8. Ninh Bình
            // 9. Thái Bình         10. Sơn La         11. Bắc Giang
            // 12. Quảng Ninh       13. TT Huế         14. Lào Cai
            // 15. Tuyên Quang      16. Bắc Ninh       17. Bình Dương
            // 18. Hồ Chí Minh      19. Hà Nam         20. Lạng Sơn
            // 21. Nghệ An          22. Đà Nẵng        23. Hải Dương
            // 24. Phú Thọ          25. Thái Nguyên    26. Yên Bái
            // 27. Quảng Nam        28. Dak Lak        29. Phú Yên
            // 30. Lâm Đồng         31. Gia Lai        32. Quảng Ngãi
            // 33. Kon Tum          34. Quy Nhơn       35. Dak Nông
            // 36. Bình Thuận       37. Ninh Thuận      38. Lai Châu
            // 39. Điện Biên        40. Cần Thơ        41. Đồng Nai
            // 42. Cà Mau           43. Quảng Bình      44. Tây Ninh
            // 45. An Giang         46. Vĩnh Long
            //
            // region chỉ nhập số từ 0 đến 46.
            // Ví dụ cấu hình:
            // { target: 1, isp: "VIETTEL", region: 5 }
            // { target: 3, isp: "VNPT", region: 18 }
            //
            // Setting chung áp dụng cho tất cả target:
            // default: { isp: "VIETTEL", region: 5 },
            // Target riêng sẽ override setting chung:
            // { target: 3, isp: "VNPT" }
            default: {
                // isp: "FPT",
                // isp: "VIETTEL",
                // isp: "VNPT",
                isp: "VIETTEL",
                region: 0 // có khu vực lấy được, khu vực không lấy được, nói chung là lỏ :)))
            },
            rows: []
        }
    },

    ctproxy: {
        apiBaseUrl: "https://catruc.site/api",

        email: process.env.CTPROXY_EMAIL || process.env.FASTHIDE_EMAIL,
        password: process.env.CTPROXY_PASSWORD || process.env.FASTHIDE_PASSWORD,

        // IP được phép dùng proxy (tuỳ chọn), áp dụng cho tất cả target
        ipAllow: process.env.CTPROXY_IP_ALLOW || "",

        routing: {
            default: {
                region: 0,
                isp: "VNPT",
            },

            rows: [
            ]
        }
    },

    kiotproxy: {
        apiBaseUrl: "https://api.kiotproxy.com/api",

        username: process.env.KIOTPROXY_USERNAME,
        password: process.env.KIOTPROXY_PASSWORD,

        routing: {
            // region = location/region của getnew (tuỳ chọn parameter)
            // Ví dụ: { target: 1, region: "trung" }
            default: { region: "" },
            rows: []
        }
    },

    nestproxy: {
        apiBaseUrl: "https://nestproxy.com/api",

        email: process.env.NESTPROXY_EMAIL || process.env.NESTPROXY_USERNAME || process.env.FASTHIDE_EMAIL,
        password: process.env.NESTPROXY_PASSWORD || process.env.FASTHIDE_PASSWORD,
        apiKey: process.env.NESTPROXY_API_KEY || "",

        routing: {
            // provinceId: ID tỉnh thành từ /api/client/provinces (0 hoặc bỏ trống = ngẫu nhiên)
            // Ví dụ: { target: 1, provinceId: 50 } (50: TP. Hồ Chí Minh, 1: Hà Nội, 32: Đà Nẵng)
            default: { provinceId: 0 },
            rows: []
        }
    },

    browser: {
        headless: false
    },

    rotate: {
        // Nhà cung cấp proxy, có thể là "fproxy", "ctproxy", "kiotproxy", "nestproxy" hoặc "fasthideproxy"
        provider: "nestproxy",

        // [1, 3, 5] = chỉ roll proxy STT 1, 3, 5
        // 2
        // targets: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20],
        targets: [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20],
        // targets: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],

        // Khoảng nghỉ giữa mỗi lần gọi xoay (dùng cho fproxy, ctproxy, kiotproxy)
        clickDelay: 600
    },

    proxy: {
        // Thời gian tối đa lấy Public IP
        timeout: 15000,

        // Số lần thử lấy Public IP cho mỗi proxy
        retry: 2,

        // Thời gian chờ giữa các lần thử lại
        retryDelay: 1000
    },

    location: {
        // Timeout mỗi request CheckIP / IP2Location
        timeout: 10000,

        // Retry tối đa 3 lần
        retry: 3,

        // Chờ 2 giây giữa các lần retry
        retryDelay: 2000
    },

    district: {
        enabled: false
    },

    autoRoll: {
        // Chu kỳ giữa các lần tự động roll (giây)
        intervalSeconds: 120,

        // Thời lượng tự động roll tính bằng giờ (0 = chạy liên tục đến khi bấm Dừng / Ctrl+C)
        durationHours: 0
    }
};