# Kiểm thử điều phối đơn hàng và xác minh hồ sơ

Đợt kiểm thử ngày 10/12/2026 gồm xem và điều phối đơn hàng, xác minh hồ sơ Worker và Business, cùng thao tác khóa hoặc mở tài khoản doanh nghiệp. Nhánh `feat/hai-admin-business`, commit gốc `6186aeda7a66da170ee7182e41710efc7e27defb`.

Phần kiểm thử Local Store đối chiếu dữ liệu trong giao diện với phản hồi API và lịch sử đã lưu. Các trường hợp ghi trên nhánh Supabase được kiểm bằng dữ liệu mô phỏng.

[Báo cáo kiểm tra ban đầu](QA_AUDIT_REPORT.md) · [Báo cáo phạm vi dữ liệu](kiem-thu-du-lieu-va-giao-dien.md) · [Kết quả kiểm thử chi tiết](qa-evidence/kiem-thu-don-hang-va-xac-minh-ho-so/results.json)

## Kết quả theo chức năng

| Mã đợt 1 | Chức năng | Nguyên nhân và kết quả trước sửa | Kết quả sau sửa | Mã kiểm thử và trạng thái | Mã nguồn và API |
| --- | --- | --- | --- | --- | --- |
| A02 | Dashboard 3.1 | Doanh thu cộng lại phát sinh đã nằm trong `total_amount`, chỉ số tăng trưởng và cột minh họa cố định, danh sách thiếu tìm kiếm và một số bộ lọc. | Tổng, số đơn theo mọi trạng thái và doanh thu đã thu lấy từ dữ liệu server. Tìm theo mã đầy đủ, mã rút gọn, khách, thợ, công ty hoặc dịch vụ. Màn hình phân biệt dữ liệu rỗng, kết quả tìm rỗng và lỗi tải. | P3-01, P3-11 · **Pass** trong phạm vi KPI, tìm kiếm và lọc. Đồ thị sáu tháng và bản đồ nhiệt trong đặc tả vẫn **Partial**. | [Dashboard](../public/js/portals/admin.js#L74) · [Bootstrap](../backend/routes/systemRoutes.js#L161) · `GET /api/bootstrap?scope=admin` |
| A03, A19 | Drawer 3.5 và lịch sử | Drawer dùng bản chụp dữ liệu bootstrap. Một số service cũ vắng trong catalog Admin, thông tin tác nhân chưa đầy đủ. | Mỗi lần mở đọc đúng ID số hoặc UUID. Hiện Customer, Worker, Business gắn với đơn, dịch vụ, thời gian, tổng tiền, phát sinh và lịch sử trước → sau với tác nhân, vai trò khi có hồ sơ, thời gian và lý do. Lỗi đọc trả thông báo trong drawer. | P3-02, P3-12, P3-M01–02 · **Pass** Local Store và kiểm tra HTTP trên client mô phỏng. | [Drawer](../public/js/portals/admin.js#L1073) · [Chi tiết đơn](../backend/routes/bookingRoutes.js#L230) · `GET /api/bookings/:id` |
| A04 | Điều chỉnh trạng thái | `adminForceStatus()` đổi state và tự tạo history ngay trong trình duyệt. Tải lại mất thay đổi. | Backend kiểm Admin và trạng thái phiên, lấy actor từ xác thực, kiểm state machine, lý do và trạng thái dự kiến. Local Store lưu booking, lịch sử, audit và thông báo hoàn thành trong cùng lần ghi. UI xác nhận lại booking và bản ghi history trước khi báo thành công. | P3-03–07, P3-13, P3-15–16 · **Pass** Local Store. **Blocked** ghi Supabase và hủy hoặc từ chối đơn cần xử lý thanh toán. | [Form và xác nhận](../public/js/portals/admin.js#L1157) · [Route](../backend/routes/bookingRoutes.js#L49) · [Service](../backend/services/bookingService.js#L40) · `PATCH /api/admin/bookings/:id/status` |
| A11, A19 | Duyệt và từ chối KYC Worker | Handler cập nhật ngay rồi đóng modal, backend chuyển trực tiếp status nhận từ client. | Kiểm enum, ID, quyền cập nhật và phản hồi ghi. Modal giữ lý do khi lỗi. Đọc lại đúng hồ sơ và danh sách Worker công khai. Duyệt lại đưa Worker đủ điều kiện trở về danh sách, từ chối bỏ Worker khỏi danh sách. | P3-03, P3-08, P3-13 · **Pass** Local Store. P3-M03–05 kiểm API mô phỏng. Supabase thật **Blocked**. | [Hồ sơ và nút](../public/js/portals/admin.js#L1352) · [Service KYC](../backend/services/adminKycService.js#L54) · `PATCH /api/admin/kyc/:workerId` |
| A10, A19 | Duyệt và từ chối KYC Business | UI báo thành công khi API lỗi. Backend mặc định trạng thái sai thành `verified` và có thể thay đổi `users.is_active`. | Backend từ chối enum sai. KYC thay đúng hồ sơ, phiên Business đọc lại đúng kết quả và Worker trực thuộc được lọc theo hồ sơ Business. Trạng thái tài khoản do luồng khóa quản lý. | P3-03, P3-09, P3-13 · **Pass** Local Store. P3-M04–05 kiểm API mô phỏng. Supabase thật **Blocked**. | [Giao diện 3.3](../public/js/portals/admin.js#L264) · [Service KYC](../backend/services/adminKycService.js#L54) · `PATCH /api/admin/businesses/:id/verify` |
| A10, A18 | Khóa/mở Business và phiên đã cấp | UI đảo active trước xác nhận. Backend đổi KYC thành `banned` hoặc `verified` và có thể bỏ qua lỗi ghi tài khoản. | Backend cập nhật đúng tài khoản Business liên kết, kiểm trạng thái dự kiến và giữ KYC. Phiên đã cấp bị chặn ở bootstrap, danh sách và chi tiết booking, và API ghi Business đã kiểm. Đăng nhập mới khi khóa nhận 403, sau mở nhận 200. | P3-10, P3-13, P3-M06–07 · **Pass** các route đã thử trên môi trường cô lập. Phạm vi thu hồi toàn bộ phiên **Partial**. | [Khóa tài khoản](../backend/services/adminKycService.js#L93) · [Guard tài khoản](../backend/middleware/auth.js#L191) · [Business routes](../backend/routes/businessRoutes.js#L152) · `PATCH /api/admin/businesses/:id/toggle-active` |
| A15 | Audit Log | Điều chỉnh đơn thiếu log server. KYC/khóa chỉ ghi một phần trạng thái hoặc có thể nuốt lỗi ghi Supabase. | Nhật ký server có actor, đối tượng, hành động, trước/sau, thời gian và lý do khi có. Mã lưu và ghi log qua cùng lần commit Local Store. Nếu ghi hồ sơ thành công nhưng ghi audit Supabase lỗi, API trả `500 AUDIT_WRITE_FAILED` với `write_applied:true`. | P3-13, P3-15 · **Pass** Local Store. P3-M05 xác nhận xử lý lỗi mô phỏng. Tính nguyên tử Supabase **Partial**. | [Tạo log](../backend/services/auditService.js#L37) · [Ghi Local Store](../backend/db/localStore.js#L77) · [Đọc audit](../backend/routes/adminRoutes.js#L111) · `GET /api/admin/audit-logs` |

## Quy tắc cập nhật đơn hàng và hồ sơ

- Dashboard và xác nhận KYC dùng Admin bootstrap với Bearer token. Phạm vi này trả đầy đủ dịch vụ để tra tên lịch sử, kể cả dịch vụ đã bị lọc khỏi catalog khách. Chi tiết đơn đọc `{ok, booking, history, admin_actions}`, trong đó `admin_actions` dành cho Admin. Lỗi đọc bảng booking hoặc history trả 500, ID không tồn tại trả 404. [Bootstrap](../backend/routes/systemRoutes.js#L161) · [Client bootstrap](../public/js/core/api.js#L58) · [Booking](../backend/routes/bookingRoutes.js#L230)
- Endpoint điều chỉnh mới nhận `{expected_status, new_status, reason}`. Lý do 1–500 ký tự. State machine dùng validator hiện hành. Cùng trạng thái hoặc bản chụp dữ liệu đã cũ trả 409, bước chuyển không hợp lệ trả 400. `auto_cancelled` dành cho hệ thống hết hạn. Xác nhận đơn cần Worker đã gán và đủ điều kiện về KYC, tài khoản, dịch vụ, khu vực, khung giờ. Bắt đầu và hoàn tất cần Worker đã gán. Hoàn tất tạo thông báo cho Customer. Các trạng thái kết thúc bỏ đơn khỏi tập đang giữ lịch. Điều chỉnh trạng thái bảo toàn số tiền, phát sinh và thông tin thanh toán. API trả booking và `history_entry` đã lưu để đối chiếu lần đọc lại. [State machine](../backend/utils/validators.js#L61) · [Điều chỉnh](../backend/services/bookingService.js#L40) · [Điều kiện Worker](../backend/services/dispatchService.js#L39) · [Booking quy tắc API](BOOKING_API_CONTRACT.md)
- KYC chấp nhận `pending`, `verified`, `rejected`, `banned` theo schema. UI thực hiện hai hành động duyệt và từ chối theo đặc tả 3.3. Dữ liệu gửi lên gồm `verification_status`, `expected_status` và lý do tùy chọn. Khóa/mở nhận `is_active` và `expected_is_active`. API vẫn nhận body rỗng từ các client cũ để đảo trạng thái. Worker thuộc công ty bị từ chối KYC hoặc khóa tài khoản được loại khỏi danh sách công khai và điều kiện nhận đơn. Luồng này giữ tài khoản Worker và các đơn đang thực hiện. [Schema](../database/migrations/20261124000000_gia_dinh_xanh_schema.sql#L50) · [KYC và khóa](../backend/services/adminKycService.js#L54) · [Worker công khai](../backend/db/localStore.js#L96)
- Form lưu chỉ cập nhật hiển thị sau HTTP thành công, `ok:true` và xác nhận server. Nút báo bận và chặn gửi lặp theo tài nguyên trong cùng phiên. Sau khi ghi nhưng đọc lại lỗi, nút thử lại chỉ đọc. Kết quả đến muộn được bỏ qua ở phiên đã đổi. [Xử lý yêu cầu](../public/js/portals/admin.js#L431) · [Dọn phiên](../public/js/portals/auth.js#L7)

## Kiểm thử và hồi quy

Các ca Local Store chạy trên Chrome 158 và gọi API qua máy chủ cục bộ. Bộ dữ liệu thứ hai dùng UUID ngẫu nhiên để kiểm tra cách tìm và cập nhật đúng bản ghi. Các ca Supabase mô phỏng kiểm cả đọc, ghi và phản hồi khi cơ sở dữ liệu báo lỗi. Cần môi trường riêng để nghiệm thu thao tác ghi trên Supabase thật. [Kết quả chi tiết](qa-evidence/kiem-thu-don-hang-va-xac-minh-ho-so/results.json)

| Bộ kiểm thử | Đạt / tổng | Ghi chú |
| --- | ---: | --- |
| Đợt 3 · Local Store ID số | 16/16 | Có kiểm lỗi mạng, HTTP 200 `ok:false`, nhiều lần bấm, ghi lỗi trên đĩa, đổi phiên khi đọc và khi lưu, restart và audit. |
| Đợt 3 · Local Store dữ liệu mẫu UUID | 16/16 | Chạy cùng 16 nhóm với UUID. |
| Đợt 3 · API client Supabase mô phỏng | 7/7 | Kiểm cả 503 chặn ghi booking và 500 báo phần audit bị lỗi. |
| Đợt 2 · chạy lại | 29/29 | 10 ID số, 10 UUID Local Store, 9 mô phỏng Supabase. |
| Lint và kiểm tra cú pháp từng file JS sửa | Đạt | `npm.cmd run lint` và `node --check`. |
| Unit | 25/25 | `npm.cmd run test:unit`. |
| Integration cùng bộ lọc baseline | 4/5 | INT-05. |
| API cùng bộ lọc baseline | 16/21 | Cùng năm lỗi trong bảng dưới. |
| E2E với Chrome | 3/4 | E2E-2. |
| **Tổng hồi quy đối chiếu đợt 2** | **48/55** | Cùng nhóm kiểm thử và cùng bảy lỗi. |
| Integration đầy đủ | 8/12 | `npm.cmd run test:integration`. Kết quả trùng commit gốc chạy lại. |
| API đầy đủ | 24/29 | `npm.cmd test`. Kết quả trùng commit gốc chạy lại. |

| Ca lỗi của baseline | Kết quả trước và sau | Điểm dừng |
| --- | --- | --- |
| Integration INT-05 | `[403,403]` thay vì `[200,409]` | Cả hai yêu cầu nhận đơn broadcast bị từ chối trước bước tranh chấp. [INT-05](../test/integration.test.js#L235) |
| API Tạo booking và history | `409` thay vì `201` | Dữ liệu mẫu direct dùng dịch vụ 1 và dừng ở kiểm tra Worker đủ điều kiện. [Test](../test/api.test.js#L188) |
| API RPC chuyển trạng thái | `400` thay vì `200` | Ca tạo đơn phía trước thất bại nên ca chuyển trạng thái dùng booking fallback. [Test](../test/api.test.js#L210) |
| API Reverse geocoding | `ok:false` thay vì `ok:true` | Môi trường cô lập không nhận kết quả từ dịch vụ reverse geocoding mà test phụ thuộc. [Test](../test/api.test.js#L270) |
| API Broadcast inbox/concurrency | `400` thay vì `201` | Dữ liệu mẫu thiếu `scheduled_time`, dừng trước khi tạo booking. [Test](../test/api.test.js#L330) |
| API Double-booking/schedule exception | `409`, thiếu `conflict:true` | Ca dừng ở kiểm tra điều kiện nhận việc trước nhánh xung đột lịch dự kiến. [Test](../test/api.test.js#L417) |
| E2E-2 | `setWizardWorkerMode is not a function` | Test gọi hàm chưa được xuất trong `GDXApp`, dừng trước yêu cầu tạo booking. [Test](../test/e2e.test.js#L105) |

Ba ca bổ sung thất bại khi mở rộng Integration đầy đủ cũng tái hiện trên commit gốc. INT-03 và INT-06 nhận 403 ở bước nhận đơn vốn mong đợi 200. INT-10 nhận 409 ở bước tạo đơn direct vốn mong đợi 201. [INT-03](../test/integration.test.js#L179) · [INT-06](../test/integration.test.js#L273) · [INT-10](../test/integration.test.js#L451)

## Các phần cần xử lý tiếp

1. **Booking trên Supabase và hoàn tiền.** Cần thống nhất giao dịch backend ghi cùng booking, history, audit và các tác động bắt buộc. Điều chỉnh trạng thái mới trả 503 trước khi ghi ở nhánh Supabase. Với đơn đã thanh toán hoặc cần đối soát, Local Store trả 409 cho thao tác hủy hoặc từ chối. Cần chốt quy trình và quyền hoàn tiền theo đặc tả 3.6. [Service](../backend/services/bookingService.js#L40) · [Đặc tả Admin](TAI_LIEU_DAC_TA_GIAO_DIEN_34_MAN_HINH.md#36-xử-lý-hoàn-tiền--điều-chỉnh-thanh-toán-modal) · [Issue #13](https://github.com/24520460/giadinhxanh/issues/13) · [Issue #14](https://github.com/24520460/giadinhxanh/issues/14)
2. **Kiểm toán và nghiệm thu Supabase thật.** Ghi KYC/khóa và insert audit là hai thao tác Supabase. Khi thao tác thứ hai lỗi, bản ghi có thể đã đổi. Nhóm database cần chốt transaction và đối chiếu kiểu ID, RLS và bảng audit với môi trường staging. Ca Supabase thật vẫn **Blocked**. [Lưu KYC và audit](../backend/services/adminKycService.js#L21) · [Issue #13](https://github.com/24520460/giadinhxanh/issues/13)
3. **Vòng đời phiên khi khóa Business.** Guard hiện hành kiểm `is_active` mỗi yêu cầu ở Business routes đã xác thực và đọc booking, đồng thời bootstrap đã kiểm tài khoản. JWT đã cấp vẫn tồn tại và có thể hợp lệ lại sau mở khóa. Các route onboarding cũ và luồng ngoài nhóm nói trên cần rà tiếp theo chính sách thu hồi token chung. Hồ sơ cũ có KYC `banned` do cách khóa trước đây vẫn cần Admin xem xét KYC riêng sau khi mở tài khoản. [Auth](../backend/middleware/auth.js#L191) · [Onboarding](../backend/routes/businessRoutes.js#L48) · [Issue #9](https://github.com/24520460/giadinhxanh/issues/9) · [Issue #12](https://github.com/24520460/giadinhxanh/issues/12)

## Tệp thay đổi và an toàn dữ liệu

- Giao diện và phiên. [admin.js](../public/js/portals/admin.js) · [app.js](../public/js/app.js) · [api.js](../public/js/core/api.js) · [state.js](../public/js/core/state.js) · [auth.js](../public/js/portals/auth.js)
- Route và middleware. [adminRoutes.js](../backend/routes/adminRoutes.js) · [bookingRoutes.js](../backend/routes/bookingRoutes.js) · [businessRoutes.js](../backend/routes/businessRoutes.js) · [systemRoutes.js](../backend/routes/systemRoutes.js) · [auth.js](../backend/middleware/auth.js)
- Service và Local Store. [adminKycService.js](../backend/services/adminKycService.js) mới · [bookingService.js](../backend/services/bookingService.js) · [dispatchService.js](../backend/services/dispatchService.js) · [auditService.js](../backend/services/auditService.js) · [localStore.js](../backend/db/localStore.js)
- Báo cáo và kết quả được lưu riêng. `git diff --check`, `git diff --stat` và `git status` đã chạy. SHA-256 của Local Store chính trước và sau đều là `BC48E14F2127A00B3682F0ED7101B641E96BDA2FF936A88CC5700411208E468F`. Các lần ghi dùng dữ liệu mẫu cô lập. Schema, commit và trạng thái triển khai giữ nguyên. [Bằng chứng đợt 3](qa-evidence/kiem-thu-don-hang-va-xac-minh-ho-so/results.json)
