# Hướng Dẫn Cài Đặt 4 Phút — Sổ Thu Chi Nhà Mình (2 iPhone)

> Tất cả chạy **miễn phí vĩnh viễn ($0/tháng)** trên chính Google Drive, Google Sheets, Google Calendar của chú Hiệp — **không cần mở máy tính Mac ở nhà**.

---

## Phần 1: Bật sổ Google Sheets + Drive + Calendar + AI Gemini (2 phút, làm 1 lần trên Mac)

1. **Lấy khóa AI Gemini miễn phí (30 giây):**
   - Mở https://aistudio.google.com/apikey bằng tài khoản Google của chú Hiệp → bấm **Create API Key** → copy dòng khóa (dạng `AIza...`).
2. **Tạo file Google Sheets & dán code backend:**
   - Mở https://sheets.new tạo 1 bảng tính mới, đặt tên **`Sổ Thu Chi Nhà Mình`**.
   - Trên thanh menu chọn **Tiện ích mở rộng (Extensions) → Apps Script**.
   - Xóa hết chữ mẫu trong file `Code.gs`, copy toàn bộ nội dung file `backend/Code.gs` dán vào rồi bấm **Lưu (⌘S)**.
3. **Điền Mã PIN gia đình & Khóa AI:**
   - Ở cột trái Apps Script, bấm biểu tượng **⚙️ Cài đặt dự án (Project Settings)** → kéo xuống mục **Thuộc tính tập lệnh (Script Properties)** → bấm **Thêm thuộc tính** 2 dòng:
     - `FAMILY_PIN` = mã PIN 6 số nhà mình tự đặt (vd: `171196`)
     - `GEMINI_API_KEY` = dán khóa `AIza...` vừa lấy ở bước 1
   - Bấm **Lưu thuộc tính tập lệnh**.
4. **Chạy khởi tạo 1 lần:**
   - Quay lại mục **Trình chỉnh sửa (`<>`)** → trên thanh công cụ chọn hàm **`setupFirstTime`** → bấm **▶ Chạy (Run)**.
   - Google sẽ hiện bảng xin cấp quyền (Sheets + Drive + Calendar) → bấm **Xem lại quyền → Nâng cao (Advanced) → Đi tới dự án (không an toàn) → Cho phép**.
   - Xong! Kiểm tra trên Google Drive đã có thư mục **`SoThuChi_Anh`** và trên Google Calendar đã có lịch phụ **`💰 Thu Chi`**.
5. **Xuất bản đường link kết nối:**
   - Bấm nút xanh **Triển khai (Deploy) → Triển khai mới (New deployment)** → chọn loại **Ứng dụng web (Web app)**:
     - **Thực thi với tư cách:** `Tôi (Me)`
     - **Ai có quyền truy cập:** `Bất kỳ ai (Anyone)` *(yên tâm vì mọi yêu cầu đều bị khóa chặt bằng `FAMILY_PIN`)*
   - Bấm **Triển khai** → Copy đường link kết thúc bằng `/exec` lại!

---

## Phần 2: Cài lên 2 iPhone & Chia sẻ Lịch Google cho Vợ (1 phút)

1. **Đưa web PWA lên Netlify (chọn 1 trong 2 cách):**
   - **Cách nhanh nhất (10 giây):** Mở https://app.netlify.com/drop rồi kéo thả nguyên thư mục `so-thu-chi` vào → có ngay đường link `https://...netlify.app`.
   - Hoặc đăng nhập plugin Netlify ngay trong Antigravity để mình deploy tự động bằng 1 lệnh.
2. **Cài trên iPhone của Hiệp:**
   - Mở đường link Netlify bằng **Safari** → bấm nút **Chia sẻ (ô vuông mũi tên lên)** ở cạnh dưới → chọn **Thêm vào MH chính (Add to Home Screen)** → bấm **Thêm**.
   - Mở icon **Sổ Thu Chi** từ Màn hình chính → chọn **👨 Tôi là Hiệp** → dán link `/exec` + nhập **Mã PIN** → bấm **Mở Sổ Thu Chi** (nhớ mãi mãi!).
3. **Cài nhanh 20 giây cho iPhone của Vợ:**
   - Trên iPhone của Hiệp, vào tab **⚙️ Cài đặt** → bấm **📲 Copy link cài nhanh gửi cho Vợ** → gửi qua Zalo/iMessage.
   - Trên iPhone của Vợ: bấm link bằng **Safari** → thêm ra Màn hình chính → chỉ cần gõ **Mã PIN** (đã tự chọn sẵn `👩 Tôi là Vợ` & điền sẵn link Google) → xong!
4. **Chia sẻ Lịch Google `💰 Thu Chi` cho Vợ:**
   - Trên máy tính mở https://calendar.google.com → ở cột trái tìm lịch **`💰 Thu Chi`** → bấm dấu `⋮` → **Cài đặt và chia sẻ** → mục *Chia sẻ với những người cụ thể* → thêm Gmail của Vợ (quyền *Xem tất cả chi tiết sự kiện*). Từ giờ cả hai mở app Lịch Google trên iPhone đều thấy `+Thu | -Chi` mỗi ngày!

