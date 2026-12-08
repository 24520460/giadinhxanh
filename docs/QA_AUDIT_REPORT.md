# Báo cáo tái kiểm thử QA — checkout hiện tại

Ngày chạy: **09/12/2026 (UTC+07:00)**. Các lệnh chạy tuần tự trong bản sao tạm cô lập tại `%TEMP%\giadinhxanh-qa-4063c137c4c44ba6b4a7ffa14a62ae0e`; bản sao không chứa `.env`, `.env.local` hoặc Local Store của workspace. E2E được chạy lại ngoài sandbox sau khi Edge bị timeout khi khởi tạo trong sandbox. Không reset database dùng chung hoặc production.

## Commit và môi trường

- `HEAD`: `51d6f6e61e51730371ec257073f13e75d34ad528`; working tree gốc sạch khi bắt đầu. Đây là kết quả trên checkout này.
- Windows; Node.js `v24.21.0`; npm `12.2.3`; Microsoft Edge `158.0.4370.61`; `puppeteer-core` `24.43.1`.
- E2E/browser server dùng Local Store mới trong bản sao QA, không tải `.env*`. Workspace DB không bị thay đổi: SHA-256 trước/sau `B60198A25FBAE501ECECA3F38CA048083383B17E02FC0AA34872F1985AA669AE`.

## Kết quả chạy thực tế

| Suite | Lệnh | Tổng | Pass | Fail | Cancelled / Skip | Exit | Kết quả |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Lint | `npm run lint` | — | — | — | — | 0 | Pass theo script lint hiện tại. |
| Unit | `npm run test:unit` | 12 | 12 | 0 | 0 / 0 | 0 | Pass. |
| API | `npm test` | 28 | 27 | 1 | 0 / 0 | 1 | Reverse geocoding nhận `ok: false`, kỳ vọng `true`. |
| Integration | `npm run test:integration` | 10 | 10 | 0 | 0 / 0 | 0 | Pass; concurrency là `[200, 409]`, gồm broadcast/direct và ownership. |
| E2E | `npm run test:e2e` | 4 | 0 | 4 | 0 / 0 | 1 | Fail; Edge khởi động được ngoài sandbox, nhưng `window.GDXApp` undefined ở E2E-1/2/3; E2E-4 timeout khi chờ drawer. |
| **Bốn suite** | Chạy tuần tự; không dùng `test:all` | **54** | **49** | **5** | **0 / 0** | — | **90,74% pass; chưa đạt nghiệm thu E2E booking.** |

Lượt E2E trong sandbox trước đó timeout ở hook khởi tạo browser và huỷ cả bốn test; không tính lượt đó vào bảng. Lượt chạy ngoài sandbox hoàn tất đủ bốn test nhưng cả bốn thất bại: ba ca do `window.GDXApp` không được khởi tạo, ca drawer hết 30 giây. Checkout có marker xung đột merge trong `public/index.html` và nhiều file `public/js`, phù hợp với lỗi khởi tạo UI. Vì vậy E2E **chưa xác nhận** được tạo đơn, nhận, bắt đầu và hoàn thành trên giao diện.

## Ownership và concurrency

Các kiểm tra đã có trong `test/integration.test.js` và chạy pass trong lượt này:

- `INT-03`: ID customer/provider giả trong body không thay đổi actor/owner lấy từ token.
- `INT-04`: customer khác không đọc được booking.
- `INT-05`: hai provider accept đồng thời cùng booking broadcast cho kết quả `[200, 409]`.
- `INT-06`: provider khác không thể bắt đầu booking; các chuyển trạng thái sai bị từ chối.
- `INT-10`: direct dispatch chỉ provider được chỉ định nhận được; giả mạo actor ID không đổi owner; booking không tồn tại trả `404`; provider đúng nhận/bắt đầu/hoàn thành.

**Kết luận:** coverage API/integration về broadcast, direct dispatch, ownership, concurrency và lỗi đã pass. Tổng tác vụ chưa hoàn thành vì API còn một lỗi môi trường/phụ thuộc reverse geocoding và E2E không chạy được luồng UI. Không ghi nhận pass cho E2E booking.
---

# Báo cáo kiểm thử QA — nhánh `main`

