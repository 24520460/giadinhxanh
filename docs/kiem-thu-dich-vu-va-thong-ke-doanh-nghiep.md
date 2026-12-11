# Kiểm thử dịch vụ và thống kê doanh nghiệp

Ngày 11/12/2026, phần dịch vụ của doanh nghiệp được kiểm từ lúc tạo gói đến khi khách đặt và thợ nhận việc. Phạm vi gồm sửa biểu giá, bật/tắt dịch vụ, cập nhật thống kê và chạy lại ca B2B2C từ đợt trước. Nhánh `feat/hai-admin-business`, commit gốc `6186aeda7a66da170ee7182e41710efc7e27defb`.

[Báo cáo kiểm tra ban đầu](QA_AUDIT_REPORT.md) · [Báo cáo phạm vi dữ liệu](kiem-thu-du-lieu-va-giao-dien.md) · [Báo cáo đơn hàng và KYC](kiem-thu-don-hang-va-xac-minh-ho-so.md) · [Báo cáo chức năng quản trị](kiem-thu-quan-tri-he-thong.md) · [Báo cáo quản lý nhân viên](kiem-thu-quan-ly-nhan-vien.md) · [Kết quả kiểm thử chi tiết](qa-evidence/kiem-thu-dich-vu-va-thong-ke-doanh-nghiep/results.json)

## Dashboard và dịch vụ Business