---

## Phần 3: Tạo 2 Phím Tắt iPhone (Apple Shortcuts) — Dùng chung cho cả Hiệp & Vợ

### Phím tắt 1: "Ghi Thu Chi" (Share 1 chạm từ Camera gốc, Ảnh & App Ngân hàng)
Mở app **Phím tắt (Shortcuts)** có sẵn trên iPhone → bấm **`+`** tạo phím tắt mới tên **`Ghi Thu Chi`**:

1. Bấm chữ **`i`** ở dưới cùng → bật **Hiển thị trong Bảng chia sẻ (Show in Share Sheet)** → chọn chỉ nhận **Hình ảnh (Images)**.
2. Thêm tác vụ **Định cỡ lại hình ảnh (Resize Image)**: đổi `Đầu vào phím tắt` thành chiều rộng **`1400`** (chiều cao: *Tự động hỏi / Auto*).
3. Thêm tác vụ **Chuyển đổi hình ảnh (Convert Image)**: chuyển sang **JPEG** (chất lượng khoảng `80%`).
4. Thêm tác vụ **Mã hóa Base64 (Base64 Encode)**: chọn *Không có ngắt dòng (None)*.
5. Thêm tác vụ **Hỏi đầu vào (Ask for Input)**: câu hỏi `"Ghi chú thêm? (bỏ trống để AI tự đọc hóa đơn)"`, cho phép để trống.
6. Thêm tác vụ **Lấy nội dung của URL (Get Contents of URL)**:
   - **URL:** dán link `/exec` của chú Hiệp
   - **Phương thức (Method):** `POST`
   - **Nội dung yêu cầu (Request Body):** `JSON` — thêm các trường:
     - `action`: `shortcutUpload` *(Văn bản)*
     - `pin`: `171196` *(Mã PIN của nhà mình)*
     - `person`: `Hiệp` *(trên máy Vợ gõ `Vợ`)*
     - `photoBase64`: chọn biến **Đã mã hóa bằng Base64**
     - `note`: chọn biến **Đầu vào được cung cấp**
     - `autoFilter`: `false` *(Boolean)*
7. Thêm tác vụ **Lấy giá trị từ từ điển (Get Dictionary Value)**: lấy khóa **`message`** từ *Nội dung của URL*.
8. Thêm tác vụ **Hiển thị thông báo (Show Notification)**: hiện biến *Giá trị từ điển*.

**Cách dùng:** Chụp bằng Camera gốc hoặc chụp màn hình chuyển khoản xong → bấm **Chia sẻ → Ghi Thu Chi** → bấm Xong là 3 giây sau hiện thông báo `✅ Đã ghi -85k...` và tự nhảy lên Google Calendar!

---

### Tự động hóa 2 (Tức thì 3 giây, không cần chụp màn hình): Tự bắt Email biến động số dư VCB / MoMo / ZaloPay
> **Cách này cho trải nghiệm y hệt video mẫu:** Chuyển khoản xong không chạm gì, 3–5 giây sau iPhone tự bật thông báo `Đã xếp khoản chi: 235.000đ → Ăn uống • 🏠 Gia đình`!

Mở app **Phím tắt (Shortcuts)** → tab **Tự động hóa (Automation)** → bấm **`+`** → chọn **Email**:

1. Mục **Người gửi (Sender)** hoặc **Tiêu đề chứa**: điền `vietcombank` (làm thêm 1 bản tương tự cho `momo` / `zalopay`, hoặc để lọc theo người gửi chính của 3 bên). Chọn **Chạy ngay lập tức (Run Immediately)**.
2. Bấm **Tiếp → Tự động hóa trống mới**, thêm 4 bước gọn:
   - **Lấy nội dung của URL (Get Contents of URL)** — `POST` JSON tới link `/exec`:
     - `action`: `autoBankText` *(Văn bản)*
     - `pin`: mã PIN nhà mình
     - `person`: `Hiệp` *(máy Vợ gõ `Vợ`)*
     - `subject`: chọn biến **Đầu vào phím tắt → Chủ đề (Subject)**
     - `rawText`: chọn biến **Đầu vào phím tắt → Nội dung (Content)**
     - `sender`: chọn biến **Đầu vào phím tắt → Người gửi (Sender)**
   - **Lấy giá trị từ từ điển (Get Dictionary Value)**: lấy khóa **`shouldNotify`** từ *Nội dung của URL*.
   - **Nếu (If)** *Giá trị từ điển* là `true` (hoặc `1`):
     - **Lấy giá trị từ từ điển**: khóa **`notifyTitle`**
     - **Lấy giá trị từ từ điển**: khóa **`notifyBody`**
     - **Hiển thị thông báo (Show Notification)**: Tiêu đề = `notifyTitle`, Nội dung = `notifyBody`.
   - **Kết thúc Nếu (End If)** *(nhờ bước này mà mail quảng cáo, OTP hoặc chuyển nội bộ 2 vợ chồng sẽ bị bỏ qua êm ru, không báo rác!)*.