[Issue #15][issue-15] · Kiểm thử ngày **07/12/2026**, từ khoảng **22:08 đến 22:10 (UTC+07:00)** theo thời điểm ghi log. Chẩn đoán bổ sung kết thúc lúc khoảng **22:12**.

**Kết quả trên Local Store: 49/52 ca đạt (94,23%), 3 ca thất bại.**

## 1. Commit và môi trường

- Commit kiểm thử: [`32fd8a51a063e131e4150e11edc69c8d7d0b53f1`][audit-commit]. Khi kiểm thử, `HEAD` của `docs/hai-qa-audit-report` trùng với `origin/main` và `main` trên GitHub.
- Hai commit triển khai `219342c` của [Issue #7][issue-7] và `1fcc8ae` của [Issue #11][issue-11] chưa nằm trong lịch sử của commit kiểm thử. Bản chạy dùng cây mã nguồn từ `git archive` ở đúng SHA trên.
- Windows 11 Pro 22H2, build `22621.4317`. Node.js `v24.21.0`, npm `11.19.0`.
- Trình duyệt dùng cho E2E là **Microsoft Edge `158.0.4370.61`** chạy headless với `puppeteer-core` `24.43.1` từ [lockfile của figma-exporter][browser-lock]. Chrome `158.0.8127.108` có cài trên máy. [Mã chọn trình duyệt][browser-setup] ưu tiên Edge.
- Backend chạy với dữ liệu mẫu riêng từ `shared/db-mock.js`, ở chế độ `local_sql_store`. Tiến trình QA dùng môi trường riêng, không nạp `.env`, `.env.local`, biến môi trường production hoặc thông tin xác thực Supabase production. Server QA chỉ nghe ở `127.0.0.1:3000`.

## 2. Kết quả kiểm thử hiện tại

| Bộ kiểm thử | Lệnh chạy | Tổng số test | Pass | Fail | Skip / Not Run / Cancelled | Exit code | Trạng thái | Giới hạn môi trường hoặc phạm vi |
| --- | --- | ---: | ---: | ---: | --- | ---: | --- | --- |
| Lint theo cấu hình repo | `npm run lint` | — | — | — | — | 0 | Hoàn tất | `node --check` chỉ kiểm tra đường dẫn đầu tiên, `server.js`, trong lệnh hiện tại. |
| Kiểm tra cú pháp bổ sung | `node --check <file>` cho từng file trong danh sách lint | — | — | — | — | 0 cho từng lệnh | 19/19 file đạt | Chỉ kiểm tra cú pháp của 19 file được liệt kê trong script. |
| API | `npm test` → `node --test test/api.test.js` | 28 | 27 | 1 | 0 / 0 / 0 | 1 | Fail | Reverse geocoding gọi Nominatim qua mạng. |
| Unit | `npm run test:unit` → `node --test test/unit.test.js` | 12 | 12 | 0 | 0 / 0 / 0 | 0 | Pass | Ca hết hạn booking có ghi xuống Local Store cô lập. |
| Integration | `npm run test:integration` → `node --test test/integration.test.js` | 8 | 8 | 0 | 0 / 0 / 0 | 0 | Pass | Kiểm tra REST trên Local Store. `INT-05` ghi nhận hai lượt nhận cùng một đơn trả `[200, 409]`. |
| E2E, lượt chạy đầy đủ | `npm run test:e2e` → `node --test test/e2e.test.js` | 4 | 2 | 2 | 0 / 0 / 0 | 1 | Fail | Edge headless ngoài sandbox của công cụ chạy lệnh, vẫn dùng server QA cô lập. `E2E-1` và `E2E-3` đạt. |
| **Tổng cộng** | **API, Unit, Integration và E2E** | **52** | **49** | **3** | **0 / 0 / 0** | — | **94,23% đạt** | |

- `npm test` chỉ chạy `test/api.test.js`. [`package.json`][package] không khai báo script `test:api`.
- Hai dòng kiểm tra cú pháp nằm ngoài tổng 52 ca. Lượt lint nguyên bản trả exit 0. Kiểm tra bổ sung chạy riêng từng file trong danh sách để xác nhận cả 19 file.
- Lượt E2E đầu tiên dừng ở bước khởi động Edge trong sandbox, exit 1, với **4 ca bị hủy** và **0 ca thực thi**. Bảng dùng kết quả **2/4** của lượt chạy lại đầy đủ. Lượt bị hủy và các lượt chẩn đoán nằm ngoài tổng. Hai lượt API cho cùng kết quả **27/28** và chỉ được tính một lần.
- Log đối chiếu gồm `lint.log`, `syntax-per-file.json`, `test.log`, `test-unit.log`, `test-integration.log`, `default-test-e2e.log`, `test-e2e.log` và `diagnostic-e2e.log`. `http-suites.jsonl` ghi nhận địa chỉ loopback, PID và chế độ Local Store của từng lượt HTTP. Log server lưu các thông báo khi chạy, gồm cảnh báo `fetch failed` của reverse geocoding.

## 3. Ba ca thất bại hiện tại

### API — reverse geocoding

[Ca kiểm thử, dòng 270][api-geo] gửi tọa độ hợp lệ, nhận HTTP `200` với `ok: false` và thất bại ở phép so sánh với `true`. Log server ghi `fetch failed`. Kiểm tra DNS trong sandbox không phân giải được `nominatim.openstreetmap.org`. Ca này cần truy cập Nominatim để kiểm tra kết quả tra cứu thật. Bằng chứng hiện có xác nhận lỗi truy cập dịch vụ trong môi trường chạy. Chất lượng thuật toán reverse geocoding chưa được đánh giá từ kết quả đó. [Mã gọi Nominatim][geo-service]

### E2E-2 — Customer tạo đơn broadcast, Partner nhận việc

[Ca kiểm thử, dòng 105][e2e-2] tạo đơn broadcast thành công với HTTP `201`. Lượt chẩn đoán tìm thấy nút nhận đơn, nhưng sau thao tác bấm không ghi nhận request `POST /api/bookings/:id/accept`. Bước chờ response hết hạn sau **8 giây**. Ca này chưa xác minh được thao tác nhận việc, bắt đầu và hoàn thành ca trên giao diện. Nguyên nhân khiến request không được ghi nhận còn cần xác minh. [Issue #14][issue-14]

### E2E-4 — ngăn thông báo và AI Chat

[Ca kiểm thử, dòng 211][e2e-4] mở `/home` với phiên khách chưa đăng nhập. Nút `#notifBellBtn` có `display: none`, phù hợp với [điều kiện hiển thị trong router][notification-router]. Puppeteer không bấm được nút và test dừng trước bước gửi tin nhắn tới `/api/ai/chat`. Kết quả của luồng AI chat trong ca này chưa được xác minh.

## 4. Audit lịch sử

Báo cáo trước ghi **44/52** trước sửa và **52/52** sau sửa. Đây là số liệu lịch sử, không phải kết quả ngày 07/12/2026. Thư mục `test` ở commit [`3112dab`][historical-commit] chỉ chứa `test/api.test.js`, nên checkout commit này chưa đủ để xác minh toàn bộ số liệu cũ. Báo cáo trước cũng thiếu SHA đầy đủ của bản sau sửa và log đối chiếu.

Nhánh `feat/nguyen-hao-booking-api` đã được merge vào `main` qua [`9d99112151d538660c6069b4b35383eba9cefafd`][booking-merge]. Các kết quả hiện tại dưới đây chỉ xác nhận hành vi trong phạm vi từng ca kiểm thử.

| Mã | Ghi nhận trong audit trước | Bằng chứng trên commit hiện tại |
| --- | --- | --- |
| BUG-01 · Critical | API ghi booking từng chấp nhận request thiếu xác thực. `INT-02` ghi nhận `201` thay vì `401`. | [`INT-02`][int-02] đạt, xác nhận `401` khi thiếu token ở các thao tác tạo, nhận, bắt đầu và hoàn thành được kiểm tra. |
| BUG-02 · Critical | Backend từng tin `customer_id` hoặc `provider_id` từ body. `INT-03` ghi nhận `99999` thay vì `101`. | [`INT-03`][int-03] đạt, xác nhận danh tính từ token trong ca tạo và nhận đơn có ID giả mạo. |
| BUG-03 · High | Thiếu API đọc booking có phân quyền. `INT-04` từng nhận `404` thay vì `401`. Audit cũ cũng ghi nhận dữ liệu booking qua bootstrap công khai. | [`INT-04`][int-04] đạt cho các tình huống đọc booking được kiểm tra. Quyền truy cập bootstrap thuộc [Issue #9][issue-9]. |
| BUG-04 · High | Chuyển trạng thái sai hoặc cập nhật ca của thợ khác từng được chấp nhận. Audit cũ ghi nhận thao tác bắt đầu đơn `pending` trả `200`. | [`INT-06`][int-06] đạt cho các chuyển trạng thái và kiểm tra quyền sở hữu trong suite. |
| BUG-05 · High | Modal vật tư 2.7 gọi `PATCH` trong khi backend chỉ nhận `POST`. `INT-07` từng nhận `404` thay vì `200`, và báo cáo cũ ghi nhận UI có thể báo thành công sai. | [`INT-07`][int-07] và [`E2E-3`][e2e-3] đạt trên Local Store. |
| BUG-06 · High | Luồng Customer → Partner từng hết thời gian chờ đơn ở màn 2.1 khi dùng `.env.local`. Báo cáo cũ ghi nhận bootstrap tải dịch vụ UUID từ Supabase, cách gán `provider_id` và điều kiện phiên Partner. | [`E2E-2`][e2e-2] hiện dừng ở bước chờ response nhận đơn trên Local Store. Kịch bản Supabase trong audit cũ chưa được chạy lại. |
| BUG-07 · Medium | Modal 2.7 từng hết thời gian chờ request `/incidental` khi test dùng booking số `1042` trong kịch bản có dữ liệu UUID. | [`E2E-3`][e2e-3] đạt trên Local Store. Luồng UUID chưa được xác minh. |
| BUG-08 · Low | Import formatter gián tiếp qua `state.js` từng gây `ReferenceError: window is not defined` trong Node.js. | [Ca Unit của formatter][unit-formatters] đạt khi import và chạy các hàm trong Node.js. |

## 5. Các vấn đề còn mở

- [Issue #9][issue-9] — Phạm vi dữ liệu trả từ bootstrap và quyền truy cập dữ liệu Customer.
- [Issue #12][issue-12] — Xác thực, vai trò và quyền sở hữu ở API Provider.
- [Issue #13][issue-13] — Đồng bộ schema, migration và seed để có môi trường Supabase thử nghiệm cho luồng UUID.
- [Issue #14][issue-14] — Kiểm thử tích hợp booking Customer → Provider, bao gồm luồng E2E còn dừng ở bước nhận đơn.

## 6. Quy trình tái lập

1. Ghi SHA-256 của `backend/data/local-db.json` trong workspace chính bằng `Get-FileHash -Algorithm SHA256 -LiteralPath backend/data/local-db.json`. Trích xuất commit đã ghi ở mục 1 bằng `git archive` vào thư mục riêng. Không chép file DB, `.env`, `.env.local` hoặc các biến và khóa Supabase của môi trường production.
2. Trong workspace QA, cài dependency theo lockfile bằng `npm ci` ở thư mục gốc và `npm --prefix tools/figma-exporter ci`. Lượt audit dùng cache npm với `--offline --ignore-scripts --no-audit --no-fund`. Kiểm tra phiên bản trình duyệt mà [suite E2E có thể tìm thấy][browser-setup].
3. Tạo Local Store từ seed của commit trong workspace QA. Có thể gọi `createInitialDatabase()` rồi `saveLocalDb()` từ [`backend/db/localStore.js`][local-store] của bản sao. Sau Unit, tạo lại seed trước khi khởi động suite HTTP kế tiếp. [Ca Unit hết hạn booking][unit-expire] gọi `autoExpirePendingBookings`, và hàm này [gọi `saveLocalDb` khi có booking hết hạn][persist-expire].
4. Trước mỗi suite HTTP, kiểm tra cổng 3000 bằng `netstat -ano -p tcp`. Nếu cổng có listener của tiến trình khác, dừng bước chuẩn bị suite. Từ workspace QA, dùng handler của `server.js` với listener chỉ nghe trên `127.0.0.1:3000`. Đối chiếu PID của listener với PID server QA. Gọi `GET http://127.0.0.1:3000/api/status` và xác minh `mode: "local_sql_store"`, `isProduction: false` cùng các cờ `hasSupabaseUrl`, `hasAnonKey`, `hasServiceRoleKey` và `supabaseReachable` đều là `false`.
5. Chạy lint và từng suite tuần tự theo bảng, ghi stdout, stderr, mã thoát và số Pass/Fail/Skip/Cancelled. API, Integration và E2E có thể tái sử dụng server trên cổng 3000 và gọi `POST /api/supabase/reset-local`. Vì các suite dùng chung cổng và có thể reset cùng dữ liệu khi chạy đồng thời, `npm run test:all` có trạng thái **Not Run** trong lượt audit. Dừng đúng PID server QA khi xong mỗi suite HTTP và xác minh cổng đã trống.
6. Sau toàn bộ lượt chạy, tính lại SHA-256 của DB chính bằng cùng lệnh ở bước 1. Hai lần đo trong audit cho cùng giá trị:

   ```text
   BC48E14F2127A00B3682F0ED7101B641E96BDA2FF936A88CC5700411208E468F
   ```

## 7. Kết luận

Local Store đạt **49/52 ca (94,23%)** trong phạm vi các suite hiện có. Ba ca thất bại là reverse geocoding, E2E-2 tại bước nhận đơn và E2E-4 tại bước mở thông báo. Integration xác nhận các hành vi đã kiểm tra qua API, gồm kiểm soát quyền sở hữu và nhận đơn đồng thời. [E2E-1][e2e-1] xác nhận các màn hình được liệt kê trong ca chạy không phát sinh `pageerror` hay phản hồi HTTP lỗi theo bộ lọc của test. E2E-3 xác nhận request lưu chi phí vật tư trả HTTP `200` trên dữ liệu local.

Supabase thật và luồng UUID chưa được nghiệm thu. Các ca API có `?mode=production` chỉ kiểm tra hành vi của server cô lập khi nhận cờ này. Kết quả giới hạn ở commit và môi trường đã ghi ở mục 1.

[audit-commit]: https://github.com/24520460/giadinhxanh/commit/32fd8a51a063e131e4150e11edc69c8d7d0b53f1
[historical-commit]: https://github.com/24520460/giadinhxanh/tree/3112dabdeb8c1fa5a0a0752a4f483d8b31c82d38/test
[booking-merge]: https://github.com/24520460/giadinhxanh/commit/9d99112151d538660c6069b4b35383eba9cefafd
[issue-7]: https://github.com/24520460/giadinhxanh/issues/7
[issue-9]: https://github.com/24520460/giadinhxanh/issues/9
[issue-11]: https://github.com/24520460/giadinhxanh/issues/11
[issue-12]: https://github.com/24520460/giadinhxanh/issues/12
[issue-13]: https://github.com/24520460/giadinhxanh/issues/13
[issue-14]: https://github.com/24520460/giadinhxanh/issues/14
[issue-15]: https://github.com/24520460/giadinhxanh/issues/15
[package]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/package.json#L6-L13
[browser-lock]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/tools/figma-exporter/package-lock.json#L2350-L2352
[browser-setup]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/e2e.test.js#L12-L20
[api-geo]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/api.test.js#L270
[geo-service]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/backend/services/geoService.js#L3-L19
[e2e-1]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/e2e.test.js#L74
[e2e-2]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/e2e.test.js#L105
[e2e-3]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/e2e.test.js#L170
[e2e-4]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/e2e.test.js#L211
[notification-router]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/public/js/core/router.js#L184-L186
[int-02]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/integration.test.js#L155
[int-03]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/integration.test.js#L178
[int-04]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/integration.test.js#L216
[int-06]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/integration.test.js#L272
[int-07]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/integration.test.js#L355
[unit-formatters]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/unit.test.js#L211
[unit-expire]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/test/unit.test.js#L159
[local-store]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/backend/db/localStore.js#L4-L17
[persist-expire]: https://github.com/24520460/giadinhxanh/blob/32fd8a51a063e131e4150e11edc69c8d7d0b53f1/backend/services/bookingService.js#L314-L316