| Mã | Trước sửa | Sau sửa và bằng chứng |
| --- | --- | --- |
| B02, B03 | KPI thiếu Worker đã KYC, dịch vụ đang mở và tổng theo trạng thái đơn. Doanh thu cộng cả đơn chỉ đáp ứng một trong hai điều kiện. Biểu đồ nhỏ dùng số cố định. | Dashboard dùng dữ liệu giới hạn bởi server, gộp trùng ID và đếm Worker tổng, active, online, KYC, dịch vụ mở và từng trạng thái đơn. Nút cập nhật đơn hàng đọc lại theo phiên. Phân biệt phiên demo, Local Store, Supabase, lỗi tải và số 0. Supabase có phân trang các nguồn KPI. P6-01–03, P6-08–10, P6-M05. [Dashboard](../public/js/portals/business.js#L50) · [Scope](../backend/routes/systemRoutes.js#L11) · [Phân trang](../backend/db/bootstrap.js#L50) |
| B08, B10, V08 | Form dùng giá, danh mục và thời lượng mặc định. Danh sách thiếu mô tả, tổng phân công và bộ lọc. Sửa lỗi vẫn có thể đóng modal và hiển thị dữ liệu chưa lưu. | Giữ thứ tự hiện có, thêm tìm tên/mô tả, lọc danh mục/trạng thái và đếm Worker được gán theo ID. Modal đọc lại đúng dịch vụ khi bản nháp còn nguyên. Backend cấp ID, validate toàn bộ trước khi lưu, cập nhật những trường được phép. Dùng trường `updated_at` hiện có để phát hiện hai phiên cùng sửa. P6-02–07, P6-10, P6-12, P6-M01–04. [Danh sách](../public/js/portals/business.js#L390) · [Modal](../public/js/portals/business.js#L702) · [Backend](../backend/services/businessCatalogService.js#L118) |
| B09, B11 | Toggle đảo trạng thái trước khi biết kết quả máy chủ. Một số màn Customer lọc theo từ có trong tên và loại cả gói hợp lệ của Business. | Bật/tắt có pending, đọc lại và xử lý xung đột. Dịch vụ tắt biến mất khỏi wizard Customer, không cho đặt đơn mới, gán mới hay nhận việc mới. Liên kết hiện có, đơn đang thực hiện và lịch sử được giữ. Mở lại khôi phục khả năng chọn theo điều kiện thông thường. P6-07–11, P6-M02–06. [Toggle](../public/js/portals/business.js#L431) · [Customer](../public/js/portals/customer.js#L306) · [Điều kiện Worker](../backend/services/dispatchService.js#L39) |

### Quy tắc lưu và hiển thị dữ liệu

- `POST /api/business/services` trả 201. `PUT /api/business/services/:id` sửa một phần và trả 200. `PATCH /api/business/services/:id/toggle` trả 200. Giữ tương thích route toggle dùng POST và dữ liệu gửi lên đảo trạng thái cũ. UI gửi `expected_updated_at` và khi bật/tắt gửi thêm `expected_is_active`. Backend trả 409 khi dữ liệu đã đổi. Business phải active, KYC verified và là chủ dịch vụ. Admin giữ quyền hỗ trợ qua route Business cho gói đã gắn doanh nghiệp. [Business routes](../backend/routes/businessRoutes.js) · [Catalog service](../backend/services/businessCatalogService.js#L118)
- Tạo yêu cầu tên, danh mục, giá, thời lượng nguyên dương và loại `fixed` hoặc `hourly`. Giá 0 hợp lệ, giới hạn theo `numeric(14,2)`. Tên tối đa 200 ký tự, mô tả tối đa 4.000 ký tự ở API. Ảnh tùy chọn dùng URL HTTP(S) hoặc đường dẫn nội bộ. Khi ghi thời lượng cập nhật đồng thời `estimated_duration` và `duration_minutes`. Danh mục mới phải tồn tại và còn hoạt động. Gói cũ có thể giữ danh mục đã tắt khi sửa trường khác. Schema cho phép tên trùng. Giao diện thoát HTML cho văn bản hiển thị. [Schema](../database/migrations/20261124000000_gia_dinh_xanh_schema.sql#L92) · [kiểm tra dữ liệu đầu vào](../backend/services/businessCatalogService.js#L24)
- Giao diện báo thành công sau khi HTTP, cờ `ok`, ID và bản đọc lại khớp. Lỗi ghi giữ bản nháp. Khi đã nhận biên nhận ghi nhưng lần đọc xác nhận thất bại, nút thử lại chỉ gửi GET. Guard pending theo phiên và dịch vụ. Phản hồi muộn không đóng modal khác hay cập nhật doanh nghiệp mới. [Helper dùng chung](../public/js/portals/business.js#L622)
- Doanh thu Business cộng `total_amount` của đơn `completed` và `paid`, theo chỉ số quyết toán trong đặc tả. Đơn hủy, hoàn tiền hoặc chưa thanh toán không đóng góp. Phụ phí đã tính trong total nên chỉ cộng một lần. Dashboard Admin hiện dùng chỉ số **Doanh thu đã thu**, điều kiện `paid` trên toàn hệ thống. Cần chốt một chỉ số chung nếu muốn đối soát hai màn. Dữ liệu chưa đủ để tính dòng tiền hoàn ròng hoặc số tiền thực chuyển cho doanh nghiệp. [Đặc tả](TAI_LIEU_DAC_TA_GIAO_DIEN_34_MAN_HINH.md#L175) · [KPI Admin](../public/js/portals/admin.js#L44) · [quy tắc API booking](BOOKING_API_CONTRACT.md#L56)
- Booking mới lấy doanh nghiệp từ dịch vụ, hoặc từ Worker được chỉ định nếu gói không có doanh nghiệp. Với đơn cũ thiếu `business_id`, Dashboard suy ra cùng thứ tự để tránh đếm một đơn cho hai doanh nghiệp. API dùng giá hiện tại nếu caller không gửi `total_amount`, hỗ trợ 0 và tiếp tục nhận tổng báo giá wizard theo quy tắc API. Đổi giá giữ total của booking cũ. Cơ chế xác nhận lại quote từ một wizard đã mở cần quyết định ở backend checkout. [Tạo booking](../backend/routes/bookingRoutes.js#L402) · [Scope](../backend/routes/systemRoutes.js#L11)
- Admin có thể ẩn hoặc mở gói Business qua API Admin. Sửa nội dung và xóa qua catalog Admin chỉ áp dụng dịch vụ hệ thống. Sau thao tác Admin, điều kiện version chặn yêu cầu Business dùng dữ liệu cũ. Business vẫn có thể mở lại từ trạng thái hiện tại vì `is_active` dùng chung và chưa có quy tắc API lưu lệnh cấm bán của Admin. P6-M06 xác nhận hai hành vi. [Admin catalog](../backend/services/adminCatalogService.js#L136)

## Ca B2B2C

| Lần chạy cô lập | Kết quả và ảnh hưởng |
| --- | --- |
| Ca gốc trên `6186aed` | **1/1**. Dùng danh mục ID 3, tắt dịch vụ rồi vẫn tạo Worker thiếu mật khẩu với phân công vào gói đó. |
| Cùng ca gốc trên đợt 5 | **0/1**. Assertion tạo Worker đợi 201, nhận 400 do thiếu mật khẩu. [Assertion](../test/api.test.js#L772) |
| Cùng ca gốc trên đợt 6 | **0/1**. Dừng sớm ở tạo dịch vụ. Đợi 201, nhận 404 vì ID 3 không có trong danh mục dữ liệu mẫu. Ca gốc được giữ nguyên. [Ca gốc](../test/api.test.js#L689) · [Assertion dịch vụ](../test/api.test.js#L747) |
| Ca bổ sung trên đợt 6 | **1/1**, chạy đến bước cuối kiểm ảnh phiếu hỗ trợ. Chọn danh mục active thực, thử thiếu mật khẩu 400 và gán gói đã tắt 409. Hai lần từ chối giữ user, hồ sơ, khu vực và phân công. Bật lại gói rồi tạo Worker 201, KYC pending, offline. Kiểm login, đọc phân công, chặn Worker tự gán, khóa/mở và login lại. [Ca bổ sung](../test/api.test.js#L805) |

Ở phần quản lý nhân viên, doanh nghiệp nhập mật khẩu khởi tạo trong form 4.4 và Local Store lưu bản băm. Dịch vụ đã tắt không thể được phân công mới, phù hợp với quy tắc nhận việc. Hai ca B2B2C được giữ riêng để đối chiếu khi nhóm thống nhất bộ dữ liệu mẫu. [Báo cáo quản lý nhân viên](kiem-thu-quan-ly-nhan-vien.md#quy-tắc-nghiệp-vụ-và-phản-hồi-api)

## Supabase và đối chiếu với commit gốc

Đối chiếu đường gọi và phép ghi trong mã gốc, chạy client Supabase mô phỏng với route hiện tại. Supabase thật **NOT RUN** trong đợt 6. Lượt này chỉ ghi trên bản sao cô lập, hiện thiếu dự án Supabase staging đã cấp riêng. **BLOCKED** bên dưới chỉ thao tác chủ động trả lỗi hoặc còn thiếu quy tắc API.

| Thao tác | Commit gốc và hiện trạng | Việc cần chốt |
| --- | --- | --- |
| Điều chỉnh booking, history và audit | Gốc có RPC ghi qua nhiều bước. Local Store hiện ghi toàn bộ trong một bản chụp dữ liệu. Supabase **BLOCKED** tại API Admin hiện hành với `ADMIN_TRANSITION_TRANSACTION_REQUIRED`. Đường cũ có thể ghi thành công từng phần. | RPC kiểm trạng thái dự kiến, lý do và actor, lưu history/audit trong cùng giao dịch. Thử xung đột và rollback. [Booking service](../backend/services/bookingService.js#L40) |
| Điều chỉnh tiền và hoàn tiền | RPC gốc có thể đặt lại trường tiền/trạng thái. Chưa có chứng cứ đảo giao dịch thanh toán. Luồng cần hoàn tiền **BLOCKED**. | Chốt quy tắc API giao dịch, hoàn tiền, idempotency, chứng từ, history và audit. [quy tắc API booking](BOOKING_API_CONTRACT.md) · [Báo cáo đơn hàng và KYC](kiem-thu-don-hang-va-xac-minh-ho-so.md) |
| Đổi cha danh mục và xóa dịch vụ | Gốc thiếu luồng đổi cha hoàn chỉnh. Xóa gốc có đường ghi và dọn tham chiếu nhiều bước. Local Store đổi cha và xóa gói đủ điều kiện. Supabase **BLOCKED** ở hai thao tác, trả 503 trước ghi. | RPC khóa nhánh cây để kiểm chu trình. Với xóa, kiểm mọi tham chiếu và xóa cùng giao dịch. [Admin catalog](../backend/services/adminCatalogService.js) |
| Khóa Admin, KYC và audit | Toggle gốc chưa bảo vệ Admin cuối trong giao dịch. Local Store đã có guard. Khóa Admin Supabase **BLOCKED**. KYC, khóa Business và một số thao tác Admin ghi theo hai bước, có thể lưu rồi trả `AUDIT_WRITE_FAILED`. | RPC bảo vệ tài khoản Admin cuối, ghi đồng thời dữ liệu/audit và nghiệm thu quyền trong staging. [Admin moderation](../backend/services/adminModerationService.js) · [Persistence](../backend/services/adminPersistence.js) |
| Tạo Worker, khóa/mở, thay phân công | Gốc tạo nhiều bảng nhưng không có credential Supabase Auth. Toggle có thể đổi KYC và thay phân công từng xóa trước khi thêm. Ba thao tác hiện **BLOCKED**, 503 trước ghi. Local Store hỗ trợ. | RPC thay links, lưu nguồn khóa. Tạo Worker cần Supabase Auth và cơ chế bù trừ được kiểm để dọn tài khoản mồ côi. [Business Staff](../backend/services/businessStaffService.js) |
| JWT và bootstrap Worker | Các route đã thêm kiểm active từ chối phiên cũ lúc tài khoản bị khóa, token có thể hoạt động lại sau mở. Phạm vi bootstrap Worker và onboarding tổng quát còn mở. | Chốt thu hồi phiên và giới hạn từng tài nguyên. [Issue #9](https://github.com/24520460/giadinhxanh/issues/9) · [Issue #12](https://github.com/24520460/giadinhxanh/issues/12) |
| Ghi dịch vụ Business | **Có nhánh Supabase** cho thêm/sửa/bật/tắt như gốc. Ghi hàng dịch vụ có điều kiện owner/phiên bản. Mock xác nhận audit có thể lỗi sau khi hàng đã lưu. Local Store lưu dịch vụ và audit cùng bản chụp dữ liệu. | Nghiệm thu schema, RLS, ID và kết quả audit trên staging. Chốt quy tắc khóa bán do Admin và atomic audit nếu bắt buộc. [Persistence Business](../backend/services/businessCatalogService.js#L77) |

Các guard làm giảm số thao tác ghi Supabase từng có đường gọi trong mã gốc. Phạm vi và rủi ro ghi từng phần đã ghi ở bảng trên. Không có kết quả chạy ghi Supabase thật để so sánh trước và sau. [Bàn giao giao dịch và audit](https://github.com/24520460/giadinhxanh/issues/13)

## Kiểm thử và hồi quy

Hai bộ kiểm thử Local Store chạy trên Chrome 158 qua máy chủ cục bộ, với Node 24 và npm 11. Ca P6-12 dùng cả ID số và UUID để sửa và bật/tắt dịch vụ đã có. Các ca Supabase dùng client cơ sở dữ liệu mô phỏng. Lỗi HTTP, mất mạng và phản hồi chậm được thử trong môi trường riêng. Sau khi khởi động lại, một tiến trình Node mới đọc dữ liệu để đối chiếu. [Kết quả theo từng nhóm](qa-evidence/kiem-thu-dich-vu-va-thong-ke-doanh-nghiep/results.json)

| Bộ | Kết quả | Đối chiếu |
| --- | ---: | --- |
| Đợt 6 · Local Store ID số | **12/12** | Dashboard, danh sách, thao tác dịch vụ, quyền, phiên, persistence và liên vai trò. |
| Đợt 6 · Local Store dữ liệu mẫu UUID | **12/12** | Cùng nhóm ca kiểm thử, có cập nhật theo UUID hiện hữu. |
| Đợt 6 · Supabase mô phỏng | **6/6** | Ghi một hàng, scope, CAS, xử lý lỗi ghi/audit, phân trang, quyền ẩn của Admin. |
| Đợt 2–5 · hồi quy tập trung | **144/144** | Lần lượt 29, 39, 39 và 37 nhóm. |
| Lint và cú pháp JS | Đạt | `npm.cmd run lint` và `node --check`. |
| Unit cùng bộ lọc | 25/25 | Khớp base và đợt 5. |
| Integration cùng bộ lọc | 5/5 | Lượt ghi báo cáo đợt 5 và base đạt 4/5. INT-05 cũng đạt khi chạy lại đợt 5 trong cùng môi trường hiện tại. |
| API cùng bộ lọc | 15/21 | Base 16/21, đợt 5 15/21. Vẫn tính ca B2B2C gốc. |
| E2E bằng Chrome có cấu hình tương thích | 3/4 | E2E-2 thiếu `GDXApp.setWizardWorkerMode` như baseline. |
| **Tổng cùng bộ lọc baseline** | **48/55** | Bằng tổng base, gồm một ca Integration đạt thêm và một ca API B2B2C gốc thất bại. |
| Integration đầy đủ | 10/12 | Đợt 5 ghi 7/12. Bản chụp đợt 5 chạy lại đạt 10/12 và cùng hai ca thất bại. |
| API đầy đủ | 23/30 | Đợt 5 đạt 22/29. Ca bổ sung đạt, bảy ca thất bại trong bộ kiểm thử vẫn còn. |
| B2B2C bổ sung | 1/1 | B2B2C gốc báo riêng ở trên. |

- INT-03, INT-05 và INT-06 dùng giờ hẹn tương đối qua `Date.now()`; kết quả đối chứng cùng môi trường trên đợt 5 không cho thấy thay đổi riêng từ đợt 6. Full Integration hiện còn INT-10 (direct booking nhận 409 thay 201) và INT-11 (đọc thread ẩn danh nhận 401 thay 200). [Integration](../test/integration.test.js) · [Bằng chứng đối chứng](qa-evidence/kiem-thu-dich-vu-va-thong-ke-doanh-nghiep/results.json)
- Các lỗi API cũ gồm tạo booking và history (409), RPC chuyển trạng thái dùng đơn fallback (400), reverse geocoding upstream (`ok:false`), broadcast thiếu `scheduled_time` (400), double-booking chưa tới nhánh xung đột lịch và Support Ticket Messages gửi ẩn danh (401 thay 201). Hai ca ticket vẫn xung đột với quy tắc API xác thực chủ phiếu hoặc Admin. Ca B2B2C gốc là ca đã phát sinh từ đợt 5 và nay dừng ở kiểm tra dữ liệu đầu vào danh mục trước bước tạo Worker. Lỗi E2E-2 giữ nguyên. [Chi tiết thất bại](qa-evidence/kiem-thu-dich-vu-va-thong-ke-doanh-nghiep/results.json)

## Đối chiếu 30 hạng mục và 10 ca trên bản triển khai

Cột **Hiện tại** thể hiện phạm vi đã xác nhận trên bản sửa. **PASS** có thể chỉ áp dụng phần triển khai phù hợp với quy tắc API đã nêu. Cột **Supabase thật** ghi lịch sử đợt 1 khi có và luôn **NOT RUN** trên bản đợt 6. Cột **Mô phỏng** chỉ ghi phần được kiểm bằng mock. [Audit gốc và mô tả từng ca](QA_AUDIT_REPORT.md)

| Mã · chức năng | Lỗi phát hiện và Prompt xử lý | File / API | Hiện tại | Local số | UUID | Mô phỏng | Supabase thật và việc còn lại |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A01 · Đăng nhập Admin | Đạt từ P1, hồi quy đợt 2–6 | `POST /api/auth/login` | PASS | PASS | PASS | PASS | P1 PASS đọc phiên · P6 NOT RUN |
| A02 · Dashboard Admin | P3 sửa cộng tiền và lọc/tìm, thiếu đồ thị sáu tháng và bản đồ nhiệt | [Admin 3.1](../public/js/portals/admin.js#L35) | PARTIAL | PARTIAL | PARTIAL | NOT RUN KPI Admin | P1 PASS đọc màn · P6 NOT RUN |
| A03 · Drawer và lịch sử | P3 đọc đúng booking, history, trước/sau và actor | `GET /api/bookings/:id` | PASS | PASS | PASS | PASS đọc P3-M01–02 | P1 PASS đọc · P6 NOT RUN |
| A04 · Điều phối trạng thái | P3 thay thay đổi local ảo bằng ghi hợp lệ cùng history/audit | `PATCH /api/admin/bookings/:id/status` | PARTIAL | PASS | PASS | BLOCKED, kiểm 503 | P6 NOT RUN · RPC nguyên tử |
| A05 · Điều chỉnh tài chính/hoàn tiền | P3 chặn hành động cần thanh toán khi thiếu quy tắc API | [Booking service](../backend/services/bookingService.js#L40) | BLOCKED | BLOCKED nghiệp vụ hoàn | BLOCKED | BLOCKED | P6 NOT RUN · hoàn tiền thực và đối soát |
| A06 · Danh mục cha và trạng thái | P4 tạo/sửa/bật/tắt, chống vòng lặp | `POST/PATCH /api/admin/categories` | PARTIAL | PASS | PASS | PASS tạo, BLOCKED đổi cha | P1 PASS mở màn · P6 NOT RUN · RPC và quy tắc API xóa danh mục |
| A07 · Admin tạo/sửa dịch vụ | P4 chuyển form dùng API, validate giá/thời lượng | `POST/PATCH /api/admin/services` | PASS | PASS | PASS | PASS P4-M02 | P1 PASS mở modal · P6 NOT RUN ghi |
| A08 · Admin bật/tắt và xóa | P2 sửa UUID, P4 kiểm tham chiếu, P6 đối chiếu quyền ẩn gói Business | `PATCH /api/admin/services/:id/toggle`, `DELETE /api/admin/services/:id` | PARTIAL | PASS | PASS | PASS toggle, BLOCKED xóa | P6 NOT RUN · RPC xóa và chính sách cấm mở lại |
| A09 · Danh sách và chi tiết KYC Business | P2 nối hồ sơ đúng ID, tìm/lọc KYC nâng cao còn mở | [Admin 3.3](../public/js/portals/admin.js#L264) | PARTIAL | PASS danh sách/chi tiết | PASS danh sách/chi tiết | PASS đọc P2 | P1 PARTIAL · P6 NOT RUN |
| A10 · Duyệt, từ chối, khóa Business | P3 giữ KYC và trạng thái tài khoản độc lập | `PATCH /api/admin/businesses/:id/{verify,toggle-active}` | PARTIAL | PASS | PASS | PASS, audit tách | P6 NOT RUN · audit staging |
| A11 · Hồ sơ và KYC Worker | P2 nối modal, P3 kiểm điều kiện thật và đọc lại | `PATCH /api/admin/kyc/:id` | PARTIAL | PASS | PASS | PASS, audit tách | P1 PARTIAL · P6 NOT RUN ghi |
| A12 · Users và khóa/mở | P4 thêm tìm/lọc, guard Admin cuối và xác nhận | `PATCH /api/admin/users/:id/toggle-active` | PARTIAL | PASS | PASS | BLOCKED khóa Admin | P1 PARTIAL đọc · P6 NOT RUN · RPC |
| A13 · Moderation review | P4 thêm ẩn/khôi phục, tính lại rating | `PATCH /api/admin/reviews/:id/moderate` | PARTIAL | PASS | PASS | PASS luồng ghi, còn lỗi rating thứ cấp | P6 NOT RUN · xác minh nhất quán |
| A14 · Ticket và tin nhắn | P4 thêm trả lời/ghi chú, lọc và xác thực đúng người | `GET/POST /api/tickets/:id/messages` | PARTIAL | PASS quy tắc API mới | PASS quy tắc API mới | PASS quyền/ghi | P1 PARTIAL đọc · P6 NOT RUN · 2 test cũ vướng auth |
| A15 · Audit Log | Đợt 3–4 cập nhật theo server và actor, còn nguy cơ ghi rời | [Audit service](../backend/services/auditService.js) | PARTIAL | PASS | PASS | PARTIAL, lỗi audit đã tái hiện | P1 PARTIAL có màn, 0 log · P6 NOT RUN |
| A16 · Crashlytics/Analytics | P4 phân biệt nguồn và loại mẫu khỏi KPI | `GET /api/admin/monitoring/errors`, `/api/admin/analytics/summary` | PARTIAL | PASS thu thập thử | PASS thu thập thử | PASS P4-M07 | P1 PARTIAL đọc · P6 NOT RUN · GA4/Sentry và crash-free |
| A17 · Địa giới 3.9 | Đặc tả thiếu màn/quy tắc API ghi, giữ theo P4 | [Đặc tả](TAI_LIEU_DAC_TA_GIAO_DIEN_34_MAN_HINH.md) | NOT IMPLEMENTED | NOT RUN | NOT RUN | NOT RUN | P6 NOT RUN · chốt scope |
| A18 · RBAC và phiên khóa | Đợt 3–5 guard current account, token chưa thu hồi toàn hệ thống | [Auth](../backend/middleware/auth.js#L191) | PARTIAL | PASS các route đã thử | PASS các route đã thử | PASS guard | P6 NOT RUN · Issue #9, #12 |
| A19 · UUID Admin | Đợt 2–4 sửa ID ép số, handler và route chọn bản ghi | [Admin routes](../backend/routes/adminRoutes.js) | PASS | PASS | PASS | PASS các ca đã chạy | P1 có ca lỗi UI · P6 NOT RUN ghi |
| B01 · Đăng ký/đăng nhập Business | P1 đọc được, P6 B2B2C chạy đăng ký, onboarding và Admin duyệt | `POST /api/onboarding/business`, `/api/auth/login` | PARTIAL | PASS | PASS login | PASS login mock | P1 PASS login · P6 NOT RUN onboarding · Issue #12 |
| B02 · KPI Business | P2 scope, P5 Worker, P6 dịch vụ/đơn/doanh thu | [4.1](../public/js/portals/business.js#L50) | PASS KPI đã nêu | PASS | PASS | PASS scope/phân trang | P6 NOT RUN · chốt KPI kế toán nếu cần |
| B03 · Owner theo phiên | P2 sửa bootstrap, đợt 5–6 kiểm tài nguyên ghi | `GET /api/bootstrap?scope=business` | PASS theo phạm vi đã thử | PASS | PASS | PASS | P1 PARTIAL scope · P6 NOT RUN |
| B04 · Danh sách và tìm Worker | P2 sửa lookup, P5 thêm bộ lọc và tổng | [4.2](../public/js/portals/business.js#L267) | PASS | PASS | PASS | PASS scope | P1 FAIL · P6 NOT RUN |
| B05 · Tạo Worker | P2 sửa modal, P5 băm mật khẩu và ghi đủ liên kết, P6 B2B2C | `POST /api/business/workers` | PARTIAL | PASS | PASS | BLOCKED ghi | P1 FAIL mở modal · P6 NOT RUN · Auth/transaction |
| B06 · Khóa/mở Worker | P5 giữ KYC và ưu tiên khóa Admin | `PATCH /api/business/workers/:id/toggle-ban` | PARTIAL | PASS | PASS | BLOCKED ghi | P6 NOT RUN · nguồn khóa Supabase |
| B07 · Phân công dịch vụ | P5 thay tập an toàn, P6 đối chiếu gói tắt | `PUT /api/business/workers/:id/services` | PARTIAL | PASS | PASS | BLOCKED ghi | P6 NOT RUN · RPC thay tập |
| B08 · Tạo/sửa dịch vụ Business | P6 validate schema, chống ghi đè và đọc lại | `POST/PUT /api/business/services` | PASS trong dữ liệu mẫu | PASS | PASS | PASS ghi, audit tách | P1 FAIL đường ghi · P6 NOT RUN |
| B09 · Bật/tắt dịch vụ | P6 xác nhận server và tác động booking, giữ history | `PATCH /api/business/services/:id/toggle` | PARTIAL | PASS | PASS | PASS, chưa có lệnh cấm bán riêng | P1 FAIL · P6 NOT RUN · chính sách Admin |
| B10 · UUID Business | P2 sửa đọc, P5 Worker, P6 sửa và toggle ID hiện hữu | [Business catalog](../backend/services/businessCatalogService.js) | PASS trong dữ liệu mẫu | PASS | PASS | PASS theo ca đã chạy | P6 NOT RUN kiểu ID staging |
| B11 · Pending, đổi phiên, đồng bộ | Đợt 2–6 bỏ phản hồi cũ, thử lại GET và đọc liên vai trò | [Mutations](../public/js/portals/business.js#L622) | PARTIAL | PASS | PASS | PASS nhóm mô phỏng | P6 NOT RUN · staging/thu hồi token |
| V01 · Phiên Admin/Business/Worker | P1 xác minh trên bản đã triển khai, đợt 2–6 chạy dữ liệu mẫu | `POST /api/auth/login` | PASS trong dữ liệu mẫu | PASS | PASS | PASS scope | P1 PASS · P6 NOT RUN |
| V02 · Admin Dashboard/drawer | P3 sửa KPI/drawer và history | `GET /api/bookings/:id` | PARTIAL | PASS luồng đọc | PASS luồng đọc | PASS API detail | P1 PASS đọc · P6 NOT RUN, KPI nâng cao còn mở |
| V03 · Catalog Admin | P4 CRUD có giới hạn | `/api/admin/categories`, `/api/admin/services` | PARTIAL | PASS | PASS | PARTIAL đổi cha/xóa | P1 PASS đọc · P6 NOT RUN ghi |
| V04 · Admin KYC | P2 thêm điểm vào Worker, P3 xử lý ghi | `/api/admin/kyc/:id` | PARTIAL | PASS | PASS | PASS các ca KYC | P1 PARTIAL · P6 NOT RUN |
| V05 · Users/review/ticket/audit/telemetry | P4 hoàn thiện thao tác và nguồn dữ liệu | [Admin portal](../public/js/portals/admin.js) | PARTIAL | PASS nhóm chính | PASS nhóm chính | PARTIAL audit và khóa Admin | P1 PARTIAL đọc · P6 NOT RUN |
| V06 · Nhân viên đúng công ty | P2 sửa scope từ user sang doanh nghiệp, P5 lọc danh sách | `GET /api/bootstrap?scope=business` | PASS trong dữ liệu mẫu | PASS | PASS | PASS | P1 FAIL · P6 NOT RUN |
| V07 · Modal thêm Worker | P2 sửa lỗi Icons, P5 hoàn thiện tạo | [4.4](../public/js/portals/business.js#L473) | PARTIAL | PASS | PASS | PASS mở / BLOCKED tạo | P1 FAIL · P6 NOT RUN |
| V08 · Danh sách/modal dịch vụ | P2 scope/UUID, P6 thêm/sửa/bật/tắt | [4.3 và 4.5](../public/js/portals/business.js#L390) | PASS trong dữ liệu mẫu | PASS | PASS | PASS ca ghi/đọc API | P1 PARTIAL · P6 NOT RUN |
| V09 · Worker việc/năng lực | P5 đọc riêng phân công, P6 kiểm gói inactive | `GET /api/worker/jobs`, `/api/worker/assigned-services` | PARTIAL | PASS | PASS | PASS đọc phân công | P1 PASS đọc · P6 NOT RUN |
| V10 · Scope Business/Worker | P2 giới hạn Business, P5 thêm API riêng cho Worker | `GET /api/bootstrap?scope=business` | PARTIAL | PASS Business và API Worker riêng | PASS phạm vi tương ứng | PASS ca riêng | P1 PARTIAL · P6 NOT RUN · bootstrap Worker Issue #9 |

## Nội dung cần xác minh trước bàn giao

1. Nghiệm thu trên Supabase staging có schema và RLS tương ứng bản triển khai. Chạy lại các ca quyền và liên vai trò với ID thật. Phân biệt rõ thao tác đã có nhánh Supabase với thao tác chủ động trả 503.
2. Chốt RPC, audit nguyên tử và luồng hoàn tiền. Chốt ưu tiên lệnh ẩn của Admin đối với gói Business và trạng thái hiển thị ở hai portal. Đối soát KPI đã thu, quyết toán, hoàn tiền và nguồn thanh toán thực.
3. Ra quyết định với dữ liệu mẫu B2B2C và hai dữ liệu mẫu ticket cũ dựa trên quy tắc API. Tách thời gian của dữ liệu mẫu Integration khỏi đồng hồ thực, sửa API/UI E2E dùng hàm cũ và đối chiếu các ca booking còn thất bại.
4. Rà thu hồi phiên, onboarding và Worker bootstrap theo Issue #9/#12. Xác định yêu cầu đồ thị Admin, quản lý địa giới và nghiệm thu chỉ số GA4/Sentry.

## Kiểm tra thư mục làm việc

Đã chạy `git diff --check`, `git diff --stat` và `git status`. SHA-256 Local Store chính trước/sau đều là `BC48E14F2127A00B3682F0ED7101B641E96BDA2FF936A88CC5700411208E468F`. SHA-256 báo cáo và bằng chứng đợt 1–5 đều khớp, gồm lịch sử QA Issue #15. Tất cả ca ghi chạy trên các bản sao cô lập. HEAD vẫn ở `6186aed`. Không có thay đổi schema/migration, commit, push hay deploy. [Kiểm chứng](qa-evidence/kiem-thu-dich-vu-va-thong-ke-doanh-nghiep/results.json)
