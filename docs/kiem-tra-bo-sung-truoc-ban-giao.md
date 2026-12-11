# Kiểm tra bổ sung trước bàn giao

Đợt kiểm tra bổ sung ngày 11/12/2026 tập trung vào ba phần còn vướng sau báo cáo tổng hợp: quyền tạo phiếu hỗ trợ, phân công dịch vụ cho Worker và cách báo lỗi khi dữ liệu đã lưu nhưng nhật ký hoặc thông báo chưa ghi được. Nhánh `feat/hai-admin-business`, commit gốc `6186aeda7a66da170ee7182e41710efc7e27defb`.

Ở bản bàn giao trước, kết quả kiểm tra độc lập ghi nhận 50 tệp trong bản vá đã được đối chiếu, 52 tệp JavaScript hợp lệ về cú pháp và 12 ca kiểm thử đơn vị giao diện đạt. Bảng bên dưới ghi kết quả chạy lại sau đợt sửa bổ sung.

[Báo cáo tổng hợp kiểm thử](bao-cao-kiem-thu-admin-business.md) · [Bảng đối chiếu từng ca trước đợt sửa bổ sung](qa-evidence/bao-cao-kiem-thu-admin-business/test-matrix.md)

Ba thao tác tạo, khóa/mở và thay phân công Worker vẫn trả 503 trên Supabase. Hai đường chỉnh trạng thái đơn của Admin cũng cần giao dịch cơ sở dữ liệu. Đợt này chạy Chrome, API qua Local Store và các ca Supabase mô phỏng. Chưa có kết quả kiểm thử trên Supabase thật.

## Các vấn đề đã xác minh

