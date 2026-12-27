# Gogi Gogi – Website gọi món & quản lý quán lẩu nướng Hàn Quốc

Tên quán "Gogi Gogi" (고기 = thịt) là tên tạm, đổi được trong **Quản lý → Cài đặt**.

## Chạy thử trên máy tính

Máy cần cài **Node.js 20 trở lên** (tải ở https://nodejs.org, chọn bản LTS).

```bash
# 1. Giải nén, mở Terminal / Command Prompt trong thư mục gogi-bbq
npm install          # cài thư viện (chỉ cần làm 1 lần)
npm run build        # đóng gói
npm start            # chạy web ở cổng 3000
```

Mở trình duyệt vào http://localhost:3000.

Muốn sửa code và xem thay đổi ngay thì dùng `npm run dev` thay cho 2 lệnh build/start.

### Tài khoản có sẵn

| Vai trò | Email | Mật khẩu |
|---|---|---|
| Quản lý (admin) | admin@gogi.vn | admin123 |
| Nhân viên | lan@gogi.vn | 123456 |
| Nhân viên | minh@gogi.vn | 123456 |
| Nhân viên chưa kích hoạt | hoa@gogi.vn | (tự tạo ở lần đăng nhập đầu) |

Có thể đổi email/mật khẩu admin đầu tiên bằng cách tạo file `.env.local` theo mẫu `.env.example` **trước lần chạy đầu tiên**.

### Cho điện thoại quét QR thử

Điện thoại và máy tính phải dùng chung Wi-Fi.

1. Xem địa chỉ IP của máy tính (Windows: lệnh `ipconfig`, macOS: Cài đặt → Wi-Fi → Chi tiết), ví dụ `192.168.1.10`.
2. Trên máy tính, mở `http://192.168.1.10:3000`, đăng nhập admin, vào **Mã QR các bàn**. Mã QR sẽ trỏ tới địa chỉ này.
3. Dùng điện thoại quét mã của một bàn để gọi món như khách.

Có thể ghi cố định địa chỉ trong **Cài đặt → Địa chỉ web dùng trong mã QR**.

### Xoá dữ liệu, làm lại từ đầu

```bash
npm run reset-db
```

Lệnh này xoá thư mục dữ liệu `data/pgdata`. Lần chạy sau, hệ thống tự tạo lại dữ liệu mẫu.

Doanh thu mẫu (khoảng 400 ngày) dùng để xem thử biểu đồ. Trước khi dùng thật, vào **Cài đặt → Xoá dữ liệu doanh thu mẫu**, hoặc đặt `SEED_DEMO=0` trong `.env.local` rồi chạy `npm run reset-db`.

## Chức năng chính

**Khách (quét QR trên bàn, không cần tài khoản)**

Khách xem thực đơn theo danh mục, chọn món, xem giỏ rồi bấm **Xác nhận gọi món**. Lần sau bấm **Gọi thêm**. Khách ghi chú được cho từng món và cho cả lượt gọi.

Thanh tổng bill luôn nổi ở cuối màn hình. Mục **Đơn của tôi** cho xem lại các lượt đã gọi.

Mỗi bàn có một mã QR riêng. Khi một điện thoại đã quét và mở bàn, người đi cùng quét cùng mã sẽ thấy thông báo "Bàn này đã có khách đang sử dụng" kèm bill hiện tại và tổng tiền. Bấm "Tôi là khách của bàn này" là được cùng gọi món, nên cả bàn có thể dùng nhiều điện thoại cùng lúc. Trên bill, món sẽ ghi rõ "Khách (máy 1)", "Khách (máy 2)"… và thẻ bàn ở màn hình quản lý hiện số máy đang dùng. Ở thanh dưới màn hình khách có hai nút lớn "🔔 Gọi nhân viên" và "⏰ Nhắc mang món" (nút nhắc chỉ bật khi bàn đã gọi món). Bấm nút thì mọi màn hình nhân viên và admin hiện thông báo giữa màn hình. Nhân viên bấm "Tôi tới ngay" / "Tôi mang ra ngay" thì mọi máy thấy ai đã nhận, còn máy khách hiện "Nhân viên … đã nhận, đang tới bàn mình". Mỗi nút bấm lại được sau 1–2 phút để tránh bấm liên tục. Bàn chỉ mở lại khi đã thanh toán, khi nhân viên huỷ bàn, hoặc tự động reset nếu sau 20 phút chưa gọi món (số phút chỉnh trong Cài đặt).

Mục **Phản ánh** gồm 4 khay: chất lượng đồ ăn, không gian, thái độ phục vụ, khác. Mỗi khay có ô chấm sao và ô ghi cảm nhận. Phản ánh được gửi về quản lý kèm mã bill và thời gian. Nếu khách chấm toàn 5 sao, web hiện nút mời đánh giá trên Google Maps và đăng bài trên Facebook.

Thông tin khách được lưu trên trình duyệt của chính điện thoại đã quét.

**Nhân viên** (chỉ xem được Bàn & Bill, Bill hôm nay, Lịch làm)

Sơ đồ 20 bàn tự cập nhật mỗi 3 giây. Khi có order mới, máy phát âm báo "ting ting", thẻ bàn nhấp nháy và một bảng thông báo hiện ngay giữa màn hình của tất cả nhân viên và admin. Bảng này chỉ tắt khi có người bấm "Nhận phục vụ". Ngay sau đó mọi máy đều hiện dòng "Nhân viên A đã nhận phục vụ Bàn 5" rồi tự mờ dần sau vài giây, và trong bill của bàn cũng ghi lại ai đã nhận từng lượt order. Bấm vào một bàn sẽ thấy luôn mã QR gọi món của bàn đó, có nút "Phóng to cho khách quét" để khách quét ngay trên điện thoại hoặc máy tính bảng của nhân viên.

Trong từng bàn, nhân viên thêm hoặc bớt món, sửa số lượng, ghi chú, giảm giá, in bill, chuyển bàn, huỷ bàn và bấm **Đã thanh toán**.

Mục **Lịch làm** cho nhân viên xem ca làm của mình và của mọi người theo tháng, không hiện lương.

Nếu nhân viên đã đăng nhập mà quét QR (hoặc bấm Mở bàn), bill ghi nhân viên đó là **người tiếp nhận**. Mỗi lượt gọi món cũng ghi rõ người order là Khách hay tên nhân viên.

**Quản lý (admin)**: có toàn bộ quyền của nhân viên, cộng thêm các mục sau.

**Doanh thu.** Biểu đồ theo ngày, tuần, tháng, năm, bấm vào từng cột để xem chi tiết kỳ đó. Có thống kê số lượng từng món bán ra, doanh thu theo danh mục và danh sách bill.

**Thực đơn.** Sửa nhanh tên và giá ngay trong bảng. Thêm hoặc xoá món, đổi ảnh, đánh dấu tạm hết, quản lý danh mục, cài định lượng trừ kho cho từng món.

**Kho hàng.** Theo dõi tồn kho thịt, rau, bia, nước, than… Có nhập kho, xuất kho, cảnh báo sắp hết và lịch sử thay đổi. Kho tự trừ khi bill được thanh toán.

**Nhân viên & ca.** Cấp quyền bằng email: quản lý thêm email, người đó tự tạo mật khẩu ở lần đăng nhập đầu. Mỗi người có avatar, vai trò nhân viên hoặc quản lý, lịch làm theo tháng, chấm công (đã làm hoặc vắng) và bảng lương. Lương tính theo mức tiền của từng ca, hoặc theo lương giờ riêng của từng người.

**Phản ánh.** Danh sách đánh giá kèm mã bill và thời gian, điểm trung bình từng mục, bộ lọc chưa đọc, ≤ 3 sao, toàn 5 sao.

**Mã QR các bàn.** In mã QR cho cả 20 bàn, thêm bàn, đổi mã của một bàn.

**Cài đặt.** Tên quán, địa chỉ, link Google Maps và Facebook, số phút tự reset bàn, đổi mật khẩu.

## Công nghệ

Next.js 15 (React 19), cơ sở dữ liệu PostgreSQL (Neon), đăng nhập bằng cookie và mật khẩu mã hoá bcrypt.

Khi chạy trên máy tính, không cần cài thêm gì: dữ liệu nằm trong thư mục `data/pgdata` (PGlite, PostgreSQL chạy ngay trong web). Khi chạy trên Vercel, dữ liệu nằm trên Neon (PostgreSQL online, có gói miễn phí). Nếu có biến `DATABASE_URL` thì web luôn dùng cơ sở dữ liệu đó.

Toàn bộ API nằm ở `lib/api.js`, cấu trúc dữ liệu và dữ liệu mẫu ở `lib/db.js`.

## Đưa lên Vercel (từng bước)

Vercel không cho web ghi file trên máy chủ, nên web cần một cơ sở dữ liệu online. Web dùng **Neon** (PostgreSQL), cài ngay trong Vercel, gói **Free** không cần thẻ thanh toán. Làm một lần là xong.

**Bước 1. Cập nhật code mới lên GitHub.** Mở kho code `gogi-bbq` trên GitHub, vào thư mục `gogi-bbq`, bấm **Add file → Upload files**, kéo thả toàn bộ file và thư mục bên trong thư mục `gogi-bbq` mới giải nén vào (ghi đè file cũ), rồi bấm **Commit changes**.

**Bước 2. Tạo cơ sở dữ liệu Neon ngay trong Vercel.** Vào dự án `gogi-bbq` trên Vercel, chọn **Storage → Create Database**, chọn **Neon (Serverless Postgres)** rồi bấm **Continue**. Chọn gói **Free**, vùng **Singapore (ap-southeast-1)** cho gần Việt Nam, đặt tên ví dụ `gogi`, bấm **Create**. Khi được hỏi kết nối với dự án nào, chọn `gogi-bbq`, tích cả 3 môi trường Production, Preview, Development, và để trống ô tiền tố (prefix) để biến có tên đúng là `DATABASE_URL`.

Vercel sẽ tự thêm biến `DATABASE_URL` (và vài biến `PG...`, `POSTGRES_...`) vào dự án. Kiểm tra ở **Settings → Environment Variables**.

**Bước 3. Triển khai lại.** Vào **Deployments**, bấm dấu ba chấm ở bản mới nhất, chọn **Redeploy**. Lần mở web đầu tiên sẽ hơi chậm (khoảng 10–20 giây) vì hệ thống tự tạo bảng và dữ liệu mẫu.

**Bước 4. Đăng nhập và đổi mật khẩu.** Đăng nhập bằng `admin@gogi.vn` / `admin123`, vào **Cài đặt** để đổi mật khẩu, nhập link Google Maps/Facebook thật, và xoá dữ liệu doanh thu mẫu khi bắt đầu dùng thật.

Muốn dùng email quản lý của anh làm tài khoản admin đầu tiên thì thêm biến `ADMIN_EMAIL` và `ADMIN_PASSWORD` ở Bước 2 trước khi mở web lần đầu.

**Về hạn mức gói Free của Neon.** Gói Free cho 100 giờ máy tính (CU-giờ) mỗi tháng. Máy chủ dữ liệu tự ngủ sau 5 phút không ai dùng và chỉ thức khi có màn hình quản lý đang mở hoặc khách đang gọi món. Để đủ dùng cả tháng, anh nên vào Neon → **Branches → production → Compute → Edit**, kéo mức tối đa về **0.25 CU**, khi đó 100 CU-giờ tương đương khoảng 400 giờ hoạt động (khoảng 13 giờ mỗi ngày). Cuối ngày nên đóng tab quản lý hoặc tắt màn hình máy tính quầy để máy chủ dữ liệu được ngủ.

**Biến cũ của Turso:** nếu dự án còn biến `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` thì web tự bỏ qua. Có thể ngắt Turso khỏi dự án ở **Storage → gogi-db → Projects** cho gọn.

Mã QR các bàn tự trỏ về địa chỉ Vercel đang mở (ví dụ `https://gogi-bbq-tan.vercel.app`). Nếu sau này gắn tên miền riêng, vào **Cài đặt** để ghi địa chỉ mới rồi in lại mã QR.

## Chạy trên máy ở quán (không dùng Vercel)

Chạy trên một máy tính hoặc mini PC luôn bật ở quán theo phần "Chạy thử trên máy tính", khách dùng Wi-Fi của quán. Cần sao lưu định kỳ thư mục `data/pgdata`.
