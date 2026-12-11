# Kiểm thử các chức năng quản trị hệ thống

Ngày 11/12/2026, các chức năng quản trị được kiểm theo từng nhóm: danh mục và dịch vụ, người dùng, đánh giá, phiếu hỗ trợ, nhật ký và thống kê. Nhánh `feat/hai-admin-business`, commit gốc `6186aeda7a66da170ee7182e41710efc7e27defb`.

Các ca làm thay đổi dữ liệu chạy trên một bản sao riêng với tài khoản kiểm thử.

[Báo cáo kiểm tra ban đầu và Issue #15](QA_AUDIT_REPORT.md) · [Báo cáo phạm vi dữ liệu](kiem-thu-du-lieu-va-giao-dien.md) · [Báo cáo đơn hàng và KYC](kiem-thu-don-hang-va-xac-minh-ho-so.md) · [Kết quả kiểm thử chi tiết](qa-evidence/kiem-thu-quan-tri-he-thong/results.json)

## Kết quả theo hạng mục

| Mã đợt 1 | Chức năng | Nguyên nhân và kết quả trước sửa | Kết quả sau sửa | Mã nguồn và API | Bằng chứng và trạng thái |
| --- | --- | --- | --- | --- | --- |
| A06, A19 | Danh mục 3.2 và 3.6 | Form sinh ID trong browser. API tạo thiếu quan hệ danh mục cha. Cây ép so sánh theo kiểu ID. Sửa hoặc bật/tắt chưa có điểm vào. | Tạo, sửa tên/mô tả, bật/tắt, hiển thị cây và kiểm tra trùng tên, cha tồn tại, vòng lặp. Local Store tạo UUID ở backend. Supabase để database cấp ID. Sau khi lưu, UI đọc lại dữ liệu Admin. | [Cây danh mục](../public/js/portals/admin.js#L119) · [Form](../public/js/portals/admin.js#L1240) · [Xử lý ghi](../backend/services/adminCatalogService.js#L51) · `POST /api/admin/categories`, `PATCH /api/admin/categories/:id` | P4-01–02, P4-14–15 · **Pass** Local Store. P4-M01 kiểm 503 khi đổi cha trên Supabase mô phỏng. Đổi cha Supabase **Blocked** chờ giao dịch kiểm tra cây. Xóa danh mục **Not Implemented** vì thiếu quy tắc API xóa và xử lý tham chiếu. |
| A07, A19 | Tạo, chỉnh sửa và biểu giá dịch vụ 3.2 và 3.7 | Thay đổi chỉ tồn tại trong browser. POST cũ đổi giá 0 thành giá mặc định và ép danh mục sang số. | Tạo, sửa tên, mô tả, danh mục, giá, cách tính và thời lượng. Giá 0 hợp lệ. Backend từ chối giá âm, dữ liệu rỗng, giá không hữu hạn, thời lượng sai và danh mục thiếu. Catalog có tìm kiếm và lọc danh mục. | [Catalog](../public/js/portals/admin.js#L190) · [Form](../public/js/portals/admin.js#L1287) · [Xử lý ghi](../backend/services/adminCatalogService.js#L96) · `POST /api/admin/services`, `PATCH /api/admin/services/:id` | P4-03–04, P4-13, P4-15 · **Pass** Local Store, P4-M02 kiểm nhánh Supabase mô phỏng. |
| A08, A19 | Ẩn, hiện và xóa dịch vụ | Toggle Supabase bỏ qua lỗi cập nhật. Xóa có thể dọn liên kết. UI chưa phân biệt nút dành cho gói Business. | Giữ quyền ẩn/hiện đã có của Admin. Sửa nội dung và xóa giới hạn cho dịch vụ hệ thống. Xóa Local Store bị chặn nếu còn booking, phân công Worker hoặc liên kết khác. | [Điều khiển catalog](../public/js/portals/admin.js#L218) · [Quy tắc xóa](../backend/services/adminCatalogService.js#L136) · `PATCH /api/admin/services/:id/toggle`, `DELETE /api/admin/services/:id` | P4-04–05 · **Pass** Local Store. Xóa Supabase **Blocked** chờ giao dịch kiểm tra liên kết và xóa cùng lúc. P4-M02 xác nhận 503 và chặn trước khi ghi. |
| A12, A18 | Tài khoản Admin 3.4 | Toggle đổi dữ liệu local rồi báo thành công. Danh sách thiếu tìm kiếm/lọc role và thao tác có thể khóa phiên Admin đang dùng. | Tìm theo mã, tên, email hoặc số điện thoại. Lọc role và hiển thị trạng thái. Khóa/mở cập nhật đúng tài khoản, kiểm trạng thái dự kiến và ghi nhật ký. Khóa chính Admin đang dùng trả 409. | [Danh sách](../public/js/portals/admin.js#L620) · [Khóa/mở](../backend/services/adminModerationService.js#L5) · `PATCH /api/admin/users/:id/toggle-active` | P4-06, P4-10, P4-15 · **Pass** Local Store. Đăng nhập mới và phiên cũ ở API tin nhắn nhận 403 khi bị khóa, đăng nhập lại nhận 200 sau mở. Tất cả phiên và khóa Admin khác trên Supabase vẫn **Partial**. |
| A13, A15, A19 | Ẩn, khôi phục và gỡ đánh giá | UI thay đổi trước khi có phản hồi. DELETE báo thành công cả khi ghi lỗi, điểm Worker có thể lệch và nút gỡ chưa nối. | Ẩn và gỡ giữ bản ghi, ghi lý do và actor đã xác thực. Khôi phục trở lại `published`. Điểm và số lượt đánh giá Worker chỉ tính đánh giá hiển thị. Bootstrap Customer và Worker loại nhận xét bị ẩn. | [Kiểm duyệt](../public/js/portals/admin.js#L1058) · [Backend và điểm Worker](../backend/services/adminModerationService.js#L49) · `PATCH /api/admin/reviews/:id/moderate`, `DELETE /api/admin/reviews/:id` | P4-07, P4-15 · **Pass** Local Store. P4-M04 kiểm phản hồi một phần khi Supabase đã lưu kiểm duyệt nhưng cập nhật điểm lỗi. Tính nguyên tử Supabase **Partial**. |
| A14, A15, A18, A19 | Phiếu hỗ trợ, ưu tiên và phản hồi | Drawer lấy bản chụp dữ liệu, ép ID sang số ở route, một số thao tác bỏ qua kết quả ghi. Tin nhắn từng chấp nhận trường tác nhân từ client nếu thiếu phiên. | Tìm, lọc trạng thái, đọc chi tiết theo đúng ID, lưu trạng thái/ưu tiên và trả nội dung trao đổi. Gửi công khai hoặc ghi chú nội bộ có xác nhận lại. Giữ bản nháp khi API lỗi, hiển thị nội dung như văn bản, tác nhân lấy từ phiên. GET/POST trao đổi chỉ cho người sở hữu đã xác thực hoặc Admin. Ghi chú nội bộ chỉ dành cho Admin. | [Drawer](../public/js/portals/admin.js#L1452) · [Backend](../backend/services/ticketThreadService.js#L92) · `GET/POST /api/tickets/:id/messages`, `PATCH /api/tickets/:id/status` | P4-08–10, P4-15 · **Pass** Local Store. P4-M05–06 kiểm quyền và ghi một phần trong mô phỏng. Hai test cũ kỳ vọng trao đổi ẩn danh thay đổi kết quả, xem mục hồi quy. |
| A15 | Audit Log | Màn nhật ký đọc bản chụp dữ liệu và các route ghi thiếu actor hoặc trạng thái trước/sau. | Thao tác nhạy cảm ghi actor, đối tượng và thay đổi đã lưu. UI có nút đọc lại nhật ký. Local Store ghi cập nhật và audit trong cùng bản chụp dữ liệu với các thao tác dùng helper. | [Nhật ký](../public/js/portals/admin.js#L734) · [Lưu và kiểm tra lỗi](../backend/services/adminPersistence.js#L17) · `GET /api/admin/audit-logs` | P4-15, P4-M03 · **Pass** Local Store. Supabase có thể ghi tài nguyên nhưng lỗi audit, API trả `write_applied:true` cùng lỗi tương ứng. |
| A16 | Monitoring, Crashlytics, Analytics | Màn Admin bỏ qua lỗi tải và thay bằng số fallback. Dữ liệu mẫu có nhãn production trong seed. Mục chuyển đổi dùng tỷ lệ cố định khi thiếu dữ liệu. | Phân biệt đang tải, rỗng, lỗi và nguồn Local Store/Supabase. Lỗi mẫu, demo và mô phỏng tách khỏi KPI thu thập. Chỉ Admin mới có thể mô phỏng lỗi ở môi trường thử. Phễu dựa trên giao của các phiên trong tập sự kiện đang đọc. Đánh dấu đã xử lý và mở lại đều đọc xác nhận. | [Giao diện](../public/js/portals/admin.js#L752) · [API Monitoring](../backend/routes/monitoringRoutes.js#L248) · `GET /api/admin/monitoring/errors`, `PATCH /api/admin/monitoring/errors/:id/resolve`, `GET /api/admin/analytics/summary` | P4-11–12 · **Pass** Local Store. P4-M07 mô phỏng đọc Supabase, chặn mô phỏng trên production và lỗi bảng. Tích hợp Sentry/GA4 thật và crash-free rate **Partial**. |

## Thay đổi trong giao diện và API

- Danh mục dùng `category_name`, `parent_id`, `description` và `status`. Tên được chuẩn hóa thành slug chống trùng. Form sửa gửi đầy đủ nội dung. Tạo qua POST trả 201 và bản ghi. PATCH trả 200 và bản ghi sau khi gửi. API bootstrap Admin giữ cả danh mục đã ẩn để sửa và đọc lại. [Catalog service](../backend/services/adminCatalogService.js#L51) · [Bootstrap](../backend/routes/systemRoutes.js#L161)
- Dịch vụ kiểm `category_id`, `title`, `description`, `price`, `pricing_type` và `estimated_duration`. Giá hỗ trợ 0. Dùng cả `duration_minutes` và `estimated_duration` theo schema hiện hành. Bật/tắt nhận giá trị boolean dự kiến và đích, vẫn hỗ trợ toggle cũ. Dịch vụ Business vẫn thuộc luồng quản lý nội dung của Business, còn Admin giữ quyền ẩn/hiện sẵn có. [Route Admin](../backend/routes/adminRoutes.js#L15) · [Schema dịch vụ](../database/migrations/20261124000000_gia_dinh_xanh_schema.sql#L92)
- Khóa người dùng dùng cùng kiểu xác nhận `is_active` và `expected_is_active`. Guard đọc trạng thái tài khoản hiện tại cho API Admin và trao đổi phiếu. Phạm vi kiểm thử phiên cũ ở đợt 4 gồm API tin nhắn của người sở hữu, cộng phạm vi Business đã kiểm ở đợt 3. Chính sách thu hồi toàn bộ JWT và các API cũ ngoài phạm vi còn cần phối hợp. [Middleware](../backend/middleware/auth.js#L191) · [Báo cáo đơn hàng và KYC](kiem-thu-don-hang-va-xac-minh-ho-so.md)
- Kiểm duyệt nhận `status`, `expected_status` và `moderation_reason`. DELETE là gỡ mềm. Khi Supabase đã ghi kiểm duyệt nhưng ghi audit hoặc cập nhật điểm lỗi, phản hồi lỗi nêu rõ phần thay đổi đã áp dụng. UI giữ lỗi và chỉ đọc lại khi người dùng chọn xác nhận lại. [Kiểm duyệt](../backend/services/adminModerationService.js#L49) · [Helper UI](../public/js/portals/admin.js#L421)
- Chi tiết tin nhắn trả thêm `ticket` để đối chiếu ID và tải trạng thái cùng nội dung. POST nhận `content` và `visibility`, ghi danh tính từ phiên. Phản hồi công khai có thông báo cho người gửi phiếu, ghi chú nội bộ không gửi thông báo. PATCH nhận trạng thái và mức độ ưu tiên cùng điều kiện dự kiến. Local Store lưu tin nhắn, thời gian cập nhật phiếu và thông báo trong cùng lần ghi. Supabase có các bước ghi phụ tách rời nên lỗi hậu xử lý trả `write_applied:true`. [Thread service](../backend/services/ticketThreadService.js#L25)
- Crashlytics và Analytics trả `source`. Lớp lưu SQL trên Supabase có thể chỉ trả một tập gần đây gồm tối đa 100 lỗi hoặc 500 sự kiện. KPI lỗi đếm bản ghi thu thập, không suy tỷ lệ crash-free từ số lần lỗi. Phễu đếm phiên có đủ các bước tới mỗi mốc trong tập mẫu. Bản ghi runtime tạm thời được đánh dấu ở phản hồi ghi. [Monitoring routes](../backend/routes/monitoringRoutes.js#L17)

## Kiểm thử và hồi quy

Các ca Local Store chạy trên Chrome 158, Node 24 và npm 11 với hai dạng ID là số và UUID. Để kiểm tra giao diện khi lưu lỗi, bộ kiểm thử tạo phản hồi 500, 503, 200 kèm `ok:false`, mất kết nối và phản hồi chậm. Các ca Supabase mô phỏng dùng cùng đường dẫn API với client cơ sở dữ liệu trong bộ nhớ. [Kết quả và mã SHA](qa-evidence/kiem-thu-quan-tri-he-thong/results.json)

| Bộ kiểm thử | Đạt / tổng | Ghi chú |
| --- | ---: | --- |
| Đợt 4 Local Store ID số | 16/16 | ID số có sẵn, tạo khóa định danh ở backend, kiểm bằng UI và HTTP. |
| Đợt 4 Local Store dữ liệu mẫu UUID | 16/16 | Cùng 16 nhóm sau khi chuyển ID dữ liệu mẫu sang UUID. |
| Đợt 4 Supabase mô phỏng | 7/7 | Ghi lỗi, ghi một phần, bảo vệ liên kết, kiểm phạm vi dữ liệu và môi trường. |
| Đợt 2 · chạy lại | 29/29 | 20 nhóm Local Store, 9 nhóm mô phỏng. |
| Đợt 3 · chạy lại | 39/39 | 32 nhóm Local Store, 7 nhóm mô phỏng. |
| `npm.cmd run lint` và `node --check` từng file đã đổi | Đạt | Chạy lệnh nguyên bản và kiểm từng file JS. |
| `npm.cmd run test:unit` | 25/25 | Khớp baseline. |
| Integration cùng bộ lọc baseline | 4/5 | INT-05. |
| API cùng bộ lọc baseline | 16/21 | Năm ca cũ. |
| `npm.cmd run test:e2e` với Chrome tương thích | 3/4 | E2E-2. |
| **Tổng so sánh baseline** | **48/55** | Khớp bảy ca thất bại từ đợt 3. |
| `npm.cmd run test:integration` đầy đủ | 7/12 | Đợt 3 đạt 8/12. INT-11 là ca chênh mới. |
| `npm.cmd test` đầy đủ | 23/29 | Đợt 3 đạt 24/29. Support Ticket Messages là ca chênh mới. |

| Ca lỗi trong baseline | Điểm dừng trên đợt 4 |
| --- | --- |
| Integration INT-05 · Nhận đơn broadcast đồng thời | Cả hai yêu cầu nhận việc trả 403. Test kỳ vọng `[200,409]`. [INT-05](../test/integration.test.js#L235) |
| API tạo booking và history | 409 thay vì 201. Dịch vụ direct trong dữ liệu mẫu dừng ở kiểm tra Worker đủ điều kiện. [Test](../test/api.test.js#L188) |
| API RPC chuyển trạng thái | 400 thay vì 200. Ca trước không tạo được đơn và test dùng booking fallback. [Test](../test/api.test.js#L210) |
| API Reverse geocoding | `ok:false`. Lần chạy cô lập không nhận được kết quả geocoding upstream theo kỳ vọng. [Test](../test/api.test.js#L270) |
| API Broadcast inbox/concurrency | 400 thay vì 201. Dữ liệu gửi lên thiếu `scheduled_time`. [Test](../test/api.test.js#L330) |
| API Double-booking/schedule exception | 409 nhưng thiếu `conflict:true`. Ca dừng ở kiểm tra điều kiện nhận việc trước bước xung đột lịch. [Test](../test/api.test.js#L417) |
| E2E-2 · Booking Wizard → Worker | `GDXApp.setWizardWorkerMode is not a function`. Dừng trước yêu cầu tạo đơn. [Test](../test/e2e.test.js#L105) |

Integration đầy đủ cũng lặp lại ba lỗi ngoài bộ lọc từ đợt 3. INT-03 và INT-06 nhận 403 ở bước nhận đơn kỳ vọng 200. INT-10 nhận 409 khi tạo đơn direct kỳ vọng 201. [INT-03](../test/integration.test.js#L179) · [INT-06](../test/integration.test.js#L273) · [INT-10](../test/integration.test.js#L451)

Hai ca chênh mới nằm ở kỳ vọng về quyền truy cập phiếu. INT-11 kỳ vọng GET tin nhắn ẩn danh trả 200. API Support Ticket Messages kỳ vọng gửi tin qua POST ẩn danh trả 201. Hai yêu cầu nhận 401 theo quy tắc API yêu cầu phiên và chủ phiếu. Các test gốc được giữ để nhóm đối chiếu. Các ca P4-09 và P4-10 kiểm phép đọc/gửi trong phiên hợp lệ và việc chặn ghi chú nội bộ. [INT-11](../test/integration.test.js#L545) · [API thread](../test/api.test.js#L475) · [Issue #9](https://github.com/24520460/giadinhxanh/issues/9)

## Các chức năng Admin cần hoàn thiện

| Mã | Phạm vi còn lại | Trạng thái |
| --- | --- | --- |
| A01–A04 | Đọc lại kiểm thử đăng nhập, Dashboard, drawer và điều phối của đợt 3. Đồ thị sáu tháng, bản đồ nhiệt và ghi trạng thái booking qua Supabase cần xử lý theo bàn giao trước. | **Partial / Blocked** theo từng ca đợt 3. |
| A05 | Điều chỉnh tài chính và hoàn tiền. Cần quy tắc API thanh toán, audit và giao dịch booking Supabase đã nêu ở đợt 3. | **Blocked**. |
| A06–A08 | Cần quyết định quy tắc xóa danh mục. Đổi cha danh mục và xóa dịch vụ trên Supabase cần giao dịch bảo vệ quan hệ. | **Partial / Blocked**. |
| A09–A11 | KYC Worker/Business đã có trong đợt 2–3. Bộ lọc/tìm kiếm KYC theo trạng thái và nghiệm thu ghi Supabase thật còn mở. | **Partial**. |
| A12–A16, A18–A19 | Giải quyết hai kỳ vọng test ticket cũ với nhóm quyền dữ liệu, thu hồi toàn bộ JWT, transaction cho khóa Admin và ghi liên bảng Supabase. Dùng schema triển khai thật để nghiệm thu ID và RLS. Chốt nguồn đo crash-free và đối chiếu GA4/Sentry nếu cần. | **Partial / Blocked**. |
| A17 | Quản lý địa giới ở đặc tả 3.9 chưa có UI và quy tắc API ghi. Modal 3.9 hiện là xử lý phiếu hỗ trợ. | **Not Implemented**. |

[Đặc tả Admin](TAI_LIEU_DAC_TA_GIAO_DIEN_34_MAN_HINH.md#phân-hệ-3-giao-diện-quản-trị-viên-admin-portal) · [Issue #9](https://github.com/24520460/giadinhxanh/issues/9) · [Issue #12](https://github.com/24520460/giadinhxanh/issues/12) · [Issue #13](https://github.com/24520460/giadinhxanh/issues/13)

## Các phần Business cần kiểm thử tiếp

- **Đợt 5 · Worker.** Đối chiếu B03–B07 và B10. Xác minh tạo Worker, hồ sơ trùng, khóa/mở, trạng thái phiên đã cấp, gán/thay/bỏ hết dịch vụ, quyền sở hữu và xác nhận sau lưu. Giữ tìm kiếm và modal Worker đã kiểm ở đợt 2. [Audit Business](QA_AUDIT_REPORT.md#3-bảng-audit-business) · [Business Worker](../public/js/portals/business.js)
- **Đợt 6 · Dịch vụ Business và đồng bộ liên vai trò.** Đối chiếu B08–B11, B01–B03. Xác minh tạo/sửa, mô tả, giá, loại giá, thời lượng, danh mục, bật/tắt và kết quả trên Customer/Worker. Bổ sung kiểm tra giá trị biên, yêu cầu lặp/chậm, đọc xác nhận lỗi và reload. B01–B02 có kết quả đăng nhập và đọc KPI trước đó để làm mốc. [Audit Business](QA_AUDIT_REPORT.md#3-bảng-audit-business) · [Báo cáo phạm vi dữ liệu](kiem-thu-du-lieu-va-giao-dien.md) · [Route Business](../backend/routes/businessRoutes.js)

## Tệp và kiểm tra thư mục làm việc

- **Backend.** [Route Admin](../backend/routes/adminRoutes.js), [catalog](../backend/services/adminCatalogService.js), [tài khoản và kiểm duyệt](../backend/services/adminModerationService.js), [helper persistence](../backend/services/adminPersistence.js), [KYC dùng lại helper](../backend/services/adminKycService.js), [thread ticket](../backend/services/ticketThreadService.js), [điểm nối Customer](../backend/routes/customerRoutes.js), [Monitoring](../backend/routes/monitoringRoutes.js), [route bootstrap](../backend/routes/systemRoutes.js), [lọc bootstrap](../backend/db/bootstrap.js), [Local Store và tính điểm](../backend/db/localStore.js).
- **Frontend.** [Admin](../public/js/portals/admin.js), [entry point](../public/js/app.js), [API phía client](../public/js/core/api.js), [state](../public/js/core/state.js), [dọn phiên](../public/js/portals/auth.js), [phiếu Customer](../public/js/portals/customer-modals.js), [helper gửi phản hồi](../public/js/shared/modal.js).
- **thư mục làm việc chính.** Đã chạy `git diff --check`, `git diff --stat` và `git status`. SHA-256 Local Store chính trước và sau đều là `BC48E14F2127A00B3682F0ED7101B641E96BDA2FF936A88CC5700411208E468F`. SHA-256 của các báo cáo và bằng chứng đợt 1–3 khớp trước và sau, gồm lịch sử QA Issue #15. Bản sửa nằm trong thư mục làm việc, schema và migration ở phiên bản hiện tại. [Bằng chứng](qa-evidence/kiem-thu-quan-tri-he-thong/results.json)