| Phát hiện | Kết luận và cách xử lý |
| --- | --- |
| Ba API quản lý Worker trả 503 trên Supabase | Bản mô phỏng cho thấy cả ba API dừng trước khi ghi. Giữ cách xử lý này trong lúc chờ phương án giao dịch. [Quản lý Worker](../backend/services/businessStaffService.js) |
| Admin chưa thể chỉnh trạng thái đơn trên Supabase | `PATCH /api/admin/bookings/:id/status` và `POST /api/rpc/admin-adjust` dùng chung phần kiểm tra và cùng trả `ADMIN_TRANSITION_TRANSACTION_REQUIRED`. RPC cũ tiếp tục từ chối đổi Worker hoặc thay dữ liệu thanh toán. [Xử lý đơn hàng](../backend/services/bookingService.js#L40) |
| Dữ liệu lưu thành công nhưng nhật ký lỗi | Trước khi sửa, `saveChange()` trả 500 kèm `write_applied`, còn API dịch vụ Business có thể trả `200/201`. API dịch vụ nay trả 500 kèm bản ghi đã lưu. Giao diện đọc lại dữ liệu và giữ cảnh báo nếu nhật ký chưa ghi được. [API dịch vụ](../backend/services/businessCatalogService.js#L77) · [Form Business](../public/js/portals/business.js#L622) |
| Nhánh Supabase bỏ qua thông báo KYC | Local Store vốn ghi thông báo từ `notice`. Đặc tả FR-NOT-001 yêu cầu thông báo khi duyệt Worker. Nhánh Supabase nay thực hiện cả ghi nhật ký lẫn gửi thông báo cho Worker và Business, đồng thời báo rõ bước nào lỗi. [FR-NOT-001](diagrams/plantuml-simple/SD-11-admin-approval-audit.puml#L55) · [Xác minh hồ sơ](../backend/services/adminKycService.js#L7) · [Ghi nhật ký và thông báo](../backend/services/auditService.js#L72) |
| Business có thể mở lại dịch vụ Admin vừa ẩn | Yêu cầu mở dùng phiên bản cũ trả 409. Nếu doanh nghiệp đọc trạng thái mới rồi gửi lại lệnh mở, API trả 200. Giữ quy tắc hiện tại trong lúc chờ nhóm thống nhất cách đình chỉ dịch vụ. [Danh mục Admin](../backend/services/adminCatalogService.js#L136) · [Danh mục Business](../backend/services/businessCatalogService.js#L122) |
| API tạo phiếu nhận tùy ý chủ phiếu từ client | Cách cũ đọc `user_id` từ dữ liệu gửi lên và có ID mặc định trên Local Store. Theo quy ước API, người gửi phải có Bearer token. Backend nay lấy chủ phiếu từ phiên. Form của Customer và Worker gửi theo quy tắc này. [Quy ước API](SERVICES.md#L162) · [Tạo phiếu](../backend/services/ticketThreadService.js#L29) |
| Đổi phân công có thể xóa liên kết ngoài quyền | Bộ dữ liệu có cả gói hệ thống và liên kết cũ giữa hai doanh nghiệp. Lệnh trước đây xóa toàn bộ liên kết dù chỉ kiểm phần thuộc doanh nghiệp. Bản sửa giới hạn phần thay thế theo đúng quyền, kể cả khi doanh nghiệp bỏ hết phân công của mình. [Thay phân công](../backend/services/businessStaffService.js#L242) |

## Những thao tác Supabase chưa nghiệm thu

Bảng dưới đây đối chiếu với commit `6186aed`. Cột kết quả hiện tại dựa trên kiểm thử mô phỏng. Với cách ghi nhiều bước trong mã gốc, lỗi ở một bước có thể để lại dữ liệu ghi dở.

| API | Trước sửa trên commit gốc | Hiện tại và trở ngại | Phương án kỹ thuật | Điều kiện nghiệm thu |
| --- | --- | --- | --- | --- |
| `POST /api/business/workers` | Tạo `users` và `worker_profiles` qua nhiều yêu cầu, ghi `worker_services`, `worker_areas` và audit riêng. Luồng đó không cấp credential Supabase Auth. | `503 STAFF_TRANSACTION_REQUIRED`. Cần cấp Auth cùng owner, profile và liên kết. Auth Admin API và transaction PostgreSQL không chung ranh giới rollback. | Dùng quy trình cấp tài khoản có idempotency key theo Business. Đăng ký trạng thái provisioning và xác minh role/owner, uniqueness, dịch vụ/khu vực. Gọi Supabase Auth với service role ở backend. Dùng RPC lưu user/profile/links/audit cùng transaction. Giữ quyền đăng nhập nghiệp vụ ở trạng thái chờ đến khi hồ sơ hoàn tất. Nếu lỗi, đối chiếu operation ID trước khi bù trừ, chỉ xóa đối tượng do chính lần cấp đó tạo. Lưu trạng thái cần đối soát khi chưa xác định được kết quả hoặc bù trừ lỗi. | Thử lỗi ở Auth, ghi hồ sơ, links và audit, timeout sau ghi và bù trừ lỗi. thử lại phải trở về cùng tài khoản hợp lệ hoặc trạng thái có thể xử lý, tránh tài khoản mồ côi, liên kết dở dang và xóa nhầm tài khoản legacy. Kiểm KYC pending, Worker offline và đăng nhập đúng sau khi cấp xong. |
| `PATCH /api/business/workers/:id/toggle-ban` | Thay `users.is_active` và KYC Worker qua các bước riêng. | `503 STAFF_TRANSACTION_REQUIRED`. Cần đồng bộ tài khoản, hiện diện online, nguồn khóa và audit. | RPC khóa row user và Worker, xác minh actor/doanh nghiệp, so sánh active dự kiến, lưu nguồn khóa và đặt offline khi khóa. Chỉ Business áp khóa được gỡ khóa đó. Giữ quyền ưu tiên Admin và KYC. Audit cùng giao dịch. | Thử Admin tiếp quản khóa, giữ KYC/booking, phiên cũ bị chặn, hai thao tác khóa cạnh tranh và rollback lỗi audit. |
| `PUT /api/business/workers/:id/services` | Xóa tập `worker_services`/`worker_areas` rồi chèn lại. Lỗi giữa hai bước có thể mất link cũ. | `503 STAFF_TRANSACTION_REQUIRED`. Scope đổi gói Local Store đã được sửa. | RPC khóa Worker và kiểm `business_id` hiện tại, đối chiếu tập được quản lý, kiểm lại danh mục/dịch vụ active, thay duy nhất các link thuộc quyền, bảo toàn link hệ thống/legacy. Ghi khu vực được yêu cầu và audit trong cùng giao dịch. | Hai writer với cùng tập dự kiến, chuyển Worker trong lúc ghi, dịch vụ vừa tắt, bỏ hết tập quản lý và lỗi insert/audit. Không làm mất link ngoài phạm vi. |
| `PATCH /api/admin/bookings/:id/status` và `POST /api/rpc/admin-adjust` | RPC cũ ghi booking trực tiếp, history/audit không cùng giao dịch. API PATCH chuyên biệt là bổ sung trên feature. | `503 ADMIN_TRANSITION_TRANSACTION_REQUIRED` khi yêu cầu chuyển trạng thái hợp lệ trên Supabase. Local dùng bản chụp dữ liệu cho `bookings`, `booking_status_history`, `audit_logs` và thông báo hoàn thành. | Kiểm Admin active từ phiên ở server, RPC backend-only kiểm lại actor và khóa booking. So sánh trạng thái dự kiến, kiểm state machine, Worker/dịch vụ/lịch và điều kiện thanh toán. Ghi booking, history, audit, và thông báo hoặc outbox bắt buộc trong transaction. Rollback nếu bước bắt buộc lỗi. | Thử Admin bị khóa, chuyển sai, phiên bản cũ, Worker không đủ điều kiện, đơn đã thanh toán, xung đột và lỗi từng bảng. Đối chiếu actor, từ → đến, lý do, thời điểm và một audit cho một yêu cầu. |

Điều chỉnh tiền và hoàn tiền cần quy tắc API với nhóm Payment. Không dùng RPC thay trường thanh toán để thay thế nghiệp vụ hoàn tiền. [API booking](BOOKING_API_CONTRACT.md) · [Schema](DATABASE.md) · [Issue #13](https://github.com/24520460/giadinhxanh/issues/13)

### Đối chiếu luồng tạo Worker trên nhánh main

`origin/main` sau fetch là `0a5ea9f9df03e9b31259d61c7f5845aaf5929b97`. Có ba commit mới kể từ mốc đợt kiểm tra trước bàn giao là `eab27dd`, `1d9959e` và `0a5ea9f`. Hai commit đầu bổ sung tạo Supabase Auth, ghép lại tài khoản legacy qua kiểm tra Auth, ghi bảng nghiệp vụ và bù trừ bằng xóa app/Auth nếu gặp lỗi. Đó là phần cần đối chiếu để tránh làm trùng. Trong mã main đã đọc, các phép ghi vẫn tuần tự, dọn bản ghi cấp dở lỗi được ghi log và chưa có trạng thái đối soát được lưu lại. Audit vẫn gửi riêng. Cần review thử lại sau timeout, kiểm chủ sở hữu hồ sơ khôi phục, thất bại dọn bản ghi cấp dở và schema triển khai trước khi giữ hoặc thay đổi vướng mắc. [Provisioning trên main](https://github.com/24520460/giadinhxanh/blob/0a5ea9f9df03e9b31259d61c7f5845aaf5929b97/backend/services/businessStaff.js)

## Nhật ký, thông báo và cách báo lỗi ghi một phần

| Kết quả | Phản hồi và giao diện |
| --- | --- |
| Lỗi ghi dữ liệu chính | 500 và không có `write_applied`. Giữ bản nháp để user quyết định thử lại. |
| Ghi chính đã xong, lỗi audit | 500 `AUDIT_WRITE_FAILED`, `write_applied:true` và `audit_status:failed`. Ghi dịch vụ Business trả thêm hàng đã lưu để xác nhận bằng GET. |
| Ghi chính đã xong, lỗi notice | 500 `NOTIFICATION_WRITE_FAILED`, `write_applied:true`, `notification_status:failed` và tình trạng audit tương ứng. Nếu cả hai lỗi, `audit_status` và `notification_status` đều là `failed`. |
| Máy chủ báo đã ghi nhưng lần đọc lại lỗi | Cảnh báo giữ nguyên. Nút thử lại chỉ đọc scope hiện tại. Khi đọc xong, màn hình phản ánh hàng đã lưu, giữ cảnh báo và không báo thành công toàn diện. Điều khiển ghi cũ bị khóa. |

Hai bước audit và notice được thực hiện riêng sau dữ liệu chính. `strict:true` chỉ làm lỗi audit có thể quan sát được. Mock xác nhận click thử lại trong form không tạo bản ghi trùng. Lệnh toggle có `expected_updated_at`/`expected_is_active` lặp lại nhận 409. API cũ gửi lệnh đảo trạng thái thiếu điều kiện hoặc một POST mới từ form mới vẫn có thể gửi thêm lần ghi. Xử lý mất biên nhận mạng và thử lại từ phiên khác cần idempotency ở backend. Phương án lâu dài là ghi dữ liệu bắt buộc và audit trong một transaction. Thông báo có thể dùng outbox được ghi cùng transaction nếu yêu cầu là gửi bảo đảm. [Helper](../backend/services/auditService.js#L72) · [Xử lý mutation Admin](../public/js/portals/admin.js#L419)

## Quyền tạo và đọc phiếu hỗ trợ

- `POST /api/support-tickets` yêu cầu phiên hợp lệ và tài khoản active, lấy chủ phiếu từ token. `user_id` khác phiên trả 403. Booking tùy chọn. Customer liên kết đơn của mình, Worker liên kết đơn đã được giao, Business liên kết đơn thuộc doanh nghiệp, Admin giữ phạm vi quản trị. quyền sở hữu được kiểm trên server, kể cả branch Supabase. [Tạo phiếu và quyền booking](../backend/services/ticketThreadService.js#L13)
- Hai form dùng ID booking nguyên dạng, gửi trường nghiệp vụ và hiển thị ticket từ phản hồi. Customer chỉ thấy danh sách đơn và phiếu của mình trong modal này. Worker mở theo booking đã giao và có trạng thái rỗng khi không thấy. Cả hai bỏ phản hồi cũ sau khi đổi phiên. [Customer](../public/js/portals/customer-modals.js#L1028) · [Worker](../public/js/portals/worker.js#L1570)
- Thread giữ quyền chủ phiếu/Admin. Người khác nhận 403, ẩn danh nhận 401, ghi chú nội bộ chỉ Admin đọc/gửi. Lỗi ở tạo phiếu đã sửa trong phạm vi yêu cầu. Scope bootstrap tổng quát, onboarding legacy và thu hồi JWT vẫn cần phối hợp theo Issue #9/#12. [Issue #9](https://github.com/24520460/giadinhxanh/issues/9) · [Issue #12](https://github.com/24520460/giadinhxanh/issues/12)

## Phương án ưu tiên đình chỉ dịch vụ

| Phương án | Quy tắc | Thay đổi cần thiết |
| --- | --- | --- |
| A · Cùng quyền thay đổi | Giữ `services.is_active` dùng chung. Owner có thể mở lại sau khi đọc lệnh ẩn của Admin. Có kiểm phiên bản và nhật ký actor. | Làm rõ nhãn ẩn/mở và cảnh báo đúng kỳ vọng. Cải thiện audit và lý do nếu nhóm yêu cầu. |
| B · Đình chỉ độc lập | Trạng thái mở bán của Business và đình chỉ Admin tách nhau. Khả dụng khi Business mở và Admin không đình chỉ. Business không tự gỡ đình chỉ. | Bổ sung trường đình chỉ hoặc bảng trạng thái, actor/lý do/thời điểm và endpoint Admin riêng. Áp điều kiện khả dụng nhất quán ở catalog, đặt mới, phân công và nhận việc. Bảo toàn liên kết, đơn đang chạy và history. Dùng audit/transaction khi đình chỉ hoặc gỡ. |

Đặc tả hiện có thao tác ẩn gói nhưng chưa quy định quyền gỡ đình chỉ độc lập. Đề xuất **B** nếu trưởng nhóm xác nhận đây là kiểm soát vận hành bắt buộc. Cho tới lúc đó giữ **A** như hiện tại và ghi nhận rủi ro. [Quản lý danh mục Admin](../backend/services/adminCatalogService.js#L136) · [Điều kiện Worker](../backend/services/dispatchService.js#L39)

## Phân công ngoài phạm vi và cập nhật đồng thời

Schema `worker_services` ràng buộc khóa ngoại Worker/dịch vụ và duy nhất theo cặp. Schema không ràng buộc cả hai cùng doanh nghiệp. Business được phép sửa link của dịch vụ thuộc doanh nghiệp, không có quyền sửa link hệ thống, link từ chủ cũ hay link legacy của doanh nghiệp khác. Giữ các link hiện có và chỉ trả tập đã quản lý trong phản hồi Business. Xác nhận hai lệnh thay với cùng điều kiện ghi cho một 200 và một 409. Nếu Worker đổi chủ trong lúc chờ xác minh, yêu cầu đang xử lý nhận 409 và giữ nguyên tập links. Không xác định link legacy nào cần dọn vì việc đó cần nhóm nghiệp vụ. [Schema phân công](../database/migrations/20261124000000_gia_dinh_xanh_schema.sql#L108)

## Ba ca còn lệch so với mốc kiểm thử

| Ca gốc | Phân loại | Đối chiếu đợt 8 |
| --- | --- | --- |
| Integration INT-11 | Thay đổi quy tắc API có căn cứ | GET thread ẩn danh đợi 200, hiện 401. Kiểm tra ghi chú nội bộ bằng phiên chủ phiếu và Admin. Không mở lại quyền ẩn danh. [Assertion gốc](../test/integration.test.js#L553) |
| API Support Ticket Messages | Thay đổi quy tắc API có căn cứ | POST thread ẩn danh đợi 201, hiện 401. Ca mới thử với chủ phiếu, Admin, người ngoài phiếu và phiên ẩn danh. [Assertion gốc](../test/api.test.js#L483) |
| API Business B2B2C Workflow | Dữ liệu mẫu cũ lệch quy tắc API, cần nhóm chốt kỳ vọng | Ca gốc dùng danh mục không tồn tại nên 404 thay cho 201. Các bước sau còn dùng Worker không có mật khẩu và gán gói đã tắt. Giữ test gốc và thống kê riêng. Ca thay thế chọn danh mục active, tạo Worker với mật khẩu hợp lệ và thử cả lỗi không để sót bản ghi. [Ca gốc](../test/api.test.js#L689) · [Ca bổ sung](../test/api.test.js#L805) |

Sau khi sửa, các ca kiểm thử giữ được liên kết ngoài quyền, tránh ghi lặp khi bấm xác nhận lại và chỉ cho một trong hai yêu cầu cạnh tranh ghi thành công. Tính nguyên tử trên Supabase thật, thu hồi toàn bộ JWT và quyền đình chỉ riêng của Admin vẫn cần xác nhận.

## Kết quả kiểm thử

| Bộ | Kết quả đợt 8 | Ghi chú |
| --- | ---: | --- |
| P8 · Local Store ID số | **8/8** | Quyền phiếu, duy trì link hệ thống/legacy, hai ca concurrency, giao diện khi lỗi audit và hai form gửi phiếu. |
| P8 · Local Store UUID | **8/8** | Cùng các ca ID số. Customer và Worker giữ nguyên UUID booking trong yêu cầu. |
| P8 · Supabase mô phỏng | **7/7** | Audit, thông báo KYC, lỗi ghi chính, thử lại version, quyền tạo phiếu, kiểm 5 đường ghi vẫn trả 503 trước mutation. |
| **Tập trung mới đợt 8** | **23/23** | Chạy riêng với hồi quy cũ. |
| Hồi quy đợt 2–7 giữ nguyên assertion | **189/190** | P2 29/29, P3 39/39, P4 39/39, P5 37/37, P6 29/30, P7 16/16. P6-M04 đợi 200 khi audit lỗi, nay 500 với `write_applied:true`. Các ca P8-M01/02/07 kiểm quy tắc API mới và lỗi ghi chính, giữ riêng kết quả P6-M04. |
| Kiểm cú pháp | **56/56** | `node --check` trên JavaScript trong bản chụp dữ liệu app/test. `npm.cmd run lint` đạt. |
| Unit đầy đủ | **25/25** | Khớp đợt kiểm tra trước bàn giao. |
| Integration đầy đủ | **10/12** | INT-10 và INT-11 vẫn thất bại. |
| API đầy đủ | **23/30** | Gồm ca B2B2C bổ sung đạt và ca gốc thất bại. |
| E2E Chrome | **3/4** | E2E-2 gọi hàm wizard cũ như trước. |
| **Cùng bộ lọc baseline** | **48/55** | Unit 25, Integration 5, API 15 và E2E 3 đạt. Gốc chạy lại trong đợt kiểm tra trước bàn giao 49/55. |

Không có test mới đổi kết quả trong các bộ kiểm thử đầy đủ so với đợt kiểm tra trước bàn giao. Một ca trong bộ tập trung cũ đổi kỳ vọng audit như đã nêu. Chrome và HTTP chạy loopback trên hai bộ dữ liệu mẫu cô lập. Test Supabase chạy route thật với client DB trong bộ nhớ. [Bằng chứng, danh sách test, exit code và hash](qa-evidence/kiem-tra-bo-sung-truoc-ban-giao/results.json)

## Các tệp trùng với nhánh main

Có **13 file cùng thay đổi** kể từ `6186aed`. Mười file ghi nhận ở đợt kiểm tra trước bàn giao vẫn trùng gồm `backend/routes/authRoutes.js`, `backend/routes/workerRoutes.js`, `backend/services/dispatchService.js`, `public/js/core/router.js`, `public/js/core/state.js`, `public/js/portals/admin.js`, `public/js/portals/auth.js`, `public/js/portals/business.js`, `public/js/portals/customer.js` và `public/js/portals/worker.js`. Ba file trùng thêm là `backend/routes/businessRoutes.js`, `backend/routes/systemRoutes.js` và `test/api.test.js`. Main thêm `backend/services/businessStaff.js`, khác đường dẫn nhưng cùng nghiệp vụ cấp Worker với `businessStaffService.js` trên feature. Chưa thử merge hoặc áp dụng thay đổi của main. [Đối chiếu SHA và file](qa-evidence/kiem-tra-bo-sung-truoc-ban-giao/results.json)

## Bàn giao

So với đợt kiểm tra trước bàn giao, đợt 8 sửa 11 file JavaScript và cập nhật hợp đồng phiếu hỗ trợ trong `SERVICES.md`. Gói review mới nằm ngoài repo, gồm source, patch đối với `6186aed`, báo cáo, kết quả/test log và manifest/SHA-256. Patch giữ đủ thay đổi mã nguồn và test. Theo chính sách gói trước, bốn mục audit lịch sử chứa chi tiết máy cục bộ hoặc bằng chứng production gốc được loại khỏi patch. Gói QA có bản đã làm sạch. File geocoding của source ZIP dùng địa chỉ liên hệ mẫu như gói cũ. Các hash của bản chụp kiểm thử được đối chiếu riêng.

Mã nguồn đã đủ để rà soát độc lập. Nhóm cần thống nhất quyền đình chỉ dịch vụ và dữ liệu mẫu cho các ca còn lệch. Nhóm backend và cơ sở dữ liệu cần xác nhận giao dịch, cách cấp tài khoản Auth và nhật ký trên môi trường thử nghiệm Supabase trước khi gộp nhánh hoặc triển khai. Tại thời điểm chạy đợt kiểm tra này, hash Local Store chính, 18 tệp báo cáo và bằng chứng cũ cùng ZIP bàn giao trước đều khớp trước và sau.
