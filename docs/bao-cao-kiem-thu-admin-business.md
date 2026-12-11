# Báo cáo tổng hợp kiểm thử Admin và Business

Báo cáo tổng hợp kết quả kiểm thử hai phân hệ Admin và Business của Gia Đình Xanh đến ngày 11/12/2026. Kết quả bao gồm quyền truy cập, dữ liệu đã lưu, các thao tác trên giao diện và những phần còn thiếu trước khi bàn giao. Nhánh `feat/hai-admin-business`, commit gốc `6186aeda7a66da170ee7182e41710efc7e27defb`.

[Kho mã nguồn](https://github.com/24520460/giadinhxanh) · [Báo cáo kiểm tra ban đầu và Issue #15](QA_AUDIT_REPORT.md) · [Báo cáo phạm vi dữ liệu](kiem-thu-du-lieu-va-giao-dien.md) · [Báo cáo đơn hàng và KYC](kiem-thu-don-hang-va-xac-minh-ho-so.md) · [Báo cáo chức năng quản trị](kiem-thu-quan-tri-he-thong.md) · [Báo cáo quản lý nhân viên](kiem-thu-quan-ly-nhan-vien.md) · [Báo cáo dịch vụ và thống kê](kiem-thu-dich-vu-va-thong-ke-doanh-nghiep.md)

Bản mã nguồn có thể chuyển sang rà soát. Việc gộp nhánh và triển khai còn phụ thuộc vào nghiệm thu các thao tác ghi trên Supabase. Các phần còn vướng gồm quản lý Worker, điều chỉnh đơn hàng, xóa dịch vụ, đổi danh mục cha và khóa tài khoản Admin. Quyền mở lại dịch vụ doanh nghiệp sau khi Admin ẩn cũng cần thống nhất. [Kết quả kiểm thử chi tiết](qa-evidence/bao-cao-kiem-thu-admin-business/results.json)

## Các chức năng đã sửa và kiểm thử

| Phân hệ | Chức năng được sửa | Chức năng/bước bổ sung đã kiểm |
| --- | --- | --- |
| Admin · 14 hạng mục A02–A16, trừ A05 | Thống kê, lọc và điều phối đơn, xem chi tiết và lịch sử, danh mục, KYC, khóa tài khoản, đánh giá, phiếu hỗ trợ, nhật ký và giám sát. | Mở đúng hồ sơ Worker và Business, ghi lịch sử khi chỉnh trạng thái, sửa danh mục và gói dịch vụ, phản hồi kèm ghi chú nội bộ, lọc theo trạng thái và đối chiếu dữ liệu đã lưu. |
| Business · 8 hạng mục B02–B09 | Tải dữ liệu theo đúng doanh nghiệp, bảng tổng quan, danh sách nhân viên, tạo/khóa/phân công Worker, danh sách dịch vụ, tạo/sửa và bật/tắt. | Lọc nhân viên và dịch vụ, thống kê tài khoản hoạt động, KYC và trực tuyến, đọc phân công qua API của Worker, kiểm tra phiên bản dịch vụ và đọc lại kết quả theo đúng phiên. |

Có 22 hạng mục sửa nghiệp vụ. Các mục A19, B10 và B11 kiểm tra ID và phiên đăng nhập trên nhiều chức năng. Bốn API bổ sung là `PATCH /api/admin/bookings/:id/status`, `PATCH /api/admin/categories/:id`, `PATCH /api/admin/services/:id` và `GET /api/worker/assigned-services`. Các API trao đổi trên phiếu hỗ trợ, KYC, khóa tài khoản và quản lý dịch vụ Business giữ đường dẫn cũ. Phần thay đổi nằm ở kiểm tra đầu vào, quyền truy cập và cách xác nhận sau khi lưu. [API Admin](../backend/routes/adminRoutes.js) · [API Business](../backend/routes/businessRoutes.js) · [API Worker](../backend/routes/workerRoutes.js)

### Hai lỗi sửa trong đợt kiểm tra cuối

| Mức | Phát hiện | Sửa và xác minh |
| --- | --- | --- |
| Cao · Điều phối Admin | RPC `POST /api/rpc/admin-adjust` trước đó chỉ kiểm role token, ghi trực tiếp trạng thái, Worker hoặc tiền, thiếu kiểm tài khoản hiện hành, lý do, chuyển trạng thái và lịch sử. Vì vậy luồng Admin mới không phải đường ghi duy nhất. | Hai route Admin dùng chung điều kiện và cách ghi Local Store. RPC cũ vẫn nhận điều chỉnh trạng thái hợp lệ kèm lý do. Cả hai từ chối thay Worker, số tiền hoặc trạng thái thanh toán khi chưa có quy tắc API, và từ chối ghi trạng thái Supabase trước khi ghi bảng. FR-05, FR-M01–02 kiểm session khóa, tài khoản, lý do, điều kiện cũ và audit. [Service](../backend/services/bookingService.js#L40) · [RPC cũ](../backend/routes/bookingRoutes.js#L1072) · [quy tắc API](SERVICES.md) |
| Cao · Phiếu hỗ trợ | Tạo phiếu Local Store dùng `Math.max` trên toàn bộ ID. Khi đã có UUID, ID mới trở thành `NaN` và phiếu mới không mở được từ Admin. Nhóm FR-04 tái hiện HTTP 404 sau khi tạo, kéo theo drawer FR-07 không tải được trong dữ liệu mẫu UUID. | Cấp ID số tiếp theo từ các ID số đang có, giữ UUID cũ. FR-04 và FR-07 đạt lại trên cả hai dữ liệu mẫu, gồm phản hồi, kiểm quyền và dữ liệu sau khởi động lại. [Tạo phiếu hỗ trợ](../backend/routes/customerRoutes.js#L249) |

Khi rà mã, phần thay đổi so với HEAD được đối chiếu với phản hồi API và dữ liệu đọc lại. Các điểm kiểm tra gồm chuẩn hóa ID, xác thực tài khoản hiện hành, quyền sở hữu, yêu cầu gửi lặp, phản hồi đến muộn khi đổi phiên, nhật ký và cách hiển thị văn bản. Những vấn đề của API cũ nằm ngoài hai lỗi đã sửa được ghi lại để nhóm xem xét riêng.

### Vấn đề cần phối hợp

- **Issue #9 · phạm vi đọc.** Business bootstrap giới hạn hồ sơ, gói, đơn và phân công phù hợp. Worker có API riêng và guard. Bootstrap Worker tổng quát và phạm vi dữ liệu theo từng tài nguyên vẫn cần rà soát. [Bootstrap](../backend/routes/systemRoutes.js#L157) · [Issue #9](https://github.com/24520460/giadinhxanh/issues/9)
- **Issue #12 · quyền ghi qua API cũ và vòng đời token.** Luồng onboarding/khởi tạo phiếu hỗ trợ còn nhận owner từ body. Endpoint xác nhận thanh toán legacy kiểm role nhưng chưa có bước đối soát thanh toán thật và chưa chứng minh ràng buộc quyền sở hữu/actor đồng nhất. Nhận định này dựa trên mã nguồn. Chưa kiểm tra việc ghi trái quyền trên môi trường thật. Token cũ bị hạn chế tại route đã có guard khi tài khoản khóa, có thể dùng lại sau mở. Nhóm Auth/Customer/Payment cần xác nhận quy tắc API và sự kiện thu hồi. [Tạo phiếu](../backend/routes/customerRoutes.js#L219) · [Thanh toán legacy](../backend/routes/bookingRoutes.js#L934) · [Issue #12](https://github.com/24520460/giadinhxanh/issues/12)
- **Issue #13 · giao dịch, audit và schema chạy thật.** Các route đã ghi một hàng và audit bằng nhiều phép ghi vẫn có thể báo lỗi sau khi hàng chính đã lưu. Một số thao tác có thể báo thành công dù audit gửi riêng thất bại. Cần nghiệm thu staging với kiểu ID, RLS, thông báo, rollback và thử lại. [Persistence Admin](../backend/services/adminPersistence.js#L18) · [Issue #13](https://github.com/24520460/giadinhxanh/issues/13)
- **Giá và doanh thu.** Business đếm đơn `completed` và `paid` bằng `total_amount`, loại đơn hủy và hoàn tiền, giữ giá booking cũ khi đổi giá dịch vụ. Đặc tả dùng điều kiện hoàn thành và thanh toán cho chỉ số quyết toán. Admin hiện đếm `paid`, cần thống nhất nếu cần đối soát cùng chỉ số. Dashboard không đại diện số tiền đã chuyển cho Business. [KPI Business](../public/js/portals/business.js#L50) · [Đặc tả](TAI_LIEU_DAC_TA_GIAO_DIEN_34_MAN_HINH.md#L175)

## Quyền Admin ẩn dịch vụ Business

Admin có thể ẩn gói Business. Cả hai role ghi chung `services.is_active`. Audit có thể cho biết actor từng thực hiện, nhưng schema chưa có trạng thái đình chỉ, nguồn áp dụng bền vững hay lý do bắt buộc. Lệnh dùng phiên bản cũ trả 409. Business đọc lại trạng thái mới rồi gửi lệnh mở vẫn nhận 200. Không thay chính sách trong đợt kiểm tra trước bàn giao. Trong lúc gói tắt, Customer đặt mới nhận 409, Business gán mới nhận 409, Worker không thấy việc đủ điều kiện và yêu cầu nhận mới bị chặn theo guard. Booking hiện có, lịch sử và phân công giữ nguyên. [FR-06 và P6-M06](qa-evidence/bao-cao-kiem-thu-admin-business/results.json) · [Admin catalog](../backend/services/adminCatalogService.js#L136)

Trưởng nhóm cần chọn giữa quyền ẩn chia sẻ có audit và đình chỉ độc lập do Admin quản lý. Nếu yêu cầu đình chỉ ưu tiên, đề xuất lưu trạng thái đình chỉ, actor/lý do và thời điểm tách trạng thái mở bán. Backend phải kiểm đồng nhất khi Customer đặt, Worker nhận, Business gán hoặc bật gói. Điều kiện nghiệm thu là Business thấy lý do và không thể tự gỡ đình chỉ, còn Admin có thể kết thúc đình chỉ trong giao dịch ghi audit. [Schema dịch vụ](../database/migrations/20261124000000_gia_dinh_xanh_schema.sql#L92)

## Kết quả trên Supabase và điều kiện nghiệm thu

Các ca ghi thật đều **NOT RUN** trên bản sửa. Bảng so sánh đường thực thi tại commit gốc và thư mục làm việc, thử route bằng Local Store hoặc client Supabase mô phỏng. Việc từng có đường ghi trong mã gốc không xác nhận thao tác đã được nghiệm thu trên production.

| Thao tác và API | Commit gốc | thư mục làm việc, bảng và giao dịch | Local / mock / thật | Nghiệm thu và phương án |
| --- | --- | --- | --- | --- |
| Điều chỉnh trạng thái Admin · `PATCH /api/admin/bookings/:id/status` và `POST /api/rpc/admin-adjust` | RPC cũ cập nhật trực tiếp và gửi audit riêng. | Cả hai vào một service. Local Store lưu `bookings`, `history`, `audit_logs` và thông báo liên quan. Supabase 503 trước ghi. | PASS / BLOCKED xác minh / NOT RUN | **BLOCKED** · Backend/DB thêm RPC kiểm actor, điều kiện cũ, sở hữu, lịch sử và audit. |
| Lifecycle/ghi booking, history và audit | Có nhiều đường ghi liên tiếp. | Tạo booking và lifecycle thông thường vẫn có nhiều thao tác Supabase trên `bookings`, `booking_status_history`, `audit_logs` và `notifications`. | PASS luồng FR-02 / NOT RUN toàn tuyến / NOT RUN | **PARTIAL** · Backend/DB thử rollback và trạng thái trung gian trên staging. |
| Hoàn tiền hoặc đổi tiền/Worker qua Admin | RPC cho phép thay trường trực tiếp, chưa có nghiệp vụ thanh toán thật. | 503 trước ghi qua Admin adjust. `bookings` và nguồn thanh toán cần hợp đồng. | BLOCKED / BLOCKED xác minh / NOT RUN | **BLOCKED** · Team Payment định nghĩa hoàn tiền, phân công lại, idempotency và đối soát. |
| Duyệt KYC Worker · `PATCH /api/admin/kyc/:id` | Cập nhật trạng thái trực tiếp. | `worker_profiles` + `audit_logs` với điều kiện KYC cũ, update trước audit. Local có notice cùng bản chụp dữ liệu. | PASS / PASS cập nhật, lỗi audit riêng / NOT RUN | **PARTIAL** · DB đóng gói ghi audit/notice, kiểm hành vi khi audit hỏng. |
| Duyệt KYC Business · `PATCH /api/admin/businesses/:id/verify` | Có thể đổi cả active của tài khoản. | `business_profiles` + `audit_logs`, phân biệt active. Audit remote riêng. | PASS / PASS nhánh và lỗi / NOT RUN | **PARTIAL** · Staging và kiểm thông báo KYC remote. |
| Khóa/mở tài khoản thường và Business | Có toggle, có thể đổi KYC. | `users` + `audit_logs`, giữ KYC. Guard kiểm active trên route thuộc phạm vi. | PASS / PASS trước/sau, audit riêng / NOT RUN | **PARTIAL** · RPC khóa và thống nhất thu hồi session. |
| Khóa Admin khác | Toggle cũ không bảo vệ Admin cuối trong transaction. | Local kiểm tự khóa và Admin cuối. Supabase 503 trước ghi `users`. | PASS / BLOCKED xác minh / NOT RUN | **BLOCKED** · RPC khóa Admin cuối với điều kiện ghi và audit. |
| Đổi cha danh mục · `PATCH /api/admin/categories/:id` | Không có API sửa cây đầy đủ. | `service_categories`. Local chống chu trình. Remote đổi cha xác minh được nhưng trả 503. | PASS / BLOCKED xác minh / NOT RUN | **BLOCKED** · Giao dịch khóa quan hệ cây và kiểm vòng lặp. |
| Admin tạo/sửa gói dịch vụ | Gốc có POST, chưa nối sửa đầy đủ. | `services`. Remote một hàng, sửa và audit riêng. ID do DB cấp. | PASS / PASS / NOT RUN | **PARTIAL** · Nghiệm thu schema, RLS, rounding và lỗi audit. |
| Admin xóa dịch vụ | Có đường xóa, rủi ro kiểm tham chiếu và xóa rời. | Local bảo vệ `bookings`, `worker_services` và tham chiếu khác. Remote 503 trước xóa. | PASS / BLOCKED xác minh / NOT RUN | **BLOCKED** · RPC xóa/kiểm tham chiếu, đối chiếu FK. |
| Kiểm duyệt đánh giá | Có đường đổi hoặc xóa, rating có thể lệch. | `reviews`, `worker_profiles`, `audit_logs`. Remote ghi riêng và trả cờ ghi đã áp dụng khi bước tiếp theo lỗi. | PASS / PASS kèm lỗi thứ cấp / NOT RUN | **PARTIAL** · Giao dịch review, rating và audit. |
| Ticket và phản hồi | Có thread nhưng thiếu auth owner nhất quán. | `support_tickets`, `ticket_messages`, `notifications` và audit. Remote có thể đã ghi nội dung dù lỗi cập nhật tiếp. | PASS / PASS kèm các bước ghi riêng / NOT RUN | **PARTIAL** · Giao dịch và điều kiện thử lại không lặp tin. |
| Business tạo Worker | Ghi nhiều bảng, không tạo credential Supabase Auth trong luồng cũ. | Local lưu `users`, `worker_profiles`, credential băm, khu vực, link và audit. Remote 503 trước ghi. | PASS / BLOCKED xác minh / NOT RUN | **BLOCKED** · Auth provisioning và bù trừ an toàn. |
| Business khóa/mở Worker | Ghi user và KYC qua nhiều bước. | Local lưu nguồn khóa, giữ KYC và set offline. Remote 503. | PASS / BLOCKED xác minh / NOT RUN | **BLOCKED** · nguồn khóa, active, offline và audit cùng thay đổi. |
| Business thay phân công | Xóa link trước khi thêm. | Local thay nguyên tử `worker_services` và `worker_areas`. Remote 503 trước ghi. | PASS / BLOCKED xác minh / NOT RUN | **BLOCKED** · RPC thay tập, xác minh owner và điều kiện ghi. |
| Business tạo/sửa/bật/tắt dịch vụ | Có các nhánh Supabase nhưng kiểm owner/kiểm tra dữ liệu đầu vào chưa đồng đều. | `services` dùng owner và updated_at, không chặn các thao tác ghi này. `audit_logs` gửi riêng, lỗi audit không rollback dịch vụ. | PASS / PASS kèm lỗi audit / NOT RUN | **PARTIAL** · staging, quyết định đình chỉ Admin và atomic audit. |
| Thu hồi JWT | Token không thu hồi toàn hệ thống. | Kiểm `users.is_active` cho các route thuộc phạm vi. Giới hạn vẫn còn sau mở khóa. | PARTIAL / PARTIAL / NOT RUN | **PARTIAL** · Team Auth chốt revoke/rotation, verify API cũ. |

Các đường cũ bị thu hẹp gồm RPC Admin adjust, xóa dịch vụ Admin trên Supabase, khóa Admin khác và ba thao tác Worker Business. Những guard này bảo vệ dữ liệu trong khi chưa có giao dịch. Đổi cha danh mục là thao tác mở rộng chưa có ở commit gốc. Luồng Business dịch vụ giữ nhánh ghi. [Schema](DATABASE.md) · [Tóm tắt mock và kiểm thử](qa-evidence/bao-cao-kiem-thu-admin-business/results.json)

## Kết quả kiểm thử

| Nhóm | Kết quả | Môi trường và giới hạn |
| --- | ---: | --- |
| Đợt 2, 3, 4, 5 và 6 | **174/174** | 29 + 39 + 39 + 37 + 30 nhóm chạy lại sau hai bản sửa đợt kiểm tra trước bàn giao. |
| đợt kiểm tra trước bàn giao · browser và HTTP | **14/14** | 7 nhóm ID số và 7 nhóm UUID, Chrome 158. |
| đợt kiểm tra trước bàn giao · Supabase mô phỏng | **2/2** | Cả hai API điều chỉnh Admin và phiên Admin đã khóa. |
| **Tổng tập trung** | **190/190** | Không bao gồm các bộ kiểm thử toàn dự án. |
| Lint | PASS | `npm.cmd run lint` và `node --check` cho 35 file JavaScript thay đổi. |

| bộ kiểm thử | Base chạy lại | đợt kiểm tra trước bàn giao | Ghi chú |
| --- | ---: | ---: | --- |
| Unit đầy đủ | 25/25 | 25/25 | Khớp lịch sử. |
| Integration đầy đủ | 11/12 | 10/12 | INT-11 đổi do auth thread, INT-10 thất bại cả hai. |
| API đầy đủ | 24/29 | 23/30 | Hai ca cũ đổi kết quả, thêm một ca B2B2C đạt. |
| E2E đầy đủ | 3/4 | 3/4 | Chạy Chrome với cấu hình tương thích. E2E-2 lỗi hàm wizard cũ. |
| Integration bộ lọc baseline | 5/5 | 5/5 | Base lịch sử 4/5. Dữ liệu mẫu giờ hẹn tương đối với thời điểm chạy. |
| API bộ lọc baseline | 16/21 | 15/21 | Giữ ca B2B2C gốc trong thống kê. |
| **Tổng bộ lọc baseline** | **49/55** | **48/55** | Base lịch sử và đợt 6 đều 48/55. |

So sánh 71 test riêng ở bộ kiểm thử đầy đủ có 60 PASS → PASS, 7 FAIL → FAIL, 3 PASS → FAIL và 1 test mới PASS. Không có ca FAIL → PASS trong lượt so sánh trực tiếp, skip hay cancelled. Kết quả ghi exit code, tên, vị trí assertion và lệnh chạy. Loopback test xác minh PID, backend mode `local_sql_store` và file `backend/data/local-db.json` của từng bản sao. Bộ kiểm thử dùng cổng 3000 chạy tuần tự với dữ liệu cô lập. [Bảng từng test](qa-evidence/bao-cao-kiem-thu-admin-business/test-matrix.md) · [Kết quả JSON](qa-evidence/bao-cao-kiem-thu-admin-business/results.json)

### Ba thay đổi kết quả đã xác minh

| Ca | Base → Final | Đối chiếu quy tắc API |
| --- | --- | --- |
| INT-11 thread GET | PASS → 401 tại assertion đợi 200. | GET ẩn danh hiện cần xác thực. FR-04 thử chủ phiếu, Admin, người khác và ẩn danh. [Integration](../test/integration.test.js#L553) |
| API Support Ticket Messages POST | PASS → 401 tại assertion đợi 201. | POST ẩn danh bị từ chối. FR-04 xác nhận chủ phiếu đọc/gửi công khai, Admin ghi nội bộ, vai trò ngoài phiếu 403. [API test](../test/api.test.js#L483) |
| B2B2C Workflow gốc | PASS → 404 ở tạo dịch vụ, assertion đợi 201. | Seed Local hiện có danh mục 1 và 2, dữ liệu mẫu chọn ID 3. Trên đợt 5, tạo dịch vụ còn chấp nhận danh mục thiếu và bước tạo Worker thiếu mật khẩu nhận 400. Dữ liệu mẫu còn gán dịch vụ vừa tắt. Giữ nguyên test gốc. Ca bổ sung đọc danh mục active, kiểm 400 và 409, xác nhận không có tài khoản hoặc link mồ côi rồi đi hết luồng gồm ảnh phiếu. [Test gốc](../test/api.test.js#L689) · [Assertion](../test/api.test.js#L747) · [Ca bổ sung](../test/api.test.js#L805) |

Các ca FAIL → FAIL gồm INT-10 direct booking, E2E-2, tạo booking/history, RPC chuyển trạng thái phụ thuộc booking tạo thất bại, reverse geocoding, broadcast thiếu `scheduled_time` và double-booking dừng ở điều kiện Worker trước bước kiểm trùng lịch. [Bảng thất bại](qa-evidence/bao-cao-kiem-thu-admin-business/test-matrix.md)

### Kiểm thử giữa các tài khoản và trên giao diện

| Nhóm | Bằng chứng mới |
| --- | --- |
| FR-01 | Admin xác minh Business, Business tạo Worker pending/offline, Admin duyệt Worker, Business phân công, Worker đăng nhập và chỉ đọc phân công của mình. |
| FR-02 | Tạo và phân công gói, Customer đặt, Worker nhận/bắt đầu/hoàn thành, Customer xác nhận thanh toán **Local Store**, KPI Business đọc lại và cộng booking. Tiến trình mới đọc được dữ liệu đã ghi. |
| FR-03 | Khóa Business và Worker giới hạn route trong phiên cũ. Mở khóa khôi phục đăng nhập/quyền đã kiểm. KYC Worker giữ nguyên, Worker vẫn offline. |
| FR-04 | Chủ phiếu tạo, Admin xem/trả lời/cập nhật, chủ phiếu đọc được nội dung công khai, người ngoài và yêu cầu ẩn danh bị từ chối, nội dung lưu qua tiến trình đọc mới. |
| FR-05 | Điều chỉnh đơn **chưa thanh toán** qua API Admin, reload/mở drawer, truy lại trạng thái, lịch sử và audit sau khởi động lại. Ghi tài chính qua RPC cũ bị chặn. |
| FR-06 | Role Admin, Business A/B, Worker và Customer không đọc/ghi vượt phạm vi thử. Xác nhận hành vi ẩn dịch vụ hiện tại và bảo toàn liên kết, booking. |
| FR-07 | Chrome desktop 1440 px, tablet 768 px và mobile 390 px. Kiểm 3.1–3.9 và 4.1–4.5 theo hạng mục, các tab Users, Review/Audit, Ticket, Crashlytics, Analytics. Đo document/modal ở các viewport, không phát hiện tràn ngang ở mẫu đo hoặc lỗi JavaScript mới. Bộ lọc, pending, giữ form, reload và đổi phiên có bằng chứng từ đợt 2–6 chạy lại. Gói QA chứa ảnh dữ liệu mẫu trước/sau theo danh mục trong JSON. |

## Git và phạm vi tích hợp

`git fetch origin` thành công. `origin/main` là `183fb005bc0d82ad6626d6ca21a8785a9bd84837`, tiến 8 commit qua 22 file. Không merge, rebase hoặc cherry-pick. Có 10 file trùng phạm vi. Nhóm xác thực nên review trước các thay đổi ở `backend/routes/authRoutes.js` và `public/js/portals/auth.js`. Nhóm Worker nên review `backend/routes/workerRoutes.js`, `backend/services/dispatchService.js` và `public/js/portals/worker.js` vì main thêm lịch, logic tránh trùng, khu vực và bản đồ. Năm file còn lại là `public/js/core/router.js`, `public/js/core/state.js`, `public/js/portals/admin.js`, `public/js/portals/business.js` và `public/js/portals/customer.js`, liên quan theme, điều hướng, dashboard, bản đồ theo dõi và profile. Main còn thay đổi test Integration/Unit, CSS và các module calendar/area mới, cần chạy lại sau tích hợp. [Danh sách file và hash](qa-evidence/bao-cao-kiem-thu-admin-business/results.json)

`git diff HEAD --stat` cho 29 file tracked, 2.923 dòng thêm và 3.359 dòng xóa. Phần tracked bao gồm audit Issue #15 đã có trong thư mục làm việc từ đợt 1. Các file chưa theo dõi gồm 8 service backend, báo cáo và evidence đã kiểm nguồn. Manifest/gói Git summary liệt kê đủ đường dẫn và phần loại trừ. `package.json`, lockfile và migration giữ theo commit gốc. Git index không có bản ghi stage mới.

## Quyết định bàn giao

| Mốc | Quyết định | Điều kiện |
| --- | --- | --- |
| Rà soát mã nguồn độc lập | **Có thể thực hiện** | Gói bàn giao có mã nguồn, bản vá, kết quả kiểm thử và danh sách tệp. |
| Commit bản chốt trên nhánh tính năng | **Chưa đủ điều kiện** | Hoàn tất rà soát độc lập, thống nhất kỳ vọng cho ba ca có thay đổi quy tắc API và kiểm tra xung đột với nhánh main. |
| Mở yêu cầu gộp mã | **Có thể mở bản nháp** | Ghi rõ các phần còn vướng, giới hạn của dữ liệu mô phỏng và các ca còn thất bại. |
| Gộp vào main | **Chưa đủ điều kiện** | Nhóm backend và cơ sở dữ liệu xử lý các luồng ghi Supabase chính. Nhóm phụ trách xác thực và thanh toán rà các API cũ. Trưởng nhóm thống nhất quyền đình chỉ dịch vụ và các tệp thay đổi trùng với main. |
| Triển khai bản thật | **Chưa đủ điều kiện** | Kiểm thử trên Supabase staging có dữ liệu và cấu trúc bảng tương đương. Cần xác nhận nhật ký, hoàn tác khi ghi lỗi, quyền truy cập và các luồng đầu cuối. |

## Bảo toàn dữ liệu

Tại thời điểm chạy kiểm thử, SHA-256 của Local Store chính trước và sau đều là `BC48E14F2127A00B3682F0ED7101B641E96BDA2FF936A88CC5700411208E468F`. Mã băm của 15 báo cáo và tệp bằng chứng từ sáu đợt đầu cũng khớp. Mã ứng dụng, tệp kiểm thử và cấu trúc cơ sở dữ liệu trong ZIP được đối chiếu với bản dùng để chạy. Gói bàn giao đã loại cơ sở dữ liệu đang dùng, biến môi trường thật, bộ nhớ đệm, ảnh lịch sử chưa rõ phạm vi chia sẻ và dữ liệu kiểm thử gốc từ bản triển khai. [Đối chiếu SHA-256](qa-evidence/bao-cao-kiem-thu-admin-business/results.json)

Patch bao phủ **50 trong 54 file** thay đổi hoặc chưa theo dõi. Bốn mục loại do bảo mật gồm diff gốc của `docs/QA_AUDIT_REPORT.md` chứa chi tiết đường dẫn máy cục bộ, hai ảnh audit cũ và JSON production gốc. ZIP bằng chứng có báo cáo Issue #15 đã làm sạch và bản tóm tắt kết quả Vercel. Source ZIP giữ mail dữ liệu mẫu tổng hợp, che thông tin liên hệ trong tài liệu/ví dụ. Chuỗi liên hệ geocoding trong `backend/services/geoService.js` của bản bàn giao dùng địa chỉ mẫu, là ngoại lệ duy nhất trong bộ file app/test/schema được băm. thư mục làm việc và bản chụp dữ liệu kiểm thử giữ nguyên chuỗi gốc.

## Đối chiếu 40 hạng mục kiểm thử

Kết quả trong phạm vi đã kiểm gồm **1 BLOCKED, 1 NOT IMPLEMENTED, 26 PARTIAL, 12 PASS**. Kết quả Local Store và Supabase mô phỏng được ghi riêng trong bảng. Các cột Supabase thật giữ trạng thái lịch sử đợt 1 khi có bằng chứng, còn bản chụp dữ liệu đợt kiểm tra trước bàn giao là NOT RUN. Mã FR là nhóm kiểm mới, mã đợt 2–6 là nhóm đã chạy lại.

| Mã và chức năng | Audit gốc | Thay đổi đợt 2–6 | File hoặc API | Hiện tại | Local số | UUID | Supabase mock | Supabase thật và phần còn lại | Đối chiếu đợt kiểm tra trước bàn giao |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A01 · Đăng nhập Admin | PASS | Đạt từ P1, hồi quy đợt 2–6 | `POST /api/auth/login` | PASS | PASS | PASS | PASS | P1 PASS đọc phiên · P7 NOT RUN | P2 chạy lại, FR-07 |
| A02 · Dashboard Admin | PARTIAL | P3 sửa cộng tiền và lọc/tìm, thiếu đồ thị sáu tháng và bản đồ nhiệt | [Admin 3.1](../public/js/portals/admin.js#L35) | PARTIAL | PARTIAL | PARTIAL | NOT RUN KPI Admin | P1 PASS đọc màn · P7 NOT RUN | P3 chạy lại, FR-07 |
| A03 · Drawer và lịch sử | PARTIAL | P3 đọc đúng booking, history, trước/sau và actor | `GET /api/bookings/:id` | PASS | PASS | PASS | PASS đọc P3-M01–02 | P1 PASS đọc · P7 NOT RUN | P3 chạy lại, FR-05/07 |
| A04 · Điều phối trạng thái | LOCAL ONLY | P3 thay thay đổi local ảo bằng ghi hợp lệ cùng history/audit | `PATCH /api/admin/bookings/:id/status` | PARTIAL | PASS | PASS | BLOCKED, kiểm 503 | P7 NOT RUN · RPC nguyên tử | đợt kiểm tra trước bàn giao gom cả RPC cũ về cùng guard. FR-05, FR-M01–02 |
| A05 · Điều chỉnh tài chính/hoàn tiền | NOT IMPLEMENTED | P3 chặn hành động cần thanh toán khi thiếu quy tắc API | [Booking service](../backend/services/bookingService.js#L40) | BLOCKED | BLOCKED nghiệp vụ hoàn | BLOCKED | BLOCKED | P7 NOT RUN · hoàn tiền thực và đối soát | đợt kiểm tra trước bàn giao chặn RPC cũ ghi tiền hoặc đổi Worker khi thiếu quy tắc API. FR-05, FR-M02 |
| A06 · Danh mục cha và trạng thái | LOCAL ONLY | P4 tạo/sửa/bật/tắt, chống vòng lặp | `POST/PATCH /api/admin/categories` | PARTIAL | PASS | PASS | PASS tạo, BLOCKED đổi cha | P1 PASS mở màn · P7 NOT RUN · RPC và quy tắc API xóa danh mục | P4 chạy lại, FR-07 |
| A07 · Admin tạo/sửa dịch vụ | LOCAL ONLY | P4 chuyển form dùng API, validate giá/thời lượng | `POST/PATCH /api/admin/services` | PASS | PASS | PASS | PASS P4-M02 | P1 PASS mở modal · P7 NOT RUN ghi | P4 chạy lại, FR-07 |
| A08 · Admin bật/tắt và xóa | PARTIAL | P2 sửa UUID, P4 kiểm tham chiếu, P6 đối chiếu quyền ẩn gói Business | `PATCH /api/admin/services/:id/toggle`, `DELETE /api/admin/services/:id` | PARTIAL | PASS | PASS | PASS toggle, BLOCKED xóa | P7 NOT RUN · RPC xóa và chính sách cấm mở lại | P4 chạy lại, FR-06 |
| A09 · Danh sách và chi tiết KYC Business | PARTIAL | P2 nối hồ sơ đúng ID, tìm/lọc KYC nâng cao còn mở | [Admin 3.3](../public/js/portals/admin.js#L264) | PARTIAL | PASS danh sách/chi tiết | PASS danh sách/chi tiết | PASS đọc P2 | P1 PARTIAL · P7 NOT RUN | P2 chạy lại, FR-01/07 |
| A10 · Duyệt, từ chối, khóa Business | PARTIAL | P3 giữ KYC và trạng thái tài khoản độc lập | `PATCH /api/admin/businesses/:id/{verify,toggle-active}` | PARTIAL | PASS | PASS | PASS, audit tách | P7 NOT RUN · audit staging | FR-01/03, P3-M04/06 |
| A11 · Hồ sơ và KYC Worker | PARTIAL | P2 nối modal, P3 kiểm điều kiện thật và đọc lại | `PATCH /api/admin/kyc/:id` | PARTIAL | PASS | PASS | PASS, audit tách | P1 PARTIAL · P7 NOT RUN ghi | FR-01, FR-07 |
| A12 · Users và khóa/mở | PARTIAL | P4 thêm tìm/lọc, guard Admin cuối và xác nhận | `PATCH /api/admin/users/:id/toggle-active` | PARTIAL | PASS | PASS | BLOCKED khóa Admin | P1 PARTIAL đọc · P7 NOT RUN · RPC | FR-05, P4 chạy lại |
| A13 · Moderation review | PARTIAL | P4 thêm ẩn/khôi phục, tính lại rating | `PATCH /api/admin/reviews/:id/moderate` | PARTIAL | PASS | PASS | PASS luồng ghi, còn lỗi rating thứ cấp | P7 NOT RUN · xác minh nhất quán | P4 chạy lại |
| A14 · Ticket và tin nhắn | PARTIAL | P4 thêm trả lời/ghi chú, lọc và xác thực đúng người | `GET/POST /api/tickets/:id/messages` | PARTIAL | PASS quy tắc API mới | PASS quy tắc API mới | PASS quyền/ghi | P1 PARTIAL đọc · P7 NOT RUN · 2 test cũ vướng auth | đợt kiểm tra trước bàn giao sửa tạo mới trong Local Store có UUID. FR-04/07, IN-11/API thread |
| A15 · Audit Log | PARTIAL | Đợt 3–4 cập nhật theo server và actor, còn nguy cơ ghi rời | [Audit service](../backend/services/auditService.js) | PARTIAL | PASS | PASS | PARTIAL, lỗi audit đã tái hiện | P1 PARTIAL có màn, 0 log · P7 NOT RUN | FR-05, P4 chạy lại |
| A16 · Crashlytics/Analytics | PARTIAL | P4 phân biệt nguồn và loại mẫu khỏi KPI | `GET /api/admin/monitoring/errors`, `/api/admin/analytics/summary` | PARTIAL | PASS thu thập thử | PASS thu thập thử | PASS P4-M07 | P1 PARTIAL đọc · P7 NOT RUN · GA4/Sentry và crash-free | FR-07, P4-M07 |
| A17 · Địa giới 3.9 | NOT IMPLEMENTED | Đặc tả thiếu màn/quy tắc API ghi, giữ theo P4 | [Đặc tả](TAI_LIEU_DAC_TA_GIAO_DIEN_34_MAN_HINH.md) | NOT IMPLEMENTED | NOT RUN | NOT RUN | NOT RUN | P7 NOT RUN · chốt scope | Đặc tả và source |
| A18 · RBAC và phiên khóa | PARTIAL | Đợt 3–5 guard current account, token chưa thu hồi toàn hệ thống | [Auth](../backend/middleware/auth.js#L191) | PARTIAL | PASS các route đã thử | PASS các route đã thử | PASS guard | P7 NOT RUN · Issue #9, #12 | FR-03/05/06 |
| A19 · UUID Admin | FAIL | Đợt 2–4 sửa ID ép số, handler và route chọn bản ghi | [Admin routes](../backend/routes/adminRoutes.js) | PASS | PASS | PASS | PASS các ca đã chạy | P1 có ca lỗi UI · P7 NOT RUN ghi | Đợt 2–4 chạy lại, FR-01/05/07 |
| B01 · Đăng ký/đăng nhập Business | PASS | P1 đọc được, P6 B2B2C chạy đăng ký, onboarding và Admin duyệt | `POST /api/onboarding/business`, `/api/auth/login` | PARTIAL | PASS | PASS login | PASS login mock | P1 PASS login · P7 NOT RUN onboarding · Issue #12 | B2B2C bổ sung, FR-01 |
| B02 · KPI Business | PARTIAL | P2 scope, P5 Worker, P6 dịch vụ/đơn/doanh thu | [4.1](../public/js/portals/business.js#L50) | PASS KPI đã nêu | PASS | PASS | PASS scope/phân trang | P7 NOT RUN · chốt KPI kế toán nếu cần | FR-02, P6 chạy lại |
| B03 · Owner theo phiên | PARTIAL | P2 sửa bootstrap, đợt 5–6 kiểm tài nguyên ghi | `GET /api/bootstrap?scope=business` | PASS theo phạm vi đã thử | PASS | PASS | PASS | P1 PARTIAL scope · P7 NOT RUN | FR-06, P2/P5/P6 |
| B04 · Danh sách và tìm Worker | PARTIAL | P2 sửa lookup, P5 thêm bộ lọc và tổng | [4.2](../public/js/portals/business.js#L267) | PASS | PASS | PASS | PASS scope | P1 FAIL · P7 NOT RUN | P2/P5, FR-07 |
| B05 · Tạo Worker | FAIL | P2 sửa modal, P5 băm mật khẩu và ghi đủ liên kết, P6 B2B2C | `POST /api/business/workers` | PARTIAL | PASS | PASS | BLOCKED ghi | P1 FAIL mở modal · P7 NOT RUN · Auth/transaction | FR-01, B2B2C bổ sung |
| B06 · Khóa/mở Worker | PARTIAL | P5 giữ KYC và ưu tiên khóa Admin | `PATCH /api/business/workers/:id/toggle-ban` | PARTIAL | PASS | PASS | BLOCKED ghi | P7 NOT RUN · nguồn khóa Supabase | FR-03, P5-M04 |
| B07 · Phân công dịch vụ | PARTIAL | P5 thay tập an toàn, P6 đối chiếu gói tắt | `PUT /api/business/workers/:id/services` | PARTIAL | PASS | PASS | BLOCKED ghi | P7 NOT RUN · RPC thay tập | FR-01/02/06, P5-M03 |
| B08 · Tạo/sửa dịch vụ Business | FAIL | P6 validate schema, chống ghi đè và đọc lại | `POST/PUT /api/business/services` | PASS trong dữ liệu mẫu | PASS | PASS | PASS ghi, audit tách | P1 FAIL đường ghi · P7 NOT RUN | FR-02, P6-M01–04 |
| B09 · Bật/tắt dịch vụ | FAIL | P6 xác nhận server và tác động booking, giữ history | `PATCH /api/business/services/:id/toggle` | PARTIAL | PASS | PASS | PASS, chưa có lệnh cấm bán riêng | P1 FAIL · P7 NOT RUN · chính sách Admin | FR-06, P6-08/09/11, P6-M06 |
| B10 · UUID Business | FAIL | P2 sửa đọc, P5 Worker, P6 sửa và toggle ID hiện hữu | [Business catalog](../backend/services/businessCatalogService.js) | PASS trong dữ liệu mẫu | PASS | PASS | PASS theo ca đã chạy | P7 NOT RUN kiểu ID staging | P5/P6 UUID, FR UUID |
| B11 · Pending, đổi phiên, đồng bộ | PARTIAL | Đợt 2–6 bỏ phản hồi cũ, thử lại GET và đọc liên vai trò | [Mutations](../public/js/portals/business.js#L622) | PARTIAL | PASS | PASS | PASS nhóm mô phỏng | P7 NOT RUN · staging/thu hồi token | Đợt 2–6 chạy lại, FR-03/07 |
| V01 · Phiên Admin/Business/Worker | PASS | P1 xác minh trên bản đã triển khai, đợt 2–6 chạy dữ liệu mẫu | `POST /api/auth/login` | PASS trong dữ liệu mẫu | PASS | PASS | PASS scope | P1 PASS · P7 NOT RUN | P2 mô phỏng, FR-07 |
| V02 · Admin Dashboard/drawer | PASS | P3 sửa KPI/drawer và history | `GET /api/bookings/:id` | PARTIAL | PASS luồng đọc | PASS luồng đọc | PASS API detail | P1 PASS đọc · P7 NOT RUN, KPI nâng cao còn mở | FR-05/07, P3 |
| V03 · Catalog Admin | PASS | P4 CRUD có giới hạn | `/api/admin/categories`, `/api/admin/services` | PARTIAL | PASS | PASS | PARTIAL đổi cha/xóa | P1 PASS đọc · P7 NOT RUN ghi | P4, FR-07 |
| V04 · Admin KYC | PARTIAL | P2 thêm điểm vào Worker, P3 xử lý ghi | `/api/admin/kyc/:id` | PARTIAL | PASS | PASS | PASS các ca KYC | P1 PARTIAL · P7 NOT RUN | FR-01/07 |
| V05 · Users/review/ticket/audit/telemetry | PARTIAL | P4 hoàn thiện thao tác và nguồn dữ liệu | [Admin portal](../public/js/portals/admin.js) | PARTIAL | PASS nhóm chính | PASS nhóm chính | PARTIAL audit và khóa Admin | P1 PARTIAL đọc · P7 NOT RUN | FR-04/05/07, P4 |
| V06 · Nhân viên đúng công ty | FAIL · P1 | P2 sửa scope từ user sang doanh nghiệp, P5 lọc danh sách | `GET /api/bootstrap?scope=business` | PASS trong dữ liệu mẫu | PASS | PASS | PASS | P1 FAIL · P7 NOT RUN | P2/P5, FR-07 |
| V07 · Modal thêm Worker | FAIL · P1 | P2 sửa lỗi Icons, P5 hoàn thiện tạo | [4.4](../public/js/portals/business.js#L473) | PARTIAL | PASS | PASS | PASS mở / BLOCKED tạo | P1 FAIL · P7 NOT RUN | FR-01/07, P5 |
| V08 · Danh sách/modal dịch vụ | PARTIAL | P2 scope/UUID, P6 thêm/sửa/bật/tắt | [4.3 và 4.5](../public/js/portals/business.js#L390) | PASS trong dữ liệu mẫu | PASS | PASS | PASS ca ghi/đọc API | P1 PARTIAL · P7 NOT RUN | FR-02/07, P6 |
| V09 · Worker việc/năng lực | PASS | P5 đọc riêng phân công, P6 kiểm gói inactive | `GET /api/worker/jobs`, `/api/worker/assigned-services` | PARTIAL | PASS | PASS | PASS đọc phân công | P1 PASS đọc · P7 NOT RUN | FR-01/02/03, P6 |
| V10 · Scope Business/Worker | PARTIAL · P0 | P2 giới hạn Business, P5 thêm API riêng cho Worker | `GET /api/bootstrap?scope=business` | PARTIAL | PASS Business và API Worker riêng | PASS phạm vi tương ứng | PASS ca riêng | P1 PARTIAL · P7 NOT RUN · bootstrap Worker Issue #9 | FR-01/06, P2/P5 |