> **Bật thêm quét nền dự phòng 24/7 trên Google (miễn phí, phòng lúc iPhone tắt mạng hoặc chuyển khoản trên Mac):**
> Trong Google Apps Script (`Code.gs`), chọn hàm **`installEmailTrigger`** trên thanh công cụ → bấm **▶ Chạy (Run)** 1 lần duy nhất và cho phép quyền Gmail. Từ giờ Google tự quét Gmail mỗi 5 phút, gắn nhãn `SoThuChi_DaGhi` và tự chống trùng 100% với iPhone!

---

### Tự động hóa 3 (Dự phòng tức thì 2 giây): Tự chụp màn hình ngầm khi đóng App Ngân hàng
Mở **Phím tắt → Tự động hóa → `+` → Ứng dụng (App)**:

1. Chọn ứng dụng: **`VCB Digibank`**, **`MoMo`**, **`ZaloPay`** → chọn **Đã đóng (Is Closed)** → chọn **Chạy ngay lập tức (Run Immediately)**.
2. Thêm các bước:
   - **Chụp ảnh màn hình (Take Screenshot)** *(nằm trong RAM, KHÔNG lưu ảnh rác vào Thư viện Ảnh!)*.
   - **Định cỡ lại hình ảnh**: rộng `1200`.
   - **Chuyển đổi hình ảnh**: sang `JPEG` (80%).
   - **Mã hóa Base64**: *Không có ngắt dòng (None)*.
   - **Lấy nội dung của URL** (`POST` JSON tới link `/exec`):
     - `action`: `shortcutUpload`
     - `pin`: mã PIN nhà mình
     - `person`: `Hiệp` *(máy Vợ gõ `Vợ`)*
     - `photoBase64`: biến **Đã mã hóa bằng Base64**
     - `autoFilter`: **`true`** *(Boolean — chỉ ghi nếu đúng màn hình chuyển khoản thành công, xem số dư rồi thoát sẽ im lặng bỏ qua!)*
   - **Nếu** `shouldNotify` là `true` → **Hiển thị thông báo** (`notifyTitle` + `notifyBody`).

---

### Tự động hóa 4 (Mới): Tự lọc ảnh Đồ ăn / Đồ uống khi đóng Camera iPhone → Chờ điền giá cuối ngày
Mở **Phím tắt → Tự động hóa → `+` → Ứng dụng (App)**:

1. Chọn ứng dụng: **`Camera`** → chọn **Đã đóng (Is Closed)** → chọn **Chạy ngay lập tức (Run Immediately)**.
2. Thêm các bước:
   - **Tìm ảnh (Find Photos)**:
     - Bộ lọc 1: `Ngày chụp trong 10 phút gần nhất` (`Date Taken is in the last 10 minutes`)
     - Bộ lọc 2: `Không phải là ảnh chụp màn hình` (`Is Not a Screenshot`)
     - Sắp xếp theo: `Ngày chụp` (`Mới nhất trước`) → bật **Giới hạn**: **`3`** ảnh.
   - **Lặp lại với từng mục (Repeat with Each)** *Ảnh*:
     - **Định cỡ lại hình ảnh**: rộng `1200`
     - **Chuyển đổi hình ảnh**: sang `JPEG` (80%)
     - **Mã hóa Base64**: *Không có ngắt dòng (None)*
     - **Lấy nội dung của URL** (`POST` JSON tới link `/exec`):
       - `action`: `shortcutUpload`
       - `pin`: mã PIN nhà mình
       - `person`: `Hiệp` *(máy Vợ gõ `Vợ`)*
       - `photoBase64`: biến **Đã mã hóa bằng Base64**
       - `autoFilter`: **`true`** *(Boolean)*
       - `allowFoodPhoto`: **`true`** *(Boolean — AI chỉ giữ ảnh đồ ăn/đồ uống/hóa đơn, bỏ sạch ảnh quay job/selfie/gia đình!)*
     - **Nếu** `shouldNotify` là `true` → **Hiển thị thông báo** (`notifyTitle` + `notifyBody`).
   - **Kết thúc lặp lại**.

**Trải nghiệm cuối ngày:** Mở app **Sổ Thu Chi** → bấm chip **`⏳ Chờ điền giá`** → thấy từng ảnh phở/cà phê đã chụp → gõ nhanh `45k` bấm **Lưu giá** (hoặc bấm **`🗑`** 1 chạm nếu chụp chơi / đã trùng khoản chuyển khoản)!

> **Mẹo chống tính trùng giữa 2 vợ chồng:** Vào tab **⚙️ Cài đặt → 🤖 Tự động bắt chuyển khoản** trong App, nhập tên không dấu của Hiệp, tên không dấu của Vợ và 4 số cuối STK VCB/MoMo rồi bấm **Lưu** — từ giờ 2 vợ chồng chuyển tiền qua lại hay tự nạp ví sẽ tự động bỏ qua 100%!
