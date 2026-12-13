# راه‌اندازی سرور TURN برای تماس صوتی و تصویری

وقتی چند نفر از راه اینترنت وارد یک اتاق صوتی می‌شوند، بسیاری از آن‌ها پشت NAT سخت یا CGNAT هستند و اتصال مستقیم بین‌شان برقرار نمی‌شود. سرور TURN صدا و تصویر را وسط راه رله می‌کند. بدون آن، تماس برای این افراد وصل نمی‌شود.

برای تست روی یک کامپیوتر یا یک شبکه‌ی محلی به TURN نیازی نیست.

## چه چیزی لازم است

- یک سرور مجازی (VPS) با IP عمومی ثابت، ترجیحاً Ubuntu 22.04 یا جدیدتر.
- یک دامنه یا زیردامنه که به IP سرور اشاره کند، مثلاً `turn.example.net`. برای حالت `turns:` به گواهی TLS هم نیاز است.
- دسترسی root روی همان سرور.

## نصب coturn

```bash
sudo apt update
sudo apt install -y coturn
```

یک رمز مشترک تصادفی بسازید و نگه دارید. همین رمز را بعداً به Cyrus هم می‌دهید:

```bash
openssl rand -hex 32
```

فایل `/etc/turnserver.conf` را با این محتوا بنویسید. به‌جای `turn.example.net` دامنه‌ی خودتان و به‌جای `SECRET` رمز بالا را بگذارید:

```
listening-port=3478
tls-listening-port=5349
fingerprint
use-auth-secret
static-auth-secret=SECRET
realm=turn.example.net
total-quota=100
no-cli
no-multicast-peers
min-port=49152
max-port=65535
# جلوگیری از دسترسی به شبکه‌ی داخلی سرور از طریق رله
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
# فقط برای turns: مسیر گواهی TLS
cert=/etc/letsencrypt/live/turn.example.net/fullchain.pem
pkey=/etc/letsencrypt/live/turn.example.net/privkey.pem
```

اگر گواهی TLS ندارید، دو خط `cert` و `pkey` را حذف کنید و فقط از `turn:` استفاده کنید.

در Ubuntu فایل `/etc/default/coturn` را باز کنید و خط `TURNSERVER_ENABLED=1` را فعال کنید. سپس:

```bash
sudo systemctl enable --now coturn
sudo systemctl status coturn
```

## باز کردن پورت‌ها

در فایروال سرور و در پنل سرویس‌دهنده این پورت‌ها را باز کنید:

- `3478` هم UDP و هم TCP
- `5349` روی TCP، برای `turns:`
- `49152` تا `65535` روی UDP، برای خود جریان صدا و تصویر

اگر می‌خواهید در شبکه‌های محدودتر هم کار کند، می‌توانید `tls-listening-port=443` بگذارید و از `turns:turn.example.net:443?transport=tcp` استفاده کنید. در این حالت روی همان سرور نباید وب‌سروری روی پورت 443 باشد.

## وصل کردن Cyrus

این تنظیمات را روی کامپیوتری بگذارید که خود Cyrus را اجرا می‌کند، نه روی کامپیوتر کاربران. رمز همان رمز فایل coturn است و دست کاربران نمی‌رسد. Cyrus برای هر تماس یک نام کاربری و رمز موقت می‌سازد که بعد از ۲۴ ساعت منقضی می‌شود.

```powershell
$env:CYRUS_TURN_URLS = 'turn:turn.example.net:3478,turns:turn.example.net:5349?transport=tcp'
$env:CYRUS_TURN_SECRET = 'SECRET'
.\cyrus.exe --no-open
```

رمز باید دست‌کم ۱۶ نویسه باشد و هر دو متغیر باید با هم تنظیم شوند، وگرنه Cyrus اجرا نمی‌شود و علت را می‌نویسد.

## بررسی کار کردن

1. سه نفر یا دو نفر از دو شبکه‌ی متفاوت (مثلاً یکی با اینترنت موبایل) وارد یک اتاق صوتی شوند.
2. اگر اتصال برقرار نشد، زیر تایل فرد نوشته می‌شود «Connection failed». اگر نوشته باشد «this server has no TURN relay»، یعنی متغیرها روی سرور Cyrus تنظیم نشده‌اند.
3. برای تست خود سرور TURN می‌توانید از صفحه‌ی Trickle ICE استفاده کنید: https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/ . نام کاربری و رمز را از یک تماس زنده نمی‌توان برداشت، پس برای این تست یک جفت موقت بسازید: نام کاربری `زمان-انقضا:1` (زمان انقضا به ثانیه یونیکس) و رمز، مقدار HMAC-SHA1 آن با کلید SECRET به صورت base64.

## نکات

- همه‌ی ترافیک رله از پهنای باند سرور شما مصرف می‌شود. استریم ۱۰۸۰p حدود ۹ مگابیت بر ثانیه برای هر بیننده است.
- رمز مشترک را در مخزن گیت یا جای عمومی نگذارید. اگر لو رفت، در coturn و Cyrus عوض کنید و هر دو را دوباره راه بیندازید.
