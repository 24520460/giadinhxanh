# Kiểm thử dữ liệu và giao diện Admin, Business

Đợt kiểm thử ngày 10/12/2026 tập trung vào ba lỗi trên giao diện Admin và Business: dữ liệu lấy nhầm doanh nghiệp, một số thao tác hỏng với ID dạng UUID và form thêm nhân viên không mở được. Nhánh `feat/hai-admin-business`, commit gốc `6186aeda7a66da170ee7182e41710efc7e27defb`.

Các lượt thử riêng đạt **29/29** trên Chrome. Bộ hồi quy đã dùng ở đợt kiểm tra ban đầu vẫn đạt **48/55**. Kết quả trên Vercel trong báo cáo ban đầu thuộc bản triển khai trước khi sửa. Đợt này chưa kiểm thử bản sửa trên một cơ sở dữ liệu Supabase riêng.

[Báo cáo kiểm tra ban đầu](QA_AUDIT_REPORT.md) · [Kết quả kiểm thử chi tiết](qa-evidence/kiem-thu-du-lieu-va-giao-dien/results.json)

## Kết quả theo mã lỗi

| Mã đợt 1 | Lỗi và nguyên nhân gốc | File và dòng thay đổi | Trước sửa | Sau sửa | Bằng chứng | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- |
| B03, V06, B04 | Bootstrap lọc hồ sơ Worker theo `user_id` đăng nhập, dù doanh nghiệp quản lý Worker qua `business_id`. Frontend chọn doanh nghiệp khác khi thiếu hồ sơ và có thể nhận phản hồi đọc của phiên cũ. | [systemRoutes.js:11](../backend/routes/systemRoutes.js#L11), [api.js:58](../public/js/core/api.js#L58), [state.js:140](../public/js/core/state.js#L140), [auth.js:7](../public/js/portals/auth.js#L7) | Production Business thấy 0 nhân viên trong khi Worker đã liên kết. | Business A nhận 3 Worker, B nhận 2 Worker đúng owner. Hai phiên không nhận hồ sơ nhân viên của nhau. Thiếu hồ sơ hiện trạng thái riêng. Yêu cầu của A hoàn thành sau khi đổi sang B vẫn giữ dữ liệu B. | Local ID số/UUID và Supabase mô phỏng · scope, đổi phiên, thiếu hồ sơ | PASS |
| B02, B10, V08 | `Number()` trong lookup/lọc ID làm UUID thành `NaN`. Dashboard và danh sách lấy tập bản ghi khác nhau, tổng tiền cộng lại phụ phí đã có trong `total_amount`. | [business.js:41](../public/js/portals/business.js#L41), [business.js:184](../public/js/portals/business.js#L184), [business.js:316](../public/js/portals/business.js#L316), [bootstrap.js:109](../backend/db/bootstrap.js#L109) | Dữ liệu mẫu UUID có 3 Worker và 3 dịch vụ nhưng UI hiển thị 0 và 0. | Dashboard, 4.2 và 4.3 cho số lượng nhất quán. Dữ liệu mẫu A có 3 Worker, 3 dịch vụ, 6 đơn; kiểm tra tổng tiền theo số tiền đã lưu đạt. Giữ ID trên dropdown/phân công, URL và dữ liệu gửi lên. | Chrome · so số lượng, tiền, reload, danh sách dịch vụ kể cả tên bị lọc khỏi catalog công khai | PASS |
| B02, B04, V08 | Lỗi tải và không có dữ liệu cùng xuất hiện dưới dạng số 0 hoặc danh sách rỗng. | [api.js:162](../public/js/core/api.js#L162), [business.js:21](../public/js/portals/business.js#L21), [business.js:316](../public/js/portals/business.js#L316) | Business không biết dữ liệu đã tải hay bị lỗi. | Phân biệt đang tải, lỗi 503, thiếu hồ sơ và có hồ sơ nhưng không có nhân viên/dịch vụ. | Chrome · doanh nghiệp rỗng, thiếu hồ sơ và lỗi 503 chủ động trong dữ liệu mẫu | PASS |
| B05, V07 | `renderModal_4_4()` gọi `Icons.eye()` nhưng module thiếu import. Lựa chọn phân công từng fallback sang toàn catalog khi doanh nghiệp chưa có dịch vụ. | [business.js:7](../public/js/portals/business.js#L7), [business.js:385](../public/js/portals/business.js#L385) | Bấm thêm Worker phát sinh `ReferenceError: Icons is not defined`. | Modal đủ trường, dùng icon sẵn có, mở/đóng bằng nút Đóng, Hủy và Escape rồi mở lại được. Tập lựa chọn khớp dịch vụ của doanh nghiệp, gồm trường hợp rỗng. | Chrome · ID số, UUID và mock Supabase, không phát sinh page error | PASS |
| A09, A11, V04 | 3.3 chỉ render Business. Modal Worker dùng ID mặc định hoặc bản ghi ở vị trí cố định nếu lookup thất bại. | [admin.js:333](../public/js/portals/admin.js#L333), [admin.js:1283](../public/js/portals/admin.js#L1283), [app.js:229](../public/js/app.js#L229) | Admin thiếu đường mở hồ sơ Worker từ danh sách. | Hai tab hiển thị 3 Business và 5 Worker trong dữ liệu mẫu. Mở chi tiết đúng Business và đúng Worker, hiển thị thông tin và KYC. Hồ sơ không tồn tại hiện thông báo. | Chrome · khớp tên hồ sơ và thông tin Worker được chọn bằng UUID, Admin vẫn đọc được danh sách | PASS cho luồng đọc |
| A19, A08, A10 | UUID được chèn trần vào JavaScript của `onclick`. Một số route backend ép ID đường dẫn kiểu số, kể cả khi giá trị là UUID. | [formatters.js:83](../public/js/core/formatters.js#L83), [admin.js:485](../public/js/portals/admin.js#L485), [adminRoutes.js:230](../backend/routes/adminRoutes.js#L230), [adminRoutes.js:437](../backend/routes/adminRoutes.js#L437), [businessRoutes.js:359](../backend/routes/businessRoutes.js#L359) | Bấm xét duyệt Business và ẩn dịch vụ trên dữ liệu mẫu UUID gây 2 lỗi cú pháp, yêu cầu cập nhật không được gửi. | Hai thao tác hiện có gửi đúng yêu cầu, HTTP 200, kiểm tra đúng bản ghi đổi trạng thái trong Local Store cô lập. ID số vẫn hoạt động. | Chrome + HTTP · 2 nhóm dữ liệu mẫu Local Store, không có page error | PASS trong dữ liệu mẫu |
| V10, Issue #9 | Bản chụp dữ liệu bootstrap có liên kết `worker_services` ngoài phạm vi dữ liệu quản lý. | [systemRoutes.js:43](../backend/routes/systemRoutes.js#L43), [router.js:492](../public/js/core/router.js#L492) | Lượt production trước sửa ghi nhận Business và Worker nhận cùng 20 liên kết như Admin. | API Business chỉ trả về liên kết giữa Worker thuộc công ty và dịch vụ thuộc công ty. Endpoint đọc theo scope Business yêu cầu đăng nhập và role đúng, kiểm tra 401/403 đạt. | 2 tài khoản, 3 chế độ dữ liệu mẫu, kiểm tra HTTP và màn hình | PARTIAL · phạm vi Worker giữ ở Issue #9 |

## Dữ liệu trả về và quy tắc API

- `GET /api/bootstrap` giữ dạng `{ok, db, …}`. Phiên Business nhận `scope: "business"`. Frontend gửi `scope=business` khi cần dữ liệu quản lý để backend từ chối phiên thiếu quyền. Backend suy ra Business từ tài khoản đã xác thực qua `business_profiles.user_id`, sau đó lọc theo `business_id`. Catalog danh mục và địa giới dùng chung vẫn được đọc. [Backend](../backend/routes/systemRoutes.js#L161) · [Client](../public/js/core/api.js#L58)
- Dữ liệu gửi lên Business giới hạn user của chính phiên và Worker liên kết, bỏ trường mật khẩu. Dịch vụ thuộc doanh nghiệp được giữ trong luồng quản lý dù tiêu đề bị quy tắc catalog công khai loại. Nhánh production giữ điều kiện đơn có `business_id` của công ty. Local Store còn nhận diện đơn dữ liệu mẫu cũ thiếu `business_id` từ dịch vụ hoặc Worker sở hữu. [Scope và phép đọc](../backend/routes/systemRoutes.js#L11) · [Chuẩn hóa bootstrap](../backend/db/bootstrap.js#L109)
- Giá và thời lượng vẫn dùng kiểu số. ID số/chuỗi số được đối chiếu bằng chuỗi, UUID giữ nguyên qua modal và route. Dữ liệu gửi lên dùng ID từ bản ghi tương ứng. Hai thao tác Admin đã thử chỉ xác nhận tương thích ID và hành vi sẵn có, không xác nhận hoàn thiện nghiệp vụ KYC hoặc cập nhật trạng thái trên Supabase. [So sánh ID](../public/js/core/state.js#L15) · [Nút và route Admin](../public/js/portals/admin.js#L483)
- Issue #9 vẫn phụ trách bootstrap/phạm vi Worker và các role khác. #12 giữ phạm vi quyền Worker. #13 giữ migration, RLS và nghiệm thu schema trên Supabase thật. [Issue #9](https://github.com/24520460/giadinhxanh/issues/9) · [Issue #12](https://github.com/24520460/giadinhxanh/issues/12) · [Issue #13](https://github.com/24520460/giadinhxanh/issues/13)

## Kiểm thử và hồi quy

Môi trường kiểm thử dùng Node `24.21.0`, npm `11.19.0`, Chrome `158.0.8127.108` và Puppeteer Core `24.43.1`. Bản sao kiểm thử lấy từ commit gốc và có 12 tệp ứng dụng đã sửa. Mỗi tệp được đối chiếu SHA-256 sau khi chuẩn hóa xuống dòng LF. Các ca chạy tuần tự qua máy chủ cục bộ. Nhánh Supabase được kiểm bằng client mô phỏng trong bộ nhớ.

| Môi trường hoặc nhóm | Kết quả |
| --- | --- |
| Local Store · ID số và chuỗi số trộn | 10/10, 0 lỗi JavaScript |
| Local Store · dữ liệu mẫu UUID | 10/10, 0 lỗi JavaScript |
| Supabase mô phỏng · dữ liệu mẫu UUID | 9/9, 0 lỗi JavaScript |
| `npm.cmd run lint` và `node --check` trên 12 file JS đổi | Exit 0, 12/12 file đạt kiểm tra riêng |
| `npm.cmd run test:unit` | 25/25, exit 0 |
| Integration theo cùng bộ lọc đợt 1 | 4/5, exit 1 |
| API theo cùng bộ lọc đợt 1 | 16/21, exit 1 |
| `npm.cmd run test:e2e` qua launcher Chrome tương thích như đợt 1 | 3/4, exit 1 |
| Tổng các bộ kiểm thử đã chọn | 48/55, 0 cancelled, 0 skip do runner báo. Có 7 ca Integration và 7 ca API nằm ngoài bộ lọc so sánh. |

| Ca lỗi giữ nguyên từ đợt 1 | Kết quả trước và sau | Điểm dừng hoặc nguyên nhân đối chiếu |
| --- | --- | --- |
| Integration INT-05 | `[403,403]` thay vì `[200,409]` | Cả hai yêu cầu nhận việc bị từ chối trước khi kiểm chứng tranh chấp. Chạy lại riêng ở commit gốc và bản sửa, cùng lỗi tại dòng 270. [INT-05](../test/integration.test.js#L235) |
| API Tạo booking + history | `409` thay vì `201` | Booking direct dùng `service_id: 1` trong dữ liệu mẫu, không vượt kiểm tra thợ phù hợp. [Test](../test/api.test.js#L188) · [Eligibility](../backend/routes/bookingRoutes.js#L365) |
| API RPC chuyển trạng thái | `400` thay vì `200` | Ca phụ thuộc kết quả tạo booking phía trước; nhánh chạy dùng booking fallback do ca tạo lỗi. [Test](../test/api.test.js#L210) |
| API Reverse geocoding | `ok:false` thay vì `ok:true` | Ca phụ thuộc tra cứu Nominatim. Không nhận được kết quả geocoding thành công trong lần chạy cô lập. [Test](../test/api.test.js#L270) |
| API Broadcast inbox/concurrency | `400` thay vì `201` | Yêu cầu trong ca kiểm thử thiếu `scheduled_time` nên bị chặn trước khi tạo đơn. [Test](../test/api.test.js#L330) · [Validate](../backend/routes/bookingRoutes.js#L316) |
| API Double-booking/schedule exception | HTTP `409`, thiếu `conflict:true` | Điều kiện dữ liệu mẫu bị từ chối ở đường kiểm tra khả năng nhận việc trước đường xung đột lịch mong đợi. [Test](../test/api.test.js#L417) · [Eligibility](../backend/routes/bookingRoutes.js#L365) |
| E2E-2 | `setWizardWorkerMode is not a function` | Test gọi hàm chưa có trong `GDXApp` tại dòng 116, dừng trước yêu cầu tạo đơn. [E2E-2](../test/e2e.test.js#L105) |

Lượt đầu phát hiện hồi quy do dùng `structuredClone` trên Local Store sau khi reset, vì dữ liệu mẫu có thuộc tính hàm. Bản cuối chuẩn hóa các bảng cần đổi trên bản chụp dữ liệu đọc. VietQR bootstrap và INT-09 đạt lại trong lượt hồi quy cuối. Các lỗi Booking và E2E còn lại theo [Issue #14](https://github.com/24520460/giadinhxanh/issues/14).

## Tệp và bàn giao

- Backend · [bootstrap.js](../backend/db/bootstrap.js), [systemRoutes.js](../backend/routes/systemRoutes.js), [adminRoutes.js](../backend/routes/adminRoutes.js), [businessRoutes.js](../backend/routes/businessRoutes.js).
- Frontend · [app.js](../public/js/app.js), [api.js](../public/js/core/api.js), [state.js](../public/js/core/state.js), [router.js](../public/js/core/router.js), [formatters.js](../public/js/core/formatters.js), [auth.js](../public/js/portals/auth.js), [admin.js](../public/js/portals/admin.js), [business.js](../public/js/portals/business.js).
- Phần kiểm tra ban đầu ghi lại lỗi trên bản triển khai và lịch sử Issue #15. Báo cáo này bổ sung kết quả trên nhánh sửa lỗi. [Lịch sử kiểm tra và Issue #15](QA_AUDIT_REPORT.md)
- Mã SHA-256 của Local Store chính khớp trước và sau đợt kiểm thử. Giá trị đối chiếu là `BC48E14F2127A00B3682F0ED7101B641E96BDA2FF936A88CC5700411208E468F`. `git diff --check` sạch. `HEAD` vẫn tại commit gốc.
- Đợt 3 · Hoàn thiện lưu trạng thái đơn, danh mục/dịch vụ Admin và các thao tác KYC, khóa, tạo/phân công Worker, ghi dịch vụ, review và ticket. Ưu tiên chờ API, xử lý lỗi, chặn gửi trùng và cập nhật dữ liệu theo phản hồi. Nghiệm thu persistence, trạng thái liên vai trò và quyền sở hữu trên Supabase cô lập.
