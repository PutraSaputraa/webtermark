# Webtermark

Webtermark menambahkan watermark teks atau logo ke banyak PDF dengan satu pengaturan. Browser memproses file secara lokal dan menyediakan setiap hasil sebagai PDF tersendiri atau satu arsip ZIP.

## Jalankan di komputer

Gunakan Node.js 22.13 atau lebih baru dan jalankan perintah ini dari folder proyek.

```sh
npm ci
npm start
```

Buka alamat lokal yang dicetak di terminal. Jalankan `npm run build` untuk menyiapkan folder `dist/` bagi hosting statis.

## Gunakan editor

1. Pilih atau seret beberapa PDF ke daftar dokumen.
2. Atur teks atau logo PNG/JPG. Pratinjau bisa berpindah antarfile dan halaman. Seret watermark untuk memindahkannya, lalu gunakan pegangan untuk mengubah ukuran dan rotasi. Klik ganda pada watermark teks untuk mengedit tulisannya.
3. Pilih semua halaman, halaman pertama, halaman terakhir, atau sebuah rentang. Rentang `1, 3-5, 8-` mencakup halaman 1, 3 sampai 5, dan halaman 8 hingga akhir pada setiap PDF.
4. Terapkan watermark, lalu unduh hasil sebagai PDF atau ZIP. File yang gagal diproses muncul di daftar hasil dengan alasan kegagalannya.

PDF bersandi perlu dibuka kuncinya sebelum diproses. Kapasitas pemrosesan bergantung pada memori browser dan perangkat.
